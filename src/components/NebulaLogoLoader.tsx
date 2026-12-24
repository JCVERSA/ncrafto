import { useId } from 'react';
import './NebulaLogoLoader.css';

interface NebulaLogoLoaderProps {
  size?: number;
  label?: string;
  className?: string;
}

/**
 * Animated Nebula Craft logo mark built on the exact brand SVG geometry:
 * - Outer moss ring: R_out = 104, R_in = 72 (midline r = 88, stroke = 32), 45° notch at -45°
 * - Inner magma core: 72×72 rounded square (rx = 16) centered at (128, 128)
 * - Outer calibration dial: 4 diagonal-aligned hairline arcs at r = 118
 *
 * Uses per-keyframe easing for a seamless 2.2s horological 4:1 cycle
 * (360° clockwise orbital ring sweep + 90° counter-clockwise voxel lock).
 */
export function NebulaLogoLoader({
  size = 44,
  label = 'Loading Nebula Craft',
  className = '',
}: NebulaLogoLoaderProps) {
  const uid = useId().replace(/:/g, '');
  const ringGradId = `nc-loader-ring-${uid}`;
  const coreGradId = `nc-loader-core-${uid}`;

  return (
    <span
      className={`nebula-logo-loader ${className}`.trim()}
      style={{ width: size, height: size }}
      role="img"
      aria-label={label}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 256 256"
        className="nebula-logo-loader__svg"
        aria-hidden="true"
      >
        <defs>
          <radialGradient
            id={ringGradId}
            cx="128"
            cy="128"
            r="104"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="69.2%" stopColor="#B8F2C8" />
            <stop offset="84.6%" stopColor="#9BE6B0" />
            <stop offset="100%" stopColor="#7FD699" />
          </radialGradient>

          <radialGradient
            id={coreGradId}
            cx="128"
            cy="128"
            r="46"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#FFD3A6" />
            <stop offset="62%" stopColor="#FFB875" />
            <stop offset="100%" stopColor="#EE9E55" />
          </radialGradient>
        </defs>

        {/* Outer calibration dial: 4 hairline quadrant arcs aligned with the -45° home notch */}
        <circle
          className="nebula-logo-loader__dial"
          cx="128"
          cy="128"
          r="118"
          fill="none"
          stroke="#A78BFA"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray="127.69 57.67"
        />

        {/* Recessed circular bearing track matching the exact ring annulus */}
        <circle
          cx="128"
          cy="128"
          r="88"
          fill="none"
          stroke="#9BE6B0"
          strokeWidth="32"
          opacity="0.075"
        />

        {/* Exact Nebula Craft moss orbital ring (315° arc, 45° radial notch at -45°) */}
        <circle
          className="nebula-logo-loader__ring"
          cx="128"
          cy="128"
          r="88"
          fill="none"
          stroke={`url(#${ringGradId})`}
          strokeWidth="32"
          strokeLinecap="butt"
          strokeDasharray="483.81 552.92"
        />

        {/* Inner magma voxel cube: rotation-symmetric shading & beveled rim */}
        <g className="nebula-logo-loader__core">
          <rect
            x="92"
            y="92"
            width="72"
            height="72"
            rx="16"
            fill={`url(#${coreGradId})`}
          />
          <rect
            className="nebula-logo-loader__rim"
            x="95"
            y="95"
            width="66"
            height="66"
            rx="13"
            fill="none"
            stroke="#FFF2E2"
            strokeWidth="3.5"
          />
        </g>
      </svg>
    </span>
  );
}
