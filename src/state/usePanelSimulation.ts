import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BDS_VERSION_CATALOG } from '../data/bdsVersions.ts';
import {
  createInitialActivityEvents,
  createInitialAllowlist,
  createInitialBans,
  createInitialConsoleLogs,
  createInitialDemoAccounts,
  createInitialDeployConfig,
  createInitialDiagnosticReports,
  createInitialDiagnostics,
  createInitialMetricHistory,
  createInitialNotifications,
  createInitialPacks,
  createInitialPlayers,
  createInitialPlayerRecords,
  createInitialSnapshots,
  createInitialWorlds,
  DEFAULT_MONITORING_SETTINGS,
  DEFAULT_RECOVERY_SETTINGS,
  DEFAULT_RESTART_SETTINGS,
  DEFAULT_SNAPSHOT_SETTINGS,
  DEFAULT_TUNNEL,
  DEFAULT_WELCOME_MESSAGE,
  DEFAULT_GAMERULES_SNAPSHOT,
} from '../data/mockPanelData.ts';
import {
  buildRecordsCsvClient,
  createEmptyPlayerRecords,
  hydratePlayerRecords,
  sanitizeTagClient,
} from '../data/playerDefaults.ts';
import {
  createEmptyLiveMap,
  createInitialDemoLiveMap,
  hydrateLiveMap,
} from '../data/mapDefaults.ts';
import type {
  ActivityCategory,
  ActivityEvent,
  AllowlistEntry,
  BanDurationPreset,
  BanEntry,
  BedrockGameruleKey,
  BedrockPlayerLookupResult,
  ConsoleLog,
  DemoAccount,
  DeployConfiguration,
  DiagnosticCheckItem,
  DiagnosticReportSummary,
  GamerulesSnapshot,
  LiveMapPackStatus,
  LiveMapSettings,
  LiveMapSnapshot,
  LiveMapStructureType,
  ManagedBedrockPack,
  ManagedPlayer,
  ManagedWorld,
  MonitoringSettings,
  NetworkProbeResult,
  PanelNotification,
  PanelPreferences,
  PanelRole,
  PanelTabId,
  PanelToast,
  BulkPlayerActionRequest,
  BulkPlayerActionResult,
  PipelineStep,
  BanAppealStatus,
  PlayerActionPayload,
  PlayerAnnouncementTemplate,
  PlayerKit,
  PlayerLiveEvent,
  PlayerLiveEventType,
  PlayerMacro,
  PlayerModerationPolicy,
  PlayerRecordsSnapshot,
  PlayerUndoEntry,
  PlayerWarningSeverity,
  PlayerWaypoint,
  PlayerDimension,
  RecoverySettings,
  RecoveryState,
  ScheduledRestartSettings,
  ServerLifecycle,
  SnapshotReason,
  SnapshotSettings,
  TunnelProvider,
  TunnelSnapshot,
  VersionEntry,
  WelcomeMessageSettings,
  WorldSelection,
  WorldSnapshot,
} from '../types/panel.ts';
import { appendMetricSample, type BedrockMetricSample } from '../utils/metricHistory.ts';
import { convertXuid } from '../utils/xuid.ts';
import {
  canToggleBedrockPack,
  computeOverallDiagnosticStatus,
  DEPLOY_PIPELINE_STEPS,
  evaluateMonitoringAlerts,
  isNumericXuid,
  isValidBedrockGamertag,
  isValidDeployConfiguration,
  panelTabFromHash,
  resolveExistingWorldDeployAction,
  roleCapabilities,
  simulateBedrockCommandResponse,
} from './panelSimulationCore.ts';
import {
  apiDownloadFile,
  apiRequest,
  apiUploadBinary,
  buildConsoleWsUrl,
  fetchSessionStatus,
  requestWsTicket,
  setSessionToken,
  type LoginResponse,
} from './apiClient.ts';
import {
  extractNcraftServerUpdate,
  fetchNcraftDashboardState,
  mapNcraftConsoleLine,
  mapNcraftPlayers,
  type HydratedNcraftState,
} from './ncraftAdapter.ts';

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

const PREFERENCES_STORAGE_KEY = 'ncraft:preferences:v1';
const NOTIF_STATE_STORAGE_KEY = 'ncraft:notif-state:v1';

const DEFAULT_PREFERENCES: PanelPreferences = {
  autoScrollConsole: true,
  compactDensity: false,
  showMetricSeconds: true,
  ambientGlow: true,
  sidebarCollapsed: false,
};

function loadStoredPreferences(): PanelPreferences {
  if (typeof window === 'undefined') return DEFAULT_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<PanelPreferences>;
    return {
      autoScrollConsole: typeof parsed.autoScrollConsole === 'boolean' ? parsed.autoScrollConsole : DEFAULT_PREFERENCES.autoScrollConsole,
      compactDensity: typeof parsed.compactDensity === 'boolean' ? parsed.compactDensity : DEFAULT_PREFERENCES.compactDensity,
      showMetricSeconds: typeof parsed.showMetricSeconds === 'boolean' ? parsed.showMetricSeconds : DEFAULT_PREFERENCES.showMetricSeconds,
      ambientGlow: typeof parsed.ambientGlow === 'boolean' ? parsed.ambientGlow : DEFAULT_PREFERENCES.ambientGlow,
      sidebarCollapsed: typeof parsed.sidebarCollapsed === 'boolean' ? parsed.sidebarCollapsed : DEFAULT_PREFERENCES.sidebarCollapsed,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

interface StoredNotificationState {
  readIds: string[];
  dismissedIds: string[];
}

function loadNotificationState(): StoredNotificationState {
  if (typeof window === 'undefined') return { readIds: [], dismissedIds: [] };
  try {
    const raw = window.localStorage.getItem(NOTIF_STATE_STORAGE_KEY);
    if (!raw) return { readIds: [], dismissedIds: [] };
    const parsed = JSON.parse(raw) as Partial<StoredNotificationState>;
    return {
      readIds: Array.isArray(parsed.readIds) ? parsed.readIds.filter((v): v is string => typeof v === 'string').slice(-120) : [],
      dismissedIds: Array.isArray(parsed.dismissedIds) ? parsed.dismissedIds.filter((v): v is string => typeof v === 'string').slice(-120) : [],
    };
  } catch {
    return { readIds: [], dismissedIds: [] };
  }
}

function saveNotificationState(readSet: Set<string>, dismissedSet: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      NOTIF_STATE_STORAGE_KEY,
      JSON.stringify({
        readIds: [...readSet].slice(-120),
        dismissedIds: [...dismissedSet].slice(-120),
      }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function activityCategoryToTab(category: ActivityCategory): PanelTabId {
  switch (category) {
    case 'worlds':
      return 'worlds';
    case 'network':
      return 'diagnostics';
    case 'deploy':
      return 'deploy';
    case 'snapshots':
    case 'security':
      return 'operations';
    case 'lifecycle':
    default:
      return 'overview';
  }
}

function nextId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function usePanelSimulation() {
  const [activeTab, setActiveTabState] = useState<PanelTabId>(() =>
    typeof window === 'undefined' ? 'overview' : panelTabFromHash(window.location.hash) ?? 'overview',
  );
  const [demoLocked, setDemoLocked] = useState(false);
  const [role, setRole] = useState<PanelRole>('owner');
  const [demoUser, setDemoUser] = useState('Owner Preview');

  // Self-hosted backend connection & auth state
  const [backendAvailable, setBackendAvailable] = useState(false);
  const [backendConnected, setBackendConnected] = useState(false);
  const backendConnectedRef = useRef(false);
  backendConnectedRef.current = backendConnected;
  const [backendChecking, setBackendChecking] = useState(typeof window !== 'undefined');
  const [backendSetupRequired, setBackendSetupRequired] = useState(false);
  const [backendTokenConfigured, setBackendTokenConfigured] = useState(false);
  const [backendRuntimeMode, setBackendRuntimeMode] = useState<'real' | 'simulated'>('real');
  const [bedrockBinaryInstalled, setBedrockBinaryInstalled] = useState<boolean | null>(null);
  const [backendPlayersOnline, setBackendPlayersOnline] = useState<number | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const wsReconnectTimerRef = useRef<number | null>(null);
  const activeConfigAdminXuidsRef = useRef<string[]>([]);
  const clearedMockForLiveRef = useRef(false);
  const initializedLiveDraftRef = useRef(false);

  // Server & Pipeline state
  const [serverStatus, setServerStatus] = useState<ServerLifecycle>('running');
  const [uptimeSeconds, setUptimeBase] = useState<number>(4_812);
  const uptimeRef = useRef<number>(4_812);
  const uptimeListenersRef = useRef(new Set<() => void>());
  const [networkMbps, setNetworkMbps] = useState<{ inMbps: number; outMbps: number }>({ inMbps: 2.4, outMbps: 6.8 });
  const [diskFreeGiB, setDiskFreeGiB] = useState<number>(24.6);
  const [pipelineStep, setPipelineStep] = useState<PipelineStep>('running');
  const [pipelineBusy, setPipelineBusy] = useState(false);

  // Config & Worlds
  const [versions, setVersions] = useState<VersionEntry[]>(() => BDS_VERSION_CATALOG);
  const [activeConfig, setActiveConfig] = useState<DeployConfiguration>(() => createInitialDeployConfig());
  const [draftConfig, setDraftConfig] = useState<DeployConfiguration>(() => createInitialDeployConfig());
  const [worlds, setWorlds] = useState<ManagedWorld[]>(() => createInitialWorlds());
  const [worldSelection, setWorldSelection] = useState<WorldSelection>({ mode: 'existing', id: 'world-aetheria' });
  const [packs, setPacks] = useState<ManagedBedrockPack[]>(() => createInitialPacks());

  // Metrics & Console
  const [metricHistory, setMetricHistory] = useState<BedrockMetricSample[]>(() => createInitialMetricHistory());
  const [consoleLogs, setConsoleLogs] = useState<ConsoleLog[]>(() => createInitialConsoleLogs());
  const [consoleConnected, setConsoleConnected] = useState<'connected' | 'reconnecting' | 'disconnected'>('connected');
  const [consolePaused, setConsolePaused] = useState(false);
  const [pausedBufferedLogs, setPausedBufferedLogs] = useState<ConsoleLog[]>([]);

  // Diagnostics
  const [diagnostics, setDiagnostics] = useState<DiagnosticCheckItem[]>(() => createInitialDiagnostics());
  const [diagnosticReports, setDiagnosticReports] = useState<DiagnosticReportSummary[]>(() => createInitialDiagnosticReports());
  const [diagnosticsRunning, setDiagnosticsRunning] = useState(false);
  const [diagnosticsProgress, setDiagnosticsProgress] = useState(0);
  const [activeDiagnosticCheckId, setActiveDiagnosticCheckId] = useState<string | null>(null);

  // Operations
  const [tunnel, setTunnel] = useState<TunnelSnapshot>(DEFAULT_TUNNEL);
  const [lastProbe, setLastProbe] = useState<NetworkProbeResult | null>({
    status: 'reachable',
    source: 'tunnel',
    target: 'play.nebula-demo.net:19132',
    latencyMs: 18,
    serverName: 'Nebula Craft · Aetheria',
    checkedAt: '2026-02-22T18:10:00.000Z',
    message: 'Simulated RakNet Unconnected Pong received (18 ms).',
  });
  const [networkProbeRunning, setNetworkProbeRunning] = useState(false);
  const [portwarpRetrying, setPortwarpRetrying] = useState(false);
  const [snapshots, setSnapshots] = useState<WorldSnapshot[]>(() => createInitialSnapshots());
  const [snapshotCreating, setSnapshotCreating] = useState(false);
  const [snapshotSettings, setSnapshotSettings] = useState<SnapshotSettings>(DEFAULT_SNAPSHOT_SETTINGS);
  const [restartSettings, setRestartSettings] = useState<ScheduledRestartSettings>(DEFAULT_RESTART_SETTINGS);
  const [recoverySettings, setRecoverySettings] = useState<RecoverySettings>(DEFAULT_RECOVERY_SETTINGS);
  const [recoveryState, setRecoveryState] = useState<RecoveryState>({ phase: 'idle', attempts: 0, lastError: null });
  const [monitoringSettings, setMonitoringSettings] = useState<MonitoringSettings>(DEFAULT_MONITORING_SETTINGS);
  const [welcomeMessage, setWelcomeMessage] = useState<WelcomeMessageSettings>(DEFAULT_WELCOME_MESSAGE);
  const [gamerules, setGamerules] = useState<GamerulesSnapshot>(DEFAULT_GAMERULES_SNAPSHOT);
  const [players, setPlayers] = useState<ManagedPlayer[]>(() => createInitialPlayers());
  const [playerRecords, setPlayerRecords] = useState<PlayerRecordsSnapshot>(() => createInitialPlayerRecords());
  const [liveMap, setLiveMap] = useState<LiveMapSnapshot>(() => createInitialDemoLiveMap(createInitialPlayers()));
  const [liveMapPackStatus, setLiveMapPackStatus] = useState<LiveMapPackStatus>({
    worldFolder: 'Aetheria',
    installed: true,
    active: true,
    version: '1.0.0',
    folderName: 'nebula_map_bridge',
  });
  const [focusedPlayerName, setFocusedPlayerName] = useState<string | null>(null);
  const [playerUndoByName, setPlayerUndoByName] = useState<Record<string, PlayerUndoEntry>>({});
  const [allowlistEnabled, setAllowlistEnabledState] = useState(false);
  const [allowlistEntries, setAllowlistEntries] = useState<AllowlistEntry[]>(() => createInitialAllowlist());
  const [banEntries, setBanEntries] = useState<BanEntry[]>(() => createInitialBans());
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>(() => createInitialDemoAccounts());
  const [activityEvents, setActivityEvents] = useState<ActivityEvent[]>(() => createInitialActivityEvents());

  // Chrome UI
  const [notifications, setNotifications] = useState<PanelNotification[]>(() => createInitialNotifications());
  const [toasts, setToasts] = useState<PanelToast[]>([]);
  const [preferences, setPreferences] = useState<PanelPreferences>(() => loadStoredPreferences());

  const toastCounter = useRef(0);
  const timersRef = useRef<number[]>([]);
  const notifStateRef = useRef<{ readIds: Set<string>; dismissedIds: Set<string> } | null>(null);
  if (!notifStateRef.current) {
    const stored = loadNotificationState();
    notifStateRef.current = {
      readIds: new Set(stored.readIds),
      dismissedIds: new Set(stored.dismissedIds),
    };
  }
  const seenActivityIdsRef = useRef<Set<string>>(new Set());
  const seededBackendNotifsRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
    } catch {
      // Ignore storage quota errors
    }
  }, [preferences]);

  const scheduleTimeout = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((item) => item !== id);
      fn();
    }, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  useEffect(() => () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
  }, []);

  const setActiveTab = useCallback((tab: PanelTabId) => {
    setActiveTabState(tab);
    if (typeof window !== 'undefined' && window.location.hash !== `#${tab}`) {
      window.history.replaceState(null, '', `#${tab}`);
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const parsed = panelTabFromHash(window.location.hash);
      if (parsed) setActiveTabState(parsed);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const pushNotification = useCallback((entry: Omit<PanelNotification, 'read' | 'timestamp'> & { timestamp?: string; read?: boolean }) => {
    const store = notifStateRef.current!;
    if (store.dismissedIds.has(entry.id)) return;
    const timestamp = entry.timestamp ?? new Date().toISOString();
    const read = entry.read ?? store.readIds.has(entry.id);
    setNotifications((prev) => {
      if (prev.some((existing) => existing.id === entry.id)) return prev;
      const latest = prev[0];
      if (latest && latest.title === entry.title && latest.detail === entry.detail && Date.now() - Date.parse(latest.timestamp) < 4000) {
        return prev;
      }
      return [{ ...entry, timestamp, read }, ...prev].slice(0, 25);
    });
  }, []);

  const notify = useCallback((tone: PanelToast['tone'], title: string, description = '') => {
    const id = ++toastCounter.current;
    setToasts((prev) => [...prev.slice(-3), { id, tone, title, description }]);
    if (!title.endsWith('copied') && title !== 'Clipboard unavailable') {
      pushNotification({
        id: nextId('notif'),
        tone,
        title,
        detail: description || title,
        targetTab: activeTab,
      });
    }
  }, [activeTab, pushNotification]);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushLog = useCallback((tag: string, message: string, level: ConsoleLog['level'] = 'info') => {
    const entry: ConsoleLog = {
      id: nextId('log'),
      timestamp: new Date().toISOString(),
      tag,
      message,
      level,
    };
    if (consolePaused) {
      setPausedBufferedLogs((prev) => [...prev.slice(-199), entry]);
    } else {
      setConsoleLogs((prev) => [...prev.slice(-299), entry]);
    }
  }, [consolePaused]);

  const recordActivity = useCallback((category: ActivityCategory, action: string, summary: string, details: Record<string, string | number | boolean> = {}) => {
    setActivityEvents((prev) => [
      {
        id: nextId('evt'),
        timestamp: new Date().toISOString(),
        actor: demoUser,
        role,
        category,
        action,
        summary,
        details,
      },
      ...prev.slice(0, 99),
    ]);
  }, [demoUser, role]);

  const updateUptimeBase = useCallback((nextSeconds: number) => {
    uptimeRef.current = nextSeconds;
    setUptimeBase(nextSeconds);
    uptimeListenersRef.current.forEach((listener) => listener());
  }, []);

  const getUptimeSeconds = useCallback(() => uptimeRef.current, []);

  const subscribeUptime = useCallback((listener: () => void) => {
    uptimeListenersRef.current.add(listener);
    return () => {
      uptimeListenersRef.current.delete(listener);
    };
  }, []);

  // Live uptime (isolated subscriber tick — zero parent/view re-renders) & metric ticker
  useEffect(() => {
    if (serverStatus !== 'running') return;
    const interval = window.setInterval(() => {
      uptimeRef.current += 1;
      uptimeListenersRef.current.forEach((listener) => listener());
    }, 1000);
    return () => window.clearInterval(interval);
  }, [serverStatus]);

  useEffect(() => {
    if (serverStatus !== 'running' || backendConnected) return;
    const interval = window.setInterval(() => {
      const now = Date.now();
      const onlineCount = players.filter((p) => p.online).length;
      const baseCpu = 14 + onlineCount * 3.8;
      const cpuPercent = Number(Math.max(6, Math.min(92, baseCpu + (Math.random() * 11 - 4.5))).toFixed(1));
      const baseMemGiB = 1.15 + onlineCount * 0.11 + (Math.random() * 0.08 - 0.03);
      setMetricHistory((prev) =>
        appendMetricSample(prev, { timestamp: now, cpuPercent, memoryBytes: Math.round(baseMemGiB * GIB) }, now),
      );
      setNetworkMbps({
        inMbps: Number((0.6 + onlineCount * 0.45 + Math.random() * 0.5).toFixed(1)),
        outMbps: Number((1.4 + onlineCount * 1.25 + Math.random() * 0.9).toFixed(1)),
      });
    }, 5000);
    return () => window.clearInterval(interval);
  }, [backendConnected, players, serverStatus]);

  const clearSeededStateForLiveBackend = useCallback(() => {
    if (clearedMockForLiveRef.current) return;
    clearedMockForLiveRef.current = true;
    setServerStatus('stopped');
    setPipelineStep('idle');
    updateUptimeBase(0);
    setNetworkMbps({ inMbps: 0, outMbps: 0 });
    setMetricHistory([]);
    setConsoleLogs([]);
    setPausedBufferedLogs([]);
    setNotifications([]);
    setDiagnosticReports([]);
    setDiagnostics([]);
    setWorlds([]);
    setPacks([]);
    setPlayers([]);
    setPlayerRecords(createEmptyPlayerRecords());
    setLiveMap(createEmptyLiveMap());
    setLiveMapPackStatus({
      worldFolder: null,
      installed: false,
      active: false,
      version: null,
      folderName: 'nebula_map_bridge',
    });
    setPlayerUndoByName({});
    setBackendPlayersOnline(0);
    setSnapshots([]);
    setAllowlistEntries([]);
    setBanEntries([]);
    setDemoAccounts([]);
    setActivityEvents([]);
    setLastProbe(null);
    setWorldSelection({ mode: 'new', name: 'My Bedrock World' });
  }, [updateUptimeBase]);

  const applyHydratedState = useCallback((snap: HydratedNcraftState) => {
    if (snap.runtimeMode) setBackendRuntimeMode(snap.runtimeMode);
    if (typeof snap.bedrockBinaryInstalled === 'boolean') setBedrockBinaryInstalled(snap.bedrockBinaryInstalled);
    if (snap.versions && snap.versions.length > 0) setVersions(snap.versions);
    if (snap.serverStatus) setServerStatus(snap.serverStatus);
    if (snap.pipelineStep) {
      setPipelineStep(snap.pipelineStep);
      const activeSteps = new Set<PipelineStep>([
        'preflight', 'stopping', 'downloading', 'extracting', 'updating_files', 'writing_config', 'accepting_eula', 'starting',
      ]);
      setPipelineBusy(activeSteps.has(snap.pipelineStep));
    }
    if (typeof snap.uptimeSeconds === 'number') updateUptimeBase(snap.uptimeSeconds);
    if (snap.playersOnline !== undefined) setBackendPlayersOnline(snap.playersOnline);
    if (typeof snap.cpuPercent === 'number' && typeof snap.memoryBytes === 'number') {
      const now = Date.now();
      setMetricHistory((prev) => appendMetricSample(prev, { timestamp: now, cpuPercent: snap.cpuPercent!, memoryBytes: snap.memoryBytes! }, now));
    }
    if (typeof snap.diskFreeGiB === 'number') setDiskFreeGiB(snap.diskFreeGiB);
    if (snap.activeConfig) {
      if (Array.isArray(snap.activeConfig.adminXuids)) {
        activeConfigAdminXuidsRef.current = snap.activeConfig.adminXuids;
      }
      setActiveConfig((prev) => ({ ...prev, ...snap.activeConfig }));
      if (!initializedLiveDraftRef.current) {
        initializedLiveDraftRef.current = true;
        setDraftConfig((prev) => ({ ...prev, ...snap.activeConfig }));
      }
    } else if (snap.hasActiveConfig === false && !initializedLiveDraftRef.current) {
      initializedLiveDraftRef.current = true;
      const defaultVersion = snap.versions?.[0]?.version ?? '1.21.131.1';
      setActiveConfig((prev) => ({
        ...prev,
        version: defaultVersion,
        serverName: 'Nebula Bedrock Server',
        levelName: 'bedrock-world',
        adminXuids: [],
        seed: '',
        eulaAccepted: false,
      }));
      setDraftConfig((prev) => ({
        ...prev,
        version: defaultVersion,
        serverName: 'Nebula Bedrock Server',
        levelName: 'bedrock-world',
        adminXuids: [],
        seed: '',
        eulaAccepted: false,
      }));
      setWorldSelection({ mode: 'new', name: 'My Bedrock World' });
    }
    if (snap.tunnel) {
      setTunnel(snap.tunnel);
      setLastProbe((prev) =>
        prev?.target === 'play.nebula-demo.net:19132' ? null : prev,
      );
    }
    if (snap.worlds) {
      setWorlds(snap.worlds);
      setWorldSelection((prev) => {
        if (prev.mode === 'existing' && !snap.worlds!.some((w) => w.id === prev.id)) {
          return { mode: 'new', name: 'My Bedrock World' };
        }
        return prev;
      });
    }
    if (snap.packs) setPacks(snap.packs);
    if (snap.snapshots) setSnapshots(snap.snapshots);
    if (snap.snapshotSettings) setSnapshotSettings((prev) => ({ ...prev, ...snap.snapshotSettings }));
    if (snap.players) setPlayers(snap.players);
    if (snap.playerRecords) setPlayerRecords(hydratePlayerRecords(snap.playerRecords));
    if (snap.liveMap) setLiveMap(hydrateLiveMap(snap.liveMap));
    if (typeof snap.allowlistEnabled === 'boolean') setAllowlistEnabledState(snap.allowlistEnabled);
    if (snap.allowlistEntries) setAllowlistEntries(snap.allowlistEntries);
    if (snap.banEntries) setBanEntries(snap.banEntries);
    if (snap.accounts) setDemoAccounts(snap.accounts);
    if (snap.activityEvents) setActivityEvents(snap.activityEvents);
    if (snap.diagnostics) setDiagnostics(snap.diagnostics);
    if (snap.recoverySettings) setRecoverySettings((prev) => ({ ...prev, ...snap.recoverySettings }));
    if (snap.recoveryState) setRecoveryState((prev) => ({ ...prev, ...snap.recoveryState }));
    if (snap.restartSettings) setRestartSettings((prev) => ({ ...prev, ...snap.restartSettings }));
    if (snap.monitoringSettings) setMonitoringSettings((prev) => ({ ...prev, ...snap.monitoringSettings }));
    if (snap.welcomeMessage) setWelcomeMessage((prev) => ({ ...prev, ...snap.welcomeMessage }));
    if (snap.gamerules) setGamerules(snap.gamerules);
  }, [updateUptimeBase]);

  const refreshBackendState = useCallback(async (targetRole?: PanelRole) => {
    const hydrated = await fetchNcraftDashboardState(targetRole ?? role);
    applyHydratedState(hydrated);
  }, [applyHydratedState, role]);

  useEffect(() => {
    if (!backendConnected || typeof window === 'undefined') return undefined;
    const pendingTunnelStates = new Set([
      'starting',
      'connecting',
      'authentication_required',
      'awaiting_approval',
      'waiting_for_secret',
    ]);
    const activeDeploySteps = new Set<PipelineStep>([
      'preflight', 'stopping', 'downloading', 'extracting', 'updating_files', 'writing_config', 'accepting_eula', 'starting',
    ]);
    const fastPoll =
      pendingTunnelStates.has(tunnel.status)
      || pipelineBusy
      || activeDeploySteps.has(pipelineStep)
      || serverStatus === 'starting'
      || serverStatus === 'stopping';
    const intervalMs = fastPoll ? 3_000 : serverStatus === 'running' ? 5_000 : 0;
    if (!intervalMs) return undefined;
    const timer = window.setInterval(() => {
      void refreshBackendState();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [backendConnected, pipelineBusy, pipelineStep, refreshBackendState, serverStatus, tunnel.status]);

  const disconnectWs = useCallback(() => {
    if (wsReconnectTimerRef.current !== null) {
      window.clearTimeout(wsReconnectTimerRef.current);
      wsReconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      const closingSocket = wsRef.current;
      wsRef.current = null;
      try {
        closingSocket.close(1000, 'Client disconnect');
      } catch {
        // ignore close errors
      }
    }
  }, []);

  const connectConsoleWs = useCallback(async () => {
    if (typeof window === 'undefined') return;
    disconnectWs();
    setConsoleConnected('reconnecting');
    const ticket = await requestWsTicket();
    if (!ticket) {
      setConsoleConnected('disconnected');
      if (backendConnectedRef.current && wsReconnectTimerRef.current === null) {
        wsReconnectTimerRef.current = window.setTimeout(() => {
          wsReconnectTimerRef.current = null;
          if (backendConnectedRef.current) void connectConsoleWs();
        }, 4_000);
      }
      return;
    }

    const socket = new WebSocket(buildConsoleWsUrl(ticket));
    wsRef.current = socket;

    socket.onopen = () => {
      setConsoleConnected('connected');
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          type?: string;
          lines?: Array<{ id: string; timestamp: string; tag: string; message: string; level: string }>;
          line?: { id: string; timestamp: string; tag: string; message: string; level: string };
          players?: Array<{
            id: string;
            name: string;
            xuid?: string | null;
            online?: boolean;
            isOperator?: boolean;
            firstSeenAt?: string;
            lastSeenAt?: string;
            sessionStartedAt?: string | null;
            totalPlaytimeSeconds?: number;
          }>;
          playersOnline?: number | null;
          playerRecords?: PlayerRecordsSnapshot;
          event?: PlayerLiveEvent;
          records?: PlayerRecordsSnapshot;
          state?: Parameters<typeof extractNcraftServerUpdate>[0];
          error?: string;
        };
        if (msg.type === 'snapshot') {
          if (Array.isArray(msg.lines)) {
            setConsoleLogs(msg.lines.map(mapNcraftConsoleLine).slice(-300));
          }
          if (Array.isArray(msg.players)) {
            setPlayers(mapNcraftPlayers(msg.players, activeConfigAdminXuidsRef.current));
          }
          if (msg.playerRecords && typeof msg.playerRecords === 'object') {
            setPlayerRecords(hydratePlayerRecords(msg.playerRecords));
          }
          if ((msg as { liveMap?: unknown }).liveMap && typeof (msg as { liveMap?: unknown }).liveMap === 'object') {
            setLiveMap(hydrateLiveMap((msg as { liveMap?: unknown }).liveMap));
          }
          if (typeof msg.playersOnline === 'number') {
            setBackendPlayersOnline(msg.playersOnline);
          }
          if (msg.state) {
            const update = extractNcraftServerUpdate(msg.state);
            if (update.serverStatus) setServerStatus(update.serverStatus);
            if (update.pipelineStep) setPipelineStep(update.pipelineStep);
            if (typeof update.playersOnline === 'number' && typeof msg.playersOnline !== 'number') {
              setBackendPlayersOnline(update.playersOnline);
            }
            if (typeof update.uptimeSeconds === 'number') updateUptimeBase(update.uptimeSeconds);
            if (typeof update.cpuPercent === 'number' && typeof update.memoryBytes === 'number') {
              const now = Date.now();
              setMetricHistory((prev) =>
                appendMetricSample(prev, { timestamp: now, cpuPercent: update.cpuPercent!, memoryBytes: update.memoryBytes! }, now),
              );
            }
          }
        } else if (msg.type === 'line' && msg.line) {
          const entry = mapNcraftConsoleLine(msg.line);
          setConsoleLogs((prev) => [...prev.slice(-299), entry]);
        } else if (msg.type === 'players') {
          if (Array.isArray(msg.players)) {
            setPlayers(mapNcraftPlayers(msg.players, activeConfigAdminXuidsRef.current));
          }
          if (typeof msg.playersOnline === 'number') {
            setBackendPlayersOnline(msg.playersOnline);
          }
        } else if (msg.type === 'player-event' && msg.event) {
          const incoming = msg.event;
          setPlayerRecords((prev) => {
            if (prev.events.some((ev) => ev.id === incoming.id)) return prev;
            return { ...prev, events: [incoming, ...prev.events].slice(0, 250) };
          });
        } else if (msg.type === 'player-records' && msg.records) {
          setPlayerRecords(hydratePlayerRecords(msg.records));
        } else if (msg.type === 'live-map' && (msg as { liveMap?: unknown }).liveMap) {
          setLiveMap(hydrateLiveMap((msg as { liveMap?: unknown }).liveMap));
        } else if (msg.type === 'state' && msg.state) {
          const update = extractNcraftServerUpdate(msg.state);
          if (update.serverStatus) setServerStatus(update.serverStatus);
          if (update.pipelineStep) setPipelineStep(update.pipelineStep);
          if (update.playersOnline !== undefined) {
            setBackendPlayersOnline(update.playersOnline);
          }
          if (typeof update.uptimeSeconds === 'number') updateUptimeBase(update.uptimeSeconds);
          if (typeof update.cpuPercent === 'number' && typeof update.memoryBytes === 'number') {
            const now = Date.now();
            setMetricHistory((prev) =>
              appendMetricSample(prev, { timestamp: now, cpuPercent: update.cpuPercent!, memoryBytes: update.memoryBytes! }, now),
            );
          }
        } else if (msg.type === 'error' && msg.error) {
          notify('error', 'Console rejected', msg.error);
        }
      } catch {
        // ignore malformed frames
      }
    };

    socket.onclose = (event) => {
      const wasActiveSocket = wsRef.current === socket;
      if (wasActiveSocket) wsRef.current = null;
      if (event.code === 4401) {
        setSessionToken(null);
        setBackendConnected(false);
        setDemoLocked(true);
        setConsoleConnected('disconnected');
        notify('warning', 'Session ended', 'Please sign in again to reconnect.');
        return;
      }
      if (event.code === 4403) {
        void refreshBackendState();
      }
      setConsoleConnected('disconnected');
      if (wasActiveSocket && event.code !== 1000 && backendConnectedRef.current && wsReconnectTimerRef.current === null) {
        wsReconnectTimerRef.current = window.setTimeout(() => {
          wsReconnectTimerRef.current = null;
          if (backendConnectedRef.current) void connectConsoleWs();
        }, 3_000);
      }
    };
  }, [disconnectWs, notify, refreshBackendState, updateUptimeBase]);

  useEffect(() => () => disconnectWs(), [disconnectWs]);

  // Probe n-craft backend once on mount
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let cancelled = false;
    void fetchSessionStatus().then(async (status) => {
      if (cancelled) return;
      if (!status) {
        setBackendAvailable(false);
        setBackendChecking(false);
        return;
      }
      setBackendAvailable(true);
      setBackendSetupRequired(status.setupRequired);
      setBackendTokenConfigured(status.tokenConfigured);
      setBackendRuntimeMode(status.runtimeMode);

      if (status.authenticated && status.user) {
        clearSeededStateForLiveBackend();
        setRole(status.user.role);
        setDemoUser(status.user.username);
        setBackendConnected(true);
        setDemoLocked(false);
        const hydrated = await fetchNcraftDashboardState(status.user.role);
        if (!cancelled) {
          applyHydratedState(hydrated);
          void connectConsoleWs();
        }
      } else {
        setDemoLocked(true);
      }
      setBackendChecking(false);
    });
    return () => {
      cancelled = true;
    };
  }, [applyHydratedState, clearSeededStateForLiveBackend, connectConsoleWs]);

  const loginBackend = useCallback(async (
    username: string,
    password: string,
    onGranted?: () => Promise<void> | void,
  ): Promise<boolean> => {
    setAuthBusy(true);
    setAuthError(null);
    const res = await apiRequest<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: { username, password },
    });
    setAuthBusy(false);
    if (!res.ok) {
      setAuthError(res.error);
      return false;
    }
    clearSeededStateForLiveBackend();
    setSessionToken(res.data.token);
    setRole(res.data.user.role);
    setDemoUser(res.data.user.username);
    setBackendRuntimeMode(res.data.runtimeMode);
    setBackendSetupRequired(false);
    setBackendConnected(true);
    const hydratePromise = fetchNcraftDashboardState(res.data.user.role);
    if (onGranted) {
      await onGranted();
    }
    setDemoLocked(false);
    const hydrated = await hydratePromise;
    applyHydratedState(hydrated);
    void connectConsoleWs();
    notify('success', `Signed in as ${res.data.user.username}`, `Role: ${res.data.user.role} · live n-craft backend connected.`);
    return true;
  }, [applyHydratedState, clearSeededStateForLiveBackend, connectConsoleWs, notify]);

  const setupOwner = useCallback(async (
    password: string,
    onGranted?: () => Promise<void> | void,
  ): Promise<boolean> => {
    setAuthBusy(true);
    setAuthError(null);
    const res = await apiRequest<LoginResponse>('/api/auth/setup', {
      method: 'POST',
      body: { password },
    });
    setAuthBusy(false);
    if (!res.ok) {
      setAuthError(res.error);
      return false;
    }
    clearSeededStateForLiveBackend();
    setSessionToken(res.data.token);
    setRole(res.data.user.role);
    setDemoUser(res.data.user.username);
    setBackendRuntimeMode(res.data.runtimeMode);
    setBackendSetupRequired(false);
    setBackendConnected(true);
    const hydratePromise = fetchNcraftDashboardState(res.data.user.role);
    if (onGranted) {
      await onGranted();
    }
    setDemoLocked(false);
    const hydrated = await hydratePromise;
    applyHydratedState(hydrated);
    void connectConsoleWs();
    notify('success', 'Owner password saved', 'Your self-hosted n-craft panel is now initialized and secured.');
    return true;
  }, [applyHydratedState, clearSeededStateForLiveBackend, connectConsoleWs, notify]);

  const logoutBackend = useCallback(async () => {
    disconnectWs();
    if (backendConnected) {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    }
    setSessionToken(null);
    setBackendConnected(false);
    setDemoLocked(true);
    setAuthError(null);
  }, [backendConnected, disconnectWs]);

  const activeWorld = useMemo(
    () => worlds.find((w) => w.folder === activeConfig.levelName) ?? worlds[0],
    [activeConfig.levelName, worlds],
  );

  const onlinePlayersCount = useMemo(() => {
    if (serverStatus !== 'running') return 0;
    const rosterOnline = players.filter((p) => p.online).length;
    if (!backendConnected) return rosterOnline;
    return Math.max(rosterOnline, backendPlayersOnline ?? 0);
  }, [backendConnected, backendPlayersOnline, players, serverStatus]);

  const latestMetric = metricHistory.at(-1);
  const currentCpuPercent = serverStatus === 'running'
    ? (latestMetric?.cpuPercent ?? (backendConnected ? null : 24.2))
    : null;
  const currentMemoryBytes = serverStatus === 'running'
    ? (latestMetric?.memoryBytes ?? (backendConnected ? null : Math.round(1.52 * GIB)))
    : null;

  const monitoringAlerts = useMemo(
    () =>
      evaluateMonitoringAlerts({
        cpuPercent: currentCpuPercent,
        memoryBytes: currentMemoryBytes,
        diskFreeGiB,
        settings: monitoringSettings,
        nowIso: new Date().toISOString(),
      }),
    [currentCpuPercent, currentMemoryBytes, diskFreeGiB, monitoringSettings],
  );

  // Mirror live monitoring threshold alerts into the persistent notification center
  useEffect(() => {
    if (monitoringAlerts.length === 0) return;
    for (const alert of monitoringAlerts) {
      pushNotification({
        id: `alert-${alert.id}`,
        tone: alert.severity === 'error' ? 'error' : 'warning',
        title: alert.title,
        detail: alert.detail,
        timestamp: alert.since,
        targetTab: 'operations',
      });
    }
  }, [monitoringAlerts, pushNotification]);

  // Surface live backend audit events in the notification feed (respecting dismissed/read state)
  useEffect(() => {
    if (!backendConnected || activityEvents.length === 0) return;
    const store = notifStateRef.current!;
    const candidates = !seededBackendNotifsRef.current
      ? activityEvents.slice(0, 4)
      : activityEvents.filter((event) => !seenActivityIdsRef.current.has(event.id)).slice(0, 5);
    for (const event of activityEvents) {
      seenActivityIdsRef.current.add(event.id);
    }
    seededBackendNotifsRef.current = true;
    if (candidates.length === 0) return;

    setNotifications((prev) => {
      const existingIds = new Set(prev.map((n) => n.id));
      const additions: PanelNotification[] = [];
      for (const event of candidates) {
        const notifId = `audit-${event.id}`;
        if (store.dismissedIds.has(notifId) || existingIds.has(notifId)) continue;
        const lower = `${event.action} ${event.summary}`.toLowerCase();
        const tone: PanelNotification['tone'] = /fail|error|crash|ban|kick/.test(lower)
          ? 'warning'
          : /started|restarted|snapshot|updated|saved|created|synced/.test(lower)
            ? 'success'
            : 'info';
        additions.push({
          id: notifId,
          tone,
          title: event.action,
          detail: event.summary,
          timestamp: event.timestamp,
          read: store.readIds.has(notifId),
          targetTab: activityCategoryToTab(event.category),
        });
      }
      if (additions.length === 0) return prev;
      return [...additions, ...prev]
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
        .slice(0, 25);
    });
  }, [activityEvents, backendConnected]);

  const capabilities = useMemo(() => roleCapabilities(role), [role]);

  // Actions
  const switchDemoRole = useCallback((nextRole: PanelRole, label?: string) => {
    setRole(nextRole);
    const defaultNames: Record<PanelRole, string> = {
      owner: 'Owner Preview',
      admin: 'aria.admin',
      operator: 'devon.ops',
      viewer: 'guest.view',
    };
    setDemoUser(label?.trim() || defaultNames[nextRole]);
    notify('info', `Demo role: ${nextRole}`, 'UI capabilities and redactions updated immediately.');
  }, [notify]);

  const unlockDemo = useCallback((selectedRole: PanelRole, username?: string) => {
    switchDemoRole(selectedRole, username);
    setDemoLocked(false);
  }, [switchDemoRole]);

  const startServer = useCallback((worldOverride?: ManagedWorld) => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Switch to Operator, Admin, or Owner role to start the server.');
      return;
    }
    if (serverStatus === 'running' || serverStatus === 'starting') return;

    if (backendConnected) {
      void apiRequest('/api/server/start', {
        method: 'POST',
        body: worldOverride ? { worldId: worldOverride.id } : {},
      }).then((res) => {
        if (!res.ok) notify('error', 'Start failed', res.error);
        else notify('success', 'Start signal sent', 'Live server status will update over WebSocket.');
      });
      return;
    }

    if (worldOverride) {
      if (!worldOverride.version) {
        notify('warning', 'Build required', 'Assign a BDS version to this world before starting.');
        return;
      }
      setActiveConfig((prev) => ({
        ...prev,
        version: worldOverride.version ?? prev.version,
        levelName: worldOverride.folder,
        serverName: worldOverride.name,
      }));
      setDraftConfig((prev) => ({
        ...prev,
        version: worldOverride.version ?? prev.version,
        levelName: worldOverride.folder,
        serverName: worldOverride.name,
      }));
    }

    setServerStatus('starting');
    setPipelineStep('starting');
    pushLog('BDS', `Starting simulated Bedrock Dedicated Server (${worldOverride?.version ?? activeConfig.version})...`, 'info');
    scheduleTimeout(() => {
      setServerStatus('running');
      setPipelineStep('running');
      updateUptimeBase(1);
      setRecoveryState({ phase: 'idle', attempts: 0, lastError: null });
      pushLog('BDS', `Simulated world "${worldOverride?.name ?? activeConfig.serverName}" is now online on port 19132.`, 'success');
      recordActivity('lifecycle', 'Simulated server started', `Started "${worldOverride?.name ?? activeConfig.serverName}" on BDS ${worldOverride?.version ?? activeConfig.version}.`);
      notify('success', 'World is online', `${worldOverride?.name ?? activeConfig.serverName} is awake and ready for players.`);
    }, 900);
  }, [activeConfig.serverName, activeConfig.version, capabilities.canOperate, notify, pushLog, recordActivity, scheduleTimeout, serverStatus, updateUptimeBase]);

  const stopServer = useCallback(() => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required to stop the server.');
      return;
    }
    if (serverStatus === 'stopped' || serverStatus === 'stopping') return;
    if (backendConnected) {
      void apiRequest<{
        stopped?: boolean;
        backupSnapshot?: WorldSnapshot | null;
        backupWarning?: string | null;
      }>('/api/server/stop', { method: 'POST' }).then((res) => {
        if (!res.ok) notify('error', 'Stop failed', res.error);
        else {
          if (res.data.backupSnapshot) {
            notify('success', 'Pre-stop backup saved', `Server stopping (snapshot ${res.data.backupSnapshot.id.slice(0, 8)} saved).`);
          } else if (res.data.backupWarning) {
            notify('warning', 'Stop sent (backup warning)', res.data.backupWarning);
          } else {
            notify('info', 'Stop signal sent', 'Flushing chunks gracefully...');
          }
          void refreshBackendState();
        }
      });
      return;
    }
    setServerStatus('stopping');
    pushLog('BDS', 'Sending graceful stop signal to simulated Bedrock server...', 'warn');
    scheduleTimeout(() => {
      setServerStatus('stopped');
      setPipelineStep('idle');
      updateUptimeBase(0);
      setNetworkMbps({ inMbps: 0, outMbps: 0 });
      pushLog('BDS', 'Simulated Bedrock process exited cleanly (code 0).', 'info');
      recordActivity('lifecycle', 'Simulated server stopped', `Gracefully stopped ${activeConfig.serverName}.`);
      notify('info', 'World resting safely', 'Chunks flushed and saved cleanly in simulated storage.');
    }, 750);
  }, [activeConfig.serverName, backendConnected, capabilities.canOperate, notify, pushLog, recordActivity, refreshBackendState, scheduleTimeout, serverStatus, updateUptimeBase]);

  const restartServer = useCallback(() => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required to restart.');
      return;
    }
    if (backendConnected) {
      void apiRequest<{
        restarted?: boolean;
        backupSnapshot?: WorldSnapshot | null;
        backupWarning?: string | null;
      }>('/api/server/restart', {
        method: 'POST',
        body: { confirm: 'RESTART_BEDROCK' },
      }).then((res) => {
        if (!res.ok) notify('error', 'Restart failed', res.error);
        else {
          if (res.data.backupSnapshot) {
            notify('success', 'Restarted with backup', `Saved snapshot ${res.data.backupSnapshot.id.slice(0, 8)} before restart.`);
          } else if (res.data.backupWarning) {
            notify('warning', 'Restarted (backup warning)', res.data.backupWarning);
          } else {
            notify('info', 'Restarting server', 'Gracefully restarting via n-craft backend.');
          }
          void refreshBackendState();
        }
      });
      return;
    }
    setServerStatus('stopping');
    pushLog('BDS', 'Restarting simulated server — saving chunks...', 'warn');
    scheduleTimeout(() => {
      setServerStatus('starting');
      setPipelineStep('starting');
      pushLog('BDS', `Booting BDS ${activeConfig.version}...`, 'info');
      scheduleTimeout(() => {
        setServerStatus('running');
        setPipelineStep('running');
        updateUptimeBase(1);
        pushLog('BDS', 'Simulated server restarted and listening on UDP 19132.', 'success');
        recordActivity('lifecycle', 'Simulated server restarted', `Restarted ${activeConfig.serverName}.`);
        notify('success', 'Freshly restarted', `${activeConfig.serverName} is back online and listening.`);
      }, 850);
    }, 650);
  }, [activeConfig.serverName, activeConfig.version, backendConnected, capabilities.canOperate, notify, pushLog, recordActivity, refreshBackendState, scheduleTimeout, updateUptimeBase]);

  const switchWorldInstance = useCallback((world: ManagedWorld) => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required to switch instances.');
      return;
    }
    if (pipelineBusy || serverStatus === 'starting' || serverStatus === 'stopping') return;
    if (!world.version) {
      notify('warning', 'Build required', `Assign a BDS version to "${world.name}" in Worlds before launching.`);
      setActiveTabState('worlds');
      return;
    }
    if (world.folder === activeConfig.levelName) return;

    if (backendConnected) {
      void apiRequest(`/api/server/worlds/${encodeURIComponent(world.id)}/switch`, {
        method: 'POST',
        body: { confirm: 'SWITCH_BEDROCK_WORLD' },
      }).then((res) => {
        if (!res.ok) notify('error', 'Switch failed', res.error);
        else {
          notify('info', `Switching to ${world.name}`, `Loading BDS ${world.version}...`);
          void refreshBackendState();
        }
      });
      return;
    }

    const targetVersion = world.version;
    const nextConfig: DeployConfiguration = {
      ...(world.configuration ?? activeConfig),
      version: targetVersion,
      levelName: world.folder,
      serverName: world.name,
    };

    setWorldSelection({ mode: 'existing', id: world.id });
    setActiveConfig(nextConfig);
    setDraftConfig(nextConfig);

    if (serverStatus === 'running') {
      setServerStatus('stopping');
      pushLog('BDS', `Switching active instance to "${world.name}" (${targetVersion})...`, 'warn');
      scheduleTimeout(() => {
        setServerStatus('starting');
        setPipelineStep('starting');
        pushLog('BDS', `Booting "${world.name}" on BDS ${targetVersion}...`, 'info');
        scheduleTimeout(() => {
          setServerStatus('running');
          setPipelineStep('running');
          updateUptimeBase(1);
          setRecoveryState({ phase: 'idle', attempts: 0, lastError: null });
          pushLog('BDS', `Instance "${world.name}" is now online on UDP 19132.`, 'success');
          recordActivity('worlds', 'Switched active instance', `Loaded "${world.name}" on BDS ${targetVersion}.`);
          notify('success', `Now hosting ${world.name}`, `Online on BDS ${targetVersion} and ready for players.`);
        }, 780);
      }, 480);
      return;
    }

    pushLog('BDS', `Selected world instance "${world.name}" (${targetVersion}).`, 'info');
    recordActivity('worlds', 'Selected active instance', `Prepared "${world.name}" on BDS ${targetVersion}.`);
    notify('info', `${world.name} selected`, `Loaded with BDS ${targetVersion} — hit Start whenever you're ready.`);
  }, [
    activeConfig,
    capabilities.canOperate,
    notify,
    pipelineBusy,
    pushLog,
    recordActivity,
    scheduleTimeout,
    serverStatus,
    updateUptimeBase,
  ]);

  const lookupBedrockPlayer = useCallback(async (rawQuery: string): Promise<{ ok: true; data: BedrockPlayerLookupResult } | { ok: false; error: string }> => {
    const query = rawQuery.trim();
    if (!query || (!isNumericXuid(query) && !isValidBedrockGamertag(query))) {
      return { ok: false, error: 'Enter a valid Xbox XUID (digits) or Bedrock gamertag (2–20 chars).' };
    }
    if (!backendConnected) {
      const local = players.find(
        (p) => (p.xuid === query || p.name.toLowerCase() === query.toLowerCase()) && p.xuid && isNumericXuid(p.xuid),
      );
      if (local) {
        return {
          ok: true,
          data: {
            xuid: local.xuid,
            name: local.name,
            uuid: null,
            source: 'local-roster',
            cachedAt: local.lastSeenAt,
          },
        };
      }
      return { ok: false, error: 'Connect to the backend server to look up players via mc-api.io.' };
    }
    const res = await apiRequest<BedrockPlayerLookupResult>(`/api/server/mc-api/lookup?query=${encodeURIComponent(query)}`, {
      method: 'GET',
    });
    if (!res.ok) {
      return { ok: false, error: res.error };
    }
    return { ok: true, data: res.data };
  }, [backendConnected, players]);

  const saveDraftSettingsOnly = useCallback(() => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required to save settings.');
      return;
    }
    if (!isValidDeployConfiguration(draftConfig)) {
      notify('error', 'Validation failed', 'Check server name, folder, administrators, and EULA before saving.');
      return;
    }
    if (backendConnected) {
      const hadGamertags = draftConfig.adminXuids.some((entry) => !isNumericXuid(entry));
      if (worldSelection.mode === 'existing') {
        const target = worlds.find((world) => world.id === worldSelection.id);
        if (!target) {
          notify('error', 'World unavailable', 'This world no longer exists. Refresh and pick another world.');
          return;
        }
        if (!target.version) {
          notify('error', 'BDS version required', `Assign a BDS version to "${target.name}" in Worlds before saving its settings.`);
          return;
        }
        const updatedConfig: DeployConfiguration = {
          ...draftConfig,
          version: target.version,
          levelName: target.folder,
          serverName: draftConfig.serverName.trim() || target.name,
        };
        void apiRequest<{ world?: ManagedWorld }>(`/api/server/worlds/${encodeURIComponent(target.id)}`, {
          method: 'PATCH',
          body: { configuration: updatedConfig },
        }).then((res) => {
          if (!res.ok) notify('error', 'Save failed', res.error);
          else {
            const resolvedXuids = res.data.world?.configuration?.adminXuids;
            if (Array.isArray(resolvedXuids) && resolvedXuids.length > 0) {
              setDraftConfig((prev) => ({ ...prev, adminXuids: resolvedXuids }));
            }
            notify(
              'success',
              'World rules saved',
              hadGamertags ? 'Gamertags resolved to Xbox XUIDs and saved to this world.' : `Saved to "${target.name}".`,
            );
            void refreshBackendState();
          }
        });
        return;
      }
      void apiRequest<{ saved?: boolean; state?: { activeConfig?: { adminXuids?: string[] } } }>('/api/server/configuration', {
        method: 'POST',
        body: { config: draftConfig },
      }).then((res) => {
        if (!res.ok) notify('error', 'Save failed', res.error);
        else {
          const resolvedXuids = res.data.state?.activeConfig?.adminXuids;
          if (Array.isArray(resolvedXuids) && resolvedXuids.length > 0) {
            activeConfigAdminXuidsRef.current = resolvedXuids;
            setActiveConfig((prev) => ({ ...prev, adminXuids: resolvedXuids }));
            setDraftConfig((prev) => ({ ...prev, adminXuids: resolvedXuids }));
          }
          notify(
            'success',
            'World rules saved',
            hadGamertags ? 'Gamertags resolved to Xbox XUIDs and persisted to permissions.json.' : 'Persisted to server configuration.',
          );
          void refreshBackendState();
        }
      });
      return;
    }
    setActiveConfig({ ...draftConfig });
    setWorlds((prev) =>
      prev.map((world) =>
        world.folder === draftConfig.levelName
          ? {
              ...world,
              configuration: { ...draftConfig },
              seed: draftConfig.seed || world.seed,
              updatedAt: new Date().toISOString(),
            }
          : world,
      ),
    );
    recordActivity('deploy', 'Saved server configuration', `Updated gameplay & advanced settings for ${draftConfig.levelName}.`);
    notify('success', 'World rules saved', 'Your server.properties and operator list are up to date.');
  }, [backendConnected, capabilities.canOperate, draftConfig, notify, recordActivity, refreshBackendState, worldSelection, worlds]);

  const simulateDeploy = useCallback(() => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required to simulate deployment.');
      return;
    }
    if (!isValidDeployConfiguration(draftConfig)) {
      notify('error', 'Invalid configuration', 'Complete all required deployment rules before starting.');
      return;
    }
    if (pipelineBusy) return;

    if (worldSelection.mode === 'existing' && !backendConnected) {
      const target = worlds.find((world) => world.id === worldSelection.id);
      const action = resolveExistingWorldDeployAction(target, activeConfig, bedrockBinaryInstalled);
      if (action === 'start') {
        startServer();
        return;
      }
      if (action === 'switch' && target) {
        switchWorldInstance(target);
        return;
      }
    }

    if (backendConnected) {
      // Deploy installs a version and creates a world; it refuses an existing
      // selection with 409. Handle that choice here so an imported world is not
      // a dead end after the click.
      if (worldSelection.mode === 'existing') {
        const target = worlds.find((world) => world.id === worldSelection.id);
        const action = resolveExistingWorldDeployAction(target, activeConfig, bedrockBinaryInstalled);
        if ((action === 'start' || action === 'switch') && target) {
          const updatedConfig: DeployConfiguration = {
            ...draftConfig,
            version: target.version ?? activeConfig.version,
            levelName: target.folder,
            serverName: draftConfig.serverName.trim() || target.name,
          };
          void apiRequest(`/api/server/worlds/${encodeURIComponent(target.id)}`, {
            method: 'PATCH',
            body: { configuration: updatedConfig },
          }).then((patchRes) => {
            if (!patchRes.ok) {
              notify('error', 'Save failed', patchRes.error);
              return;
            }
            if (action === 'start') {
              notify('info', 'World updated', `"${target.name}" properties saved. Starting BDS ${activeConfig.version}...`);
              startServer();
            } else {
              switchWorldInstance(target);
            }
          });
          return;
        }
        if (action === 'deploy-version-first') {
          if (bedrockBinaryInstalled === false) {
            notify(
              'error',
              'BDS binary not installed yet',
              target?.version
                ? `No Bedrock Dedicated Server binary is installed yet. Select "Create New World" to deploy BDS ${target.version} first, then switch to "${target.name}" in Worlds.`
                : 'No Bedrock Dedicated Server binary is installed yet. Select "Create New World" to deploy BDS first.',
            );
            return;
          }
          notify('error', 'BDS version required first', target?.version
            ? `"${target.name}" targets BDS ${target.version}, but the installed version is ${activeConfig.version}. Migrate it from Worlds (its card offers "Migrate to ${activeConfig.version}"), or deploy BDS ${target.version} first.`
            : `"${target?.name ?? 'This world'}" has no BDS version yet. Assign one in Worlds before deploying.`);
          return;
        }
        notify('error', 'World unavailable', 'This world no longer exists. Refresh and pick another world.');
        return;
      }
      const hadGamertags = draftConfig.adminXuids.some((entry) => !isNumericXuid(entry));
      void apiRequest<{ accepted?: boolean; state?: { activeConfig?: { adminXuids?: string[] } } }>('/api/server/deploy', {
        method: 'POST',
        body: { config: draftConfig, world: worldSelection },
      }).then((res) => {
        if (!res.ok) notify('error', 'Deploy failed', res.error);
        else {
          const resolvedXuids = res.data.state?.activeConfig?.adminXuids;
          if (Array.isArray(resolvedXuids) && resolvedXuids.length > 0) {
            activeConfigAdminXuidsRef.current = resolvedXuids;
            setActiveConfig((prev) => ({ ...prev, adminXuids: resolvedXuids }));
            setDraftConfig((prev) => ({ ...prev, adminXuids: resolvedXuids }));
          }
          notify(
            'info',
            'Deployment started',
            hadGamertags ? 'Resolved Xbox XUIDs via mc-api.io and started live pipeline.' : 'Tracking live n-craft pipeline over WebSocket.',
          );
          void refreshBackendState();
        }
      });
      return;
    }

    setPipelineBusy(true);
    if (serverStatus === 'running') {
      setServerStatus('stopping');
    }

    const steps = DEPLOY_PIPELINE_STEPS.map((s) => s.id as PipelineStep);
    steps.forEach((step, idx) => {
      scheduleTimeout(() => {
        setPipelineStep(step);
        const stepInfo = DEPLOY_PIPELINE_STEPS[idx];
        pushLog('DEPLOY', `[${idx + 1}/${steps.length}] ${stepInfo.label} — ${stepInfo.detail}`, step === 'running' ? 'success' : 'info');

        if (step === 'running') {
          const nowIso = new Date().toISOString();
          const finalConfig = { ...draftConfig };
          setActiveConfig(finalConfig);

          if (worldSelection.mode === 'new') {
            const newName = worldSelection.name.trim() || finalConfig.serverName;
            const createdWorld: ManagedWorld = {
              id: nextId('world'),
              name: newName,
              folder: finalConfig.levelName,
              version: finalConfig.version,
              seed: finalConfig.seed || null,
              configuration: finalConfig,
              source: 'created',
              createdAt: nowIso,
              updatedAt: nowIso,
              lastUsedAt: nowIso,
              status: 'ready',
              sizeBytes: 28 * MIB,
              lastModifiedAt: nowIso,
              dbSizeBytes: 28 * MIB,
              packsSizeBytes: 0,
              backupCount: 0,
            };
            setWorlds((prev) => [createdWorld, ...prev]);
            setWorldSelection({ mode: 'existing', id: createdWorld.id });
          } else {
            setWorlds((prev) =>
              prev.map((w) =>
                w.id === worldSelection.id
                  ? {
                      ...w,
                      version: finalConfig.version,
                      configuration: finalConfig,
                      status: 'ready',
                      updatedAt: nowIso,
                      lastUsedAt: nowIso,
                    }
                  : w,
              ),
            );
          }

          setServerStatus('running');
          updateUptimeBase(1);
          setPipelineBusy(false);
          recordActivity('deploy', 'Simulated deploy completed', `Deployed BDS ${finalConfig.version} on world "${finalConfig.levelName}".`, {
            version: finalConfig.version,
            world: finalConfig.levelName,
          });
          notify('success', 'Deploy complete & live', `${finalConfig.serverName} is running on BDS ${finalConfig.version}.`);
        }
      }, idx * 420);
    });
  }, [activeConfig, bedrockBinaryInstalled, capabilities.canOperate, draftConfig, notify, pipelineBusy, pushLog, recordActivity, scheduleTimeout, serverStatus, startServer, switchWorldInstance, updateUptimeBase, worldSelection, worlds]);

  // Worlds actions
  const renameWorld = useCallback((worldId: string, newName: string) => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher required to rename worlds.');
      return;
    }
    const clean = newName.trim();
    if (!clean) return;
    if (backendConnected) {
      void apiRequest(`/api/server/worlds/${encodeURIComponent(worldId)}`, {
        method: 'PATCH',
        body: { name: clean },
      }).then((res) => {
        if (!res.ok) notify('error', 'Rename failed', res.error);
        else {
          notify('success', 'World renamed', `"${clean}" saved.`);
          void refreshBackendState();
        }
      });
      return;
    }
    const nowIso = new Date().toISOString();
    setWorlds((prev) => prev.map((w) => (w.id === worldId ? { ...w, name: clean, updatedAt: nowIso } : w)));
    recordActivity('worlds', 'Renamed world', `Renamed world ${worldId} to "${clean}".`);
    notify('success', 'World renamed', `"${clean}" updated in simulated library.`);
  }, [backendConnected, capabilities.canOperate, notify, recordActivity, refreshBackendState]);

  const migrateWorldVersion = useCallback((worldId: string, toVersion: string) => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher required.');
      return;
    }
    if (!backendConnected) {
      const nowIso = new Date().toISOString();
      setWorlds((prev) => prev.map((w) => (w.id === worldId ? { ...w, version: toVersion, updatedAt: nowIso } : w)));
      recordActivity('worlds', 'Migrated world build', `World ${worldId} re-pointed to BDS ${toVersion} (simulated).`);
      notify('success', 'World migrated', `Simulated: world now targets BDS ${toVersion}.`);
      return;
    }
    void apiRequest(`/api/server/worlds/${encodeURIComponent(worldId)}/upgrade`, {
      method: 'POST',
      body: { confirm: 'UPGRADE_BEDROCK_WORLD' },
    }).then((res) => {
      if (!res.ok) {
        notify('error', 'Migration failed', res.error);
        return;
      }
      notify('success', 'World migrated', `World now targets BDS ${toVersion}. A safety snapshot was taken; open Worlds → Switch World to load it.`);
      void refreshBackendState();
    });
  }, [backendConnected, capabilities.canOperate, notify, recordActivity, refreshBackendState]);

  const updateWorldConfiguration = useCallback((worldId: string, configuration: DeployConfiguration) => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required to update world properties.');
      return;
    }
    if (backendConnected) {
      void apiRequest<{ world?: ManagedWorld }>(`/api/server/worlds/${encodeURIComponent(worldId)}`, {
        method: 'PATCH',
        body: { configuration },
      }).then((res) => {
        if (!res.ok) notify('error', 'Save failed', res.error);
        else {
          notify('success', 'Properties saved', 'World configuration updated.');
          void refreshBackendState();
        }
      });
      return;
    }
    setWorlds((prev) => prev.map((w) => (w.id === worldId ? { ...w, configuration } : w)));
    notify('success', 'Properties saved', 'World configuration updated.');
  }, [backendConnected, capabilities.canOperate, notify, refreshBackendState]);

  const assignWorldVersion = useCallback((worldId: string, version: string) => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher required.');
      return;
    }
    if (backendConnected) {
      void apiRequest(`/api/server/worlds/${encodeURIComponent(worldId)}/assign`, {
        method: 'POST',
        body: { version },
      }).then((res) => {
        if (!res.ok) notify('error', 'Update failed', res.error);
        else {
          notify('success', 'Version assigned', `World is now Ready for BDS ${version}.`);
          void refreshBackendState();
        }
      });
      return;
    }
    const nowIso = new Date().toISOString();
    setWorlds((prev) =>
      prev.map((w) => (w.id === worldId ? { ...w, version, status: 'ready', updatedAt: nowIso } : w)),
    );
    setDiagnostics((prev) =>
      prev.map((chk) =>
        chk.id === 'chk-legacy-world'
          ? { ...chk, status: 'ok', detail: 'All managed worlds have assigned BDS builds.', metric: '0 unassigned', checkedAt: nowIso }
          : chk,
      ),
    );
    recordActivity('worlds', 'Assigned BDS version', `Assigned BDS ${version} to world ${worldId}.`);
    notify('success', 'Version assigned', `World is now marked Ready for BDS ${version}.`);
  }, [backendConnected, capabilities.canOperate, notify, recordActivity, refreshBackendState]);

  const deleteWorld = useCallback((worldId: string) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner accounts can delete worlds.');
      return;
    }
    if (backendConnected) {
      const target = worlds.find((w) => w.id === worldId);
      void apiRequest(`/api/server/worlds/${encodeURIComponent(worldId)}`, {
        method: 'DELETE',
        body: { confirmName: target?.name ?? '' },
      }).then((res) => {
        if (!res.ok) notify('error', 'Delete failed', res.error);
        else {
          notify('warning', 'World removed', 'Removed from server library.');
          void refreshBackendState();
        }
      });
      return;
    }
    const target = worlds.find((w) => w.id === worldId);
    if (!target) return;
    setWorlds((prev) => prev.filter((w) => w.id !== worldId));
    setPacks((prev) => prev.filter((p) => p.worldId !== worldId));
    recordActivity('worlds', 'Deleted world (Simulated)', `Removed "${target.name}" (${target.folder}) from library.`);
    notify('warning', 'World removed', `"${target.name}" deleted from simulated preview.`);
  }, [backendConnected, capabilities.canAdmin, notify, recordActivity, worlds]);

  const importSimulatedWorld = useCallback((name: string, version: string, sizeMiB = 148) => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher required.');
      return;
    }
    const cleanName = name.trim() || 'Imported Realm';
    const folder = cleanName.replace(/[^A-Za-z0-9_-]+/g, '').slice(0, 24) || 'ImportedRealm';
    const nowIso = new Date().toISOString();
    const created: ManagedWorld = {
      id: nextId('world'),
      name: cleanName,
      folder,
      version: version || null,
      seed: null,
      configuration: null,
      source: 'imported',
      createdAt: nowIso,
      updatedAt: nowIso,
      lastUsedAt: null,
      status: version ? 'ready' : 'unassigned',
      sizeBytes: sizeMiB * MIB,
      lastModifiedAt: nowIso,
      dbSizeBytes: Math.round(sizeMiB * 0.92 * MIB),
      packsSizeBytes: Math.round(sizeMiB * 0.08 * MIB),
      backupCount: 0,
    };
    setWorlds((prev) => [created, ...prev]);
    recordActivity('worlds', 'Imported .mcworld (Simulated)', `Added "${cleanName}" (${sizeMiB} MiB) to world library.`);
    notify('success', 'World imported (Simulated)', `"${cleanName}" added to your library.`);
    return created;
  }, [capabilities.canOperate, notify, recordActivity]);

  const importWorldArchive = useCallback(async (file: File, name: string, version: string) => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher required.');
      return false;
    }
    if (!backendConnected) {
      const cleanName = name.trim() || file.name.replace(/\.(mcworld|zip)$/i, '') || 'Imported Realm';
      importSimulatedWorld(cleanName, version, Math.max(1, Math.round(file.size / MIB)));
      return true;
    }
    const cleanName = name.trim() || file.name.replace(/\.(mcworld|zip)$/i, '') || 'Imported Realm';
    const params = new URLSearchParams({
      name: cleanName,
      fileName: file.name,
      version,
    });
    const res = await apiUploadBinary<{ world?: { name?: string } }>(
      `/api/server/worlds/import?${params.toString()}`,
      file,
    );
    if (!res.ok) {
      notify('error', 'World import failed', res.error);
      return false;
    }
    notify('success', 'World imported', `"${res.data.world?.name ?? cleanName}" uploaded to server library.`);
    await refreshBackendState();
    return true;
  }, [backendConnected, capabilities.canOperate, importSimulatedWorld, notify, refreshBackendState]);

  const exportWorldArchive = useCallback(async (worldId: string, folder: string) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner accounts can export world archives.');
      return false;
    }
    if (!backendConnected) {
      notify('info', 'Offline preview', `Exporting ${folder}.mcworld requires a connected backend.`);
      return false;
    }
    const res = await apiDownloadFile(
      `/api/server/worlds/${encodeURIComponent(worldId)}/export`,
      `${folder}.mcworld`,
    );
    if (!res.ok) {
      notify('error', 'Export failed', res.error);
      return false;
    }
    notify('success', 'World exported', `Downloaded ${res.fileName}.`);
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const togglePack = useCallback((worldId: string, uuid: string) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can enable/disable packs.');
      return;
    }
    if (backendConnected) {
      const targetPack = packs.find((p) => p.worldId === worldId && p.uuid === uuid);
      void apiRequest(`/api/server/worlds/${encodeURIComponent(worldId)}/packs/${encodeURIComponent(uuid)}`, {
        method: 'PUT',
        body: { enabled: targetPack ? !targetPack.active : true },
      }).then((res) => {
        if (!res.ok) notify('warning', 'Pack toggle blocked', res.error);
        else {
          notify('success', 'Pack updated', 'Saved to n-craft backend.');
          void refreshBackendState();
        }
      });
      return;
    }
    const worldPacks = packs.filter((p) => p.worldId === worldId);
    const target = worldPacks.find((p) => p.uuid === uuid);
    if (!target) return;
    const verdict = canToggleBedrockPack(target, worldPacks);
    if (!verdict.allowed) {
      notify('warning', 'Dependency conflict', verdict.reason ?? 'Pack toggle blocked.');
      return;
    }
    setPacks((prev) =>
      prev.map((pack) =>
        pack.worldId === worldId && pack.uuid === uuid ? { ...pack, active: !pack.active } : pack,
      ),
    );
    recordActivity('worlds', `${target.active ? 'Disabled' : 'Enabled'} ${target.kind} pack`, `${target.name} v${target.version.join('.')}`);
    notify('success', target.active ? 'Pack disabled' : 'Pack enabled', target.name);
  }, [backendConnected, capabilities.canAdmin, notify, packs, recordActivity, refreshBackendState]);

  const importSimulatedPack = useCallback((worldId: string, name: string, kind: 'resource' | 'behavior') => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can import packs.');
      return;
    }
    const cleanName = name.trim() || `Custom ${kind === 'resource' ? 'Resource' : 'Behavior'} Pack`;
    if (backendConnected) {
      notify('info', 'Upload real .mcpack archive', 'Choose a .mcpack, .mcaddon, or .zip archive to upload to the host.');
      return;
    }
    const newPack: ManagedBedrockPack = {
      uuid: crypto?.randomUUID ? crypto.randomUUID() : nextId('uuid'),
      worldId,
      name: cleanName,
      description: `Simulated ${kind} pack validated from uploaded .mcpack archive preview.`,
      kind,
      version: [1, 0, 0],
      sizeBytes: 4 * MIB,
      dependencies: [],
      active: false,
    };
    setPacks((prev) => [...prev, newPack]);
    recordActivity('worlds', 'Imported Bedrock pack (Simulated)', `Validated "${cleanName}" (${kind}) for world ${worldId}.`);
    notify('success', 'Pack imported (Simulated)', `"${cleanName}" added in inactive state.`);
  }, [backendConnected, capabilities.canAdmin, notify, recordActivity]);

  const importPackArchive = useCallback(async (file: File) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can import packs.');
      return false;
    }
    if (!backendConnected) {
      notify('info', 'Offline preview', 'Connect to the backend to upload real .mcpack archives.');
      return false;
    }
    const params = new URLSearchParams({ fileName: file.name });
    const res = await apiUploadBinary<{ pack?: { name?: string; kind?: string } }>(
      `/api/server/packs/import?${params.toString()}`,
      file,
    );
    if (!res.ok) {
      notify('error', 'Pack import failed', res.error);
      return false;
    }
    notify('success', 'Pack imported', `Uploaded ${res.data.pack?.name ?? file.name}.`);
    await refreshBackendState();
    return true;
  }, [backendConnected, capabilities.canAdmin, notify, refreshBackendState]);

  // Diagnostics & AI actions
  const computeUpdatedDiagnosticCheck = useCallback((chk: DiagnosticCheckItem, nowIso: string): DiagnosticCheckItem => {
    const unassignedCount = worlds.filter((w) => !w.version).length;
    if (chk.id === 'chk-legacy-world') {
      return {
        ...chk,
        status: unassignedCount > 0 ? 'warning' : 'ok',
        detail: unassignedCount > 0 ? `${unassignedCount} world(s) awaiting BDS version assignment.` : 'All worlds assigned.',
        metric: `${unassignedCount} unassigned`,
        checkedAt: nowIso,
      };
    }
    if (chk.id === 'chk-udp') {
      return {
        ...chk,
        status: serverStatus === 'running' && tunnel.status === 'running' ? 'ok' : 'warning',
        detail: serverStatus === 'running' ? 'Simulated RakNet UDP probe answered cleanly.' : 'Server stopped; UDP listener idle.',
        metric: serverStatus === 'running' ? '18 ms' : 'Idle',
        checkedAt: nowIso,
      };
    }
    return { ...chk, checkedAt: nowIso };
  }, [serverStatus, tunnel.status, worlds]);

  const rerunDiagnostics = useCallback(() => {
    if (diagnosticsRunning) return;
    if (backendConnected) {
      setDiagnosticsRunning(true);
      setDiagnosticsProgress(35);
      void refreshBackendState().finally(() => {
        setDiagnosticsProgress(100);
        setDiagnosticsRunning(false);
        setActiveDiagnosticCheckId(null);
        notify('success', 'System checks refreshed', 'Host runtime and Bedrock binary status updated from live SystemInspector.');
      });
      return;
    }
    const snapshot = diagnostics;
    if (snapshot.length === 0) return;

    setDiagnosticsRunning(true);
    setDiagnosticsProgress(8);
    setActiveDiagnosticCheckId(snapshot[0]?.id ?? null);

    const updatedChecks = snapshot.map((chk) => computeUpdatedDiagnosticCheck(chk, new Date().toISOString()));
    const stepMs = 95;

    updatedChecks.forEach((nextCheck, index) => {
      scheduleTimeout(() => {
        setActiveDiagnosticCheckId(nextCheck.id);
        setDiagnosticsProgress(Math.round(((index + 1) / updatedChecks.length) * 92));
        setDiagnostics((prev) =>
          prev.map((item) => (item.id === nextCheck.id ? nextCheck : item)),
        );

        if (index === updatedChecks.length - 1) {
          scheduleTimeout(() => {
            const completedAt = new Date().toISOString();
            const overallStatus = computeOverallDiagnosticStatus(updatedChecks);
            const report: DiagnosticReportSummary = {
              id: `rep-${Math.floor(242 + Math.random() * 700)}`,
              createdAt: completedAt,
              trigger: 'manual',
              overallStatus,
              passedCount: updatedChecks.filter((c) => c.status === 'ok').length,
              warningCount: updatedChecks.filter((c) => c.status === 'warning').length,
              failedCount: updatedChecks.filter((c) => c.status === 'failed').length,
              bdsVersion: activeConfig.version,
              durationMs: Math.round(320 + Math.random() * 260),
              summary: `Manual diagnostic sweep completed (${overallStatus.toUpperCase()}).`,
              highlights: updatedChecks.slice(0, 3).map((c) => `${c.label}: ${c.detail}`),
            };
            setDiagnosticReports((prev) => [report, ...prev.slice(0, 9)]);
            setDiagnosticsRunning(false);
            setDiagnosticsProgress(100);
            setActiveDiagnosticCheckId(null);
            notify(
              overallStatus === 'ok' ? 'success' : 'warning',
              overallStatus === 'ok' ? 'All checks clear' : 'Diagnostics refreshed',
              overallStatus === 'ok'
                ? `${report.passedCount} checks passed — your world looks steady.`
                : `${report.passedCount} passed, ${report.warningCount} warning(s), ${report.failedCount} failed.`,
            );
          }, 140);
        }
      }, index * stepMs);
    });
  }, [activeConfig.version, backendConnected, computeUpdatedDiagnosticCheck, diagnostics, diagnosticsRunning, notify, refreshBackendState, scheduleTimeout]);

  const runSingleDiagnosticCheck = useCallback((checkId: string) => {
    const target = diagnostics.find((c) => c.id === checkId);
    if (!target || diagnosticsRunning) return;
    setActiveDiagnosticCheckId(checkId);
    scheduleTimeout(() => {
      const nowIso = new Date().toISOString();
      const refreshed = computeUpdatedDiagnosticCheck(target, nowIso);
      setDiagnostics((prev) =>
        prev.map((item) => (item.id === checkId ? refreshed : item)),
      );
      setActiveDiagnosticCheckId((current) => (current === checkId ? null : current));
      notify(refreshed.status === 'ok' ? 'success' : 'warning', `Checked ${refreshed.label}`, refreshed.detail);
    }, 260);
  }, [computeUpdatedDiagnosticCheck, diagnostics, diagnosticsRunning, notify, scheduleTimeout]);

  const toggleSimulatedFault = useCallback((checkId: string) => {
    const nowIso = new Date().toISOString();
    setDiagnostics((prev) =>
      prev.map((item) => {
        if (item.id !== checkId) return item;
        const nextStatus = item.status === 'ok' ? 'failed' : 'ok';
        return {
          ...item,
          status: nextStatus,
          detail: nextStatus === 'failed'
            ? 'Simulated fault injected for previewing degraded health states.'
            : 'Simulated check restored to passing baseline.',
          checkedAt: nowIso,
        };
      }),
    );
  }, []);

  const exportDiagnosticsReport = useCallback(async () => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner accounts can export diagnostics.');
      return false;
    }
    if (!backendConnected) {
      notify('info', 'Offline preview', 'Connect to the backend to download the redacted diagnostics report.');
      return false;
    }
    const res = await apiDownloadFile('/api/server/diagnostics/export', 'ncraft-diagnostics.json');
    if (!res.ok) {
      notify('error', 'Diagnostics export failed', res.error);
      return false;
    }
    notify('success', 'Diagnostics exported', `Downloaded ${res.fileName}.`);
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const downloadSnapshotArchive = useCallback(async (snapshotId: string) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner accounts can download snapshot archives.');
      return false;
    }
    if (!backendConnected) {
      notify('info', 'Offline preview', 'Connect to the backend to download real snapshot zip archives.');
      return false;
    }
    const res = await apiDownloadFile(
      `/api/server/snapshots/${encodeURIComponent(snapshotId)}/download`,
      `${snapshotId}.zip`,
    );
    if (!res.ok) {
      notify('error', 'Snapshot download failed', res.error);
      return false;
    }
    notify('success', 'Snapshot downloaded', `Saved ${res.fileName}.`);
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const updateSnapshotSettings = useCallback((next: Partial<SnapshotSettings>) => {
    setSnapshotSettings((prev) => {
      const merged = { ...prev, ...next };
      if (backendConnected && capabilities.canAdmin) {
        void apiRequest('/api/server/snapshots/settings', {
          method: 'PUT',
          body: {
            enabled: merged.enabled,
            intervalHours: merged.intervalHours,
            retentionPerWorld: merged.retentionPerWorld,
            maxStorageBytes: merged.maxStorageBytes,
            backupBeforeStop: merged.backupBeforeStop,
          },
        }).then((res) => {
          if (!res.ok) {
            notify('error', 'Snapshot settings failed', res.error);
            void refreshBackendState();
          } else {
            notify('success', 'Snapshot settings saved', 'Schedule & backup policy updated on backend.');
          }
        });
      }
      return merged;
    });
  }, [backendConnected, capabilities.canAdmin, notify, refreshBackendState]);

  const updateRecoverySettings = useCallback((next: Partial<RecoverySettings>) => {
    setRecoverySettings((prev) => {
      const merged = { ...prev, ...next };
      if (backendConnected && capabilities.canAdmin) {
        void apiRequest('/api/server/recovery/settings', {
          method: 'PUT',
          body: {
            restartAfterCrash: merged.restartAfterCrash,
            startAfterPanelRestart: merged.startAfterPanelRestart,
            maxAttempts: merged.maxAttempts,
            delaySeconds: merged.delaySeconds,
          },
        }).then((res) => {
          if (!res.ok) {
            notify('error', 'Recovery settings failed', res.error);
            void refreshBackendState();
          } else {
            notify('success', 'Recovery policy saved', 'Crash supervisor updated.');
          }
        });
      }
      return merged;
    });
  }, [backendConnected, capabilities.canAdmin, notify, refreshBackendState]);

  const updateRestartSettings = useCallback((next: Partial<ScheduledRestartSettings>) => {
    setRestartSettings((prev) => {
      const merged = { ...prev, ...next };
      if (backendConnected && capabilities.canAdmin) {
        void apiRequest<{ restartRequired?: boolean; readbackWarning?: string | null }>('/api/server/settings/runtime', {
          method: 'PUT',
          body: {
            restartEnabled: merged.enabled,
            restartTime: merged.time,
            restartTimeZone: merged.timeZone,
            restartWarningMinutes: merged.warningMinutes,
          },
        }).then((res) => {
          if (!res.ok) {
            notify('error', 'Restart schedule failed', res.error);
            void refreshBackendState();
          } else {
            notify(
              'success',
              'Restart policy saved',
              res.data.restartRequired
                ? 'Saved to host settings. Restart the panel service for schedule changes to take effect.'
                : 'Daily maintenance schedule is up to date.',
            );
          }
        });
      }
      return merged;
    });
  }, [backendConnected, capabilities.canAdmin, notify, refreshBackendState]);

  const updateMonitoringSettings = useCallback((next: Partial<MonitoringSettings>) => {
    setMonitoringSettings((prev) => {
      const merged = { ...prev, ...next };
      if (backendConnected && capabilities.canAdmin) {
        void apiRequest('/api/server/monitoring/settings', {
          method: 'PUT',
          body: {
            lowDiskBytes: Math.round(merged.lowDiskGiB * GIB),
            highCpuPercent: merged.highCpuPercent,
            highMemoryBytes: Math.round(merged.highMemoryGiB * GIB),
          },
        }).then((res) => {
          if (!res.ok) {
            notify('error', 'Monitoring settings failed', res.error);
            void refreshBackendState();
          } else {
            notify('success', 'Alert thresholds saved', 'Monitoring watcher updated.');
          }
        });
      }
      return merged;
    });
  }, [backendConnected, capabilities.canAdmin, notify, refreshBackendState]);

  const updateWelcomeMessage = useCallback(async (next: Partial<WelcomeMessageSettings>): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Operator required', 'Operator role or higher is required to edit the welcome message.');
      return false;
    }
    const merged: WelcomeMessageSettings = {
      ...welcomeMessage,
      ...next,
    };
    if (merged.enabled && !merged.message.trim()) {
      notify('error', 'Welcome message required', 'Enter a welcome message before enabling it.');
      return false;
    }
    setWelcomeMessage(merged);
    if (backendConnected) {
      const res = await apiRequest<{ saved?: boolean; welcomeMessage?: WelcomeMessageSettings }>('/api/server/welcome-message', {
        method: 'PUT',
        body: {
          enabled: merged.enabled,
          message: merged.message,
          delivery: merged.delivery,
        },
      });
      if (!res.ok) {
        notify('error', 'Welcome message failed', res.error);
        await refreshBackendState();
        return false;
      }
      if (res.data.welcomeMessage) {
        setWelcomeMessage(res.data.welcomeMessage);
      }
      notify(
        'success',
        merged.enabled ? 'Welcome message active' : 'Welcome message saved',
        merged.enabled
          ? 'New players joining the server will receive this greeting automatically.'
          : 'Welcome message saved (currently disabled).',
      );
      return true;
    }
    recordActivity(
      'deploy',
      'Updated join welcome message',
      merged.enabled ? `Enabled (${merged.delivery})` : 'Disabled welcome greeting',
    );
    notify(
      'success',
      merged.enabled ? 'Welcome message active' : 'Welcome message saved',
      merged.enabled ? 'Players will see this greeting upon joining.' : 'Welcome message saved (disabled).',
    );
    return true;
  }, [backendConnected, capabilities.canOperate, notify, recordActivity, refreshBackendState, welcomeMessage]);

  const testWelcomeMessage = useCallback(async (draft?: Partial<WelcomeMessageSettings>): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Operator required', 'Operator role or higher is required.');
      return false;
    }
    if (serverStatus !== 'running') {
      notify('warning', 'Server offline', 'Start the Bedrock server first to test the welcome message in chat.');
      return false;
    }
    const candidate = { ...welcomeMessage, ...draft };
    if (!candidate.message.trim()) {
      notify('error', 'Empty message', 'Enter a welcome message before testing.');
      return false;
    }
    if (backendConnected) {
      const onlineTarget = players.find((p) => p.online)?.name;
      const res = await apiRequest<{ ok?: boolean }>('/api/server/welcome-message/test', {
        method: 'POST',
        body: {
          message: candidate.message,
          delivery: candidate.delivery,
          ...(onlineTarget ? { playerName: onlineTarget } : {}),
        },
      });
      if (!res.ok) {
        notify('error', 'Test send failed', res.error);
        return false;
      }
      notify('success', 'Test welcome sent', 'Sent preview greeting to live Bedrock chat.');
      return true;
    }
    const preview = candidate.message
      .replace(/\{player\}/gi, players.find((p) => p.online)?.name ?? 'Steve')
      .replace(/\{server\}/gi, activeConfig.serverName || 'Nebula Craft')
      .replace(/\{world\}/gi, activeConfig.levelName || 'Bedrock World')
      .replace(/\{online\}/gi, String(players.filter((p) => p.online).length))
      .replace(/\{maxPlayers\}/gi, String(activeConfig.maxPlayers || 10));
    pushLog('CONSOLE', `> tellraw @a ${JSON.stringify({ rawtext: [{ text: preview }] })}`, 'exec');
    notify('success', 'Test welcome logged', preview);
    return true;
  }, [activeConfig.levelName, activeConfig.maxPlayers, activeConfig.serverName, backendConnected, capabilities.canOperate, notify, players, pushLog, serverStatus, welcomeMessage]);

  const updateGamerules = useCallback(async (patch: Partial<Record<BedrockGameruleKey, boolean>>): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Operator required', 'Operator role or higher is required to update Bedrock gamerules.');
      return false;
    }
    const entries = Object.entries(patch) as Array<[BedrockGameruleKey, boolean]>;
    if (entries.length === 0) return false;

    setGamerules((prev) => {
      const nextRules = { ...prev.rules };
      const nextOverrides = { ...prev.overrides };
      for (const [key, val] of entries) {
        nextRules[key] = val;
        nextOverrides[key] = val;
      }
      return {
        rules: nextRules,
        overrides: nextOverrides,
        overriddenKeys: Object.keys(nextOverrides) as BedrockGameruleKey[],
        updatedAt: new Date().toISOString(),
      };
    });

    if (backendConnected) {
      const res = await apiRequest<{
        saved?: boolean;
        gamerules?: GamerulesSnapshot;
        appliedLive?: boolean;
        appliedKeys?: BedrockGameruleKey[];
      }>('/api/server/gamerules', {
        method: 'PUT',
        body: { rules: patch },
      });
      if (!res.ok) {
        notify('error', 'Gamerule update failed', res.error);
        await refreshBackendState();
        return false;
      }
      if (res.data.gamerules) {
        setGamerules(res.data.gamerules);
      }
      const label = entries.length === 1 ? `${entries[0]![0]} = ${entries[0]![1]}` : `${entries.length} rules updated`;
      notify(
        'success',
        res.data.appliedLive ? 'Gamerule applied live' : 'Gamerule saved',
        res.data.appliedLive ? `${label} dispatched to running Bedrock server.` : `${label} will apply automatically on next server start.`,
      );
      return true;
    }

    for (const [key, val] of entries) {
      if (serverStatus === 'running') {
        pushLog('CONSOLE', `> gamerule ${key} ${val ? 'true' : 'false'}`, 'exec');
        pushLog('BDS', `Game rule ${key} has been updated to ${val ? 'true' : 'false'}`, 'success');
      }
    }
    recordActivity('worlds', 'Updated gamerules', entries.map(([k, v]) => `${k}=${v}`).join(', '));
    notify(
      'success',
      serverStatus === 'running' ? 'Gamerule applied live' : 'Gamerule saved',
      serverStatus === 'running' ? 'Dispatched to simulated Bedrock server.' : 'Will apply when server boots.',
    );
    return true;
  }, [backendConnected, capabilities.canOperate, notify, pushLog, recordActivity, refreshBackendState, serverStatus]);

  const syncGamerulesFromServer = useCallback(async (): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Operator required', 'Operator role or higher is required.');
      return false;
    }
    if (serverStatus !== 'running') {
      notify('warning', 'Server offline', 'Start the Bedrock server first to read live gamerules.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{
        synced?: boolean;
        gamerules?: GamerulesSnapshot;
        syncedKeys?: BedrockGameruleKey[];
      }>('/api/server/gamerules/sync', { method: 'POST' });
      if (!res.ok) {
        notify('error', 'Gamerule sync failed', res.error);
        return false;
      }
      if (res.data.gamerules) {
        setGamerules(res.data.gamerules);
      }
      notify('success', 'Gamerules synced', `Read ${res.data.syncedKeys?.length ?? 0} live gamerules from Bedrock.`);
      return true;
    }
    pushLog('CONSOLE', '> gamerule', 'exec');
    notify('success', 'Gamerules synced', 'Matched live simulated world state.');
    return true;
  }, [backendConnected, capabilities.canOperate, notify, pushLog, serverStatus]);

  // Operations actions
  const runNetworkProbe = useCallback((source: 'tunnel' | 'local' | 'external' = 'tunnel') => {
    if (networkProbeRunning) return;
    setNetworkProbeRunning(true);
    if (backendConnected) {
      void apiRequest<NetworkProbeResult>(`/api/server/network-check?source=${encodeURIComponent(source)}`, {
        method: 'GET',
      }).then((res) => {
        setNetworkProbeRunning(false);
        if (!res.ok) {
          notify('error', 'Probe failed', res.error);
          return;
        }
        const probe = res.data;
        if (probe && typeof probe.status === 'string') {
          setLastProbe(probe);
          notify(
            probe.status === 'reachable' ? 'success' : 'warning',
            probe.status === 'reachable'
              ? (source === 'external' ? 'External probe succeeded' : 'UDP probe succeeded')
              : 'Probe result',
            probe.message,
          );
        }
      });
      return;
    }
    scheduleTimeout(() => {
      const nowIso = new Date().toISOString();
      if (serverStatus !== 'running') {
        setLastProbe({
          status: 'server-stopped',
          source: 'local',
          target: '127.0.0.1:19132',
          latencyMs: null,
          serverName: null,
          checkedAt: nowIso,
          message: 'Simulated Bedrock server is stopped — UDP port 19132 not listening.',
        });
        setNetworkProbeRunning(false);
        notify('warning', 'Probe skipped', 'Start the simulated server first to ping UDP 19132.');
        return;
      }
      const latency = Math.round(14 + Math.random() * 14);
      setLastProbe({
        status: 'reachable',
        source,
        target: source === 'local' ? '127.0.0.1:19132' : (tunnel.address ?? '127.0.0.1:19132'),
        latencyMs: latency,
        serverName: activeConfig.serverName,
        checkedAt: nowIso,
        message: `Simulated Unconnected Pong OK in ${latency} ms.`,
      });
      setNetworkProbeRunning(false);
      recordActivity('network', 'Ran UDP network probe', `Verified ${tunnel.address ?? '127.0.0.1:19132'} in ${latency} ms.`);
      notify('success', 'UDP probe succeeded', `Simulated pong latency: ${latency} ms.`);
    }, 340);
  }, [activeConfig.serverName, backendConnected, networkProbeRunning, notify, recordActivity, scheduleTimeout, serverStatus, tunnel.address]);

  const retryPortwarpSetup = useCallback(async () => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher required.');
      return;
    }
    if (!backendConnected) {
      notify('info', 'CLI setup required', 'Run ./scripts/install-portwarp.sh on your Linux host, then connect the panel.');
      return;
    }
    setPortwarpRetrying(true);
    try {
      const res = await apiRequest<{
        accepted?: boolean;
        portwarp?: { status?: string; error?: string | null; address?: string | null };
      }>('/api/server/portwarp/retry', { method: 'POST', body: {} });
      if (!res.ok) {
        notify('error', 'Portwarp retry failed', res.error);
        return;
      }
      await refreshBackendState();
      const status = res.data.portwarp?.status ?? 'unknown';
      const detail = res.data.portwarp?.error ?? undefined;
      if (status === 'client_missing' || status === 'tunnel_missing' || status === 'tunnel_misconfigured' || status === 'failed') {
        notify(
          'warning',
          'Portwarp not ready',
          detail ?? 'Install pwrp via ./scripts/install-portwarp.sh on your Linux host, then retry.',
        );
      } else if (status === 'authentication_required' || status === 'awaiting_approval') {
        notify(
          'info',
          'Browser approval required',
          detail ?? 'Open the Portwarp approval link in Network Management to finish linking.',
        );
      } else if (status === 'running') {
        notify(
          'success',
          'Portwarp connected',
          res.data.portwarp?.address ? `Tunnel active at ${res.data.portwarp.address}` : 'UDP relay is online.',
        );
      } else {
        notify(
          'info',
          'Portwarp status checked',
          detail ?? `Current tunnel status: ${status.replace(/_/g, ' ')}.`,
        );
      }
    } finally {
      setPortwarpRetrying(false);
    }
  }, [backendConnected, capabilities.canOperate, notify, refreshBackendState]);

  const startPlayitSetup = useCallback(async () => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher required.');
      return;
    }
    if (!backendConnected) {
      notify('info', 'CLI setup required', 'Configure TUNNEL_PROVIDER=playit on your host to start the Playit claim flow.');
      return;
    }
    const res = await apiRequest('/api/server/playit/setup', { method: 'POST', body: {} });
    if (!res.ok) {
      notify('error', 'Playit setup failed', res.error);
      return;
    }
    notify('success', 'Playit claim initiated', 'Open the claim URL below to link your agent.');
    await refreshBackendState();
  }, [backendConnected, capabilities.canOperate, notify, refreshBackendState]);

  const switchTunnelProvider = useCallback((provider: TunnelProvider) => {
    if (!capabilities.canOperate) return;
    if (backendConnected) {
      notify(
        'info',
        'Provider managed in CLI',
        `To switch to ${provider}, run: node scripts/env-manager.mjs set TUNNEL_PROVIDER ${provider} and restart the panel.`,
      );
      return;
    }
    const addressMap: Record<TunnelProvider, string> = {
      portwarp: 'play.nebula-demo.net:19132',
      localtonet: 'eu-1.localtonet-demo.net:41932',
      playit: 'nebula-realm.at.joinmc-demo.link:19132',
    };
    setTunnel({
      ...DEFAULT_TUNNEL,
      provider,
      status: 'running',
      address: addressMap[provider],
      lastCheckedAt: new Date().toISOString(),
      note: `Simulated ${provider.toUpperCase()} UDP relay configuration.`,
    });
    recordActivity('network', `Switched tunnel provider`, `Selected ${provider} (${addressMap[provider]}).`);
    notify('success', 'Tunnel provider updated', `Now previewing ${provider}.`);
  }, [backendConnected, capabilities.canOperate, notify, recordActivity]);

  const createSnapshot = useCallback((worldId: string, reason: SnapshotReason = 'manual') => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher required.');
      return;
    }
    if (backendConnected) {
      setSnapshotCreating(true);
      void apiRequest(`/api/server/worlds/${encodeURIComponent(worldId)}/snapshots`, {
        method: 'POST',
        body: { reason },
      }).then((res) => {
        setSnapshotCreating(false);
        if (!res.ok) notify('error', 'Snapshot failed', res.error);
        else {
          notify('success', 'Snapshot created', 'Saved to n-craft snapshot archive.');
          void refreshBackendState();
        }
      });
      return;
    }
    const world = worlds.find((w) => w.id === worldId) ?? activeWorld;
    if (!world) return;

    const finalizeSnapshot = () => {
      const nowIso = new Date().toISOString();
      const snap: WorldSnapshot = {
        id: `snap-${nowIso.slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 8999)}`,
        worldId: world.id,
        worldName: world.name,
        createdAt: nowIso,
        reason,
        sizeBytes: Math.round(world.sizeBytes * 0.82),
        checksumShort: Math.random().toString(16).slice(2, 10),
      };
      setSnapshots((prev) => [snap, ...prev]);
      setWorlds((prev) => prev.map((w) => (w.id === world.id ? { ...w, backupCount: w.backupCount + 1 } : w)));
      pushLog('SNAPSHOT', `Simulated ${serverStatus === 'running' ? 'online save hold/query/resume' : 'offline'} snapshot "${snap.id}" created.`, 'success');
      recordActivity('snapshots', 'Created world snapshot', `Archived "${world.name}" (${snap.id}).`);
      notify('success', 'Snapshot created (Simulated)', `${world.name} archived.`);
    };

    if (reason === 'manual') {
      if (snapshotCreating) return;
      setSnapshotCreating(true);
      scheduleTimeout(() => {
        finalizeSnapshot();
        setSnapshotCreating(false);
      }, 460);
      return;
    }

    finalizeSnapshot();
  }, [activeWorld, backendConnected, capabilities.canOperate, notify, pushLog, recordActivity, scheduleTimeout, serverStatus, snapshotCreating, worlds]);

  const restoreSnapshot = useCallback((snapshotId: string) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can restore snapshots.');
      return;
    }
    if (backendConnected) {
      void apiRequest(`/api/server/snapshots/${encodeURIComponent(snapshotId)}/restore`, {
        method: 'POST',
        body: { confirm: 'RESTORE_WORLD_SNAPSHOT' },
      }).then((res) => {
        if (!res.ok) notify('warning', 'Restore blocked', res.error);
        else {
          notify('success', 'Snapshot restored', 'Safety backup created prior to rollback.');
          void refreshBackendState();
        }
      });
      return;
    }
    if (serverStatus === 'running') {
      notify('warning', 'Stop server first', 'Restoring a snapshot requires Bedrock to be stopped.');
      return;
    }
    const target = snapshots.find((s) => s.id === snapshotId);
    if (!target) return;
    createSnapshot(target.worldId, 'before-restore');
    recordActivity('snapshots', 'Restored snapshot (Simulated)', `Restored "${target.worldName}" from ${target.id} after safety snapshot.`);
    notify('success', 'Snapshot restored (Simulated)', `"${target.worldName}" rolled back with safety backup.`);
  }, [backendConnected, capabilities.canAdmin, createSnapshot, notify, recordActivity, refreshBackendState, serverStatus, snapshots]);

  const deleteSnapshot = useCallback((snapshotId: string) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can delete snapshots.');
      return;
    }
    if (backendConnected) {
      void apiRequest(`/api/server/snapshots/${encodeURIComponent(snapshotId)}`, { method: 'DELETE' }).then((res) => {
        if (!res.ok) notify('error', 'Delete failed', res.error);
        else {
          notify('info', 'Snapshot deleted', snapshotId);
          void refreshBackendState();
        }
      });
      return;
    }
    setSnapshots((prev) => prev.filter((s) => s.id !== snapshotId));
    recordActivity('snapshots', 'Deleted snapshot', `Removed archive ${snapshotId} from simulated storage.`);
    notify('info', 'Snapshot deleted', snapshotId);
  }, [backendConnected, capabilities.canAdmin, notify, recordActivity]);

  const simulateCrashRecovery = useCallback(() => {
    if (!capabilities.canOperate) return;
    if (backendConnected) {
      notify('info', 'Real recovery active', 'n-craft BedrockRecoveryManager automatically restarts unexpected exits on Linux hosts.');
      return;
    }
    setServerStatus('failed');
    setRecoveryState({ phase: 'waiting', attempts: 1, lastError: 'Simulated SIGABRT exit code 134' });
    pushLog('RECOVERY', 'Simulated unexpected Bedrock exit detected (code 134).', 'error');
    if (recoverySettings.restartAfterCrash) {
      notify('warning', 'Crash simulated', 'Recovery backoff initiated — auto-restarting in 1.5s.');
      scheduleTimeout(() => {
        setRecoveryState({ phase: 'starting', attempts: 1, lastError: null });
        setServerStatus('running');
        updateUptimeBase(1);
        pushLog('RECOVERY', 'Simulated crash recovery succeeded on attempt 1.', 'success');
        recordActivity('lifecycle', 'Crash recovery succeeded', 'Simulated auto-restart recovered Bedrock after unexpected exit.');
        scheduleTimeout(() => setRecoveryState({ phase: 'idle', attempts: 0, lastError: null }), 800);
      }, 1500);
    } else {
      notify('error', 'Crash simulated', 'Auto-restart is disabled in Restart Policy.');
    }
  }, [backendConnected, capabilities.canOperate, notify, pushLog, recordActivity, recoverySettings.restartAfterCrash, scheduleTimeout, updateUptimeBase]);

  const togglePlayerOp = useCallback((playerId: string) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can toggle operator status.');
      return;
    }
    if (backendConnected) {
      const target = players.find((p) => p.id === playerId);
      if (target) {
        const command = `${target.isOperator ? 'deop' : 'op'} "${target.name}"`;
        void apiRequest('/api/server/console/command', {
          method: 'POST',
          body: { command },
        }).then((res) => {
          if (!res.ok) notify('error', 'Action failed', res.error);
          else {
            notify('success', `${target.isOperator ? 'De-opped' : 'Opped'} ${target.name}`, 'Command dispatched to server console.');
            void refreshBackendState();
          }
        });
      }
      return;
    }
    setPlayers((prev) =>
      prev.map((p) => {
        if (p.id !== playerId) return p;
        const nextOp = !p.isOperator;
        pushLog('BDS', `${nextOp ? 'Opped' : 'De-opped'}: ${p.name} (simulated)`, 'info');
        recordActivity('security', nextOp ? 'Granted operator' : 'Revoked operator', `${p.name} (${p.xuid})`);
        setPlayerRecords((records) => ({
          ...records,
          events: [{
            id: `pe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: 'op' as const,
            playerId: p.id,
            playerName: p.name,
            summary: `${nextOp ? 'Granted' : 'Revoked'} operator role for ${p.name}.`,
            actor: demoUser,
            timestamp: new Date().toISOString(),
            durationSeconds: null,
          }, ...records.events].slice(0, 250),
        }));
        return { ...p, isOperator: nextOp };
      }),
    );
  }, [backendConnected, capabilities.canAdmin, demoUser, notify, players, pushLog, recordActivity, refreshBackendState]);

  const togglePlayerPresence = useCallback((playerId: string) => {
    if (!capabilities.canOperate) return;
    if (backendConnected) {
      notify('info', 'Live roster', 'Player online presence updates automatically from Bedrock server logs.');
      return;
    }
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    setPlayers((prev) =>
      prev.map((p) => {
        if (p.id !== playerId) return p;
        const baseTotal = p.totalPlaytimeSeconds ?? 0;
        let nextTotal = baseTotal;
        let sessionDuration: number | null = null;
        if (p.online && p.sessionStartedAt) {
          const started = Date.parse(p.sessionStartedAt);
          if (!Number.isNaN(started) && nowMs > started) {
            sessionDuration = Math.floor((nowMs - started) / 1000);
            nextTotal += sessionDuration;
          }
        }
        const wasOnline = p.online;
        const startedAt = p.sessionStartedAt;
        setPlayerRecords((records) => ({
          ...records,
          events: [{
            id: `pe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: (wasOnline ? 'leave' : 'join') as 'leave' | 'join',
            playerId: p.id,
            playerName: p.name,
            summary: wasOnline ? `${p.name} left the server.` : `${p.name} joined the server.`,
            actor: 'server',
            timestamp: nowIso,
            durationSeconds: sessionDuration,
          }, ...records.events].slice(0, 250),
          sessions: wasOnline && startedAt && sessionDuration !== null
            ? [{
                id: `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                playerId: p.id,
                playerName: p.name,
                startedAt,
                endedAt: nowIso,
                durationSeconds: sessionDuration,
              }, ...records.sessions].slice(0, 500)
            : records.sessions,
        }));
        return {
          ...p,
          online: !p.online,
          pingMs: p.online ? null : Math.round(22 + Math.random() * 35),
          lastSeenAt: nowIso,
          sessionStartedAt: p.online ? null : nowIso,
          totalPlaytimeSeconds: nextTotal,
        };
      }),
    );
  }, [backendConnected, capabilities.canOperate, notify]);

  const kickPlayer = useCallback((playerId: string) => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required to kick players.');
      return;
    }
    if (backendConnected) {
      const target = players.find((p) => p.id === playerId);
      if (target) {
        void apiRequest('/api/server/players/kick', {
          method: 'POST',
          body: { name: target.name, reason: 'Removed by moderator' },
        }).then((res) => {
          if (!res.ok) notify('error', 'Kick failed', res.error);
          else notify('warning', `${target.name} kicked`, 'Command sent to server console.');
        });
      }
      return;
    }
    setPlayers((prev) => {
      const target = prev.find((p) => p.id === playerId);
      if (!target || !target.online) return prev;
      pushLog('BDS', `Kicked ${target.name} from ${activeWorld?.name ?? activeConfig.levelName} (simulated)`, 'warn');
      recordActivity('security', 'Kicked player', `${target.name} (${target.xuid}) removed from active session.`);
      notify('warning', `${target.name} kicked`, 'Simulated disconnect sent to Bedrock console.');
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      setPlayerRecords((records) => ({
        ...records,
        events: [{
          id: `pe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          type: 'kick' as const,
          playerId: target.id,
          playerName: target.name,
          summary: `Kicked ${target.name}: Removed by moderator`,
          actor: demoUser,
          timestamp: nowIso,
          durationSeconds: null,
        }, ...records.events].slice(0, 250),
      }));
      return prev.map((p) => {
        if (p.id !== playerId) return p;
        const baseTotal = p.totalPlaytimeSeconds ?? 0;
        const started = p.sessionStartedAt ? Date.parse(p.sessionStartedAt) : Number.NaN;
        const extra = !Number.isNaN(started) && nowMs > started ? Math.floor((nowMs - started) / 1000) : 0;
        return {
          ...p,
          online: false,
          pingMs: null,
          lastSeenAt: nowIso,
          sessionStartedAt: null,
          totalPlaytimeSeconds: baseTotal + extra,
        };
      });
    });
  }, [activeConfig.levelName, activeWorld?.name, backendConnected, capabilities.canOperate, demoUser, notify, players, pushLog, recordActivity]);

  const whisperPlayer = useCallback((playerId: string, message: string) => {
    if (!capabilities.canOperate) {
      notify('error', 'Read-only role', 'Viewer role cannot send whispers.');
      return;
    }
    const clean = message.trim();
    if (!clean) return;
    const target = players.find((p) => p.id === playerId);
    if (!target) return;
    if (backendConnected) {
      void apiRequest('/api/server/players/whisper', {
        method: 'POST',
        body: { name: target.name, message: clean },
      }).then((res) => {
        if (!res.ok) notify('error', 'Whisper failed', res.error);
        else notify('success', 'Whisper sent', clean);
      });
      return;
    }
    pushLog('EXEC', `> /tell ${target.name} ${clean}`, 'exec');
    pushLog('CHAT', `[Server -> ${target.name}] ${clean}`, 'success');
    recordActivity('lifecycle', 'Sent whisper', `Whispered ${target.name}: "${clean}"`);
    setPlayerRecords((records) => ({
      ...records,
      events: [{
        id: `pe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type: 'whisper' as const,
        playerId: target.id,
        playerName: target.name,
        summary: `Whispered ${target.name}: "${clean.slice(0, 80)}${clean.length > 80 ? '…' : ''}"`,
        actor: demoUser,
        timestamp: new Date().toISOString(),
        durationSeconds: null,
      }, ...records.events].slice(0, 250),
    }));
    notify('success', `Whispered ${target.name}`, clean);
  }, [backendConnected, capabilities.canOperate, demoUser, notify, players, pushLog, recordActivity]);

  const appendDemoPlayerEvent = useCallback((input: {
    type: PlayerLiveEventType;
    playerId: string;
    playerName: string;
    summary: string;
    durationSeconds?: number | null;
  }) => {
    const ev: PlayerLiveEvent = {
      id: `pe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: input.type,
      playerId: input.playerId,
      playerName: input.playerName,
      summary: input.summary,
      actor: demoUser,
      timestamp: new Date().toISOString(),
      durationSeconds: input.durationSeconds ?? null,
    };
    setPlayerRecords((prev) => ({
      ...prev,
      events: [ev, ...prev.events].slice(0, 250),
    }));
  }, [demoUser]);

  const runPlayerAction = useCallback(async (playerId: string, payload: PlayerActionPayload): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required.');
      return false;
    }
    if (serverStatus !== 'running') {
      notify('warning', 'Server offline', 'Start the Bedrock server first to run live player actions.');
      return false;
    }
    const target = players.find((p) => p.id === playerId);
    if (!target) return false;

    const actionLabel = payload.action === 'gamemode'
      ? `Set ${target.name} to ${payload.gamemode}`
      : payload.action === 'heal'
        ? `Healed & fed ${target.name}`
        : payload.action === 'clear-effects'
          ? `Cleared effects on ${target.name}`
          : payload.action === 'effect'
            ? `Applied ${payload.effect.replace(/_/g, ' ')} (lvl ${(payload.amplifier ?? 0) + 1}, ${payload.durationSeconds ?? 120}s) to ${target.name}`
            : payload.action === 'give-xp'
              ? `Gave ${payload.levels ?? 5} XP levels to ${target.name}`
              : payload.action === 'tp-spawn'
                ? `Teleported ${target.name} to spawn`
                : payload.action === 'tp-coords'
                  ? `Teleported ${target.name} to ${payload.x}, ${payload.y}, ${payload.z}`
                  : payload.action === 'kill'
                    ? `Killed ${target.name}`
                    : payload.action === 'clear-inventory'
                      ? `Cleared inventory of ${target.name}`
                      : payload.action === 'give'
                        ? `Gave ${payload.amount ?? 1}x ${payload.item} to ${target.name}`
                        : `Teleported ${target.name} to ${payload.targetName}`;

    if (backendConnected) {
      const res = await apiRequest<{ ok?: boolean }>('/api/server/players/action', {
        method: 'POST',
        body: {
          name: target.name,
          ...payload,
        },
      });
      if (!res.ok) {
        notify('error', 'Player action failed', res.error);
        return false;
      }
      if (payload.action === 'effect' || payload.action === 'gamemode' || payload.action === 'tp-coords' || payload.action === 'tp-player') {
        const undoEntry: PlayerUndoEntry = payload.action === 'effect'
          ? { playerName: target.name, label: `Clear ${payload.effect.replace(/_/g, ' ')}`, restorePayload: { action: 'clear-effects' }, timestamp: new Date().toISOString() }
          : payload.action === 'gamemode'
            ? { playerName: target.name, label: 'Restore Survival mode', restorePayload: { action: 'gamemode', gamemode: 'survival' }, timestamp: new Date().toISOString() }
            : { playerName: target.name, label: 'Return to Spawn', restorePayload: { action: 'tp-spawn' }, timestamp: new Date().toISOString() };
        setPlayerUndoByName((prev) => ({ ...prev, [target.name.toLowerCase()]: undoEntry }));
      }
      notify('success', 'Action dispatched', actionLabel);
      return true;
    }

    if (payload.action === 'gamemode') {
      pushLog('EXEC', `> gamemode ${payload.gamemode} "${target.name}"`, 'exec');
    } else if (payload.action === 'heal') {
      pushLog('EXEC', `> effect "${target.name}" instant_health 1 10 true`, 'exec');
    } else if (payload.action === 'clear-effects') {
      pushLog('EXEC', `> effect "${target.name}" clear`, 'exec');
    } else if (payload.action === 'effect') {
      pushLog('EXEC', `> effect "${target.name}" ${payload.effect} ${payload.durationSeconds ?? 120} ${payload.amplifier ?? 0} true`, 'exec');
    } else if (payload.action === 'tp-spawn') {
      pushLog('EXEC', `> tp "${target.name}" 0 ~ 0`, 'exec');
    } else if (payload.action === 'tp-coords') {
      pushLog('EXEC', `> tp "${target.name}" ${payload.x} ${payload.y} ${payload.z}`, 'exec');
    } else if (payload.action === 'tp-player') {
      pushLog('EXEC', `> tp "${target.name}" "${payload.targetName}"`, 'exec');
    } else if (payload.action === 'give-xp') {
      pushLog('EXEC', `> xp ${payload.levels ?? 5}L "${target.name}"`, 'exec');
    } else if (payload.action === 'give') {
      pushLog('EXEC', `> give "${target.name}" ${payload.item} ${payload.amount ?? 1}`, 'exec');
    } else if (payload.action === 'kill') {
      pushLog('EXEC', `> kill "${target.name}"`, 'exec');
    } else if (payload.action === 'clear-inventory') {
      pushLog('EXEC', `> clear "${target.name}"`, 'exec');
    }
    if (payload.action === 'effect' || payload.action === 'gamemode' || payload.action === 'tp-coords' || payload.action === 'tp-player') {
      const undoEntry: PlayerUndoEntry = payload.action === 'effect'
        ? { playerName: target.name, label: `Clear ${payload.effect.replace(/_/g, ' ')}`, restorePayload: { action: 'clear-effects' }, timestamp: new Date().toISOString() }
        : payload.action === 'gamemode'
          ? { playerName: target.name, label: 'Restore Survival mode', restorePayload: { action: 'gamemode', gamemode: 'survival' }, timestamp: new Date().toISOString() }
          : { playerName: target.name, label: 'Return to Spawn', restorePayload: { action: 'tp-spawn' }, timestamp: new Date().toISOString() };
      setPlayerUndoByName((prev) => ({ ...prev, [target.name.toLowerCase()]: undoEntry }));
    }
    notify('success', 'Action dispatched', actionLabel);
    recordActivity('lifecycle', 'Player quick action', actionLabel);
    appendDemoPlayerEvent({
      type: 'preset',
      playerId: target.id,
      playerName: target.name,
      summary: actionLabel,
    });
    return true;
  }, [appendDemoPlayerEvent, backendConnected, capabilities.canOperate, notify, players, pushLog, recordActivity, serverStatus]);

  const issuePlayerWarning = useCallback(async (params: {
    playerId: string;
    playerName: string;
    reason: string;
    severity: PlayerWarningSeverity;
    notifyInGame: boolean;
  }): Promise<{ ok: boolean; error?: string }> => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required.');
      return { ok: false, error: 'Operator role required.' };
    }
    const cleanReason = params.reason.trim();
    if (!cleanReason) return { ok: false, error: 'Enter a reason first.' };

    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>('/api/server/players/warnings', {
        method: 'POST',
        body: {
          playerId: params.playerId,
          playerName: params.playerName,
          reason: cleanReason,
          severity: params.severity,
          notifyInGame: params.notifyInGame,
        },
      });
      if (!res.ok) {
        notify('error', 'Could not save warning', res.error);
        return { ok: false, error: res.error };
      }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('warning', params.severity === 'strike' ? 'Strike issued' : 'Warning logged', `${params.playerName}: ${cleanReason}`);
      return { ok: true };
    }

    const now = new Date().toISOString();
    const record = {
      id: `warn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      caseNumber: playerRecords.nextCaseNumber,
      playerId: params.playerId,
      playerName: params.playerName,
      reason: cleanReason,
      severity: params.severity,
      active: true,
      createdBy: demoUser,
      createdAt: now,
      resolvedAt: null,
      resolvedBy: null,
      notifiedInGame: Boolean(params.notifyInGame && serverStatus === 'running'),
    };
    if (record.notifiedInGame) {
      pushLog('EXEC', `> tell "${params.playerName}" [${params.severity.toUpperCase()}] ${cleanReason}`, 'exec');
    }
    setPlayerRecords((prev) => ({
      ...prev,
      nextCaseNumber: Math.max(prev.nextCaseNumber, (record.caseNumber ?? 1000) + 1),
      warnings: [{ ...record, caseNumber: prev.nextCaseNumber }, ...prev.warnings],
    }));
    appendDemoPlayerEvent({
      type: params.severity,
      playerId: params.playerId,
      playerName: params.playerName,
      summary: `${params.severity === 'strike' ? 'Strike' : 'Warning'} issued: ${cleanReason}`,
    });
    recordActivity('security', params.severity === 'strike' ? 'Issued strike' : 'Issued warning', `${params.playerName}: ${cleanReason}`);
    notify('warning', params.severity === 'strike' ? 'Strike issued' : 'Warning logged', `${params.playerName}: ${cleanReason}`);
    return { ok: true };
  }, [appendDemoPlayerEvent, backendConnected, capabilities.canOperate, demoUser, notify, playerRecords.nextCaseNumber, pushLog, recordActivity, serverStatus]);

  const togglePlayerWarningActive = useCallback(async (warningId: string, active: boolean) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can resolve or reopen warnings.');
      return;
    }
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>(`/api/server/players/warnings/${encodeURIComponent(warningId)}`, {
        method: 'PATCH',
        body: { active },
      });
      if (!res.ok) {
        notify('error', 'Update failed', res.error);
        return;
      }
      if (res.data.records) setPlayerRecords(res.data.records);
      notify('success', active ? 'Record reopened' : 'Record resolved', 'Player moderation history updated.');
      return;
    }
    const now = new Date().toISOString();
    setPlayerRecords((prev) => {
      const target = prev.warnings.find((w) => w.id === warningId);
      if (!target) return prev;
      appendDemoPlayerEvent({
        type: target.severity,
        playerId: target.playerId,
        playerName: target.playerName,
        summary: `${active ? 'Reopened' : 'Resolved'} ${target.severity}: ${target.reason}`,
      });
      return {
        ...prev,
        warnings: prev.warnings.map((w) => w.id === warningId
          ? { ...w, active, resolvedAt: active ? null : now, resolvedBy: active ? null : demoUser }
          : w),
      };
    });
    notify('success', active ? 'Record reopened' : 'Record resolved', 'Moderation history updated.');
  }, [appendDemoPlayerEvent, backendConnected, capabilities.canAdmin, demoUser, notify]);

  const deletePlayerWarning = useCallback(async (warningId: string) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can delete warnings.');
      return;
    }
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>(`/api/server/players/warnings/${encodeURIComponent(warningId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        notify('error', 'Delete failed', res.error);
        return;
      }
      if (res.data.records) setPlayerRecords(res.data.records);
      notify('info', 'Record deleted', 'Removed from player history.');
      return;
    }
    setPlayerRecords((prev) => ({
      ...prev,
      warnings: prev.warnings.filter((w) => w.id !== warningId),
    }));
    notify('info', 'Record deleted', 'Removed from player history.');
  }, [backendConnected, capabilities.canAdmin, notify]);

  const addPlayerNote = useCallback(async (params: {
    playerId: string;
    playerName: string;
    content: string;
    pinned?: boolean;
  }): Promise<{ ok: boolean; error?: string }> => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required.');
      return { ok: false, error: 'Operator role required.' };
    }
    const clean = params.content.trim();
    if (!clean) return { ok: false, error: 'Enter a note before saving.' };
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>('/api/server/players/notes', {
        method: 'POST',
        body: {
          playerId: params.playerId,
          playerName: params.playerName,
          content: clean,
          pinned: Boolean(params.pinned),
        },
      });
      if (!res.ok) {
        notify('error', 'Could not save note', res.error);
        return { ok: false, error: res.error };
      }
      if (res.data.records) setPlayerRecords(res.data.records);
      notify('success', 'Note saved', `Added staff note for ${params.playerName}.`);
      return { ok: true };
    }
    const note = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      playerId: params.playerId,
      playerName: params.playerName,
      content: clean,
      author: demoUser,
      createdAt: new Date().toISOString(),
      pinned: Boolean(params.pinned),
    };
    setPlayerRecords((prev) => ({
      ...prev,
      notes: [note, ...prev.notes],
    }));
    appendDemoPlayerEvent({
      type: 'note',
      playerId: params.playerId,
      playerName: params.playerName,
      summary: `Staff note added: ${clean.slice(0, 80)}${clean.length > 80 ? '…' : ''}`,
    });
    notify('success', 'Note saved', `Added staff note for ${params.playerName}.`);
    return { ok: true };
  }, [appendDemoPlayerEvent, backendConnected, capabilities.canOperate, demoUser, notify]);

  const togglePlayerNotePin = useCallback(async (noteId: string) => {
    if (!capabilities.canOperate) return;
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>(`/api/server/players/notes/${encodeURIComponent(noteId)}`, {
        method: 'PATCH',
      });
      if (res.ok && res.data.records) setPlayerRecords(res.data.records);
      return;
    }
    setPlayerRecords((prev) => ({
      ...prev,
      notes: prev.notes.map((n) => (n.id === noteId ? { ...n, pinned: !n.pinned } : n)),
    }));
  }, [backendConnected, capabilities.canOperate]);

  const deletePlayerNote = useCallback(async (noteId: string) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can delete staff notes.');
      return;
    }
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>(`/api/server/players/notes/${encodeURIComponent(noteId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        notify('error', 'Delete failed', res.error);
        return;
      }
      if (res.data.records) setPlayerRecords(res.data.records);
      notify('info', 'Note deleted', 'Removed staff note.');
      return;
    }
    setPlayerRecords((prev) => ({
      ...prev,
      notes: prev.notes.filter((n) => n.id !== noteId),
    }));
    notify('info', 'Note deleted', 'Removed staff note.');
  }, [backendConnected, capabilities.canAdmin, notify]);

  const runBulkPlayerAction = useCallback(async (request: BulkPlayerActionRequest): Promise<BulkPlayerActionResult | null> => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required.');
      return null;
    }
    if (request.action === 'allowlist-add' && !capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can bulk-add players to the allowlist.');
      return null;
    }
    if (request.playerNames.length === 0) return null;
    const offlineAllowed = request.action === 'allowlist-add' || request.action === 'warn' || request.action === 'tag-add' || request.action === 'tag-remove';
    if (!offlineAllowed && serverStatus !== 'running') {
      notify('warning', 'Server offline', 'Start the server first to run live bulk actions.');
      return null;
    }

    if (backendConnected) {
      const res = await apiRequest<BulkPlayerActionResult & { records?: PlayerRecordsSnapshot; moderation?: { allowlist?: Array<{ name: string; xuid: string; ignoresPlayerLimit: boolean; addedAt: string }> } }>(
        '/api/server/players/bulk-action',
        { method: 'POST', body: request },
      );
      if (!res.ok) {
        notify('error', 'Bulk action failed', res.error);
        return null;
      }
      if (res.data.records) {
        setPlayerRecords(hydratePlayerRecords(res.data.records));
      }
      if (res.data.moderation?.allowlist) {
        setAllowlistEntries(res.data.moderation.allowlist.map((entry) => ({
          id: `allow-${entry.name.toLowerCase()}`,
          name: entry.name,
          xuid: entry.xuid || '',
          note: entry.ignoresPlayerLimit ? 'Bypasses player limit' : 'Allowed player',
          addedAt: entry.addedAt,
          addedBy: demoUser,
        })));
      }
      notify(
        res.data.failed.length > 0 ? 'warning' : 'success',
        `Bulk ${request.action} complete`,
        `${res.data.succeeded.length}/${res.data.total} players updated${res.data.failed.length ? ` · ${res.data.failed.length} skipped` : ''}.`,
      );
      return res.data;
    }

    const succeeded: string[] = [];
    const failed: Array<{ name: string; error: string }> = [];
    for (const name of request.playerNames) {
      const key = name.toLowerCase();
      if (request.action === 'allowlist-add') {
        const player = players.find((p) => p.name.toLowerCase() === key);
        setAllowlistEntries((prev) => {
          if (prev.some((e) => e.name.toLowerCase() === key)) return prev;
          return [{
            id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name,
            xuid: player?.xuid || '2535400000000000',
            note: 'Added via bulk action',
            addedAt: new Date().toISOString(),
            addedBy: demoUser,
          }, ...prev];
        });
        succeeded.push(name);
      } else if (request.action === 'kick') {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        setPlayers((prev) => prev.map((p) => {
          if (p.name.toLowerCase() !== key || !p.online) return p;
          const started = p.sessionStartedAt ? Date.parse(p.sessionStartedAt) : Number.NaN;
          const extra = !Number.isNaN(started) && nowMs > started ? Math.floor((nowMs - started) / 1000) : 0;
          return { ...p, online: false, pingMs: null, lastSeenAt: nowIso, sessionStartedAt: null, totalPlaytimeSeconds: (p.totalPlaytimeSeconds ?? 0) + extra };
        }));
        pushLog('EXEC', `> kick "${name}" ${request.reason || 'Removed by moderator'}`, 'exec');
        succeeded.push(name);
      } else if (request.action === 'warn') {
        const reason = request.reason?.trim() || 'Bulk moderation warning';
        const nowIso = new Date().toISOString();
        setPlayerRecords((prev) => ({
          ...prev,
          nextCaseNumber: prev.nextCaseNumber + 1,
          warnings: [{
            id: `warn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            caseNumber: prev.nextCaseNumber,
            playerId: players.find((p) => p.name.toLowerCase() === key)?.id ?? name,
            playerName: name,
            reason,
            severity: 'warning',
            active: true,
            createdBy: demoUser,
            createdAt: nowIso,
            resolvedAt: null,
            resolvedBy: null,
            notifiedInGame: serverStatus === 'running',
          }, ...prev.warnings],
        }));
        succeeded.push(name);
      } else if (request.action === 'tag-add' || request.action === 'tag-remove') {
        const cleanTag = sanitizeTagClient(request.tag ?? '');
        if (!cleanTag) {
          failed.push({ name, error: 'Invalid tag.' });
          continue;
        }
        setPlayerRecords((prev) => {
          const current = [...(prev.tags[key] ?? [])];
          const next = request.action === 'tag-add'
            ? (current.some((t) => t.toLowerCase() === cleanTag.toLowerCase()) ? current : [...current, cleanTag].slice(0, 12))
            : current.filter((t) => t.toLowerCase() !== cleanTag.toLowerCase());
          return { ...prev, tags: { ...prev.tags, [key]: next } };
        });
        pushLog('EXEC', `> tag "${name}" ${request.action === 'tag-add' ? 'add' : 'remove'} ${cleanTag}`, 'exec');
        succeeded.push(name);
      } else if (request.action === 'effect') {
        pushLog('EXEC', `> effect "${name}" ${request.effect ?? 'speed'} ${request.durationSeconds ?? 120} ${request.amplifier ?? 0} true`, 'exec');
        succeeded.push(name);
      } else if (request.action === 'give-xp') {
        pushLog('EXEC', `> xp ${request.levels ?? 5}L "${name}"`, 'exec');
        succeeded.push(name);
      } else if (request.action === 'kit') {
        const kit = playerRecords.kits.find((k) => k.id === request.kitId);
        if (!kit) {
          failed.push({ name, error: 'Kit not found.' });
          continue;
        }
        pushLog('EXEC', `> give kit "${kit.name}" -> "${name}" (${kit.items.length} items)`, 'exec');
        succeeded.push(name);
      } else if (request.action === 'title') {
        pushLog('EXEC', `> title "${name}" title ${request.title ?? ''}`, 'exec');
        succeeded.push(name);
      } else {
        pushLog('EXEC', `> bulk ${request.action} "${name}"`, 'exec');
        succeeded.push(name);
      }
    }
    const summary = `Bulk ${request.action}: ${succeeded.length}/${request.playerNames.length} succeeded.`;
    appendDemoPlayerEvent({
      type: 'bulk',
      playerId: 'bulk',
      playerName: `${succeeded.length} players`,
      summary,
    });
    recordActivity('security', 'Bulk player action', summary);
    notify('success', `Bulk ${request.action} complete`, `${succeeded.length}/${request.playerNames.length} players updated.`);
    return { action: request.action, total: request.playerNames.length, succeeded, failed };
  }, [appendDemoPlayerEvent, backendConnected, capabilities.canAdmin, capabilities.canOperate, demoUser, notify, playerRecords.kits, players, pushLog, recordActivity, serverStatus]);

  const focusPlayer = useCallback((playerName: string) => {
    const clean = playerName.trim();
    if (!clean) return;
    setFocusedPlayerName(clean);
    setActiveTab('players');
  }, [setActiveTab]);

  const clearFocusedPlayer = useCallback(() => {
    setFocusedPlayerName(null);
  }, []);

  const undoLastPlayerAction = useCallback(async (playerName: string): Promise<boolean> => {
    const entry = playerUndoByName[playerName.toLowerCase()];
    if (!entry) return false;
    const player = players.find((p) => p.name.toLowerCase() === playerName.toLowerCase());
    if (!player) return false;
    const ok = await runPlayerAction(player.id, entry.restorePayload);
    if (ok) {
      setPlayerUndoByName((prev) => {
        const next = { ...prev };
        delete next[playerName.toLowerCase()];
        return next;
      });
    }
    return ok;
  }, [playerUndoByName, players, runPlayerAction]);

  const sendPlayerMessage = useCallback(async (params: {
    target: string;
    mode: 'title' | 'actionbar' | 'chat';
    title: string;
    subtitle?: string;
  }): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required.');
      return false;
    }
    if (serverStatus !== 'running') {
      notify('warning', 'Server offline', 'Start the Bedrock server first to send live messages.');
      return false;
    }
    const cleanTitle = params.title.trim();
    const cleanSubtitle = (params.subtitle ?? '').trim();
    if (!cleanTitle) {
      notify('warning', 'Message required', 'Enter text before sending.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ ok?: boolean; records?: PlayerRecordsSnapshot }>('/api/server/players/message', {
        method: 'POST',
        body: { target: params.target, mode: params.mode, title: cleanTitle, subtitle: cleanSubtitle },
      });
      if (!res.ok) {
        notify('error', 'Message failed', res.error);
        return false;
      }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('success', 'Message delivered', `Sent ${params.mode} to ${params.target === '@a' ? 'all players' : params.target}.`);
      return true;
    }
    pushLog('EXEC', `> ${params.mode} ${params.target} ${cleanTitle}${cleanSubtitle ? ` / ${cleanSubtitle}` : ''}`, 'exec');
    appendDemoPlayerEvent({
      type: params.mode === 'title' ? 'title' : 'announcement',
      playerId: params.target === '@a' ? 'server' : params.target,
      playerName: params.target === '@a' ? 'Everyone' : params.target,
      summary: `Sent ${params.mode} to ${params.target === '@a' ? 'all players' : params.target}: "${cleanTitle.slice(0, 60)}"`,
    });
    notify('success', 'Message delivered', `Simulated ${params.mode} to ${params.target === '@a' ? 'all players' : params.target}.`);
    return true;
  }, [appendDemoPlayerEvent, backendConnected, capabilities.canOperate, notify, pushLog, serverStatus]);

  const runServerQuickAction = useCallback(async (action: 'heal-all' | 'tp-all-spawn' | 'clear-ground-items' | 'slow-lobby' | 'clear-all-effects'): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required.');
      return false;
    }
    if (serverStatus !== 'running') {
      notify('warning', 'Server offline', 'Start the Bedrock server first to run server-wide actions.');
      return false;
    }
    const labels: Record<typeof action, string> = {
      'heal-all': 'Healed and fed all online players.',
      'tp-all-spawn': 'Summoned all online players to spawn.',
      'clear-ground-items': 'Cleared dropped ground items.',
      'slow-lobby': 'Applied 30s lobby slowness to all players.',
      'clear-all-effects': 'Cleared active effects from all players.',
    };
    if (backendConnected) {
      const res = await apiRequest<{ ok?: boolean; records?: PlayerRecordsSnapshot }>('/api/server/players/server-action', {
        method: 'POST',
        body: { action },
      });
      if (!res.ok) {
        notify('error', 'Server action failed', res.error);
        return false;
      }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('success', 'Server action sent', labels[action]);
      return true;
    }
    pushLog('EXEC', `> server-action ${action}`, 'exec');
    appendDemoPlayerEvent({
      type: 'server-action',
      playerId: 'server',
      playerName: 'Server',
      summary: labels[action],
    });
    notify('success', 'Server action sent', labels[action]);
    return true;
  }, [appendDemoPlayerEvent, backendConnected, capabilities.canOperate, notify, pushLog, serverStatus]);

  const togglePlayerFreeze = useCallback(async (params: {
    playerId: string;
    playerName: string;
    freeze: boolean;
    reason?: string;
    previousGamemode?: 'survival' | 'creative' | 'adventure' | 'spectator' | null;
    returnToSpawn?: boolean;
  }): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ ok?: boolean; records?: PlayerRecordsSnapshot }>('/api/server/players/freeze', {
        method: 'POST',
        body: {
          playerId: params.playerId,
          name: params.playerName,
          freeze: params.freeze,
          reason: params.reason,
          previousGamemode: params.previousGamemode,
          returnToSpawn: params.returnToSpawn,
        },
      });
      if (!res.ok) {
        notify('error', params.freeze ? 'Freeze failed' : 'Release failed', res.error);
        return false;
      }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify(params.freeze ? 'warning' : 'success', params.freeze ? `${params.playerName} frozen` : `${params.playerName} released`, params.freeze ? (params.reason || 'Moved to holding cell.') : 'Normal movement & gamemode restored.');
      return true;
    }
    const key = params.playerName.toLowerCase();
    const jailWp = playerRecords.waypoints.find((w) => w.isJail) ?? playerRecords.waypoints[0] ?? null;
    setPlayerRecords((prev) => {
      const rest = prev.frozen.filter((f) => f.playerName.toLowerCase() !== key);
      return {
        ...prev,
        frozen: params.freeze
          ? [{
              playerId: params.playerId,
              playerName: params.playerName,
              reason: params.reason?.trim() || 'Temporarily held by staff',
              frozenBy: demoUser,
              frozenAt: new Date().toISOString(),
              previousGamemode: params.previousGamemode ?? 'survival',
              waypointId: jailWp?.id ?? null,
            }, ...rest]
          : rest,
      };
    });
    appendDemoPlayerEvent({
      type: params.freeze ? 'freeze' : 'unfreeze',
      playerId: params.playerId,
      playerName: params.playerName,
      summary: params.freeze
        ? `Froze ${params.playerName} in holding: ${params.reason?.trim() || 'Temporarily held by staff'}`
        : `Released ${params.playerName} from holding.`,
    });
    pushLog('EXEC', `> ${params.freeze ? 'freeze' : 'release'} "${params.playerName}"`, 'exec');
    notify(params.freeze ? 'warning' : 'success', params.freeze ? `${params.playerName} frozen` : `${params.playerName} released`, params.freeze ? (params.reason || 'Moved to holding cell.') : 'Normal movement & gamemode restored.');
    return true;
  }, [appendDemoPlayerEvent, backendConnected, capabilities.canOperate, demoUser, notify, playerRecords.waypoints, pushLog]);

  const updatePlayerTag = useCallback(async (playerName: string, tag: string, mode: 'add' | 'remove'): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required.');
      return false;
    }
    const cleanTag = sanitizeTagClient(tag);
    if (!cleanTag) {
      notify('warning', 'Invalid tag', 'Use 1–20 letters, numbers, dashes, or underscores.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ ok?: boolean; records?: PlayerRecordsSnapshot }>('/api/server/players/tags', {
        method: 'POST',
        body: { name: playerName, tag: cleanTag, mode },
      });
      if (!res.ok) {
        notify('error', 'Tag update failed', res.error);
        return false;
      }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('success', mode === 'add' ? 'Tag added' : 'Tag removed', `${cleanTag} on ${playerName}`);
      return true;
    }
    const key = playerName.toLowerCase();
    setPlayerRecords((prev) => {
      const current = [...(prev.tags[key] ?? [])];
      const next = mode === 'add'
        ? (current.some((t) => t.toLowerCase() === cleanTag.toLowerCase()) ? current : [...current, cleanTag].slice(0, 12))
        : current.filter((t) => t.toLowerCase() !== cleanTag.toLowerCase());
      return { ...prev, tags: { ...prev.tags, [key]: next } };
    });
    appendDemoPlayerEvent({
      type: 'tag',
      playerId: playerName,
      playerName,
      summary: `${mode === 'add' ? 'Added' : 'Removed'} tag "${cleanTag}" on ${playerName}.`,
    });
    pushLog('EXEC', `> tag "${playerName}" ${mode} ${cleanTag}`, 'exec');
    notify('success', mode === 'add' ? 'Tag added' : 'Tag removed', `${cleanTag} on ${playerName}`);
    return true;
  }, [appendDemoPlayerEvent, backendConnected, capabilities.canOperate, notify, pushLog]);

  const saveWaypoint = useCallback(async (wp: Omit<PlayerWaypoint, 'id'> & { id?: string }): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>('/api/server/players/waypoints', {
        method: 'POST',
        body: wp,
      });
      if (!res.ok) {
        notify('error', 'Waypoint failed', res.error);
        return false;
      }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('success', 'Waypoint saved', `${wp.name} (${wp.x}, ${wp.y}, ${wp.z})`);
      return true;
    }
    const nextWp: PlayerWaypoint = { ...wp, id: wp.id || `wp-${Date.now()}` };
    setPlayerRecords((prev) => {
      const cleared = nextWp.isJail ? prev.waypoints.map((w) => ({ ...w, isJail: false })) : prev.waypoints;
      const exists = cleared.some((w) => w.id === nextWp.id);
      return { ...prev, waypoints: exists ? cleared.map((w) => (w.id === nextWp.id ? nextWp : w)) : [...cleared, nextWp] };
    });
    notify('success', 'Waypoint saved', `${nextWp.name} (${nextWp.x}, ${nextWp.y}, ${nextWp.z})`);
    return true;
  }, [backendConnected, capabilities.canOperate, notify]);

  const deleteWaypoint = useCallback(async (id: string): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can delete waypoints.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>(`/api/server/players/waypoints/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) { notify('error', 'Delete failed', res.error); return false; }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('info', 'Waypoint deleted', 'Removed from saved teleport list.');
      return true;
    }
    setPlayerRecords((prev) => ({ ...prev, waypoints: prev.waypoints.filter((w) => w.id !== id) }));
    notify('info', 'Waypoint deleted', 'Removed from saved teleport list.');
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const saveAnnouncement = useCallback(async (tpl: Omit<PlayerAnnouncementTemplate, 'id'> & { id?: string }): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>('/api/server/players/announcements', {
        method: 'POST',
        body: tpl,
      });
      if (!res.ok) { notify('error', 'Template failed', res.error); return false; }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('success', 'Template saved', tpl.label);
      return true;
    }
    const nextTpl: PlayerAnnouncementTemplate = { ...tpl, id: tpl.id || `ann-${Date.now()}` };
    setPlayerRecords((prev) => {
      const exists = prev.announcements.some((a) => a.id === nextTpl.id);
      return { ...prev, announcements: exists ? prev.announcements.map((a) => (a.id === nextTpl.id ? nextTpl : a)) : [...prev.announcements, nextTpl] };
    });
    notify('success', 'Template saved', nextTpl.label);
    return true;
  }, [backendConnected, capabilities.canOperate, notify]);

  const deleteAnnouncement = useCallback(async (id: string): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can delete templates.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>(`/api/server/players/announcements/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) { notify('error', 'Delete failed', res.error); return false; }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('info', 'Template deleted', 'Removed announcement preset.');
      return true;
    }
    setPlayerRecords((prev) => ({ ...prev, announcements: prev.announcements.filter((a) => a.id !== id) }));
    notify('info', 'Template deleted', 'Removed announcement preset.');
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const saveKit = useCallback(async (kit: Omit<PlayerKit, 'id'> & { id?: string }): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can create or edit kits.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>('/api/server/players/kits', { method: 'POST', body: kit });
      if (!res.ok) { notify('error', 'Kit save failed', res.error); return false; }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('success', 'Kit saved', `${kit.name} (${kit.items.length} items)`);
      return true;
    }
    const nextKit: PlayerKit = { ...kit, id: kit.id || `kit-${Date.now()}` };
    setPlayerRecords((prev) => {
      const exists = prev.kits.some((k) => k.id === nextKit.id);
      return { ...prev, kits: exists ? prev.kits.map((k) => (k.id === nextKit.id ? nextKit : k)) : [...prev.kits, nextKit] };
    });
    notify('success', 'Kit saved', `${nextKit.name} (${nextKit.items.length} items)`);
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const deleteKit = useCallback(async (id: string): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can delete kits.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>(`/api/server/players/kits/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) { notify('error', 'Delete failed', res.error); return false; }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('info', 'Kit deleted', 'Removed kit preset.');
      return true;
    }
    setPlayerRecords((prev) => ({ ...prev, kits: prev.kits.filter((k) => k.id !== id) }));
    notify('info', 'Kit deleted', 'Removed kit preset.');
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const giveKit = useCallback(async (playerName: string, kitId: string): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required.');
      return false;
    }
    if (serverStatus !== 'running') {
      notify('warning', 'Server offline', 'Start the Bedrock server first to deliver kits.');
      return false;
    }
    const kit = playerRecords.kits.find((k) => k.id === kitId);
    if (!kit) return false;
    if (backendConnected) {
      const res = await apiRequest<{ ok?: boolean; records?: PlayerRecordsSnapshot }>('/api/server/players/kit/give', {
        method: 'POST',
        body: { name: playerName, kitId },
      });
      if (!res.ok) { notify('error', 'Kit delivery failed', res.error); return false; }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('success', 'Kit delivered', `${kit.name} → ${playerName}`);
      return true;
    }
    pushLog('EXEC', `> give kit "${kit.name}" -> "${playerName}" (${kit.items.length} items)`, 'exec');
    appendDemoPlayerEvent({
      type: 'kit',
      playerId: playerName,
      playerName,
      summary: `Delivered kit "${kit.name}" (${kit.items.length} items) to ${playerName}.`,
    });
    notify('success', 'Kit delivered', `${kit.name} → ${playerName}`);
    return true;
  }, [appendDemoPlayerEvent, backendConnected, capabilities.canOperate, notify, playerRecords.kits, pushLog, serverStatus]);

  const saveMacro = useCallback(async (macro: Omit<PlayerMacro, 'id'> & { id?: string }): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can manage macros.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>('/api/server/players/macros', { method: 'POST', body: macro });
      if (!res.ok) { notify('error', 'Macro save failed', res.error); return false; }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('success', 'Macro saved', `${macro.name} (${macro.steps.length} steps)`);
      return true;
    }
    const nextMacro: PlayerMacro = { ...macro, id: macro.id || `macro-${Date.now()}` };
    setPlayerRecords((prev) => {
      const exists = prev.macros.some((m) => m.id === nextMacro.id);
      return { ...prev, macros: exists ? prev.macros.map((m) => (m.id === nextMacro.id ? nextMacro : m)) : [...prev.macros, nextMacro] };
    });
    notify('success', 'Macro saved', `${nextMacro.name} (${nextMacro.steps.length} steps)`);
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const deleteMacro = useCallback(async (id: string): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can delete macros.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>(`/api/server/players/macros/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) { notify('error', 'Delete failed', res.error); return false; }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('info', 'Macro deleted', 'Removed action macro.');
      return true;
    }
    setPlayerRecords((prev) => ({ ...prev, macros: prev.macros.filter((m) => m.id !== id) }));
    notify('info', 'Macro deleted', 'Removed action macro.');
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const runMacro = useCallback(async (playerName: string, macroId: string): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required.');
      return false;
    }
    if (serverStatus !== 'running') {
      notify('warning', 'Server offline', 'Start the Bedrock server first to run macros.');
      return false;
    }
    const macro = playerRecords.macros.find((m) => m.id === macroId);
    if (!macro) return false;
    if (backendConnected) {
      const res = await apiRequest<{ ok?: boolean; records?: PlayerRecordsSnapshot }>('/api/server/players/macro/run', {
        method: 'POST',
        body: { name: playerName, macroId },
      });
      if (!res.ok) { notify('error', 'Macro failed', res.error); return false; }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('success', 'Macro executed', `${macro.name} → ${playerName}`);
      return true;
    }
    pushLog('EXEC', `> macro "${macro.name}" -> "${playerName}" (${macro.steps.length} steps)`, 'exec');
    appendDemoPlayerEvent({
      type: 'macro',
      playerId: playerName,
      playerName,
      summary: `Ran macro "${macro.name}" (${macro.steps.length} steps) on ${playerName}.`,
    });
    notify('success', 'Macro executed', `${macro.name} → ${playerName}`);
    return true;
  }, [appendDemoPlayerEvent, backendConnected, capabilities.canOperate, notify, playerRecords.macros, pushLog, serverStatus]);

  const saveBanAppeal = useCallback(async (input: {
    banId: string;
    playerName: string;
    status: BanAppealStatus;
    note: string;
  }): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can update ban appeals.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>('/api/server/players/appeals', {
        method: 'POST',
        body: input,
      });
      if (!res.ok) { notify('error', 'Appeal update failed', res.error); return false; }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('success', 'Appeal saved', `${input.playerName} marked ${input.status}.`);
      return true;
    }
    setPlayerRecords((prev) => ({
      ...prev,
      appeals: {
        ...prev.appeals,
        [input.banId]: {
          banId: input.banId,
          playerName: input.playerName,
          status: input.status,
          note: input.note.trim(),
          updatedBy: demoUser,
          updatedAt: new Date().toISOString(),
        },
      },
    }));
    appendDemoPlayerEvent({
      type: 'appeal',
      playerId: input.banId,
      playerName: input.playerName,
      summary: `Ban appeal for ${input.playerName} marked ${input.status}.`,
    });
    notify('success', 'Appeal saved', `${input.playerName} marked ${input.status}.`);
    return true;
  }, [appendDemoPlayerEvent, backendConnected, capabilities.canAdmin, demoUser, notify]);

  const updateModerationPolicy = useCallback(async (patch: Partial<PlayerModerationPolicy>): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can change moderation policy.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ records?: PlayerRecordsSnapshot }>('/api/server/players/policy', {
        method: 'PUT',
        body: patch,
      });
      if (!res.ok) { notify('error', 'Policy save failed', res.error); return false; }
      if (res.data.records) setPlayerRecords(hydratePlayerRecords(res.data.records));
      notify('success', 'Moderation policy saved', 'Thresholds, expiry, and alert rules updated.');
      return true;
    }
    setPlayerRecords((prev) => {
      const rawUrl = patch.webhookUrl !== undefined ? patch.webhookUrl.trim() : prev.policy.webhookUrl;
      let maskedUrl = rawUrl;
      if (rawUrl && !rawUrl.includes('••••')) {
        try {
          const parsed = new URL(rawUrl);
          if (parsed.protocol === 'https:') {
            maskedUrl = `https://${parsed.hostname}/••••`;
          }
        } catch {
          // keep as-is in demo preview
        }
      }
      return {
        ...prev,
        policy: {
          ...prev.policy,
          ...patch,
          webhookUrl: patch.webhookUrl === '' ? '' : maskedUrl,
          webhookEvents: {
            ...prev.policy.webhookEvents,
            ...(patch.webhookEvents ?? {}),
          },
        },
      };
    });
    notify('success', 'Moderation policy saved', 'Thresholds, expiry, and alert rules updated.');
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const testModerationWebhook = useCallback(async (webhookUrl?: string): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can test webhooks.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ ok?: boolean }>('/api/server/players/webhook/test', {
        method: 'POST',
        body: { webhookUrl: webhookUrl ?? '' },
      });
      if (!res.ok) { notify('error', 'Webhook test failed', res.error); return false; }
      notify('success', 'Webhook verified', 'Test alert delivered over HTTPS.');
      return true;
    }
    const candidate = (webhookUrl || playerRecords.policy.webhookUrl || '').trim();
    if (!candidate || (!candidate.startsWith('https://') && !candidate.includes('••••'))) {
      notify('error', 'HTTPS URL required', 'Enter a valid https:// webhook endpoint to test.');
      return false;
    }
    notify('success', 'Webhook verified', 'Demo Mode: HTTPS endpoint format validated.');
    return true;
  }, [backendConnected, capabilities.canAdmin, notify, playerRecords.policy.webhookUrl]);

  const exportPlayerRecords = useCallback(async (format: 'csv' | 'json'): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can export moderation records.');
      return false;
    }
    if (backendConnected) {
      const res = await apiDownloadFile(
        `/api/server/players/records/export?format=${format}`,
        `nebula-player-records.${format}`,
      );
      if (!res.ok) {
        notify('error', 'Export failed', res.error);
        return false;
      }
      notify('success', 'Records exported', `Downloaded ${res.fileName}.`);
      return true;
    }
    const content = format === 'csv'
      ? buildRecordsCsvClient(playerRecords)
      : `${JSON.stringify(playerRecords, null, 2)}\n`;
    const blob = new Blob([content], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `nebula-player-records.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify('success', 'Records exported', `Downloaded nebula-player-records.${format}.`);
    return true;
  }, [backendConnected, capabilities.canAdmin, notify, playerRecords]);

  // Gentle Demo Mode movement when viewing Live Map tab
  useEffect(() => {
    if (backendConnected || activeTab !== 'map' || serverStatus !== 'running' || !liveMap.settings.enabled) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      const nowIso = new Date().toISOString();
      setLiveMap((prev) => {
        const nextPlayers = prev.players.map((p, idx) => {
          const drift = ((Date.now() / 3500) + idx * 1.4) % (Math.PI * 2);
          const nx = Math.round((p.x + Math.cos(drift) * 2.2) * 10) / 10;
          const nz = Math.round((p.z + Math.sin(drift) * 2.2) * 10) / 10;
          return {
            ...p,
            x: nx,
            z: nz,
            yaw: Math.round(((Math.atan2(-Math.cos(drift), Math.sin(drift)) * 180) / Math.PI + 360) % 360),
            updatedAt: nowIso,
          };
        });
        const nextTrails = { ...prev.playerTrails };
        for (const np of nextPlayers) {
          const list = nextTrails[np.name] ?? [];
          const last = list[list.length - 1];
          if (!last || Math.hypot(np.x - last.x, np.z - last.z) >= 3) {
            nextTrails[np.name] = [...list, { x: np.x, y: np.y, z: np.z, dimension: np.dimension, at: nowIso }].slice(-36);
          }
        }
        return {
          ...prev,
          bridgeConnected: true,
          lastPacketAt: nowIso,
          packetCount: prev.packetCount + 1,
          players: nextPlayers,
          playerTrails: nextTrails,
          entities: prev.entities.map((e, idx) => {
            if (e.category === 'item' || e.category === 'vehicle') return e;
            const a = ((Date.now() / 5200) + idx * 0.9) % (Math.PI * 2);
            return {
              ...e,
              x: Math.round((e.x + Math.cos(a) * 1.4) * 10) / 10,
              z: Math.round((e.z + Math.sin(a) * 1.4) * 10) / 10,
              updatedAt: nowIso,
            };
          }),
        };
      });
    }, 2400);
    return () => window.clearInterval(timer);
  }, [activeTab, backendConnected, liveMap.settings.enabled, serverStatus]);

  const updateLiveMapSettings = useCallback(async (patch: Partial<LiveMapSettings>): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can change Live Map settings.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ liveMap?: LiveMapSnapshot }>('/api/server/map/settings', {
        method: 'PUT',
        body: patch,
      });
      if (!res.ok) {
        notify('error', 'Map settings failed', res.error);
        return false;
      }
      if (res.data.liveMap) setLiveMap(hydrateLiveMap(res.data.liveMap));
      notify('success', 'Map settings saved', 'Live map preferences updated.');
      return true;
    }
    setLiveMap((prev) => ({
      ...prev,
      settings: {
        enabled: typeof patch.enabled === 'boolean' ? patch.enabled : prev.settings.enabled,
        sampleRadius: typeof patch.sampleRadius === 'number' ? Math.max(24, Math.min(160, Math.round(patch.sampleRadius))) : prev.settings.sampleRadius,
        maxEntities: typeof patch.maxEntities === 'number' ? Math.max(20, Math.min(250, Math.round(patch.maxEntities))) : prev.settings.maxEntities,
        hideBridgeLogs: typeof patch.hideBridgeLogs === 'boolean' ? patch.hideBridgeLogs : prev.settings.hideBridgeLogs,
        seedPreviewEnabled: typeof patch.seedPreviewEnabled === 'boolean' ? patch.seedPreviewEnabled : prev.settings.seedPreviewEnabled,
        autoInstallOnNewWorlds: typeof patch.autoInstallOnNewWorlds === 'boolean' ? patch.autoInstallOnNewWorlds : prev.settings.autoInstallOnNewWorlds,
        inGameGuiEnabled: typeof patch.inGameGuiEnabled === 'boolean' ? patch.inGameGuiEnabled : prev.settings.inGameGuiEnabled,
        guiTriggerItem: patch.guiTriggerItem ?? prev.settings.guiTriggerItem,
        guiGiveTriggerItemOnJoin: typeof patch.guiGiveTriggerItemOnJoin === 'boolean' ? patch.guiGiveTriggerItemOnJoin : prev.settings.guiGiveTriggerItemOnJoin,
      },
    }));
    notify('success', 'Map settings saved', 'Demo map preferences updated.');
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const addMapStructure = useCallback(async (input: {
    type: LiveMapStructureType;
    label: string;
    x: number;
    y?: number | null;
    z: number;
    dimension: PlayerDimension;
  }): Promise<boolean> => {
    if (!capabilities.canOperate) {
      notify('error', 'Action restricted', 'Operator role or higher is required.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ liveMap?: LiveMapSnapshot }>('/api/server/map/structures', {
        method: 'POST',
        body: input,
      });
      if (!res.ok) {
        notify('error', 'Marker failed', res.error);
        return false;
      }
      if (res.data.liveMap) setLiveMap(hydrateLiveMap(res.data.liveMap));
      notify('success', 'Structure pinned', `${input.label} added to Live Map.`);
      return true;
    }
    setLiveMap((prev) => ({
      ...prev,
      structures: [
        ...prev.structures,
        {
          id: `struct-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: input.type,
          label: input.label.trim() || input.type,
          x: Math.round(input.x),
          y: input.y === null || input.y === undefined ? null : Math.round(input.y),
          z: Math.round(input.z),
          dimension: input.dimension,
          source: 'manual',
          createdBy: demoUser,
          createdAt: new Date().toISOString(),
        },
      ],
    }));
    notify('success', 'Structure pinned', `${input.label} added to Demo Live Map.`);
    return true;
  }, [backendConnected, capabilities.canOperate, demoUser, notify]);

  const deleteMapStructure = useCallback(async (id: string): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can remove map structures.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ liveMap?: LiveMapSnapshot }>(`/api/server/map/structures/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        notify('error', 'Delete failed', res.error);
        return false;
      }
      if (res.data.liveMap) setLiveMap(hydrateLiveMap(res.data.liveMap));
      notify('success', 'Structure removed', 'Marker deleted from Live Map.');
      return true;
    }
    setLiveMap((prev) => ({
      ...prev,
      structures: prev.structures.filter((s) => s.id !== id),
    }));
    notify('success', 'Structure removed', 'Marker deleted from Demo Live Map.');
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const clearMapExplored = useCallback(async (dimension?: PlayerDimension): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can clear explored chunks.');
      return false;
    }
    if (backendConnected) {
      const res = await apiRequest<{ liveMap?: LiveMapSnapshot }>('/api/server/map/clear-explored', {
        method: 'POST',
        body: dimension ? { dimension } : {},
      });
      if (!res.ok) {
        notify('error', 'Clear failed', res.error);
        return false;
      }
      if (res.data.liveMap) setLiveMap(hydrateLiveMap(res.data.liveMap));
      notify('success', 'Explored cache cleared', dimension ? `Cleared explored chunks for ${dimension}.` : 'Cleared all explored chunks.');
      return true;
    }
    setLiveMap((prev) => ({
      ...prev,
      biomeCells: dimension ? prev.biomeCells.filter((c) => c.dimension !== dimension) : [],
      terrainTiles: dimension ? prev.terrainTiles.filter((t) => t.dimension !== dimension) : [],
      levelDbScan: dimension ? prev.levelDbScan : { scannedAt: null, sourceLabel: null, chunkCount: 0, dimensions: [] },
    }));
    notify('success', 'Explored cache cleared', 'Demo chunk & relief overlay reset.');
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const downloadMapCompanionPack = useCallback(async (): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can download the companion pack.');
      return false;
    }
    if (!backendConnected) {
      notify('info', 'Demo Mode', 'Connect a live Bedrock server to download your customized .mcpack bridge.');
      return false;
    }
    try {
      const res = await fetch('/api/server/map/companion-pack', {
        method: 'GET',
        credentials: 'include',
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        notify('error', 'Download failed', text || `HTTP ${res.status}`);
        return false;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'nebula-craft-map-bridge.mcpack';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify('success', 'Companion pack downloaded', 'Upload nebula-craft-map-bridge.mcpack in Worlds → Behavior Packs.');
      return true;
    } catch {
      notify('error', 'Download failed', 'Could not reach the backend server.');
      return false;
    }
  }, [backendConnected, capabilities.canAdmin, notify]);

  const refreshLiveMapPackStatus = useCallback(async (): Promise<void> => {
    if (!backendConnected || !capabilities.canAdmin) return;
    const res = await apiRequest<{ status?: LiveMapPackStatus }>('/api/server/map/pack-status');
    if (res.ok && res.data.status) {
      setLiveMapPackStatus(res.data.status);
    }
  }, [backendConnected, capabilities.canAdmin]);

  const installLiveMapPackToActiveWorld = useCallback(async (): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can install the companion pack.');
      return false;
    }
    if (!backendConnected) {
      setLiveMapPackStatus((prev) => ({
        ...prev,
        worldFolder: activeWorld?.folder ?? activeConfig.levelName,
        installed: true,
        active: true,
        version: '2.1.0',
      }));
      notify('success', 'Companion pack active', 'Demo world updated with Live Map Bridge.');
      return true;
    }
    const res = await apiRequest<{ status?: LiveMapPackStatus; restartRecommended?: boolean }>('/api/server/map/install-pack', {
      method: 'POST',
    });
    if (!res.ok) {
      notify('error', 'Install failed', res.error);
      return false;
    }
    if (res.data.status) setLiveMapPackStatus(res.data.status);
    notify(
      'success',
      'Live Map Bridge installed',
      res.data.restartRecommended
        ? 'Pack activated in your world. Restart Bedrock to start streaming live coordinates.'
        : 'Pack activated and ready for your next server start.',
    );
    return true;
  }, [activeConfig.levelName, activeWorld?.folder, backendConnected, capabilities.canAdmin, notify]);

  const removeLiveMapPackFromActiveWorld = useCallback(async (): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can remove the companion pack.');
      return false;
    }
    if (!backendConnected) {
      setLiveMapPackStatus((prev) => ({
        ...prev,
        installed: false,
        active: false,
        version: null,
      }));
      notify('info', 'Companion pack removed', 'Demo world bridge disabled.');
      return true;
    }
    const res = await apiRequest<{ status?: LiveMapPackStatus; restartRecommended?: boolean }>('/api/server/map/remove-pack', {
      method: 'POST',
    });
    if (!res.ok) {
      notify('error', 'Remove failed', res.error);
      return false;
    }
    if (res.data.status) setLiveMapPackStatus(res.data.status);
    notify(
      'info',
      'Live Map Bridge removed',
      res.data.restartRecommended
        ? 'Pack disabled. Restart Bedrock to unload the script.'
        : 'Pack removed from active world.',
    );
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  const scanMapWorldTerrain = useCallback(async (source: 'latest-snapshot' | 'active-world'): Promise<boolean> => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can run a 1:1 LevelDB world scan.');
      return false;
    }
    if (!backendConnected) {
      const nowIso = new Date().toISOString();
      setLiveMap((prev) => ({
        ...prev,
        levelDbScan: {
          scannedAt: nowIso,
          sourceLabel: source === 'latest-snapshot' ? 'Demo Snapshot (1:1 Simulated)' : 'Demo Offline World (1:1 Simulated)',
          chunkCount: prev.terrainTiles.length,
          dimensions: ['overworld', 'nether', 'the_end'],
        },
      }));
      notify('success', '1:1 Terrain loaded (Demo)', 'Connect a live server to scan real Bedrock LevelDB chunks.');
      return true;
    }
    const res = await apiRequest<{ scannedChunks?: number; liveMap?: LiveMapSnapshot }>('/api/server/map/scan-world', {
      method: 'POST',
      body: { source },
    });
    if (!res.ok) {
      notify('error', '1:1 World Scan failed', res.error);
      return false;
    }
    if (res.data.liveMap) setLiveMap(hydrateLiveMap(res.data.liveMap));
    notify('success', '1:1 LevelDB Terrain scanned', `Loaded ${res.data.scannedChunks ?? 0} high-resolution chunk tile(s).`);
    return true;
  }, [backendConnected, capabilities.canAdmin, notify]);

  useEffect(() => {
    if (backendConnected && capabilities.canAdmin && activeTab === 'map') {
      void refreshLiveMapPackStatus();
    }
  }, [activeTab, backendConnected, capabilities.canAdmin, refreshLiveMapPackStatus]);

  const toggleAllowlistEnabled = useCallback((enabled: boolean) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can change allowlist enforcement.');
      return;
    }
    setAllowlistEnabledState(enabled);
    if (backendConnected) {
      void apiRequest('/api/server/moderation/allowlist-mode', {
        method: 'PUT',
        body: { enabled },
      }).then((res) => {
        if (!res.ok) notify('error', 'Allowlist update failed', res.error);
        else {
          notify('success', enabled ? 'Allowlist enforced' : 'Allowlist opened', 'Saved to n-craft backend.');
          void refreshBackendState();
        }
      });
      return;
    }
    pushLog('BDS', `Allowlist ${enabled ? 'enabled' : 'disabled'} (simulated allow-list=${enabled}).`, 'info');
    recordActivity('security', enabled ? 'Enabled allowlist' : 'Disabled allowlist', `Simulated join access set to ${enabled ? 'allowlisted players only' : 'open'}.`);
    notify('success', enabled ? 'Allowlist enforced' : 'Allowlist opened', enabled ? 'Only listed XUIDs may join.' : 'Players can join without allowlist verification.');
  }, [backendConnected, capabilities.canAdmin, notify, pushLog, recordActivity, refreshBackendState]);

  const addAllowlistEntry = useCallback((name: string, rawXuid: string, note = ''): { ok: boolean; error?: string } => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can update the allowlist.');
      return { ok: false, error: 'Admin role required.' };
    }
    const cleanName = name.trim();
    if (!cleanName) return { ok: false, error: 'Enter a player gamertag.' };
    const trimmedXuid = rawXuid.trim();
    let normalizedXuid = '';
    if (trimmedXuid || !backendConnected) {
      const format = trimmedXuid.toLowerCase().startsWith('0x') ? 'hexadecimal' : 'decimal';
      const parsed = convertXuid(rawXuid, format);
      if (!parsed.valid) return { ok: false, error: parsed.error };
      normalizedXuid = parsed.representations.decimal;
      if (allowlistEntries.some((entry) => entry.xuid && entry.xuid === normalizedXuid)) {
        return { ok: false, error: 'That XUID is already on the allowlist.' };
      }
    } else if (allowlistEntries.some((entry) => entry.name.toLowerCase() === cleanName.toLowerCase())) {
      return { ok: false, error: 'That gamertag is already on the allowlist.' };
    }
    if (backendConnected) {
      void apiRequest<{ entry?: { name?: string; xuid?: string } }>('/api/server/moderation/allowlist', {
        method: 'POST',
        body: { name: cleanName, xuid: normalizedXuid },
      }).then((res) => {
        if (!res.ok) notify('error', 'Allowlist failed', res.error);
        else {
          const finalXuid = res.data.entry?.xuid || normalizedXuid || 'Auto-resolved via mc-api.io';
          notify('success', `${res.data.entry?.name || cleanName} allowlisted`, finalXuid);
          void refreshBackendState();
        }
      });
      return { ok: true };
    }
    const created: AllowlistEntry = {
      id: nextId('al'),
      name: cleanName,
      xuid: normalizedXuid,
      note: note.trim(),
      addedAt: new Date().toISOString(),
      addedBy: demoUser,
    };
    setAllowlistEntries((prev) => [created, ...prev]);
    pushLog('BDS', `Allowlist added: ${cleanName} (${normalizedXuid})`, 'success');
    recordActivity('security', 'Allowlisted player', `${cleanName} (${normalizedXuid})`);
    notify('success', `${cleanName} allowlisted`, normalizedXuid);
    return { ok: true };
  }, [allowlistEntries, backendConnected, capabilities.canAdmin, demoUser, notify, pushLog, recordActivity, refreshBackendState]);

  const removeAllowlistEntry = useCallback((id: string) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can update the allowlist.');
      return;
    }
    if (backendConnected) {
      const target = allowlistEntries.find((entry) => entry.id === id);
      const key = target ? target.name : id;
      void apiRequest(`/api/server/moderation/allowlist/${encodeURIComponent(key)}`, { method: 'DELETE' }).then((res) => {
        if (!res.ok) notify('error', 'Remove failed', res.error);
        else {
          notify('info', 'Removed from allowlist', 'Saved to n-craft backend.');
          void refreshBackendState();
        }
      });
      return;
    }
    setAllowlistEntries((prev) => {
      const target = prev.find((e) => e.id === id);
      if (target) {
        pushLog('BDS', `Allowlist removed: ${target.name} (${target.xuid})`, 'warn');
        recordActivity('security', 'Removed from allowlist', `${target.name} (${target.xuid})`);
        notify('info', 'Removed from allowlist', target.name);
      }
      return prev.filter((e) => e.id !== id);
    });
  }, [allowlistEntries, backendConnected, capabilities.canAdmin, notify, pushLog, recordActivity, refreshBackendState]);

  const banPlayer = useCallback((params: {
    name: string;
    xuid: string;
    reason: string;
    duration: BanDurationPreset;
  }): { ok: boolean; error?: string } => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can issue player bans.');
      return { ok: false, error: 'Admin role required.' };
    }
    const cleanName = params.name.trim();
    if (!cleanName) return { ok: false, error: 'Enter a player gamertag.' };
    const trimmedXuid = params.xuid.trim();
    let normalizedXuid = '';
    if (trimmedXuid || !backendConnected) {
      const format = trimmedXuid.toLowerCase().startsWith('0x') ? 'hexadecimal' : 'decimal';
      const parsed = convertXuid(params.xuid, format);
      if (!parsed.valid) return { ok: false, error: parsed.error };
      normalizedXuid = parsed.representations.decimal;
      if (banEntries.some((entry) => entry.xuid && entry.xuid === normalizedXuid)) {
        return { ok: false, error: 'That XUID already has an active ban.' };
      }
    } else if (banEntries.some((entry) => entry.name.toLowerCase() === cleanName.toLowerCase())) {
      return { ok: false, error: 'That player already has an active ban.' };
    }

    const durationMs: Record<BanDurationPreset, number | null> = {
      '1h': 3_600_000,
      '24h': 86_400_000,
      '7d': 7 * 86_400_000,
      '30d': 30 * 86_400_000,
      permanent: null,
    };
    const ms = durationMs[params.duration];
    const now = Date.now();
    const expiresAt = ms === null ? null : new Date(now + ms).toISOString();

    if (backendConnected) {
      void apiRequest('/api/server/moderation/bans', {
        method: 'POST',
        body: { name: cleanName, xuid: normalizedXuid, reason: params.reason, expiresAt },
      }).then((res) => {
        if (!res.ok) notify('error', 'Ban failed', res.error);
        else {
          notify('warning', `${cleanName} banned`, params.reason.trim() || 'Saved to n-craft backend.');
          void refreshBackendState();
        }
      });
      return { ok: true };
    }

    const created: BanEntry = {
      id: nextId('ban'),
      name: cleanName,
      xuid: normalizedXuid,
      reason: params.reason.trim() || 'No reason provided',
      createdAt: new Date(now).toISOString(),
      createdBy: demoUser,
      expiresAt,
    };
    setBanEntries((prev) => [created, ...prev]);
    // Disconnect player if currently online in the simulation
    setPlayers((prev) =>
      prev.map((p) =>
        p.xuid === normalizedXuid || p.name.toLowerCase() === cleanName.toLowerCase()
          ? { ...p, online: false, pingMs: null, lastSeenAt: new Date(now).toISOString() }
          : p,
      ),
    );
    const label = params.duration === 'permanent' ? 'Permanent' : params.duration;
    pushLog('BDS', `Banned ${cleanName} (${label}) — ${created.reason}`, 'warn');
    recordActivity('security', 'Banned player', `${cleanName} (${label}) · ${created.reason}`, {
      xuid: normalizedXuid,
      duration: label,
    });
    notify('warning', `${cleanName} banned`, `${label} · ${created.reason}`);
    return { ok: true };
  }, [backendConnected, banEntries, capabilities.canAdmin, demoUser, notify, pushLog, recordActivity, refreshBackendState]);

  const unbanEntry = useCallback((id: string) => {
    if (!capabilities.canAdmin) {
      notify('error', 'Admin required', 'Only Admin or Owner can lift player bans.');
      return;
    }
    if (backendConnected) {
      void apiRequest(`/api/server/moderation/bans/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((res) => {
        if (!res.ok) notify('error', 'Unban failed', res.error);
        else {
          notify('success', 'Ban lifted', 'Saved to n-craft backend.');
          void refreshBackendState();
        }
      });
      return;
    }
    setBanEntries((prev) => {
      const target = prev.find((b) => b.id === id);
      if (target) {
        pushLog('BDS', `Unbanned ${target.name} (${target.xuid})`, 'success');
        recordActivity('security', 'Lifted ban', `${target.name} (${target.xuid})`);
        notify('success', `${target.name} unbanned`, 'Player may reconnect if allowlist permits.');
      }
      return prev.filter((b) => b.id !== id);
    });
  }, [backendConnected, capabilities.canAdmin, notify, pushLog, recordActivity, refreshBackendState]);

  const addDemoAccount = useCallback((username: string, accountRole: Exclude<PanelRole, 'owner'>, password?: string) => {
    if (!capabilities.isOwner) {
      notify('error', 'Owner required', 'Only Owner can create or revoke panel accounts.');
      return;
    }
    const clean = username.trim().toLowerCase();
    if (!clean) return;
    if (backendConnected) {
      if (!password || password.length < 12) {
        notify('error', 'Password required', 'Enter a password of at least 12 characters.');
        return;
      }
      void apiRequest('/api/auth/users', {
        method: 'POST',
        body: { username: clean, role: accountRole, password },
      }).then((res) => {
        if (!res.ok) notify('error', 'Account creation failed', res.error);
        else {
          notify('success', 'Account created', `${clean} (${accountRole}) saved with scrypt hash.`);
          void refreshBackendState();
        }
      });
      return;
    }
    const created: DemoAccount = {
      id: nextId('acc'),
      username: clean,
      role: accountRole,
      createdAt: new Date().toISOString(),
      note: 'Demo UI preview account (no real credentials)',
    };
    setDemoAccounts((prev) => [...prev, created]);
    recordActivity('security', 'Created demo account', `Added ${clean} with role ${accountRole}.`);
    notify('success', 'Demo account added', `${clean} (${accountRole})`);
  }, [backendConnected, capabilities.isOwner, notify, recordActivity, refreshBackendState]);

  const revokeDemoAccount = useCallback((id: string) => {
    if (!capabilities.isOwner) return;
    if (backendConnected) {
      void apiRequest(`/api/auth/users/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((res) => {
        if (!res.ok) notify('error', 'Revoke failed', res.error);
        else {
          notify('info', 'Account revoked', 'Active sessions terminated immediately.');
          void refreshBackendState();
        }
      });
      return;
    }
    setDemoAccounts((prev) => prev.filter((a) => a.id !== id));
    recordActivity('security', 'Revoked demo account', `Removed account ${id}.`);
    notify('info', 'Demo account removed', 'Session preview updated.');
  }, [backendConnected, capabilities.isOwner, notify, recordActivity, refreshBackendState]);

  // Console controls
  const sendConsoleCommand = useCallback((command: string) => {
    if (!capabilities.canOperate) {
      notify('error', 'Read-only role', 'Viewer role cannot send Bedrock commands.');
      return;
    }
    const trimmed = command.trim();
    if (!trimmed) return;
    if (backendConnected) {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'command', command: trimmed }));
        return;
      }
      void apiRequest('/api/server/console/command', {
        method: 'POST',
        body: { command: trimmed },
      }).then((res) => {
        if (!res.ok) notify('error', 'Command rejected', res.error);
      });
      return;
    }
    pushLog('EXEC', `> ${trimmed}`, 'exec');
    const result = simulateBedrockCommandResponse(trimmed, {
      serverStatus,
      serverName: activeConfig.serverName,
      version: activeConfig.version,
      worldName: activeWorld?.name ?? activeConfig.levelName,
      players,
    });
    result.lines.forEach((line) => pushLog(result.tag, line, result.level));
    recordActivity('lifecycle', 'Sent console command', `/${trimmed.replace(/^\//, '')}`);
  }, [activeConfig.levelName, activeConfig.serverName, activeConfig.version, activeWorld?.name, backendConnected, capabilities.canOperate, notify, players, pushLog, recordActivity, serverStatus]);

  const togglePauseConsole = useCallback(() => {
    if (consolePaused) {
      setConsoleLogs((prev) => [...prev, ...pausedBufferedLogs].slice(-300));
      setPausedBufferedLogs([]);
      setConsolePaused(false);
    } else {
      setConsolePaused(true);
    }
  }, [consolePaused, pausedBufferedLogs]);

  const clearConsoleView = useCallback(() => {
    setConsoleLogs([]);
    setPausedBufferedLogs([]);
    notify('info', 'Local view cleared', 'Only browser console output was cleared; server logs remain intact.');
  }, [notify]);

  const reconnectConsole = useCallback(() => {
    if (backendConnected) {
      void connectConsoleWs();
      return;
    }
    setConsoleConnected('reconnecting');
    scheduleTimeout(() => {
      setConsoleConnected('connected');
      pushLog('PANEL', 'Reconnected to simulated Bedrock console stream.', 'success');
    }, 550);
  }, [backendConnected, connectConsoleWs, pushLog, scheduleTimeout]);

  const markNotificationRead = useCallback((id: string) => {
    const store = notifStateRef.current!;
    store.readIds.add(id);
    saveNotificationState(store.readIds, store.dismissedIds);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    const store = notifStateRef.current!;
    setNotifications((prev) => {
      for (const n of prev) store.readIds.add(n.id);
      saveNotificationState(store.readIds, store.dismissedIds);
      return prev.map((n) => ({ ...n, read: true }));
    });
  }, []);

  const dismissNotification = useCallback((id: string) => {
    const store = notifStateRef.current!;
    store.dismissedIds.add(id);
    saveNotificationState(store.readIds, store.dismissedIds);
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const copyText = useCallback(async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      notify('success', `${label} copied`, value);
    } catch {
      notify('info', `${label}`, value);
    }
  }, [notify]);

  return {
    // Backend status & auth
    backendAvailable,
    backendConnected,
    backendChecking,
    backendSetupRequired,
    backendTokenConfigured,
    backendRuntimeMode,
    bedrockBinaryInstalled,
    authError,
    authBusy,
    loginBackend,
    setupOwner,
    logoutBackend,

    // Navigation & Auth preview
    activeTab,
    setActiveTab,
    demoLocked,
    setDemoLocked,
    unlockDemo,
    role,
    demoUser,
    switchDemoRole,
    capabilities,

    // Server & Config
    versions,
    serverStatus,
    uptimeSeconds,
    getUptimeSeconds,
    subscribeUptime,
    networkMbps,
    diskFreeGiB,
    setDiskFreeGiB,
    pipelineStep,
    pipelineBusy,
    activeConfig,
    draftConfig,
    setDraftConfig,
    worldSelection,
    setWorldSelection,
    worlds,
    activeWorld,
    packs,
    startServer,
    stopServer,
    restartServer,
    switchWorldInstance,
    saveDraftSettingsOnly,
    simulateDeploy,

    // Worlds
    renameWorld,
    assignWorldVersion,
    updateWorldConfiguration,
    migrateWorldVersion,
    deleteWorld,
    importSimulatedWorld,
    importWorldArchive,
    exportWorldArchive,
    togglePack,
    importSimulatedPack,
    importPackArchive,

    // Telemetry & Console
    metricHistory,
    currentCpuPercent,
    currentMemoryBytes,
    consoleLogs,
    consoleConnected,
    consolePaused,
    pausedBufferCount: pausedBufferedLogs.length,
    sendConsoleCommand,
    togglePauseConsole,
    clearConsoleView,
    reconnectConsole,

    // Diagnostics
    diagnostics,
    diagnosticReports,
    diagnosticsRunning,
    diagnosticsProgress,
    activeDiagnosticCheckId,
    rerunDiagnostics,
    runSingleDiagnosticCheck,
    toggleSimulatedFault,
    exportDiagnosticsReport,

    // Operations
    tunnel,
    lastProbe,
    networkProbeRunning,
    portwarpRetrying,
    runNetworkProbe,
    retryPortwarpSetup,
    startPlayitSetup,
    switchTunnelProvider,
    snapshots,
    snapshotCreating,
    snapshotSettings,
    setSnapshotSettings,
    updateSnapshotSettings,
    createSnapshot,
    restoreSnapshot,
    deleteSnapshot,
    downloadSnapshotArchive,
    restartSettings,
    setRestartSettings,
    updateRestartSettings,
    recoverySettings,
    setRecoverySettings,
    updateRecoverySettings,
    recoveryState,
    simulateCrashRecovery,
    monitoringSettings,
    setMonitoringSettings,
    updateMonitoringSettings,
    monitoringAlerts,
    welcomeMessage,
    updateWelcomeMessage,
    testWelcomeMessage,
    gamerules,
    updateGamerules,
    syncGamerulesFromServer,
    players,
    playerRecords,
    liveMap,
    liveMapPackStatus,
    refreshLiveMapPackStatus,
    installLiveMapPackToActiveWorld,
    removeLiveMapPackFromActiveWorld,
    updateLiveMapSettings,
    addMapStructure,
    deleteMapStructure,
    clearMapExplored,
    downloadMapCompanionPack,
    scanMapWorldTerrain,
    focusedPlayerName,
    focusPlayer,
    clearFocusedPlayer,
    playerUndoByName,
    undoLastPlayerAction,
    onlinePlayersCount,
    lookupBedrockPlayer,
    togglePlayerOp,
    togglePlayerPresence,
    kickPlayer,
    whisperPlayer,
    runPlayerAction,
    sendPlayerMessage,
    runServerQuickAction,
    togglePlayerFreeze,
    updatePlayerTag,
    saveWaypoint,
    deleteWaypoint,
    saveAnnouncement,
    deleteAnnouncement,
    saveKit,
    deleteKit,
    giveKit,
    saveMacro,
    deleteMacro,
    runMacro,
    saveBanAppeal,
    updateModerationPolicy,
    testModerationWebhook,
    exportPlayerRecords,
    issuePlayerWarning,
    togglePlayerWarningActive,
    deletePlayerWarning,
    addPlayerNote,
    togglePlayerNotePin,
    deletePlayerNote,
    runBulkPlayerAction,
    allowlistEnabled,
    allowlistEntries,
    banEntries,
    toggleAllowlistEnabled,
    addAllowlistEntry,
    removeAllowlistEntry,
    banPlayer,
    unbanEntry,
    demoAccounts,
    addDemoAccount,
    revokeDemoAccount,
    activityEvents,

    // Notifications, Preferences, Toasts
    notifications,
    unreadNotificationCount: notifications.filter((n) => !n.read).length,
    markNotificationRead,
    markAllNotificationsRead,
    dismissNotification,
    preferences,
    setPreferences,
    toasts,
    notify,
    dismissToast,
    copyText,
  };
}

export type PanelSimulation = ReturnType<typeof usePanelSimulation>;
