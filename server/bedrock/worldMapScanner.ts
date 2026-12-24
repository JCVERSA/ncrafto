import { lstat, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ClassicLevel } from 'classic-level';
import type { LiveMapTerrainTile, PlayerDimension } from '../types/backend.ts';
import { extractZipSafely } from './extractArchive.ts';
import { colorForSurfaceBlock } from './liveMap.ts';

const TAG_DATA_3D = 0x2b; // 43: Heightmap (512B) + 3D Biome array
const TAG_DATA_2D = 0x2d; // 45: Legacy 2D Heightmap + Biomes
const TAG_SUBCHUNK = 0x2f; // 47: Subchunk blocks + palette

const TRANSPARENT_BLOCKS = new Set([
  'air',
  'cave_air',
  'void_air',
  'structure_void',
  'barrier',
  'light_block',
  'tallgrass',
  'short_grass',
  'fern',
  'large_fern',
  'deadbush',
  'seagrass',
  'kelp',
  'vine',
  'glow_lichen',
]);

const WATER_BLOCKS = new Set(['water', 'flowing_water', 'bubble_column']);

export interface LevelDbScanOptions {
  /** Path to an offline world folder containing `db/`. Caller MUST ensure BDS is stopped. */
  worldDir?: string;
  /** Path to an `.mcworld` / snapshot `.zip` archive to safely extract to temp before scanning. */
  snapshotZipPath?: string;
  /** Label shown in UI metadata (e.g. "Snapshot Aetheria" or "Offline World"). */
  sourceLabel?: string;
  /** Maximum number of chunks to return (sorted closest to 0,0). */
  maxChunks?: number;
}

export interface LevelDbScanResult {
  tiles: LiveMapTerrainTile[];
  scannedAt: string;
  sourceLabel: string;
  chunkCount: number;
  dimensions: PlayerDimension[];
}

function dimensionFromId(id: number): PlayerDimension | null {
  if (id === 0) return 'overworld';
  if (id === 1) return 'nether';
  if (id === 2) return 'the_end';
  return null;
}

/**
 * Parses minimal Little-Endian Bedrock NBT entries in a subchunk palette
 * just to extract each block's `"name"` (e.g. `minecraft:grass_block`).
 */
function skipNbtPayload(buf: Buffer, offset: number, tagType: number): number {
  switch (tagType) {
    case 1: return offset + 1; // Byte
    case 2: return offset + 2; // Short
    case 3: return offset + 4; // Int
    case 4: return offset + 8; // Long
    case 5: return offset + 4; // Float
    case 6: return offset + 8; // Double
    case 7: { // ByteArray
      if (offset + 4 > buf.length) return buf.length;
      const len = buf.readInt32LE(offset);
      return offset + 4 + Math.max(0, len);
    }
    case 8: { // String
      if (offset + 2 > buf.length) return buf.length;
      const len = buf.readUInt16LE(offset);
      return offset + 2 + len;
    }
    case 9: { // List
      if (offset + 5 > buf.length) return buf.length;
      const elemType = buf[offset]!;
      const len = Math.max(0, buf.readInt32LE(offset + 1));
      let cur = offset + 5;
      for (let i = 0; i < len && cur < buf.length; i += 1) {
        cur = skipNbtPayload(buf, cur, elemType);
      }
      return cur;
    }
    case 10: { // Compound
      let cur = offset;
      while (cur < buf.length) {
        const subType = buf[cur++]!;
        if (subType === 0) break;
        if (cur + 2 > buf.length) return buf.length;
        const nameLen = buf.readUInt16LE(cur);
        cur += 2 + nameLen;
        cur = skipNbtPayload(buf, cur, subType);
      }
      return cur;
    }
    case 11: { // IntArray
      if (offset + 4 > buf.length) return buf.length;
      const len = buf.readInt32LE(offset);
      return offset + 4 + Math.max(0, len) * 4;
    }
    case 12: { // LongArray
      if (offset + 4 > buf.length) return buf.length;
      const len = buf.readInt32LE(offset);
      return offset + 4 + Math.max(0, len) * 8;
    }
    default:
      return buf.length;
  }
}

function readPaletteCompoundNames(buf: Buffer, startOffset: number, count: number): { names: string[]; nextOffset: number } {
  const names: string[] = [];
  let offset = startOffset;

  for (let i = 0; i < count && offset < buf.length; i += 1) {
    const rootType = buf[offset++]!;
    if (rootType !== 10 || offset + 2 > buf.length) {
      names.push('stone');
      break;
    }
    const rootNameLen = buf.readUInt16LE(offset);
    offset += 2 + rootNameLen;

    let blockName = 'stone';
    while (offset < buf.length) {
      const tagType = buf[offset++]!;
      if (tagType === 0) break;
      if (offset + 2 > buf.length) break;
      const fieldNameLen = buf.readUInt16LE(offset);
      offset += 2;
      if (offset + fieldNameLen > buf.length) break;
      const fieldName = buf.subarray(offset, offset + fieldNameLen).toString('utf8');
      offset += fieldNameLen;

      if (tagType === 8 && fieldName === 'name') {
        if (offset + 2 > buf.length) break;
        const strLen = buf.readUInt16LE(offset);
        offset += 2;
        if (offset + strLen <= buf.length) {
          blockName = buf.subarray(offset, offset + strLen).toString('utf8').replace(/^minecraft:/i, '').toLowerCase();
          offset += strLen;
        }
      } else {
        offset = skipNbtPayload(buf, offset, tagType);
      }
    }
    names.push(blockName);
  }

  return { names, nextOffset: offset };
}

interface ParsedSubChunk {
  subY: number;
  /** 4096-entry XZY palette index lookup or single uniform block name */
  getBlockAt: (lx: number, ly: number, lz: number) => string;
}

function parseBedrockSubChunk(buf: Buffer, fallbackSubY: number): ParsedSubChunk | null {
  if (buf.length < 4) return null;
  const version = buf[0]!;
  let offset = 1;
  let numLayers = 1;
  let subY = fallbackSubY;

  if (version === 8) {
    numLayers = buf[offset++]!;
  } else if (version === 9) {
    numLayers = buf[offset++]!;
    subY = buf.readInt8(offset++);
  } else if (version !== 1) {
    return null;
  }

  if (numLayers < 1 || offset >= buf.length) return null;

  const bitsHeader = buf[offset++]!;
  // Persistent vs runtime storage flag is bit 0; bedrock disk chunks use persistent NBT palettes
  const bitsPerBlock = bitsHeader >> 1;

  if (bitsPerBlock === 0) {
    const { names } = readPaletteCompoundNames(buf, offset, 1);
    const uniform = names[0] ?? 'air';
    return {
      subY,
      getBlockAt: () => uniform,
    };
  }

  if (bitsPerBlock < 1 || bitsPerBlock > 16) return null;
  const blocksPerWord = Math.floor(32 / bitsPerBlock);
  if (blocksPerWord <= 0) return null;
  const numWords = Math.ceil(4096 / blocksPerWord);
  const wordsByteLen = numWords * 4;
  if (offset + wordsByteLen + 4 > buf.length) return null;

  const wordsOffset = offset;
  offset += wordsByteLen;
  const paletteSize = buf.readInt32LE(offset);
  offset += 4;
  if (paletteSize <= 0 || paletteSize > 4096) return null;

  const { names } = readPaletteCompoundNames(buf, offset, paletteSize);
  if (names.length === 0) return null;

  const mask = (1 << bitsPerBlock) - 1;
  const indices = new Uint16Array(4096);
  for (let i = 0; i < 4096; i += 1) {
    const wordIdx = Math.floor(i / blocksPerWord);
    const bitOffset = (i % blocksPerWord) * bitsPerBlock;
    const word = buf.readUInt32LE(wordsOffset + wordIdx * 4);
    indices[i] = (word >>> bitOffset) & mask;
  }

  return {
    subY,
    getBlockAt: (lx: number, ly: number, lz: number) => {
      const idx = (lx << 8) | (lz << 4) | ly;
      const palIdx = indices[idx] ?? 0;
      return names[palIdx] ?? 'stone';
    },
  };
}

interface ChunkAccumulator {
  cx: number;
  cz: number;
  dimension: PlayerDimension;
  heightmap: number[] | null;
  subChunks: ParsedSubChunk[];
}

function inferBiomeFromSurfaceNames(counts: Map<string, number>, dim: PlayerDimension): string {
  if (dim === 'nether') {
    if ((counts.get('warped_nylium') ?? 0) > 16) return 'Warped Forest';
    if ((counts.get('crimson_nylium') ?? 0) > 16) return 'Crimson Forest';
    if ((counts.get('soul_sand') ?? 0) + (counts.get('soul_soil') ?? 0) > 24) return 'Soul Sand Valley';
    if ((counts.get('basalt') ?? 0) + (counts.get('blackstone') ?? 0) > 24) return 'Basalt Deltas';
    return 'Nether Wastes';
  }
  if (dim === 'the_end') return 'The End';

  let topName = 'grass_block';
  let topCount = -1;
  for (const [name, c] of counts) {
    if (c > topCount) {
      topCount = c;
      topName = name;
    }
  }
  if (topName.includes('water') || topName.includes('ice')) return 'Ocean / River';
  if (topName.includes('red_sand') || topName.includes('terracotta')) return 'Badlands';
  if (topName.includes('sand')) return 'Desert / Beach';
  if (topName.includes('cherry')) return 'Cherry Grove';
  if (topName.includes('snow') || topName.includes('powder_snow')) return 'Snowy Terrain';
  if (topName.includes('mycelium')) return 'Mushroom Fields';
  if (topName.includes('podzol') || topName.includes('spruce')) return 'Taiga';
  if (topName.includes('mud') || topName.includes('mangrove')) return 'Swamp';
  if (topName.includes('jungle') || topName.includes('bamboo')) return 'Jungle';
  if (topName.includes('leaves')) return 'Forest';
  return 'Plains';
}

function buildTerrainTileFromChunk(chunk: ChunkAccumulator, nowIso: string): LiveMapTerrainTile | null {
  const heights = new Array<number>(256).fill(chunk.dimension === 'nether' ? 64 : 64);
  const colors = new Array<string>(256).fill(chunk.dimension === 'nether' ? '#6E282B' : chunk.dimension === 'the_end' ? '#C8BF8B' : '#5A8E4B');
  const nameCounts = new Map<string, number>();

  if (chunk.subChunks.length > 0) {
    const sortedSubs = [...chunk.subChunks].sort((a, b) => b.subY - a.subY);
    const maxYStart = chunk.dimension === 'nether' ? 120 : 319;
    let foundAnyBlock = false;

    for (let lz = 0; lz < 16; lz += 1) {
      for (let lx = 0; lx < 16; lx += 1) {
        const idx = lz * 16 + lx;
        let hitBlock = '';
        let hitY = 64;
        let waterDepth = 0;

        for (const sub of sortedSubs) {
          const baseY = sub.subY * 16;
          if (baseY > maxYStart) continue;
          for (let ly = 15; ly >= 0; ly -= 1) {
            const worldY = baseY + ly;
            if (worldY > maxYStart) continue;
            const block = sub.getBlockAt(lx, ly, lz);
            if (TRANSPARENT_BLOCKS.has(block)) continue;
            if (WATER_BLOCKS.has(block)) {
              if (!hitBlock) {
                hitBlock = 'water';
                hitY = worldY;
              }
              waterDepth += 1;
              if (waterDepth >= 10) break;
              continue;
            }
            if (!hitBlock) {
              hitBlock = block;
              hitY = worldY;
            }
            break;
          }
          if (hitBlock && !WATER_BLOCKS.has(hitBlock)) break;
          if (waterDepth >= 10) break;
        }

        if (hitBlock) {
          foundAnyBlock = true;
          const displayY = hitBlock === 'water' ? hitY - Math.min(8, Math.floor(waterDepth / 2)) : hitY;
          heights[idx] = Math.max(-64, Math.min(320, displayY));
          colors[idx] = colorForSurfaceBlock(hitBlock, chunk.dimension, waterDepth);
          nameCounts.set(hitBlock, (nameCounts.get(hitBlock) ?? 0) + 1);
        } else if (chunk.heightmap) {
          const hmY = chunk.heightmap[idx] ?? 64;
          heights[idx] = hmY;
          colors[idx] = colorForSurfaceBlock(hmY <= 62 ? 'water' : 'stone', chunk.dimension, Math.max(0, 62 - hmY));
        }
      }
    }

    if (foundAnyBlock) {
      return {
        cx: chunk.cx,
        cz: chunk.cz,
        dimension: chunk.dimension,
        biome: inferBiomeFromSurfaceNames(nameCounts, chunk.dimension),
        res: 16,
        heights,
        colors,
        source: 'leveldb',
        updatedAt: nowIso,
      };
    }
  }

  if (chunk.heightmap) {
    for (let i = 0; i < 256; i += 1) {
      const y = chunk.heightmap[i] ?? 64;
      heights[i] = y;
      let blockHint = 'grass_block';
      if (chunk.dimension === 'nether') blockHint = y < 32 ? 'lava' : 'netherrack';
      else if (chunk.dimension === 'the_end') blockHint = y < 10 ? 'void' : 'end_stone';
      else if (y <= 62) blockHint = 'water';
      else if (y <= 64) blockHint = 'sand';
      else if (y >= 140) blockHint = 'snow';
      else if (y >= 112) blockHint = 'stone';
      colors[i] = colorForSurfaceBlock(blockHint, chunk.dimension, Math.max(0, 62 - y));
    }
    return {
      cx: chunk.cx,
      cz: chunk.cz,
      dimension: chunk.dimension,
      biome: chunk.dimension === 'nether' ? 'Nether Wastes' : chunk.dimension === 'the_end' ? 'The End' : 'Terrain Heightmap',
      res: 16,
      heights,
      colors,
      source: 'leveldb',
      updatedAt: nowIso,
    };
  }

  return null;
}

async function resolveDbDirectory(worldRoot: string): Promise<string> {
  const direct = path.join(worldRoot, 'db');
  const directStat = await lstat(direct).catch(() => null);
  if (directStat?.isDirectory()) return direct;

  // Handle nested folder archives (e.g. myworld/db/)
  const entries = await readdir(worldRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const nested = path.join(worldRoot, entry.name, 'db');
    const nestedStat = await lstat(nested).catch(() => null);
    if (nestedStat?.isDirectory()) return nested;
  }
  throw new Error('World db/ directory was not found inside target archive or folder.');
}

/**
 * Safely opens a Bedrock LevelDB database (from an extracted snapshot archive or an offline world)
 * and extracts 16x16 per-chunk 1:1 block surface colors + heightmap relief.
 */
export async function scanWorldLevelDbToTiles(options: LevelDbScanOptions): Promise<LevelDbScanResult> {
  const maxChunks = Math.max(50, Math.min(1200, Math.round(options.maxChunks ?? 500)));
  const sourceLabel = options.sourceLabel ?? (options.snapshotZipPath ? 'Snapshot Archive' : 'Offline World');
  let tempDir: string | null = null;
  let dbDir: string;

  try {
    if (options.snapshotZipPath) {
      tempDir = await mkdtemp(path.join(tmpdir(), 'nc-leveldb-scan-'));
      await extractZipSafely(options.snapshotZipPath, tempDir);
      dbDir = await resolveDbDirectory(tempDir);
    } else if (options.worldDir) {
      dbDir = await resolveDbDirectory(options.worldDir);
    } else {
      throw new Error('Either snapshotZipPath or worldDir must be provided.');
    }

    const db = new ClassicLevel<Buffer, Buffer>(dbDir, {
      createIfMissing: false,
      keyEncoding: 'buffer',
      valueEncoding: 'buffer',
    });

    const chunks = new Map<string, ChunkAccumulator>();
    const MAX_ACCUMULATED_KEYS = 8000;

    try {
      await db.open();
      for await (const [key, value] of db.iterator()) {
        if (!Buffer.isBuffer(key) || !Buffer.isBuffer(value)) continue;
        let cx = 0;
        let cz = 0;
        let dimension: PlayerDimension | null = null;
        let tag = 0;
        let subY = 0;

        if (key.length === 9) {
          cx = key.readInt32LE(0);
          cz = key.readInt32LE(4);
          tag = key[8]!;
          dimension = 'overworld';
        } else if (key.length === 10 && key[8] === TAG_SUBCHUNK) {
          cx = key.readInt32LE(0);
          cz = key.readInt32LE(4);
          tag = TAG_SUBCHUNK;
          subY = key.readInt8(9);
          dimension = 'overworld';
        } else if (key.length === 13) {
          cx = key.readInt32LE(0);
          cz = key.readInt32LE(4);
          dimension = dimensionFromId(key.readInt32LE(8));
          tag = key[12]!;
        } else if (key.length === 14 && key[12] === TAG_SUBCHUNK) {
          cx = key.readInt32LE(0);
          cz = key.readInt32LE(4);
          dimension = dimensionFromId(key.readInt32LE(8));
          tag = TAG_SUBCHUNK;
          subY = key.readInt8(13);
        } else {
          continue;
        }

        if (!dimension || (tag !== TAG_DATA_3D && tag !== TAG_DATA_2D && tag !== TAG_SUBCHUNK)) continue;
        if (Math.abs(cx) > 10_000 || Math.abs(cz) > 10_000) continue;

        const chunkKey = `${dimension}:${cx}:${cz}`;
        let acc = chunks.get(chunkKey);
        if (!acc) {
          if (chunks.size >= MAX_ACCUMULATED_KEYS && Math.hypot(cx, cz) > 48) continue;
          acc = { cx, cz, dimension, heightmap: null, subChunks: [] };
          chunks.set(chunkKey, acc);
        }

        if (tag === TAG_DATA_3D && value.length >= 512) {
          const hm: number[] = [];
          const minWorldY = dimension === 'overworld' ? -64 : 0;
          for (let i = 0; i < 256; i += 1) {
            const rawH = value.readInt16LE(i * 2);
            // Data3D stores 0-based height above dimension minY (-64 in overworld)
            const y = dimension === 'overworld' && rawH >= 0 && rawH <= 384 ? rawH + minWorldY : rawH;
            hm.push(Math.max(-64, Math.min(320, y)));
          }
          acc.heightmap = hm;
        } else if (tag === TAG_DATA_2D && value.length >= 512 && !acc.heightmap) {
          const hm: number[] = [];
          for (let i = 0; i < 256; i += 1) {
            hm.push(Math.max(-64, Math.min(320, value.readInt16LE(i * 2))));
          }
          acc.heightmap = hm;
        } else if (tag === TAG_SUBCHUNK) {
          const parsed = parseBedrockSubChunk(value, subY);
          if (parsed) {
            acc.subChunks.push(parsed);
          }
        }
      }
    } finally {
      await db.close().catch(() => undefined);
    }

    const sortedChunks = [...chunks.values()]
      .sort((a, b) => (a.cx * a.cx + a.cz * a.cz) - (b.cx * b.cx + b.cz * b.cz))
      .slice(0, maxChunks);

    const nowIso = new Date().toISOString();
    const tiles: LiveMapTerrainTile[] = [];
    const dims = new Set<PlayerDimension>();
    for (const chunk of sortedChunks) {
      const tile = buildTerrainTileFromChunk(chunk, nowIso);
      if (tile) {
        tiles.push(tile);
        dims.add(tile.dimension);
      }
    }

    return {
      tiles,
      scannedAt: nowIso,
      sourceLabel,
      chunkCount: tiles.length,
      dimensions: [...dims],
    };
  } finally {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

export interface BedrockLevelDatMetadata {
  seed: string | null;
  spawn: { x: number; y: number; z: number } | null;
  levelName: string | null;
}

export function parseBedrockLevelDatBuffer(buf: Buffer): BedrockLevelDatMetadata {
  const empty: BedrockLevelDatMetadata = { seed: null, spawn: null, levelName: null };
  if (buf.length < 12) return empty;

  // Bedrock level.dat starts with 8-byte header (version + payload length), then TAG_Compound (0x0a)
  let offset = 8;
  if (buf[offset] !== 0x0a) {
    // Some raw NBT dumps have no 8-byte header
    if (buf[0] === 0x0a) offset = 0;
    else return empty;
  }

  offset += 1;
  if (offset + 2 > buf.length) return empty;
  const rootNameLen = buf.readUInt16LE(offset);
  offset += 2 + rootNameLen;

  let seed: string | null = null;
  let spawnX: number | null = null;
  let spawnY: number | null = null;
  let spawnZ: number | null = null;
  let levelName: string | null = null;

  while (offset < buf.length) {
    const tagType = buf[offset++]!;
    if (tagType === 0) break;
    if (offset + 2 > buf.length) break;
    const nameLen = buf.readUInt16LE(offset);
    offset += 2;
    if (offset + nameLen > buf.length) break;
    const name = buf.toString('utf8', offset, offset + nameLen);
    offset += nameLen;

    if (tagType === 4 && name === 'RandomSeed' && offset + 8 <= buf.length) {
      seed = buf.readBigInt64LE(offset).toString();
      offset += 8;
      continue;
    }
    if (tagType === 3 && offset + 4 <= buf.length) {
      const val = buf.readInt32LE(offset);
      if (name === 'SpawnX') spawnX = val;
      else if (name === 'SpawnY') spawnY = val;
      else if (name === 'SpawnZ') spawnZ = val;
      offset += 4;
      continue;
    }
    if (tagType === 8 && name === 'LevelName' && offset + 2 <= buf.length) {
      const strLen = buf.readUInt16LE(offset);
      if (offset + 2 + strLen <= buf.length) {
        levelName = buf.toString('utf8', offset + 2, offset + 2 + strLen).trim() || null;
      }
      offset += 2 + strLen;
      continue;
    }

    offset = skipNbtPayload(buf, offset, tagType);
  }

  const spawn =
    spawnX !== null && spawnZ !== null && Math.abs(spawnX) <= 30_000_000 && Math.abs(spawnZ) <= 30_000_000
      ? {
          x: spawnX,
          y: spawnY !== null && Math.abs(spawnY) <= 1024 ? spawnY : 64,
          z: spawnZ,
        }
      : null;

  return { seed, spawn, levelName };
}

export async function readBedrockLevelDatMetadata(worldDir: string): Promise<BedrockLevelDatMetadata> {
  try {
    const filePath = path.join(worldDir, 'level.dat');
    const info = await lstat(filePath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 10 * 1024 * 1024) {
      return { seed: null, spawn: null, levelName: null };
    }
    const buf = await readFile(filePath);
    return parseBedrockLevelDatBuffer(buf);
  } catch {
    return { seed: null, spawn: null, levelName: null };
  }
}

export async function resolveWorldMapContext(
  serverDirectory: string,
  activeConfig: { levelName?: string | null; seed?: string | null } | null | undefined,
): Promise<{
  worldFolder: string | null;
  worldSeed: string | null;
  worldSpawn: { x: number; y: number; z: number } | null;
}> {
  const levelName = typeof activeConfig?.levelName === 'string' ? activeConfig.levelName.trim() : '';
  const configSeed = typeof activeConfig?.seed === 'string' && activeConfig.seed.trim()
    ? activeConfig.seed.trim()
    : null;
  if (!levelName || levelName.includes('..') || /[/\\]/.test(levelName)) {
    return { worldFolder: null, worldSeed: configSeed, worldSpawn: null };
  }
  const worldsRoot = path.resolve(serverDirectory, 'worlds');
  const worldDir = path.resolve(worldsRoot, levelName);
  if (!worldDir.startsWith(`${worldsRoot}${path.sep}`)) {
    return { worldFolder: null, worldSeed: configSeed, worldSpawn: null };
  }
  const meta = await readBedrockLevelDatMetadata(worldDir);
  return {
    worldFolder: levelName,
    worldSeed: meta.seed ?? configSeed,
    worldSpawn: meta.spawn,
  };
}
