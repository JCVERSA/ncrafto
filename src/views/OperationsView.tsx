import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  Archive,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Globe,
  Loader2,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  Terminal,
  Trash2,
  UserPlus,
  Users,
  Wifi,
} from 'lucide-react';
import type { PanelSimulation } from '../state/usePanelSimulation.ts';
import { formatBytes, formatTimestamp } from '../state/panelSimulationCore.ts';
import type { ActivityCategory, PanelRole, TunnelProvider } from '../types/panel.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import {
  getFadePreset,
  getInteractiveButtonProps,
  getStatusTransitionPreset,
} from '../motion/motionPresets.ts';
import { AllowlistBanManager } from '../components/AllowlistBanManager.tsx';
import { AnimatedFilterSelect } from '../components/AnimatedFilterSelect.tsx';
import { BdsVersionBadge } from '../components/BdsVersionBadge.tsx';
import { BedrockAvatar } from '../components/BedrockAvatar.tsx';
import { ConnectedExpandable } from '../components/ConnectedExpandable.tsx';
import { CopyableEndpoint } from '../components/CopyableEndpoint.tsx';
import { useDialogs } from '../components/DialogProvider.tsx';
import { GamerulesCard } from '../components/GamerulesCard.tsx';
import { NebulaEmptyState } from '../components/NebulaEmptyState.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { RubberSegment } from '../components/RubberSegment.tsx';
import { SpringCheck } from '../components/SpringCheck.tsx';
import { NebulaStatus, StatusBeacon } from '../components/StatusPill.tsx';
import { TelemetryMetricCell } from '../components/TelemetryMetricCell.tsx';
import { WelcomeMessageCard } from '../components/WelcomeMessageCard.tsx';
import { MinimalToggleSwitch } from '../components/uiverse/MinimalToggleSwitch.tsx';
import { PixelArtSwitch } from '../components/uiverse/PixelArtSwitch.tsx';
import { ThreeBallLoader } from '../components/uiverse/ThreeBallLoader.tsx';
import { clampPercentage, isThresholdExceeded } from '../utils/telemetryFormat.ts';

const OPS_SECTIONS = [
  { id: 'ops-overview', label: 'Overview' },
  { id: 'ops-monitoring', label: 'Monitoring' },
  { id: 'ops-snapshots', label: 'Snapshots' },
  { id: 'ops-network', label: 'Network' },
  { id: 'ops-restart', label: 'Restart Policy' },
  { id: 'ops-gamerules', label: 'Gamerules' },
  { id: 'ops-welcome', label: 'Welcome Message' },
  { id: 'ops-players', label: 'Players & Admins' },
  { id: 'ops-moderation', label: 'Allowlist & Bans' },
  { id: 'ops-export', label: 'Diagnostic Export' },
  { id: 'ops-activity', label: 'Activity Log' },
] as const;

function getSafeProviderUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    const allowed = host === 'portwarp.com' || host.endsWith('.portwarp.com')
      || host === 'playit.gg' || host.endsWith('.playit.gg');
    return allowed ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export const OperationsView = memo(function OperationsView({ sim }: { sim: PanelSimulation }) {
  const dialogs = useDialogs();
  const { reducedMotion, isTouch } = useNebulaMotion();
  const [snapshotWorldId, setSnapshotWorldId] = useState<string>(() => sim.activeWorld?.id ?? sim.worlds[0]?.id ?? '');
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountRole, setNewAccountRole] = useState<Exclude<PanelRole, 'owner'>>('operator');
  const [newAccountPassword, setNewAccountPassword] = useState('');
  const [redactXuids, setRedactXuids] = useState(true);
  const [redactRelay, setRedactRelay] = useState(false);
  const [redactSeeds, setRedactSeeds] = useState(true);
  const [activityCategory, setActivityCategory] = useState<'all' | ActivityCategory>('all');
  const [activitySearch, setActivitySearch] = useState('');
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);
  const [activeSectionId, setActiveSectionId] = useState<string>(OPS_SECTIONS[0].id);
  const [copiedBundle, setCopiedBundle] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const navRef = useRef<HTMLElement | null>(null);
  const sectionBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const hasPlacedIndicatorRef = useRef(false);
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null);
  const [enableIndicatorSlide, setEnableIndicatorSlide] = useState(false);
  const programmaticScrollUntilRef = useRef<number>(0);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
  }, []);

  const measureIndicator = useCallback(() => {
    const btn = sectionBtnRefs.current[activeSectionId];
    if (!btn || btn.offsetWidth === 0) return;
    const next = { left: btn.offsetLeft, width: btn.offsetWidth };
    setIndicator((prev) =>
      prev && prev.left === next.left && prev.width === next.width ? prev : next,
    );
    if (!hasPlacedIndicatorRef.current) {
      hasPlacedIndicatorRef.current = true;
    } else if (!enableIndicatorSlide) {
      setEnableIndicatorSlide(true);
    }
  }, [activeSectionId, enableIndicatorSlide]);

  useLayoutEffect(() => {
    measureIndicator();
  }, [measureIndicator]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      measureIndicator();
    });
    observer.observe(nav);
    return () => observer.disconnect();
  }, [measureIndicator]);

  useEffect(() => {
    const nav = navRef.current;
    const btn = sectionBtnRefs.current[activeSectionId];
    if (!nav || !btn) return;
    const btnLeft = btn.offsetLeft;
    const btnRight = btnLeft + btn.offsetWidth;
    const viewLeft = nav.scrollLeft;
    const viewRight = viewLeft + nav.clientWidth;
    if (btnLeft < viewLeft + 12 || btnRight > viewRight - 12) {
      const targetLeft = Math.max(0, btnLeft - nav.clientWidth / 2 + btn.offsetWidth / 2);
      nav.scrollTo({ left: targetLeft, behavior: reducedMotion ? 'auto' : 'smooth' });
    }
  }, [activeSectionId, reducedMotion]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let rafId: number | null = null;

    const updateActiveOnScroll = () => {
      rafId = null;
      if (performance.now() < programmaticScrollUntilRef.current) return;

      const docEl = document.documentElement;
      if (window.innerHeight + window.scrollY >= docEl.scrollHeight - 4) {
        setActiveSectionId(OPS_SECTIONS[OPS_SECTIONS.length - 1].id);
        return;
      }

      const nav = navRef.current;
      const isSticky = nav ? window.getComputedStyle(nav).position === 'sticky' : false;
      const navRect = nav?.getBoundingClientRect();
      const anchorY = isSticky && navRect && navRect.height > 0 ? navRect.bottom + 28 : 92;

      let matchedId: string = OPS_SECTIONS[0].id;
      for (const sec of OPS_SECTIONS) {
        const el = document.getElementById(sec.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= anchorY) {
          matchedId = sec.id;
        }
      }
      setActiveSectionId((prev) => (prev === matchedId ? prev : matchedId));
    };

    const onScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(updateActiveOnScroll);
    };

    const cancelProgrammaticLock = () => {
      programmaticScrollUntilRef.current = 0;
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('scrollend', cancelProgrammaticLock, { passive: true });
    window.addEventListener('wheel', cancelProgrammaticLock, { passive: true });
    window.addEventListener('touchstart', cancelProgrammaticLock, { passive: true });
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('scrollend', cancelProgrammaticLock);
      window.removeEventListener('wheel', cancelProgrammaticLock);
      window.removeEventListener('touchstart', cancelProgrammaticLock);
    };
  }, []);

  const handleSelectSection = (sectionId: string) => {
    setActiveSectionId(sectionId);
    const targetEl = document.getElementById(sectionId);
    if (!targetEl || typeof window === 'undefined') return;

    programmaticScrollUntilRef.current = performance.now() + (reducedMotion ? 80 : 1000);
    const nav = navRef.current;
    const isSticky = nav ? window.getComputedStyle(nav).position === 'sticky' : false;
    const navRect = nav?.getBoundingClientRect();
    const stickyOffset = isSticky && navRect && navRect.height > 0 ? Math.max(navRect.bottom + 14, 118) : 68;
    const targetTop = Math.max(0, window.scrollY + targetEl.getBoundingClientRect().top - stickyOffset);

    window.scrollTo({
      top: targetTop,
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
  };

  const usedSnapshotBytes = useMemo(
    () => sim.snapshots.reduce((sum, snap) => sum + snap.sizeBytes, 0),
    [sim.snapshots],
  );
  const storagePct = clampPercentage(usedSnapshotBytes, Math.max(1, sim.snapshotSettings.maxStorageBytes));
  const quotaNearLimit = isThresholdExceeded(storagePct, 85, 'above');

  const exportBundle = useMemo(() => ({
    application: 'Nebula Craft Panel',
    exportedAt: new Date().toISOString(),
    role: sim.role,
    serverStatus: sim.serverStatus,
    bdsVersion: sim.activeConfig.version,
    world: {
      name: sim.activeWorld?.name ?? sim.activeConfig.levelName,
      folder: sim.activeConfig.levelName,
      seed: redactSeeds || sim.capabilities.isViewer ? '[REDACTED]' : sim.activeConfig.seed || 'random',
    },
    adminXuids:
      redactXuids || sim.capabilities.isViewer
        ? sim.activeConfig.adminXuids.map((_, i) => `[REDACTED_XUID_${i + 1}]`)
        : sim.activeConfig.adminXuids,
    tunnel: {
      provider: sim.tunnel.provider,
      status: sim.tunnel.status,
      address: redactRelay ? '[REDACTED_RELAY]' : sim.tunnel.address,
    },
    alerts: sim.monitoringAlerts,
    snapshotCount: sim.snapshots.length,
    diagnosticsSummary: sim.diagnostics.map((d) => ({ id: d.id, status: d.status })),
  }), [
    redactRelay,
    redactSeeds,
    redactXuids,
    sim.activeConfig.adminXuids,
    sim.activeConfig.levelName,
    sim.activeConfig.seed,
    sim.activeConfig.version,
    sim.activeWorld?.name,
    sim.capabilities.isViewer,
    sim.diagnostics,
    sim.monitoringAlerts,
    sim.role,
    sim.serverStatus,
    sim.snapshots.length,
    sim.tunnel.address,
    sim.tunnel.provider,
    sim.tunnel.status,
  ]);

  const deferredExportBundle = useDeferredValue(exportBundle);
  const formattedExportBundle = useMemo(
    () => JSON.stringify(deferredExportBundle, null, 2),
    [deferredExportBundle],
  );

  const filteredEvents = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return sim.activityEvents.filter((event) => {
      if (activityCategory !== 'all' && event.category !== activityCategory) return false;
      if (!q) return true;
      return (
        event.action.toLowerCase().includes(q) ||
        event.summary.toLowerCase().includes(q) ||
        event.actor.toLowerCase().includes(q)
      );
    });
  }, [activityCategory, activitySearch, sim.activityEvents]);

  const handleRestoreSnapshot = async (snapshotId: string, worldName: string) => {
    const accepted = await dialogs.confirm({
      title: 'Restore World Snapshot',
      message: `Roll back "${worldName}" to snapshot ${snapshotId}? Nebula Craft creates a safety snapshot before restoring.`,
      tone: 'warning',
      confirmLabel: 'Restore',
    });
    if (accepted) {
      sim.restoreSnapshot(snapshotId);
    }
  };

  const handleDeleteSnapshot = async (snapshotId: string) => {
    const accepted = await dialogs.confirm({
      title: 'Delete Snapshot',
      message: `Remove snapshot archive ${snapshotId}?`,
      tone: 'danger',
      confirmLabel: 'Delete',
    });
    if (accepted) {
      sim.deleteSnapshot(snapshotId);
    }
  };

  const handleDownloadSnapshot = async (snapshotId: string) => {
    await sim.downloadSnapshotArchive(snapshotId);
  };

  const downloadExportBundle = () => {
    if (sim.backendConnected) {
      void sim.exportDiagnosticsReport();
      return;
    }
    const blob = new Blob([JSON.stringify(exportBundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `nebula-diagnostic-bundle-${Date.now()}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    sim.notify('success', 'Bundle downloaded', 'Diagnostic JSON saved locally.');
  };

  const safeVerificationUrl = getSafeProviderUrl(sim.tunnel.verificationUrl);
  const safeClaimUrl = getSafeProviderUrl(sim.tunnel.claimUrl);
  const cliInstallCommand = sim.tunnel.provider === 'portwarp'
    ? './scripts/install-portwarp.sh'
    : `node scripts/env-manager.mjs set TUNNEL_PROVIDER ${sim.tunnel.provider}`;

  return (
    <div className="grid gap-8">
      {/* Quick jump navigation across all 8 vertical sections with GPU sliding active bridge */}
      <nav
        ref={navRef}
        aria-label="Operations sections"
        className="nc-no-scrollbar relative md:sticky md:top-[60px] z-20 flex items-center gap-1 overflow-x-auto rounded-xl bg-[#15111F]/96 px-2.5 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_10px_22px_-10px_rgba(4,2,10,0.55)] ring-1 ring-white/[0.09]"
      >
        <span
          aria-hidden="true"
          className={`nc-sliding-indicator pointer-events-none absolute top-2 bottom-2 left-0 z-0 rounded-lg bg-[#241A35] shadow-[inset_0_-2px_0_#A78BFA]${
            enableIndicatorSlide && !reducedMotion ? ' is-animated' : ''
          }`}
          style={
            indicator
              ? {
                  transform: `translate3d(${indicator.left}px, 0, 0)`,
                  width: `${indicator.width}px`,
                  opacity: 1,
                }
              : { opacity: 0 }
          }
        />
        {OPS_SECTIONS.map((sec, idx) => {
          const isCurrent = activeSectionId === sec.id;
          return (
            <button
              key={sec.id}
              ref={(el) => {
                sectionBtnRefs.current[sec.id] = el;
              }}
              type="button"
              onClick={() => handleSelectSection(sec.id)}
              aria-current={isCurrent ? 'location' : undefined}
              className={`relative z-10 shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 ${
                isCurrent
                  ? 'text-[#F3EEFC]'
                  : 'text-[#B8AED0] hover:text-[#F3EEFC]'
              }`}
            >
              <span className={`mr-1.5 font-mono text-[11px] transition-colors duration-150 ${isCurrent ? 'text-[#A78BFA]' : 'text-[#A297BC]'}`}>
                {idx + 1}.
              </span>
              {sec.label}
            </button>
          );
        })}
      </nav>

      {/* 1. Open Operations Overview */}
      <section id="ops-overview" className="scroll-mt-[120px] space-y-6 border-b border-white/[0.06] pb-6">
        <PageHeader
          className="border-b-0 pb-0"
          meta={
            <>
              <NebulaStatus
                label={sim.monitoringAlerts.length > 0 ? `${sim.monitoringAlerts.length} Alert(s)` : 'All Watchers Nominal'}
                tone={sim.monitoringAlerts.length > 0 ? 'magma' : 'moss'}
                pulse={sim.monitoringAlerts.length === 0}
                size="md"
              />
              <BdsVersionBadge version={sim.activeConfig.version} compact />
              <span className="font-mono text-xs text-[#A297BC] capitalize">
                Role: {sim.role}
              </span>
            </>
          }
          title="Operations Overview"
          description="Role permissions, archive posture, relay routing, and crash supervisor status."
        />

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-4">
          <TelemetryMetricCell
            label="Active Role"
            value={<span className="capitalize">{sim.role}</span>}
            accent="portal"
            meta={
              sim.capabilities.isOwner
                ? 'Full owner & account controls'
                : sim.capabilities.canAdmin
                  ? 'Admin mutations unlocked'
                  : sim.capabilities.canOperate
                    ? 'Operator lifecycle & console'
                    : 'Read-only inspection'
            }
          />

          <TelemetryMetricCell
            label="Snapshots Stored"
            targetLabel={`${formatBytes(sim.snapshotSettings.maxStorageBytes)} cap`}
            value={sim.snapshots.length}
            unit="archives"
            accent={quotaNearLimit ? 'magma' : 'neutral'}
            meterPercent={storagePct}
            thresholdPercent={85}
            meta={`${formatBytes(usedSnapshotBytes)} used`}
          />

          <TelemetryMetricCell
            label="Public Relay"
            targetLabel={sim.tunnel.status}
            value={sim.tunnel.provider}
            accent="soul"
            meta={sim.tunnel.address ?? 'Local only'}
          />

          <TelemetryMetricCell
            label="Crash Recovery"
            value={sim.recoverySettings.restartAfterCrash ? 'Auto-Restart' : 'Manual'}
            accent={sim.recoverySettings.restartAfterCrash ? 'moss' : 'neutral'}
            meta={`Max ${sim.recoverySettings.maxAttempts} attempts · ${sim.recoverySettings.delaySeconds}s backoff`}
          />
        </div>

        {/* Distinct Operational Surface & Density Switches */}
        <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-4 rounded-xl bg-[#15111F] px-4 py-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#F3EEFC]">Nether Ambient Backdrop</div>
              <p className="mt-0.5 text-[11px] text-[#A297BC]">
                {sim.preferences.ambientGlow
                  ? 'Netherrack rune field active behind canvas'
                  : 'Overworld calm backdrop active (glyphs hidden)'}
              </p>
            </div>
            <PixelArtSwitch
              id="ops-ambient-pixel-switch"
              checked={sim.preferences.ambientGlow}
              ariaLabel="Toggle Nether Ambient Backdrop texture"
              onChange={(next) =>
                sim.setPreferences((prev) => ({ ...prev, ambientGlow: next }))
              }
            />
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl bg-[#15111F] px-4 py-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#F3EEFC]">Compact Layout Rhythm</div>
              <p className="mt-0.5 text-[11px] text-[#A297BC]">
                {sim.preferences.compactDensity
                  ? 'Tighter section gaps and condensed table rows active'
                  : 'Standard breathing room across workspace panels'}
              </p>
            </div>
            <MinimalToggleSwitch
              id="ops-compact-density-switch"
              checked={sim.preferences.compactDensity}
              ariaLabel="Toggle Compact Layout Rhythm"
              onChange={(next) =>
                sim.setPreferences((prev) => ({ ...prev, compactDensity: next }))
              }
            />
          </div>
        </div>
      </section>

      {/* 2. Open Server Monitoring */}
      <section id="ops-monitoring" className="scroll-mt-[120px] space-y-5 border-b border-white/[0.06] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="nc-section-title flex items-center gap-2">
              <Activity size={16} className="text-[#FFB875]" />
              Server Monitoring
            </h2>
            <p className="mt-0.5 nc-meta">Configure CPU, RAM, and disk alert thresholds and monitor live host capacity</p>
          </div>
          <span className="font-mono text-xs text-[#A297BC] tabular-nums">
            Disk free: {sim.diskFreeGiB.toFixed(1)} GiB
          </span>
        </div>

        <div className="grid gap-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <label className="nether-field" htmlFor="mon-low-disk">
              <span>Low Disk Threshold (GiB)</span>
              <input
                id="mon-low-disk"
                type="number"
                min={1}
                max={100}
                disabled={!sim.capabilities.canAdmin}
                className="nether-input font-mono tabular-nums"
                value={sim.monitoringSettings.lowDiskGiB}
                onChange={(e) =>
                  sim.updateMonitoringSettings({
                    lowDiskGiB: Math.max(1, Number(e.target.value) || 1),
                  })
                }
              />
            </label>

            <label className="nether-field" htmlFor="mon-high-cpu">
              <span>High CPU Threshold (%)</span>
              <input
                id="mon-high-cpu"
                type="number"
                min={10}
                max={100}
                disabled={!sim.capabilities.canAdmin}
                className="nether-input font-mono tabular-nums"
                value={sim.monitoringSettings.highCpuPercent}
                onChange={(e) =>
                  sim.updateMonitoringSettings({
                    highCpuPercent: Math.max(10, Math.min(100, Number(e.target.value) || 85)),
                  })
                }
              />
            </label>

            <label className="nether-field" htmlFor="mon-high-ram">
              <span>High RAM Threshold (GiB)</span>
              <input
                id="mon-high-ram"
                type="number"
                min={1}
                max={32}
                step={0.5}
                disabled={!sim.capabilities.canAdmin}
                className="nether-input font-mono tabular-nums"
                value={sim.monitoringSettings.highMemoryGiB}
                onChange={(e) =>
                  sim.updateMonitoringSettings({
                    highMemoryGiB: Math.max(1, Number(e.target.value) || 6),
                  })
                }
              />
            </label>

            <div className="nether-field">
              <span>Host Free Disk</span>
              <div className="nether-input flex items-center justify-between font-mono tabular-nums text-[#9BE6B0]">
                <span>{sim.diskFreeGiB.toFixed(1)} GiB</span>
                <span className="text-[11px] text-[#A297BC]">Live</span>
              </div>
            </div>
          </div>

          {sim.monitoringAlerts.length > 0 ? (
            <div className="rounded-xl border border-[#FF8F92]/20 bg-[#FF8F92]/[0.08] px-4 py-3 grid gap-2">
              {sim.monitoringAlerts.map((alert) => (
                <div key={alert.id} className="flex items-start gap-2.5 text-xs text-[#FF8F92]">
                  <ShieldAlert size={15} className="mt-0.5 shrink-0" />
                  <div>
                    <strong className="font-semibold">{alert.title}:</strong>{' '}
                    <span className="text-[#F3EEFC]/90">{alert.detail}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#9BE6B0]">
              No active threshold alerts. Alerts trigger automatically when CPU, RAM, or free disk exceeds the configured limits.
            </p>
          )}
        </div>
      </section>

      {/* 3. Snapshots & Backups */}
      <section id="ops-snapshots" className="scroll-mt-[120px] rounded-2xl bg-[#15111F] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-4">
          <div>
            <h2 className="nc-section-title flex items-center gap-2">
              <Archive size={16} className="text-[#69E5EA]" />
              Snapshots &amp; Backups
            </h2>
            <p className="mt-0.5 nc-meta">Manual captures, quota usage, automated retention, and rollback actions</p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {sim.snapshotCreating && <ThreeBallLoader label="Archiving…" />}
            <AnimatedFilterSelect
              ariaLabel="Target world for manual snapshot"
              value={snapshotWorldId}
              onChange={setSnapshotWorldId}
              options={sim.worlds.map((world) => ({
                value: world.id,
                label: world.name,
              }))}
            />
            <motion.button
              type="button"
              disabled={!sim.capabilities.canOperate || !snapshotWorldId || sim.snapshotCreating}
              {...getInteractiveButtonProps(reducedMotion, !sim.capabilities.canOperate || !snapshotWorldId || sim.snapshotCreating, isTouch)}
              onClick={() => sim.createSnapshot(snapshotWorldId, 'manual')}
              className="nether-btn nether-btn--primary"
            >
              {sim.snapshotCreating ? (
                <Loader2 size={14} className={reducedMotion ? '' : 'animate-spin'} />
              ) : (
                <Archive size={14} />
              )}
              {sim.snapshotCreating ? 'Capturing…' : 'Create Snapshot'}
            </motion.button>
          </div>
        </div>

        <div className="border-y border-white/[0.045] bg-[#1C1728]/65 px-5 py-4 grid gap-4 md:grid-cols-12 md:items-center">
          <div className="md:col-span-5">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-[#B8AED0]">Backup Storage Quota</span>
              <span className="font-mono tabular-nums text-[#F3EEFC]">
                {formatBytes(usedSnapshotBytes)} / {formatBytes(sim.snapshotSettings.maxStorageBytes)}
              </span>
            </div>
            <div className="relative h-2 overflow-hidden rounded-[3px] bg-[#15111F] ring-1 ring-white/[0.04]">
              <div
                className={`h-full w-full origin-left rounded-[2px] transition-transform duration-200 ease-out ${
                  quotaNearLimit ? 'bg-[#FFB875]' : 'bg-[#69E5EA]'
                }`}
                style={{ transform: `scaleX(${(Math.max(0, Math.min(100, storagePct)) / 100).toFixed(4)})` }}
              />
              <span
                className="absolute top-0 bottom-0 w-[2px] bg-[#F3EEFC]/45"
                style={{ left: 'calc(85% - 1px)' }}
                aria-hidden="true"
              />
            </div>
          </div>

          <div className="md:col-span-7 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 sm:items-end">
            <SpringCheck
              checked={sim.snapshotSettings.enabled}
              disabled={!sim.capabilities.canAdmin}
              onChange={(checked) => sim.updateSnapshotSettings({ enabled: checked })}
              className="flex items-center gap-2.5 text-xs font-semibold text-[#F3EEFC] cursor-pointer pb-2"
            >
              Scheduled backups
            </SpringCheck>
            <SpringCheck
              checked={sim.snapshotSettings.backupBeforeStop}
              disabled={!sim.capabilities.canAdmin}
              onChange={(checked) => sim.updateSnapshotSettings({ backupBeforeStop: checked })}
              className="flex items-center gap-2.5 text-xs font-semibold text-[#F3EEFC] cursor-pointer pb-2"
            >
              Backup before stop
            </SpringCheck>
            <label className="nether-field" htmlFor="snap-interval">
              <span>Interval (hours)</span>
              <input
                id="snap-interval"
                type="number"
                min={1}
                max={168}
                disabled={!sim.capabilities.canAdmin}
                className="nether-input font-mono tabular-nums"
                value={sim.snapshotSettings.intervalHours}
                onChange={(e) =>
                  sim.updateSnapshotSettings({ intervalHours: Math.max(1, Number(e.target.value) || 6) })
                }
              />
            </label>
            <label className="nether-field" htmlFor="snap-retention">
              <span>Retention / world</span>
              <input
                id="snap-retention"
                type="number"
                min={1}
                max={20}
                disabled={!sim.capabilities.canAdmin}
                className="nether-input font-mono tabular-nums"
                value={sim.snapshotSettings.retentionPerWorld}
                onChange={(e) =>
                  sim.updateSnapshotSettings({ retentionPerWorld: Math.max(1, Number(e.target.value) || 5) })
                }
              />
            </label>
          </div>
        </div>

        {sim.snapshots.length === 0 ? (
          <NebulaEmptyState
            compact
            motif="archive"
            title="No snapshots yet"
            description="Create a manual snapshot above to archive a point-in-time zip backup of your world."
            actionLabel={sim.capabilities.canOperate && snapshotWorldId ? 'Create Snapshot' : undefined}
            onAction={
              sim.capabilities.canOperate && snapshotWorldId
                ? () => sim.createSnapshot(snapshotWorldId, 'manual')
                : undefined
            }
            actionDisabled={sim.snapshotCreating}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="nc-table">
              <thead>
                <tr>
                  <th>Snapshot</th>
                  <th>World</th>
                  <th>Created</th>
                  <th>Size</th>
                  <th>Reason</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                <AnimatePresence initial={false}>
                  {sim.snapshots.map((snap) => (
                    <motion.tr
                      key={snap.id}
                      {...getFadePreset(reducedMotion)}
                    >
                      <td>
                        <div className="font-mono text-xs font-semibold text-[#F3EEFC]">{snap.id}</div>
                        <div className="font-mono text-[11px] text-[#A297BC]">SHA {snap.checksumShort}</div>
                      </td>
                      <td className="font-medium text-[#F3EEFC]">{snap.worldName}</td>
                      <td className="font-mono text-xs tabular-nums">{formatTimestamp(snap.createdAt)}</td>
                      <td className="font-mono text-xs tabular-nums">{formatBytes(snap.sizeBytes)}</td>
                      <td className="font-mono text-xs text-[#A78BFA]">{snap.reason}</td>
                      <td className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {sim.capabilities.canAdmin && (
                            <button
                              type="button"
                              onClick={() => { void handleDownloadSnapshot(snap.id); }}
                              className="nether-btn nether-btn--quiet nether-btn--tiny"
                            >
                              <Download size={12} /> Download .zip
                            </button>
                          )}
                          {sim.capabilities.canAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() => { void handleRestoreSnapshot(snap.id, snap.worldName); }}
                                className="nether-btn nether-btn--quiet nether-btn--tiny"
                              >
                                <RotateCcw size={12} /> Restore
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete snapshot ${snap.id}`}
                                onClick={() => { void handleDeleteSnapshot(snap.id); }}
                                className="icon-button icon-button--danger"
                              >
                                <Trash2 size={14} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 4. Network Management + 5. Restart Policy */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2 items-start min-w-0">
        <section id="ops-network" className="scroll-mt-[120px] min-w-0 overflow-hidden rounded-2xl bg-[#15111F] p-5 grid grid-cols-1 gap-4">
          <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
            <div className="min-w-0 flex-1">
              <h2 className="nc-section-title flex items-center gap-2">
                <Wifi size={16} className="text-[#69E5EA] shrink-0" />
                <span>Network Management</span>
              </h2>
              <p className="mt-0.5 nc-meta break-words">
                Install the tunnel client via CLI, then complete linking and probe UDP 19132 here
              </p>
            </div>
            <NebulaStatus
              label={sim.tunnel.status.replace(/_/g, ' ')}
              tone={
                sim.tunnel.status === 'running'
                  ? 'moss'
                  : sim.tunnel.status === 'tunnel_missing'
                    || sim.tunnel.status === 'tunnel_misconfigured'
                    || sim.tunnel.status === 'failed'
                    ? 'danger'
                    : sim.tunnel.status === 'stopped'
                      ? 'neutral'
                      : 'magma'
              }
              pulse={
                sim.tunnel.status === 'running'
                || sim.tunnel.status === 'connecting'
                || sim.tunnel.status === 'starting'
                || sim.tunnel.status === 'awaiting_approval'
              }
            />
          </div>

          <div className="grid grid-cols-1 gap-1.5 min-w-0">
            <RubberSegment
              ariaLabel="Select UDP relay provider"
              size="md"
              disabled={!sim.capabilities.canOperate}
              options={(['portwarp', 'localtonet', 'playit'] as TunnelProvider[]).map((provider) => ({
                value: provider,
                label: provider,
              }))}
              value={sim.tunnel.provider}
              onChange={(provider) => sim.switchTunnelProvider(provider)}
            />
            {sim.backendConnected && (
              <p className="text-[11px] leading-relaxed text-[#A297BC] break-words">
                Default provider is <code className="font-mono text-[#B8AED0]">portwarp</code> (<code className="font-mono text-[#B8AED0]">TUNNEL_PROVIDER</code> in <code className="font-mono text-[#B8AED0]">.env</code>). Change it with <code className="font-mono text-[#69E5EA]">node scripts/env-manager.mjs</code> and restart.
              </p>
            )}
          </div>

          <dl className="divide-y divide-white/[0.04] text-xs">
            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-[#A297BC] shrink-0">Public Endpoint</dt>
              <dd className="min-w-0">
                {sim.tunnel.address ? (
                  <CopyableEndpoint
                    value={sim.tunnel.address}
                    ariaLabel="Copy tunnel endpoint"
                    onCopy={(value) => sim.copyText(value, 'Relay endpoint')}
                  />
                ) : (
                  <span className="font-mono text-[#A297BC]">Pending setup</span>
                )}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-[#A297BC]">Local Port Mapping</dt>
              <dd className="font-mono tabular-nums text-[#F3EEFC]">
                UDP {sim.tunnel.localPort} &rarr; {sim.tunnel.publicPort ?? '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-2">
              <dt className="text-[#A297BC]">Last Probe Result</dt>
              <dd className="font-mono tabular-nums text-[#9BE6B0]">
                {sim.lastProbe?.latencyMs ? `${sim.lastProbe.latencyMs} ms` : sim.lastProbe?.status ?? 'Not run'}
              </dd>
            </div>
          </dl>

          {/* CLI-to-Dashboard Setup Prompts */}
          {(sim.tunnel.status === 'client_missing' || sim.tunnel.status === 'waiting_for_secret') && (
            <div className="min-w-0 overflow-hidden rounded-xl bg-[#1C1728] p-3.5 ring-1 ring-white/[0.06] grid grid-cols-1 gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F3EEFC]">
                <Terminal size={14} className="text-[#69E5EA] shrink-0" />
                <span>CLI Setup Step Required</span>
              </div>
              <p className="text-[11px] leading-relaxed text-[#B8AED0] break-words">
                {sim.tunnel.provider === 'portwarp'
                  ? 'Run the SHA-256 verified installer on your Linux host, then click Retry Connection below to finish linking.'
                  : sim.tunnel.provider === 'playit'
                    ? 'Start the Playit claim flow once playitd is installed on your host.'
                    : 'Set LOCALTONET_AUTH_TOKEN and LOCALTONET_API_KEY in .env via CLI, then restart the panel.'}
              </p>
              <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-[#0B0912] px-3 py-2 ring-1 ring-white/[0.04]">
                <code className="min-w-0 flex-1 font-mono text-[11px] text-[#69E5EA] truncate">{cliInstallCommand}</code>
                <button
                  type="button"
                  onClick={() => { void sim.copyText(cliInstallCommand, 'CLI command'); }}
                  className="icon-button shrink-0"
                  aria-label="Copy CLI command"
                >
                  <Copy size={12} />
                </button>
              </div>
            </div>
          )}

          {/* Portwarp Device Approval Flow */}
          {sim.tunnel.provider === 'portwarp' && (safeVerificationUrl || sim.tunnel.deviceCode) && (
            <div className="min-w-0 overflow-hidden rounded-xl bg-[#241A35] p-3.5 ring-1 ring-[#A78BFA]/25 grid grid-cols-1 gap-2.5">
              <div className="text-xs font-semibold text-[#F3EEFC]">Finish Portwarp Link in Browser</div>
              {sim.capabilities.isViewer ? (
                <p className="text-[11px] text-[#A297BC]">Approval link and temporary code are hidden from viewer accounts.</p>
              ) : (
                <>
                  {sim.tunnel.deviceCode && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-[#0B0912] px-3 py-2">
                      <code className="font-mono text-sm font-bold tracking-widest text-[#69E5EA]">
                        {sim.tunnel.deviceCode}
                      </code>
                      <button
                        type="button"
                        onClick={() => { void sim.copyText(sim.tunnel.deviceCode!, 'Device code'); }}
                        className="nether-btn nether-btn--quiet nether-btn--tiny"
                      >
                        <Copy size={12} /> Copy Code
                      </button>
                    </div>
                  )}
                  {safeVerificationUrl && (
                    <a
                      href={safeVerificationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="nether-btn nether-btn--primary nether-btn--tiny justify-center"
                    >
                      <ExternalLink size={12} /> Open Portwarp Approval
                    </a>
                  )}
                </>
              )}
            </div>
          )}

          {/* Playit Claim Flow */}
          {sim.tunnel.provider === 'playit' && safeClaimUrl && !sim.capabilities.isViewer && (
            <div className="min-w-0 overflow-hidden rounded-xl bg-[#241A35] p-3.5 ring-1 ring-[#A78BFA]/25 grid grid-cols-1 gap-2.5">
              <div className="text-xs font-semibold text-[#F3EEFC]">Finish Playit Agent Claim</div>
              <a
                href={safeClaimUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="nether-btn nether-btn--primary nether-btn--tiny justify-center"
              >
                <ExternalLink size={12} /> Open Playit Claim Link
              </a>
            </div>
          )}

          <div className="flex flex-col gap-3 pt-1 min-w-0">
            {sim.networkProbeRunning ? (
              <ThreeBallLoader label="Pinging UDP relay…" />
            ) : (
              <p className="nc-meta min-w-0 break-words leading-relaxed">{sim.tunnel.note}</p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {sim.tunnel.provider === 'portwarp' && sim.capabilities.canOperate && (
                <button
                  type="button"
                  disabled={sim.portwarpRetrying}
                  onClick={() => { void sim.retryPortwarpSetup(); }}
                  className="nether-btn nether-btn--primary nether-btn--tiny"
                >
                  <RefreshCw size={12} className={sim.portwarpRetrying && !reducedMotion ? 'animate-spin' : ''} />
                  {sim.portwarpRetrying ? 'Checking…' : 'Retry Connection'}
                </button>
              )}
              {sim.tunnel.provider === 'playit' && sim.capabilities.canOperate && (
                <button
                  type="button"
                  onClick={() => { void sim.startPlayitSetup(); }}
                  className="nether-btn nether-btn--primary nether-btn--tiny"
                >
                  <ExternalLink size={12} /> Start Claim Setup
                </button>
              )}
              <motion.button
                type="button"
                disabled={sim.networkProbeRunning}
                {...getInteractiveButtonProps(reducedMotion, sim.networkProbeRunning, isTouch)}
                onClick={() => sim.runNetworkProbe('local')}
                className="nether-btn nether-btn--quiet nether-btn--tiny"
              >
                Probe Local
              </motion.button>
              <motion.button
                type="button"
                disabled={sim.networkProbeRunning}
                {...getInteractiveButtonProps(reducedMotion, sim.networkProbeRunning, isTouch)}
                onClick={() => sim.runNetworkProbe('tunnel')}
                className="nether-btn nether-btn--quiet nether-btn--tiny"
              >
                <RefreshCw size={13} className={sim.networkProbeRunning && !reducedMotion ? 'animate-spin' : ''} />
                {sim.networkProbeRunning ? 'Probing…' : 'Probe Tunnel'}
              </motion.button>
              <motion.button
                type="button"
                disabled={sim.networkProbeRunning}
                {...getInteractiveButtonProps(reducedMotion, sim.networkProbeRunning, isTouch)}
                onClick={() => sim.runNetworkProbe('external')}
                className="nether-btn nether-btn--quiet nether-btn--tiny"
              >
                <Globe size={13} />
                Probe External (mc-api.io)
              </motion.button>
            </div>
            {sim.lastProbe && (
              <div className="rounded-xl bg-[#0F0C18] px-3.5 py-2.5 text-xs ring-1 ring-white/[0.06] space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#F3EEFC]">
                    {sim.lastProbe.source === 'external'
                      ? 'External Check (mc-api.io)'
                      : sim.lastProbe.source === 'local'
                        ? 'Loopback Probe'
                        : 'Tunnel Probe'}
                  </span>
                  <span
                    className={`font-mono text-[11px] ${
                      sim.lastProbe.status === 'reachable' ? 'text-[#9BE6B0]' : 'text-[#FFB875]'
                    }`}
                  >
                    {sim.lastProbe.status}
                    {sim.lastProbe.latencyMs !== null ? ` · ${sim.lastProbe.latencyMs} ms` : ''}
                  </span>
                </div>
                <p className="text-[11px] text-[#B8AED0]">{sim.lastProbe.message}</p>
                {sim.lastProbe.external && (
                  <p className="font-mono text-[11px] text-[#69E5EA]">
                    {sim.lastProbe.external.motd ?? sim.activeConfig.serverName}
                    {sim.lastProbe.external.version ? ` · v${sim.lastProbe.external.version}` : ''}
                    {sim.lastProbe.external.onlinePlayers !== null
                      ? ` · ${sim.lastProbe.external.onlinePlayers}/${sim.lastProbe.external.maxPlayers ?? '?'} players`
                      : ''}
                  </p>
                )}
              </div>
            )}
          </div>
        </section>

        <section id="ops-restart" className="scroll-mt-[120px] min-w-0 overflow-hidden rounded-2xl bg-[#15111F] p-5 grid grid-cols-1 gap-4">
          <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
            <div className="min-w-0 flex-1">
              <h2 className="nc-section-title flex items-center gap-2">
                <RefreshCw size={16} className="text-[#FFB875] shrink-0" />
                <span>Restart Policy</span>
              </h2>
              <p className="mt-0.5 nc-meta">Daily maintenance schedule &amp; automatic crash recovery</p>
            </div>
            <NebulaStatus
              label={`Phase: ${sim.recoveryState.phase}`}
              tone={
                sim.recoveryState.phase === 'idle'
                  ? 'soul'
                  : sim.recoveryState.phase === 'exhausted'
                    ? 'danger'
                    : 'magma'
              }
              pulse={sim.recoveryState.phase === 'waiting' || sim.recoveryState.phase === 'starting'}
            />
          </div>

          <div
            className={`nc-joined nc-joined--nested overflow-hidden${
              sim.restartSettings.enabled ? ' is-expanded' : ''
            }`}
          >
            <div
              className={`px-3.5 py-3 transition-colors duration-150 ${
                sim.restartSettings.enabled ? 'bg-[#241A35]' : 'bg-[#1C1728]'
              }`}
            >
              <SpringCheck
                checked={sim.restartSettings.enabled}
                disabled={!sim.capabilities.canAdmin}
                onChange={(checked) => sim.updateRestartSettings({ enabled: checked })}
                className="flex items-center gap-3 text-xs font-semibold text-[#F3EEFC] cursor-pointer"
              >
                Enable daily scheduled Bedrock restart
              </SpringCheck>
            </div>

            <div
              aria-hidden={!sim.restartSettings.enabled}
              inert={!sim.restartSettings.enabled ? true : undefined}
              data-expanded={sim.restartSettings.enabled ? 'true' : 'false'}
              data-reduced={reducedMotion ? 'true' : 'false'}
              className={`nc-grid-collapse bg-[#08060E]${sim.restartSettings.enabled ? ' border-t border-white/[0.045]' : ' pointer-events-none'}`}
            >
              <div className="nc-grid-collapse__inner">
                <div className="grid grid-cols-1 gap-3 p-3.5 sm:grid-cols-3">
                  <label className="nether-field" htmlFor="ops-restart-time">
                    <span>Daily Time</span>
                    <input
                      id="ops-restart-time"
                      type="time"
                      disabled={!sim.capabilities.canAdmin}
                      className="nether-input font-mono"
                      value={sim.restartSettings.time}
                      onChange={(e) => sim.updateRestartSettings({ time: e.target.value })}
                    />
                  </label>
                  <label className="nether-field" htmlFor="ops-restart-tz">
                    <span>Time Zone</span>
                    <input
                      id="ops-restart-tz"
                      type="text"
                      disabled={!sim.capabilities.canAdmin}
                      className="nether-input font-mono"
                      value={sim.restartSettings.timeZone}
                      onChange={(e) => sim.updateRestartSettings({ timeZone: e.target.value })}
                    />
                  </label>
                  <label className="nether-field" htmlFor="ops-restart-warn">
                    <span>Chat Warning (min)</span>
                    <input
                      id="ops-restart-warn"
                      type="number"
                      min={1}
                      max={30}
                      disabled={!sim.capabilities.canAdmin}
                      className="nether-input font-mono tabular-nums"
                      value={sim.restartSettings.warningMinutes}
                      onChange={(e) =>
                        sim.updateRestartSettings({ warningMinutes: Math.max(1, Number(e.target.value) || 5) })
                      }
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-5 pt-1">
            <SpringCheck
              checked={sim.recoverySettings.restartAfterCrash}
              disabled={!sim.capabilities.canAdmin}
              onChange={(checked) => sim.updateRecoverySettings({ restartAfterCrash: checked })}
              className="flex items-center gap-2.5 text-xs font-medium text-[#F3EEFC] cursor-pointer"
            >
              Auto-restart after crash
            </SpringCheck>
            <SpringCheck
              checked={sim.recoverySettings.startAfterPanelRestart}
              disabled={!sim.capabilities.canAdmin}
              onChange={(checked) =>
                sim.updateRecoverySettings({ startAfterPanelRestart: checked })
              }
              className="flex items-center gap-2.5 text-xs font-medium text-[#F3EEFC] cursor-pointer"
            >
              Resume after host reboot
            </SpringCheck>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#A297BC]">
            <span>Crash recovery attempts: <span className="font-mono text-[#F3EEFC] tabular-nums">{sim.recoveryState.attempts}</span></span>
            <span>{sim.recoveryState.lastError ? `Last error: ${sim.recoveryState.lastError}` : 'Supervisor nominal'}</span>
          </div>
        </section>
      </div>

      {/* 5b. Live Bedrock Gamerules */}
      <section id="ops-gamerules" className="scroll-mt-[120px]">
        <GamerulesCard sim={sim} idPrefix="ops-gamerules" />
      </section>

      {/* 5c. Editable Join Welcome Message */}
      <section id="ops-welcome" className="scroll-mt-[120px]">
        <WelcomeMessageCard sim={sim} idPrefix="ops-welcome" />
      </section>

      {/* 6. Players & Admins */}
      <section id="ops-players" className="scroll-mt-[120px] rounded-2xl bg-[#15111F] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-5 pb-3">
          <div>
            <h2 className="nc-section-title flex items-center gap-2">
              <Users size={16} className="text-[#9BE6B0]" />
              Players &amp; Admins
            </h2>
            <p className="mt-0.5 nc-meta">
              Manage Bedrock operators and Owner-only panel accounts
            </p>
          </div>
          <span className="font-mono text-xs text-[#A297BC] tabular-nums">
            {sim.onlinePlayersCount}/{sim.players.length} online
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12">
          {/* Player roster table */}
          <div className="lg:col-span-7 overflow-x-auto">
            <table className="nc-table">
              <thead>
                <tr>
                  <th>Player</th>
                  <th>XUID</th>
                  <th>Ping</th>
                  <th className="text-right">Controls</th>
                </tr>
              </thead>
              <tbody>
                {sim.players.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-xs text-[#A297BC]">
                      No players recorded yet. Connected Bedrock players will appear here automatically.
                    </td>
                  </tr>
                ) : sim.players.map((player) => (
                  <tr key={player.id}>
                    <td>
                      <div className="flex items-center gap-2.5">
                        <BedrockAvatar
                          name={player.name}
                          avatarKey={player.id}
                          backendConnected={sim.backendConnected}
                          sizeClass="h-7 w-7"
                          pixelSize={48}
                          roundedClass="rounded-lg"
                        />
                        <span className={player.online ? 'text-[#9BE6B0]' : 'text-[#A297BC]'}>
                          <StatusBeacon
                            tone={player.online ? 'moss' : 'neutral'}
                            pulse={player.online}
                            reducedMotion={reducedMotion}
                            size={11}
                          />
                        </span>
                        <span className="font-semibold text-[#F3EEFC]">{player.name}</span>
                        {player.isOperator && (
                          <span className="rounded-[5px] bg-[#FFB875]/12 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#FFB875]">
                            OP
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="font-mono text-xs text-[#A297BC]">
                      {sim.capabilities.isViewer ? 'Redacted · viewer' : player.xuid}
                    </td>
                    <td className="font-mono text-xs tabular-nums text-[#69E5EA]">
                      {player.pingMs !== null ? `${player.pingMs} ms` : 'Offline'}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!sim.capabilities.canAdmin}
                          onClick={() => sim.togglePlayerOp(player.id)}
                          className={`nether-btn nether-btn--tiny ${
                            player.isOperator ? 'nether-btn--danger' : 'nether-btn--moss'
                          }`}
                        >
                          <Shield size={12} />
                          {player.isOperator ? 'De-op' : 'Op'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Panel Accounts (Owner only) */}
          <div className="lg:col-span-5 bg-[#1C1728]/35 p-5 grid gap-3.5 content-start border-t border-white/[0.05] lg:border-t-0 lg:border-l lg:border-white/[0.05]">
            <div className="flex items-center justify-between gap-2">
              <span className="nc-card-title">
                Panel Accounts
              </span>
              <span className="font-mono text-xs text-[#A78BFA]">
                Owner only · scrypt
              </span>
            </div>

            <div className="grid gap-2">
              <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                <input
                  type="text"
                  placeholder="Username (3–28 chars)…"
                  disabled={!sim.capabilities.isOwner}
                  value={newAccountName}
                  onChange={(e) => setNewAccountName(e.target.value)}
                  className="nether-input"
                />
                <AnimatedFilterSelect
                  ariaLabel="Account role"
                  disabled={!sim.capabilities.isOwner}
                  value={newAccountRole}
                  onChange={(next) => setNewAccountRole(next as Exclude<PanelRole, 'owner'>)}
                  options={[
                    { value: 'admin', label: 'admin' },
                    { value: 'operator', label: 'operator' },
                    { value: 'viewer', label: 'viewer' },
                  ]}
                />
              </div>

              <div className="flex gap-2">
                {sim.backendConnected && (
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder="Password (min 8 chars)…"
                    disabled={!sim.capabilities.isOwner}
                    value={newAccountPassword}
                    onChange={(e) => setNewAccountPassword(e.target.value)}
                    className="nether-input font-mono flex-1 min-w-0"
                  />
                )}
                <button
                  type="button"
                  disabled={
                    !sim.capabilities.isOwner ||
                    !newAccountName.trim() ||
                    (sim.backendConnected && newAccountPassword.length < 8)
                  }
                  onClick={() => {
                    sim.addDemoAccount(newAccountName, newAccountRole, newAccountPassword || undefined);
                    setNewAccountName('');
                    setNewAccountPassword('');
                  }}
                  className={`nether-btn nether-btn--primary ${sim.backendConnected ? 'shrink-0' : 'w-full'}`}
                >
                  <UserPlus size={14} /> Add
                </button>
              </div>
            </div>

            <ul className="grid gap-1">
              {sim.demoAccounts.length === 0 ? (
                <li className="rounded-lg bg-[#15111F]/60 px-3 py-3 text-[11px] text-[#A297BC]">
                  {sim.backendConnected
                    ? 'No named accounts yet. Add an admin, operator, or viewer above.'
                    : 'No accounts configured.'}
                </li>
              ) : (
                sim.demoAccounts.map((acc) => (
                  <li
                    key={acc.id}
                    className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs hover:bg-[#1C1728]/70 transition-colors"
                  >
                    <div>
                      <span className="font-semibold text-[#F3EEFC]">{acc.username}</span>
                      <span className="ml-2 font-mono text-[11px] text-[#A78BFA]">{acc.role}</span>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove account ${acc.username}`}
                      disabled={!sim.capabilities.isOwner}
                      onClick={() => sim.revokeDemoAccount(acc.id)}
                      className="icon-button icon-button--danger"
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>
        </div>
      </section>

      {/* 6b. Allowlist & Ban Manager */}
      <AllowlistBanManager sim={sim} />

      {/* 7. Open Diagnostic Export */}
      <section id="ops-export" className="scroll-mt-[120px] space-y-4 border-t border-white/[0.06] pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="nc-section-title flex items-center gap-2">
              <FileCode2 size={16} className="text-[#69E5EA]" />
              Diagnostic Export
            </h2>
            <p className="mt-0.5 nc-meta">
              Includes server configuration, active tunnel state, alert thresholds, snapshot count, and subsystem checks
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <motion.button
              type="button"
              {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
              onClick={() => {
                void sim.copyText(JSON.stringify(exportBundle, null, 2), 'Diagnostic bundle');
                setCopiedBundle(true);
                if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
                copyTimerRef.current = window.setTimeout(() => setCopiedBundle(false), 1600);
              }}
              className={`nether-btn nether-btn--tiny ${copiedBundle ? 'nether-btn--moss' : 'nether-btn--quiet'}`}
            >
              <AnimatePresence mode="wait" initial={false}>
                {copiedBundle ? (
                  <motion.span key="copied" {...getStatusTransitionPreset(reducedMotion)} className="inline-flex items-center gap-1.5">
                    <Check size={13} /> Copied JSON
                  </motion.span>
                ) : (
                  <motion.span key="copy" {...getStatusTransitionPreset(reducedMotion)} className="inline-flex items-center gap-1.5">
                    <Copy size={13} /> Copy JSON
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>
            <motion.button
              type="button"
              {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
              onClick={downloadExportBundle}
              className="nether-btn nether-btn--primary nether-btn--tiny"
            >
              <Download size={13} /> Download Bundle
            </motion.button>
          </div>
        </div>

        <div className="grid gap-4">
          <div className="flex flex-wrap gap-5">
            <SpringCheck
              checked={redactXuids}
              onChange={setRedactXuids}
              className="flex items-center gap-2.5 text-xs font-medium text-[#F3EEFC] cursor-pointer"
            >
              Redact operator XUIDs
            </SpringCheck>
            <SpringCheck
              checked={redactRelay}
              onChange={setRedactRelay}
              className="flex items-center gap-2.5 text-xs font-medium text-[#F3EEFC] cursor-pointer"
            >
              Redact relay endpoint
            </SpringCheck>
            <SpringCheck
              checked={redactSeeds}
              onChange={setRedactSeeds}
              className="flex items-center gap-2.5 text-xs font-medium text-[#F3EEFC] cursor-pointer"
            >
              Redact world seed
            </SpringCheck>
          </div>

          <pre className="max-h-64 overflow-auto rounded-xl bg-[#08060E] p-4 font-mono text-xs text-[#CEC6E2] ring-1 ring-white/[0.05]">
            {formattedExportBundle}
          </pre>
        </div>
      </section>

      {/* 8. Open Activity Log (Cardless expandable timeline) */}
      <section id="ops-activity" className="scroll-mt-[120px] space-y-4 border-t border-white/[0.06] pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="nc-section-title">Activity Log</h2>
            <p className="mt-0.5 nc-meta">Chronological audit timeline; click any event to inspect structured details</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Filter activity log"
              placeholder="Search actions or actors…"
              value={activitySearch}
              onChange={(e) => setActivitySearch(e.target.value)}
              className="nether-input w-48 sm:w-56"
            />
            <AnimatedFilterSelect
              ariaLabel="Filter activity category"
              defaultValue="all"
              menuAlign="right"
              value={activityCategory}
              onChange={(next) => setActivityCategory(next as 'all' | ActivityCategory)}
              options={[
                { value: 'all', label: 'All categories' },
                { value: 'lifecycle', label: 'Lifecycle' },
                { value: 'deploy', label: 'Deploy' },
                { value: 'worlds', label: 'Worlds' },
                { value: 'snapshots', label: 'Snapshots' },
                { value: 'network', label: 'Network' },
                { value: 'security', label: 'Security' },
              ]}
            />
          </div>
        </div>

        <div className="grid gap-2">
          {filteredEvents.length === 0 ? (
            <NebulaEmptyState
              compact
              motif="search"
              title="No matching activity"
              description="Clear the search query or switch category filters to inspect audit events."
              actionLabel="Reset Filters"
              onAction={() => {
                setActivitySearch('');
                setActivityCategory('all');
              }}
            />
          ) : (
            filteredEvents.map((event) => {
              const expanded = expandedEventId === event.id;
              const detailEntries = Object.entries(event.details);
              return (
                <ConnectedExpandable
                  key={event.id}
                  tone="canvas"
                  expanded={expanded}
                  onToggle={(next) => setExpandedEventId(next ? event.id : null)}
                  headerClassName="!py-3 !px-4"
                  bodyClassName="!px-4 !py-3"
                  header={
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono text-xs font-medium capitalize text-[#A78BFA]">
                          {event.category}
                        </span>
                        <span className="text-xs text-[#A297BC]" aria-hidden="true">·</span>
                        <span className="text-sm font-semibold text-[#F3EEFC]">{event.action}</span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[#B8AED0]">{event.summary}</p>
                    </div>
                  }
                  headerMeta={
                    <div className="text-right">
                      <div className="font-mono text-[11px] tabular-nums text-[#A297BC]">
                        {formatTimestamp(event.timestamp)}
                      </div>
                      <div className="font-mono text-[11px] text-[#69E5EA]">
                        {event.actor} ({event.role})
                      </div>
                    </div>
                  }
                >
                  <div className="text-xs">
                    {detailEntries.length === 0 ? (
                      <span className="text-[#A297BC]">No extra structured attributes recorded for this event.</span>
                    ) : (
                      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-3">
                        {detailEntries.map(([key, val]) => (
                          <div key={key}>
                            <dt className="font-mono text-[11px] text-[#A297BC]">{key}</dt>
                            <dd className="mt-0.5 font-mono text-[#F3EEFC]">{String(val)}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </div>
                </ConnectedExpandable>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
});
