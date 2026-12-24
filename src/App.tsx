import { Component, lazy, memo, Suspense, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { motion } from 'motion/react';
import { CommandPalette } from './components/CommandPalette.tsx';
import { DialogProvider } from './components/DialogProvider.tsx';
import { MobileNavDrawer } from './components/MobileNavDrawer.tsx';
import { NetherAmbientBackground } from './components/NetherAmbientBackground.tsx';
import { PlayerRosterDrawer } from './components/PlayerRosterDrawer.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { SidebarNav } from './components/SidebarNav.tsx';
import { TopHeader } from './components/TopHeader.tsx';
import { AboutModal } from './components/AboutModal.tsx';
import { NebulaLogoLoader } from './components/NebulaLogoLoader.tsx';
import SwipeToast from './components/SwipeToast.jsx';
import { MotionProvider, useNebulaMotion } from './motion/MotionProvider.tsx';
import { getViewTransitionPreset } from './motion/motionPresets.ts';
import { MOTION_TRANSITION } from './motion/motionTokens.ts';
import { PANEL_TABS } from './state/panelSimulationCore.ts';
import { usePanelSimulation } from './state/usePanelSimulation.ts';
import type { PanelTabId } from './types/panel.ts';
import { DemoLoginView } from './views/DemoLoginView.tsx';

// Dashboard tabs are loaded on first visit. Each view owns its tables, charts
// and forms, so keeping them out of the entry chunk shortens first paint
// without changing behaviour: a tab is only mounted once it is opened.
const OverviewView = lazy(() => import('./views/OverviewView.tsx').then((module) => ({ default: module.OverviewView })));
const DeployView = lazy(() => import('./views/DeployView.tsx').then((module) => ({ default: module.DeployView })));
const WorldsView = lazy(() => import('./views/WorldsView.tsx').then((module) => ({ default: module.WorldsView })));
const PlayersView = lazy(() => import('./views/PlayersView.tsx').then((module) => ({ default: module.PlayersView })));
const MapView = lazy(() => import('./views/MapView.tsx').then((module) => ({ default: module.MapView })));
const DiagnosticsView = lazy(() => import('./views/DiagnosticsView.tsx').then((module) => ({ default: module.DiagnosticsView })));
const OperationsView = lazy(() => import('./views/OperationsView.tsx').then((module) => ({ default: module.OperationsView })));
const ConsoleView = lazy(() => import('./views/ConsoleView.tsx').then((module) => ({ default: module.ConsoleView })));

function TabLoadingFallback() {
  return (
    <div className="grid min-h-[45vh] place-items-center" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-3 text-[#B8AED0]">
        <NebulaLogoLoader size={40} label="Loading view" />
        <span className="font-mono text-[11px] tracking-wide">Loading view…</span>
      </div>
    </div>
  );
}

const CHUNK_RELOAD_KEY = 'nc_chunk_reload_at';

function isDynamicImportError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /dynamically imported module|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
    error.message,
  );
}

function trySingleReloadForStaleChunk(): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? '0');
    const now = Date.now();
    if (now - last < 10_000) return false;
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

interface TabErrorBoundaryProps {
  tabId: PanelTabId;
  onGoOverview?: () => void;
  children: ReactNode;
}

interface TabErrorBoundaryState {
  error: Error | null;
}

class TabErrorBoundary extends Component<TabErrorBoundaryProps, TabErrorBoundaryState> {
  state: TabErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): TabErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    if (isDynamicImportError(error)) {
      trySingleReloadForStaleChunk();
    }
  }

  componentDidUpdate(prevProps: TabErrorBoundaryProps) {
    if (prevProps.tabId !== this.props.tabId && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    const isChunkErr = isDynamicImportError(this.state.error);
    return (
      <div className="grid min-h-[45vh] place-items-center px-4" role="alert">
        <div className="w-full max-w-md rounded-2xl border border-white/[0.09] bg-[#15111F]/92 p-6 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
          <div className="mx-auto mb-3.5 grid h-11 w-11 place-items-center rounded-xl bg-[#FF8F92]/12 text-[#FF8F92] ring-1 ring-[#FF8F92]/25">
            <AlertTriangle size={18} aria-hidden="true" />
          </div>
          <h2 className="text-sm font-semibold text-[#F3EEFC]">
            {isChunkErr ? 'View failed to load' : 'Something went wrong in this view'}
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[#B8AED0]">
            {isChunkErr
              ? 'The dev server updated or interrupted the module download. Reload the page to fetch the latest view.'
              : this.state.error.message || 'An unexpected error occurred while rendering this section.'}
          </p>
          <p className="mt-2 text-[11px] leading-relaxed text-[#A297BC]">
            Try retrying this view first, or switch back to Overview while keeping your current session active.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="nether-btn nether-btn--primary"
            >
              Reload Page
            </button>
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="nether-btn nether-btn--quiet"
            >
              Retry View
            </button>
            {this.props.onGoOverview && this.props.tabId !== 'overview' && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ error: null });
                  this.props.onGoOverview?.();
                }}
                className="nether-btn nether-btn--quiet"
              >
                Go to Overview
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}

function toastColors(tone: 'success' | 'warning' | 'error' | 'info') {
  if (tone === 'success') {
    return {
      bg: '#15251D',
      fg: '#9BE6B0',
      fuse: '#9BE6B0',
      icon: <CheckCircle2 size={17} className="text-[#9BE6B0]" />,
    };
  }
  if (tone === 'warning') {
    return {
      bg: '#261D14',
      fg: '#FFB875',
      fuse: '#FFB875',
      icon: <AlertTriangle size={17} className="text-[#FFB875]" />,
    };
  }
  if (tone === 'error') {
    return {
      bg: '#2B151A',
      fg: '#FF8F92',
      fuse: '#FF8F92',
      icon: <XCircle size={17} className="text-[#FF8F92]" />,
    };
  }
  return {
    bg: '#1C1728',
    fg: '#F3EEFC',
    fuse: '#69E5EA',
    icon: <Info size={17} className="text-[#69E5EA]" />,
  };
}

const TabPanelContainer = memo(
  function TabPanelContainer({
    isActive,
    reducedMotion,
    children,
  }: {
    isActive: boolean;
    reducedMotion: boolean;
    children: ReactNode;
  }) {
    const viewPreset = getViewTransitionPreset(reducedMotion);
    return (
      <div className={isActive ? 'block w-full min-w-0' : 'hidden'} aria-hidden={!isActive}>
        <motion.div
          className="w-full min-w-0"
          variants={viewPreset.variants}
          initial={viewPreset.initial}
          animate={isActive ? 'animate' : 'exit'}
        >
          {children}
        </motion.div>
      </div>
    );
  },
  (prev, next) => !prev.isActive && !next.isActive && prev.reducedMotion === next.reducedMotion,
);

function DashboardShell() {
  const sim = usePanelSimulation();
  const { reducedMotion } = useNebulaMotion();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [rosterOpen, setRosterOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isCompactDesktop, setIsCompactDesktop] = useState(false);
  const [compactExpandOverride, setCompactExpandOverride] = useState(false);
  const [visitedTabs, setVisitedTabs] = useState<Set<PanelTabId>>(() => new Set([sim.activeTab]));
  const mobileMenuTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setVisitedTabs((prev) => {
      if (prev.has(sim.activeTab)) return prev;
      const next = new Set(prev);
      next.add(sim.activeTab);
      return next;
    });
  }, [sim.activeTab]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia('(min-width: 768px) and (max-width: 1179px)');
    const sync = () => {
      setIsCompactDesktop(mq.matches);
      if (!mq.matches) {
        setCompactExpandOverride(false);
      }
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (sim.demoLocked) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setMobileNavOpen(false);
        setPaletteOpen((open) => !open);
        return;
      }

      if (!event.altKey || event.metaKey || event.ctrlKey) return;

      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key >= '1' && key <= String(PANEL_TABS.length)) {
        const nextTab = PANEL_TABS[Number(key) - 1];
        if (nextTab) {
          event.preventDefault();
          setMobileNavOpen(false);
          setPaletteOpen(false);
          sim.setActiveTab(nextTab.id);
        }
        return;
      }

      if (key === 'p') {
        event.preventDefault();
        setMobileNavOpen(false);
        setPaletteOpen(false);
        setRosterOpen((open) => !open);
      } else if (key === 's') {
        event.preventDefault();
        setMobileNavOpen(false);
        setPaletteOpen(false);
        setSettingsOpen((open) => !open);
      } else if (key === 'd') {
        event.preventDefault();
        setMobileNavOpen(false);
        setPaletteOpen(false);
        sim.setActiveTab('diagnostics');
        sim.rerunDiagnostics();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [sim.demoLocked, sim.rerunDiagnostics, sim.setActiveTab]);

  if (sim.backendChecking) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#0B0912] text-[#B8AED0]">
        <div className="flex flex-col items-center gap-4">
          <NebulaLogoLoader size={56} label="Connecting to Nebula Craft" />
          <span className="font-mono text-xs tracking-wide">Connecting to Nebula Craft…</span>
        </div>
      </div>
    );
  }

  if (sim.demoLocked) {
    return (
      <DemoLoginView
        initialRole={sim.role}
        onEnterDemo={sim.unlockDemo}
        backendAvailable={sim.backendAvailable}
        setupRequired={sim.backendSetupRequired}
        tokenConfigured={sim.backendTokenConfigured}
        authError={sim.authError}
        authBusy={sim.authBusy}
        onBackendLogin={sim.loginBackend}
        onBackendSetup={sim.setupOwner}
      />
    );
  }

  const effectiveSidebarCollapsed = isCompactDesktop
    ? !compactExpandOverride || sim.preferences.sidebarCollapsed
    : sim.preferences.sidebarCollapsed;

  const handleToggleSidebar = () => {
    if (isCompactDesktop) {
      if (effectiveSidebarCollapsed) {
        if (sim.preferences.sidebarCollapsed) {
          sim.setPreferences((prev) => ({ ...prev, sidebarCollapsed: false }));
        }
        setCompactExpandOverride(true);
      } else {
        setCompactExpandOverride(false);
      }
      return;
    }
    sim.setPreferences((prev) => ({ ...prev, sidebarCollapsed: !prev.sidebarCollapsed }));
  };

  const renderTabPanel = (tabId: PanelTabId, view: ReactNode) => {
    if (!visitedTabs.has(tabId)) return null;
    return (
      <TabPanelContainer key={tabId} isActive={sim.activeTab === tabId} reducedMotion={reducedMotion}>
        <TabErrorBoundary tabId={tabId} onGoOverview={() => sim.setActiveTab('overview')}>
          <Suspense fallback={<TabLoadingFallback />}>{view}</Suspense>
        </TabErrorBoundary>
      </TabPanelContainer>
    );
  };

  const activeWorldName = sim.activeWorld?.name ?? sim.activeConfig.levelName;

  const ambientMood =
    sim.serverStatus === 'failed'
      ? 'danger'
      : sim.serverStatus === 'starting' || sim.serverStatus === 'stopping' || sim.pipelineBusy
        ? 'magma'
        : sim.serverStatus === 'stopped'
          ? 'idle'
          : 'portal';

  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={reducedMotion ? MOTION_TRANSITION.reduced : MOTION_TRANSITION.fast}
      data-density={sim.preferences.compactDensity ? 'compact' : 'comfortable'}
      className="relative min-h-screen bg-[#0B0912] text-[#F3EEFC]"
    >
      {sim.preferences.ambientGlow && <NetherAmbientBackground mood={ambientMood} />}

      <div className="relative z-10 flex min-h-screen w-full min-w-0">
        <SidebarNav
          activeTab={sim.activeTab}
          onSelectTab={sim.setActiveTab}
          serverStatus={sim.serverStatus}
          bdsVersion={sim.activeConfig.version}
          activeWorldName={activeWorldName}
          activeWorld={sim.activeWorld}
          role={sim.role}
          demoUser={sim.demoUser}
          collapsed={effectiveSidebarCollapsed}
          onToggleCollapse={handleToggleSidebar}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenAbout={() => setAboutOpen(true)}
          backendConnected={sim.backendConnected}
          onLockDemo={() => {
            if (sim.backendConnected) {
              void sim.logoutBackend();
            } else {
              sim.setDemoLocked(true);
            }
          }}
        />

        <div
          className={`flex min-w-0 flex-1 flex-col transition-[padding-left] duration-[var(--duration-view)] ease-[var(--ease-settle)] ${
            effectiveSidebarCollapsed ? 'md:pl-[72px]' : 'md:pl-[248px]'
          }`}
        >
          <TopHeader
            activeTab={sim.activeTab}
            activeWorldName={activeWorldName}
            serverStatus={sim.serverStatus}
            role={sim.role}
            demoUser={sim.demoUser}
            canOperate={sim.capabilities.canOperate}
            pipelineBusy={sim.pipelineBusy}
            notifications={sim.notifications}
            unreadCount={sim.unreadNotificationCount}
            worlds={sim.worlds}
            diagnostics={sim.diagnostics}
            mobileNavOpen={mobileNavOpen}
            onOpenMobileNav={() => setMobileNavOpen((prev) => !prev)}
            mobileMenuTriggerRef={mobileMenuTriggerRef}
            onSwitchRole={(nextRole) => sim.switchDemoRole(nextRole)}
            onSelectTab={sim.setActiveTab}
            onStartServer={() => sim.startServer()}
            onStopServer={sim.stopServer}
            onRunProbe={() => sim.runNetworkProbe('tunnel')}
            onRerunDiagnostics={sim.rerunDiagnostics}
            onMarkNotificationRead={sim.markNotificationRead}
            onMarkAllRead={sim.markAllNotificationsRead}
            onDismissNotification={sim.dismissNotification}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenAbout={() => setAboutOpen(true)}
            onOpenCommandPalette={() => setPaletteOpen(true)}
            backendConnected={sim.backendConnected}
            onLockDemo={() => {
            if (sim.backendConnected) {
              void sim.logoutBackend();
            } else {
              sim.setDemoLocked(true);
            }
          }}
            onlinePlayersCount={sim.onlinePlayersCount}
            onOpenRoster={() => {
              setMobileNavOpen(false);
              setRosterOpen(true);
            }}
          />

          <main className="nc-density-main mx-auto w-full min-w-0 max-w-[1400px] flex-1 px-3.5 py-5 pb-10 sm:px-6 lg:px-8 lg:py-6">
            {renderTabPanel('overview', <OverviewView sim={sim} onOpenRoster={() => sim.setActiveTab('players')} />)}
            {renderTabPanel('deploy', <DeployView sim={sim} />)}
            {renderTabPanel('worlds', <WorldsView sim={sim} />)}
            {renderTabPanel('players', <PlayersView sim={sim} />)}
            {renderTabPanel('map', <MapView sim={sim} />)}
            {renderTabPanel('diagnostics', <DiagnosticsView sim={sim} />)}
            {renderTabPanel('operations', <OperationsView sim={sim} />)}
            {renderTabPanel('console', <ConsoleView sim={sim} />)}
          </main>
        </div>
      </div>

      <MobileNavDrawer
        open={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        returnFocusRef={mobileMenuTriggerRef}
        activeTab={sim.activeTab}
        onSelectTab={sim.setActiveTab}
        serverStatus={sim.serverStatus}
        bdsVersion={sim.activeConfig.version}
        activeWorldName={activeWorldName}
        activeWorldId={sim.activeWorld?.id}
        worlds={sim.worlds}
        canOperate={sim.capabilities.canOperate}
        pipelineBusy={sim.pipelineBusy}
        onSwitchWorld={sim.switchWorldInstance}
        onStartServer={() => sim.startServer()}
        onStopServer={sim.stopServer}
        onRestartServer={sim.restartServer}
        role={sim.role}
        demoUser={sim.demoUser}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenAbout={() => setAboutOpen(true)}
        backendConnected={sim.backendConnected}
        onLockDemo={() => {
            if (sim.backendConnected) {
              void sim.logoutBackend();
            } else {
              sim.setDemoLocked(true);
            }
          }}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        sim={sim}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenAbout={() => setAboutOpen(true)}
      />

      <PlayerRosterDrawer
        open={rosterOpen}
        onClose={() => setRosterOpen(false)}
        players={sim.players}
        maxPlayers={sim.activeConfig.maxPlayers}
        serverStatus={sim.serverStatus}
        role={sim.role}
        canOperate={sim.capabilities.canOperate}
        canAdmin={sim.capabilities.canAdmin}
        backendConnected={sim.backendConnected}
        activeWorldName={activeWorldName}
        onToggleOp={sim.togglePlayerOp}
        onTogglePresence={sim.togglePlayerPresence}
        onKickPlayer={sim.kickPlayer}
        onWhisperPlayer={sim.whisperPlayer}
        onPlayerAction={sim.runPlayerAction}
        onBanPlayer={sim.banPlayer}
        onCopyText={sim.copyText}
        onOpenConsole={() => sim.setActiveTab('console')}
        onOpenModeration={() => {
          sim.setActiveTab('operations');
          window.setTimeout(() => {
            document.getElementById('ops-moderation')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 120);
        }}
      />

      {settingsOpen && (
        <SettingsModal
          preferences={sim.preferences}
          onChangePreferences={sim.setPreferences}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {aboutOpen && <AboutModal onClose={() => setAboutOpen(false)} />}

      {/* Floating toast feedback stack */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 right-4 z-50 flex max-w-[calc(100vw-2rem)] flex-col gap-2"
      >
        {sim.toasts.map((toast) => {
          const colors = toastColors(toast.tone);
          return (
            <div key={toast.id} className="pointer-events-auto">
              <SwipeToast
                open
                inline
                icon={colors.icon}
                title={toast.title}
                description={toast.description}
                background={colors.bg}
                color={colors.fg}
                fuseColor={colors.fuse}
                width={320}
                duration={3600}
                onClose={() => sim.dismissToast(toast.id)}
              />
            </div>
          );
        })}
      </div>
    </motion.div>
  );
}

export default function App() {
  return (
    <MotionProvider>
      <DialogProvider>
        <DashboardShell />
      </DialogProvider>
    </MotionProvider>
  );
}
