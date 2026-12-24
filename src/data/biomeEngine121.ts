import {
  Climate,
  DensityFunction,
  NormalNoise,
  XoroshiroRandom,
  type NoiseStack,
} from 'deepslate';
import type { PlayerDimension } from '../types/panel.ts';

export interface BiomeVisualMeta {
  id: string;
  name: string;
  color: string;
  rgb: [number, number, number];
  dimension: PlayerDimension;
  underground?: boolean;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export const BIOME_VISUALS: Record<string, BiomeVisualMeta> = {
  plains: { id: 'plains', name: 'Plains', color: '#8DB360', rgb: hexToRgb('#8DB360'), dimension: 'overworld' },
  sunflower_plains: { id: 'sunflower_plains', name: 'Sunflower Plains', color: '#B5DB88', rgb: hexToRgb('#B5DB88'), dimension: 'overworld' },
  meadow: { id: 'meadow', name: 'Meadow', color: '#8CA477', rgb: hexToRgb('#8CA477'), dimension: 'overworld' },
  cherry_grove: { id: 'cherry_grove', name: 'Cherry Grove', color: '#F7B9D7', rgb: hexToRgb('#F7B9D7'), dimension: 'overworld' },
  pale_garden: { id: 'pale_garden', name: 'Pale Garden', color: '#7D8287', rgb: hexToRgb('#7D8287'), dimension: 'overworld' },
  forest: { id: 'forest', name: 'Forest', color: '#056621', rgb: hexToRgb('#056621'), dimension: 'overworld' },
  flower_forest: { id: 'flower_forest', name: 'Flower Forest', color: '#2D8E49', rgb: hexToRgb('#2D8E49'), dimension: 'overworld' },
  birch_forest: { id: 'birch_forest', name: 'Birch Forest', color: '#307444', rgb: hexToRgb('#307444'), dimension: 'overworld' },
  old_growth_birch_forest: { id: 'old_growth_birch_forest', name: 'Old Growth Birch Forest', color: '#589C6C', rgb: hexToRgb('#589C6C'), dimension: 'overworld' },
  dark_forest: { id: 'dark_forest', name: 'Dark Forest', color: '#40511A', rgb: hexToRgb('#40511A'), dimension: 'overworld' },
  taiga: { id: 'taiga', name: 'Taiga', color: '#0B6659', rgb: hexToRgb('#0B6659'), dimension: 'overworld' },
  old_growth_pine_taiga: { id: 'old_growth_pine_taiga', name: 'Old Growth Pine Taiga', color: '#596651', rgb: hexToRgb('#596651'), dimension: 'overworld' },
  old_growth_spruce_taiga: { id: 'old_growth_spruce_taiga', name: 'Old Growth Spruce Taiga', color: '#818E79', rgb: hexToRgb('#818E79'), dimension: 'overworld' },
  snowy_taiga: { id: 'snowy_taiga', name: 'Snowy Taiga', color: '#31554A', rgb: hexToRgb('#31554A'), dimension: 'overworld' },
  savanna: { id: 'savanna', name: 'Savanna', color: '#BDB25F', rgb: hexToRgb('#BDB25F'), dimension: 'overworld' },
  savanna_plateau: { id: 'savanna_plateau', name: 'Savanna Plateau', color: '#A79D64', rgb: hexToRgb('#A79D64'), dimension: 'overworld' },
  windswept_savanna: { id: 'windswept_savanna', name: 'Windswept Savanna', color: '#E5DA87', rgb: hexToRgb('#E5DA87'), dimension: 'overworld' },
  jungle: { id: 'jungle', name: 'Jungle', color: '#537B09', rgb: hexToRgb('#537B09'), dimension: 'overworld' },
  sparse_jungle: { id: 'sparse_jungle', name: 'Sparse Jungle', color: '#628B17', rgb: hexToRgb('#628B17'), dimension: 'overworld' },
  bamboo_jungle: { id: 'bamboo_jungle', name: 'Bamboo Jungle', color: '#768E14', rgb: hexToRgb('#768E14'), dimension: 'overworld' },
  desert: { id: 'desert', name: 'Desert', color: '#FA9418', rgb: hexToRgb('#FA9418'), dimension: 'overworld' },
  badlands: { id: 'badlands', name: 'Badlands', color: '#D94515', rgb: hexToRgb('#D94515'), dimension: 'overworld' },
  eroded_badlands: { id: 'eroded_badlands', name: 'Eroded Badlands', color: '#FF6D3D', rgb: hexToRgb('#FF6D3D'), dimension: 'overworld' },
  wooded_badlands: { id: 'wooded_badlands', name: 'Wooded Badlands', color: '#B09765', rgb: hexToRgb('#B09765'), dimension: 'overworld' },
  swamp: { id: 'swamp', name: 'Swamp', color: '#07F9B2', rgb: hexToRgb('#07F9B2'), dimension: 'overworld' },
  mangrove_swamp: { id: 'mangrove_swamp', name: 'Mangrove Swamp', color: '#67352B', rgb: hexToRgb('#67352B'), dimension: 'overworld' },
  mushroom_fields: { id: 'mushroom_fields', name: 'Mushroom Fields', color: '#FF00FF', rgb: hexToRgb('#FF00FF'), dimension: 'overworld' },
  snowy_plains: { id: 'snowy_plains', name: 'Snowy Plains', color: '#FFFFFF', rgb: hexToRgb('#FFFFFF'), dimension: 'overworld' },
  ice_spikes: { id: 'ice_spikes', name: 'Ice Spikes', color: '#B4DCDC', rgb: hexToRgb('#B4DCDC'), dimension: 'overworld' },
  grove: { id: 'grove', name: 'Grove', color: '#DFECE5', rgb: hexToRgb('#DFECE5'), dimension: 'overworld' },
  snowy_slopes: { id: 'snowy_slopes', name: 'Snowy Slopes', color: '#DAEFF0', rgb: hexToRgb('#DAEFF0'), dimension: 'overworld' },
  frozen_peaks: { id: 'frozen_peaks', name: 'Frozen Peaks', color: '#B0D2DF', rgb: hexToRgb('#B0D2DF'), dimension: 'overworld' },
  jagged_peaks: { id: 'jagged_peaks', name: 'Jagged Peaks', color: '#C8D8E4', rgb: hexToRgb('#C8D8E4'), dimension: 'overworld' },
  stony_peaks: { id: 'stony_peaks', name: 'Stony Peaks', color: '#9DA2AA', rgb: hexToRgb('#9DA2AA'), dimension: 'overworld' },
  windswept_hills: { id: 'windswept_hills', name: 'Windswept Hills', color: '#606060', rgb: hexToRgb('#606060'), dimension: 'overworld' },
  windswept_forest: { id: 'windswept_forest', name: 'Windswept Forest', color: '#507050', rgb: hexToRgb('#507050'), dimension: 'overworld' },
  windswept_gravelly_hills: { id: 'windswept_gravelly_hills', name: 'Windswept Gravelly Hills', color: '#888888', rgb: hexToRgb('#888888'), dimension: 'overworld' },
  beach: { id: 'beach', name: 'Beach', color: '#FADE55', rgb: hexToRgb('#FADE55'), dimension: 'overworld' },
  snowy_beach: { id: 'snowy_beach', name: 'Snowy Beach', color: '#FAF0C0', rgb: hexToRgb('#FAF0C0'), dimension: 'overworld' },
  stony_shore: { id: 'stony_shore', name: 'Stony Shore', color: '#A2A284', rgb: hexToRgb('#A2A284'), dimension: 'overworld' },
  river: { id: 'river', name: 'River', color: '#0000FF', rgb: hexToRgb('#0000FF'), dimension: 'overworld' },
  frozen_river: { id: 'frozen_river', name: 'Frozen River', color: '#A0A0FF', rgb: hexToRgb('#A0A0FF'), dimension: 'overworld' },
  ocean: { id: 'ocean', name: 'Ocean', color: '#000070', rgb: hexToRgb('#000070'), dimension: 'overworld' },
  deep_ocean: { id: 'deep_ocean', name: 'Deep Ocean', color: '#000030', rgb: hexToRgb('#000030'), dimension: 'overworld' },
  cold_ocean: { id: 'cold_ocean', name: 'Cold Ocean', color: '#202070', rgb: hexToRgb('#202070'), dimension: 'overworld' },
  deep_cold_ocean: { id: 'deep_cold_ocean', name: 'Deep Cold Ocean', color: '#202038', rgb: hexToRgb('#202038'), dimension: 'overworld' },
  frozen_ocean: { id: 'frozen_ocean', name: 'Frozen Ocean', color: '#7070D6', rgb: hexToRgb('#7070D6'), dimension: 'overworld' },
  deep_frozen_ocean: { id: 'deep_frozen_ocean', name: 'Deep Frozen Ocean', color: '#404090', rgb: hexToRgb('#404090'), dimension: 'overworld' },
  lukewarm_ocean: { id: 'lukewarm_ocean', name: 'Lukewarm Ocean', color: '#000090', rgb: hexToRgb('#000090'), dimension: 'overworld' },
  deep_lukewarm_ocean: { id: 'deep_lukewarm_ocean', name: 'Deep Lukewarm Ocean', color: '#000040', rgb: hexToRgb('#000040'), dimension: 'overworld' },
  warm_ocean: { id: 'warm_ocean', name: 'Warm Ocean', color: '#0000AC', rgb: hexToRgb('#0000AC'), dimension: 'overworld' },

  // Underground 1.18–1.21 biomes
  lush_caves: { id: 'lush_caves', name: 'Lush Caves', color: '#618B3A', rgb: hexToRgb('#618B3A'), dimension: 'overworld', underground: true },
  dripstone_caves: { id: 'dripstone_caves', name: 'Dripstone Caves', color: '#8A735E', rgb: hexToRgb('#8A735E'), dimension: 'overworld', underground: true },
  deep_dark: { id: 'deep_dark', name: 'Deep Dark', color: '#11222A', rgb: hexToRgb('#11222A'), dimension: 'overworld', underground: true },

  // Nether
  nether_wastes: { id: 'nether_wastes', name: 'Nether Wastes', color: '#7D2C2B', rgb: hexToRgb('#7D2C2B'), dimension: 'nether' },
  soul_sand_valley: { id: 'soul_sand_valley', name: 'Soul Sand Valley', color: '#5E4B42', rgb: hexToRgb('#5E4B42'), dimension: 'nether' },
  crimson_forest: { id: 'crimson_forest', name: 'Crimson Forest', color: '#9D2235', rgb: hexToRgb('#9D2235'), dimension: 'nether' },
  warped_forest: { id: 'warped_forest', name: 'Warped Forest', color: '#298681', rgb: hexToRgb('#298681'), dimension: 'nether' },
  basalt_deltas: { id: 'basalt_deltas', name: 'Basalt Deltas', color: '#4B4957', rgb: hexToRgb('#4B4957'), dimension: 'nether' },

  // The End
  the_end: { id: 'the_end', name: 'The End', color: '#C8BE86', rgb: hexToRgb('#C8BE86'), dimension: 'the_end' },
  end_highlands: { id: 'end_highlands', name: 'End Highlands', color: '#BDB37C', rgb: hexToRgb('#BDB37C'), dimension: 'the_end' },
  end_midlands: { id: 'end_midlands', name: 'End Midlands', color: '#86785E', rgb: hexToRgb('#86785E'), dimension: 'the_end' },
  small_end_islands: { id: 'small_end_islands', name: 'Small End Islands', color: '#4E445A', rgb: hexToRgb('#4E445A'), dimension: 'the_end' },
  end_barrens: { id: 'end_barrens', name: 'End Barrens', color: '#181326', rgb: hexToRgb('#181326'), dimension: 'the_end' },
};

// Muted Atlas palette tuned so dark Nebula Craft UI + live markers stay ultra-legible while looking authentic
const ATLAS_DISPLAY_HEX: Record<string, string> = {
  plains: '#67944C',
  sunflower_plains: '#86AD54',
  meadow: '#5D8C5B',
  cherry_grove: '#D786AA',
  pale_garden: '#6A6E74',
  forest: '#3A6E34',
  flower_forest: '#4A8247',
  birch_forest: '#4E7D4A',
  old_growth_birch_forest: '#5D8E58',
  dark_forest: '#2E4725',
  taiga: '#365C47',
  old_growth_pine_taiga: '#4B5742',
  old_growth_spruce_taiga: '#41513F',
  snowy_taiga: '#48655B',
  savanna: '#948B4A',
  savanna_plateau: '#867B49',
  windswept_savanna: '#ABA258',
  jungle: '#387A24',
  sparse_jungle: '#4C8332',
  bamboo_jungle: '#57892E',
  desert: '#CFA761',
  badlands: '#B45634',
  eroded_badlands: '#CC6A42',
  wooded_badlands: '#936F4A',
  swamp: '#435C41',
  mangrove_swamp: '#524933',
  mushroom_fields: '#8B6B82',
  snowy_plains: '#C7D3DC',
  ice_spikes: '#9FC4D8',
  grove: '#98ADB6',
  snowy_slopes: '#B8C7D2',
  frozen_peaks: '#A4BED0',
  jagged_peaks: '#93A2B0',
  stony_peaks: '#797E88',
  windswept_hills: '#616A63',
  windswept_forest: '#475E49',
  windswept_gravelly_hills: '#6E7275',
  beach: '#CFBE7A',
  snowy_beach: '#C7C9BD',
  stony_shore: '#787C82',
  river: '#2C5E96',
  frozen_river: '#7CA3C8',
  ocean: '#234F82',
  deep_ocean: '#18375E',
  cold_ocean: '#244A73',
  deep_cold_ocean: '#193554',
  frozen_ocean: '#547AA0',
  deep_frozen_ocean: '#3B5C80',
  lukewarm_ocean: '#235C8E',
  deep_lukewarm_ocean: '#184068',
  warm_ocean: '#26729E',
  lush_caves: '#5A7B3E',
  dripstone_caves: '#6F5E4F',
  deep_dark: '#14262E',
  nether_wastes: '#6D2828',
  soul_sand_valley: '#524139',
  crimson_forest: '#852232',
  warped_forest: '#25706C',
  basalt_deltas: '#42404D',
  the_end: '#B8AE78',
  end_highlands: '#ADA270',
  end_midlands: '#786C56',
  small_end_islands: '#4A4057',
  end_barrens: '#161124',
};

function getAtlasRgb(id: string): [number, number, number] {
  const hex = ATLAS_DISPLAY_HEX[id] ?? BIOME_VISUALS[id]?.color ?? '#67944C';
  return hexToRgb(hex);
}

/** Parses numeric 64-bit Bedrock seeds or converts text seeds deterministically using Minecraft hashCode. */
export function parseMinecraftSeed(raw: string): bigint {
  const trimmed = (raw || 'nebula-craft').trim();
  if (/^-?\d+$/.test(trimmed)) {
    try {
      return BigInt.asIntN(64, BigInt(trimmed));
    } catch {
      // fall through
    }
  }
  let h = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    h = (Math.imul(31, h) + trimmed.charCodeAt(i)) | 0;
  }
  return BigInt(h);
}

const p = (min: number, max?: number) => Climate.param(min, max);
const FULL = p(-1, 1);

// Authentic Minecraft 1.21 climate parameter ranges mapped cleanly to Climate.RTree
const TEMP_RANGES = [
  p(-1.0, -0.45), // 0: frozen
  p(-0.45, -0.15), // 1: cold
  p(-0.15, 0.2), // 2: temperate
  p(0.2, 0.55), // 3: warm
  p(0.55, 1.0), // 4: hot
];

const HUMID_RANGES = [
  p(-1.0, -0.35), // 0: arid
  p(-0.35, -0.1), // 1: dry
  p(-0.1, 0.1), // 2: neutral
  p(0.1, 0.3), // 3: wet
  p(0.3, 1.0), // 4: humid
];

function buildOverworldTree(): Climate.RTree<string> {
  const pts: Array<[Climate.ParamPoint, () => string]> = [];
  const add = (
    t: Climate.Param | number,
    h: Climate.Param | number,
    c: Climate.Param | number,
    e: Climate.Param | number,
    d: Climate.Param | number,
    w: Climate.Param | number,
    offset: number,
    id: string,
  ) => {
    pts.push([Climate.parameters(t, h, c, e, d, w, offset), () => id]);
  };

  // Oceans & Mushroom Fields
  add(FULL, FULL, p(-1.2, -1.05), FULL, FULL, FULL, 0, 'mushroom_fields');
  const shallowOcean = p(-0.455, -0.19);
  const deepOcean = p(-1.05, -0.455);
  add(TEMP_RANGES[0], FULL, shallowOcean, FULL, FULL, FULL, 0, 'frozen_ocean');
  add(TEMP_RANGES[1], FULL, shallowOcean, FULL, FULL, FULL, 0, 'cold_ocean');
  add(TEMP_RANGES[2], FULL, shallowOcean, FULL, FULL, FULL, 0, 'ocean');
  add(TEMP_RANGES[3], FULL, shallowOcean, FULL, FULL, FULL, 0, 'lukewarm_ocean');
  add(TEMP_RANGES[4], FULL, shallowOcean, FULL, FULL, FULL, 0, 'warm_ocean');

  add(TEMP_RANGES[0], FULL, deepOcean, FULL, FULL, FULL, 0, 'deep_frozen_ocean');
  add(TEMP_RANGES[1], FULL, deepOcean, FULL, FULL, FULL, 0, 'deep_cold_ocean');
  add(TEMP_RANGES[2], FULL, deepOcean, FULL, FULL, FULL, 0, 'deep_ocean');
  add(TEMP_RANGES[3], FULL, deepOcean, FULL, FULL, FULL, 0, 'deep_lukewarm_ocean');
  add(TEMP_RANGES[4], FULL, deepOcean, FULL, FULL, FULL, 0, 'deep_lukewarm_ocean');

  // Coasts & Shores
  const coast = p(-0.19, -0.11);
  add(TEMP_RANGES[0], FULL, coast, p(-0.78, 1.0), FULL, FULL, 0, 'snowy_beach');
  add(p(-0.45, 0.55), FULL, coast, p(-0.78, 1.0), FULL, FULL, 0, 'beach');
  add(TEMP_RANGES[4], FULL, coast, p(-0.78, 1.0), FULL, FULL, 0, 'desert');
  add(FULL, FULL, coast, p(-1.0, -0.78), FULL, FULL, 0, 'stony_shore');

  // Rivers & Swamps along inland weirdness valleys
  const riverW = p(-0.04, 0.04);
  add(TEMP_RANGES[0], FULL, p(-0.11, 1.0), p(-0.2225, 0.55), FULL, riverW, 0.0, 'frozen_river');
  add(p(-0.45, 1.0), FULL, p(-0.11, 1.0), p(-0.2225, 0.55), FULL, riverW, 0.0, 'river');

  // Swamps in high erosion valleys
  const nearInland = p(-0.11, 0.03);
  const midInland = p(0.03, 0.3);
  const farInland = p(0.3, 1.0);
  const inland = p(-0.11, 1.0);
  const swampErosion = p(0.55, 1.0);

  add(p(-0.45, 0.2), FULL, inland, swampErosion, FULL, FULL, 0, 'swamp');
  add(p(0.2, 1.0), FULL, inland, swampErosion, FULL, FULL, 0, 'mangrove_swamp');

  // High peaks (weirdness extremes + low erosion)
  const peakW = p(0.566, 1.0);
  const negPeakW = p(-1.0, -0.566);
  const peakE = p(-1.0, -0.375);
  for (const w of [peakW, negPeakW]) {
    add(p(-1.0, -0.15), FULL, p(0.03, 1.0), peakE, FULL, w, 0, 'jagged_peaks');
    add(p(-1.0, -0.15), FULL, p(0.03, 1.0), p(-0.78, -0.2225), FULL, w, 0.05, 'frozen_peaks');
    add(p(0.2, 1.0), FULL, p(0.03, 1.0), peakE, FULL, w, 0, 'stony_peaks');
    add(p(-0.15, 0.2), FULL, farInland, peakE, FULL, w, 0, 'stony_peaks');
  }

  // Mountain slopes & special 1.18–1.21 biomes (Cherry Grove, Meadow, Grove, Pale Garden)
  add(p(-1.0, -0.15), FULL, midInland, p(-0.78, -0.2225), FULL, FULL, 0.02, 'snowy_slopes');
  add(p(-1.0, -0.15), p(0.1, 1.0), farInland, p(-0.78, 0.05), FULL, FULL, 0.03, 'grove');
  add(p(-0.45, 0.2), p(-0.1, 1.0), midInland, p(-0.78, -0.2225), FULL, p(-0.566, -0.15), 0.02, 'meadow');
  add(p(-0.45, 0.2), p(0.1, 1.0), midInland, p(-0.78, -0.375), FULL, p(0.15, 0.566), 0.01, 'cherry_grove');
  add(p(-0.15, 0.2), p(0.3, 1.0), farInland, p(-0.375, 0.45), FULL, p(0.4, 1.0), 0.02, 'pale_garden');

  // Middle biomes across temperature × humidity
  // Frozen (T0)
  add(TEMP_RANGES[0], HUMID_RANGES[0], inland, FULL, FULL, FULL, 0, 'snowy_plains');
  add(TEMP_RANGES[0], HUMID_RANGES[1], inland, FULL, FULL, FULL, 0, 'snowy_plains');
  add(TEMP_RANGES[0], HUMID_RANGES[2], inland, FULL, FULL, p(0.25, 1.0), 0, 'ice_spikes');
  add(TEMP_RANGES[0], HUMID_RANGES[2], inland, FULL, FULL, FULL, 0.02, 'snowy_taiga');
  add(TEMP_RANGES[0], HUMID_RANGES[3], inland, FULL, FULL, FULL, 0, 'snowy_taiga');
  add(TEMP_RANGES[0], HUMID_RANGES[4], inland, FULL, FULL, FULL, 0, 'snowy_taiga');

  // Cold (T1)
  add(TEMP_RANGES[1], HUMID_RANGES[0], inland, FULL, FULL, FULL, 0, 'plains');
  add(TEMP_RANGES[1], HUMID_RANGES[1], inland, FULL, FULL, FULL, 0, 'plains');
  add(TEMP_RANGES[1], HUMID_RANGES[2], inland, FULL, FULL, FULL, 0, 'forest');
  add(TEMP_RANGES[1], HUMID_RANGES[3], inland, FULL, FULL, FULL, 0, 'taiga');
  add(TEMP_RANGES[1], HUMID_RANGES[4], inland, FULL, FULL, FULL, 0, 'old_growth_spruce_taiga');
  add(TEMP_RANGES[1], HUMID_RANGES[4], inland, p(-0.375, 0.05), FULL, p(-1, 0), 0, 'old_growth_pine_taiga');

  // Temperate (T2)
  add(TEMP_RANGES[2], HUMID_RANGES[0], inland, FULL, FULL, FULL, 0, 'flower_forest');
  add(TEMP_RANGES[2], HUMID_RANGES[1], inland, FULL, FULL, FULL, 0, 'plains');
  add(TEMP_RANGES[2], HUMID_RANGES[1], inland, FULL, FULL, p(0.35, 1.0), 0, 'sunflower_plains');
  add(TEMP_RANGES[2], HUMID_RANGES[2], inland, FULL, FULL, FULL, 0, 'forest');
  add(TEMP_RANGES[2], HUMID_RANGES[3], inland, FULL, FULL, FULL, 0, 'birch_forest');
  add(TEMP_RANGES[2], HUMID_RANGES[3], inland, FULL, FULL, p(0.25, 1.0), 0, 'old_growth_birch_forest');
  add(TEMP_RANGES[2], HUMID_RANGES[4], inland, FULL, FULL, FULL, 0, 'dark_forest');

  // Windswept hills on high relief temperate/cold inland
  add(p(-0.45, 0.2), FULL, nearInland, p(-1.0, -0.375), FULL, FULL, 0.01, 'windswept_hills');
  add(p(-0.45, 0.2), p(0.1, 1.0), nearInland, p(-1.0, -0.375), FULL, FULL, 0, 'windswept_forest');
  add(p(-0.45, 0.2), p(-1.0, -0.1), midInland, p(-1.0, -0.375), FULL, FULL, 0.01, 'windswept_gravelly_hills');

  // Warm (T3)
  add(TEMP_RANGES[3], HUMID_RANGES[0], inland, FULL, FULL, FULL, 0, 'savanna');
  add(TEMP_RANGES[3], HUMID_RANGES[1], inland, FULL, FULL, FULL, 0, 'savanna');
  add(TEMP_RANGES[3], HUMID_RANGES[1], farInland, p(-0.78, 0.05), FULL, FULL, 0, 'savanna_plateau');
  add(TEMP_RANGES[3], HUMID_RANGES[0], inland, p(-1.0, -0.375), FULL, peakW, 0, 'windswept_savanna');
  add(TEMP_RANGES[3], HUMID_RANGES[2], inland, FULL, FULL, FULL, 0, 'forest');
  add(TEMP_RANGES[3], HUMID_RANGES[3], inland, FULL, FULL, FULL, 0, 'sparse_jungle');
  add(TEMP_RANGES[3], HUMID_RANGES[4], inland, FULL, FULL, FULL, 0, 'jungle');
  add(TEMP_RANGES[3], HUMID_RANGES[4], farInland, FULL, FULL, p(0.2, 1.0), 0, 'bamboo_jungle');

  // Hot (T4)
  add(TEMP_RANGES[4], p(-1.0, 0.1), inland, FULL, FULL, FULL, 0, 'desert');
  add(TEMP_RANGES[4], p(0.1, 0.3), inland, FULL, FULL, FULL, 0, 'badlands');
  add(TEMP_RANGES[4], p(-1.0, -0.1), farInland, p(0.05, 0.55), FULL, FULL, 0, 'eroded_badlands');
  add(TEMP_RANGES[4], p(0.3, 1.0), farInland, FULL, FULL, FULL, 0, 'wooded_badlands');
  add(TEMP_RANGES[4], p(0.3, 1.0), nearInland, FULL, FULL, FULL, 0, 'badlands');

  // Underground layer (depth >= 0.25)
  const caveD = p(0.2, 0.9);
  add(FULL, p(0.7, 1.0), FULL, FULL, caveD, FULL, 0, 'lush_caves');
  add(FULL, FULL, p(0.8, 1.0), FULL, caveD, FULL, 0, 'dripstone_caves');
  add(FULL, FULL, FULL, p(-1.0, -0.375), p(0.65, 1.0), FULL, 0, 'deep_dark');

  return new Climate.RTree(pts);
}

function buildNetherTree(): Climate.RTree<string> {
  const pts: Array<[Climate.ParamPoint, () => string]> = [
    [Climate.parameters(0.0, 0.0, 0, 0, 0, 0, 0.0), () => 'nether_wastes'],
    [Climate.parameters(0.0, -0.5, 0, 0, 0, 0, 0.0), () => 'soul_sand_valley'],
    [Climate.parameters(0.4, 0.0, 0, 0, 0, 0, 0.0), () => 'crimson_forest'],
    [Climate.parameters(0.0, 0.5, 0, 0, 0, 0, 0.12), () => 'warped_forest'],
    [Climate.parameters(-0.5, 0.0, 0, 0, 0, 0, 0.175), () => 'basalt_deltas'],
  ];
  return new Climate.RTree(pts);
}

const OVERWORLD_TREE = buildOverworldTree();
const NETHER_TREE = buildNetherTree();
const EUCLIDEAN_METRIC = (node: Climate.RNode<string>, values: number[]) => node.distance(values);

function createNoise(positional: ReturnType<XoroshiroRandom['forkPositional']>, name: string, firstOctave: number, amplitudes: number[]): NoiseStack {
  const rng = positional.fromHashOf(name);
  return new NormalNoise(1, firstOctave, amplitudes.length, 'enabled', amplitudes).create(rng);
}

export interface BiomeAtlasSampler {
  seedKey: string;
  seedBigInt: bigint;
  sample(worldX: number, worldZ: number, dimension: PlayerDimension, depthMode?: 'surface' | 'cave'): {
    id: string;
    name: string;
    color: string;
    rgb: [number, number, number];
    elevation: number;
  };
}

const SAMPLER_CACHE = new Map<string, BiomeAtlasSampler>();

export function createBiomeAtlasSampler(rawSeed: string): BiomeAtlasSampler {
  const seedBigInt = parseMinecraftSeed(rawSeed);
  const seedKey = seedBigInt.toString();
  const cached = SAMPLER_CACHE.get(seedKey);
  if (cached) return cached;

  const baseRng = XoroshiroRandom.create(seedBigInt);
  const pos = baseRng.forkPositional();

  const shiftNoise = createNoise(pos, 'minecraft:offset', -3, [1, 1, 1, 0]);
  const tempNoise = createNoise(pos, 'minecraft:temperature', -10, [1.5, 0, 1, 0, 0, 0]);
  const humidNoise = createNoise(pos, 'minecraft:vegetation', -8, [1, 1, 0, 0, 0, 0]);
  const contNoise = createNoise(pos, 'minecraft:continentalness', -9, [1, 1, 2, 2, 2, 1, 1, 1, 1]);
  const erosionNoise = createNoise(pos, 'minecraft:erosion', -9, [1, 1, 0, 1, 1]);
  const weirdNoise = createNoise(pos, 'minecraft:ridge', -7, [1, 2, 1, 0, 0, 0]);

  const netherPos = XoroshiroRandom.create(seedBigInt ^ 0x4f9a231n).forkPositional();
  const netherTemp = createNoise(netherPos, 'minecraft:temperature', -7, [1, 1]);
  const netherHumid = createNoise(netherPos, 'minecraft:vegetation', -7, [1, 1]);

  const endDensity = new DensityFunction.EndOuterIslands(seedBigInt);

  const sampler: BiomeAtlasSampler = {
    seedKey,
    seedBigInt,
    sample(worldX, worldZ, dimension, depthMode = 'surface') {
      const qx = worldX * 0.25;
      const qz = worldZ * 0.25;

      if (dimension === 'nether') {
        const t = netherTemp.get2D(qx * 0.5, qz * 0.5);
        const h = netherHumid.get2D(qx * 0.5, qz * 0.5);
        const target = Climate.target(t, h, 0, 0, 0, 0);
        const id = NETHER_TREE.search(target, EUCLIDEAN_METRIC);
        const meta = BIOME_VISUALS[id] ?? BIOME_VISUALS.nether_wastes;
        const elev = Math.round(64 + (t - h) * 18);
        return { id, name: meta.name, color: ATLAS_DISPLAY_HEX[id] ?? meta.color, rgb: getAtlasRgb(id), elevation: elev };
      }

      if (dimension === 'the_end') {
        const distSq = worldX * worldX + worldZ * worldZ;
        let id = 'end_barrens';
        let elev = 12;
        if (distSq < 130 * 130) {
          id = 'the_end';
          elev = 62;
        } else if (distSq < 900 * 900 && distSq > 130 * 130) {
          const val = endDensity.compute(DensityFunction.context(Math.floor(worldX), 64, Math.floor(worldZ)));
          if (val > 0.25) { id = 'end_highlands'; elev = 72; }
          else if (val > -0.05) { id = 'end_midlands'; elev = 60; }
          else if (val > -0.3) { id = 'small_end_islands'; elev = 48; }
          else { id = 'end_barrens'; elev = 10; }
        } else {
          const val = endDensity.compute(DensityFunction.context(Math.floor(worldX), 64, Math.floor(worldZ)));
          if (val > 0.25) { id = 'end_highlands'; elev = 74; }
          else if (val > -0.05) { id = 'end_midlands'; elev = 62; }
          else if (val > -0.3) { id = 'small_end_islands'; elev = 48; }
          else { id = 'end_barrens'; elev = 10; }
        }
        const meta = BIOME_VISUALS[id] ?? BIOME_VISUALS.end_barrens;
        return { id, name: meta.name, color: ATLAS_DISPLAY_HEX[id] ?? meta.color, rgb: getAtlasRgb(id), elevation: elev };
      }

      // Overworld Multi-Noise with domain shift
      const sx = qx + shiftNoise.get2D(qx, qz) * 4;
      const sz = qz + shiftNoise.get2D(qx + 31.4, qz - 19.8) * 4;

      const t = tempNoise.get2D(sx, sz);
      const h = humidNoise.get2D(sx, sz);
      const c = contNoise.get2D(sx, sz);
      const e = erosionNoise.get2D(sx, sz);
      const w = weirdNoise.get2D(sx, sz);
      const d = depthMode === 'cave' ? 0.72 : 0;

      const target = Climate.target(t, h, c, e, d, w);
      const id = OVERWORLD_TREE.search(target, EUCLIDEAN_METRIC);
      const meta = BIOME_VISUALS[id] ?? BIOME_VISUALS.plains;

      // Topographic elevation estimate for hillshading & bathymetry
      let elevation = 64;
      if (id.includes('deep_') && id.includes('ocean')) {
        elevation = Math.round(34 + c * 14);
      } else if (id.includes('ocean')) {
        elevation = Math.round(48 + c * 16);
      } else if (id.includes('river')) {
        elevation = 59;
      } else if (id.includes('peaks')) {
        elevation = Math.round(115 + Math.abs(w) * 48 - e * 18);
      } else if (id.includes('slopes') || id === 'grove' || id === 'cherry_grove' || id === 'meadow') {
        elevation = Math.round(86 + Math.abs(w) * 24 - e * 14);
      } else if (id.includes('windswept')) {
        elevation = Math.round(84 + Math.abs(w) * 22);
      } else {
        elevation = Math.round(65 + Math.max(0, c + 0.12) * 22 - e * 10 + Math.abs(w) * 8);
      }

      return {
        id,
        name: meta.name,
        color: ATLAS_DISPLAY_HEX[id] ?? meta.color,
        rgb: getAtlasRgb(id),
        elevation,
      };
    },
  };

  if (SAMPLER_CACHE.size > 12) {
    const firstKey = SAMPLER_CACHE.keys().next().value;
    if (firstKey) SAMPLER_CACHE.delete(firstKey);
  }
  SAMPLER_CACHE.set(seedKey, sampler);
  return sampler;
}

/**
 * Generates an RGBA pixel buffer for a viewport with Chunkbase-style biome outlines
 * AND directional topographic hillshading so mountains, coastlines, and oceans have crisp depth.
 */
export function renderBiomeAtlasBuffer(params: {
  seed: string;
  dimension: PlayerDimension;
  depthMode: 'surface' | 'cave';
  width: number;
  height: number;
  camX: number;
  camZ: number;
  scale: number;
  cssW: number;
  cssH: number;
  stepPx: number;
}): { cols: number; rows: number; rgba: Uint8ClampedArray } {
  const { seed, dimension, depthMode, camX, camZ, scale, cssW, cssH, stepPx } = params;
  const cols = Math.max(1, Math.ceil(cssW / stepPx));
  const rows = Math.max(1, Math.ceil(cssH / stepPx));
  const rgba = new Uint8ClampedArray(cols * rows * 4);
  const sampler = createBiomeAtlasSampler(seed);

  const ids = new Array<string>(cols * rows);
  const elevs = new Int16Array(cols * rows);
  const rgbs: Array<[number, number, number]> = new Array(cols * rows);

  for (let py = 0; py < rows; py += 1) {
    const wz = (py * stepPx + stepPx / 2 - cssH / 2) / scale + camZ;
    for (let px = 0; px < cols; px += 1) {
      const wx = (px * stepPx + stepPx / 2 - cssW / 2) / scale + camX;
      const sample = sampler.sample(wx, wz, dimension, depthMode);
      const idx = py * cols + px;
      ids[idx] = sample.id;
      elevs[idx] = sample.elevation;
      rgbs[idx] = sample.rgb;
    }
  }

  for (let py = 0; py < rows; py += 1) {
    for (let px = 0; px < cols; px += 1) {
      const idx = py * cols + px;
      const id = ids[idx];
      const elev = elevs[idx];
      const [baseR, baseG, baseB] = rgbs[idx];

      // Subtle NW -> SE hillshading
      const leftElev = px > 0 ? elevs[idx - 1] : elev;
      const topElev = py > 0 ? elevs[idx - cols] : elev;
      const slope = (elev - leftElev) * 0.55 + (elev - topElev) * 0.55;
      const shade = Math.max(-24, Math.min(26, slope * 1.4));

      // Crisp 1px dark contour on biome boundaries
      const isBorder =
        (px > 0 && ids[idx - 1] !== id)
        || (py > 0 && ids[idx - cols] !== id);
      const borderMul = isBorder ? 0.78 : 1;

      const outIdx = idx * 4;
      rgba[outIdx] = Math.max(0, Math.min(255, Math.round((baseR + shade) * borderMul)));
      rgba[outIdx + 1] = Math.max(0, Math.min(255, Math.round((baseG + shade) * borderMul)));
      rgba[outIdx + 2] = Math.max(0, Math.min(255, Math.round((baseB + shade) * borderMul)));
      rgba[outIdx + 3] = 255;
    }
  }

  return { cols, rows, rgba };
}

/** Searches outward in a spiral grid to locate the nearest matching biome on a seed. */
export function findNearestBiome121(params: {
  seed: string;
  dimension: PlayerDimension;
  targetBiomeId: string;
  originX: number;
  originZ: number;
  depthMode?: 'surface' | 'cave';
  maxRadius?: number;
  stepBlocks?: number;
}): { x: number; z: number; id: string; name: string; distance: number } | null {
  const {
    seed,
    dimension,
    targetBiomeId,
    originX,
    originZ,
    depthMode = 'surface',
    maxRadius = 6400,
    stepBlocks = 48,
  } = params;
  const sampler = createBiomeAtlasSampler(seed);
  const startX = Math.round(originX);
  const startZ = Math.round(originZ);

  const first = sampler.sample(startX, startZ, dimension, depthMode);
  if (first.id === targetBiomeId) {
    return { x: startX, z: startZ, id: first.id, name: first.name, distance: 0 };
  }

  const maxSteps = Math.ceil(maxRadius / stepBlocks);
  for (let ring = 1; ring <= maxSteps; ring += 1) {
    const r = ring * stepBlocks;
    const min = -ring;
    const max = ring;
    for (let i = min; i <= max; i += 1) {
      const candidates: Array<[number, number]> = [
        [startX + i * stepBlocks, startZ - r],
        [startX + i * stepBlocks, startZ + r],
        [startX - r, startZ + i * stepBlocks],
        [startX + r, startZ + i * stepBlocks],
      ];
      for (const [cx, cz] of candidates) {
        const hit = sampler.sample(cx, cz, dimension, depthMode);
        if (hit.id === targetBiomeId) {
          return {
            x: cx,
            z: cz,
            id: hit.id,
            name: hit.name,
            distance: Math.round(Math.hypot(cx - startX, cz - startZ)),
          };
        }
      }
    }
  }
  return null;
}

export const BIOME_FINDER_OPTIONS: Array<{ id: string; name: string; dimension: PlayerDimension; underground?: boolean }> = Object.values(BIOME_VISUALS)
  .map((b) => ({ id: b.id, name: b.name, dimension: b.dimension, underground: b.underground }))
  .sort((a, b) => a.name.localeCompare(b.name));
