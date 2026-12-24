import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import yazl from 'yazl';
import type {
  GameMode,
  LiveMapBiomeCell,
  LiveMapDeathMarker,
  LiveMapEntityCategory,
  LiveMapEntityMarker,
  LiveMapGuiTriggerItem,
  LiveMapLevelDbStatus,
  LiveMapPackStatus,
  LiveMapPlayerMarker,
  LiveMapSettings,
  LiveMapSnapshot,
  LiveMapStructureMarker,
  LiveMapStructureType,
  LiveMapTerrainTile,
  LiveMapTrailPoint,
  PlayerDimension,
} from '../types/backend.ts';

export const LIVE_MAP_PREFIX = 'NC_MAP:';
export const COMPANION_PACK_VERSION = '2.2.0';
export const COMPANION_PACK_VERSION_TUPLE: [number, number, number] = [2, 2, 0];
export const COMPANION_PACK_UUID = '8e7a2b51-4a9e-4c6f-9c12-1b7d3e9f4a01';
export const COMPANION_PACK_MODULE_UUID = '8e7a2b51-4a9e-4c6f-9c12-1b7d3e9f4a02';
export const COMPANION_PACK_FOLDER = 'nebula_map_bridge';

const MAX_PACKET_LENGTH = 32_768;
const MAX_WORLD_COORD = 30_000_000;
const STALE_LIVE_MS = 18_000;
const BRIDGE_CONNECTED_MS = 12_000;
const MAX_LIVE_PLAYERS = 200;
const MAX_LIVE_ENTITIES = 250;
const MAX_STRUCTURES = 300;
const MAX_BIOME_CELLS_PER_DIM = 4_000;
const MAX_TERRAIN_TILES_PER_DIM = 800;
const MAX_DEATH_MARKERS = 16;
const MAX_TRAIL_POINTS = 40;

export const DEFAULT_LIVE_MAP_SETTINGS: LiveMapSettings = {
  enabled: true,
  sampleRadius: 80,
  maxEntities: 120,
  hideBridgeLogs: true,
  seedPreviewEnabled: true,
  autoInstallOnNewWorlds: true,
  inGameGuiEnabled: true,
  guiTriggerItem: 'compass',
  guiGiveTriggerItemOnJoin: false,
};

const VALID_GUI_TRIGGERS = new Set<LiveMapGuiTriggerItem>(['compass', 'recovery_compass', 'clock', 'none']);
const VALID_DIMENSIONS = new Set<PlayerDimension>(['overworld', 'nether', 'the_end']);
const VALID_STRUCTURE_TYPES = new Set<LiveMapStructureType>([
  'village', 'stronghold', 'fortress', 'bastion', 'monument',
  'temple', 'mansion', 'end_city', 'trial_chamber', 'ancient_city', 'outpost', 'portal', 'base', 'custom',
]);
const VALID_ENTITY_CATEGORIES = new Set<LiveMapEntityCategory>([
  'hostile', 'passive', 'item', 'vehicle', 'projectile', 'other',
]);

const HOSTILE_HINTS = [
  'zombie', 'skeleton', 'creeper', 'spider', 'enderman', 'witch', 'pillager',
  'vindicator', 'evoker', 'ravager', 'phantom', 'drowned', 'husk', 'stray',
  'blaze', 'ghast', 'magma_cube', 'slime', 'wither', 'piglin_brute', 'hoglin',
  'zoglin', 'warden', 'shulker', 'breeze', 'silverfish', 'endermite', 'guardian',
  'vex', 'bogged',
];
const PASSIVE_HINTS = [
  'cow', 'pig', 'sheep', 'chicken', 'horse', 'donkey', 'mule', 'llama', 'wolf',
  'cat', 'ocelot', 'fox', 'rabbit', 'bee', 'turtle', 'dolphin', 'axolotl', 'frog',
  'allay', 'sniffer', 'camel', 'armadillo', 'villager', 'wandering_trader', 'iron_golem',
  'snow_golem', 'bat', 'squid', 'glow_squid', 'salmon', 'cod', 'tropical_fish', 'pufferfish',
  'panda', 'polar_bear', 'parrot', 'goat', 'mooshroom', 'strider', 'piglin',
];
const VEHICLE_HINTS = ['boat', 'minecart', 'chest_boat'];
const PROJECTILE_HINTS = ['arrow', 'trident', 'fireball', 'snowball', 'egg', 'ender_pearl', 'wind_charge', 'potion'];

export function normalizeDimension(raw: unknown): PlayerDimension {
  if (typeof raw !== 'string') return 'overworld';
  const clean = raw.toLowerCase().replace(/^minecraft:/, '').trim();
  if (clean === 'nether' || clean === 'the_nether') return 'nether';
  if (clean === 'the_end' || clean === 'end') return 'the_end';
  return VALID_DIMENSIONS.has(clean as PlayerDimension) ? (clean as PlayerDimension) : 'overworld';
}

export function classifyEntityCategory(typeId: string, rawCategory?: unknown): LiveMapEntityCategory {
  if (typeof rawCategory === 'string' && VALID_ENTITY_CATEGORIES.has(rawCategory as LiveMapEntityCategory)) {
    return rawCategory as LiveMapEntityCategory;
  }
  const clean = typeId.toLowerCase().replace(/^minecraft:/, '');
  if (clean === 'item' || clean === 'xp_orb') return 'item';
  if (VEHICLE_HINTS.some((h) => clean.includes(h))) return 'vehicle';
  if (PROJECTILE_HINTS.some((h) => clean.includes(h))) return 'projectile';
  if (HOSTILE_HINTS.some((h) => clean.includes(h))) return 'hostile';
  if (PASSIVE_HINTS.some((h) => clean.includes(h))) return 'passive';
  return 'other';
}

export function formatEntityLabel(typeId: string): string {
  const clean = typeId.replace(/^minecraft:/i, '').replace(/[_-]+/g, ' ').trim();
  if (!clean) return 'Entity';
  return clean.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 48);
}

export function colorForSurfaceBlock(blockOrBiome: string, dimension: PlayerDimension, depthHint = 0): string {
  const s = blockOrBiome.toLowerCase().replace(/^minecraft:/, '');
  if (s.includes('lava') || s.includes('magma')) return '#E05A24';
  if (s.includes('water') || s.includes('kelp') || s.includes('seagrass') || s.includes('bubble')) {
    return depthHint >= 8 ? '#183B66' : depthHint >= 4 ? '#224E80' : '#2E68A1';
  }
  if (s.includes('ocean')) return s.includes('deep') ? '#183B66' : '#265991';
  if (s.includes('river')) return '#2E68A1';

  // Common player build materials (so bases, roofs & paths stand out clearly!)
  if (s.includes('oak_planks') || s.includes('oak_log') || s.includes('oak_stairs') || s.includes('oak_slab')) return '#A88753';
  if (s.includes('spruce_planks') || s.includes('spruce_log') || s.includes('dark_oak')) return '#6B4E31';
  if (s.includes('birch')) return '#D6C99B';
  if (s.includes('cherry_planks') || s.includes('cherry_log')) return '#D69CA9';
  if (s.includes('cherry_leaves') || s.includes('cherry')) return '#E397BC';
  if (s.includes('pale_oak') || s.includes('pale_moss')) return '#8C9196';
  if (s.includes('cobblestone') || s.includes('stone_bricks') || s.includes('andesite')) return '#7E828A';
  if (s.includes('copper')) return s.includes('oxidized') ? '#4E9A84' : '#B86E4A';
  if (s.includes('bricks') || s.includes('terracotta')) return '#9E543D';
  if (s.includes('glass') || s.includes('beacon')) return '#A8DCE8';
  if (s.includes('amethyst') || s.includes('purpur')) return '#8A56AC';
  if (s.includes('rail') || s.includes('path')) return '#9D8354';

  if (dimension === 'nether') {
    if (s.includes('warped')) return '#2A7A76';
    if (s.includes('crimson')) return '#7E2B3E';
    if (s.includes('basalt') || s.includes('blackstone')) return '#3D3B46';
    if (s.includes('soul')) return '#4B3A2E';
    if (s.includes('glowstone') || s.includes('shroomlight')) return '#E2BA5D';
    return '#6E282B';
  }
  if (dimension === 'the_end') {
    if (s.includes('obsidian')) return '#261D36';
    if (s.includes('void') || s.includes('air')) return '#120D1D';
    return '#C8BF8B';
  }

  if (s.includes('ice') || s.includes('snow') || s.includes('frozen') || s.includes('powder_snow')) return '#CFE0ED';
  if (s.includes('red_sand')) return '#B86438';
  if (s.includes('sand') || s.includes('desert') || s.includes('beach')) return '#D6C27D';
  if (s.includes('badlands') || s.includes('mesa')) return '#A85F42';
  if (s.includes('swamp') || s.includes('mangrove') || s.includes('mud')) return '#4E5C3E';
  if (s.includes('jungle') || s.includes('bamboo')) return '#387A2A';
  if (s.includes('spruce') || s.includes('taiga') || s.includes('podzol')) return '#3B5C44';
  if (s.includes('savanna') || s.includes('acacia')) return '#888D48';
  if (s.includes('mycelium') || s.includes('mushroom')) return '#7D687A';
  if (s.includes('moss') || s.includes('azalea') || s.includes('lush')) return '#5B873A';
  if (s.includes('dark_forest')) return '#304926';
  if (s.includes('leaves') || s.includes('forest')) return '#3E723C';
  if (s.includes('sculk')) return '#122933';
  if (s.includes('deepslate')) return '#3D424D';
  if (s.includes('stone') || s.includes('mountain') || s.includes('gravel') || s.includes('peak')) return '#757982';
  return '#5A8E4B';
}

function finiteCoord(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (Math.abs(value) > MAX_WORLD_COORD) return null;
  return Math.round(value * 10) / 10;
}

function sanitizeLabel(value: unknown, fallback: string, maxLen = 48): string {
  if (typeof value !== 'string') return fallback;
  const clean = value.replace(/[\r\n\t\0<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
  return clean || fallback;
}

function isSafeColorHex(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

export interface ParsedLiveMapPacket {
  kind: 'p' | 'e' | 'b' | 't' | 's' | 'sd' | 'death' | 'hb';
  version: string | null;
  players?: LiveMapPlayerMarker[];
  entities?: LiveMapEntityMarker[];
  biomeCells?: LiveMapBiomeCell[];
  terrainTiles?: LiveMapTerrainTile[];
  structures?: Array<{
    type: LiveMapStructureType;
    label: string;
    x: number;
    y: number | null;
    z: number;
    dimension: PlayerDimension;
    createdBy?: string;
  }>;
  deleteStructure?: {
    label: string;
    by: string;
  };
  death?: LiveMapDeathMarker;
}

/**
 * Parses a single BDS stdout line emitted by the Nebula Craft companion pack.
 * Matches exact `NC_MAP:{...}` marker with or without Bedrock's log timestamp/prefix.
 * Returns null if the line is unrelated, oversized, or malformed.
 */
export function parseLiveMapLine(rawLine: string): ParsedLiveMapPacket | null {
  const markerIndex = rawLine.indexOf(LIVE_MAP_PREFIX);
  if (markerIndex === -1) return null;
  const payloadText = rawLine.slice(markerIndex + LIVE_MAP_PREFIX.length).trim();
  if (!payloadText || payloadText.length > MAX_PACKET_LENGTH || !payloadText.startsWith('{')) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadText) as unknown;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  const nowIso = new Date().toISOString();
  const kind = obj.k;
  const version = typeof obj.v === 'string' ? obj.v.slice(0, 20) : null;

  if (kind === 'hb') {
    return { kind: 'hb', version };
  }

  if (kind === 'p' && Array.isArray(obj.d)) {
    const players: LiveMapPlayerMarker[] = [];
    for (const item of obj.d.slice(0, MAX_LIVE_PLAYERS)) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const name = sanitizeLabel(r.n, '', 32);
      const x = finiteCoord(r.x);
      const y = finiteCoord(r.y);
      const z = finiteCoord(r.z);
      if (!name || x === null || y === null || z === null) continue;
      const yaw = typeof r.r === 'number' && Number.isFinite(r.r) ? Math.round(r.r) : 0;
      const health = typeof r.h === 'number' && Number.isFinite(r.h) ? Math.max(0, Math.round(r.h * 10) / 10) : null;
      const maxHealth = typeof r.mh === 'number' && Number.isFinite(r.mh) && r.mh > 0 ? Math.round(r.mh * 10) / 10 : null;
      const gmRaw = typeof r.g === 'string' ? r.g.toLowerCase() : null;
      const gamemode: GameMode | 'spectator' | null =
        gmRaw === 'survival' || gmRaw === 'creative' || gmRaw === 'adventure' || gmRaw === 'spectator' ? gmRaw : null;
      players.push({
        name,
        x,
        y,
        z,
        dimension: normalizeDimension(r.dim),
        yaw,
        health,
        maxHealth,
        gamemode,
        updatedAt: nowIso,
      });
    }
    return { kind: 'p', version, players };
  }

  if (kind === 'e' && Array.isArray(obj.d)) {
    const entities: LiveMapEntityMarker[] = [];
    for (const item of obj.d.slice(0, MAX_LIVE_ENTITIES)) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const typeId = sanitizeLabel(r.t, '', 64).replace(/[^a-zA-Z0-9_.:-]/g, '');
      const x = finiteCoord(r.x);
      const y = finiteCoord(r.y);
      const z = finiteCoord(r.z);
      if (!typeId || x === null || y === null || z === null) continue;
      const id = sanitizeLabel(r.id, `${typeId}:${Math.round(x)}:${Math.round(z)}`, 64);
      const health = typeof r.h === 'number' && Number.isFinite(r.h) ? Math.max(0, Math.round(r.h)) : null;
      const maxHealth = typeof r.mh === 'number' && Number.isFinite(r.mh) && r.mh > 0 ? Math.round(r.mh) : null;
      entities.push({
        id,
        typeId,
        label: sanitizeLabel(r.l, formatEntityLabel(typeId), 48),
        category: classifyEntityCategory(typeId, r.c),
        x,
        y,
        z,
        dimension: normalizeDimension(r.dim),
        health,
        maxHealth,
        updatedAt: nowIso,
      });
    }
    return { kind: 'e', version, entities };
  }

  if (kind === 'b' && Array.isArray(obj.d)) {
    const biomeCells: LiveMapBiomeCell[] = [];
    for (const item of obj.d.slice(0, 400)) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const cx = typeof r.cx === 'number' && Number.isFinite(r.cx) && Math.abs(r.cx) <= 2_000_000 ? Math.trunc(r.cx) : null;
      const cz = typeof r.cz === 'number' && Number.isFinite(r.cz) && Math.abs(r.cz) <= 2_000_000 ? Math.trunc(r.cz) : null;
      if (cx === null || cz === null) continue;
      const dimension = normalizeDimension(r.dim);
      const biome = sanitizeLabel(r.b, 'plains', 48);
      const color = isSafeColorHex(r.col) ? r.col : colorForSurfaceBlock(biome, dimension);
      biomeCells.push({ cx, cz, dimension, biome, color, updatedAt: nowIso });
    }
    return { kind: 'b', version, biomeCells };
  }

  if (kind === 't' && obj.d && typeof obj.d === 'object') {
    const items = Array.isArray(obj.d) ? obj.d : [obj.d];
    const terrainTiles: LiveMapTerrainTile[] = [];
    for (const item of items.slice(0, 16)) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const cx = typeof r.cx === 'number' && Number.isFinite(r.cx) && Math.abs(r.cx) <= 2_000_000 ? Math.trunc(r.cx) : null;
      const cz = typeof r.cz === 'number' && Number.isFinite(r.cz) && Math.abs(r.cz) <= 2_000_000 ? Math.trunc(r.cz) : null;
      if (cx === null || cz === null) continue;
      const res = r.res === 16 ? 16 : 4;
      const expectedLen = res * res;
      if (!Array.isArray(r.h) || !Array.isArray(r.c)) continue;
      if (r.h.length !== expectedLen || r.c.length !== expectedLen) continue;
      const dimension = normalizeDimension(r.dim);
      const biome = sanitizeLabel(r.b, 'Plains', 48);
      const heights = r.h.map((v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-64, Math.min(320, Math.round(v))) : 64));
      const colors = r.c.map((v) => {
        if (isSafeColorHex(v)) return v;
        if (typeof v === 'string') return colorForSurfaceBlock(v, dimension);
        return colorForSurfaceBlock(biome, dimension);
      });
      terrainTiles.push({
        cx,
        cz,
        dimension,
        biome,
        res,
        heights,
        colors,
        source: 'bridge',
        updatedAt: nowIso,
      });
    }
    return { kind: 't', version, terrainTiles };
  }

  if (kind === 's' && Array.isArray(obj.d)) {
    const structures: NonNullable<ParsedLiveMapPacket['structures']> = [];
    for (const item of obj.d.slice(0, 100)) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const rawType = typeof r.t === 'string' ? r.t.toLowerCase() : 'custom';
      const type: LiveMapStructureType = VALID_STRUCTURE_TYPES.has(rawType as LiveMapStructureType)
        ? (rawType as LiveMapStructureType)
        : 'custom';
      const x = finiteCoord(r.x);
      const z = finiteCoord(r.z);
      if (x === null || z === null) continue;
      const y = finiteCoord(r.y);
      structures.push({
        type,
        label: sanitizeLabel(r.l, formatEntityLabel(type), 48),
        x,
        y,
        z,
        dimension: normalizeDimension(r.dim),
        createdBy: typeof r.by === 'string' ? sanitizeLabel(r.by, 'bridge', 32) : 'bridge',
      });
    }
    return { kind: 's', version, structures };
  }

  if (kind === 'sd' && obj.d && typeof obj.d === 'object') {
    const r = obj.d as Record<string, unknown>;
    const label = sanitizeLabel(r.l, '', 48);
    const by = sanitizeLabel(r.by, '', 32);
    if (!label) return null;
    return { kind: 'sd', version, deleteStructure: { label, by } };
  }

  if (kind === 'death' && obj.d && typeof obj.d === 'object') {
    const r = obj.d as Record<string, unknown>;
    const playerName = sanitizeLabel(r.n, '', 32);
    const x = finiteCoord(r.x);
    const y = finiteCoord(r.y);
    const z = finiteCoord(r.z);
    if (!playerName || x === null || y === null || z === null) return null;
    return {
      kind: 'death',
      version,
      death: {
        id: `death-${randomUUID().slice(0, 8)}`,
        playerName,
        x,
        y,
        z,
        dimension: normalizeDimension(r.dim),
        diedAt: nowIso,
      },
    };
  }

  return null;
}

interface WorldLiveMapStore {
  structures: LiveMapStructureMarker[];
  biomeCells: LiveMapBiomeCell[];
  terrainTiles: LiveMapTerrainTile[];
  deaths: LiveMapDeathMarker[];
  levelDbScan: LiveMapLevelDbStatus;
}

interface PersistedLiveMapData {
  version: 2;
  activeWorldFolder?: string | null;
  worlds?: Record<string, WorldLiveMapStore>;
  structures: LiveMapStructureMarker[];
  biomeCells: LiveMapBiomeCell[];
  terrainTiles?: LiveMapTerrainTile[];
  deaths?: LiveMapDeathMarker[];
  levelDbScan?: LiveMapLevelDbStatus;
  settings: LiveMapSettings;
}

export class LiveMapManager extends EventEmitter {
  private readonly filePath: string;
  private worldFolder: string | null = null;
  private worldSeed: string | null = null;
  private worldSpawn: { x: number; y: number; z: number } | null = null;
  private readonly worlds = new Map<string, WorldLiveMapStore>();
  private readonly players = new Map<string, LiveMapPlayerMarker>();
  private entities: LiveMapEntityMarker[] = [];
  private structures: LiveMapStructureMarker[] = [];
  private readonly biomeCells = new Map<string, LiveMapBiomeCell>();
  private readonly terrainTiles = new Map<string, LiveMapTerrainTile>();
  private deaths: LiveMapDeathMarker[] = [];
  private readonly playerTrails = new Map<string, LiveMapTrailPoint[]>();
  private levelDbScan: LiveMapLevelDbStatus = {
    scannedAt: null,
    sourceLabel: null,
    chunkCount: 0,
    dimensions: [],
  };
  private settings: LiveMapSettings = { ...DEFAULT_LIVE_MAP_SETTINGS };
  private lastPacketAt: string | null = null;
  private packetCount = 0;
  private packVersion: string | null = null;
  private emitTimer: NodeJS.Timeout | null = null;
  private saveTimer: NodeJS.Timeout | null = null;
  private dirty = false;

  constructor(dataDirectory: string) {
    super();
    this.filePath = path.join(dataDirectory, 'live-map.json');
  }

  async initialize(): Promise<void> {
    try {
      const text = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(text) as Partial<PersistedLiveMapData>;
      if (typeof parsed.activeWorldFolder === 'string' && parsed.activeWorldFolder.trim()) {
        this.worldFolder = parsed.activeWorldFolder.trim();
      }
      if (parsed.worlds && typeof parsed.worlds === 'object' && !Array.isArray(parsed.worlds)) {
        for (const [folder, rawStore] of Object.entries(parsed.worlds)) {
          if (!folder || !rawStore || typeof rawStore !== 'object') continue;
          this.worlds.set(folder, this.sanitizeWorldStore(rawStore));
        }
      }
      if (this.worldFolder && this.worlds.has(this.worldFolder)) {
        this.loadWorldStore(this.worlds.get(this.worldFolder) ?? null);
      } else {
        this.loadWorldStore(parsed);
      }
      if (parsed.settings && typeof parsed.settings === 'object') {
        this.settings = this.normalizeSettings(parsed.settings);
      }
    } catch {
      // Fresh state if file missing or unreadable
    }
  }

  private sanitizeWorldStore(raw: Partial<WorldLiveMapStore>): WorldLiveMapStore {
    const structures = Array.isArray(raw.structures) ? raw.structures.slice(0, MAX_STRUCTURES) : [];
    const biomeCells: LiveMapBiomeCell[] = [];
    if (Array.isArray(raw.biomeCells)) {
      for (const cell of raw.biomeCells.slice(0, MAX_BIOME_CELLS_PER_DIM * 3)) {
        if (!cell || typeof cell.cx !== 'number' || typeof cell.cz !== 'number') continue;
        const dim = normalizeDimension(cell.dimension);
        biomeCells.push({
          cx: Math.trunc(cell.cx),
          cz: Math.trunc(cell.cz),
          dimension: dim,
          biome: sanitizeLabel(cell.biome, 'plains', 48),
          color: isSafeColorHex(cell.color) ? cell.color : colorForSurfaceBlock(cell.biome ?? 'plains', dim),
          updatedAt: typeof cell.updatedAt === 'string' ? cell.updatedAt : new Date().toISOString(),
        });
      }
    }
    const terrainTiles: LiveMapTerrainTile[] = [];
    if (Array.isArray(raw.terrainTiles)) {
      for (const tile of raw.terrainTiles.slice(0, MAX_TERRAIN_TILES_PER_DIM * 3)) {
        if (!tile || typeof tile.cx !== 'number' || typeof tile.cz !== 'number') continue;
        if (!Array.isArray(tile.heights) || !Array.isArray(tile.colors)) continue;
        const dim = normalizeDimension(tile.dimension);
        terrainTiles.push({
          cx: Math.trunc(tile.cx),
          cz: Math.trunc(tile.cz),
          dimension: dim,
          biome: sanitizeLabel(tile.biome, 'Plains', 48),
          res: tile.res === 16 ? 16 : 4,
          heights: tile.heights,
          colors: tile.colors,
          source: tile.source === 'leveldb' ? 'leveldb' : 'bridge',
          updatedAt: typeof tile.updatedAt === 'string' ? tile.updatedAt : new Date().toISOString(),
        });
      }
    }
    const deaths = Array.isArray(raw.deaths) ? raw.deaths.slice(0, MAX_DEATH_MARKERS) : [];
    const levelDbScan: LiveMapLevelDbStatus = raw.levelDbScan && typeof raw.levelDbScan === 'object'
      ? {
          scannedAt: typeof raw.levelDbScan.scannedAt === 'string' ? raw.levelDbScan.scannedAt : null,
          sourceLabel: typeof raw.levelDbScan.sourceLabel === 'string' ? raw.levelDbScan.sourceLabel : null,
          chunkCount: typeof raw.levelDbScan.chunkCount === 'number' ? raw.levelDbScan.chunkCount : 0,
          dimensions: Array.isArray(raw.levelDbScan.dimensions) ? raw.levelDbScan.dimensions : [],
        }
      : { scannedAt: null, sourceLabel: null, chunkCount: 0, dimensions: [] };
    return { structures, biomeCells, terrainTiles, deaths, levelDbScan };
  }

  private exportCurrentWorldStore(): WorldLiveMapStore {
    return {
      structures: [...this.structures],
      biomeCells: [...this.biomeCells.values()],
      terrainTiles: [...this.terrainTiles.values()],
      deaths: [...this.deaths],
      levelDbScan: { ...this.levelDbScan },
    };
  }

  private loadWorldStore(raw: Partial<WorldLiveMapStore> | null): void {
    const clean = this.sanitizeWorldStore(raw ?? {});
    this.structures = clean.structures;
    this.biomeCells.clear();
    for (const cell of clean.biomeCells) {
      this.biomeCells.set(`${cell.dimension}:${cell.cx}:${cell.cz}`, cell);
    }
    this.terrainTiles.clear();
    for (const tile of clean.terrainTiles) {
      this.terrainTiles.set(`${tile.dimension}:${tile.cx}:${tile.cz}`, tile);
    }
    this.deaths = clean.deaths;
    this.levelDbScan = clean.levelDbScan;
  }

  setWorldContext(ctx: {
    worldFolder?: string | null;
    worldSeed?: string | null;
    worldSpawn?: { x: number; y: number; z: number } | null;
  }): void {
    const nextFolder = typeof ctx.worldFolder === 'string' && ctx.worldFolder.trim()
      ? ctx.worldFolder.trim()
      : null;
    const nextSeed = typeof ctx.worldSeed === 'string' && ctx.worldSeed.trim()
      ? ctx.worldSeed.trim()
      : null;
    const nextSpawn = ctx.worldSpawn
      && Number.isFinite(ctx.worldSpawn.x)
      && Number.isFinite(ctx.worldSpawn.y)
      && Number.isFinite(ctx.worldSpawn.z)
      ? {
          x: Math.round(ctx.worldSpawn.x),
          y: Math.round(ctx.worldSpawn.y),
          z: Math.round(ctx.worldSpawn.z),
        }
      : null;

    const folderChanged = nextFolder !== this.worldFolder;
    const metaChanged =
      nextSeed !== this.worldSeed
      || (nextSpawn?.x ?? null) !== (this.worldSpawn?.x ?? null)
      || (nextSpawn?.y ?? null) !== (this.worldSpawn?.y ?? null)
      || (nextSpawn?.z ?? null) !== (this.worldSpawn?.z ?? null);

    if (!folderChanged && !metaChanged) return;

    if (folderChanged) {
      if (this.worldFolder) {
        this.worlds.set(this.worldFolder, this.exportCurrentWorldStore());
      }
      this.worldFolder = nextFolder;
      if (nextFolder) {
        this.loadWorldStore(this.worlds.get(nextFolder) ?? null);
      } else {
        this.loadWorldStore(null);
      }
      this.players.clear();
      this.entities = [];
      this.playerTrails.clear();
      this.dirty = true;
      this.scheduleSave();
    }

    this.worldSeed = nextSeed;
    this.worldSpawn = nextSpawn;
    this.scheduleEmit();
  }

  private normalizeSettings(input: Partial<LiveMapSettings>): LiveMapSettings {
    const sampleRadius = typeof input.sampleRadius === 'number' && Number.isFinite(input.sampleRadius)
      ? Math.max(24, Math.min(160, Math.round(input.sampleRadius)))
      : this.settings.sampleRadius;
    const maxEntities = typeof input.maxEntities === 'number' && Number.isFinite(input.maxEntities)
      ? Math.max(20, Math.min(MAX_LIVE_ENTITIES, Math.round(input.maxEntities)))
      : this.settings.maxEntities;
    return {
      enabled: typeof input.enabled === 'boolean' ? input.enabled : this.settings.enabled,
      sampleRadius,
      maxEntities,
      hideBridgeLogs: typeof input.hideBridgeLogs === 'boolean' ? input.hideBridgeLogs : this.settings.hideBridgeLogs,
      seedPreviewEnabled: typeof input.seedPreviewEnabled === 'boolean' ? input.seedPreviewEnabled : this.settings.seedPreviewEnabled,
      autoInstallOnNewWorlds: typeof input.autoInstallOnNewWorlds === 'boolean'
        ? input.autoInstallOnNewWorlds
        : this.settings.autoInstallOnNewWorlds,
      inGameGuiEnabled: typeof input.inGameGuiEnabled === 'boolean'
        ? input.inGameGuiEnabled
        : this.settings.inGameGuiEnabled,
      guiTriggerItem: typeof input.guiTriggerItem === 'string' && VALID_GUI_TRIGGERS.has(input.guiTriggerItem)
        ? input.guiTriggerItem
        : this.settings.guiTriggerItem,
      guiGiveTriggerItemOnJoin: typeof input.guiGiveTriggerItemOnJoin === 'boolean'
        ? input.guiGiveTriggerItemOnJoin
        : this.settings.guiGiveTriggerItemOnJoin,
    };
  }

  private recordPlayerTrail(p: LiveMapPlayerMarker): void {
    const existing = this.playerTrails.get(p.name) ?? [];
    const last = existing[existing.length - 1];
    if (
      !last
      || last.dimension !== p.dimension
      || Math.hypot(p.x - last.x, p.z - last.z) >= 4
    ) {
      const next = [...existing, { x: p.x, y: p.y, z: p.z, dimension: p.dimension, at: p.updatedAt }];
      if (next.length > MAX_TRAIL_POINTS) next.splice(0, next.length - MAX_TRAIL_POINTS);
      this.playerTrails.set(p.name, next);
    }
  }

  ingestPacket(packet: ParsedLiveMapPacket): void {
    if (!this.settings.enabled) return;
    const nowIso = new Date().toISOString();
    this.lastPacketAt = nowIso;
    this.packetCount += 1;
    if (packet.version) this.packVersion = packet.version;

    if (packet.kind === 'p' && packet.players) {
      this.players.clear();
      for (const p of packet.players) {
        this.players.set(p.name.toLowerCase(), p);
        this.recordPlayerTrail(p);
      }
      this.scheduleEmit();
    } else if (packet.kind === 'e' && packet.entities) {
      this.entities = packet.entities.slice(0, this.settings.maxEntities);
      this.scheduleEmit();
    } else if (packet.kind === 'b' && packet.biomeCells) {
      let changed = false;
      for (const cell of packet.biomeCells) {
        const key = `${cell.dimension}:${cell.cx}:${cell.cz}`;
        const prev = this.biomeCells.get(key);
        if (!prev || prev.biome !== cell.biome || prev.color !== cell.color) {
          this.biomeCells.set(key, cell);
          changed = true;
        }
      }
      this.trimBiomeCells();
      if (changed) {
        this.dirty = true;
        this.scheduleSave();
        this.scheduleEmit();
      }
    } else if (packet.kind === 't' && packet.terrainTiles) {
      let changed = false;
      for (const tile of packet.terrainTiles) {
        const key = `${tile.dimension}:${tile.cx}:${tile.cz}`;
        const prev = this.terrainTiles.get(key);
        // Preserve 1:1 LevelDB tiles unless bridge tile is newer and equal/higher priority, or just refresh live!
        this.terrainTiles.set(key, tile);
        const centerIdx = Math.min(tile.colors.length - 1, Math.floor(tile.res / 2) * tile.res + Math.floor(tile.res / 2));
        this.biomeCells.set(key, {
          cx: tile.cx,
          cz: tile.cz,
          dimension: tile.dimension,
          biome: tile.biome,
          color: tile.colors[centerIdx] ?? '#5A8E4B',
          updatedAt: tile.updatedAt,
        });
        if (!prev || prev.biome !== tile.biome || prev.res !== tile.res || tile.source === 'bridge') {
          changed = true;
        }
      }
      this.trimTerrainTiles();
      this.trimBiomeCells();
      if (changed) {
        this.dirty = true;
        this.scheduleSave();
        this.scheduleEmit();
      }
    } else if (packet.kind === 's' && packet.structures) {
      let changed = false;
      for (const s of packet.structures) {
        const isInGameBase = s.createdBy && s.createdBy !== 'bridge';
        const exists = this.structures.some(
          (existing) =>
            existing.dimension === s.dimension
            && existing.type === s.type
            && (!isInGameBase
              ? Math.hypot(existing.x - s.x, existing.z - s.z) < 48
              : existing.label.toLowerCase() === s.label.toLowerCase() && existing.createdBy === s.createdBy),
        );
        if (!exists && this.structures.length < MAX_STRUCTURES) {
          this.structures.push({
            id: `struct-${randomUUID().slice(0, 8)}`,
            type: s.type,
            label: s.label,
            x: s.x,
            y: s.y,
            z: s.z,
            dimension: s.dimension,
            source: 'bridge',
            createdBy: s.createdBy ?? 'bridge',
            createdAt: nowIso,
          });
          changed = true;
        }
      }
      if (changed) {
        this.dirty = true;
        this.scheduleSave();
        this.scheduleEmit();
      }
    } else if (packet.kind === 'sd' && packet.deleteStructure) {
      const targetLabel = packet.deleteStructure.label.toLowerCase();
      const targetBy = packet.deleteStructure.by.toLowerCase();
      const before = this.structures.length;
      this.structures = this.structures.filter((s) => {
        if (s.label.toLowerCase() !== targetLabel) return true;
        if (!targetBy) return false;
        return s.createdBy.toLowerCase() !== targetBy && s.source !== 'bridge';
      });
      if (this.structures.length !== before) {
        this.dirty = true;
        this.scheduleSave();
        this.scheduleEmit();
      }
    } else if (packet.kind === 'death' && packet.death) {
      this.deaths = [packet.death, ...this.deaths.filter((d) => d.playerName.toLowerCase() !== packet.death!.playerName.toLowerCase())].slice(0, MAX_DEATH_MARKERS);
      this.dirty = true;
      this.scheduleSave();
      this.scheduleEmit();
    } else if (packet.kind === 'hb') {
      this.scheduleEmit();
    }
  }

  async applyLevelDbTiles(sourceLabel: string, tiles: LiveMapTerrainTile[]): Promise<LiveMapLevelDbStatus> {
    const dims = new Set<PlayerDimension>();
    for (const tile of tiles) {
      const key = `${tile.dimension}:${tile.cx}:${tile.cz}`;
      this.terrainTiles.set(key, tile);
      const centerIdx = Math.min(tile.colors.length - 1, Math.floor(tile.res / 2) * tile.res + Math.floor(tile.res / 2));
      this.biomeCells.set(key, {
        cx: tile.cx,
        cz: tile.cz,
        dimension: tile.dimension,
        biome: tile.biome,
        color: tile.colors[centerIdx] ?? '#5A8E4B',
        updatedAt: tile.updatedAt,
      });
      dims.add(tile.dimension);
    }
    this.trimTerrainTiles();
    this.trimBiomeCells();
    this.levelDbScan = {
      scannedAt: new Date().toISOString(),
      sourceLabel,
      chunkCount: tiles.length,
      dimensions: [...dims],
    };
    this.dirty = true;
    await this.saveNow();
    this.emit('change');
    return { ...this.levelDbScan };
  }

  private trimBiomeCells(): void {
    const counts: Record<PlayerDimension, number> = { overworld: 0, nether: 0, the_end: 0 };
    for (const cell of this.biomeCells.values()) {
      counts[cell.dimension] += 1;
    }
    for (const dim of ['overworld', 'nether', 'the_end'] as const) {
      if (counts[dim] <= MAX_BIOME_CELLS_PER_DIM) continue;
      let toDrop = counts[dim] - MAX_BIOME_CELLS_PER_DIM;
      for (const [key, cell] of this.biomeCells) {
        if (cell.dimension !== dim) continue;
        this.biomeCells.delete(key);
        toDrop -= 1;
        if (toDrop <= 0) break;
      }
    }
  }

  private trimTerrainTiles(): void {
    const counts: Record<PlayerDimension, number> = { overworld: 0, nether: 0, the_end: 0 };
    for (const tile of this.terrainTiles.values()) {
      counts[tile.dimension] += 1;
    }
    for (const dim of ['overworld', 'nether', 'the_end'] as const) {
      if (counts[dim] <= MAX_TERRAIN_TILES_PER_DIM) continue;
      let toDrop = counts[dim] - MAX_TERRAIN_TILES_PER_DIM;
      for (const [key, tile] of this.terrainTiles) {
        if (tile.dimension !== dim) continue;
        this.terrainTiles.delete(key);
        toDrop -= 1;
        if (toDrop <= 0) break;
      }
    }
  }

  private pruneStale(): void {
    const nowMs = Date.now();
    for (const [key, p] of this.players) {
      if (nowMs - Date.parse(p.updatedAt) > STALE_LIVE_MS) {
        this.players.delete(key);
      }
    }
    if (this.entities.length > 0 && nowMs - Date.parse(this.entities[0].updatedAt) > STALE_LIVE_MS) {
      this.entities = this.entities.filter((e) => nowMs - Date.parse(e.updatedAt) <= STALE_LIVE_MS);
    }
  }

  clearLiveState(): void {
    this.players.clear();
    this.entities = [];
    this.lastPacketAt = null;
    this.scheduleEmit();
  }

  getSnapshot(options?: { redactCoords?: boolean }): LiveMapSnapshot {
    this.pruneStale();
    const lastMs = this.lastPacketAt ? Date.parse(this.lastPacketAt) : 0;
    const bridgeConnected = lastMs > 0 && Date.now() - lastMs <= BRIDGE_CONNECTED_MS;
    const redact = Boolean(options?.redactCoords);
    const trailsObj: Record<string, LiveMapTrailPoint[]> = {};
    if (!redact) {
      for (const [name, pts] of this.playerTrails) {
        trailsObj[name] = pts;
      }
    }
    return {
      bridgeConnected,
      lastPacketAt: this.lastPacketAt,
      packetCount: this.packetCount,
      packVersion: this.packVersion,
      worldFolder: this.worldFolder,
      worldSeed: redact ? null : this.worldSeed,
      worldSpawn: redact ? null : (this.worldSpawn ? { ...this.worldSpawn } : null),
      players: redact ? [] : [...this.players.values()],
      entities: redact ? [] : [...this.entities],
      structures: [...this.structures],
      biomeCells: [...this.biomeCells.values()],
      terrainTiles: redact ? [] : [...this.terrainTiles.values()],
      deaths: redact ? [] : [...this.deaths],
      playerTrails: trailsObj,
      levelDbScan: { ...this.levelDbScan },
      settings: { ...this.settings },
    };
  }

  async updateSettings(input: Partial<LiveMapSettings>): Promise<LiveMapSettings> {
    this.settings = this.normalizeSettings(input);
    if (!this.settings.enabled) {
      this.players.clear();
      this.entities = [];
    }
    this.dirty = true;
    await this.saveNow();
    this.emit('change');
    return { ...this.settings };
  }

  async addStructure(input: {
    type: LiveMapStructureType;
    label: string;
    x: number;
    y?: number | null;
    z: number;
    dimension: PlayerDimension;
    createdBy: string;
  }): Promise<LiveMapStructureMarker> {
    if (this.structures.length >= MAX_STRUCTURES) {
      throw new Error(`Structure limit reached (${MAX_STRUCTURES}). Remove old markers first.`);
    }
    const type: LiveMapStructureType = VALID_STRUCTURE_TYPES.has(input.type) ? input.type : 'custom';
    const x = finiteCoord(input.x);
    const z = finiteCoord(input.z);
    if (x === null || z === null) {
      throw new Error('Coordinates must be valid numbers within world bounds.');
    }
    const y = input.y === null || input.y === undefined ? null : finiteCoord(input.y);
    const marker: LiveMapStructureMarker = {
      id: `struct-${randomUUID().slice(0, 8)}`,
      type,
      label: sanitizeLabel(input.label, formatEntityLabel(type), 48),
      x,
      y,
      z,
      dimension: normalizeDimension(input.dimension),
      source: 'manual',
      createdBy: sanitizeLabel(input.createdBy, 'staff', 32),
      createdAt: new Date().toISOString(),
    };
    this.structures.push(marker);
    this.dirty = true;
    await this.saveNow();
    this.emit('change');
    return marker;
  }

  async deleteStructure(id: string): Promise<boolean> {
    const before = this.structures.length;
    this.structures = this.structures.filter((s) => s.id !== id);
    if (this.structures.length === before) return false;
    this.dirty = true;
    await this.saveNow();
    this.emit('change');
    return true;
  }

  async clearExplored(dimension?: PlayerDimension): Promise<number> {
    let removed = 0;
    if (!dimension) {
      removed = Math.max(this.biomeCells.size, this.terrainTiles.size);
      this.biomeCells.clear();
      this.terrainTiles.clear();
      this.levelDbScan = { scannedAt: null, sourceLabel: null, chunkCount: 0, dimensions: [] };
    } else {
      for (const [key, cell] of this.biomeCells) {
        if (cell.dimension === dimension) {
          this.biomeCells.delete(key);
          removed += 1;
        }
      }
      for (const [key, tile] of this.terrainTiles) {
        if (tile.dimension === dimension) {
          this.terrainTiles.delete(key);
        }
      }
    }
    this.dirty = true;
    await this.saveNow();
    this.emit('change');
    return removed;
  }

  private scheduleEmit(): void {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.emit('change');
    }, 900);
    this.emitTimer.unref?.();
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.saveNow().catch(() => undefined);
    }, 8_000);
    this.saveTimer.unref?.();
  }

  private async saveNow(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    await mkdir(path.dirname(this.filePath), { recursive: true });
    if (this.worldFolder) {
      this.worlds.set(this.worldFolder, this.exportCurrentWorldStore());
    }
    const worldsObj: Record<string, WorldLiveMapStore> = {};
    for (const [folder, store] of this.worlds) {
      worldsObj[folder] = store;
    }
    const data: PersistedLiveMapData = {
      version: 2,
      activeWorldFolder: this.worldFolder,
      worlds: worldsObj,
      structures: this.structures,
      biomeCells: [...this.biomeCells.values()],
      terrainTiles: [...this.terrainTiles.values()],
      deaths: this.deaths,
      levelDbScan: this.levelDbScan,
      settings: this.settings,
    };
    const tempPath = `${this.filePath}.${randomUUID()}.tmp`;
    await writeFile(tempPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    await rename(tempPath, this.filePath);
  }

  async shutdown(): Promise<void> {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.saveNow().catch(() => undefined);
  }
}

export interface CompanionPackBuildOptions {
  sampleRadius?: number;
  maxEntities?: number;
  inGameGuiEnabled?: boolean;
  guiTriggerItem?: LiveMapGuiTriggerItem;
  guiGiveTriggerItemOnJoin?: boolean;
}

export function buildCompanionPackFiles(options?: CompanionPackBuildOptions): {
  manifest: Record<string, unknown>;
  scriptSource: string;
  readme: string;
} {
  const radius = Math.max(24, Math.min(160, Math.round(options?.sampleRadius ?? 80)));
  const maxEntities = Math.max(20, Math.min(200, Math.round(options?.maxEntities ?? 120)));
  const guiEnabled = options?.inGameGuiEnabled !== false;
  const giveOnJoin = options?.guiGiveTriggerItemOnJoin === true;
  const triggerItem: LiveMapGuiTriggerItem = options?.guiTriggerItem && VALID_GUI_TRIGGERS.has(options.guiTriggerItem)
    ? options.guiTriggerItem
    : 'compass';
  const triggerItemId = triggerItem === 'none' ? '' : `minecraft:${triggerItem}`;
  const triggerItemFr = triggerItem === 'recovery_compass'
    ? 'Boussole de récupération'
    : triggerItem === 'clock'
      ? 'Horloge'
      : triggerItem === 'compass'
        ? 'Boussole'
        : 'Désactivé (chat uniquement)';

  const manifest = {
    format_version: 2,
    header: {
      name: 'Nebula Craft Live Map Bridge',
      description: 'Read-only telemetry + native Bedrock UI (@minecraft/server-ui) for Nebula Craft Live Map (1.20.40+ / 1.21+, players, mobs, 4x4 relief + biomes, GUI markers, deaths).',
      uuid: COMPANION_PACK_UUID,
      version: [...COMPANION_PACK_VERSION_TUPLE],
      min_engine_version: [1, 20, 40],
    },
    modules: [
      {
        description: 'Nebula Craft Map Telemetry & UI Script',
        type: 'script',
        language: 'javascript',
        uuid: COMPANION_PACK_MODULE_UUID,
        version: [...COMPANION_PACK_VERSION_TUPLE],
        entry: 'scripts/main.js',
      },
    ],
    dependencies: [
      {
        module_name: '@minecraft/server',
        version: '1.6.0',
      },
      {
        module_name: '@minecraft/server-ui',
        version: '1.1.0',
      },
    ],
  };

  const scriptSource = `// Nebula Craft Live Map Bridge v${COMPANION_PACK_VERSION}
// Stable console-bridge + native Bedrock GUI using @minecraft/server & @minecraft/server-ui (no experimental toggles required).
import { world, system, ItemStack } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";

const PREFIX = "NC_MAP:";
const VERSION = "${COMPANION_PACK_VERSION}";
const SAMPLE_RADIUS = ${radius};
const MAX_ENTITIES = ${maxEntities};
const GUI_ENABLED = ${guiEnabled ? 'true' : 'false'};
const GUI_TRIGGER_ITEM = ${JSON.stringify(triggerItemId)};
const GUI_GIVE_ON_JOIN = ${giveOnJoin ? 'true' : 'false'};
const PIN_TYPES = new Set([
  "village", "stronghold", "fortress", "bastion", "monument",
  "temple", "mansion", "end_city", "trial_chamber", "ancient_city",
  "outpost", "portal", "base", "custom"
]);
const GUI_PIN_ENTRIES = [
  { id: "base", label: "Base de Joueur (base)" },
  { id: "village", label: "Village (village)" },
  { id: "portal", label: "Portail du Nether (portal)" },
  { id: "stronghold", label: "Stronghold / Fort (stronghold)" },
  { id: "fortress", label: "Forteresse du Nether (fortress)" },
  { id: "bastion", label: "Bastion (bastion)" },
  { id: "monument", label: "Monument Marin (monument)" },
  { id: "temple", label: "Temple / Pyramide (temple)" },
  { id: "mansion", label: "Manoir (mansion)" },
  { id: "end_city", label: "Cite de l'End (end_city)" },
  { id: "trial_chamber", label: "Trial Chamber (trial_chamber)" },
  { id: "ancient_city", label: "Ancient City (ancient_city)" },
  { id: "outpost", label: "Avant-poste Pillager (outpost)" },
  { id: "custom", label: "Repere Personnalise (custom)" }
];

function round1(n) {
  return Math.round(n * 10) / 10;
}

function normDim(id) {
  if (typeof id !== "string") return "overworld";
  const clean = id.replace("minecraft:", "").toLowerCase();
  if (clean === "nether" || clean === "the_nether") return "nether";
  if (clean === "the_end" || clean === "end") return "the_end";
  return "overworld";
}

function emit(payload) {
  try {
    console.log(PREFIX + JSON.stringify(payload));
  } catch {
    // Never interrupt gameplay
  }
}

function getHealth(entity) {
  try {
    const comp = entity.getComponent("minecraft:health");
    if (!comp) return { h: null, mh: null };
    return {
      h: typeof comp.currentValue === "number" ? round1(comp.currentValue) : null,
      mh: typeof comp.effectiveMax === "number" ? round1(comp.effectiveMax) : null,
    };
  } catch {
    return { h: null, mh: null };
  }
}

// 1. Online players every 1.5s (30 ticks)
system.runInterval(() => {
  try {
    const players = world.getAllPlayers();
    if (!players || players.length === 0) {
      emit({ k: "hb", v: VERSION });
      return;
    }
    const batch = [];
    for (const p of players) {
      try {
        const loc = p.location;
        const rot = p.getRotation ? p.getRotation() : { y: 0 };
        const hp = getHealth(p);
        let gm = null;
        try {
          gm = p.getGameMode ? String(p.getGameMode()).toLowerCase() : null;
        } catch {}
        batch.push({
          n: p.name,
          x: round1(loc.x),
          y: round1(loc.y),
          z: round1(loc.z),
          dim: normDim(p.dimension.id),
          r: Math.round(rot.y || 0),
          h: hp.h,
          mh: hp.mh,
          g: gm,
        });
      } catch {}
    }
    emit({ k: "p", v: VERSION, d: batch });
  } catch {}
}, 30);

// 2. Nearby mobs & entities every 4s (80 ticks), bounded radius + strict cap
system.runInterval(() => {
  try {
    const players = world.getAllPlayers();
    if (!players || players.length === 0) return;
    const seen = new Set();
    const entities = [];
    for (const p of players) {
      if (entities.length >= MAX_ENTITIES) break;
      try {
        const nearby = p.dimension.getEntities({
          location: p.location,
          maxDistance: SAMPLE_RADIUS,
          excludeTypes: ["minecraft:player"],
        });
        for (const ent of nearby) {
          if (entities.length >= MAX_ENTITIES) break;
          if (!ent || !ent.id || seen.has(ent.id)) continue;
          seen.add(ent.id);
          const loc = ent.location;
          const hp = getHealth(ent);
          entities.push({
            id: String(ent.id).slice(0, 32),
            t: ent.typeId,
            x: round1(loc.x),
            y: round1(loc.y),
            z: round1(loc.z),
            dim: normDim(ent.dimension.id),
            h: hp.h,
            mh: hp.mh,
          });
        }
      } catch {}
    }
    if (entities.length > 0) {
      emit({ k: "e", v: VERSION, d: entities });
    }
  } catch {}
}, 80);

// 3. 4x4 terrain relief + surface block + biome scanner (1.20.40+ raycast fallback & 1.21+ native getTopmostBlock)
const seenChunks = new Set();
let terrainJobRunning = false;

function inferBiomeFromSurface(blockId, dim) {
  const s = String(blockId || "").toLowerCase().replace("minecraft:", "");
  if (dim === "nether") {
    if (s.includes("warped")) return "warped_forest";
    if (s.includes("crimson")) return "crimson_forest";
    if (s.includes("basalt") || s.includes("blackstone")) return "basalt_deltas";
    if (s.includes("soul")) return "soul_sand_valley";
    return "nether_wastes";
  }
  if (dim === "the_end") return "the_end";
  if (s.includes("red_sand") || s.includes("terracotta")) return "badlands";
  if (s.includes("sand")) return "desert";
  if (s.includes("snow") || s.includes("ice") || s.includes("frozen")) return "snowy_plains";
  if (s.includes("mycelium")) return "mushroom_fields";
  if (s.includes("cherry")) return "cherry_grove";
  if (s.includes("mangrove") || s.includes("mud")) return "mangrove_swamp";
  if (s.includes("spruce") || s.includes("podzol")) return "taiga";
  if (s.includes("jungle") || s.includes("bamboo")) return "jungle";
  if (s.includes("acacia")) return "savanna";
  if (s.includes("dark_oak")) return "dark_forest";
  if (s.includes("moss") || s.includes("azalea")) return "lush_caves";
  if (s.includes("water")) return "ocean";
  if (s.includes("leaves")) return "forest";
  if (s.includes("stone") || s.includes("gravel")) return "stony_peaks";
  return "plains";
}

function inferBiomeFromChunkSamples(samples, dim) {
  if (dim === "the_end") return "the_end";
  const scores = new Map();
  let waterCount = 0;
  for (const raw of samples) {
    const inferred = inferBiomeFromSurface(raw, dim);
    if (inferred === "ocean") {
      waterCount += 1;
      continue;
    }
    const weight = inferred === "plains" || inferred === "nether_wastes" ? 1 : 3;
    scores.set(inferred, (scores.get(inferred) || 0) + weight);
  }
  if (waterCount >= 10) return "ocean";
  let best = dim === "nether" ? "nether_wastes" : "plains";
  let bestScore = -1;
  for (const [biome, score] of scores.entries()) {
    if (score > bestScore) {
      best = biome;
      bestScore = score;
    }
  }
  return best;
}

function findTopSurfaceBlock(dimension, dim, wx, wz, hintY) {
  try {
    if (typeof dimension.getTopmostBlock === "function") {
      return dimension.getTopmostBlock({ x: wx, z: wz });
    }
  } catch {}

  try {
    if (typeof dimension.getBlockFromRay === "function") {
      let startY = dim === "the_end" ? 140 : 319;
      let maxDist = dim === "the_end" ? 145 : 384;
      if (dim === "nether") {
        let probeY = Math.min(118, Math.max(36, Math.round(hintY) + 18));
        for (let step = 0; step < 24 && probeY > 24; step += 1) {
          try {
            const b = dimension.getBlock({ x: wx, y: probeY, z: wz });
            if (b && b.typeId === "minecraft:air") break;
          } catch {
            break;
          }
          probeY -= 2;
        }
        startY = probeY;
        maxDist = 110;
      }
      const hit = dimension.getBlockFromRay(
        { x: wx + 0.5, y: startY, z: wz + 0.5 },
        { x: 0, y: -1, z: 0 },
        { maxDistance: maxDist, includeLiquidBlocks: true, includePassableBlocks: false }
      );
      if (hit && hit.block) return hit.block;
    }
  } catch {}

  try {
    const topY = dim === "nether" ? Math.min(115, Math.round(hintY) + 16) : dim === "the_end" ? 110 : 192;
    const minY = dim === "overworld" ? -32 : 8;
    for (let y = topY; y >= minY; y -= 2) {
      const b = dimension.getBlock({ x: wx, y, z: wz });
      if (!b) break;
      if (b.typeId && b.typeId !== "minecraft:air" && b.typeId !== "minecraft:cave_air") {
        return b;
      }
    }
  } catch {}
  return undefined;
}

function* scanChunkGridJob() {
  try {
    const players = world.getAllPlayers();
    if (!players || players.length === 0) return;
    const hasRunJob = typeof system.runJob === "function";
    const maxBatch = hasRunJob ? 6 : 3;
    const queued = [];
    const queuedKeys = new Set();
    const offsets = [
      [0, 0], [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [-1, 1], [1, -1], [-1, -1],
      [2, 0], [-2, 0], [0, 2], [0, -2],
    ];
    for (const p of players) {
      if (queued.length >= maxBatch) break;
      try {
        const dimension = p.dimension;
        const dim = normDim(dimension.id);
        const cx = Math.floor(p.location.x / 16);
        const cz = Math.floor(p.location.z / 16);
        const hintY = p.location.y;
        for (const [ox, oz] of offsets) {
          const tx = cx + ox;
          const tz = cz + oz;
          const key = dim + ":" + tx + ":" + tz;
          if (seenChunks.has(key) || queuedKeys.has(key)) continue;
          queuedKeys.add(key);
          queued.push({ dimension, dim, cx: tx, cz: tz, key, hintY });
          if (queued.length >= maxBatch) break;
        }
      } catch {}
    }

    const tiles = [];
    for (const target of queued) {
      const heights = [];
      const colors = [];
      let centerY = 64;
      let centerBlock = "grass_block";
      let validSamples = 0;

      for (let gz = 0; gz < 4; gz += 1) {
        for (let gx = 0; gx < 4; gx += 1) {
          const wx = target.cx * 16 + gx * 4 + 2;
          const wz = target.cz * 16 + gz * 4 + 2;
          let blockId = target.dim === "nether" ? "netherrack" : target.dim === "the_end" ? "end_stone" : "grass_block";
          let y = target.dim === "nether" ? 64 : target.dim === "the_end" ? 56 : 64;
          try {
            const top = findTopSurfaceBlock(target.dimension, target.dim, wx, wz, target.hintY);
            if (top && top.typeId) {
              blockId = top.typeId.replace("minecraft:", "");
              y = Math.round(top.location.y);
              if (blockId.includes("water")) {
                let depth = 1;
                for (let d = 1; d <= 12; d += 1) {
                  try {
                    const below = target.dimension.getBlock({ x: wx, y: y - d, z: wz });
                    if (!below || !below.typeId.includes("water")) break;
                    depth += 1;
                  } catch {
                    break;
                  }
                }
                y = y - Math.min(8, Math.floor(depth / 2));
              }
              validSamples += 1;
            }
          } catch {
            // Unloaded subchunk border
          }
          if (gx === 2 && gz === 2) {
            centerY = y;
            centerBlock = blockId;
          }
          heights.push(y);
          colors.push(blockId);
          if (hasRunJob && (gx + gz * 4) % 4 === 3) yield;
        }
      }

      if (validSamples === 0) continue;

      let biomeName = inferBiomeFromChunkSamples(colors, target.dim);
      try {
        if (typeof target.dimension.getBiome === "function") {
          const biomeObj = target.dimension.getBiome({
            x: target.cx * 16 + 8,
            y: Math.max(-60, Math.min(310, centerY)),
            z: target.cz * 16 + 8,
          });
          if (biomeObj && typeof biomeObj.id === "string") {
            biomeName = biomeObj.id.replace("minecraft:", "");
          }
        }
      } catch {}

      seenChunks.add(target.key);
      if (seenChunks.size > 6000) seenChunks.clear();
      tiles.push({
        cx: target.cx,
        cz: target.cz,
        dim: target.dim,
        res: 4,
        b: biomeName,
        h: heights,
        c: colors,
      });
    }

    if (tiles.length > 0) {
      emit({ k: "t", v: VERSION, d: tiles });
    }
  } finally {
    terrainJobRunning = false;
  }
}

system.runInterval(() => {
  if (terrainJobRunning) return;
  try {
    const players = world.getAllPlayers();
    if (!players || players.length === 0) return;
    terrainJobRunning = true;
    if (typeof system.runJob === "function") {
      system.runJob(scanChunkGridJob());
    } else {
      const gen = scanChunkGridJob();
      while (!gen.next().done) {
        // Fallback for 1.20.40 - 1.20.60 builds without system.runJob
      }
    }
  } catch {
    terrainJobRunning = false;
  }
}, 80);

// 4. Native In-Game GUI (@minecraft/server-ui) + Chat Commands (!map, !gui, !base, !pin, !delpin, !maphelp)
function notifyPlayerSafe(player, msg) {
  system.run(() => {
    try {
      player.sendMessage(msg);
    } catch {}
  });
}

function waitTicks(ticks) {
  return new Promise((resolve) => {
    system.runTimeout(resolve, ticks);
  });
}

async function showFormSafe(form, player, maxAttempts = 10) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const res = await form.show(player);
      if (res && res.canceled && res.cancelationReason === "UserBusy") {
        await waitTicks(5);
        continue;
      }
      return res;
    } catch {
      return null;
    }
  }
  return null;
}

function formatDimLabel(dim) {
  if (dim === "nether") return "Nether";
  if (dim === "the_end") return "The End";
  return "Overworld";
}

function detectBiomeLabel(player) {
  try {
    if (player.dimension && typeof player.dimension.getBiome === "function") {
      const loc = player.location;
      const b = player.dimension.getBiome({
        x: Math.round(loc.x),
        y: Math.max(-60, Math.min(310, Math.round(loc.y))),
        z: Math.round(loc.z),
      });
      if (b && typeof b.id === "string") {
        return b.id
          .replace("minecraft:", "")
          .replace(/[_-]+/g, " ")
          .replace(/\\b\\w/g, (c) => c.toUpperCase());
      }
    }
    const loc = player.location;
    const dim = normDim(player.dimension.id);
    const surf = findTopSurfaceBlock(player.dimension, dim, Math.floor(loc.x), Math.floor(loc.z), loc.y);
    if (surf && surf.typeId) {
      return inferBiomeFromSurface(surf.typeId, dim)
        .replace(/[_-]+/g, " ")
        .replace(/\\b\\w/g, (c) => c.toUpperCase());
    }
  } catch {}
  return "Plaines / Inconnu";
}

async function openBaseGui(player) {
  const loc = player.location;
  const dim = normDim(player.dimension.id);
  const x = Math.round(loc.x);
  const y = Math.round(loc.y);
  const z = Math.round(loc.z);

  const form = new ModalFormData()
    .title("§2Marquer ma Base")
    .textField("Nom de la base", "Ex: Base Principale", "Base " + player.name)
    .toggle("Enregistrer l'altitude Y (" + y + ")", true);

  const res = await showFormSafe(form, player);
  if (!res || res.canceled || !res.formValues) return;

  const rawLabel = typeof res.formValues[0] === "string" ? res.formValues[0].trim() : "";
  const label = (rawLabel || ("Base " + player.name)).slice(0, 48);
  const includeY = res.formValues[1] !== false;
  emit({ k: "s", v: VERSION, d: [{ t: "base", l: label, x, y: includeY ? y : null, z, dim, by: player.name }] });
  notifyPlayerSafe(player, "§a[Nebula Map]§r Base §f" + label + "§r ajoutee (" + x + ", " + (includeY ? y : "~") + ", " + z + ").");
}

async function openPinGui(player) {
  const loc = player.location;
  const dim = normDim(player.dimension.id);
  const x = Math.round(loc.x);
  const y = Math.round(loc.y);
  const z = Math.round(loc.z);
  const typeLabels = GUI_PIN_ENTRIES.map((e) => e.label);

  const form = new ModalFormData()
    .title("§6Ajouter un Pin / Repere")
    .dropdown("Type de structure / repere", typeLabels, 0)
    .textField("Nom du repere", "Ex: Village Nord", "")
    .toggle("Inclure l'altitude Y (" + y + ")", true);

  const res = await showFormSafe(form, player);
  if (!res || res.canceled || !res.formValues) return;

  const idx = typeof res.formValues[0] === "number" ? res.formValues[0] : 0;
  const entry = GUI_PIN_ENTRIES[idx] || GUI_PIN_ENTRIES[0];
  const rawName = typeof res.formValues[1] === "string" ? res.formValues[1].trim() : "";
  const label = (rawName || entry.id).slice(0, 48);
  const includeY = res.formValues[2] !== false;
  emit({ k: "s", v: VERSION, d: [{ t: entry.id, l: label, x, y: includeY ? y : null, z, dim, by: player.name }] });
  notifyPlayerSafe(player, "§a[Nebula Map]§r Pin §e[" + entry.id + "]§r §f" + label + "§r enregistre (" + x + ", " + z + ").");
}

async function openInfoGui(player) {
  const loc = player.location;
  const dim = normDim(player.dimension.id);
  const x = Math.round(loc.x);
  const y = Math.round(loc.y);
  const z = Math.round(loc.z);
  const cx = Math.floor(x / 16);
  const cz = Math.floor(z / 16);
  const biome = detectBiomeLabel(player);

  let portalLine = "§7Ratio Portail 1:8 : non applicable dans L'End";
  if (dim === "overworld") {
    portalLine = "§dPortail Nether (1:8) : §fX " + Math.floor(x / 8) + " · Z " + Math.floor(z / 8);
  } else if (dim === "nether") {
    portalLine = "§aSortie Overworld (8:1) : §fX " + Math.floor(x * 8) + " · Z " + Math.floor(z * 8);
  }

  const body =
    "§bPosition actuelle : §fX " + x + " · Y " + y + " · Z " + z + "\\n" +
    "§bDimension : §f" + formatDimLabel(dim) + "\\n" +
    "§aBiome : §f" + biome + "\\n" +
    "§7Chunk : §fC " + cx + ", " + cz + "\\n\\n" +
    portalLine;

  const form = new ActionFormData()
    .title("§bCoords, Biome & Portail")
    .body(body)
    .button("Retour au Menu", "textures/items/compass_item");

  const res = await showFormSafe(form, player);
  if (res && !res.canceled && res.selection === 0) {
    await openMainGui(player);
  }
}

async function openDeletePinGui(player) {
  const form = new ModalFormData()
    .title("§cSupprimer un Pin")
    .textField("Nom exact du repere", "Ex: Base " + player.name, "");

  const res = await showFormSafe(form, player);
  if (!res || res.canceled || !res.formValues) return;

  const label = typeof res.formValues[0] === "string" ? res.formValues[0].trim().slice(0, 48) : "";
  if (!label) {
    notifyPlayerSafe(player, "§e[Nebula Map]§r Indique un nom de repere a supprimer.");
    return;
  }
  emit({ k: "sd", v: VERSION, d: { l: label, by: player.name } });
  notifyPlayerSafe(player, "§c[Nebula Map]§r Suppression du repere §f" + label + "§r demandee.");
}

async function openHelpGui(player) {
  const triggerTip = GUI_TRIGGER_ITEM
    ? "\\n§eRaccourci objet : §fSneak + Utiliser (" + GUI_TRIGGER_ITEM.replace("minecraft:", "") + ")"
    : "";
  const body =
    "§bCommandes Chat disponibles :\\n" +
    "§f!map §7ou §f!gui §7- Ouvrir ce menu GUI\\n" +
    "§f!base <nom> §7- Marquer votre base\\n" +
    "§f!pin [type] <nom> §7- Ajouter un pin\\n" +
    "§f!delpin <nom> §7- Supprimer votre pin\\n" +
    "§f!maphelp §7- Aide rapide" +
    triggerTip;

  const form = new ActionFormData()
    .title("§dAide Nebula Live Map")
    .body(body)
    .button("Retour au Menu", "textures/items/compass_item");

  const res = await showFormSafe(form, player);
  if (res && !res.canceled && res.selection === 0) {
    await openMainGui(player);
  }
}

async function openMainGui(player) {
  if (!GUI_ENABLED || !player) return;
  const loc = player.location;
  const dim = normDim(player.dimension.id);
  const x = Math.round(loc.x);
  const y = Math.round(loc.y);
  const z = Math.round(loc.z);
  const biome = detectBiomeLabel(player);

  const form = new ActionFormData()
    .title("§5Nebula Craft · Live Map")
    .body(
      "§7Position : §fX " + x + " · Y " + y + " · Z " + z + "\\n" +
      "§7Monde : §b" + formatDimLabel(dim) + " §7| Biome : §a" + biome
    )
    .button("Marquer ma Base", "textures/items/compass_item")
    .button("Ajouter un Pin / Repere", "textures/items/map_filled")
    .button("Coords, Biome & Portail", "textures/items/ender_pearl")
    .button("Supprimer un Pin", "textures/items/barrier")
    .button("Aide Commandes Chat", "textures/items/book_writable");

  const res = await showFormSafe(form, player);
  if (!res || res.canceled) return;
  if (res.selection === 0) await openBaseGui(player);
  else if (res.selection === 1) await openPinGui(player);
  else if (res.selection === 2) await openInfoGui(player);
  else if (res.selection === 3) await openDeletePinGui(player);
  else if (res.selection === 4) await openHelpGui(player);
}

if (world.beforeEvents && world.beforeEvents.chatSend) {
  world.beforeEvents.chatSend.subscribe((ev) => {
    try {
      const raw = typeof ev.message === "string" ? ev.message.trim() : "";
      if (!raw.startsWith("!")) return;
      const lower = raw.toLowerCase();
      const player = ev.sender;
      if (!player) return;

      if (lower === "!map" || lower === "!gui" || lower === "!menu") {
        ev.cancel = true;
        if (!GUI_ENABLED) {
          notifyPlayerSafe(player, "§e[Nebula Map]§r Le menu GUI est desactive dans les reglages du dashboard.");
          return;
        }
        system.runTimeout(() => {
          void openMainGui(player);
        }, 6);
        return;
      }

      if (lower === "!maphelp") {
        ev.cancel = true;
        notifyPlayerSafe(player, "§b[Nebula Map]§r §f!map §7(GUI) | §f!base <nom> §7| §f!pin [type] <nom> §7| §f!delpin <nom>");
        return;
      }

      const loc = player.location;
      const dim = normDim(player.dimension.id);
      const x = Math.round(loc.x);
      const y = Math.round(loc.y);
      const z = Math.round(loc.z);

      if (lower.startsWith("!base")) {
        ev.cancel = true;
        const label = raw.slice(5).trim().slice(0, 48) || ("Base " + player.name);
        emit({ k: "s", v: VERSION, d: [{ t: "base", l: label, x, y, z, dim, by: player.name }] });
        notifyPlayerSafe(player, "§a[Nebula Map]§r Base §f" + label + "§r marquee (" + x + ", " + y + ", " + z + ").");
        return;
      }

      if (lower.startsWith("!pin")) {
        ev.cancel = true;
        const rest = raw.slice(4).trim();
        if (!rest) {
          notifyPlayerSafe(player, "§e[Nebula Map]§r Usage: §f!pin [type] <nom>");
          return;
        }
        const parts = rest.split(/\\s+/);
        const maybeType = parts[0].toLowerCase();
        let type = "custom";
        let label = rest;
        if (parts.length >= 2 && PIN_TYPES.has(maybeType)) {
          type = maybeType;
          label = parts.slice(1).join(" ");
        }
        label = label.trim().slice(0, 48) || type;
        emit({ k: "s", v: VERSION, d: [{ t: type, l: label, x, y, z, dim, by: player.name }] });
        notifyPlayerSafe(player, "§a[Nebula Map]§r Pin §e[" + type + "]§r §f" + label + "§r enregistre (" + x + ", " + y + ", " + z + ").");
        return;
      }

      if (lower.startsWith("!delpin")) {
        ev.cancel = true;
        const label = raw.slice(7).trim().slice(0, 48);
        if (!label) {
          notifyPlayerSafe(player, "§e[Nebula Map]§r Usage: §f!delpin <nom>");
          return;
        }
        emit({ k: "sd", v: VERSION, d: { l: label, by: player.name } });
        notifyPlayerSafe(player, "§c[Nebula Map]§r Suppression du repere §f" + label + "§r demandee.");
      }
    } catch {}
  });
}

if (GUI_ENABLED && GUI_TRIGGER_ITEM && world.afterEvents && world.afterEvents.itemUse) {
  world.afterEvents.itemUse.subscribe((ev) => {
    try {
      const player = ev.source;
      if (!player || player.typeId !== "minecraft:player") return;
      if (!ev.itemStack || ev.itemStack.typeId !== GUI_TRIGGER_ITEM) return;
      if (!player.isSneaking) return;
      system.runTimeout(() => {
        void openMainGui(player);
      }, 2);
    } catch {}
  });
}

if (GUI_ENABLED && GUI_TRIGGER_ITEM && GUI_GIVE_ON_JOIN && world.afterEvents && world.afterEvents.playerSpawn) {
  world.afterEvents.playerSpawn.subscribe((ev) => {
    try {
      if (!ev.initialSpawn || !ev.player) return;
      const player = ev.player;
      system.runTimeout(() => {
        try {
          const inv = player.getComponent("minecraft:inventory");
          const container = inv && inv.container;
          if (!container) return;
          let hasItem = false;
          for (let i = 0; i < container.size; i += 1) {
            const slot = container.getItem(i);
            if (slot && slot.typeId === GUI_TRIGGER_ITEM) {
              hasItem = true;
              break;
            }
          }
          if (!hasItem) {
            container.addItem(new ItemStack(GUI_TRIGGER_ITEM, 1));
            notifyPlayerSafe(player, "§b[Nebula Map]§r Objet menu ajoute (Sneak + Utiliser ou §f!map§r).");
          }
        } catch {}
      }, 10);
    } catch {}
  });
}

// 5. Player Death Pins
if (world.afterEvents && world.afterEvents.entityDie) {
  world.afterEvents.entityDie.subscribe((ev) => {
    try {
      const dead = ev.deadEntity;
      if (!dead || dead.typeId !== "minecraft:player") return;
      const loc = dead.location;
      emit({
        k: "death",
        v: VERSION,
        d: {
          n: dead.name,
          x: round1(loc.x),
          y: round1(loc.y),
          z: round1(loc.z),
          dim: normDim(dead.dimension.id),
        },
      });
    } catch {}
  });
}
`;

  const readme = `Nebula Craft Live Map Bridge v${COMPANION_PACK_VERSION}
=====================================
1. Upload this .mcpack in Nebula Craft -> Worlds -> Behavior Packs, OR extract into:
   bedrock/server/worlds/<your-world>/behavior_packs/${COMPANION_PACK_FOLDER}/
2. Enable it in world_behavior_packs.json (pack_id: ${COMPANION_PACK_UUID}, version: ${JSON.stringify(COMPANION_PACK_VERSION_TUPLE)}).
3. Restart your Bedrock server and open the Live Map tab.

Features (Bedrock 1.20.40+ & 1.21+):
- Streams live player positions, trails, mobs, and death markers.
- Samples a 4x4 terrain height + block + biome grid (native getTopmostBlock on 1.21+ & raycast fallback on 1.20.40+).
- Native In-Game GUI (@minecraft/server-ui): ${guiEnabled ? `Enabled (!map / !gui / !menu, item trigger: ${triggerItemFr})` : 'Disabled'}.
- Supports in-game chat commands: !map, !gui, !menu, !base <nom>, !pin [type] <nom>, !delpin <nom>, !maphelp.
- Sample radius: ${radius} blocks | Max entities per cycle: ${maxEntities}.
- Console lines prefixed with NC_MAP: are automatically intercepted and hidden from the dashboard console.
`;

  return { manifest, scriptSource, readme };
}

/**
 * Generates the stable, zero-crash Nebula Craft Live Map Bridge `.mcpack` archive.
 * Uses only stable `@minecraft/server` + `@minecraft/server-ui` APIs so no
 * experimental toggles or permissions.json changes are required.
 */
export function buildCompanionPackStream(options?: CompanionPackBuildOptions): NodeJS.ReadableStream {
  const { manifest, scriptSource, readme } = buildCompanionPackFiles(options);
  const zip = new yazl.ZipFile();
  zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'), 'manifest.json');
  zip.addBuffer(Buffer.from(scriptSource, 'utf8'), 'scripts/main.js');
  zip.addBuffer(Buffer.from(readme, 'utf8'), 'README.txt');
  zip.end();
  return zip.outputStream;
}

interface PackActivationEntry {
  pack_id: string;
  version: [number, number, number];
}

async function readBehaviorPackList(worldDirectory: string): Promise<PackActivationEntry[]> {
  const file = path.join(worldDirectory, 'world_behavior_packs.json');
  try {
    const raw = await readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PackActivationEntry =>
        Boolean(item)
        && typeof item === 'object'
        && typeof (item as PackActivationEntry).pack_id === 'string'
        && Array.isArray((item as PackActivationEntry).version),
    );
  } catch {
    return [];
  }
}

async function writeBehaviorPackList(worldDirectory: string, entries: PackActivationEntry[]): Promise<void> {
  const file = path.join(worldDirectory, 'world_behavior_packs.json');
  const temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, `${JSON.stringify(entries, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await rename(temp, file);
}

/** Checks whether the Nebula Craft Live Map Bridge is installed and active in a world directory. */
export async function getCompanionPackStatusForWorld(worldDirectory: string | null): Promise<LiveMapPackStatus> {
  if (!worldDirectory) {
    return { worldFolder: null, installed: false, active: false, version: null, folderName: COMPANION_PACK_FOLDER };
  }
  const worldFolder = path.basename(worldDirectory);
  const manifestPath = path.join(worldDirectory, 'behavior_packs', COMPANION_PACK_FOLDER, 'manifest.json');
  let installed = false;
  let version: string | null = null;
  try {
    const info = await stat(manifestPath);
    if (info.isFile()) {
      installed = true;
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { header?: { version?: unknown } };
      if (Array.isArray(manifest?.header?.version)) {
        version = manifest.header.version.join('.');
      }
    }
  } catch {
    installed = false;
  }
  const entries = await readBehaviorPackList(worldDirectory);
  const active = entries.some((entry) => entry.pack_id.toLowerCase() === COMPANION_PACK_UUID.toLowerCase());
  return { worldFolder, installed, active, version, folderName: COMPANION_PACK_FOLDER };
}

/** Installs or updates the bridge pack inside a world and merges it into world_behavior_packs.json without overwriting other packs. */
export async function installCompanionPackToWorld(
  worldDirectory: string,
  options?: CompanionPackBuildOptions,
): Promise<LiveMapPackStatus> {
  const { manifest, scriptSource, readme } = buildCompanionPackFiles(options);
  const packDir = path.join(worldDirectory, 'behavior_packs', COMPANION_PACK_FOLDER);
  const scriptsDir = path.join(packDir, 'scripts');

  await mkdir(scriptsDir, { recursive: true, mode: 0o700 });
  await writeFile(path.join(packDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await writeFile(path.join(scriptsDir, 'main.js'), scriptSource, { encoding: 'utf8', mode: 0o600 });
  await writeFile(path.join(packDir, 'README.txt'), readme, { encoding: 'utf8', mode: 0o600 });

  const entries = await readBehaviorPackList(worldDirectory);
  const exists = entries.some((e) => e.pack_id.toLowerCase() === COMPANION_PACK_UUID.toLowerCase());
  const nextEntries = exists
    ? entries.map((e) => (e.pack_id.toLowerCase() === COMPANION_PACK_UUID.toLowerCase() ? { pack_id: COMPANION_PACK_UUID, version: [...COMPANION_PACK_VERSION_TUPLE] as [number, number, number] } : e))
    : [...entries, { pack_id: COMPANION_PACK_UUID, version: [...COMPANION_PACK_VERSION_TUPLE] as [number, number, number] }];
  await writeBehaviorPackList(worldDirectory, nextEntries);

  return getCompanionPackStatusForWorld(worldDirectory);
}

/** Disables and removes the bridge pack from a world without disturbing any other behavior packs. */
export async function removeCompanionPackFromWorld(worldDirectory: string): Promise<LiveMapPackStatus> {
  const entries = await readBehaviorPackList(worldDirectory);
  const filtered = entries.filter((e) => e.pack_id.toLowerCase() !== COMPANION_PACK_UUID.toLowerCase());
  if (filtered.length !== entries.length) {
    await writeBehaviorPackList(worldDirectory, filtered);
  }
  const packDir = path.join(worldDirectory, 'behavior_packs', COMPANION_PACK_FOLDER);
  await rm(packDir, { recursive: true, force: true });
  return getCompanionPackStatusForWorld(worldDirectory);
}
