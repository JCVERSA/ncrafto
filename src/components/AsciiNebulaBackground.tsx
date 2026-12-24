import { useEffect, useRef } from 'react';

export type AsciiNebulaOutcome = 'idle' | 'denied' | 'granted';

interface AsciiNebulaBackgroundProps {
  outcome: AsciiNebulaOutcome;
  reducedMotion?: boolean;
  opacity?: number;
  className?: string;
}

/**
 * Atmospheric ASCII nebula & aurora curtain rendered on a DPR-scaled canvas
 * in crisp JetBrains Mono glyphs, inspired by bas3line/ascii (MIT, https://github.com/bas3line/ascii).
 *
 * Uses the Nebula Craft obsidian-plum palette (violet, soul cyan, moss) and
 * smoothly shifts to crimson on denied auth or moss/soul on granted auth.
 */
const RAMP = ' .·:!|I';
const STAR_CHARS = ['.', '·', '+', '*'];
const TAU = Math.PI * 2;
const TARGET_FPS = 16;
const FRAME_MS = 1000 / TARGET_FPS;

interface Star {
  nx: number;
  ny: number;
  bright: boolean;
  rate: number;
  phase: number;
  glyph: string;
}

type Rgb = [number, number, number];

const PALETTE = {
  violetDeep: [124, 58, 237] as Rgb,
  violetSoft: [167, 139, 250] as Rgb,
  soul: [105, 229, 234] as Rgb,
  moss: [155, 230, 176] as Rgb,
  star: [162, 151, 188] as Rgb,
  denied: [255, 143, 146] as Rgb,
  deniedDeep: [194, 65, 77] as Rgb,
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(lerp(a[0], b[0], t)),
    Math.round(lerp(a[1], b[1], t)),
    Math.round(lerp(a[2], b[2], t)),
  ];
}

function hash2d(x: number, y: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise(x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = smooth(x - i);
  const v = smooth(y - j);
  const a = hash2d(i, j);
  const b = hash2d(i + 1, j);
  const c = hash2d(i, j + 1);
  const d = hash2d(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createStars(count: number): Star[] {
  const rand = mulberry32(19132);
  const stars: Star[] = [];
  for (let i = 0; i < count; i += 1) {
    const bright = rand() < 0.22;
    stars.push({
      nx: rand(),
      ny: rand() * rand() * 0.92,
      bright,
      rate: 0.18 + rand() * 0.55,
      phase: rand() * TAU,
      glyph: bright ? STAR_CHARS[2 + Math.floor(rand() * 2)] : STAR_CHARS[Math.floor(rand() * 2)],
    });
  }
  return stars;
}

const STATIC_STARS = createStars(72);

export function AsciiNebulaBackground({
  outcome,
  reducedMotion = false,
  opacity = 1,
  className = '',
}: AsciiNebulaBackgroundProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const outcomeRef = useRef<AsciiNebulaOutcome>(outcome);
  const moodRef = useRef({ denied: 0, granted: 0, jitter: 0 });
  const drawFrameRef = useRef<((timeSec: number) => void) | null>(null);

  useEffect(() => {
    outcomeRef.current = outcome;
    if (outcome === 'denied') {
      moodRef.current.jitter = 1;
    }
    if (reducedMotion) {
      drawFrameRef.current?.(1.4);
    }
  }, [outcome, reducedMotion]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    let width = 0;
    let height = 0;
    let cols = 0;
    let rows = 0;
    let cellW = 10;
    let cellH = 18;
    let rafId: number | null = null;
    let lastDrawMs = 0;
    let disposed = false;

    const resize = () => {
      const parent = canvas.parentElement;
      const rect = parent ? parent.getBoundingClientRect() : canvas.getBoundingClientRect();
      const nextW = Math.max(1, Math.round(rect.width));
      const nextH = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      width = nextW;
      height = nextH;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const fontSize = width >= 900 ? 13 : 11;
      cellW = Math.round(fontSize * 0.82);
      cellH = Math.round(fontSize * 1.48);
      cols = Math.max(24, Math.ceil(width / cellW));
      rows = Math.max(14, Math.ceil(height / cellH));
      ctx.font = `500 ${fontSize}px 'JetBrains Mono', ui-monospace, monospace`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
    };

    const draw = (timeSec: number) => {
      if (disposed || width <= 1 || height <= 1) return;

      const targetDenied = outcomeRef.current === 'denied' ? 1 : 0;
      const targetGranted = outcomeRef.current === 'granted' ? 1 : 0;
      const mood = moodRef.current;
      mood.denied = lerp(mood.denied, targetDenied, reducedMotion ? 1 : 0.16);
      mood.granted = lerp(mood.granted, targetGranted, reducedMotion ? 1 : 0.14);
      mood.jitter = Math.max(0, mood.jitter - 0.08);

      ctx.clearRect(0, 0, width, height);

      // Slow dual aurora ribbon flowing across the upper-middle field, leaving
      // breathing room behind the CAD header and footer.
      const hemBase = rows * 0.54;
      const secondBase = rows * 0.34;
      const surgeSpeed = 0.22 + mood.granted * 0.28 + mood.denied * 0.45;
      const jitterAmt = mood.jitter * 1.25;

      for (let c = 0; c < cols; c += 1) {
        const nx = c / cols;
        const x = c + 0.5;

        // Soft side vignette so outer CAD frame edges stay clean.
        const edgeFadeX = smooth(Math.min(1, nx / 0.14)) * smooth(Math.min(1, (1 - nx) / 0.14));
        if (edgeFadeX < 0.04) continue;

        const y0 =
          hemBase +
          rows * 0.08 * Math.sin(x * 0.085 + timeSec * surgeSpeed) +
          rows * 0.035 * Math.sin(x * 0.21 - timeSec * 0.48 + 1.3) +
          (jitterAmt > 0 ? Math.sin(c * 1.9 + timeSec * 28) * jitterAmt : 0);

        const slope =
          0.08 * 0.085 * Math.cos(x * 0.085 + timeSec * surgeSpeed) +
          0.035 * 0.21 * Math.cos(x * 0.21 - timeSec * 0.48 + 1.3);

        const lit =
          (0.54 + 0.42 * smooth(valueNoise(x * 0.06 - timeSec * 0.18, 3.1))) *
          (1 + 0.85 * Math.min(1, Math.abs(slope) * 14));

        const ray = smooth(
          Math.min(1, Math.max(0, (valueNoise(x * 0.42 - timeSec * 0.55, 7.2 + timeSec * 0.12) - 0.26) / 0.52)),
        );
        const curtainHeight = rows * (0.13 + 0.26 * ray * (0.65 + 0.55 * valueNoise(x * 0.09 + timeSec * 0.09, 11.4)));

        // Secondary delicate upper nebula ribbon
        const y1 =
          secondBase +
          rows * 0.055 * Math.sin(x * 0.065 - timeSec * 0.16 + 2.2) +
          rows * 0.025 * Math.cos(x * 0.17 + timeSec * 0.34);

        for (let r = 0; r < rows; r += 1) {
          const ny = r / rows;
          const edgeFadeY = smooth(Math.min(1, ny / 0.14)) * smooth(Math.min(1, (1 - ny) / 0.16));
          if (edgeFadeY < 0.04) continue;

          // Slightly hush glyphs directly behind the center Hairline frame for razor clarity
          const centerDistX = (nx - 0.5) / 0.36;
          const centerDistY = (ny - 0.5) / 0.33;
          const centerMask = 0.28 + 0.72 * smooth(Math.min(1, Math.hypot(centerDistX, centerDistY) * 0.78));

          const d0 = y0 - (r + 0.5);
          const hem = Math.exp(-((Math.max(0, Math.abs(d0) - 0.55) / (d0 > 0 ? 1.15 : 0.75)) ** 2));
          const primary =
            lit *
            Math.max(
              hem,
              d0 >= 0
                ? (0.28 + 0.72 * ray) * Math.max(0, 1 - d0 / curtainHeight) ** 1.45
                : Math.exp(d0 / 2.2) * (0.34 + 0.42 * ray),
            );

          const d1 = y1 - (r + 0.5);
          const secondary =
            0.38 *
            Math.exp(-((d1 / (rows * 0.075)) ** 2)) *
            (0.45 + 0.55 * valueNoise(x * 0.14 + timeSec * 0.14, r * 0.18 + 4));

          const combined = Math.max(primary, secondary) - 0.14;
          if (combined <= 0.02) continue;

          const norm = Math.min(1, combined * 1.15);
          const glyphIdx = Math.min(RAMP.length - 1, 1 + Math.floor(norm * (RAMP.length - 1)));
          const glyph = RAMP[glyphIdx];
          if (glyph === ' ') continue;

          // Altitude-driven color gradient: moss along the bright hem -> soul -> violet crown
          const heightBlend = Math.max(0, Math.min(1, d0 / Math.max(1, curtainHeight)));
          let rgb: Rgb =
            heightBlend < 0.34
              ? mixRgb(PALETTE.moss, PALETTE.soul, heightBlend / 0.34)
              : mixRgb(PALETTE.soul, PALETTE.violetSoft, (heightBlend - 0.34) / 0.66);

          // Blend deeper obsidian-violet on softer secondary ribbon
          if (secondary > primary) {
            rgb = mixRgb(PALETTE.violetDeep, PALETTE.violetSoft, Math.min(1, secondary * 2.2));
          }

          if (mood.denied > 0.01) {
            const dangerTone = mixRgb(PALETTE.deniedDeep, PALETTE.denied, norm);
            rgb = mixRgb(rgb, dangerTone, Math.min(1, mood.denied * 0.92));
          }
          if (mood.granted > 0.01) {
            const grantTone = mixRgb(PALETTE.soul, PALETTE.moss, 0.65);
            rgb = mixRgb(rgb, grantTone, Math.min(1, mood.granted * 0.88));
          }

          const alpha =
            Math.min(0.62, 0.11 + norm * 0.42 + mood.granted * 0.12 + mood.denied * 0.1) *
            edgeFadeX *
            edgeFadeY *
            centerMask;

          if (alpha < 0.025) continue;

          ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
          ctx.fillText(glyph, x * cellW, (r + 0.5) * cellH);
        }
      }

      // Quiet twinkling background starfield in plum-lavender (or reactive tint)
      for (const s of STATIC_STARS) {
        const c = Math.floor(s.nx * cols);
        const r = Math.floor(s.ny * rows);
        const tw = Math.sin(timeSec * s.rate * TAU + s.phase);
        if (!s.bright && tw < -0.35) continue;

        const centerDist = Math.hypot((s.nx - 0.5) / 0.36, (s.ny - 0.5) / 0.34);
        const centerFade = 0.25 + 0.75 * smooth(Math.min(1, centerDist * 0.8));

        let rgb = s.bright ? mixRgb(PALETTE.star, PALETTE.soul, 0.45) : PALETTE.star;
        if (mood.denied > 0.01) {
          rgb = mixRgb(rgb, PALETTE.denied, mood.denied * 0.85);
        } else if (mood.granted > 0.01) {
          rgb = mixRgb(rgb, PALETTE.moss, mood.granted * 0.85);
        }

        const alpha = (s.bright ? 0.24 + Math.max(0, tw) * 0.22 : 0.14 + Math.max(0, tw) * 0.12) * centerFade;
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
        ctx.fillText(s.glyph, (c + 0.5) * cellW, (r + 0.5) * cellH);
      }
    };

    drawFrameRef.current = draw;
    resize();
    draw(1.4);

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tick = (nowMs: number) => {
      if (disposed) return;
      if (nowMs - lastDrawMs >= FRAME_MS) {
        lastDrawMs = nowMs;
        draw(nowMs * 0.001);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (reducedMotion || document.hidden || rafId !== null) return;
      lastDrawMs = 0;
      rafId = window.requestAnimationFrame(tick);
    };

    const handleVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startLoop();
      }
    };

    const handleResize = () => {
      resize();
      draw(performance.now() * 0.001);
    };

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    if (ro && canvas.parentElement) {
      ro.observe(canvas.parentElement);
    }
    window.addEventListener('resize', handleResize, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);

    startLoop();

    return () => {
      disposed = true;
      drawFrameRef.current = null;
      stopLoop();
      ro?.disconnect();
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [reducedMotion]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none select-none ${className}`.trim()}
      style={{ opacity }}
    />
  );
}
