import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Cpu, MemoryStick } from 'lucide-react';
import type { ServerLifecycle } from '../types/panel.ts';
import { BEDROCK_METRICS_WINDOW_MS, type BedrockMetricSample } from '../utils/metricHistory.ts';
import { ConnectedExpandable } from './ConnectedExpandable.tsx';
import { NebulaEmptyState } from './NebulaEmptyState.tsx';

interface BedrockMetricsChartProps {
  samples: BedrockMetricSample[];
  serverStatus: ServerLifecycle | undefined;
  showSeconds?: boolean;
}

const WIDTH = 720;
const HEIGHT = 220;
const LEFT = 0;
const RIGHT = 720;
const TOP = 14;
const BOTTOM = 206;
const PLOT_WIDTH = RIGHT - LEFT;
const PLOT_HEIGHT = BOTTOM - TOP;
const GIB = 1024 ** 3;

function toPlotX(timestamp: number, now: number): number {
  const start = now - BEDROCK_METRICS_WINDOW_MS;
  const progress = Math.max(0, Math.min(1, (timestamp - start) / BEDROCK_METRICS_WINDOW_MS));
  return LEFT + progress * PLOT_WIDTH;
}

function toPlotY(value: number, max: number): number {
  const progress = Math.max(0, Math.min(1, value / max));
  return BOTTOM - progress * PLOT_HEIGHT;
}

/**
 * Generates a smooth monotone cubic Bezier SVG path so telemetry curves
 * never overshoot above 100% or below 0%.
 */
function makeSmoothPath(
  samples: BedrockMetricSample[],
  now: number,
  selectValue: (sample: BedrockMetricSample) => number | null,
  maxValue: number,
): { line: string; area: string; points: Array<{ x: number; y: number; sample: BedrockMetricSample; value: number }> } {
  const points = samples.flatMap((sample) => {
    const value = selectValue(sample);
    if (value === null) return [];
    return [{ x: toPlotX(sample.timestamp, now), y: toPlotY(value, maxValue), sample, value }];
  });

  if (points.length === 0) return { line: '', area: '', points };
  if (points.length === 1) {
    const p = points[0];
    return {
      line: `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`,
      area: '',
      points,
    };
  }

  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i === 0 ? i : i - 1];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2 < points.length ? i + 2 : i + 1];

    const tension = 0.22;
    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = Math.max(TOP, Math.min(BOTTOM, p1.y + (p2.y - p0.y) * tension));
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = Math.max(TOP, Math.min(BOTTOM, p2.y - (p3.y - p1.y) * tension));

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }

  const last = points[points.length - 1];
  const first = points[0];
  const area = `${d} L ${last.x.toFixed(1)} ${BOTTOM} L ${first.x.toFixed(1)} ${BOTTOM} Z`;
  return { line: d, area, points };
}

function formatGigabytes(bytes: number | null): string {
  return bytes === null ? '—' : `${(bytes / GIB).toFixed(2)} GiB`;
}

function formatAge(timestamp: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1_000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.floor(seconds / 60)}m ago`;
}

function timeLabel(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function sampleTimeLabel(timestamp: number, showSeconds: boolean): string {
  return new Date(timestamp).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: showSeconds ? '2-digit' : undefined,
    hour12: false,
  });
}

export const BedrockMetricsChart = memo(function BedrockMetricsChart({
  samples,
  serverStatus,
  showSeconds = true,
}: BedrockMetricsChartProps) {
  const [now, setNow] = useState(() => Date.now());
  const [showCpu, setShowCpu] = useState(true);
  const [showRam, setShowRam] = useState(true);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const plotRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setNow(Date.now());
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [samples.length]);

  const {
    visibleSamples,
    latest,
    memoryScaleGiB,
    memoryScaleBytes,
    cpuSeries,
    ramSeries,
    measurementIsFresh,
    helperText,
    xLabels,
    cpuStats,
    ramStats,
  } = useMemo(() => {
    const visible = samples.filter(
      (sample) => sample.timestamp >= now - BEDROCK_METRICS_WINDOW_MS && sample.timestamp <= now + 30_000,
    );
    const last = visible.at(-1);
    const cpuValues = visible.flatMap((s) => (s.cpuPercent === null ? [] : [s.cpuPercent]));
    const memoryValues = visible.flatMap((s) => (s.memoryBytes === null ? [] : [s.memoryBytes]));
    const largestMemory = Math.max(0, ...memoryValues);
    const scaleGiB = Math.max(1.0, Math.ceil((largestMemory / GIB) * 2) / 2);
    const scaleBytes = scaleGiB * GIB;

    const cpuBuilt = makeSmoothPath(visible, now, (s) => s.cpuPercent, 100);
    const ramBuilt = makeSmoothPath(visible, now, (s) => s.memoryBytes, scaleBytes);
    const fresh = Boolean(last && now - last.timestamp <= 25_000 && serverStatus === 'running');

    const helper = !last
      ? serverStatus === 'running'
        ? 'Listening for the first resource heartbeat…'
        : 'Start the world to watch live CPU and memory curves.'
      : serverStatus === 'running'
        ? `5-minute rolling window · updated ${formatAge(last.timestamp, now)}`
        : `Server ${serverStatus ?? 'stopped'} · last reading ${formatAge(last.timestamp, now)}`;

    const cpuAvg = cpuValues.length ? cpuValues.reduce((a, b) => a + b, 0) / cpuValues.length : null;
    const cpuPeak = cpuValues.length ? Math.max(...cpuValues) : null;
    const ramAvg = memoryValues.length ? memoryValues.reduce((a, b) => a + b, 0) / memoryValues.length : null;
    const ramPeak = memoryValues.length ? Math.max(...memoryValues) : null;

    return {
      visibleSamples: visible,
      latest: last,
      memoryScaleGiB: scaleGiB,
      memoryScaleBytes: scaleBytes,
      cpuSeries: cpuBuilt,
      ramSeries: ramBuilt,
      measurementIsFresh: fresh,
      helperText: helper,
      xLabels: [
        now - BEDROCK_METRICS_WINDOW_MS,
        now - BEDROCK_METRICS_WINDOW_MS * 0.66,
        now - BEDROCK_METRICS_WINDOW_MS * 0.33,
        now,
      ],
      cpuStats: { avg: cpuAvg, peak: cpuPeak },
      ramStats: { avg: ramAvg, peak: ramPeak },
    };
  }, [now, samples, serverStatus]);

  const hoveredSample = hoverIndex !== null ? visibleSamples[hoverIndex] ?? null : null;
  const hoveredXPercent = hoveredSample
    ? Math.max(0, Math.min(100, ((hoveredSample.timestamp - (now - BEDROCK_METRICS_WINDOW_MS)) / BEDROCK_METRICS_WINDOW_MS) * 100))
    : null;

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!plotRef.current || visibleSamples.length === 0) return;
    const rect = plotRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const targetTs = now - BEDROCK_METRICS_WINDOW_MS + ratio * BEDROCK_METRICS_WINDOW_MS;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < visibleSamples.length; i += 1) {
      const dist = Math.abs(visibleSamples[i].timestamp - targetTs);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setHoverIndex(bestIdx);
  };

  const activeCpuValue = hoveredSample?.cpuPercent ?? latest?.cpuPercent ?? null;
  const activeRamValue = hoveredSample?.memoryBytes ?? latest?.memoryBytes ?? null;

  return (
    <section
      className="nc-surface resource-chart-card p-5 flex flex-col justify-between h-full"
      aria-label="CPU and Memory Telemetry"
    >
      {/* Header Row: Title + Live KPI Readouts */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between pb-4 border-b border-white/[0.06]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[10px] bg-[#1C1728] ring-1 ring-white/[0.08]">
              <Activity size={14} className="text-[#A78BFA]" aria-hidden="true" />
            </span>
            <h2 className="nc-section-title truncate">CPU &amp; Memory Telemetry</h2>
          </div>
          <p className="mt-1.5 nc-meta">{helperText}</p>
        </div>

        <div className="flex items-center gap-5 shrink-0">
          <div className="text-left sm:text-right">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#A297BC]">
              <Cpu size={12} className="text-[#FFB875]" aria-hidden="true" />
              CPU {hoveredSample ? '(hover)' : measurementIsFresh ? '(live)' : '(last)'}
            </span>
            <strong className="mt-0.5 block font-mono text-lg font-bold leading-none tabular-nums text-[#FFB875]">
              {activeCpuValue === null ? '—' : `${activeCpuValue.toFixed(1)}%`}
            </strong>
          </div>
          <div className="h-9 w-px bg-white/[0.07]" aria-hidden="true" />
          <div className="text-left sm:text-right">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#A297BC]">
              <MemoryStick size={12} className="text-[#A78BFA]" aria-hidden="true" />
              RAM {hoveredSample ? '(hover)' : measurementIsFresh ? '(live)' : '(last)'}
            </span>
            <strong className="mt-0.5 block font-mono text-lg font-bold leading-none tabular-nums text-[#A78BFA]">
              {formatGigabytes(activeRamValue)}
            </strong>
          </div>
        </div>
      </div>

      <div className="mt-4 grid gap-3.5">
        {/* Interactive Legend + Compact Peak/Avg Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={showCpu}
              onClick={() => setShowCpu((prev) => (prev && !showRam ? prev : !prev))}
              className={`resource-chart-legend-btn ${showCpu ? 'is-active is-cpu' : ''}`}
            >
              <span className="h-[3px] w-3.5 rounded-full bg-[#FFB875]" aria-hidden="true" />
              <span>CPU (%)</span>
            </button>
            <button
              type="button"
              aria-pressed={showRam}
              onClick={() => setShowRam((prev) => (prev && !showCpu ? prev : !prev))}
              className={`resource-chart-legend-btn ${showRam ? 'is-active is-ram' : ''}`}
            >
              <span className="h-0 w-3.5 border-t-2 border-dashed border-[#A78BFA]" aria-hidden="true" />
              <span>Memory (GiB)</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[#A297BC] tabular-nums">
            {cpuStats.peak !== null && (
              <span>
                CPU peak <strong className="font-semibold text-[#FFB875]">{cpuStats.peak.toFixed(1)}%</strong>
                {cpuStats.avg !== null && ` · avg ${cpuStats.avg.toFixed(1)}%`}
              </span>
            )}
            {ramStats.peak !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  RAM peak <strong className="font-semibold text-[#C4B5FD]">{(ramStats.peak / GIB).toFixed(2)} GiB</strong>
                </span>
              </>
            )}
          </div>
        </div>

        {/* Crisp Chart Viewport with HTML-positioned axis labels (never distorted!) */}
        <div className="resource-chart-shell">
          {/* Left Y-Axis (CPU %) */}
          <div className="resource-chart-yaxis resource-chart-yaxis--left" aria-hidden="true">
            {[100, 75, 50, 25, 0].map((tick) => (
              <span key={tick}>{tick}%</span>
            ))}
          </div>

          {/* Interactive SVG Plot Canvas */}
          <div
            ref={plotRef}
            className="resource-chart-plot"
            role="img"
            aria-label="Five-minute Bedrock CPU and RAM utilization chart"
            onPointerMove={handlePointerMove}
            onPointerLeave={() => setHoverIndex(null)}
          >
            {visibleSamples.length === 0 ? (
              <div className="grid min-h-[220px] place-items-center p-4">
                <NebulaEmptyState
                  compact
                  motif="checks"
                  title="No samples in rolling window"
                  description={helperText}
                />
              </div>
            ) : (
              <>
                <svg
                  viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
                  preserveAspectRatio="none"
                  className="resource-chart-svg"
                  aria-hidden="true"
                >
                  <defs>
                    <linearGradient id="resourceCpuFill" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="#FFB875" stopOpacity="0.30" />
                      <stop offset="60%" stopColor="#FFB875" stopOpacity="0.08" />
                      <stop offset="100%" stopColor="#FFB875" stopOpacity="0" />
                    </linearGradient>
                    <linearGradient id="resourceMemoryFill" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="#A78BFA" stopOpacity="0.30" />
                      <stop offset="60%" stopColor="#A78BFA" stopOpacity="0.08" />
                      <stop offset="100%" stopColor="#A78BFA" stopOpacity="0" />
                    </linearGradient>
                    <clipPath id="resourceChartClip">
                      <rect x={LEFT} y={TOP - 6} width={PLOT_WIDTH} height={PLOT_HEIGHT + 12} />
                    </clipPath>
                  </defs>

                  {[0, 25, 50, 75, 100].map((tick) => {
                    const y = toPlotY(tick, 100);
                    return (
                      <line
                        key={tick}
                        x1={LEFT}
                        x2={RIGHT}
                        y1={y}
                        y2={y}
                        className="resource-chart-gridline"
                      />
                    );
                  })}

                  {[0.33, 0.66].map((pct) => {
                    const x = LEFT + PLOT_WIDTH * pct;
                    return (
                      <line
                        key={pct}
                        x1={x}
                        x2={x}
                        y1={TOP}
                        y2={BOTTOM}
                        className="resource-chart-gridline resource-chart-gridline--vertical"
                      />
                    );
                  })}

                  <g clipPath="url(#resourceChartClip)">
                    {showRam && ramSeries.area && (
                      <path d={ramSeries.area} fill="url(#resourceMemoryFill)" />
                    )}
                    {showCpu && cpuSeries.area && (
                      <path d={cpuSeries.area} fill="url(#resourceCpuFill)" />
                    )}
                    {showRam && ramSeries.line && (
                      <path d={ramSeries.line} className="resource-chart-line resource-chart-line--memory" />
                    )}
                    {showCpu && cpuSeries.line && (
                      <path d={cpuSeries.line} className="resource-chart-line resource-chart-line--cpu" />
                    )}
                  </g>
                </svg>

                {/* Crisp HTML-overlay live endpoint markers (perfect circles, never warped!) */}
                {showCpu && latest?.cpuPercent !== null && latest?.cpuPercent !== undefined && (
                  <span
                    aria-hidden="true"
                    className="resource-chart-marker resource-chart-marker--cpu"
                    style={{
                      left: `${((toPlotX(latest.timestamp, now) - LEFT) / PLOT_WIDTH) * 100}%`,
                      top: `${(toPlotY(latest.cpuPercent, 100) / HEIGHT) * 100}%`,
                    }}
                  />
                )}
                {showRam && latest?.memoryBytes !== null && latest?.memoryBytes !== undefined && (
                  <span
                    aria-hidden="true"
                    className="resource-chart-marker resource-chart-marker--ram"
                    style={{
                      left: `${((toPlotX(latest.timestamp, now) - LEFT) / PLOT_WIDTH) * 100}%`,
                      top: `${(toPlotY(latest.memoryBytes, memoryScaleBytes) / HEIGHT) * 100}%`,
                    }}
                  />
                )}

                {/* Hover Crosshair & Floating Tooltip */}
                {hoveredSample && hoveredXPercent !== null && (
                  <>
                    <span
                      aria-hidden="true"
                      className="resource-chart-crosshair"
                      style={{ left: `${hoveredXPercent}%` }}
                    />
                    {showCpu && hoveredSample.cpuPercent !== null && (
                      <span
                        aria-hidden="true"
                        className="resource-chart-hover-dot resource-chart-hover-dot--cpu"
                        style={{
                          left: `${hoveredXPercent}%`,
                          top: `${(toPlotY(hoveredSample.cpuPercent, 100) / HEIGHT) * 100}%`,
                        }}
                      />
                    )}
                    {showRam && hoveredSample.memoryBytes !== null && (
                      <span
                        aria-hidden="true"
                        className="resource-chart-hover-dot resource-chart-hover-dot--ram"
                        style={{
                          left: `${hoveredXPercent}%`,
                          top: `${(toPlotY(hoveredSample.memoryBytes, memoryScaleBytes) / HEIGHT) * 100}%`,
                        }}
                      />
                    )}
                    <div
                      className="resource-chart-tooltip"
                      style={{
                        left: `${hoveredXPercent}%`,
                        transform:
                          hoveredXPercent > 72
                            ? 'translate(calc(-100% - 12px), 0)'
                            : hoveredXPercent < 20
                              ? 'translate(12px, 0)'
                              : 'translate(-50%, 0)',
                      }}
                    >
                      <div className="font-mono text-[10.5px] text-[#A297BC] tabular-nums">
                        {sampleTimeLabel(hoveredSample.timestamp, showSeconds)}
                      </div>
                      <div className="mt-1 grid gap-0.5 font-mono text-[11px] tabular-nums">
                        {showCpu && (
                          <div className="flex items-center justify-between gap-4">
                            <span className="text-[#B8AED0]">CPU</span>
                            <strong className="text-[#FFB875]">
                              {hoveredSample.cpuPercent === null ? '—' : `${hoveredSample.cpuPercent.toFixed(1)}%`}
                            </strong>
                          </div>
                        )}
                        {showRam && (
                          <div className="flex items-center justify-between gap-4">
                            <span className="text-[#B8AED0]">RAM</span>
                            <strong className="text-[#C4B5FD]">
                              {formatGigabytes(hoveredSample.memoryBytes)}
                            </strong>
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
          </div>

          {/* Right Y-Axis (Memory GiB) */}
          <div className="resource-chart-yaxis resource-chart-yaxis--right" aria-hidden="true">
            {[memoryScaleGiB, memoryScaleGiB / 2, 0].map((tick, index) => (
              <span key={index}>
                {tick.toFixed(tick % 1 === 0 ? 0 : 1)} GiB
              </span>
            ))}
          </div>

          {/* X-Axis Timestamps */}
          <div className="resource-chart-xaxis" aria-hidden="true">
            {xLabels.map((timestamp, index) => (
              <span key={index}>
                {index === xLabels.length - 1 ? 'now' : timeLabel(timestamp)}
              </span>
            ))}
          </div>
        </div>

        {/* Expandable Sample Table */}
        {visibleSamples.length > 0 && (
          <ConnectedExpandable
            tone="nested"
            preserveState
            bodyClassName="!p-0"
            header={
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F3EEFC]">Inspect telemetry sample table</span>
                <span className="font-mono text-[11px] tabular-nums text-[#A297BC]">{visibleSamples.length} samples</span>
              </div>
            }
          >
            <div className="resource-chart-table-scroll !rounded-none !rounded-b-[12px]" role="region" aria-label="CPU and RAM telemetry samples" tabIndex={0}>
              <table className="resource-chart-table">
                <caption>Last 5 minutes of Bedrock telemetry</caption>
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">CPU</th>
                    <th scope="col">RAM</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleSamples.slice().reverse().map((sample) => (
                    <tr key={sample.timestamp}>
                      <th scope="row">
                        <time dateTime={new Date(sample.timestamp).toISOString()}>
                          {sampleTimeLabel(sample.timestamp, showSeconds)}
                        </time>
                      </th>
                      <td className="text-[#FFB875]">{sample.cpuPercent === null ? '—' : `${sample.cpuPercent.toFixed(1)}%`}</td>
                      <td className="text-[#C4B5FD]">{formatGigabytes(sample.memoryBytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </ConnectedExpandable>
        )}
      </div>
    </section>
  );
});
