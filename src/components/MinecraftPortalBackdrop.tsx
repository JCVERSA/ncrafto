import { useEffect, useRef, useState } from 'react';

export type MinecraftBackdropOutcome = 'idle' | 'denied' | 'granted';

interface MinecraftPortalBackdropProps {
  outcome: MinecraftBackdropOutcome;
  reducedMotion?: boolean;
  className?: string;
}

interface VoxelParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  kind: 'portal' | 'soul' | 'xp' | 'star';
  phase: number;
}

const TARGET_FPS = 16;
const FRAME_MS = 1000 / TARGET_FPS;
const PORTAL_PARTICLE_COUNT = 26;
const SOUL_PARTICLE_COUNT = 16;
const STAR_COUNT = 28;

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function spawnParticle(
  rand: () => number,
  width: number,
  height: number,
  kind: VoxelParticle['kind'],
  initial = false,
): VoxelParticle {
  if (kind === 'portal') {
    // Cluster gently around the lower-left Nether portal archway in the artwork
    const x = width * (0.04 + rand() * 0.24);
    const y = initial ? height * (0.28 + rand() * 0.56) : height * (0.58 + rand() * 0.22);
    return {
      x,
      y,
      vx: (rand() - 0.45) * 9,
      vy: -(12 + rand() * 20),
      size: rand() < 0.35 ? 4 : rand() < 0.72 ? 3 : 2,
      life: initial ? rand() * 5 : 0,
      maxLife: 4 + rand() * 4.5,
      kind,
      phase: rand() * Math.PI * 2,
    };
  }

  if (kind === 'soul') {
    // Soft soul-lantern cyan wisps drifting over the mossy steps and spruce mist
    const x = width * (0.06 + rand() * 0.72);
    const y = initial ? height * (0.36 + rand() * 0.58) : height * (0.68 + rand() * 0.26);
    return {
      x,
      y,
      vx: (rand() - 0.5) * 7,
      vy: -(6 + rand() * 11),
      size: rand() < 0.45 ? 3 : 2,
      life: initial ? rand() * 7 : 0,
      maxLife: 5.5 + rand() * 5.5,
      kind,
      phase: rand() * Math.PI * 2,
    };
  }

  if (kind === 'xp') {
    return {
      x: width * (0.1 + rand() * 0.55),
      y: height * (0.35 + rand() * 0.45),
      vx: (rand() - 0.5) * 14,
      vy: -(18 + rand() * 24),
      size: rand() < 0.4 ? 4 : 3,
      life: initial ? rand() * 3 : 0,
      maxLife: 2.8 + rand() * 2.4,
      kind,
      phase: rand() * Math.PI * 2,
    };
  }

  return {
    x: width * rand(),
    y: height * (0.03 + rand() * 0.42),
    vx: 0,
    vy: 0,
    size: rand() < 0.28 ? 3 : 2,
    life: 0,
    maxLife: 999,
    kind: 'star',
    phase: rand() * Math.PI * 2,
  };
}

/**
 * Full-bleed Minecraft night portal backdrop combining the generated voxel
 * artwork with crisp square portal/soul-lantern pixel particles on a
 * lightweight, visibility-aware 2D canvas.
 */
export function MinecraftPortalBackdrop({
  outcome,
  reducedMotion = false,
  className = '',
}: MinecraftPortalBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const outcomeRef = useRef<MinecraftBackdropOutcome>(outcome);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    outcomeRef.current = outcome;
  }, [outcome]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const rand = mulberry32(19132);
    let width = 0;
    let height = 0;
    let particles: VoxelParticle[] = [];
    let rafId: number | null = null;
    let lastDrawMs = 0;
    let lastTickMs = 0;
    let disposed = false;

    const buildParticles = () => {
      particles = [];
      for (let i = 0; i < STAR_COUNT; i += 1) {
        particles.push(spawnParticle(rand, width, height, 'star', true));
      }
      for (let i = 0; i < PORTAL_PARTICLE_COUNT; i += 1) {
        particles.push(spawnParticle(rand, width, height, 'portal', true));
      }
      for (let i = 0; i < SOUL_PARTICLE_COUNT; i += 1) {
        particles.push(spawnParticle(rand, width, height, 'soul', true));
      }
    };

    const resize = () => {
      const parent = canvas.parentElement;
      const rect = parent ? parent.getBoundingClientRect() : canvas.getBoundingClientRect();
      const nextW = Math.max(1, Math.round(rect.width));
      const nextH = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      const needsSeed = particles.length === 0 || Math.abs(nextW - width) > 120 || Math.abs(nextH - height) > 120;
      width = nextW;
      height = nextH;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;

      if (needsSeed) {
        buildParticles();
      }
    };

    const draw = (timeSec: number, dt: number) => {
      if (disposed || width <= 1 || height <= 1) return;
      ctx.clearRect(0, 0, width, height);

      const currentOutcome = outcomeRef.current;

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];

        if (p.kind === 'star') {
          const tw = 0.5 + 0.5 * Math.sin(timeSec * 0.9 + p.phase);
          if (tw < 0.2) continue;
          const alpha = (0.18 + tw * 0.34).toFixed(3);
          ctx.fillStyle =
            currentOutcome === 'denied'
              ? `rgba(255, 143, 146, ${alpha})`
              : currentOutcome === 'granted'
                ? `rgba(155, 230, 176, ${alpha})`
                : `rgba(221, 214, 254, ${alpha})`;
          ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
          continue;
        }

        if (dt > 0) {
          p.life += dt;
          p.x += (p.vx + Math.sin(timeSec * 1.1 + p.phase) * 5) * dt;
          p.y += p.vy * dt;
          if (p.life >= p.maxLife || p.y < -12 || p.x < -12 || p.x > width + 12) {
            particles[i] = spawnParticle(rand, width, height, p.kind, false);
            continue;
          }
        }

        const t = p.life / p.maxLife;
        const fade = Math.sin(Math.min(1, Math.max(0, t)) * Math.PI);
        const alpha = (fade * (p.kind === 'portal' ? 0.72 : 0.56)).toFixed(3);

        let rgb = '167, 139, 250';
        if (currentOutcome === 'denied') {
          rgb = p.kind === 'portal' ? '255, 143, 146' : '255, 184, 117';
        } else if (currentOutcome === 'granted') {
          rgb = p.kind === 'portal' ? '155, 230, 176' : '105, 229, 234';
        } else if (p.kind === 'portal') {
          rgb = i % 3 === 0 ? '221, 214, 254' : i % 3 === 1 ? '167, 139, 250' : '124, 58, 237';
        } else if (p.kind === 'soul') {
          rgb = i % 4 === 0 ? '155, 230, 176' : '105, 229, 234';
        } else {
          rgb = '155, 230, 176';
        }

        const px = Math.round(p.x);
        const py = Math.round(p.y);
        ctx.fillStyle = `rgba(${rgb}, ${alpha})`;
        ctx.fillRect(px, py, p.size, p.size);

        // Crisp 1px voxel rim gleam on larger portal sparks
        if (p.size >= 3 && fade > 0.45) {
          ctx.fillStyle = `rgba(255, 255, 255, ${(fade * 0.28).toFixed(3)})`;
          ctx.fillRect(px, py, 1, 1);
        }
      }
    };

    resize();
    draw(1.2, 0);

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tick = (nowMs: number) => {
      if (disposed) return;
      if (nowMs - lastDrawMs >= FRAME_MS) {
        const dt = lastTickMs > 0 ? Math.min(0.12, (nowMs - lastTickMs) * 0.001) : 0;
        lastDrawMs = nowMs;
        lastTickMs = nowMs;
        draw(nowMs * 0.001, dt);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (reducedMotion || document.hidden || rafId !== null) return;
      lastDrawMs = 0;
      lastTickMs = 0;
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
      draw(performance.now() * 0.001, 0);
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
      stopLoop();
      ro?.disconnect();
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [reducedMotion]);

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none select-none overflow-hidden bg-[#0B0912] ${className}`.trim()}
    >
      {!imageFailed && (
        <img
          src="/assets/minecraft-night-portal.jpg"
          alt=""
          referrerPolicy="no-referrer"
          decoding="async"
          onError={() => setImageFailed(true)}
          className="h-full w-full object-cover object-[22%_50%] opacity-95"
        />
      )}

      {/* Subtle reactive tint wash for denied/granted states */}
      <div
        className={`absolute inset-0 transition-colors duration-300 ${
          outcome === 'denied'
            ? 'bg-[#3B1018]/28'
            : outcome === 'granted'
              ? 'bg-[#0E281F]/24'
              : 'bg-transparent'
        }`}
      />

      {/* Pixel-art Nether portal, soul lantern & star particle layer */}
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

      {/* Measured scrim keeping the left scene vibrant and right form ultra-legible */}
      <div className="nc-mc-backdrop-scrim absolute inset-0" />
    </div>
  );
}
