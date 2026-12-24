import type {
  LiveMapBiomeCell,
  LiveMapDeathMarker,
  LiveMapEntityCategory,
  LiveMapEntityMarker,
  LiveMapGuiTriggerItem,
  LiveMapPlayerMarker,
  LiveMapSettings,
  LiveMapSnapshot,
  LiveMapStructureMarker,
  LiveMapStructureType,
  LiveMapTerrainTile,
  LiveMapTrailPoint,
  ManagedPlayer,
  PlayerDimension,
} from '../types/panel.ts';
import { createBiomeAtlasSampler } from './biomeEngine121.ts';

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

export const STRUCTURE_META: Record<
  LiveMapStructureType,
  { label: string; color: string; short: string; defaultDim: PlayerDimension }
> = {
  village: { label: 'Village', color: '#E8C66A', short: 'V', defaultDim: 'overworld' },
  stronghold: { label: 'Stronghold', color: '#A78BFA', short: 'S', defaultDim: 'overworld' },
  fortress: { label: 'Nether Fortress', color: '#FF7069', short: 'F', defaultDim: 'nether' },
  bastion: { label: 'Bastion Remnant', color: '#FFB875', short: 'B', defaultDim: 'nether' },
  monument: { label: 'Ocean Monument', color: '#69E5EA', short: 'M', defaultDim: 'overworld' },
  temple: { label: 'Temple / Pyramid', color: '#F0B67F', short: 'T', defaultDim: 'overworld' },
  mansion: { label: 'Woodland Mansion', color: '#C29A76', short: 'W', defaultDim: 'overworld' },
  end_city: { label: 'End City', color: '#D08BFF', short: 'E', defaultDim: 'the_end' },
  trial_chamber: { label: 'Trial Chamber', color: '#D97C45', short: 'C', defaultDim: 'overworld' },
  ancient_city: { label: 'Ancient City', color: '#45A8B8', short: 'A', defaultDim: 'overworld' },
  outpost: { label: 'Pillager Outpost', color: '#B5896B', short: 'O', defaultDim: 'overworld' },
  portal: { label: 'Nether Portal', color: '#C084FC', short: 'P', defaultDim: 'overworld' },
  base: { label: 'Player Base', color: '#9BE6B0', short: 'H', defaultDim: 'overworld' },
  custom: { label: 'Point of Interest', color: '#F3EEFC', short: '★', defaultDim: 'overworld' },
};

export const ENTITY_CATEGORY_META: Record<LiveMapEntityCategory, { label: string; color: string }> = {
  hostile: { label: 'Hostile Mob', color: '#FF8F92' },
  passive: { label: 'Passive Mob', color: '#9BE6B0' },
  item: { label: 'Dropped Item', color: '#69E5EA' },
  vehicle: { label: 'Vehicle', color: '#FFB875' },
  projectile: { label: 'Projectile', color: '#E8C66A' },
  other: { label: 'Entity', color: '#B8AED0' },
};

export const DIMENSION_META: Record<
  PlayerDimension,
  { label: string; short: string; bg: string; grid: string; accent: string }
> = {
  overworld: {
    label: 'Overworld',
    short: 'Overworld',
    bg: '#0E1520',
    grid: 'rgba(155, 230, 176, 0.08)',
    accent: '#9BE6B0',
  },
  nether: {
    label: 'The Nether',
    short: 'Nether',
    bg: '#1A0D10',
    grid: 'rgba(255, 143, 146, 0.10)',
    accent: '#FF8F92',
  },
  the_end: {
    label: 'The End',
    short: 'The End',
    bg: '#100B1C',
    grid: 'rgba(167, 139, 250, 0.10)',
    accent: '#A78BFA',
  },
};

export function createEmptyLiveMap(): LiveMapSnapshot {
  return {
    bridgeConnected: false,
    lastPacketAt: null,
    packetCount: 0,
    packVersion: null,
    worldFolder: null,
    worldSeed: null,
    worldSpawn: null,
    players: [],
    entities: [],
    structures: [],
    biomeCells: [],
    terrainTiles: [],
    deaths: [],
    playerTrails: {},
    levelDbScan: { scannedAt: null, sourceLabel: null, chunkCount: 0, dimensions: [] },
    settings: { ...DEFAULT_LIVE_MAP_SETTINGS },
  };
}

export function hydrateLiveMap(raw: unknown): LiveMapSnapshot {
  const base = createEmptyLiveMap();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<LiveMapSnapshot>;
  const settingsRaw: Partial<LiveMapSettings> = obj.settings && typeof obj.settings === 'object' ? obj.settings : {};
  const levelDbRaw = obj.levelDbScan && typeof obj.levelDbScan === 'object' ? obj.levelDbScan : null;
  const rawSpawn = obj.worldSpawn && typeof obj.worldSpawn === 'object' ? obj.worldSpawn : null;
  const worldSpawn = rawSpawn
    && typeof rawSpawn.x === 'number' && Number.isFinite(rawSpawn.x)
    && typeof rawSpawn.y === 'number' && Number.isFinite(rawSpawn.y)
    && typeof rawSpawn.z === 'number' && Number.isFinite(rawSpawn.z)
    ? { x: Math.round(rawSpawn.x), y: Math.round(rawSpawn.y), z: Math.round(rawSpawn.z) }
    : null;
  return {
    bridgeConnected: Boolean(obj.bridgeConnected),
    lastPacketAt: typeof obj.lastPacketAt === 'string' ? obj.lastPacketAt : null,
    packetCount: typeof obj.packetCount === 'number' && Number.isFinite(obj.packetCount) ? obj.packetCount : 0,
    packVersion: typeof obj.packVersion === 'string' ? obj.packVersion : null,
    worldFolder: typeof obj.worldFolder === 'string' ? obj.worldFolder : null,
    worldSeed: typeof obj.worldSeed === 'string' ? obj.worldSeed : null,
    worldSpawn,
    players: Array.isArray(obj.players) ? obj.players : [],
    entities: Array.isArray(obj.entities) ? obj.entities : [],
    structures: Array.isArray(obj.structures) ? obj.structures : [],
    biomeCells: Array.isArray(obj.biomeCells) ? obj.biomeCells : [],
    terrainTiles: Array.isArray(obj.terrainTiles) ? obj.terrainTiles : [],
    deaths: Array.isArray(obj.deaths) ? obj.deaths : [],
    playerTrails: obj.playerTrails && typeof obj.playerTrails === 'object' && !Array.isArray(obj.playerTrails)
      ? obj.playerTrails
      : {},
    levelDbScan: levelDbRaw
      ? {
          scannedAt: typeof levelDbRaw.scannedAt === 'string' ? levelDbRaw.scannedAt : null,
          sourceLabel: typeof levelDbRaw.sourceLabel === 'string' ? levelDbRaw.sourceLabel : null,
          chunkCount: typeof levelDbRaw.chunkCount === 'number' ? levelDbRaw.chunkCount : 0,
          dimensions: Array.isArray(levelDbRaw.dimensions) ? levelDbRaw.dimensions : [],
        }
      : base.levelDbScan,
    settings: {
      enabled: typeof settingsRaw.enabled === 'boolean' ? settingsRaw.enabled : base.settings.enabled,
      sampleRadius: typeof settingsRaw.sampleRadius === 'number' ? settingsRaw.sampleRadius : base.settings.sampleRadius,
      maxEntities: typeof settingsRaw.maxEntities === 'number' ? settingsRaw.maxEntities : base.settings.maxEntities,
      hideBridgeLogs: typeof settingsRaw.hideBridgeLogs === 'boolean' ? settingsRaw.hideBridgeLogs : base.settings.hideBridgeLogs,
      seedPreviewEnabled: typeof settingsRaw.seedPreviewEnabled === 'boolean' ? settingsRaw.seedPreviewEnabled : base.settings.seedPreviewEnabled,
      autoInstallOnNewWorlds: typeof settingsRaw.autoInstallOnNewWorlds === 'boolean'
        ? settingsRaw.autoInstallOnNewWorlds
        : base.settings.autoInstallOnNewWorlds,
      inGameGuiEnabled: typeof settingsRaw.inGameGuiEnabled === 'boolean'
        ? settingsRaw.inGameGuiEnabled
        : base.settings.inGameGuiEnabled,
      guiTriggerItem: typeof settingsRaw.guiTriggerItem === 'string' && VALID_GUI_TRIGGERS.has(settingsRaw.guiTriggerItem)
        ? settingsRaw.guiTriggerItem
        : base.settings.guiTriggerItem,
      guiGiveTriggerItemOnJoin: typeof settingsRaw.guiGiveTriggerItemOnJoin === 'boolean'
        ? settingsRaw.guiGiveTriggerItemOnJoin
        : base.settings.guiGiveTriggerItemOnJoin,
    },
  };
}

// ── Deterministic lightweight seed preview noise (browser-side only) ──────────

export function hashSeedString(seed: string): number {
  let h = 2166136261;
  const text = (seed || 'nebula-craft').trim();
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hash2D(ix: number, iz: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x: number, z: number, seed: number): number {
  return (
    smoothNoise(x, z, seed) * 0.55
    + smoothNoise(x * 2.03 + 17.1, z * 2.03 - 9.4, seed + 17) * 0.3
    + smoothNoise(x * 4.11 - 5.2, z * 4.11 + 11.8, seed + 53) * 0.15
  );
}

export interface SampledBiomePreview {
  name: string;
  color: string;
}

/** Fast deterministic biome preview estimate for canvas backdrop rendering. */
export function sampleSeedBiomePreview(
  worldX: number,
  worldZ: number,
  dimension: PlayerDimension,
  seedNum: number,
): SampledBiomePreview {
  if (dimension === 'nether') {
    const n = fbm(worldX / 210, worldZ / 210, seedNum ^ 0x9e37);
    const m = fbm(worldX / 180 + 40, worldZ / 180 - 25, seedNum ^ 0x51a1);
    if (n < 0.34) return { name: 'Soul Sand Valley', color: '#4B3A33' };
    if (n < 0.48 && m > 0.54) return { name: 'Warped Forest', color: '#276B68' };
    if (n < 0.56 && m <= 0.54) return { name: 'Crimson Forest', color: '#6E263A' };
    if (n > 0.68) return { name: 'Basalt Deltas', color: '#3B3946' };
    return { name: 'Nether Wastes', color: '#5A2528' };
  }

  if (dimension === 'the_end') {
    const dist = Math.hypot(worldX, worldZ);
    if (dist < 115) return { name: 'Main End Island', color: '#BEB480' };
    if (dist < 320) return { name: 'End Void', color: '#140F22' };
    const island = fbm(worldX / 150, worldZ / 150, seedNum ^ 0x7f4a);
    if (island > 0.63) return { name: 'End Highlands', color: '#B4A978' };
    if (island > 0.53) return { name: 'End Midlands', color: '#7D6F5A' };
    if (island > 0.47) return { name: 'Small End Islands', color: '#42384F' };
    return { name: 'End Barrens', color: '#140F22' };
  }

  // Overworld
  const cont = fbm(worldX / 360, worldZ / 360, seedNum);
  const temp = fbm(worldX / 290 + 31.7, worldZ / 290 - 18.2, seedNum + 101);
  const moist = fbm(worldX / 260 - 22.3, worldZ / 260 + 44.1, seedNum + 211);

  if (cont < 0.34) return { name: temp < 0.32 ? 'Frozen Ocean' : 'Deep Ocean', color: temp < 0.32 ? '#4D7399' : '#244A75' };
  if (cont < 0.42) return { name: temp < 0.34 ? 'Cold Ocean' : 'Ocean', color: temp < 0.34 ? '#35608A' : '#2E6296' };
  if (cont < 0.45) return { name: temp > 0.65 ? 'Beach' : 'Stony Shore', color: temp > 0.65 ? '#B8A569' : '#6A707C' };

  if (cont > 0.72) {
    if (temp < 0.42) return { name: 'Jagged Peaks', color: '#B3C3D4' };
    if (temp > 0.66) return { name: 'Windswept Savanna', color: '#838748' };
    return { name: 'Stony Peaks', color: '#6E7480' };
  }

  if (temp < 0.33) {
    if (moist > 0.55) return { name: 'Snowy Taiga', color: '#6D8C85' };
    return { name: 'Snowy Plains', color: '#9EB3C4' };
  }
  if (temp > 0.66) {
    if (moist < 0.36) return { name: 'Desert', color: '#C2AA67' };
    if (moist < 0.52) return { name: 'Badlands', color: '#9E583D' };
    if (moist > 0.66) return { name: 'Jungle', color: '#2E6B38' };
    return { name: 'Savanna', color: '#7D8242' };
  }

  if (moist < 0.38) return { name: 'Plains', color: '#538248' };
  if (moist < 0.48) return { name: 'Meadow', color: '#5A9154' };
  if (moist < 0.58) return { name: 'Forest', color: '#39693A' };
  if (moist < 0.66) return { name: 'Cherry Grove', color: '#A36F8C' };
  if (moist < 0.74) return { name: 'Taiga', color: '#355742' };
  return { name: 'Swamp', color: '#45593B' };
}

/** Deterministic Chunkbase-style slime chunk preview helper (Overworld chunks). */
export function isPreviewSlimeChunk(cx: number, cz: number, seedNum: number): boolean {
  const h = hash2D(cx, cz, seedNum ^ 0x4c1d2e);
  return h < 0.1;
}

/** Converts Overworld <-> Nether coordinates using the 8:1 Bedrock ratio. */
export function getLinkedCoords(x: number, z: number, dimension: PlayerDimension): {
  label: string;
  x: number;
  z: number;
} | null {
  if (dimension === 'overworld') {
    return { label: 'Nether', x: Math.floor(x / 8), z: Math.floor(z / 8) };
  }
  if (dimension === 'nether') {
    return { label: 'Overworld', x: Math.floor(x * 8), z: Math.floor(z * 8) };
  }
  return null;
}

export interface PreviewStructurePoint {
  id: string;
  type: LiveMapStructureType;
  label: string;
  x: number;
  z: number;
  dimension: PlayerDimension;
  isPreview: true;
}

const STRUCTURE_SPACING: Record<PlayerDimension, Array<{ type: LiveMapStructureType; spacing: number; salt: number; minDist?: number; chance: number }>> = {
  overworld: [
    { type: 'village', spacing: 360, salt: 10387312, chance: 0.72 },
    { type: 'outpost', spacing: 460, salt: 165745296, minDist: 160, chance: 0.42 },
    { type: 'temple', spacing: 420, salt: 14357617, chance: 0.52 },
    { type: 'portal', spacing: 380, salt: 34222645, chance: 0.45 },
    { type: 'monument', spacing: 520, salt: 10387313, minDist: 160, chance: 0.55 },
    { type: 'trial_chamber', spacing: 540, salt: 94251329, minDist: 120, chance: 0.65 },
    { type: 'ancient_city', spacing: 680, salt: 20083232, minDist: 280, chance: 0.48 },
    { type: 'mansion', spacing: 960, salt: 10387319, minDist: 420, chance: 0.45 },
    { type: 'stronghold', spacing: 900, salt: 94251327, minDist: 520, chance: 0.65 },
  ],
  nether: [
    { type: 'fortress', spacing: 400, salt: 30084232, chance: 0.62 },
    { type: 'bastion', spacing: 400, salt: 30084299, chance: 0.62 },
  ],
  the_end: [
    { type: 'end_city', spacing: 340, salt: 10387313, minDist: 380, chance: 0.58 },
  ],
};

/** Generates deterministic Chunkbase-style preview structure markers inside a viewport. */
export function generatePreviewStructures(
  seedNum: number,
  dimension: PlayerDimension,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  maxCount = 80,
): PreviewStructurePoint[] {
  const out: PreviewStructurePoint[] = [];
  const rules = STRUCTURE_SPACING[dimension];
  for (const rule of rules) {
    const startRX = Math.floor(minX / rule.spacing);
    const endRX = Math.floor(maxX / rule.spacing);
    const startRZ = Math.floor(minZ / rule.spacing);
    const endRZ = Math.floor(maxZ / rule.spacing);
    for (let rx = startRX; rx <= endRX; rx += 1) {
      for (let rz = startRZ; rz <= endRZ; rz += 1) {
        if (out.length >= maxCount) return out;
        const p = hash2D(rx, rz, seedNum ^ rule.salt);
        if (p > rule.chance) continue;
        const ox = hash2D(rx + 11, rz - 7, seedNum ^ (rule.salt + 31));
        const oz = hash2D(rx - 5, rz + 19, seedNum ^ (rule.salt + 67));
        const x = Math.round((rx + 0.15 + ox * 0.7) * rule.spacing);
        const z = Math.round((rz + 0.15 + oz * 0.7) * rule.spacing);
        if (rule.minDist && Math.hypot(x, z) < rule.minDist) continue;
        out.push({
          id: `prev:${dimension}:${rule.type}:${rx}:${rz}`,
          type: rule.type,
          label: `${STRUCTURE_META[rule.type].label} (preview)`,
          x,
          z,
          dimension,
          isPreview: true,
        });
      }
    }
  }
  return out;
}

export function createInitialDemoLiveMap(players: ManagedPlayer[]): LiveMapSnapshot {
  const nowIso = new Date().toISOString();
  const online = players.filter((p) => p.online);

  const demoPlayers: LiveMapPlayerMarker[] = online.map((p, idx) => {
    const angle = (idx * 2.1) % (Math.PI * 2);
    const radius = 32 + idx * 44;
    const dim: PlayerDimension = idx === 3 ? 'nether' : 'overworld';
    return {
      name: p.name,
      x: Math.round(Math.cos(angle) * radius),
      y: dim === 'nether' ? 68 : 72 + (idx % 3) * 4,
      z: Math.round(Math.sin(angle) * radius),
      dimension: dim,
      yaw: Math.round((angle * 180) / Math.PI),
      health: idx === 1 ? 16 : 20,
      maxHealth: 20,
      gamemode: p.isOperator ? 'creative' : 'survival',
      updatedAt: nowIso,
    };
  });

  const demoEntities: LiveMapEntityMarker[] = [
    { id: 'ent-1', typeId: 'minecraft:zombie', label: 'Zombie', category: 'hostile', x: -64, y: 69, z: 42, dimension: 'overworld', health: 20, maxHealth: 20, updatedAt: nowIso },
    { id: 'ent-2', typeId: 'minecraft:skeleton', label: 'Skeleton', category: 'hostile', x: 92, y: 64, z: -58, dimension: 'overworld', health: 18, maxHealth: 20, updatedAt: nowIso },
    { id: 'ent-3', typeId: 'minecraft:creeper', label: 'Creeper', category: 'hostile', x: 18, y: 71, z: 112, dimension: 'overworld', health: 20, maxHealth: 20, updatedAt: nowIso },
    { id: 'ent-4', typeId: 'minecraft:villager', label: 'Villager', category: 'passive', x: 144, y: 72, z: -18, dimension: 'overworld', health: 20, maxHealth: 20, updatedAt: nowIso },
    { id: 'ent-5', typeId: 'minecraft:cow', label: 'Cow', category: 'passive', x: -22, y: 71, z: -38, dimension: 'overworld', health: 10, maxHealth: 10, updatedAt: nowIso },
    { id: 'ent-6', typeId: 'minecraft:sheep', label: 'Sheep', category: 'passive', x: -34, y: 72, z: -26, dimension: 'overworld', health: 8, maxHealth: 8, updatedAt: nowIso },
    { id: 'ent-7', typeId: 'minecraft:iron_golem', label: 'Iron Golem', category: 'passive', x: 152, y: 72, z: -12, dimension: 'overworld', health: 96, maxHealth: 100, updatedAt: nowIso },
    { id: 'ent-8', typeId: 'minecraft:item', label: 'Diamond Pickaxe', category: 'item', x: 46, y: 68, z: 22, dimension: 'overworld', health: null, maxHealth: null, updatedAt: nowIso },
    { id: 'ent-9', typeId: 'minecraft:boat', label: 'Oak Boat', category: 'vehicle', x: -128, y: 63, z: -84, dimension: 'overworld', health: null, maxHealth: null, updatedAt: nowIso },
    { id: 'ent-10', typeId: 'minecraft:blaze', label: 'Blaze', category: 'hostile', x: 84, y: 74, z: -64, dimension: 'nether', health: 20, maxHealth: 20, updatedAt: nowIso },
    { id: 'ent-11', typeId: 'minecraft:ghast', label: 'Ghast', category: 'hostile', x: -52, y: 88, z: 38, dimension: 'nether', health: 10, maxHealth: 10, updatedAt: nowIso },
    { id: 'ent-12', typeId: 'minecraft:enderman', label: 'Enderman', category: 'hostile', x: 26, y: 62, z: -18, dimension: 'the_end', health: 40, maxHealth: 40, updatedAt: nowIso },
    { id: 'ent-13', typeId: 'minecraft:shulker', label: 'Shulker', category: 'hostile', x: 420, y: 76, z: -210, dimension: 'the_end', health: 30, maxHealth: 30, updatedAt: nowIso },
  ];

  const demoStructures: LiveMapStructureMarker[] = [
    { id: 'ds-1', type: 'village', label: 'Oakvale Village', x: 148, y: 72, z: -16, dimension: 'overworld', source: 'bridge', createdBy: 'bridge', createdAt: nowIso },
    { id: 'ds-2', type: 'portal', label: 'Spawn Nether Hub', x: -14, y: 70, z: 28, dimension: 'overworld', source: 'manual', createdBy: 'owner', createdAt: nowIso },
    { id: 'ds-3', type: 'monument', label: 'Ocean Monument', x: -240, y: 62, z: -180, dimension: 'overworld', source: 'bridge', createdBy: 'bridge', createdAt: nowIso },
    { id: 'ds-4', type: 'temple', label: 'Desert Pyramid', x: 290, y: 66, z: 164, dimension: 'overworld', source: 'bridge', createdBy: 'bridge', createdAt: nowIso },
    { id: 'ds-5', type: 'stronghold', label: 'End Stronghold', x: -310, y: 24, z: 260, dimension: 'overworld', source: 'manual', createdBy: 'owner', createdAt: nowIso },
    { id: 'ds-6', type: 'fortress', label: 'Blaze Fortress', x: 88, y: 72, z: -66, dimension: 'nether', source: 'bridge', createdBy: 'bridge', createdAt: nowIso },
    { id: 'ds-7', type: 'bastion', label: 'Treasure Bastion', x: -120, y: 64, z: 96, dimension: 'nether', source: 'bridge', createdBy: 'bridge', createdAt: nowIso },
    { id: 'ds-8', type: 'end_city', label: 'Outer End City', x: 425, y: 72, z: -215, dimension: 'the_end', source: 'bridge', createdBy: 'bridge', createdAt: nowIso },
  ];

  // Seed a ring of 4x4 explored terrain tiles with real 1.21 elevation & hillshading
  const atlas = createBiomeAtlasSampler('nebula-craft');
  const demoCells: LiveMapBiomeCell[] = [];
  const demoTiles: LiveMapTerrainTile[] = [];
  for (let cx = -5; cx <= 5; cx += 1) {
    for (let cz = -5; cz <= 5; cz += 1) {
      if (Math.hypot(cx, cz) > 5.2) continue;
      const centerSample = atlas.sample(cx * 16 + 8, cz * 16 + 8, 'overworld');
      demoCells.push({
        cx,
        cz,
        dimension: 'overworld',
        biome: centerSample.name,
        color: centerSample.color,
        updatedAt: nowIso,
      });

      const heights: number[] = [];
      const colors: string[] = [];
      for (let gz = 0; gz < 4; gz += 1) {
        for (let gx = 0; gx < 4; gx += 1) {
          const wx = cx * 16 + gx * 4 + 2;
          const wz = cz * 16 + gz * 4 + 2;
          const s = atlas.sample(wx, wz, 'overworld');
          const micro = Math.round(smoothNoise(wx / 14, wz / 14, 901) * 6 - 3);
          heights.push(s.elevation + micro);
          colors.push(s.color);
        }
      }
      demoTiles.push({
        cx,
        cz,
        dimension: 'overworld',
        biome: centerSample.name,
        res: 4,
        heights,
        colors,
        source: 'bridge',
        updatedAt: nowIso,
      });
    }
  }

  const demoTrails: Record<string, LiveMapTrailPoint[]> = {};
  for (const p of demoPlayers) {
    if (p.dimension !== 'overworld') continue;
    demoTrails[p.name] = [
      { x: Math.round(p.x * 0.25), y: p.y, z: Math.round(p.z * 0.25), dimension: p.dimension, at: nowIso },
      { x: Math.round(p.x * 0.6), y: p.y + 1, z: Math.round(p.z * 0.55), dimension: p.dimension, at: nowIso },
      { x: Math.round(p.x * 0.85), y: p.y, z: Math.round(p.z * 0.9), dimension: p.dimension, at: nowIso },
      { x: p.x, y: p.y, z: p.z, dimension: p.dimension, at: nowIso },
    ];
  }

  const demoDeaths: LiveMapDeathMarker[] = [
    {
      id: 'death-demo-1',
      playerName: demoPlayers[1]?.name ?? 'Alex',
      x: -108,
      y: 44,
      z: 74,
      dimension: 'overworld',
      diedAt: nowIso,
    },
  ];

  return {
    bridgeConnected: true,
    lastPacketAt: nowIso,
    packetCount: 184,
    packVersion: '2.2.0',
    players: demoPlayers,
    entities: demoEntities,
    structures: demoStructures,
    biomeCells: demoCells,
    terrainTiles: demoTiles,
    deaths: demoDeaths,
    playerTrails: demoTrails,
    levelDbScan: {
      scannedAt: nowIso,
      sourceLabel: 'Demo Terrain Cache',
      chunkCount: demoTiles.length,
      dimensions: ['overworld'],
    },
    settings: { ...DEFAULT_LIVE_MAP_SETTINGS },
  };
}
