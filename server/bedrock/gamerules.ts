import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { StateStore } from '../state.ts';
import type { BedrockGameruleKey, GamerulesSnapshot, PersistentPanelState } from '../types/backend.ts';
import type { BedrockConsole } from './console.ts';

export const BEDROCK_GAMERULE_KEYS: readonly BedrockGameruleKey[] = [
  'keepinventory',
  'showcoordinates',
  'pvp',
  'mobgriefing',
  'dodaylightcycle',
  'doweathercycle',
  'dofiretick',
  'tntexplodes',
  'domobspawning',
  'naturalregeneration',
  'doimmediaterespawn',
] as const;

export const DEFAULT_BEDROCK_GAMERULES: Record<BedrockGameruleKey, boolean> = {
  keepinventory: false,
  showcoordinates: false,
  pvp: true,
  mobgriefing: true,
  dodaylightcycle: true,
  doweathercycle: true,
  dofiretick: true,
  tntexplodes: true,
  domobspawning: true,
  naturalregeneration: true,
  doimmediaterespawn: false,
};

const GAMERULE_KEY_SET = new Set<string>(BEDROCK_GAMERULE_KEYS);
const SCHEMA_VERSION = 1;
const REAPPLY_DELAY_MS = 350;

interface GamerulesFile {
  schemaVersion: number;
  overrides: Partial<Record<BedrockGameruleKey, boolean>>;
  updatedAt: string | null;
}

export class GamerulesError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'GamerulesError';
    this.statusCode = statusCode;
  }
}

export function createDefaultGamerulesSnapshot(): GamerulesSnapshot {
  return {
    rules: { ...DEFAULT_BEDROCK_GAMERULES },
    overrides: {},
    overriddenKeys: [],
    updatedAt: null,
  };
}

export function parseGameruleCommandOutput(lines: readonly string[]): Partial<Record<BedrockGameruleKey, boolean>> {
  const parsed: Partial<Record<BedrockGameruleKey, boolean>> = {};
  const joined = lines.join('\n');
  const pattern = /\b([a-zA-Z][a-zA-Z0-9]*)\s*=\s*(true|false)\b/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(joined)) !== null) {
    const key = match[1]!.toLowerCase();
    if (!GAMERULE_KEY_SET.has(key)) continue;
    parsed[key as BedrockGameruleKey] = match[2]!.toLowerCase() === 'true';
  }
  return parsed;
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function readJsonFile(filePath: string): Promise<unknown> {
  const info = await lstat(filePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!info || !info.isFile() || info.isSymbolicLink()) return null;
  try {
    return JSON.parse(await readFile(filePath, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

export class BedrockGamerulesManager {
  private readonly filePath: string;
  private readonly bedrockConsole: BedrockConsole;
  private readonly state: StateStore;
  private overrides: Partial<Record<BedrockGameruleKey, boolean>> = {};
  private updatedAt: string | null = null;
  private queue: Promise<void> = Promise.resolve();
  private lastAppliedPid: number | null = null;
  private reapplyTimer: NodeJS.Timeout | null = null;
  private shutDown = false;

  private readonly onStateChange = (snapshot: PersistentPanelState) => {
    this.handleStateChange(snapshot);
  };

  private readonly onExit = () => {
    this.clearReapplyTimer();
    this.lastAppliedPid = null;
  };

  constructor(dataDirectory: string, bedrockConsole: BedrockConsole, state: StateStore) {
    this.filePath = path.join(dataDirectory, 'gamerules.json');
    this.bedrockConsole = bedrockConsole;
    this.state = state;
    this.state.on('change', this.onStateChange);
    this.bedrockConsole.on('exit', this.onExit);
  }

  async initialize(): Promise<void> {
    const raw = await readJsonFile(this.filePath);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const file = raw as Record<string, unknown>;
    if (file.schemaVersion !== SCHEMA_VERSION) return;
    if (file.overrides && typeof file.overrides === 'object' && !Array.isArray(file.overrides)) {
      const next: Partial<Record<BedrockGameruleKey, boolean>> = {};
      for (const [rawKey, rawValue] of Object.entries(file.overrides as Record<string, unknown>)) {
        const normalized = rawKey.toLowerCase();
        if (!GAMERULE_KEY_SET.has(normalized) || typeof rawValue !== 'boolean') continue;
        next[normalized as BedrockGameruleKey] = rawValue;
      }
      this.overrides = next;
    }
    this.updatedAt = typeof file.updatedAt === 'string' && !Number.isNaN(Date.parse(file.updatedAt))
      ? file.updatedAt
      : null;
  }

  getSnapshot(): GamerulesSnapshot {
    const rules: Record<BedrockGameruleKey, boolean> = { ...DEFAULT_BEDROCK_GAMERULES };
    const overriddenKeys: BedrockGameruleKey[] = [];
    for (const key of BEDROCK_GAMERULE_KEYS) {
      const override = this.overrides[key];
      if (typeof override === 'boolean') {
        rules[key] = override;
        overriddenKeys.push(key);
      }
    }
    return {
      rules,
      overrides: { ...this.overrides },
      overriddenKeys,
      updatedAt: this.updatedAt,
    };
  }

  async updateRules(input: unknown): Promise<{
    snapshot: GamerulesSnapshot;
    appliedLive: boolean;
    appliedKeys: BedrockGameruleKey[];
  }> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new GamerulesError('Invalid gamerules payload.', 400);
    }
    const raw = input as Record<string, unknown>;
    const candidate = raw.rules && typeof raw.rules === 'object' && !Array.isArray(raw.rules)
      ? (raw.rules as Record<string, unknown>)
      : raw;

    const patchEntries: Array<[BedrockGameruleKey, boolean]> = [];
    for (const [rawKey, rawValue] of Object.entries(candidate)) {
      const key = rawKey.toLowerCase();
      if (!GAMERULE_KEY_SET.has(key)) {
        throw new GamerulesError(`Unsupported Bedrock gamerule: "${rawKey}".`, 400);
      }
      if (typeof rawValue !== 'boolean') {
        throw new GamerulesError(`Gamerule "${rawKey}" must be a boolean.`, 400);
      }
      patchEntries.push([key as BedrockGameruleKey, rawValue]);
    }

    if (patchEntries.length === 0) {
      throw new GamerulesError('Provide at least one gamerule toggle to update.', 400);
    }

    return this.enqueue(async () => {
      const nextOverrides: Partial<Record<BedrockGameruleKey, boolean>> = { ...this.overrides };
      const changedKeys: BedrockGameruleKey[] = [];
      for (const [key, value] of patchEntries) {
        const currentEffective = typeof nextOverrides[key] === 'boolean'
          ? nextOverrides[key]!
          : DEFAULT_BEDROCK_GAMERULES[key];
        nextOverrides[key] = value;
        if (currentEffective !== value || this.overrides[key] !== value) {
          changedKeys.push(key);
        }
      }

      const nextUpdatedAt = new Date().toISOString();
      const payload: GamerulesFile = {
        schemaVersion: SCHEMA_VERSION,
        overrides: nextOverrides,
        updatedAt: nextUpdatedAt,
      };
      await atomicWriteJson(this.filePath, payload);
      this.overrides = nextOverrides;
      this.updatedAt = nextUpdatedAt;

      const appliedKeys: BedrockGameruleKey[] = [];
      const canApplyLive = this.bedrockConsole.isRunning && this.bedrockConsole.isReady;
      if (canApplyLive) {
        const targets = changedKeys.length > 0 ? changedKeys : patchEntries.map(([key]) => key);
        for (const key of targets) {
          const sent = this.bedrockConsole.sendCommand(`gamerule ${key} ${nextOverrides[key] ? 'true' : 'false'}`);
          if (sent) appliedKeys.push(key);
        }
      }

      return {
        snapshot: this.getSnapshot(),
        appliedLive: canApplyLive && appliedKeys.length > 0,
        appliedKeys,
      };
    });
  }

  async syncFromRunningServer(): Promise<{
    snapshot: GamerulesSnapshot;
    syncedKeys: BedrockGameruleKey[];
  }> {
    if (!this.bedrockConsole.isRunning || !this.bedrockConsole.isReady) {
      throw new GamerulesError('Start the Bedrock server first to read live gamerules from the world.', 409);
    }

    const lines = await this.bedrockConsole.waitForCommandOutput(
      'gamerule',
      (output) => Object.keys(parseGameruleCommandOutput(output)).length > 0,
      2_500,
      220,
    );
    if (!lines) {
      throw new GamerulesError('Bedrock did not return a readable gamerule list.', 504);
    }

    const parsed = parseGameruleCommandOutput(lines);
    const syncedKeys = BEDROCK_GAMERULE_KEYS.filter((key) => typeof parsed[key] === 'boolean');
    if (syncedKeys.length === 0) {
      throw new GamerulesError('No supported boolean gamerules were reported by Bedrock.', 502);
    }

    return this.enqueue(async () => {
      const nextOverrides: Partial<Record<BedrockGameruleKey, boolean>> = { ...this.overrides };
      for (const key of syncedKeys) {
        nextOverrides[key] = parsed[key]!;
      }
      const nextUpdatedAt = new Date().toISOString();
      await atomicWriteJson(this.filePath, {
        schemaVersion: SCHEMA_VERSION,
        overrides: nextOverrides,
        updatedAt: nextUpdatedAt,
      });
      this.overrides = nextOverrides;
      this.updatedAt = nextUpdatedAt;
      return {
        snapshot: this.getSnapshot(),
        syncedKeys,
      };
    });
  }

  async shutdown(): Promise<void> {
    this.shutDown = true;
    this.state.removeListener('change', this.onStateChange);
    this.bedrockConsole.removeListener('exit', this.onExit);
    this.clearReapplyTimer();
    await this.queue;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  private clearReapplyTimer(): void {
    if (this.reapplyTimer) {
      clearTimeout(this.reapplyTimer);
      this.reapplyTimer = null;
    }
  }

  private handleStateChange(snapshot: PersistentPanelState): void {
    if (this.shutDown) return;
    if (snapshot.server.status !== 'running' || !snapshot.server.pid || !this.bedrockConsole.isReady) {
      return;
    }
    if (this.lastAppliedPid === snapshot.server.pid) return;
    const entries = Object.entries(this.overrides) as Array<[BedrockGameruleKey, boolean]>;
    if (entries.length === 0) return;

    this.lastAppliedPid = snapshot.server.pid;
    this.clearReapplyTimer();
    this.reapplyTimer = setTimeout(() => {
      this.reapplyTimer = null;
      if (this.shutDown || !this.bedrockConsole.isRunning || !this.bedrockConsole.isReady) return;
      for (const [key, value] of Object.entries(this.overrides) as Array<[BedrockGameruleKey, boolean]>) {
        if (typeof value !== 'boolean') continue;
        this.bedrockConsole.sendCommand(`gamerule ${key} ${value ? 'true' : 'false'}`);
      }
    }, REAPPLY_DELAY_MS);
    this.reapplyTimer.unref?.();
  }
}
