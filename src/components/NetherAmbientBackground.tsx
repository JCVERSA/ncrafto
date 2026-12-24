import { memo } from 'react';

export type AmbientMood = 'portal' | 'magma' | 'danger' | 'idle';

/**
 * Zero-cost static obsidian-plum backdrop surface.
 * Replaces full-viewport radial gradient pools and the 960-node rune grid
 * so idle frames incur zero DOM, layout, or GPU paint overhead.
 */
export const NetherAmbientBackground = memo(function NetherAmbientBackground({
  mood = 'portal',
}: {
  mood?: AmbientMood;
}) {
  return (
    <div
      data-mood={mood}
      className="ncraft-atmosphere"
      aria-hidden="true"
    />
  );
});
