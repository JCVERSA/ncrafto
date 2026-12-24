import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import type { BedrockConsole } from './console.ts';
import type { PlayerLifecycleDetails } from './playerTracker.ts';
import type {
  BanAppealStatus,
  GameMode,
  PlayerAnnouncementTemplate,
  PlayerBanAppeal,
  PlayerDimension,
  PlayerFrozenState,
  PlayerKit,
  PlayerKitItem,
  PlayerLiveEvent,
  PlayerLiveEventType,
  PlayerMacro,
  PlayerMacroStep,
  PlayerMacroStepKind,
  PlayerModerationPolicy,
  PlayerRecordsSnapshot,
  PlayerSessionSegment,
  PlayerStaffNote,
  PlayerWarningRecord,
  PlayerWarningSeverity,
  PlayerWaypoint,
} from '../types/backend.ts';

const RECORDS_SCHEMA = 2;
const MAX_WARNINGS = 1000;
const MAX_NOTES = 1000;
const MAX_EVENTS = 300;
const MAX_SESSIONS = 600;
const MAX_WAYPOINTS = 50;
const MAX_ANNOUNCEMENTS = 40;
const MAX_KITS = 40;
const MAX_MACROS = 40;
const MAX_TAGS_PER_PLAYER = 12;

interface RecordsFile {
  schemaVersion: number;
  warnings: PlayerWarningRecord[];
  notes: PlayerStaffNote[];
  events: PlayerLiveEvent[];
  sessions: PlayerSessionSegment[];
  tags: Record<string, string[]>;
  frozen: PlayerFrozenState[];
  waypoints: PlayerWaypoint[];
  announcements: PlayerAnnouncementTemplate[];
  kits: PlayerKit[];
  macros: PlayerMacro[];
  appeals: Record<string, PlayerBanAppeal>;
  policy: PlayerModerationPolicy;
  nextCaseNumber: number;
}

export const ALLOWED_PLAYER_EFFECTS = new Set([
  'speed',
  'night_vision',
  'haste',
  'resistance',
  'water_breathing',
  'invisibility',
  'jump_boost',
  'strength',
  'regeneration',
  'fire_resistance',
  'slow_falling',
  'slowness',
  'mining_fatigue',
]);

export const ALLOWED_KIT_ITEMS = new Set([
  'cooked_beef',
  'bread',
  'golden_apple',
  'golden_carrot',
  'torch',
  'oak_log',
  'oak_planks',
  'cobblestone',
  'stone_bricks',
  'glass',
  'wooden_pickaxe',
  'stone_pickaxe',
  'iron_pickaxe',
  'diamond_pickaxe',
  'iron_axe',
  'diamond_axe',
  'iron_shovel',
  'iron_sword',
  'diamond_sword',
  'bow',
  'arrow',
  'shield',
  'iron_helmet',
  'iron_chestplate',
  'iron_leggings',
  'iron_boots',
  'diamond_helmet',
  'diamond_chestplate',
  'diamond_leggings',
  'diamond_boots',
  'bed',
  'crafting_table',
  'furnace',
  'chest',
  'water_bucket',
  'ender_pearl',
  'elytra',
  'firework_rocket',
  'spyglass',
  'map',
]);

const ALLOWED_MACRO_STEPS = new Set<PlayerMacroStepKind>([
  'gamemode',
  'heal',
  'clear-effects',
  'effect',
  'tp-waypoint',
  'give-xp',
  'kit',
  'title',
]);

export const DEFAULT_WAYPOINTS: PlayerWaypoint[] = [
  { id: 'wp-spawn', name: 'World Spawn', x: 0, y: 72, z: 0, dimension: 'overworld', isJail: false },
  { id: 'wp-shop', name: 'Shop District', x: 120, y: 68, z: -48, dimension: 'overworld', isJail: false },
  { id: 'wp-nether', name: 'Nether Hub', x: 0, y: 120, z: 0, dimension: 'nether', isJail: false },
  { id: 'wp-arena', name: 'Event Arena', x: -240, y: 70, z: 180, dimension: 'overworld', isJail: false },
  { id: 'wp-jail', name: 'Holding Cell', x: 0, y: 140, z: 0, dimension: 'overworld', isJail: true },
];

export const DEFAULT_ANNOUNCEMENTS: PlayerAnnouncementTemplate[] = [
  {
    id: 'ann-restart',
    label: 'Restart Warning',
    mode: 'title',
    title: 'Server Restarting',
    subtitle: 'Please finish trades and find a safe spot',
  },
  {
    id: 'ann-event',
    label: 'Event Starting',
    mode: 'title',
    title: 'Event Starting Soon',
    subtitle: 'Head to the Event Arena or ask staff for a TP',
  },
  {
    id: 'ann-rules',
    label: 'Rules Reminder',
    mode: 'actionbar',
    title: 'Friendly reminder: respect builds, no griefing, and keep lag clocks minimal.',
    subtitle: '',
  },
];

export const DEFAULT_KITS: PlayerKit[] = [
  {
    id: 'kit-starter',
    name: 'Starter Kit',
    description: 'Iron tools, torches, bed, and food for new arrivals.',
    items: [
      { item: 'stone_pickaxe', amount: 1 },
      { item: 'iron_sword', amount: 1 },
      { item: 'cooked_beef', amount: 16 },
      { item: 'torch', amount: 32 },
      { item: 'bed', amount: 1 },
    ],
  },
  {
    id: 'kit-builder',
    name: 'Builder Kit',
    description: 'Building blocks, glass, and lighting supply bundle.',
    items: [
      { item: 'oak_planks', amount: 64 },
      { item: 'stone_bricks', amount: 64 },
      { item: 'glass', amount: 32 },
      { item: 'torch', amount: 64 },
      { item: 'crafting_table', amount: 1 },
    ],
  },
  {
    id: 'kit-arena',
    name: 'Arena Gear',
    description: 'Iron armor set, shield, sword, and golden apples.',
    items: [
      { item: 'iron_helmet', amount: 1 },
      { item: 'iron_chestplate', amount: 1 },
      { item: 'iron_leggings', amount: 1 },
      { item: 'iron_boots', amount: 1 },
      { item: 'iron_sword', amount: 1 },
      { item: 'shield', amount: 1 },
      { item: 'golden_apple', amount: 4 },
    ],
  },
  {
    id: 'kit-food',
    name: 'Food Pack',
    description: 'Quick sustenance drop for survival players.',
    items: [
      { item: 'cooked_beef', amount: 32 },
      { item: 'golden_carrot', amount: 16 },
      { item: 'bread', amount: 16 },
    ],
  },
];

export const DEFAULT_MACROS: PlayerMacro[] = [
  {
    id: 'macro-event-prep',
    name: 'Event Prep',
    description: 'Heal, clear buffs, Adventure mode, Night Vision, and teleport to Event Arena.',
    steps: [
      { kind: 'clear-effects' },
      { kind: 'heal' },
      { kind: 'gamemode', value: 'adventure' },
      { kind: 'effect', value: 'night_vision', durationSeconds: 600, amplifier: 0 },
      { kind: 'tp-waypoint', value: 'wp-arena' },
      { kind: 'title', value: 'Event Ready', subtitle: 'Good luck and have fun' },
    ],
  },
  {
    id: 'macro-builder-setup',
    name: 'Builder Setup',
    description: 'Creative mode, Night Vision, Haste, and Builder Kit.',
    steps: [
      { kind: 'gamemode', value: 'creative' },
      { kind: 'effect', value: 'night_vision', durationSeconds: 1800, amplifier: 0 },
      { kind: 'effect', value: 'haste', durationSeconds: 600, amplifier: 1 },
      { kind: 'kit', value: 'kit-builder' },
    ],
  },
];

export const DEFAULT_POLICY: PlayerModerationPolicy = {
  strikeThreshold: 3,
  strikeExpiryDays: 30,
  escalationAction: 'suggest-ban',
  webhookEnabled: false,
  webhookUrl: '',
  webhookEvents: {
    onJoinFlagged: true,
    onStrikeThreshold: true,
    onKick: false,
    onBan: true,
    onFreeze: true,
  },
};

function sanitizeBedrockText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/["\\]/g, "'")
    .trim()
    .slice(0, maxLen);
}

export function sanitizeCommandMessage(input: unknown, maxLen = 200): string {
  return sanitizeBedrockText(input, maxLen);
}

export function sanitizeTag(input: unknown): string {
  if (typeof input !== 'string') return '';
  const cleaned = input.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
  return cleaned;
}

function isPrivateOrBlockedIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const parts = address.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (family === 6) {
    const lower = address.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return true;
    if (lower.startsWith('::ffff:')) return isPrivateOrBlockedIp(lower.slice(7));
    return false;
  }
  return true;
}

export async function validateWebhookUrl(rawUrl: string): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: false, error: 'Enter an HTTPS webhook URL.' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid webhook URL format.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Webhook URL must use HTTPS.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, error: 'Local or internal webhook hosts are not allowed.' };
  }
  if (isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      return { ok: false, error: 'Private or reserved IP addresses are not allowed for webhooks.' };
    }
    return { ok: true, url: parsed };
  }
  try {
    const resolved = await lookup(host, { all: true });
    if (resolved.length === 0 || resolved.some((entry) => isPrivateOrBlockedIp(entry.address))) {
      return { ok: false, error: 'Webhook host resolves to a restricted or private IP address.' };
    }
  } catch {
    return { ok: false, error: 'Unable to resolve webhook hostname.' };
  }
  return { ok: true, url: parsed };
}

export async function sendWebhookPayload(
  webhookUrl: string,
  title: string,
  description: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const checked = await validateWebhookUrl(webhookUrl);
  if (!checked.ok) return checked;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(checked.url.toString(), {
      method: 'POST',
      redirect: 'error',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: `**${title}** — ${description}`,
        username: 'Nebula Craft',
      }),
    });
    if (!response.ok) {
      return { ok: false, error: `Webhook responded with HTTP ${response.status}.` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error && error.name === 'AbortError' ? 'Webhook request timed out.' : 'Unable to reach webhook endpoint.' };
  } finally {
    clearTimeout(timeout);
  }
}

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildRecordsCsv(snapshot: PlayerRecordsSnapshot): string {
  const headers = ['RecordType', 'CaseNumber', 'Player', 'SeverityOrStatus', 'Active', 'ReasonOrNote', 'Actor', 'Timestamp', 'ResolvedAt'];
  const rows: string[] = [headers.map(escapeCsvCell).join(',')];
  for (const w of snapshot.warnings) {
    rows.push([
      'warning',
      w.caseNumber ? `#${w.caseNumber}` : '',
      w.playerName,
      w.severity,
      w.active ? 'active' : 'resolved',
      w.reason,
      w.createdBy,
      w.createdAt,
      w.resolvedAt ?? '',
    ].map(escapeCsvCell).join(','));
  }
  for (const n of snapshot.notes) {
    rows.push([
      'note',
      '',
      n.playerName,
      n.pinned ? 'pinned' : 'note',
      'active',
      n.content,
      n.author,
      n.createdAt,
      '',
    ].map(escapeCsvCell).join(','));
  }
  for (const appeal of Object.values(snapshot.appeals)) {
    rows.push([
      'ban-appeal',
      '',
      appeal.playerName,
      appeal.status,
      appeal.status,
      appeal.note,
      appeal.updatedBy,
      appeal.updatedAt,
      '',
    ].map(escapeCsvCell).join(','));
  }
  return rows.join('\r\n');
}

async function readRecordsJson(filePath: string): Promise<unknown> {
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

async function atomicWriteRecords(filePath: string, data: RecordsFile): Promise<void> {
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

function normalizeId(input: unknown, maxLen = 128): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, maxLen);
}

function normalizeName(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, 80);
}

function normalizeText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, maxLen);
}

function maskWebhookUrl(url: string): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.hostname}/••••`;
  } catch {
    return '••••';
  }
}

function isStrikeActiveByPolicy(warning: PlayerWarningRecord, policy: PlayerModerationPolicy, nowMs = Date.now()): boolean {
  if (!warning.active || warning.severity !== 'strike') return false;
  if (policy.strikeExpiryDays <= 0) return true;
  const createdMs = Date.parse(warning.createdAt);
  if (Number.isNaN(createdMs)) return true;
  return nowMs - createdMs <= policy.strikeExpiryDays * 86_400_000;
}

export class PlayerRecordsManager extends EventEmitter {
  private readonly filePath: string;
  private readonly bedrockConsole: BedrockConsole;
  private warnings: PlayerWarningRecord[] = [];
  private notes: PlayerStaffNote[] = [];
  private events: PlayerLiveEvent[] = [];
  private sessions: PlayerSessionSegment[] = [];
  private tags: Record<string, string[]> = {};
  private frozen: PlayerFrozenState[] = [];
  private waypoints: PlayerWaypoint[] = DEFAULT_WAYPOINTS.map((w) => ({ ...w }));
  private announcements: PlayerAnnouncementTemplate[] = DEFAULT_ANNOUNCEMENTS.map((a) => ({ ...a }));
  private kits: PlayerKit[] = DEFAULT_KITS.map((k) => ({ ...k, items: k.items.map((i) => ({ ...i })) }));
  private macros: PlayerMacro[] = DEFAULT_MACROS.map((m) => ({ ...m, steps: m.steps.map((s) => ({ ...s })) }));
  private appeals: Record<string, PlayerBanAppeal> = {};
  private policy: PlayerModerationPolicy = { ...DEFAULT_POLICY, webhookEvents: { ...DEFAULT_POLICY.webhookEvents } };
  private nextCaseNumber = 1001;
  private openSessionStarts = new Map<string, { startedAt: string; name: string }>();
  private queue: Promise<void> = Promise.resolve();
  private readonly onPlayer = (event: PlayerLifecycleDetails) => {
    void this.handlePlayerLifecycle(event).catch(() => undefined);
  };

  constructor(dataDirectory: string, bedrockConsole: BedrockConsole) {
    super();
    this.filePath = path.join(dataDirectory, 'player-records.json');
    this.bedrockConsole = bedrockConsole;
    this.bedrockConsole.on('player', this.onPlayer);
  }

  async initialize(): Promise<void> {
    await mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const raw = await readRecordsJson(this.filePath);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const record = raw as Record<string, unknown>;
    if (record.schemaVersion !== 1 && record.schemaVersion !== RECORDS_SCHEMA) return;

    let highestCase = 1000;
    if (Array.isArray(record.warnings)) {
      this.warnings = record.warnings
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        .map((item): PlayerWarningRecord | null => {
          const id = normalizeId(item.id);
          const playerId = normalizeId(item.playerId);
          const playerName = normalizeName(item.playerName);
          const reason = normalizeText(item.reason, 240);
          const severity: PlayerWarningSeverity = item.severity === 'strike' ? 'strike' : 'warning';
          const createdBy = normalizeName(item.createdBy) || 'staff';
          const createdAt = typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt))
            ? item.createdAt
            : new Date().toISOString();
          if (!id || !playerId || !playerName || !reason) return null;
          const caseNumber = typeof item.caseNumber === 'number' && Number.isFinite(item.caseNumber) && item.caseNumber >= 1000
            ? Math.floor(item.caseNumber)
            : undefined;
          if (caseNumber && caseNumber > highestCase) highestCase = caseNumber;
          return {
            id,
            caseNumber,
            playerId,
            playerName,
            reason,
            severity,
            active: item.active !== false,
            createdBy,
            createdAt,
            resolvedAt: typeof item.resolvedAt === 'string' && !Number.isNaN(Date.parse(item.resolvedAt)) ? item.resolvedAt : null,
            resolvedBy: typeof item.resolvedBy === 'string' ? item.resolvedBy.slice(0, 80) : null,
            notifiedInGame: Boolean(item.notifiedInGame),
          };
        })
        .filter((item): item is PlayerWarningRecord => item !== null)
        .slice(0, MAX_WARNINGS);
    }

    const storedNext = typeof record.nextCaseNumber === 'number' && Number.isFinite(record.nextCaseNumber)
      ? Math.floor(record.nextCaseNumber)
      : highestCase + 1;
    this.nextCaseNumber = Math.max(1001, storedNext, highestCase + 1);
    for (const w of this.warnings) {
      if (!w.caseNumber) {
        w.caseNumber = this.nextCaseNumber++;
      }
    }

    if (Array.isArray(record.notes)) {
      this.notes = record.notes
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        .map((item): PlayerStaffNote | null => {
          const id = normalizeId(item.id);
          const playerId = normalizeId(item.playerId);
          const playerName = normalizeName(item.playerName);
          const content = normalizeText(item.content, 500);
          const author = normalizeName(item.author) || 'staff';
          const createdAt = typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt))
            ? item.createdAt
            : new Date().toISOString();
          if (!id || !playerId || !content) return null;
          return { id, playerId, playerName: playerName || playerId, content, author, createdAt, pinned: Boolean(item.pinned) };
        })
        .filter((item): item is PlayerStaffNote => item !== null)
        .slice(0, MAX_NOTES);
    }

    if (Array.isArray(record.events)) {
      this.events = record.events
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        .map((item): PlayerLiveEvent | null => {
          const id = normalizeId(item.id);
          const type = normalizeId(item.type, 24) as PlayerLiveEventType;
          const playerId = normalizeId(item.playerId);
          const playerName = normalizeName(item.playerName);
          const summary = normalizeText(item.summary, 280);
          const actor = normalizeName(item.actor) || 'system';
          const timestamp = typeof item.timestamp === 'string' && !Number.isNaN(Date.parse(item.timestamp))
            ? item.timestamp
            : new Date().toISOString();
          if (!id || !type || !summary) return null;
          const durationSeconds = typeof item.durationSeconds === 'number' && Number.isFinite(item.durationSeconds) && item.durationSeconds >= 0
            ? Math.floor(item.durationSeconds)
            : null;
          return { id, type, playerId, playerName, summary, actor, timestamp, durationSeconds };
        })
        .filter((item): item is PlayerLiveEvent => item !== null)
        .slice(0, MAX_EVENTS);
    }

    if (Array.isArray(record.sessions)) {
      this.sessions = record.sessions
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        .map((item): PlayerSessionSegment | null => {
          const id = normalizeId(item.id);
          const playerId = normalizeId(item.playerId);
          const playerName = normalizeName(item.playerName);
          const startedAt = typeof item.startedAt === 'string' && !Number.isNaN(Date.parse(item.startedAt)) ? item.startedAt : '';
          const endedAt = typeof item.endedAt === 'string' && !Number.isNaN(Date.parse(item.endedAt)) ? item.endedAt : null;
          const durationSeconds = typeof item.durationSeconds === 'number' && Number.isFinite(item.durationSeconds) && item.durationSeconds >= 0
            ? Math.floor(item.durationSeconds)
            : 0;
          if (!id || !playerId || !startedAt) return null;
          return { id, playerId, playerName: playerName || playerId, startedAt, endedAt, durationSeconds };
        })
        .filter((item): item is PlayerSessionSegment => item !== null)
        .slice(0, MAX_SESSIONS);
    }

    if (record.tags && typeof record.tags === 'object' && !Array.isArray(record.tags)) {
      const parsed: Record<string, string[]> = {};
      for (const [key, list] of Object.entries(record.tags as Record<string, unknown>)) {
        if (!Array.isArray(list)) continue;
        const normKey = key.trim().toLowerCase().slice(0, 80);
        if (!normKey) continue;
        const clean = [...new Set(list.map(sanitizeTag).filter(Boolean))].slice(0, MAX_TAGS_PER_PLAYER);
        if (clean.length > 0) parsed[normKey] = clean;
      }
      this.tags = parsed;
    }

    if (Array.isArray(record.frozen)) {
      this.frozen = record.frozen
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        .map((item): PlayerFrozenState | null => {
          const playerId = normalizeId(item.playerId);
          const playerName = normalizeName(item.playerName);
          if (!playerId || !playerName) return null;
          const prevMode = typeof item.previousGamemode === 'string' && ['survival', 'creative', 'adventure', 'spectator'].includes(item.previousGamemode)
            ? (item.previousGamemode as GameMode | 'spectator')
            : null;
          return {
            playerId,
            playerName,
            reason: normalizeText(item.reason, 200) || 'Temporarily frozen by staff',
            frozenBy: normalizeName(item.frozenBy) || 'staff',
            frozenAt: typeof item.frozenAt === 'string' && !Number.isNaN(Date.parse(item.frozenAt)) ? item.frozenAt : new Date().toISOString(),
            previousGamemode: prevMode,
            waypointId: typeof item.waypointId === 'string' ? item.waypointId.slice(0, 80) : null,
          };
        })
        .filter((item): item is PlayerFrozenState => item !== null);
    }

    if (Array.isArray(record.waypoints) && record.waypoints.length > 0) {
      const parsed = record.waypoints
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        .map((item): PlayerWaypoint | null => {
          const id = normalizeId(item.id, 80);
          const name = normalizeText(item.name, 48);
          const x = Number(item.x);
          const y = Number(item.y);
          const z = Number(item.z);
          const dimension: PlayerDimension = item.dimension === 'nether' || item.dimension === 'the_end' ? item.dimension : 'overworld';
          if (!id || !name || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
          return { id, name, x, y, z, dimension, isJail: Boolean(item.isJail) };
        })
        .filter((item): item is PlayerWaypoint => item !== null)
        .slice(0, MAX_WAYPOINTS);
      if (parsed.length > 0) this.waypoints = parsed;
    }

    if (Array.isArray(record.announcements) && record.announcements.length > 0) {
      const parsed = record.announcements
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        .map((item): PlayerAnnouncementTemplate | null => {
          const id = normalizeId(item.id, 80);
          const label = normalizeText(item.label, 48);
          const mode = item.mode === 'actionbar' || item.mode === 'chat' ? item.mode : 'title';
          const title = sanitizeBedrockText(item.title, 160);
          const subtitle = sanitizeBedrockText(item.subtitle, 160);
          if (!id || !label || !title) return null;
          return { id, label, mode, title, subtitle };
        })
        .filter((item): item is PlayerAnnouncementTemplate => item !== null)
        .slice(0, MAX_ANNOUNCEMENTS);
      if (parsed.length > 0) this.announcements = parsed;
    }

    if (Array.isArray(record.kits) && record.kits.length > 0) {
      const parsed = record.kits
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        .map((item): PlayerKit | null => {
          const id = normalizeId(item.id, 80);
          const name = normalizeText(item.name, 48);
          const description = normalizeText(item.description, 160);
          if (!id || !name || !Array.isArray(item.items)) return null;
          const items: PlayerKitItem[] = item.items
            .filter((i): i is Record<string, unknown> => Boolean(i && typeof i === 'object'))
            .map((i) => ({
              item: typeof i.item === 'string' ? i.item.trim().toLowerCase() : '',
              amount: Math.max(1, Math.min(64, Math.round(Number(i.amount) || 1))),
            }))
            .filter((i) => ALLOWED_KIT_ITEMS.has(i.item))
            .slice(0, 12);
          if (items.length === 0) return null;
          return { id, name, description, items };
        })
        .filter((item): item is PlayerKit => item !== null)
        .slice(0, MAX_KITS);
      if (parsed.length > 0) this.kits = parsed;
    }

    if (Array.isArray(record.macros) && record.macros.length > 0) {
      const parsed = record.macros
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        .map((item): PlayerMacro | null => {
          const id = normalizeId(item.id, 80);
          const name = normalizeText(item.name, 48);
          const description = normalizeText(item.description, 180);
          if (!id || !name || !Array.isArray(item.steps)) return null;
          const steps = item.steps
            .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
            .map((s): PlayerMacroStep | null => {
              const kind = typeof s.kind === 'string' ? (s.kind.trim() as PlayerMacroStepKind) : null;
              if (!kind || !ALLOWED_MACRO_STEPS.has(kind)) return null;
              return {
                kind,
                value: typeof s.value === 'string' ? sanitizeBedrockText(s.value, 100) : undefined,
                amount: Number.isFinite(Number(s.amount)) ? Math.max(1, Math.min(100, Math.round(Number(s.amount)))) : undefined,
                durationSeconds: Number.isFinite(Number(s.durationSeconds)) ? Math.max(5, Math.min(3600, Math.round(Number(s.durationSeconds)))) : undefined,
                amplifier: Number.isFinite(Number(s.amplifier)) ? Math.max(0, Math.min(5, Math.round(Number(s.amplifier)))) : undefined,
                subtitle: typeof s.subtitle === 'string' ? sanitizeBedrockText(s.subtitle, 120) : undefined,
              };
            })
            .filter((s): s is PlayerMacroStep => s !== null)
            .slice(0, 10);
          if (steps.length === 0) return null;
          return { id, name, description, steps };
        })
        .filter((item): item is PlayerMacro => item !== null)
        .slice(0, MAX_MACROS);
      if (parsed.length > 0) this.macros = parsed;
    }

    if (record.appeals && typeof record.appeals === 'object' && !Array.isArray(record.appeals)) {
      const parsed: Record<string, PlayerBanAppeal> = {};
      for (const [banId, val] of Object.entries(record.appeals as Record<string, unknown>)) {
        if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
        const item = val as Record<string, unknown>;
        const status: BanAppealStatus = item.status === 'approved' || item.status === 'denied' ? item.status : 'open';
        parsed[banId] = {
          banId,
          playerName: normalizeName(item.playerName) || 'Unknown',
          status,
          note: normalizeText(item.note, 400),
          updatedBy: normalizeName(item.updatedBy) || 'admin',
          updatedAt: typeof item.updatedAt === 'string' && !Number.isNaN(Date.parse(item.updatedAt)) ? item.updatedAt : new Date().toISOString(),
        };
      }
      this.appeals = parsed;
    }

    if (record.policy && typeof record.policy === 'object' && !Array.isArray(record.policy)) {
      const p = record.policy as Record<string, unknown>;
      const we = (p.webhookEvents && typeof p.webhookEvents === 'object' && !Array.isArray(p.webhookEvents))
        ? (p.webhookEvents as Record<string, unknown>)
        : {};
      this.policy = {
        strikeThreshold: Number.isFinite(Number(p.strikeThreshold)) ? Math.max(2, Math.min(10, Math.round(Number(p.strikeThreshold)))) : 3,
        strikeExpiryDays: Number.isFinite(Number(p.strikeExpiryDays)) ? Math.max(0, Math.min(365, Math.round(Number(p.strikeExpiryDays)))) : 30,
        escalationAction: p.escalationAction === 'auto-freeze-note' || p.escalationAction === 'staff-alert' ? p.escalationAction : 'suggest-ban',
        webhookEnabled: Boolean(p.webhookEnabled),
        webhookUrl: typeof p.webhookUrl === 'string' ? p.webhookUrl.trim().slice(0, 400) : '',
        webhookEvents: {
          onJoinFlagged: we.onJoinFlagged !== false,
          onStrikeThreshold: we.onStrikeThreshold !== false,
          onKick: Boolean(we.onKick),
          onBan: we.onBan !== false,
          onFreeze: we.onFreeze !== false,
        },
      };
    }
  }

  getSnapshot(options?: { maskWebhook?: boolean }): PlayerRecordsSnapshot {
    const mask = options?.maskWebhook ?? false;
    return {
      warnings: this.warnings.map((w) => ({ ...w })),
      notes: this.notes.map((n) => ({ ...n })),
      events: this.events.map((e) => ({ ...e })),
      sessions: this.sessions.map((s) => ({ ...s })),
      tags: Object.fromEntries(Object.entries(this.tags).map(([k, v]) => [k, [...v]])),
      frozen: this.frozen.map((f) => ({ ...f })),
      waypoints: this.waypoints.map((w) => ({ ...w })),
      announcements: this.announcements.map((a) => ({ ...a })),
      kits: this.kits.map((k) => ({ ...k, items: k.items.map((i) => ({ ...i })) })),
      macros: this.macros.map((m) => ({ ...m, steps: m.steps.map((s) => ({ ...s })) })),
      appeals: Object.fromEntries(Object.entries(this.appeals).map(([k, v]) => [k, { ...v }])),
      policy: {
        ...this.policy,
        webhookUrl: mask ? maskWebhookUrl(this.policy.webhookUrl) : this.policy.webhookUrl,
        webhookEvents: { ...this.policy.webhookEvents },
      },
      nextCaseNumber: this.nextCaseNumber,
    };
  }

  getWebhookConfig(): { enabled: boolean; url: string; events: PlayerModerationPolicy['webhookEvents'] } {
    return {
      enabled: this.policy.webhookEnabled,
      url: this.policy.webhookUrl,
      events: { ...this.policy.webhookEvents },
    };
  }

  async notifyWebhook(
    eventKey: keyof PlayerModerationPolicy['webhookEvents'],
    title: string,
    description: string,
  ): Promise<void> {
    if (!this.policy.webhookEnabled || !this.policy.webhookUrl || !this.policy.webhookEvents[eventKey]) return;
    await sendWebhookPayload(this.policy.webhookUrl, title, description).catch(() => undefined);
  }

  countActiveStrikesFor(playerName: string): number {
    const key = playerName.trim().toLowerCase();
    return this.warnings.filter((w) => w.playerName.toLowerCase() === key && isStrikeActiveByPolicy(w, this.policy)).length;
  }

  async addWarning(input: {
    playerId: string;
    playerName: string;
    reason: string;
    severity: PlayerWarningSeverity;
    createdBy: string;
    notifiedInGame: boolean;
  }): Promise<{ warning: PlayerWarningRecord; event: PlayerLiveEvent; activeStrikes: number }> {
    const result = await this.enqueue(async () => {
      const playerId = normalizeId(input.playerId);
      const playerName = normalizeName(input.playerName);
      const reason = normalizeText(input.reason, 240);
      if (!playerId || !playerName) throw new Error('Player ID and gamertag are required.');
      if (!reason) throw new Error('Enter a reason for this warning or strike.');
      const severity: PlayerWarningSeverity = input.severity === 'strike' ? 'strike' : 'warning';
      const now = new Date().toISOString();
      const caseNumber = this.nextCaseNumber++;
      const warning: PlayerWarningRecord = {
        id: randomUUID(),
        caseNumber,
        playerId,
        playerName,
        reason,
        severity,
        active: true,
        createdBy: normalizeName(input.createdBy) || 'staff',
        createdAt: now,
        resolvedAt: null,
        resolvedBy: null,
        notifiedInGame: Boolean(input.notifiedInGame),
      };
      this.warnings = [warning, ...this.warnings].slice(0, MAX_WARNINGS);
      const event = this.appendEventInternal({
        type: severity,
        playerId,
        playerName,
        summary: `Case #${caseNumber} ${severity === 'strike' ? 'Strike' : 'Warning'}: ${reason}`,
        actor: warning.createdBy,
        timestamp: now,
        durationSeconds: null,
      });
      await this.persist();
      this.emit('event', event);
      this.emit('change');
      const activeStrikes = this.countActiveStrikesFor(playerName);
      return { warning, event, activeStrikes };
    });

    if (result.warning.severity === 'strike' && result.activeStrikes >= this.policy.strikeThreshold) {
      void this.notifyWebhook(
        'onStrikeThreshold',
        `Strike Threshold Reached (${result.activeStrikes}/${this.policy.strikeThreshold})`,
        `${result.warning.playerName} reached ${result.activeStrikes} active strikes (Case #${result.warning.caseNumber}): ${result.warning.reason}`,
      );
    }
    return result;
  }

  async setWarningActive(id: string, active: boolean, actor: string): Promise<PlayerWarningRecord | null> {
    return this.enqueue(async () => {
      const target = this.warnings.find((w) => w.id === id);
      if (!target) return null;
      const now = new Date().toISOString();
      target.active = active;
      target.resolvedAt = active ? null : now;
      target.resolvedBy = active ? null : normalizeName(actor) || 'admin';
      const caseTag = target.caseNumber ? `Case #${target.caseNumber} ` : '';
      const event = this.appendEventInternal({
        type: target.severity,
        playerId: target.playerId,
        playerName: target.playerName,
        summary: active
          ? `Reopened ${caseTag}${target.severity}: ${target.reason}`
          : `Resolved ${caseTag}${target.severity}: ${target.reason}`,
        actor: normalizeName(actor) || 'admin',
        timestamp: now,
        durationSeconds: null,
      });
      await this.persist();
      this.emit('event', event);
      this.emit('change');
      return { ...target };
    });
  }

  async deleteWarning(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const next = this.warnings.filter((w) => w.id !== id);
      if (next.length === this.warnings.length) return false;
      this.warnings = next;
      await this.persist();
      this.emit('change');
      return true;
    });
  }

  async addNote(input: {
    playerId: string;
    playerName: string;
    content: string;
    author: string;
    pinned?: boolean;
  }): Promise<{ note: PlayerStaffNote; event: PlayerLiveEvent }> {
    return this.enqueue(async () => {
      const playerId = normalizeId(input.playerId);
      const playerName = normalizeName(input.playerName);
      const content = normalizeText(input.content, 500);
      if (!playerId || !playerName) throw new Error('Player ID and gamertag are required.');
      if (!content) throw new Error('Enter note content before saving.');
      const now = new Date().toISOString();
      const note: PlayerStaffNote = {
        id: randomUUID(),
        playerId,
        playerName,
        content,
        author: normalizeName(input.author) || 'staff',
        createdAt: now,
        pinned: Boolean(input.pinned),
      };
      this.notes = [note, ...this.notes].slice(0, MAX_NOTES);
      const event = this.appendEventInternal({
        type: 'note',
        playerId,
        playerName,
        summary: `Staff note added: ${content.slice(0, 96)}${content.length > 96 ? '…' : ''}`,
        actor: note.author,
        timestamp: now,
        durationSeconds: null,
      });
      await this.persist();
      this.emit('event', event);
      this.emit('change');
      return { note, event };
    });
  }

  async toggleNotePin(id: string): Promise<PlayerStaffNote | null> {
    return this.enqueue(async () => {
      const target = this.notes.find((n) => n.id === id);
      if (!target) return null;
      target.pinned = !target.pinned;
      await this.persist();
      this.emit('change');
      return { ...target };
    });
  }

  async deleteNote(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const next = this.notes.filter((n) => n.id !== id);
      if (next.length === this.notes.length) return false;
      this.notes = next;
      await this.persist();
      this.emit('change');
      return true;
    });
  }

  // Tags
  async setPlayerTag(playerName: string, rawTag: string, mode: 'add' | 'remove', actor: string): Promise<string[]> {
    return this.enqueue(async () => {
      const key = playerName.trim().toLowerCase();
      const tag = sanitizeTag(rawTag);
      if (!key || !tag) throw new Error('Enter a valid tag (letters, numbers, hyphen, or underscore).');
      const current = this.tags[key] ?? [];
      let next: string[];
      if (mode === 'add') {
        if (current.some((t) => t.toLowerCase() === tag.toLowerCase())) {
          next = current;
        } else {
          next = [...current, tag].slice(0, MAX_TAGS_PER_PLAYER);
        }
      } else {
        next = current.filter((t) => t.toLowerCase() !== tag.toLowerCase());
      }
      if (next.length === 0) delete this.tags[key];
      else this.tags[key] = next;

      const event = this.appendEventInternal({
        type: 'tag',
        playerId: playerName,
        playerName,
        summary: mode === 'add' ? `Tagged ${playerName} as "${tag}".` : `Removed tag "${tag}" from ${playerName}.`,
        actor: normalizeName(actor) || 'staff',
        timestamp: new Date().toISOString(),
        durationSeconds: null,
      });
      await this.persist();
      this.emit('event', event);
      this.emit('change');
      return [...next];
    });
  }

  // Freeze / Jail state
  async setFrozenState(entry: PlayerFrozenState | null, playerName: string, actor: string): Promise<PlayerFrozenState | null> {
    const result = await this.enqueue(async () => {
      const key = playerName.trim().toLowerCase();
      if (!entry) {
        const existed = this.frozen.find((f) => f.playerName.toLowerCase() === key);
        this.frozen = this.frozen.filter((f) => f.playerName.toLowerCase() !== key);
        const event = this.appendEventInternal({
          type: 'unfreeze',
          playerId: existed?.playerId ?? playerName,
          playerName,
          summary: `Released ${playerName} from freeze/holding.`,
          actor: normalizeName(actor) || 'staff',
          timestamp: new Date().toISOString(),
          durationSeconds: null,
        });
        await this.persist();
        this.emit('event', event);
        this.emit('change');
        return null;
      }
      this.frozen = [entry, ...this.frozen.filter((f) => f.playerName.toLowerCase() !== key)];
      const event = this.appendEventInternal({
        type: 'freeze',
        playerId: entry.playerId,
        playerName: entry.playerName,
        summary: `Froze ${entry.playerName}: ${entry.reason}`,
        actor: entry.frozenBy,
        timestamp: entry.frozenAt,
        durationSeconds: null,
      });
      await this.persist();
      this.emit('event', event);
      this.emit('change');
      return entry;
    });

    if (entry) {
      void this.notifyWebhook('onFreeze', 'Player Frozen', `${entry.playerName} frozen by ${entry.frozenBy}: ${entry.reason}`);
    }
    return result;
  }

  // Waypoints
  async upsertWaypoint(input: Omit<PlayerWaypoint, 'id'> & { id?: string }, actor: string): Promise<PlayerWaypoint> {
    return this.enqueue(async () => {
      const name = normalizeText(input.name, 48);
      if (!name) throw new Error('Enter a waypoint name.');
      const x = Math.round(Number(input.x) * 100) / 100;
      const y = Math.round(Number(input.y) * 100) / 100;
      const z = Math.round(Number(input.z) * 100) / 100;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || Math.abs(x) > 30_000_000 || Math.abs(z) > 30_000_000 || y < -64 || y > 320) {
        throw new Error('Enter valid world coordinates (X/Z within ±30M, Y between -64 and 320).');
      }
      const dimension: PlayerDimension = input.dimension === 'nether' || input.dimension === 'the_end' ? input.dimension : 'overworld';
      const wp: PlayerWaypoint = {
        id: input.id ? normalizeId(input.id, 80) : `wp-${randomUUID().slice(0, 8)}`,
        name,
        x,
        y,
        z,
        dimension,
        isJail: Boolean(input.isJail),
      };
      if (wp.isJail) {
        this.waypoints = this.waypoints.map((item) => ({ ...item, isJail: false }));
      }
      const idx = this.waypoints.findIndex((item) => item.id === wp.id);
      if (idx >= 0) this.waypoints[idx] = wp;
      else this.waypoints = [...this.waypoints, wp].slice(0, MAX_WAYPOINTS);

      const event = this.appendEventInternal({
        type: 'waypoint',
        playerId: 'server',
        playerName: 'Waypoints',
        summary: `Saved waypoint "${wp.name}" (${wp.x}, ${wp.y}, ${wp.z}).`,
        actor: normalizeName(actor) || 'staff',
        timestamp: new Date().toISOString(),
        durationSeconds: null,
      });
      await this.persist();
      this.emit('event', event);
      this.emit('change');
      return { ...wp };
    });
  }

  async deleteWaypoint(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const next = this.waypoints.filter((w) => w.id !== id);
      if (next.length === this.waypoints.length) return false;
      this.waypoints = next;
      await this.persist();
      this.emit('change');
      return true;
    });
  }

  // Announcements
  async upsertAnnouncement(input: Omit<PlayerAnnouncementTemplate, 'id'> & { id?: string }): Promise<PlayerAnnouncementTemplate> {
    return this.enqueue(async () => {
      const label = normalizeText(input.label, 48);
      const mode = input.mode === 'actionbar' || input.mode === 'chat' ? input.mode : 'title';
      const title = sanitizeBedrockText(input.title, 160);
      const subtitle = sanitizeBedrockText(input.subtitle, 160);
      if (!label || !title) throw new Error('Enter a template label and message.');
      const tpl: PlayerAnnouncementTemplate = {
        id: input.id ? normalizeId(input.id, 80) : `ann-${randomUUID().slice(0, 8)}`,
        label,
        mode,
        title,
        subtitle,
      };
      const idx = this.announcements.findIndex((a) => a.id === tpl.id);
      if (idx >= 0) this.announcements[idx] = tpl;
      else this.announcements = [...this.announcements, tpl].slice(0, MAX_ANNOUNCEMENTS);
      await this.persist();
      this.emit('change');
      return { ...tpl };
    });
  }

  async deleteAnnouncement(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const next = this.announcements.filter((a) => a.id !== id);
      if (next.length === this.announcements.length) return false;
      this.announcements = next;
      await this.persist();
      this.emit('change');
      return true;
    });
  }

  // Kits
  async upsertKit(input: Omit<PlayerKit, 'id'> & { id?: string }): Promise<PlayerKit> {
    return this.enqueue(async () => {
      const name = normalizeText(input.name, 48);
      const description = normalizeText(input.description, 160);
      if (!name) throw new Error('Enter a kit name.');
      const items = (input.items ?? [])
        .map((i) => ({ item: String(i.item ?? '').trim().toLowerCase(), amount: Math.max(1, Math.min(64, Math.round(Number(i.amount) || 1))) }))
        .filter((i) => ALLOWED_KIT_ITEMS.has(i.item))
        .slice(0, 12);
      if (items.length === 0) throw new Error('Add at least one supported item to the kit.');
      const kit: PlayerKit = {
        id: input.id ? normalizeId(input.id, 80) : `kit-${randomUUID().slice(0, 8)}`,
        name,
        description,
        items,
      };
      const idx = this.kits.findIndex((k) => k.id === kit.id);
      if (idx >= 0) this.kits[idx] = kit;
      else this.kits = [...this.kits, kit].slice(0, MAX_KITS);
      await this.persist();
      this.emit('change');
      return { ...kit, items: kit.items.map((i) => ({ ...i })) };
    });
  }

  async deleteKit(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const next = this.kits.filter((k) => k.id !== id);
      if (next.length === this.kits.length) return false;
      this.kits = next;
      await this.persist();
      this.emit('change');
      return true;
    });
  }

  // Macros
  async upsertMacro(input: Omit<PlayerMacro, 'id'> & { id?: string }): Promise<PlayerMacro> {
    return this.enqueue(async () => {
      const name = normalizeText(input.name, 48);
      const description = normalizeText(input.description, 180);
      if (!name) throw new Error('Enter a macro name.');
      const steps: PlayerMacroStep[] = (input.steps ?? [])
        .filter((s) => s && ALLOWED_MACRO_STEPS.has(s.kind))
        .map((s) => ({
          kind: s.kind,
          value: typeof s.value === 'string' ? sanitizeBedrockText(s.value, 100) : undefined,
          amount: Number.isFinite(Number(s.amount)) ? Math.max(1, Math.min(100, Math.round(Number(s.amount)))) : undefined,
          durationSeconds: Number.isFinite(Number(s.durationSeconds)) ? Math.max(5, Math.min(3600, Math.round(Number(s.durationSeconds)))) : undefined,
          amplifier: Number.isFinite(Number(s.amplifier)) ? Math.max(0, Math.min(5, Math.round(Number(s.amplifier)))) : undefined,
          subtitle: typeof s.subtitle === 'string' ? sanitizeBedrockText(s.subtitle, 120) : undefined,
        }))
        .slice(0, 10);
      if (steps.length === 0) throw new Error('Add at least one step to this macro.');
      const macro: PlayerMacro = {
        id: input.id ? normalizeId(input.id, 80) : `macro-${randomUUID().slice(0, 8)}`,
        name,
        description,
        steps,
      };
      const idx = this.macros.findIndex((m) => m.id === macro.id);
      if (idx >= 0) this.macros[idx] = macro;
      else this.macros = [...this.macros, macro].slice(0, MAX_MACROS);
      await this.persist();
      this.emit('change');
      return { ...macro, steps: macro.steps.map((s) => ({ ...s })) };
    });
  }

  async deleteMacro(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const next = this.macros.filter((m) => m.id !== id);
      if (next.length === this.macros.length) return false;
      this.macros = next;
      await this.persist();
      this.emit('change');
      return true;
    });
  }

  // Ban appeals
  async upsertAppeal(input: { banId: string; playerName: string; status: BanAppealStatus; note: string; actor: string }): Promise<PlayerBanAppeal> {
    return this.enqueue(async () => {
      const banId = normalizeId(input.banId, 128);
      if (!banId) throw new Error('Ban ID is required.');
      const status: BanAppealStatus = input.status === 'approved' || input.status === 'denied' ? input.status : 'open';
      const appeal: PlayerBanAppeal = {
        banId,
        playerName: normalizeName(input.playerName) || 'Unknown',
        status,
        note: normalizeText(input.note, 400),
        updatedBy: normalizeName(input.actor) || 'admin',
        updatedAt: new Date().toISOString(),
      };
      this.appeals[banId] = appeal;
      const event = this.appendEventInternal({
        type: 'appeal',
        playerId: banId,
        playerName: appeal.playerName,
        summary: `Ban appeal for ${appeal.playerName} marked ${status}.`,
        actor: appeal.updatedBy,
        timestamp: appeal.updatedAt,
        durationSeconds: null,
      });
      await this.persist();
      this.emit('event', event);
      this.emit('change');
      return { ...appeal };
    });
  }

  // Policy & webhook settings
  async updatePolicy(patch: Partial<PlayerModerationPolicy>): Promise<PlayerModerationPolicy> {
    if (typeof patch.webhookUrl === 'string' && patch.webhookUrl.trim() && !patch.webhookUrl.includes('••••')) {
      const checked = await validateWebhookUrl(patch.webhookUrl);
      if (!checked.ok) throw new Error(checked.error);
    }
    return this.enqueue(async () => {
      const nextUrl = typeof patch.webhookUrl === 'string'
        ? (patch.webhookUrl.includes('••••') ? this.policy.webhookUrl : patch.webhookUrl.trim().slice(0, 400))
        : this.policy.webhookUrl;
      this.policy = {
        strikeThreshold: Number.isFinite(Number(patch.strikeThreshold))
          ? Math.max(2, Math.min(10, Math.round(Number(patch.strikeThreshold))))
          : this.policy.strikeThreshold,
        strikeExpiryDays: Number.isFinite(Number(patch.strikeExpiryDays))
          ? Math.max(0, Math.min(365, Math.round(Number(patch.strikeExpiryDays))))
          : this.policy.strikeExpiryDays,
        escalationAction: patch.escalationAction === 'auto-freeze-note' || patch.escalationAction === 'staff-alert' || patch.escalationAction === 'suggest-ban'
          ? patch.escalationAction
          : this.policy.escalationAction,
        webhookEnabled: typeof patch.webhookEnabled === 'boolean' ? patch.webhookEnabled : this.policy.webhookEnabled,
        webhookUrl: nextUrl,
        webhookEvents: patch.webhookEvents
          ? {
              onJoinFlagged: Boolean(patch.webhookEvents.onJoinFlagged),
              onStrikeThreshold: Boolean(patch.webhookEvents.onStrikeThreshold),
              onKick: Boolean(patch.webhookEvents.onKick),
              onBan: Boolean(patch.webhookEvents.onBan),
              onFreeze: Boolean(patch.webhookEvents.onFreeze),
            }
          : this.policy.webhookEvents,
      };
      await this.persist();
      this.emit('change');
      return { ...this.policy, webhookUrl: maskWebhookUrl(this.policy.webhookUrl), webhookEvents: { ...this.policy.webhookEvents } };
    });
  }

  async recordEvent(input: {
    type: PlayerLiveEventType;
    playerId: string;
    playerName: string;
    summary: string;
    actor: string;
    durationSeconds?: number | null;
  }): Promise<PlayerLiveEvent> {
    const event = await this.enqueue(async () => {
      const created = this.appendEventInternal({
        type: input.type,
        playerId: normalizeId(input.playerId),
        playerName: normalizeName(input.playerName),
        summary: normalizeText(input.summary, 280),
        actor: normalizeName(input.actor) || 'system',
        timestamp: new Date().toISOString(),
        durationSeconds: input.durationSeconds ?? null,
      });
      await this.persist();
      this.emit('event', created);
      this.emit('change');
      return created;
    });

    if (input.type === 'kick') {
      void this.notifyWebhook('onKick', 'Player Kicked', input.summary);
    } else if (input.type === 'ban') {
      void this.notifyWebhook('onBan', 'Player Banned', input.summary);
    }
    return event;
  }

  async closeAllOpenSessions(): Promise<void> {
    if (this.openSessionStarts.size === 0) return;
    await this.enqueue(async () => {
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      for (const [playerId, open] of this.openSessionStarts) {
        const durationSeconds = Math.max(0, Math.floor((nowMs - Date.parse(open.startedAt)) / 1000));
        this.sessions = [
          {
            id: randomUUID(),
            playerId,
            playerName: open.name,
            startedAt: open.startedAt,
            endedAt: now,
            durationSeconds,
          },
          ...this.sessions,
        ].slice(0, MAX_SESSIONS);
        const event = this.appendEventInternal({
          type: 'leave',
          playerId,
          playerName: open.name,
          summary: `${open.name} disconnected (server stopped).`,
          actor: 'server',
          timestamp: now,
          durationSeconds,
        });
        this.emit('event', event);
      }
      this.openSessionStarts.clear();
      await this.persist();
      this.emit('change');
    });
  }

  async shutdown(): Promise<void> {
    this.bedrockConsole.removeListener('player', this.onPlayer);
    await this.queue;
  }

  private async handlePlayerLifecycle(details: PlayerLifecycleDetails): Promise<void> {
    let joinedFlagged: { name: string; reason: string } | null = null;
    await this.enqueue(async () => {
      const playerId = normalizeId(details.playerKey);
      const playerName = normalizeName(details.name);
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();

      if (details.action === 'connected') {
        if (!this.openSessionStarts.has(playerId)) {
          this.openSessionStarts.set(playerId, { startedAt: now, name: playerName });
        }
        const event = this.appendEventInternal({
          type: 'join',
          playerId,
          playerName,
          summary: `${playerName} joined the server.`,
          actor: 'server',
          timestamp: now,
          durationSeconds: null,
        });
        await this.persist();
        this.emit('event', event);
        this.emit('change');

        const activeStrikes = this.countActiveStrikesFor(playerName);
        const isWatched = (this.tags[playerName.toLowerCase()] ?? []).some((t) => t.toLowerCase() === 'watchlist');
        const isFrozen = this.frozen.some((f) => f.playerName.toLowerCase() === playerName.toLowerCase());
        if (isFrozen) {
          joinedFlagged = { name: playerName, reason: 'currently frozen/in holding' };
        } else if (activeStrikes >= this.policy.strikeThreshold || isWatched) {
          joinedFlagged = { name: playerName, reason: isWatched ? 'tagged Watchlist' : `${activeStrikes} active strikes` };
        }
      } else {
        const open = this.openSessionStarts.get(playerId);
        let durationSeconds: number | null = null;
        if (open) {
          durationSeconds = Math.max(0, Math.floor((nowMs - Date.parse(open.startedAt)) / 1000));
          this.sessions = [
            {
              id: randomUUID(),
              playerId,
              playerName,
              startedAt: open.startedAt,
              endedAt: now,
              durationSeconds,
            },
            ...this.sessions,
          ].slice(0, MAX_SESSIONS);
          this.openSessionStarts.delete(playerId);
        }
        const event = this.appendEventInternal({
          type: 'leave',
          playerId,
          playerName,
          summary: durationSeconds !== null
            ? `${playerName} left the server.`
            : `${playerName} disconnected.`,
          actor: 'server',
          timestamp: now,
          durationSeconds,
        });
        await this.persist();
        this.emit('event', event);
        this.emit('change');
      }
    });

    if (joinedFlagged) {
      const flagged = joinedFlagged as { name: string; reason: string };
      void this.notifyWebhook('onJoinFlagged', 'Flagged Player Joined', `${flagged.name} joined (${flagged.reason}).`);
    }
  }

  private appendEventInternal(input: Omit<PlayerLiveEvent, 'id'>): PlayerLiveEvent {
    const event: PlayerLiveEvent = {
      id: randomUUID(),
      ...input,
    };
    this.events = [event, ...this.events].slice(0, MAX_EVENTS);
    return event;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  private async persist(): Promise<void> {
    await atomicWriteRecords(this.filePath, {
      schemaVersion: RECORDS_SCHEMA,
      warnings: this.warnings,
      notes: this.notes,
      events: this.events,
      sessions: this.sessions,
      tags: this.tags,
      frozen: this.frozen,
      waypoints: this.waypoints,
      announcements: this.announcements,
      kits: this.kits,
      macros: this.macros,
      appeals: this.appeals,
      policy: this.policy,
      nextCaseNumber: this.nextCaseNumber,
    });
  }
}
