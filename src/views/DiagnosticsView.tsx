import { memo, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  Copy,
  Download,
  Globe,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  Wifi,
  Workflow,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { PanelSimulation } from '../state/usePanelSimulation.ts';
import {
  computeOverallDiagnosticStatus,
  formatBytes,
  formatTimestamp,
} from '../state/panelSimulationCore.ts';
import type { DiagnosticCategory, DiagnosticReportSummary, DiagnosticStatus } from '../types/panel.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import {
  getExpandCollapsePreset,
  getFadePreset,
  getInteractiveButtonProps,
} from '../motion/motionPresets.ts';
import { BdsVersionBadge } from '../components/BdsVersionBadge.tsx';
import { CopyableEndpoint } from '../components/CopyableEndpoint.tsx';
import { DeployStageTrack } from '../components/DeployStageTrack.tsx';
import { LiveUptime } from '../components/LiveUptime.tsx';
import { NebulaEmptyState } from '../components/NebulaEmptyState.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { RubberSegment } from '../components/RubberSegment.tsx';
import { NebulaStatus, StatusBeacon, serverStatusPresentation } from '../components/StatusPill.tsx';
import { TelemetryMetricCell } from '../components/TelemetryMetricCell.tsx';
import { AnimatedWordLoader } from '../components/uiverse/AnimatedWordLoader.tsx';
import { ThreeBallLoader } from '../components/uiverse/ThreeBallLoader.tsx';
import {
  clampPercentage,
  getDiagnosticStatusPresentation,
  isThresholdExceeded,
} from '../utils/telemetryFormat.ts';

type CheckStatusFilter = 'all' | DiagnosticStatus;
type CheckCategoryFilter = 'all' | DiagnosticCategory;

function CheckStatusGlyph({ status, active, reducedMotion }: { status: DiagnosticStatus; active: boolean; reducedMotion: boolean }) {
  if (active) {
    return (
      <Loader2
        size={15}
        className={`shrink-0 text-[#69E5EA] ${reducedMotion ? '' : 'animate-spin'}`}
        aria-hidden="true"
      />
    );
  }
  const tone = status === 'failed' ? 'danger' : status === 'warning' ? 'magma' : 'moss';
  const colorClass =
    tone === 'danger' ? 'text-[#FF8F92]' : tone === 'magma' ? 'text-[#FFB875]' : 'text-[#9BE6B0]';
  return (
    <span className={`inline-flex ${colorClass}`}>
      <StatusBeacon tone={tone} size={14} reducedMotion={reducedMotion} />
    </span>
  );
}

function downloadJsonFile(filename: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export const DiagnosticsView = memo(function DiagnosticsView({ sim }: { sim: PanelSimulation }) {
  const { reducedMotion, isTouch } = useNebulaMotion();
  const [statusFilter, setStatusFilter] = useState<CheckStatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CheckCategoryFilter>('all');
  const [expandedCheckId, setExpandedCheckId] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string>(
    () => sim.diagnosticReports[0]?.id ?? '',
  );

  const overallStatus = useMemo(
    () => computeOverallDiagnosticStatus(sim.diagnostics),
    [sim.diagnostics],
  );
  const overallInfo = getDiagnosticStatusPresentation(overallStatus);
  const serverStatusInfo = serverStatusPresentation(sim.serverStatus);

  const counts = useMemo(
    () => ({
      passed: sim.diagnostics.filter((c) => c.status === 'ok').length,
      warnings: sim.diagnostics.filter((c) => c.status === 'warning').length,
      failed: sim.diagnostics.filter((c) => c.status === 'failed').length,
    }),
    [sim.diagnostics],
  );

  const lastCheckedAt = useMemo(() => {
    const timestamps = sim.diagnostics.map((d) => d.checkedAt).sort();
    return timestamps.at(-1) ?? sim.diagnosticReports[0]?.createdAt ?? '';
  }, [sim.diagnosticReports, sim.diagnostics]);

  const filteredChecks = useMemo(
    () =>
      sim.diagnostics.filter((chk) => {
        if (statusFilter !== 'all' && chk.status !== statusFilter) return false;
        if (categoryFilter !== 'all' && chk.category !== categoryFilter) return false;
        return true;
      }),
    [categoryFilter, sim.diagnostics, statusFilter],
  );

  const selectedReport: DiagnosticReportSummary | undefined =
    sim.diagnosticReports.find((r) => r.id === selectedReportId) ?? sim.diagnosticReports[0];

  const maxMemoryGiB = 8;
  const cpuRatio = sim.currentCpuPercent !== null ? clampPercentage(sim.currentCpuPercent, 100) : 0;
  const memGiB = sim.currentMemoryBytes !== null ? sim.currentMemoryBytes / 1024 ** 3 : null;
  const memRatio = memGiB !== null ? clampPercentage(memGiB, maxMemoryGiB) : 0;
  const memThresholdPercent = clampPercentage(sim.monitoringSettings.highMemoryGiB, maxMemoryGiB);
  const diskRatio = Math.max(4, clampPercentage(60 - Math.min(60, sim.diskFreeGiB), 60));

  const cpuExceeded = isThresholdExceeded(sim.currentCpuPercent, sim.monitoringSettings.highCpuPercent, 'above');
  const memExceeded = isThresholdExceeded(memGiB, sim.monitoringSettings.highMemoryGiB, 'above');
  const diskLow = isThresholdExceeded(sim.diskFreeGiB, sim.monitoringSettings.lowDiskGiB, 'below');

  const buildReportPayload = (report?: DiagnosticReportSummary) => ({
    application: 'Nebula Craft Panel Diagnostics',
    generatedAt: new Date().toISOString(),
    overallStatus,
    bdsVersion: sim.activeConfig.version,
    serverStatus: sim.serverStatus,
    counts,
    selectedReport: report ?? null,
    checks: sim.diagnostics,
    alerts: sim.monitoringAlerts,
  });

  return (
    <div className="grid gap-8">
      {/* 1. Open Health Overview */}
      <div className="space-y-6 border-b border-white/[0.06] pb-6">
        <PageHeader
          className="border-b-0 pb-0"
          meta={
            <>
              <NebulaStatus label={overallInfo.label} tone={overallInfo.tone} size="md" />
              <BdsVersionBadge version={sim.activeConfig.version} showProtocol />
              <span className="font-mono text-xs text-[#A297BC] tabular-nums">
                {sim.diagnostics.length} checks · last sweep {lastCheckedAt ? formatTimestamp(lastCheckedAt) : '—'}
              </span>
            </>
          }
          title="System & Bedrock Health"
          description="Live system readiness checks across host libraries, storage mounts, Bedrock server status, and UDP relay reachability."
          actions={
            <>
              <motion.button
                type="button"
                disabled={sim.diagnosticsRunning}
                {...getInteractiveButtonProps(reducedMotion, sim.diagnosticsRunning, isTouch)}
                onClick={sim.rerunDiagnostics}
                className="nether-btn nether-btn--primary"
              >
                <RefreshCw
                  size={15}
                  className={sim.diagnosticsRunning && !reducedMotion ? 'animate-spin' : ''}
                />
                {sim.diagnosticsRunning ? `Running Sweep (${sim.diagnosticsProgress}%)…` : 'Run Diagnostics'}
              </motion.button>
              <motion.button
                type="button"
                {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
                onClick={() => {
                  if (sim.backendConnected) {
                    void sim.exportDiagnosticsReport();
                    return;
                  }
                  downloadJsonFile(`nebula-diagnostics-${Date.now()}.json`, buildReportPayload(selectedReport));
                  sim.notify('success', 'Report JSON exported', 'Diagnostic snapshot saved locally.');
                }}
                className="nether-btn nether-btn--quiet"
              >
                <Download size={15} />
                Export Report
              </motion.button>
            </>
          }
        />

        <AnimatePresence initial={false}>
          {sim.diagnosticsRunning && (
            <motion.div
              {...getExpandCollapsePreset(reducedMotion)}
              className="overflow-hidden rounded-xl bg-[#15111F]"
            >
              <div className="px-4 py-3 sm:px-5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <AnimatedWordLoader
                      prefix="loading"
                      words={['runtime', 'storage', 'network', 'protocol', 'runtime']}
                      activeWord="sweep"
                    />
                    <span className="font-medium text-[#69E5EA]">
                      Sweeping Bedrock subsystems…
                    </span>
                  </div>
                  <span className="font-mono tabular-nums text-[#F3EEFC]">
                    {sim.diagnosticsProgress}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-[3px] bg-[#0B0912]">
                  <div
                    className="h-full w-full origin-left rounded-[2px] bg-[#69E5EA] transition-transform duration-150 ease-out"
                    style={{ transform: `scaleX(${(Math.max(0, Math.min(100, sim.diagnosticsProgress)) / 100).toFixed(4)})` }}
                  />
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="grid grid-cols-2 gap-6 pt-1 lg:grid-cols-4">
          <TelemetryMetricCell
            label="Passed Checks"
            value={counts.passed}
            unit={`/ ${sim.diagnostics.length}`}
            accent="moss"
            meta="Passing system probes"
          />
          <TelemetryMetricCell
            label="Warnings"
            value={counts.warnings}
            accent={counts.warnings > 0 ? 'magma' : 'neutral'}
            meta={counts.warnings > 0 ? 'Requires operator attention' : 'No active warnings'}
          />
          <TelemetryMetricCell
            label="Errors"
            value={counts.failed}
            accent={counts.failed > 0 ? 'danger' : 'neutral'}
            meta={counts.failed > 0 ? 'Blocking readiness fault' : 'Zero failing checks'}
          />
          <TelemetryMetricCell
            label="Last Sweep"
            value={lastCheckedAt ? formatTimestamp(lastCheckedAt) : '—'}
            accent="portal"
            meta={`BDS ${sim.activeConfig.version}`}
          />
        </div>
      </div>

      {/* 2. Three Tonal Subsystem Surfaces */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Card 1: Server Health */}
        <section className="rounded-2xl bg-[#15111F] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="nc-section-title flex items-center gap-2">
                <HardDrive size={16} className="text-[#69E5EA]" />
                Server Health
              </h2>
              <p className="mt-0.5 nc-meta">Linux binary &amp; shared library target</p>
            </div>
            <NebulaStatus
              label={sim.serverStatus === 'running' ? 'Ready' : serverStatusInfo.shortLabel}
              tone={sim.serverStatus === 'running' ? 'moss' : serverStatusInfo.tone}
              pulse={serverStatusInfo.pulse}
            />
          </div>

          <dl className="divide-y divide-white/[0.04] text-xs">
            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-[#A297BC]">BDS Target Binary</dt>
              <dd className="flex items-center gap-2 font-mono text-[#F3EEFC]">
                <span>bedrock_server</span>
                <BdsVersionBadge version={sim.activeConfig.version} compact />
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 py-2">
              <dt className="text-[#A297BC]">Runtime Libraries</dt>
              <dd className="font-mono text-[#9BE6B0]">glibc 2.39 · libcurl4 · OpenSSL 1.1</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 py-2">
              <dt className="text-[#A297BC]">World Directory</dt>
              <dd className="font-mono text-[#B8AED0] truncate">worlds/{sim.activeConfig.levelName}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 py-2">
              <dt className="text-[#A297BC]">Process Uptime</dt>
              <dd className="font-mono tabular-nums text-[#F3EEFC]">
                <LiveUptime
                  uptimeSeconds={sim.uptimeSeconds}
                  getUptimeSeconds={sim.getUptimeSeconds}
                  subscribeUptime={sim.subscribeUptime}
                  running={sim.serverStatus === 'running'}
                  format="short"
                />
              </dd>
            </div>
          </dl>

          <p className="nc-meta pt-1">
            Live host process, storage, and shared library posture.
          </p>
        </section>

        {/* Card 2: Pipeline */}
        <section className="rounded-2xl bg-[#15111F] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="nc-section-title flex items-center gap-2">
                <Workflow size={16} className="text-[#A78BFA]" />
                Pipeline
              </h2>
              <p className="mt-0.5 nc-meta">9-stage BDS update &amp; launch state</p>
            </div>
            <NebulaStatus
              label={sim.pipelineStep.charAt(0).toUpperCase() + sim.pipelineStep.slice(1)}
              tone={sim.pipelineBusy ? 'magma' : sim.pipelineStep === 'running' ? 'moss' : 'soul'}
              pulse={sim.pipelineBusy}
            />
          </div>

          <DeployStageTrack
            pipelineStep={sim.pipelineStep}
            pipelineBusy={sim.pipelineBusy}
            variant="grid"
          />

          <div className="flex items-center justify-between pt-1 text-xs">
            <span className="text-[#A297BC]">
              {sim.pipelineBusy ? 'Deployment pipeline currently executing…' : 'Pipeline idle and ready for next build'}
            </span>
            <button
              type="button"
              onClick={() => sim.setActiveTab('deploy')}
              className="font-semibold text-[#A78BFA] hover:text-[#F3EEFC] transition-colors whitespace-nowrap"
            >
              Open Deploy &rarr;
            </button>
          </div>
        </section>

        {/* Card 4: Network */}
        <section className="rounded-2xl bg-[#15111F] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="nc-section-title flex items-center gap-2">
                <Wifi size={16} className="text-[#69E5EA]" />
                Network
              </h2>
              <p className="mt-0.5 nc-meta">UDP relay &amp; RakNet Unconnected Pong</p>
            </div>
            <NebulaStatus
              label={sim.lastProbe?.status === 'reachable' ? 'Reachable' : sim.lastProbe?.status ?? 'Unchecked'}
              tone={sim.lastProbe?.status === 'reachable' ? 'moss' : 'magma'}
              pulse={sim.lastProbe?.status === 'reachable'}
            />
          </div>

          <dl className="divide-y divide-white/[0.04] text-xs">
            <div className="flex items-baseline justify-between gap-3 py-2">
              <dt className="text-[#A297BC]">Relay Provider</dt>
              <dd className="font-mono font-semibold text-[#F3EEFC]">{sim.tunnel.provider}</dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-[#A297BC] shrink-0">Public Endpoint</dt>
              <dd className="min-w-0">
                {sim.tunnel.address ? (
                  <CopyableEndpoint
                    value={sim.tunnel.address}
                    ariaLabel="Copy public relay endpoint"
                    onCopy={(value) => sim.copyText(value, 'Relay endpoint')}
                  />
                ) : (
                  <span className="font-mono text-[#A297BC]">Local only</span>
                )}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 py-2">
              <dt className="text-[#A297BC]">Port Mapping</dt>
              <dd className="font-mono tabular-nums text-[#F3EEFC]">
                UDP {sim.tunnel.localPort} &rarr; {sim.tunnel.publicPort ?? '—'}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 py-2">
              <dt className="text-[#A297BC]">Latest UDP Probe</dt>
              <dd className="font-mono tabular-nums text-[#9BE6B0]">
                {sim.lastProbe?.latencyMs ? `${sim.lastProbe.latencyMs} ms` : sim.lastProbe?.status ?? 'Not run'}
              </dd>
            </div>
          </dl>

          <div className="flex flex-col gap-2.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {sim.networkProbeRunning ? (
                <ThreeBallLoader label="Pinging UDP relay…" />
              ) : (
                <span className="nc-meta truncate">{sim.lastProbe?.message ?? sim.tunnel.note}</span>
              )}
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={sim.networkProbeRunning}
                  onClick={() => sim.runNetworkProbe('tunnel')}
                  className="nether-btn nether-btn--quiet nether-btn--tiny"
                >
                  <Activity size={13} /> {sim.networkProbeRunning ? 'Probing…' : 'Run UDP Probe'}
                </button>
                <button
                  type="button"
                  disabled={sim.networkProbeRunning}
                  onClick={() => sim.runNetworkProbe('external')}
                  className="nether-btn nether-btn--quiet nether-btn--tiny"
                >
                  <Globe size={13} /> Probe External
                </button>
              </div>
            </div>
            {sim.lastProbe?.external && (
              <div className="font-mono text-[11px] text-[#69E5EA]">
                mc-api.io: {sim.lastProbe.external.online ? 'Online' : 'Unreachable'}
                {sim.lastProbe.external.version ? ` · v${sim.lastProbe.external.version}` : ''}
                {sim.lastProbe.external.onlinePlayers !== null
                  ? ` · ${sim.lastProbe.external.onlinePlayers}/${sim.lastProbe.external.maxPlayers ?? '?'} players`
                  : ''}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 3. Open System Monitoring */}
      <section className="space-y-5 border-b border-white/[0.06] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="nc-section-title">System Monitoring</h2>
            <p className="mt-0.5 nc-meta">Live host utilization against Operations alert thresholds</p>
          </div>
          <NebulaStatus
            surface="inline"
            label={sim.monitoringAlerts.length === 0 ? 'All thresholds nominal' : `${sim.monitoringAlerts.length} active alert(s)`}
            tone={sim.monitoringAlerts.length > 0 ? 'magma' : 'moss'}
          />
        </div>

        <div className="grid grid-cols-2 gap-6 lg:grid-cols-4">
          <TelemetryMetricCell
            label="CPU"
            targetLabel={`< ${sim.monitoringSettings.highCpuPercent}%`}
            value={sim.currentCpuPercent !== null ? sim.currentCpuPercent.toFixed(1) : 'Stopped'}
            unit={sim.currentCpuPercent !== null ? '%' : undefined}
            accent={cpuExceeded ? 'danger' : 'magma'}
            meterPercent={cpuRatio}
            thresholdPercent={sim.monitoringSettings.highCpuPercent}
          />

          <TelemetryMetricCell
            label="Memory"
            targetLabel={`< ${sim.monitoringSettings.highMemoryGiB} GiB`}
            value={sim.currentMemoryBytes !== null ? formatBytes(sim.currentMemoryBytes) : 'Idle'}
            accent={memExceeded ? 'danger' : 'portal'}
            meterPercent={memRatio}
            thresholdPercent={memThresholdPercent}
          />

          <TelemetryMetricCell
            label="Storage Free"
            targetLabel={`≥ ${sim.monitoringSettings.lowDiskGiB} GiB`}
            value={sim.diskFreeGiB.toFixed(1)}
            unit="GiB"
            accent={diskLow ? 'danger' : 'moss'}
            meterPercent={diskRatio}
          />

          <TelemetryMetricCell
            label="Network I/O"
            targetLabel="UDP 19132"
            value={sim.serverStatus === 'running' ? sim.networkMbps.outMbps.toFixed(1) : '0.0'}
            unit="Mbps"
            accent="soul"
            meta={`In ${sim.serverStatus === 'running' ? sim.networkMbps.inMbps.toFixed(1) : '0.0'} Mbps`}
          />
        </div>

        {sim.monitoringAlerts.length > 0 && (
          <div className="rounded-xl border border-[#FFB875]/20 bg-[#FFB875]/[0.07] px-4 py-3 grid gap-2">
            {sim.monitoringAlerts.map((alert) => (
              <div key={alert.id} className="flex items-start gap-2 text-xs text-[#FFB875]">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                <span>
                  <strong className="font-semibold">{alert.title}:</strong> {alert.detail}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 4. Diagnostic Checks */}
      <section className="rounded-2xl bg-[#15111F] p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="nc-section-title">Diagnostic Checks</h2>
            <p className="mt-0.5 nc-meta">Filter by subsystem category or current check state</p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="nc-no-scrollbar max-w-full overflow-x-auto">
              <RubberSegment
                ariaLabel="Filter checks by category"
                size="md"
                equalSlots={false}
                fullWidth={false}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'runtime', label: 'Runtime' },
                  { value: 'storage', label: 'Storage' },
                  { value: 'network', label: 'Network' },
                ]}
                value={categoryFilter}
                onChange={setCategoryFilter}
              />
            </div>

            <div className="nc-no-scrollbar max-w-full overflow-x-auto">
              <RubberSegment
                ariaLabel="Filter checks by status"
                size="md"
                equalSlots={false}
                fullWidth={false}
                options={[
                  { value: 'all', label: `All (${sim.diagnostics.length})` },
                  { value: 'ok', label: `Passed (${counts.passed})` },
                  { value: 'warning', label: `Warnings (${counts.warnings})` },
                  { value: 'failed', label: `Errors (${counts.failed})` },
                ]}
                value={statusFilter}
                onChange={setStatusFilter}
              />
            </div>
          </div>
        </div>

        {filteredChecks.length === 0 ? (
          <NebulaEmptyState
            compact
            motif="checks"
            title="No checks match these filters"
            description="Reset the subsystem category or status filter to inspect all Bedrock probes."
            actionLabel="Reset Filters"
            onAction={() => {
              setStatusFilter('all');
              setCategoryFilter('all');
            }}
          />
        ) : (
          <div className="grid gap-1.5">
            {filteredChecks.map((check) => {
              const isSweeping = sim.activeDiagnosticCheckId === check.id;
              const isExpanded = expandedCheckId === check.id;
              const checkPanelId = `diag-check-panel-${check.id}`;
              return (
                <div
                  key={check.id}
                  className={`rounded-xl overflow-hidden transition-colors duration-150 ${
                    isExpanded ? 'bg-[#08060E]' : ''
                  }`}
                >
                  <div
                    className={`flex flex-col gap-3 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between transition-colors duration-150 ${
                      isSweeping
                        ? 'bg-[#241A35]'
                        : isExpanded
                          ? 'bg-[#1C1728]'
                          : 'bg-[#15111F] hover:bg-[#1C1728]'
                    }`}
                  >
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      aria-controls={checkPanelId}
                      onClick={() => setExpandedCheckId(isExpanded ? null : check.id)}
                      className="flex flex-1 items-start gap-3 min-w-0 text-left cursor-pointer"
                    >
                      <div className="mt-0.5 shrink-0">
                        <CheckStatusGlyph status={check.status} active={isSweeping} reducedMotion={reducedMotion} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-sm font-semibold text-[#F3EEFC]">{check.label}</span>
                          <span className="text-xs text-[#A297BC]" aria-hidden="true">·</span>
                          <span className="font-mono text-xs capitalize text-[#A297BC]">{check.category}</span>
                          {check.metric && (
                            <>
                              <span className="text-xs text-[#A297BC]" aria-hidden="true">·</span>
                              <span className="font-mono text-xs tabular-nums text-[#69E5EA]">{check.metric}</span>
                            </>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-[#B8AED0]">{check.detail}</p>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0 pl-7 sm:pl-0">
                      {isSweeping && !sim.diagnosticsRunning && (
                        <ThreeBallLoader showLabel={false} />
                      )}
                      <motion.button
                        type="button"
                        disabled={sim.diagnosticsRunning || isSweeping}
                        {...getInteractiveButtonProps(reducedMotion, sim.diagnosticsRunning || isSweeping, isTouch)}
                        onClick={() => sim.runSingleDiagnosticCheck(check.id)}
                        className="nether-btn nether-btn--quiet nether-btn--tiny"
                      >
                        <Play size={12} />
                        {isSweeping ? 'Checking…' : 'Run Check'}
                      </motion.button>
                      <button
                        type="button"
                        aria-label={`${isExpanded ? 'Collapse' : 'Inspect'} ${check.label} probe`}
                        aria-expanded={isExpanded}
                        aria-controls={checkPanelId}
                        onClick={() => setExpandedCheckId(isExpanded ? null : check.id)}
                        className="icon-button"
                      >
                        <ChevronDown
                          size={15}
                          className={`text-[#A78BFA] transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`}
                        />
                      </button>
                    </div>
                  </div>

                  <div
                    id={checkPanelId}
                    aria-hidden={!isExpanded}
                    inert={!isExpanded ? true : undefined}
                    data-expanded={isExpanded ? 'true' : 'false'}
                    data-reduced={reducedMotion ? 'true' : 'false'}
                    className={`nc-grid-collapse bg-[#08060E]${isExpanded ? ' border-t border-white/[0.045]' : ' pointer-events-none'}`}
                  >
                    <div className="nc-grid-collapse__inner">
                      <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 px-4 py-3.5 text-xs sm:grid-cols-3">
                        <div>
                          <dt className="font-mono text-[11px] text-[#A297BC]">Probe Identifier</dt>
                          <dd className="mt-0.5 font-mono text-[#F3EEFC]">{check.id}</dd>
                        </div>
                        <div>
                          <dt className="font-mono text-[11px] text-[#A297BC]">Last Check</dt>
                          <dd className="mt-0.5 font-mono tabular-nums text-[#B8AED0]">
                            {formatTimestamp(check.checkedAt)}
                          </dd>
                        </div>
                        <div>
                          <dt className="font-mono text-[11px] text-[#A297BC]">Remediation Posture</dt>
                          <dd className="mt-0.5 text-[#F3EEFC]">
                            {check.status === 'ok'
                              ? 'Nominal — no operator intervention needed.'
                              : 'Degraded — run probe or verify host configuration.'}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 5. Diagnostic Reports */}
      <section className="rounded-2xl bg-[#15111F] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-5 pb-3">
          <div>
            <h2 className="nc-section-title">Diagnostic Reports</h2>
            <p className="mt-0.5 nc-meta">Recent sweep summaries with duration and JSON export</p>
          </div>
          {selectedReport && (
            <span className="font-mono text-xs text-[#A78BFA]">
              Inspecting {selectedReport.id}
            </span>
          )}
        </div>

        {sim.diagnosticReports.length === 0 ? (
          <NebulaEmptyState
            compact
            motif="archive"
            title="No diagnostic reports generated"
            description="Run a subsystem sweep above to generate a downloadable JSON snapshot."
            actionLabel="Run Diagnostics"
            onAction={sim.rerunDiagnostics}
            actionDisabled={sim.diagnosticsRunning}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="nc-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Report</th>
                  <th>Result</th>
                  <th>Errors</th>
                  <th>Warnings</th>
                  <th>Duration</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sim.diagnosticReports.map((report) => {
                  const isSelected = selectedReport?.id === report.id;
                  return (
                    <tr
                      key={report.id}
                      aria-current={isSelected ? 'true' : undefined}
                      className={isSelected ? 'bg-[#1C1728] shadow-[inset_3px_0_0_#A78BFA]' : ''}
                    >
                      <td className="font-mono text-xs tabular-nums text-[#B8AED0]">
                        {formatTimestamp(report.createdAt)}
                      </td>
                      <td>
                        <div className="font-mono text-xs font-semibold text-[#F3EEFC]">{report.id}</div>
                        <div className="text-xs text-[#A297BC] truncate max-w-xs">{report.summary}</div>
                      </td>
                      <td>
                        <NebulaStatus
                          label={
                            report.overallStatus === 'ok'
                              ? 'Passed'
                              : report.overallStatus === 'warning'
                                ? 'Warning'
                                : 'Failed'
                          }
                          tone={
                            report.overallStatus === 'ok'
                              ? 'moss'
                              : report.overallStatus === 'warning'
                                ? 'magma'
                                : 'danger'
                          }
                        />
                      </td>
                      <td className="font-mono tabular-nums text-[#FF8F92]">{report.failedCount}</td>
                      <td className="font-mono tabular-nums text-[#FFB875]">{report.warningCount}</td>
                      <td className="font-mono tabular-nums text-[#B8AED0]">{report.durationMs} ms</td>
                      <td className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => setSelectedReportId(report.id)}
                            className={`nether-btn nether-btn--tiny ${
                              isSelected
                                ? 'bg-[#241A35] text-[#F3EEFC] ring-1 ring-[#A78BFA]/35'
                                : 'nether-btn--quiet'
                            }`}
                          >
                            Details
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              downloadJsonFile(`${report.id}.json`, buildReportPayload(report));
                              sim.notify('success', `Exported ${report.id}.json`);
                            }}
                            className="nether-btn nether-btn--quiet nether-btn--tiny"
                          >
                            <Download size={12} />
                            Export
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {selectedReport && (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={selectedReport.id}
              {...getFadePreset(reducedMotion)}
              className="border-t border-[#A78BFA]/20 bg-[#1C1728] p-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-[#A78BFA]">{selectedReport.id}</span>
                  <span className="text-[#A297BC]" aria-hidden="true">·</span>
                  <BdsVersionBadge version={selectedReport.bdsVersion} compact />
                  <span className="text-[#A297BC]" aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-[#A297BC]">
                    {selectedReport.passedCount} OK · {selectedReport.warningCount} Warn · {selectedReport.failedCount} Error · {selectedReport.durationMs} ms
                  </span>
                </div>
                <ul className="grid gap-1 text-xs text-[#B8AED0]">
                  {selectedReport.highlights.map((line, index) => (
                    <li key={index} className="flex items-start gap-2">
                      <ShieldAlert size={13} className="mt-0.5 shrink-0 text-[#69E5EA]" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <motion.button
                type="button"
                {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
                onClick={() => {
                  void sim.copyText(JSON.stringify(buildReportPayload(selectedReport), null, 2), `Report ${selectedReport.id} JSON`);
                }}
                className="nether-btn nether-btn--quiet nether-btn--tiny shrink-0"
              >
                <Copy size={13} />
                Copy Report JSON
              </motion.button>
            </motion.div>
          </AnimatePresence>
        )}
      </section>
    </div>
  );
});
