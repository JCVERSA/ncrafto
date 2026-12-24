import { useState } from 'react';
import { Compass, Flame, Layers, Sparkles } from 'lucide-react';
import type { ManagedWorld } from '../types/panel.ts';
import { getWorldBiome, type WorldBiomeId } from '../utils/worldBiomes.ts';

type WorldThumbnailSize = 'xs' | 'sm' | 'md' | 'lg';

interface WorldThumbnailProps {
  world?: Pick<ManagedWorld, 'id' | 'name' | 'folder' | 'source' | 'configuration'> | null;
  fallbackName?: string;
  size?: WorldThumbnailSize;
  alt?: string;
  className?: string;
}

const SIZE_MAP: Record<WorldThumbnailSize, { box: string; radius: string; icon: number }> = {
  xs: { box: 'h-6 w-6', radius: 'rounded-[8px]', icon: 12 },
  sm: { box: 'h-9 w-9', radius: 'rounded-[11px]', icon: 15 },
  md: { box: 'h-12 w-12', radius: 'rounded-[14px]', icon: 18 },
  lg: { box: 'h-[52px] w-[52px] sm:h-14 sm:w-14', radius: 'rounded-[18px]', icon: 22 },
};

function BiomeFallbackIcon({ biomeId, size }: { biomeId: WorldBiomeId; size: number }) {
  switch (biomeId) {
    case 'crimson':
      return <Flame size={size} className="text-[#FFB875]" aria-hidden="true" />;
    case 'obsidian':
      return <Layers size={size} className="text-[#69E5EA]" aria-hidden="true" />;
    case 'archive':
      return <Compass size={size} className="text-[#D8B98A]" aria-hidden="true" />;
    case 'meadow':
    default:
      return <Sparkles size={size} className="text-[#9BE6B0]" aria-hidden="true" />;
  }
}

export function WorldThumbnail({
  world,
  fallbackName,
  size = 'sm',
  alt = '',
  className = '',
}: WorldThumbnailProps) {
  const [failed, setFailed] = useState(false);
  const biome = getWorldBiome(world, fallbackName);
  const spec = SIZE_MAP[size];

  return (
    <span
      data-biome={biome.id}
      className={`nc-world-thumb relative grid shrink-0 place-items-center overflow-hidden ${spec.box} ${spec.radius} ${className}`}
      style={{
        background: biome.fallbackGradient,
        boxShadow: `inset 0 1px 0 rgba(255,255,255,0.18), 0 0 0 1px ${biome.ringColor}, 0 6px 14px -8px rgba(0,0,0,0.75)`,
      }}
    >
      {failed ? (
        <BiomeFallbackIcon biomeId={biome.id} size={spec.icon} />
      ) : (
        <img
          src={biome.imageSrc}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className={`h-full w-full object-cover ${biome.imageScaleClass} transition-transform duration-200`}
        />
      )}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit]"
        style={{
          boxShadow: 'inset 0 1px 1px rgba(255,255,255,0.2), inset 0 -6px 12px -6px rgba(8,5,16,0.55)',
        }}
      />
    </span>
  );
}
