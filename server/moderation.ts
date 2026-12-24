import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { BedrockConsole } from './bedrock/console.ts';

export interface AllowlistRecord {
  name: string;
  xuid: string;
  ignoresPlayerLimit: boolean;
  addedAt: string;
}

export interface BanRecord {
  id: string;
  name: string;
  xuid: string;
  reason: string;
  bannedBy: string;
  createdAt: string;
  expiresAt: string | null;
}

function normalizeGamertag(input: unknown): string {
  if (typeof input !== 'string') throw new Error('Gamertag is required.');
  const trimmed = input.trim();
  if (!/^[A-Za-z0-9_ ]{2,20}$/.test(trimmed)) {
    throw new Error('Gamertag must be 2-20 letters, numbers, spaces, or underscores.');
  }
  return trimmed;
}

function normalizeXuid(input: unknown): string {
  if (input === undefined || input === null || input === '') return '';
  if (typeof input !== 'string') throw new Error('XUID must be a string.');
  const trimmed = input.trim();
  if (trimmed && !/^\d{10,20}$/.test(trimmed)) {
    throw new Error('XUID must be 10-20 digits.');
  }
  return trimmed;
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

/**
 * Persistent allowlist & ban manager backed by Bedrock-compatible JSON files
 * inside DATA_DIR, plus live allowlist/kick/op command forwarding when BDS runs.
 */
export class ModerationStore {
  private readonly allowlistPath: string;
  private readonly bansPath: string;
  private readonly settingsPath: string;
  private allowlistEnforced = false;
  private allowlist: AllowlistRecord[] = [];
  private bans: BanRecord[] = [];
  private readonly bedrockConsole: BedrockConsole;
  private queue: Promise<void> = Promise.resolve();

  constructor(dataDirectory: string, bedrockConsole: BedrockConsole) {
    this.allowlistPath = path.join(dataDirectory, 'allowlist.json');
    this.bansPath = path.join(dataDirectory, 'bans.json');
    this.settingsPath = path.join(dataDirectory, 'moderation-settings.json');
    this.bedrockConsole = bedrockConsole;
  }

  async initialize(): Promise<void> {
    const rawSettings = await readJsonFile(this.settingsPath);
    if (rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings)) {
      this.allowlistEnforced = Boolean((rawSettings as Record<string, unknown>).allowlistEnforced);
    }

    const rawAllowlist = await readJsonFile(this.allowlistPath);
    if (Array.isArray(rawAllowlist)) {
      this.allowlist = rawAllowlist
        .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
        .map((entry) => ({
          name: typeof entry.name === 'string' ? entry.name.trim() : '',
          xuid: typeof entry.xuid === 'string' ? entry.xuid.trim() : '',
          ignoresPlayerLimit: Boolean(entry.ignoresPlayerLimit),
          addedAt: typeof entry.addedAt === 'string' ? entry.addedAt : new Date().toISOString(),
        }))
        .filter((entry) => entry.name.length > 0);
    }

    const rawBans = await readJsonFile(this.bansPath);
    if (Array.isArray(rawBans)) {
      this.bans = rawBans
        .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
        .map((entry) => ({
          id: typeof entry.id === 'string' ? entry.id : randomUUID(),
          name: typeof entry.name === 'string' ? entry.name.trim() : '',
          xuid: typeof entry.xuid === 'string' ? entry.xuid.trim() : '',
          reason: typeof entry.reason === 'string' ? entry.reason.slice(0, 240) : 'Banned by administrator',
          bannedBy: typeof entry.bannedBy === 'string' ? entry.bannedBy : 'owner',
          createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : new Date().toISOString(),
          expiresAt: typeof entry.expiresAt === 'string' ? entry.expiresAt : null,
        }))
        .filter((entry) => entry.name.length > 0);
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  getSnapshot() {
    return {
      allowlistEnforced: this.allowlistEnforced,
      allowlist: this.allowlist.map((entry) => ({ ...entry })),
      bans: this.bans.map((entry) => ({ ...entry })),
    };
  }

  async setAllowlistEnforced(enabled: boolean): Promise<boolean> {
    return this.enqueue(async () => {
      this.allowlistEnforced = Boolean(enabled);
      await atomicWriteJson(this.settingsPath, { allowlistEnforced: this.allowlistEnforced });
      this.trySendCommand(this.allowlistEnforced ? 'allowlist on' : 'allowlist off');
      return this.allowlistEnforced;
    });
  }

  async addAllowlist(input: { name: unknown; xuid?: unknown; ignoresPlayerLimit?: unknown }): Promise<AllowlistRecord> {
    return this.enqueue(async () => {
      const name = normalizeGamertag(input.name);
      const xuid = normalizeXuid(input.xuid);
      const ignoresPlayerLimit = Boolean(input.ignoresPlayerLimit);
      const existing = this.allowlist.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        existing.xuid = xuid || existing.xuid;
        existing.ignoresPlayerLimit = ignoresPlayerLimit;
      } else {
        this.allowlist.push({
          name,
          xuid,
          ignoresPlayerLimit,
          addedAt: new Date().toISOString(),
        });
      }
      await atomicWriteJson(this.allowlistPath, this.allowlist);
      this.trySendCommand(`allowlist add "${name}"`);
      return existing ?? this.allowlist[this.allowlist.length - 1]!;
    });
  }

  async removeAllowlist(nameOrXuid: string): Promise<boolean> {
    return this.enqueue(async () => {
      const needle = nameOrXuid.trim().toLowerCase();
      const target = this.allowlist.find(
        (entry) => entry.name.toLowerCase() === needle || (entry.xuid && entry.xuid === needle),
      );
      if (!target) return false;
      this.allowlist = this.allowlist.filter((entry) => entry !== target);
      await atomicWriteJson(this.allowlistPath, this.allowlist);
      this.trySendCommand(`allowlist remove "${target.name}"`);
      return true;
    });
  }

  async addBan(input: {
    name: unknown;
    xuid?: unknown;
    reason?: unknown;
    expiresAt?: unknown;
    bannedBy: string;
  }): Promise<BanRecord> {
    return this.enqueue(async () => {
      const name = normalizeGamertag(input.name);
      const xuid = normalizeXuid(input.xuid);
      const reason = typeof input.reason === 'string' && input.reason.trim()
        ? input.reason.trim().slice(0, 240)
        : 'Banned by administrator';
      const expiresAt = typeof input.expiresAt === 'string' && !Number.isNaN(Date.parse(input.expiresAt))
        ? new Date(input.expiresAt).toISOString()
        : null;
      const existing = this.bans.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
      const record: BanRecord = {
        id: existing?.id ?? randomUUID(),
        name,
        xuid: xuid || existing?.xuid || '',
        reason,
        bannedBy: input.bannedBy,
        createdAt: new Date().toISOString(),
        expiresAt,
      };
      this.bans = [record, ...this.bans.filter((entry) => entry !== existing)];
      await atomicWriteJson(this.bansPath, this.bans);
      this.trySendCommand(`kick "${name}" ${reason}`);
      return record;
    });
  }

  async removeBan(idOrName: string): Promise<boolean> {
    return this.enqueue(async () => {
      const needle = idOrName.trim().toLowerCase();
      const next = this.bans.filter(
        (entry) => entry.id.toLowerCase() !== needle && entry.name.toLowerCase() !== needle,
      );
      if (next.length === this.bans.length) return false;
      this.bans = next;
      await atomicWriteJson(this.bansPath, this.bans);
      return true;
    });
  }

  private trySendCommand(command: string): void {
    try {
      if (this.bedrockConsole.isRunning) {
        this.bedrockConsole.sendCommand(command);
      }
    } catch {
      // Allowlist/bans stay persisted even while Bedrock is stopped or in preview mode.
    }
  }
}
