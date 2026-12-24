import type { ManagedWorld } from '../types/panel.ts';

export type WorldBiomeId = 'meadow' | 'crimson' | 'obsidian' | 'archive';

export interface WorldBiomeTheme {
  id: WorldBiomeId;
  label: string;
  imageSrc: string;
  accentHex: string;
  ringColor: string;
  sheenColor: string;
  washGradient: string;
  fallbackGradient: string;
  /** Slight extra zoom to cleanly frame generated square artwork */
  imageScaleClass: string;
}

const BIOME_THEMES: Record<WorldBiomeId, WorldBiomeTheme> = {
  meadow: {
    id: 'meadow',
    label: 'Overworld Meadow',
    imageSrc: '/assets/worlds/world-aetheria.jpg',
    accentHex: '#9BE6B0',
    ringColor: 'rgba(155, 230, 176, 0.28)',
    sheenColor: 'rgba(155, 230, 176, 0.14)',
    washGradient: 'radial-gradient(280px 140px at 0% 0%, rgba(155, 230, 176, 0.12), transparent 72%)',
    fallbackGradient: 'linear-gradient(145deg, #1d3528 0%, #152130 65%, #08060E 100%)',
    imageScaleClass: 'scale-[1.03]',
  },
  crimson: {
    id: 'crimson',
    label: 'Crimson Nether',
    imageSrc: '/assets/worlds/world-crimson-spire.jpg',
    accentHex: '#FFB875',
    ringColor: 'rgba(255, 184, 117, 0.30)',
    sheenColor: 'rgba(255, 143, 102, 0.15)',
    washGradient: 'radial-gradient(280px 140px at 0% 0%, rgba(255, 143, 102, 0.13), transparent 72%)',
    fallbackGradient: 'linear-gradient(145deg, #3c1b22 0%, #2b1828 65%, #08060E 100%)',
    // Zoom past the soft rounded corner framing baked into the generated JPEG
    imageScaleClass: 'scale-[1.16]',
  },
  obsidian: {
    id: 'obsidian',
    label: 'Obsidian Lab',
    imageSrc: '/assets/worlds/world-obsidian-lab.jpg',
    accentHex: '#69E5EA',
    ringColor: 'rgba(105, 229, 234, 0.28)',
    sheenColor: 'rgba(105, 229, 234, 0.14)',
    washGradient: 'radial-gradient(280px 140px at 0% 0%, rgba(105, 229, 234, 0.11), transparent 72%)',
    fallbackGradient: 'linear-gradient(145deg, #172736 0%, #1d162e 65%, #08060E 100%)',
    imageScaleClass: 'scale-[1.04]',
  },
  archive: {
    id: 'archive',
    label: 'Autumn Ruins',
    imageSrc: '/assets/worlds/world-legacy-archive.jpg',
    accentHex: '#D8B98A',
    ringColor: 'rgba(216, 185, 138, 0.26)',
    sheenColor: 'rgba(216, 185, 138, 0.11)',
    washGradient: 'radial-gradient(280px 140px at 0% 0%, rgba(216, 185, 138, 0.10), transparent 72%)',
    fallbackGradient: 'linear-gradient(145deg, #2f2820 0%, #1e1c28 65%, #08060E 100%)',
    imageScaleClass: 'scale-[1.03]',
  },
};

export function getWorldBiomeById(id: WorldBiomeId): WorldBiomeTheme {
  return BIOME_THEMES[id];
}

export function getWorldBiome(
  world?: Pick<ManagedWorld, 'id' | 'name' | 'folder' | 'source' | 'configuration'> | null,
  fallbackName?: string,
): WorldBiomeTheme {
  if (!world) {
    const key = (fallbackName ?? '').toLowerCase();
    if (key.includes('crimson') || key.includes('nether') || key.includes('spire')) return BIOME_THEMES.crimson;
    if (key.includes('obsidian') || key.includes('redstone') || key.includes('lab')) return BIOME_THEMES.obsidian;
    if (key.includes('valley') || key.includes('archive') || key.includes('legacy')) return BIOME_THEMES.archive;
    return BIOME_THEMES.meadow;
  }

  if (world.id === 'world-aetheria') return BIOME_THEMES.meadow;
  if (world.id === 'world-nether-hub') return BIOME_THEMES.crimson;
  if (world.id === 'world-redstone-lab') return BIOME_THEMES.obsidian;
  if (world.id === 'world-legacy-archive') return BIOME_THEMES.archive;

  const text = `${world.name} ${world.folder}`.toLowerCase();
  if (text.includes('crimson') || text.includes('nether') || text.includes('lava') || text.includes('magma')) {
    return BIOME_THEMES.crimson;
  }
  if (text.includes('obsidian') || text.includes('redstone') || text.includes('lab') || text.includes('tech')) {
    return BIOME_THEMES.obsidian;
  }
  if (world.source === 'legacy' || text.includes('archive') || text.includes('valley') || text.includes('ruin')) {
    return BIOME_THEMES.archive;
  }
  if (world.configuration?.gamemode === 'creative' || world.configuration?.advanced?.levelType === 'flat') {
    return BIOME_THEMES.obsidian;
  }
  if (world.configuration?.difficulty === 'hard') {
    return BIOME_THEMES.crimson;
  }
  return BIOME_THEMES.meadow;
}
