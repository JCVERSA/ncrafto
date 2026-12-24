import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { StateStore } from '../state.ts';
import type { WelcomeDeliveryMode, WelcomeMessageSettings } from '../types/backend.ts';
import type { BedrockConsole } from './console.ts';
import type { PlayerLifecycleDetails } from './playerTracker.ts';

export const MAX_WELCOME_MESSAGE_LENGTH = 500;
const MAX_TELLRAW_COMMAND_LENGTH = 950;
const DEFAULT_FALLBACK_JOIN_DELAY_MS = 1_800;
const DEFAULT_SPAWN_DELAY_MS = 200;

export const DEFAULT_WELCOME_MESSAGE_SETTINGS: WelcomeMessageSettings = {
  enabled: false,
  message: 'Welcome to {server}, {player}! ({online}/{maxPlayers} players online)',
  delivery: 'private',
};

export class WelcomeMessageError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'WelcomeMessageError';
    this.statusCode = statusCode;
  }
}

function sanitizeMessageText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim();
}

function sanitizeTargetPlayerName(name: string): string {
  return name.replace(/[\r\n\0"\\@[\]]/g, '').trim();
}

function normalizeDeliveryMode(raw: unknown): WelcomeDeliveryMode {
  if (raw === undefined || raw === null) return 'private';
  if (raw === 'private' || raw === 'broadcast') return raw;
  throw new WelcomeMessageError('Delivery mode must be "private" or "broadcast".', 400);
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

export function renderWelcomeMessage(
  template: string,
  context: {
    playerName: string;
    serverName: string;
    worldName: string;
    onlinePlayers: number;
    maxPlayers: number;
  },
): string {
  const safePlayer = sanitizeTargetPlayerName(context.playerName) || 'Player';
  const safeServer = sanitizeMessageText(context.serverName) || 'Nebula Craft';
  const safeWorld = sanitizeMessageText(context.worldName) || 'Bedrock World';
  const online = String(Math.max(0, Math.round(context.onlinePlayers)));
  const maxPlayers = String(Math.max(1, Math.round(context.maxPlayers)));

  return template.replace(/\{(player|server|world|online|maxPlayers)\}/gi, (_match, token: string) => {
    switch (token.toLowerCase()) {
      case 'player':
        return safePlayer;
      case 'server':
        return safeServer;
      case 'world':
        return safeWorld;
      case 'online':
        return online;
      case 'maxplayers':
        return maxPlayers;
      default:
        return '';
    }
  });
}

export function buildWelcomeTellrawCommand(
  delivery: WelcomeDeliveryMode,
  playerName: string | null,
  renderedText: string,
): string | null {
  const cleanText = sanitizeMessageText(renderedText);
  if (!cleanText) return null;

  let selector = '@a';
  if (delivery === 'private') {
    const safeTarget = playerName ? sanitizeTargetPlayerName(playerName) : '';
    if (!safeTarget) return null;
    selector = `"${safeTarget}"`;
  }

  let candidate = cleanText;
  while (candidate.length > 0) {
    const payload = JSON.stringify({ rawtext: [{ text: candidate }] });
    const command = `tellraw ${selector} ${payload}`;
    if (command.length <= MAX_TELLRAW_COMMAND_LENGTH) {
      return command;
    }
    const overage = command.length - MAX_TELLRAW_COMMAND_LENGTH;
    candidate = candidate.slice(0, Math.max(0, candidate.length - Math.max(1, overage))).trimEnd();
  }
  return null;
}

export class WelcomeMessageManager {
  private readonly filePath: string;
  private readonly bedrockConsole: BedrockConsole;
  private readonly state: StateStore;
  private readonly fallbackDelayMs: number;
  private readonly spawnDelayMs: number;
  private settings: WelcomeMessageSettings = { ...DEFAULT_WELCOME_MESSAGE_SETTINGS };
  private readonly welcomedKeys = new Set<string>();
  private readonly pendingTimers = new Map<string, NodeJS.Timeout>();
  private queue: Promise<void> = Promise.resolve();
  private shutDown = false;

  private readonly onPlayer = (event: PlayerLifecycleDetails) => {
    this.handlePlayerEvent(event, 'connected-or-disconnected');
  };

  private readonly onPlayerSpawned = (event: PlayerLifecycleDetails) => {
    this.handlePlayerEvent(event, 'spawned');
  };

  private readonly onExit = () => {
    this.clearPendingTimers();
    this.welcomedKeys.clear();
  };

  constructor(
    dataDirectory: string,
    bedrockConsole: BedrockConsole,
    state: StateStore,
    options: { fallbackDelayMs?: number; spawnDelayMs?: number } = {},
  ) {
    this.filePath = path.join(dataDirectory, 'welcome-message.json');
    this.bedrockConsole = bedrockConsole;
    this.state = state;
    this.fallbackDelayMs = options.fallbackDelayMs ?? DEFAULT_FALLBACK_JOIN_DELAY_MS;
    this.spawnDelayMs = options.spawnDelayMs ?? DEFAULT_SPAWN_DELAY_MS;
    this.bedrockConsole.on('player', this.onPlayer);
    this.bedrockConsole.on('playerSpawned', this.onPlayerSpawned);
    this.bedrockConsole.on('exit', this.onExit);
  }

  async initialize(): Promise<void> {
    const raw = await readJsonFile(this.filePath);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const obj = raw as Record<string, unknown>;
    const message = typeof obj.message === 'string'
      ? sanitizeMessageText(obj.message).slice(0, MAX_WELCOME_MESSAGE_LENGTH)
      : DEFAULT_WELCOME_MESSAGE_SETTINGS.message;
    const delivery: WelcomeDeliveryMode = obj.delivery === 'broadcast' ? 'broadcast' : 'private';
    const enabled = Boolean(obj.enabled) && message.length > 0;
    this.settings = {
      enabled,
      message: message || DEFAULT_WELCOME_MESSAGE_SETTINGS.message,
      delivery,
    };
  }

  getSnapshot(): WelcomeMessageSettings {
    return { ...this.settings };
  }

  async updateSettings(patch: unknown): Promise<WelcomeMessageSettings> {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new WelcomeMessageError('Invalid welcome message payload.', 400);
    }
    const raw = patch as Record<string, unknown>;

    return this.enqueue(async () => {
      const nextEnabled = raw.enabled !== undefined
        ? Boolean(raw.enabled)
        : this.settings.enabled;

      const nextDelivery = raw.delivery !== undefined
        ? normalizeDeliveryMode(raw.delivery)
        : this.settings.delivery;

      let nextMessage = this.settings.message;
      if (raw.message !== undefined) {
        if (typeof raw.message !== 'string') {
          throw new WelcomeMessageError('Welcome message must be text.', 400);
        }
        nextMessage = sanitizeMessageText(raw.message);
        if (nextMessage.length > MAX_WELCOME_MESSAGE_LENGTH) {
          throw new WelcomeMessageError(
            `Welcome message cannot exceed ${MAX_WELCOME_MESSAGE_LENGTH} characters.`,
            400,
          );
        }
      }

      if (nextEnabled && !nextMessage) {
        throw new WelcomeMessageError('Enter a welcome message before enabling it.', 400);
      }

      this.settings = {
        enabled: nextEnabled,
        message: nextMessage,
        delivery: nextDelivery,
      };
      await atomicWriteJson(this.filePath, this.settings);
      return this.getSnapshot();
    });
  }

  sendTestMessage(options: { playerName?: string; message?: string; delivery?: WelcomeDeliveryMode } = {}): boolean {
    if (!this.bedrockConsole.isRunning) return false;
    const template = typeof options.message === 'string'
      ? sanitizeMessageText(options.message).slice(0, MAX_WELCOME_MESSAGE_LENGTH)
      : this.settings.message;
    if (!template) {
      throw new WelcomeMessageError('Welcome message text cannot be empty.', 400);
    }
    const requestedDelivery = options.delivery ?? this.settings.delivery;
    const safeTarget = options.playerName ? sanitizeTargetPlayerName(options.playerName) : '';
    const effectiveDelivery: WelcomeDeliveryMode = safeTarget && requestedDelivery === 'private'
      ? 'private'
      : 'broadcast';

    const activeConfig = this.state.getSnapshot().activeConfig;
    const rendered = renderWelcomeMessage(template, {
      playerName: safeTarget || 'Player',
      serverName: activeConfig?.serverName ?? 'Nebula Craft',
      worldName: activeConfig?.levelName ?? 'Bedrock World',
      onlinePlayers: this.bedrockConsole.onlinePlayersCount,
      maxPlayers: activeConfig?.maxPlayers ?? 10,
    });
    const command = buildWelcomeTellrawCommand(effectiveDelivery, safeTarget || null, rendered);
    if (!command) return false;
    return this.bedrockConsole.sendCommand(command);
  }

  async shutdown(): Promise<void> {
    this.shutDown = true;
    this.bedrockConsole.removeListener('player', this.onPlayer);
    this.bedrockConsole.removeListener('playerSpawned', this.onPlayerSpawned);
    this.bedrockConsole.removeListener('exit', this.onExit);
    this.clearPendingTimers();
    await this.queue;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  private clearPendingTimer(playerKey: string): void {
    const timer = this.pendingTimers.get(playerKey);
    if (timer) {
      clearTimeout(timer);
      this.pendingTimers.delete(playerKey);
    }
  }

  private clearPendingTimers(): void {
    for (const timer of this.pendingTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingTimers.clear();
  }

  private handlePlayerEvent(event: PlayerLifecycleDetails, source: 'connected-or-disconnected' | 'spawned'): void {
    if (this.shutDown) return;

    if (event.action === 'disconnected') {
      this.clearPendingTimer(event.playerKey);
      this.welcomedKeys.delete(event.playerKey);
      return;
    }

    if (this.welcomedKeys.has(event.playerKey)) return;

    if (source === 'spawned') {
      this.clearPendingTimer(event.playerKey);
      if (this.spawnDelayMs <= 0) {
        this.deliverWelcome(event);
        return;
      }
      const timer = setTimeout(() => {
        this.pendingTimers.delete(event.playerKey);
        this.deliverWelcome(event);
      }, this.spawnDelayMs);
      timer.unref?.();
      this.pendingTimers.set(event.playerKey, timer);
      return;
    }

    if (!this.pendingTimers.has(event.playerKey)) {
      const timer = setTimeout(() => {
        this.pendingTimers.delete(event.playerKey);
        this.deliverWelcome(event);
      }, this.fallbackDelayMs);
      timer.unref?.();
      this.pendingTimers.set(event.playerKey, timer);
    }
  }

  private deliverWelcome(event: PlayerLifecycleDetails): void {
    if (this.shutDown || this.welcomedKeys.has(event.playerKey)) return;
    if (!this.settings.enabled || !this.settings.message.trim()) return;
    if (!this.bedrockConsole.isRunning) return;

    const activeConfig = this.state.getSnapshot().activeConfig;
    const rendered = renderWelcomeMessage(this.settings.message, {
      playerName: event.name,
      serverName: activeConfig?.serverName ?? 'Nebula Craft',
      worldName: activeConfig?.levelName ?? 'Bedrock World',
      onlinePlayers: this.bedrockConsole.onlinePlayersCount,
      maxPlayers: activeConfig?.maxPlayers ?? 10,
    });
    const command = buildWelcomeTellrawCommand(this.settings.delivery, event.name, rendered);
    if (!command) return;

    if (this.bedrockConsole.sendCommand(command)) {
      this.welcomedKeys.add(event.playerKey);
    }
  }
}
