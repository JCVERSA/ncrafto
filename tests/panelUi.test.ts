import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { register } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import { ClassicLevel } from 'classic-level';
import { BDS_VERSION_CATALOG } from '../src/data/bdsVersions.ts';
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
  createInitialPlayerRecords,
  createInitialPlayers,
  createInitialSnapshots,
  createInitialWorlds,
  DEFAULT_GAMERULES_SNAPSHOT,
  DEFAULT_MONITORING_SETTINGS,
  DEFAULT_RECOVERY_SETTINGS,
  DEFAULT_RESTART_SETTINGS,
  DEFAULT_SNAPSHOT_SETTINGS,
  DEFAULT_TUNNEL,
  DEFAULT_WELCOME_MESSAGE,
} from '../src/data/mockPanelData.ts';
import {
  PANEL_TABS,
  canToggleBedrockPack,
  computeOverallDiagnosticStatus,
  evaluateMonitoringAlerts,
  formatBytes,
  formatCompactPlaytime,
  formatDuration,
  isBdsVersionOlder,
  isValidDeployConfiguration,
  panelTabFromHash,
  parseServerPropertiesText,
  resolveExistingWorldDeployAction,
  roleCapabilities,
  simulateBedrockCommandResponse,
} from '../src/state/panelSimulationCore.ts';
import type { PanelSimulation } from '../src/state/usePanelSimulation.ts';
import type { PanelRole } from '../src/types/panel.ts';
import { MOTION_DURATION, MOTION_TRANSITION, NEBULA_LAYOUT_IDS } from '../src/motion/motionTokens.ts';
import {
  getExpandCollapsePreset,
  getFadePreset,
  getInteractiveButtonProps,
  getInteractiveCardProps,
  getPopoverPreset,
  getSideDrawerPreset,
  getStatusTransitionPreset,
  getViewTransitionPreset,
} from '../src/motion/motionPresets.ts';

const viteUrl = import.meta.resolve('vite');
const loaderSource = `
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { transformWithOxc } from ${JSON.stringify(viteUrl)};

export async function load(url, context, nextLoad) {
  if (url.endsWith('.css')) {
    return { format: 'module', shortCircuit: true, source: 'export default {};' };
  }
  if (url.endsWith('.tsx') || url.endsWith('.jsx')) {
    const filePath = fileURLToPath(url);
    const sourceText = await readFile(filePath, 'utf8');
    const result = await transformWithOxc(sourceText, filePath, {
      jsx: { runtime: 'automatic' },
    });
    return { format: 'module', shortCircuit: true, source: result.code };
  }
  return nextLoad(url, context);
}
`;

register(
  `data:text/javascript,${encodeURIComponent(loaderSource)}`,
  import.meta.url,
);

const { DialogProvider } = await import('../src/components/DialogProvider.tsx');
const { MotionProvider } = await import('../src/motion/MotionProvider.tsx');
const { TopHeader } = await import('../src/components/TopHeader.tsx');
const { DemoLoginView } = await import('../src/views/DemoLoginView.tsx');
const { OverviewView } = await import('../src/views/OverviewView.tsx');
const { DeployView } = await import('../src/views/DeployView.tsx');
const { WorldsView } = await import('../src/views/WorldsView.tsx');
const { DiagnosticsView } = await import('../src/views/DiagnosticsView.tsx');
const { OperationsView } = await import('../src/views/OperationsView.tsx');
const { PlayersView } = await import('../src/views/PlayersView.tsx');
const { ConsoleView } = await import('../src/views/ConsoleView.tsx');
const { LiveUptime } = await import('../src/components/LiveUptime.tsx');
const { NebulaSlider } = await import('../src/components/NebulaSlider.tsx');
const { TelemetryMetricCell } = await import('../src/components/TelemetryMetricCell.tsx');
const { DeployStageTrack } = await import('../src/components/DeployStageTrack.tsx');
const { GamerulesCard } = await import('../src/components/GamerulesCard.tsx');
const { PlayerRosterDrawer } = await import('../src/components/PlayerRosterDrawer.tsx');
const { PlayerAnalyticsPanel } = await import('../src/components/players/PlayerAnalyticsPanel.tsx');
const { PlayerToolkitPanel } = await import('../src/components/players/PlayerToolkitPanel.tsx');
const { PlayerPolicyPanel } = await import('../src/components/players/PlayerPolicyPanel.tsx');
const { MapView } = await import('../src/views/MapView.tsx');
const {
  createInitialDemoLiveMap,
  generatePreviewStructures,
  getLinkedCoords,
  hashSeedString,
  isPreviewSlimeChunk,
} = await import('../src/data/mapDefaults.ts');
const {
  COMPANION_PACK_UUID,
  LiveMapManager,
  buildCompanionPackFiles,
  getCompanionPackStatusForWorld,
  installCompanionPackToWorld,
  parseLiveMapLine,
  removeCompanionPackFromWorld,
} = await import('../server/bedrock/liveMap.ts');
const {
  createBiomeAtlasSampler,
  findNearestBiome121,
  renderBiomeAtlasBuffer,
} = await import('../src/data/biomeEngine121.ts');
const { parseBedrockLevelDatBuffer, scanWorldLevelDbToTiles } = await import('../server/bedrock/worldMapScanner.ts');

function createMockSim(role: PanelRole = 'owner'): PanelSimulation {
  const worlds = createInitialWorlds();
  const config = createInitialDeployConfig();
  const diagnostics = createInitialDiagnostics();
  const noop = () => undefined;

  return {
    backendAvailable: false,
    backendConnected: false,
    backendChecking: false,
    backendSetupRequired: false,
    backendTokenConfigured: false,
    backendRuntimeMode: 'real',
    bedrockBinaryInstalled: false,
    authError: null,
    authBusy: false,
    loginBackend: async () => false,
    setupOwner: async () => false,
    logoutBackend: async () => undefined,

    activeTab: 'overview',
    setActiveTab: noop,
    demoLocked: false,
    setDemoLocked: noop,
    unlockDemo: noop,
    role,
    demoUser: `${role}.preview`,
    switchDemoRole: noop,
    capabilities: roleCapabilities(role),

    versions: BDS_VERSION_CATALOG,
    serverStatus: 'running',
    uptimeSeconds: 3661,
    getUptimeSeconds: () => 3661,
    subscribeUptime: () => noop,
    networkMbps: { inMbps: 1.8, outMbps: 5.4 },
    diskFreeGiB: 24.5,
    setDiskFreeGiB: noop,
    pipelineStep: 'running',
    pipelineBusy: false,
    activeConfig: config,
    draftConfig: config,
    setDraftConfig: noop,
    worldSelection: { mode: 'existing', id: worlds[0].id },
    setWorldSelection: noop,
    worlds,
    activeWorld: worlds[0],
    packs: createInitialPacks(),
    startServer: noop,
    stopServer: noop,
    restartServer: noop,
    switchWorldInstance: noop,
    saveDraftSettingsOnly: noop,
    simulateDeploy: noop,

    renameWorld: noop,
    assignWorldVersion: noop,
    updateWorldConfiguration: noop,
    migrateWorldVersion: noop,
    deleteWorld: noop,
    importSimulatedWorld: () => worlds[0],
    importWorldArchive: async () => true,
    exportWorldArchive: async () => true,
    togglePack: noop,
    importSimulatedPack: noop,
    importPackArchive: async () => true,

    metricHistory: createInitialMetricHistory(),
    currentCpuPercent: 22.4,
    currentMemoryBytes: Math.round(1.5 * 1024 ** 3),
    consoleLogs: createInitialConsoleLogs(),
    consoleConnected: 'connected',
    consolePaused: false,
    pausedBufferCount: 0,
    sendConsoleCommand: noop,
    togglePauseConsole: noop,
    clearConsoleView: noop,
    reconnectConsole: noop,

    diagnostics,
    diagnosticReports: createInitialDiagnosticReports(),
    diagnosticsRunning: false,
    diagnosticsProgress: 0,
    activeDiagnosticCheckId: null,
    rerunDiagnostics: noop,
    runSingleDiagnosticCheck: noop,
    toggleSimulatedFault: noop,
    exportDiagnosticsReport: async () => true,

    tunnel: DEFAULT_TUNNEL,
    lastProbe: {
      status: 'reachable',
      source: 'tunnel',
      target: 'play.nebula-demo.net:19132',
      latencyMs: 18,
      serverName: config.serverName,
      checkedAt: '2026-02-22T18:10:00.000Z',
      message: 'Simulated pong OK',
    },
    networkProbeRunning: false,
    portwarpRetrying: false,
    runNetworkProbe: noop,
    retryPortwarpSetup: async () => undefined,
    startPlayitSetup: async () => undefined,
    switchTunnelProvider: noop,
    snapshots: createInitialSnapshots(),
    snapshotCreating: false,
    snapshotSettings: DEFAULT_SNAPSHOT_SETTINGS,
    setSnapshotSettings: noop,
    updateSnapshotSettings: noop,
    createSnapshot: noop,
    restoreSnapshot: noop,
    deleteSnapshot: noop,
    downloadSnapshotArchive: async () => true,
    restartSettings: DEFAULT_RESTART_SETTINGS,
    setRestartSettings: noop,
    updateRestartSettings: noop,
    recoverySettings: DEFAULT_RECOVERY_SETTINGS,
    setRecoverySettings: noop,
    updateRecoverySettings: noop,
    recoveryState: { phase: 'idle', attempts: 0, lastError: null },
    simulateCrashRecovery: noop,
    monitoringSettings: DEFAULT_MONITORING_SETTINGS,
    setMonitoringSettings: noop,
    updateMonitoringSettings: noop,
    monitoringAlerts: [],
    welcomeMessage: DEFAULT_WELCOME_MESSAGE,
    updateWelcomeMessage: async () => true,
    testWelcomeMessage: async () => true,
    gamerules: DEFAULT_GAMERULES_SNAPSHOT,
    updateGamerules: async () => true,
    syncGamerulesFromServer: async () => true,
    players: createInitialPlayers(),
    onlinePlayersCount: createInitialPlayers().filter((p) => p.online).length,
    lookupBedrockPlayer: async () => ({
      ok: true as const,
      data: {
        xuid: '2535408392300798',
        name: 'Jcexans3575',
        uuid: null,
        source: 'mc-api.io' as const,
        cachedAt: null,
      },
    }),
    togglePlayerOp: noop,
    togglePlayerPresence: noop,
    kickPlayer: noop,
    whisperPlayer: noop,
    runPlayerAction: async () => true,
    playerRecords: createInitialPlayerRecords(),
    liveMap: createInitialDemoLiveMap(createInitialPlayers()),
    liveMapPackStatus: {
      worldFolder: 'Aetheria',
      installed: false,
      active: false,
      version: null,
      folderName: 'nebula_map_bridge',
    },
    refreshLiveMapPackStatus: async () => undefined,
    installLiveMapPackToActiveWorld: async () => true,
    removeLiveMapPackFromActiveWorld: async () => true,
    updateLiveMapSettings: async () => true,
    addMapStructure: async () => true,
    deleteMapStructure: async () => true,
    clearMapExplored: async () => true,
    downloadMapCompanionPack: async () => true,
    scanMapWorldTerrain: async () => true,
    focusedPlayerName: null,
    focusPlayer: noop,
    clearFocusedPlayer: noop,
    playerUndoByName: {},
    undoLastPlayerAction: async () => true,
    sendPlayerMessage: async () => true,
    runServerQuickAction: async () => true,
    togglePlayerFreeze: async () => true,
    updatePlayerTag: async () => true,
    saveWaypoint: async () => true,
    deleteWaypoint: async () => true,
    saveAnnouncement: async () => true,
    deleteAnnouncement: async () => true,
    saveKit: async () => true,
    deleteKit: async () => true,
    giveKit: async () => true,
    saveMacro: async () => true,
    deleteMacro: async () => true,
    runMacro: async () => true,
    saveBanAppeal: async () => true,
    updateModerationPolicy: async () => true,
    testModerationWebhook: async () => true,
    exportPlayerRecords: async () => true,
    issuePlayerWarning: async () => ({ ok: true }),
    togglePlayerWarningActive: async () => undefined,
    deletePlayerWarning: async () => undefined,
    addPlayerNote: async () => ({ ok: true }),
    togglePlayerNotePin: async () => undefined,
    deletePlayerNote: async () => undefined,
    runBulkPlayerAction: async (req) => ({
      action: req.action,
      total: req.playerNames.length,
      succeeded: req.playerNames,
      failed: [],
    }),
    allowlistEnabled: false,
    allowlistEntries: createInitialAllowlist(),
    banEntries: createInitialBans(),
    toggleAllowlistEnabled: noop,
    addAllowlistEntry: () => ({ ok: true }),
    removeAllowlistEntry: noop,
    banPlayer: () => ({ ok: true }),
    unbanEntry: noop,
    demoAccounts: createInitialDemoAccounts(),
    addDemoAccount: noop,
    revokeDemoAccount: noop,
    activityEvents: createInitialActivityEvents(),

    notifications: createInitialNotifications(),
    unreadNotificationCount: 1,
    markNotificationRead: noop,
    markAllNotificationsRead: noop,
    dismissNotification: noop,
    preferences: {
      autoScrollConsole: true,
      compactDensity: false,
      showMetricSeconds: true,
      ambientGlow: true,
      sidebarCollapsed: false,
    },
    setPreferences: noop,
    toasts: [],
    notify: noop,
    dismissToast: noop,
    copyText: async () => undefined,
  };
}

test('panelSimulationCore enforces 8 tabs, validation, diagnostic aggregation, pack dependencies, and simulated Bedrock commands', () => {
  assert.deepEqual(
    PANEL_TABS.map((t) => t.id),
    ['overview', 'deploy', 'worlds', 'players', 'map', 'diagnostics', 'operations', 'console'],
  );
  assert.equal(panelTabFromHash('#overview'), 'overview');
  assert.equal(panelTabFromHash('#console'), 'console');
  assert.equal(panelTabFromHash('#pixel-studio'), null);

  assert.equal(formatBytes(null), 'unknown');
  assert.equal(formatBytes(42 * 1024 * 1024), '42 MiB');
  assert.equal(formatDuration(3661), '01:01:01');
  assert.equal(formatDuration(90061), '1d 01:01:01');

  const valid = createInitialDeployConfig();
  assert.equal(isValidDeployConfiguration(valid), true);
  assert.equal(isValidDeployConfiguration({ ...valid, eulaAccepted: false }), false);
  assert.equal(isValidDeployConfiguration({ ...valid, adminXuids: ['Jcexans3575'] }), true);
  assert.equal(isValidDeployConfiguration({ ...valid, adminXuids: ['bad!tag'] }), false);

  const checks = createInitialDiagnostics();
  assert.equal(computeOverallDiagnosticStatus(checks), 'warning');
  assert.equal(
    computeOverallDiagnosticStatus(checks.map((c) => ({ ...c, status: 'ok' }))),
    'ok',
  );
  assert.equal(
    computeOverallDiagnosticStatus([...checks, { ...checks[0], id: 'err', status: 'failed' }]),
    'failed',
  );

  const alerts = evaluateMonitoringAlerts({
    cpuPercent: 90,
    memoryBytes: 7 * 1024 ** 3,
    diskFreeGiB: 3,
    settings: DEFAULT_MONITORING_SETTINGS,
    nowIso: '2026-02-22T18:00:00.000Z',
  });
  assert.equal(alerts.length, 3);

  const packs = createInitialPacks().filter((p) => p.worldId === 'world-aetheria');
  const behaviorPack = packs.find((p) => p.kind === 'behavior')!;
  const resourcePack = packs.find((p) => p.kind === 'resource')!;
  assert.equal(canToggleBedrockPack(resourcePack, packs).allowed, false);
  assert.equal(canToggleBedrockPack(behaviorPack, packs).allowed, true);

  const reply = simulateBedrockCommandResponse('list', {
    serverStatus: 'running',
    serverName: 'Nebula Craft',
    version: '1.21.130.4',
    worldName: 'Aetheria',
    players: createInitialPlayers(),
  });
  assert.match(reply.lines[0], /players online \(simulated\)/);
});

test('deploy of an existing world routes to start, switch, or version-first instead of a 409 dead end', async () => {
  const active = { levelName: 'itachi2', version: '1.20.80.05' };
  const world = (folder: string, version: string | null) => ({ folder, version });

  // Same folder and version as the installed instance: Deploy starts it.
  assert.equal(resolveExistingWorldDeployAction(world('itachi2', '1.20.80.05'), active), 'start');
  // No BDS binary installed yet: must deploy BDS first even if activeConfig has the same version.
  assert.equal(resolveExistingWorldDeployAction(world('itachi2', '1.20.80.05'), active, false), 'deploy-version-first');
  // Imported world, right BDS version, different folder: Worlds → Switch World owns it.
  assert.equal(resolveExistingWorldDeployAction(world('ncraft_939e960a', '1.20.80.05'), active), 'switch');
  assert.equal(resolveExistingWorldDeployAction(world('ncraft_939e960a', '1.20.80.05'), active, false), 'deploy-version-first');
  // Imported world bound to another BDS version: that version must be deployed first.
  assert.equal(resolveExistingWorldDeployAction(world('ncraft_939e960a', '1.21.0.03'), active), 'deploy-version-first');
  // No version yet, or no active instance: nothing can be resumed.
  assert.equal(resolveExistingWorldDeployAction(world('ncraft_939e960a', null), active), 'deploy-version-first');
  assert.equal(resolveExistingWorldDeployAction(world('ncraft_939e960a', '1.20.80.05'), null), 'deploy-version-first');
  // Deleted selection.
  assert.equal(resolveExistingWorldDeployAction(undefined, active), 'unavailable');
  assert.equal(resolveExistingWorldDeployAction(null, null), 'unavailable');

  // The API contract stays a refusal (switch journal + rollback live there), so the
  // panel must never reach it with an existing selection.
  const routes = await readFile(path.resolve('server/routes/server.routes.ts'), 'utf8');
  assert.match(routes, /if \(selection\.mode === 'existing'\) \{/);
  assert.match(routes, /Switch World/);

  // The panel resolves the choice before the request, never after the refusal.
  const hook = await readFile(path.resolve('src/state/usePanelSimulation.ts'), 'utf8');
  assert.match(hook, /if \(worldSelection\.mode === 'existing'\) \{[\s\S]{0,900}?resolveExistingWorldDeployAction\(target, activeConfig, bedrockBinaryInstalled\)/);
  assert.ok(
    hook.indexOf('resolveExistingWorldDeployAction(target, activeConfig, bedrockBinaryInstalled)') < hook.indexOf("'/api/server/deploy'"),
    'the existing-world decision must run before the deploy request',
  );
  assert.match(hook, /saveDraftSettingsOnly[\s\S]{0,2000}?\/api\/server\/worlds\//);

  const worldsView = await readFile(path.resolve('src/views/WorldsView.tsx'), 'utf8');
  assert.match(worldsView, /Save Properties/);
});

test('world migration is offered only forward, and the panel wires it to the confirmed endpoint', async () => {
  // A world can follow a newer installed build, never an older one.
  assert.equal(isBdsVersionOlder('1.20.80.05', '1.21.131.1'), true);
  assert.equal(isBdsVersionOlder('1.21.131.1', '1.20.80.05'), false);
  assert.equal(isBdsVersionOlder('1.21.131.1', '1.21.131.1'), false);
  assert.equal(isBdsVersionOlder('1.9.0', '1.10.0'), true);
  assert.equal(isBdsVersionOlder('not-a-version', '1.21.131.1'), false);

  const worldsView = await readFile(path.resolve('src/views/WorldsView.tsx'), 'utf8');
  assert.match(worldsView, /sim\.migrateWorldVersion\(world\.id, sim\.activeConfig\.version\)/);
  assert.match(worldsView, /isBdsVersionOlder\(world\.version, sim\.activeConfig\.version\)/);

  const hook = await readFile(path.resolve('src/state/usePanelSimulation.ts'), 'utf8');
  assert.match(hook, /\/api\/server\/worlds\/\$\{encodeURIComponent\(worldId\)\}\/upgrade/);
  assert.match(hook, /confirm: 'UPGRADE_BEDROCK_WORLD'/);

  const routes = await readFile(path.resolve('server/routes/server.routes.ts'), 'utf8');
  assert.match(routes, /request\.body\?\.confirm !== 'UPGRADE_BEDROCK_WORLD'/);
  // "Start this world" reuses the switch journal instead of booting whatever is active.
  assert.match(routes, /pipeline\.switchWorld\(requestedWorldId\)/);
  assert.match(routes, /request\.body\?\.worldId/);
  // The safety snapshot must precede the manifest change.
  assert.ok(
    routes.indexOf('snapshots.createSnapshot(plan.id') < routes.indexOf('applyVersionUpgrade(plan.id'),
    'a snapshot must be taken before the world is re-pointed',
  );
});

test('DemoLoginView clearly marks Demo Mode without real credentials', () => {
  const html = renderToStaticMarkup(
    h(DemoLoginView, {
      initialRole: 'operator',
      onEnterDemo: () => undefined,
    }),
  );
  assert.match(html, /Demo Mode/i);
  assert.match(html, /Enter Demo Dashboard/);
  assert.doesNotMatch(html, /type="password"/);
  assert.doesNotMatch(html, /aria-label="Schematic figure view"/);
  assert.doesNotMatch(html, /03 \/ 03/);
  assert.doesNotMatch(html, /01 \/ 03/);
});

test('All six dashboard views render cleanly and enforce role-based gating and redactions', () => {
  const ownerSim = createMockSim('owner');
  const viewerSim = createMockSim('viewer');

  const overviewHtml = renderToStaticMarkup(h(DialogProvider, null, h(OverviewView, { sim: viewerSim })));
  assert.match(overviewHtml, /Redacted \(viewer\)/);

  const deployViewerHtml = renderToStaticMarkup(h(DialogProvider, null, h(DeployView, { sim: viewerSim })));
  assert.match(deployViewerHtml, /Only Admin or Owner accounts can edit operator XUIDs/);
  assert.match(deployViewerHtml, /Join Welcome Message/);
  assert.match(deployViewerHtml, /rubber-segment/);

  const worldsViewerHtml = renderToStaticMarkup(h(DialogProvider, null, h(WorldsView, { sim: viewerSim })));
  assert.match(worldsViewerHtml, /worlds\/Aetheria/);
  assert.match(worldsViewerHtml, /Packs \(4\)/);
  assert.match(worldsViewerHtml, /Restore Snapshot/);
  assert.match(worldsViewerHtml, /rubber-segment/);

  const diagHtml = renderToStaticMarkup(h(DialogProvider, null, h(DiagnosticsView, { sim: ownerSim })));
  assert.match(diagHtml, /Degraded/);
  assert.match(diagHtml, /420 ms/);
  assert.doesNotMatch(diagHtml, />Healthy</);
  assert.match(diagHtml, /rubber-segment/);

  const opsViewerHtml = renderToStaticMarkup(h(DialogProvider, null, h(OperationsView, { sim: viewerSim })));
  assert.match(opsViewerHtml, /Redacted · viewer/);
  assert.doesNotMatch(opsViewerHtml, /Download \.zip/);
  assert.match(opsViewerHtml, /rubber-segment/);

  const opsOwnerHtml = renderToStaticMarkup(h(DialogProvider, null, h(OperationsView, { sim: ownerSim })));
  assert.match(opsOwnerHtml, /Download \.zip/);
  assert.match(opsOwnerHtml, /Join Welcome Message/);
  assert.match(opsOwnerHtml, /Save Welcome Message/);
  assert.match(opsOwnerHtml, /Panel Accounts/);
  assert.match(opsOwnerHtml, /Activity Log/);

  const playersOwnerHtml = renderToStaticMarkup(h(DialogProvider, null, h(PlayersView, { sim: ownerSim })));
  assert.match(playersOwnerHtml, /Player Manager/);
  assert.match(playersOwnerHtml, /Live Roster/);
  assert.match(playersOwnerHtml, /Live Feed/);
  assert.match(playersOwnerHtml, /Analytics/);
  assert.match(playersOwnerHtml, /Toolkit/);
  assert.match(playersOwnerHtml, /Policy/);
  assert.match(playersOwnerHtml, /Broadcast/);
  assert.match(playersOwnerHtml, /Export CSV/);

  const consoleHtml = renderToStaticMarkup(h(DialogProvider, null, h(ConsoleView, { sim: ownerSim })));
  assert.match(consoleHtml, /Live Bedrock console stream/);
  assert.match(consoleHtml, /Send Command/);
  assert.match(consoleHtml, /rubber-segment/);
});

test('Frontend sources remain standalone, self-hosted, and free of Pixel Studio or backend remnants', async () => {
  const [indexHtml, appTsx, pkgJson] = await Promise.all([
    readFile(path.resolve('index.html'), 'utf8'),
    readFile(path.resolve('src/App.tsx'), 'utf8'),
    readFile(path.resolve('package.json'), 'utf8'),
  ]);
  assert.doesNotMatch(indexHtml, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.doesNotMatch(appTsx, /PixelStudio/);
  assert.doesNotMatch(pkgJson, /gifenc|@google\/genai|bedrock-protocol|prismarine-auth|raknet-node/);
});

test('Nebula Motion system provides calibrated tokens and honors reduced-motion presets', () => {
  assert.ok(MOTION_DURATION.fast > 0 && MOTION_DURATION.fast <= 0.16);
  assert.ok(MOTION_DURATION.standard >= MOTION_DURATION.fast);
  assert.ok(MOTION_DURATION.view >= 0.16 && MOTION_DURATION.view <= 0.24);
  assert.ok(MOTION_DURATION.expand >= 0.18 && MOTION_DURATION.expand <= 0.26);
  assert.ok(MOTION_DURATION.context >= 0.22 && MOTION_DURATION.context <= 0.30);
  assert.equal(MOTION_TRANSITION.reduced.duration, 0.08);
  assert.ok(NEBULA_LAYOUT_IDS.sidebarActiveSurface.length > 0);
  assert.ok(NEBULA_LAYOUT_IDS.commandPaletteHighlight.length > 0);

  assert.deepEqual(getInteractiveButtonProps(true, false, false), {});
  assert.deepEqual(getInteractiveButtonProps(false, true, false), {});
  const desktopButtonProps = getInteractiveButtonProps(false, false, false);
  assert.equal(desktopButtonProps.whileHover, undefined);
  assert.deepEqual(desktopButtonProps.whileTap, { scale: 0.985 });
  const touchProps = getInteractiveButtonProps(false, false, true);
  assert.equal(touchProps.whileHover, undefined);
  assert.deepEqual(touchProps.whileTap, { scale: 0.985 });
  assert.equal(touchProps.transition, MOTION_TRANSITION.instant);
  assert.equal(getInteractiveCardProps(false, false, false).whileHover, undefined);

  const viewPreset = getViewTransitionPreset(false);
  assert.equal(viewPreset.initial, 'initial');
  assert.equal(viewPreset.animate, 'animate');
  assert.equal(viewPreset.exit, 'exit');
  assert.equal(getViewTransitionPreset(true).initial, false);

  const popoverPreset = getPopoverPreset(false, 'top right');
  assert.deepEqual(popoverPreset.style, { transformOrigin: 'top right' });
  assert.equal(getPopoverPreset(true, 'top right').initial, false);

  const sideDrawerPreset = getSideDrawerPreset(false);
  assert.equal(sideDrawerPreset.initial, 'initial');
  assert.equal(sideDrawerPreset.animate, 'animate');
  assert.equal(getSideDrawerPreset(true).initial, false);

  const reducedExpand = getExpandCollapsePreset(true);
  assert.equal(reducedExpand.initial, false);
  assert.deepEqual(reducedExpand.animate, {
    opacity: 1,
    height: 'auto',
    transition: MOTION_TRANSITION.reduced,
  });

  const reducedStatus = getStatusTransitionPreset(true);
  assert.equal(reducedStatus.initial, false);

  const reducedFade = getFadePreset(true);
  assert.equal(reducedFade.initial, false);
  assert.equal(reducedFade.transition, MOTION_TRANSITION.reduced);
});

test('TopHeader, MotionProvider, Diagnostics sweep, and Operations snapshot creating states render cleanly', () => {
  const ownerSim = createMockSim('owner');
  const firstCheckId = ownerSim.diagnostics[0]?.id ?? 'chk-bds-bin';

  const headerHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(TopHeader, {
        activeTab: 'overview',
        serverStatus: 'running',
        role: 'owner',
        demoUser: 'owner.preview',
        canOperate: true,
        pipelineBusy: false,
        notifications: ownerSim.notifications,
        unreadCount: 1,
        mobileNavOpen: false,
        onOpenMobileNav: () => undefined,
        onSwitchRole: () => undefined,
        onSelectTab: () => undefined,
        onStartServer: () => undefined,
        onStopServer: () => undefined,
        onMarkAllRead: () => undefined,
        onDismissNotification: () => undefined,
        onOpenSettings: () => undefined,
        onOpenAbout: () => undefined,
        onOpenCommandPalette: () => undefined,
        onLockDemo: () => undefined,
      }),
    ),
  );
  assert.match(headerHtml, /Find a control\.\.\./);
  assert.match(headerHtml, /⌘K/);
  assert.match(headerHtml, /Open navigation menu/);
  assert.match(headerHtml, /Notifications/);
  assert.match(headerHtml, /Account menu/);

  const diagRunningHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(
        DialogProvider,
        null,
        h(DiagnosticsView, {
          sim: {
            ...ownerSim,
            diagnosticsRunning: true,
            diagnosticsProgress: 45,
            activeDiagnosticCheckId: firstCheckId,
          },
        }),
      ),
    ),
  );
  assert.match(diagRunningHtml, /Running Sweep \(45%\)/);
  assert.match(diagRunningHtml, /Checking…/);
  assert.match(diagRunningHtml, /uiv-wordload/);
  assert.match(diagRunningHtml, /loading/);

  const opsCreatingHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(
        DialogProvider,
        null,
        h(OperationsView, {
          sim: {
            ...ownerSim,
            snapshotCreating: true,
          },
        }),
      ),
    ),
  );
  assert.match(opsCreatingHtml, /Capturing…/);
});

test('Signature Nebula Craft components render cohesive identity and telemetry markup', async () => {
  const ownerSim = createMockSim('owner');
  const { SidebarNav } = await import('../src/components/SidebarNav.tsx');
  const { ServerIdentityDeck } = await import('../src/components/ServerIdentityDeck.tsx');
  const { BdsVersionBadge } = await import('../src/components/BdsVersionBadge.tsx');
  const { TelemetryMetricCell } = await import('../src/components/TelemetryMetricCell.tsx');
  const { NebulaEmptyState } = await import('../src/components/NebulaEmptyState.tsx');
  const { DeployStageTrack } = await import('../src/components/DeployStageTrack.tsx');

  const sidebarHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(SidebarNav, {
        activeTab: 'overview',
        onSelectTab: () => undefined,
        serverStatus: 'running',
        bdsVersion: ownerSim.activeConfig.version,
        activeWorldName: 'Aetheria',
        role: 'owner',
        demoUser: 'owner.preview',
        collapsed: false,
        onToggleCollapse: () => undefined,
        onOpenSettings: () => undefined,
        onOpenAbout: () => undefined,
        onLockDemo: () => undefined,
      }),
    ),
  );
  assert.match(sidebarHtml, /Workspace/);
  assert.match(sidebarHtml, /Runtime/);
  assert.match(sidebarHtml, /Aetheria/);
  assert.match(sidebarHtml, /1\.21\.130\.4/);

  const deckHtml = renderToStaticMarkup(
    h(MotionProvider, null, h(ServerIdentityDeck, { sim: ownerSim })),
  );
  assert.match(deckHtml, /Online/);
  assert.match(deckHtml, /Linux/);
  assert.match(deckHtml, /play\.nebula-demo\.net:19132/);

  const badgeHtml = renderToStaticMarkup(h(BdsVersionBadge, { version: null }));
  assert.match(badgeHtml, /Unassigned/);

  const metricHtml = renderToStaticMarkup(
    h(TelemetryMetricCell, {
      label: 'CPU Utilization',
      targetLabel: '< 85%',
      value: '42.0',
      unit: '%',
      meterPercent: 42,
      thresholdPercent: 85,
    }),
  );
  assert.match(metricHtml, /role="progressbar"/);
  assert.match(metricHtml, /CPU Utilization/);

  const emptyHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(NebulaEmptyState, {
        title: 'No matching worlds',
        description: 'Reset your search.',
        actionLabel: 'Reset',
        onAction: () => undefined,
        motif: 'world',
      }),
    ),
  );
  assert.match(emptyHtml, /No matching worlds/);
  assert.match(emptyHtml, /Reset/);

  const trackHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(DeployStageTrack, {
        pipelineStep: 'extracting',
        pipelineBusy: true,
        variant: 'grid',
      }),
    ),
  );
  assert.match(trackHtml, /Active/);
});

test('Connected UI System renders seamless sidebar corners, joined expandables, connected tabs, and selection bridges', async () => {
  const ownerSim = createMockSim('owner');
  const { SidebarNav } = await import('../src/components/SidebarNav.tsx');
  const { MobileNavDrawerContent } = await import('../src/components/MobileNavDrawer.tsx');
  const { ConnectedExpandable } = await import('../src/components/ConnectedExpandable.tsx');
  const { ConnectedTabs } = await import('../src/components/ConnectedTabs.tsx');

  // 1. SidebarNav connected state across all 6 tabs (expanded + collapsed)
  for (const tab of PANEL_TABS) {
    const isCollapsed = tab.id === 'console';
    const html = renderToStaticMarkup(
      h(
        MotionProvider,
        null,
        h(SidebarNav, {
          activeTab: tab.id,
          onSelectTab: () => undefined,
          serverStatus: 'running',
          bdsVersion: ownerSim.activeConfig.version,
          activeWorldName: 'Aetheria',
          role: 'owner',
          demoUser: 'owner.preview',
          collapsed: isCollapsed,
          onToggleCollapse: () => undefined,
          onOpenSettings: () => undefined,
          onOpenAbout: () => undefined,
          onLockDemo: () => undefined,
        }),
      ),
    );
    const activeLinks = html.match(/class="[^"]*\bnc-sidebar-link\b[^"]*\bis-active\b[^"]*"/g) ?? [];
    const currentPages = html.match(/aria-current="page"/g) ?? [];
    assert.equal(activeLinks.length, 1, `expected single active link for tab ${tab.id}`);
    assert.equal(currentPages.length, 1, `expected single aria-current="page" for tab ${tab.id}`);
    assert.match(html, /nc-sidebar-aside/);
    if (isCollapsed) {
      assert.match(html, /data-collapsed="true"/);
      assert.equal((html.match(/aria-label="Expand sidebar"/g) ?? []).length, 1);
      assert.match(html, /aria-label="Expand sidebar"[^>]*aria-expanded="false"/);
    } else {
      assert.match(html, /data-collapsed="false"/);
      assert.match(html, /aria-label="Toggle sidebar"/);
      assert.match(html, /aria-label="Collapse sidebar"/);
    }
  }

  // 2. MobileNavDrawerContent renders mobile-original Bento tiles, Connected Status Strip, Quick Switcher, and RBAC server controls
  const mobileDrawerHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(MobileNavDrawerContent, {
        onClose: () => undefined,
        activeTab: 'deploy',
        onSelectTab: () => undefined,
        serverStatus: 'running',
        bdsVersion: ownerSim.activeConfig.version,
        activeWorldName: 'Aetheria',
        activeWorldId: ownerSim.worlds[0]?.id,
        worlds: ownerSim.worlds,
        canOperate: true,
        pipelineBusy: false,
        onSwitchWorld: () => undefined,
        onStartServer: () => undefined,
        onStopServer: () => undefined,
        onRestartServer: () => undefined,
        role: 'owner',
        demoUser: 'owner.preview',
        onOpenSettings: () => undefined,
        onOpenAbout: () => undefined,
        onLockDemo: () => undefined,
      }),
    ),
  );
  assert.doesNotMatch(mobileDrawerHtml, /nc-sidebar-link/);
  assert.match(mobileDrawerHtml, /nc-bento-shell/);
  assert.match(mobileDrawerHtml, /nc-bento-tile[^"]*is-active/);
  assert.match(mobileDrawerHtml, /nc-bento-status-strip/);
  assert.match(mobileDrawerHtml, /Quick Instance Switcher/);
  assert.match(mobileDrawerHtml, /Stop Server/);
  assert.match(mobileDrawerHtml, /Restart/);
  assert.match(mobileDrawerHtml, /aria-current="page"/);
  assert.match(mobileDrawerHtml, /Workspace/);
  assert.match(mobileDrawerHtml, /Runtime/);
  assert.match(mobileDrawerHtml, /Settings/);
  assert.match(mobileDrawerHtml, /About/);

  const mobileViewerDrawerHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(MobileNavDrawerContent, {
        onClose: () => undefined,
        activeTab: 'overview',
        onSelectTab: () => undefined,
        serverStatus: 'stopped',
        bdsVersion: ownerSim.activeConfig.version,
        activeWorldName: 'Aetheria',
        worlds: ownerSim.worlds,
        canOperate: false,
        role: 'viewer',
        demoUser: 'guest.view',
        onOpenSettings: () => undefined,
        onOpenAbout: () => undefined,
        onLockDemo: () => undefined,
      }),
    ),
  );
  assert.match(mobileViewerDrawerHtml, /Controls locked/);
  assert.doesNotMatch(mobileViewerDrawerHtml, /Stop Server/);

  // 3. ConnectedExpandable mounts joined surfaces and preserves child DOM when collapsed
  const collapsedExpandableHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(ConnectedExpandable, {
        tone: 'canvas',
        defaultExpanded: false,
        preserveState: true,
        header: 'Server Section',
        children: h('input', { type: 'text', defaultValue: 'preserved-world' }),
      }),
    ),
  );
  assert.match(collapsedExpandableHtml, /nc-joined nc-joined--canvas/);
  assert.match(collapsedExpandableHtml, /aria-expanded="false"/);
  assert.match(collapsedExpandableHtml, /role="region"/);
  assert.match(collapsedExpandableHtml, /value="preserved-world"/);

  const nestedExpandedHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(ConnectedExpandable, {
        tone: 'nested',
        defaultExpanded: true,
        header: 'Telemetry Data',
        children: h('div', null, 'Sample points'),
      }),
    ),
  );
  assert.match(nestedExpandedHtml, /nc-joined nc-joined--nested is-expanded/);
  assert.match(nestedExpandedHtml, /aria-expanded="true"/);

  // 4. ConnectedTabs wires WAI-ARIA tablist/tab/tabpanel and renders active bridge
  const tabsHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(ConnectedTabs, {
        ariaLabel: 'Inspector tabs',
        layoutId: 'test-connected-tab',
        value: 'packs',
        onChange: () => undefined,
        tabs: [
          { value: 'overview', label: 'Overview' },
          { value: 'packs', label: 'Packs', badge: 4 },
        ],
        children: h('div', null, 'Pack list content'),
      }),
    ),
  );
  assert.match(tabsHtml, /role="tablist"/);
  assert.match(tabsHtml, /role="tab"/);
  assert.match(tabsHtml, /aria-selected="true"/);
  assert.match(tabsHtml, /nc-connected-tabs__bridge/);
  assert.match(tabsHtml, /role="tabpanel"/);

  // 5. Worlds, Diagnostics, Operations Connected UI markup verification
  const worldsHtml = renderToStaticMarkup(h(DialogProvider, null, h(WorldsView, { sim: ownerSim })));
  assert.match(worldsHtml, /nc-world-row--selected/);
  assert.match(worldsHtml, /nc-connected-tabs__panel/);
  assert.match(worldsHtml, /role="combobox"[^>]*aria-label="Filter by packs"/);
  assert.match(worldsHtml, /role="combobox"[^>]*aria-label="Sort worlds"/);

  const diagHtml = renderToStaticMarkup(h(DialogProvider, null, h(DiagnosticsView, { sim: ownerSim })));
  assert.match(diagHtml, /Inspect .* probe/);
  assert.match(diagHtml, /aria-pressed="true"/);

  const opsHtml = renderToStaticMarkup(h(DialogProvider, null, h(OperationsView, { sim: ownerSim })));
  assert.match(opsHtml, /nc-joined nc-joined--nested/);
  assert.match(opsHtml, /nc-joined nc-joined--canvas/);
  assert.match(opsHtml, /Host Free Disk/);
  assert.match(opsHtml, /aria-label="Operations sections"/);
  assert.match(opsHtml, /aria-current="location"/);
  assert.match(opsHtml, /nc-sliding-indicator/);
});

test('LiveUptime, NebulaSlider, and GPU scaleX meters render isolated performant markup', () => {
  const clockHtml = renderToStaticMarkup(
    h(LiveUptime, { uptimeSeconds: 3661, running: true, format: 'clock' }),
  );
  assert.equal(clockHtml, '01:01:01');

  const shortHtml = renderToStaticMarkup(
    h(LiveUptime, { uptimeSeconds: 125, running: true, format: 'short' }),
  );
  assert.equal(shortHtml, '2m 5s');

  const stoppedHtml = renderToStaticMarkup(
    h(LiveUptime, { uptimeSeconds: 3661, running: false, format: 'short' }),
  );
  assert.equal(stoppedHtml, 'Stopped');

  const sliderHtml = renderToStaticMarkup(
    h(NebulaSlider, {
      min: 0,
      max: 100,
      value: 45,
      onChange: () => undefined,
      ariaLabel: 'CPU threshold',
      formatReadout: (v) => `${v}%`,
    }),
  );
  assert.match(sliderHtml, /type="range"/);
  assert.match(sliderHtml, /--slider-ratio:0\.4500/);
  assert.match(sliderHtml, /nc-slider__fill/);
  assert.match(sliderHtml, /45%/);

  const metricHtml = renderToStaticMarkup(
    h(TelemetryMetricCell, {
      label: 'CPU Load',
      value: '50%',
      meterPercent: 50,
    }),
  );
  assert.match(metricHtml, /origin-left/);
  assert.match(metricHtml, /scaleX\(0\.5000\)/);
  assert.doesNotMatch(metricHtml, /transition-\[width\]/);

  const stageHtml = renderToStaticMarkup(
    h(MotionProvider, null, h(DeployStageTrack, { pipelineStep: 'running', pipelineBusy: false })),
  );
  assert.match(stageHtml, /origin-left/);
  assert.match(stageHtml, /scaleX\(1\.0000\)/);
  assert.doesNotMatch(stageHtml, /transition-\[width\]/);
  assert.match(stageHtml, /branched-menu/);
  assert.match(stageHtml, /branched-menu__reach/);
  assert.match(stageHtml, /Stage &amp; Verify/);
  assert.match(stageHtml, /Swap &amp; Configure/);
  assert.match(stageHtml, /Boot &amp; Health/);
  assert.match(stageHtml, /3\/3/);
  assert.match(stageHtml, /Instance online:/);
});

test('All 12 Uiverse components render cleanly across views with real Nebula Craft bindings and MIT attributions', async () => {
  const ownerSim = createMockSim('owner');

  const { AnimatedCopyButton } = await import('../src/components/uiverse/AnimatedCopyButton.tsx');
  const { AnimatedDemoButton } = await import('../src/components/uiverse/AnimatedDemoButton.tsx');
  const { AnimatedLaunchButton } = await import('../src/components/uiverse/AnimatedLaunchButton.tsx');
  const { ExpandableUtilityMenu } = await import('../src/components/uiverse/ExpandableUtilityMenu.tsx');
  const { InteractiveThreeCards } = await import('../src/components/uiverse/InteractiveThreeCards.tsx');
  const { AnimatedSearchInput } = await import('../src/components/uiverse/AnimatedSearchInput.tsx');
  const { AnimatedWordLoader } = await import('../src/components/uiverse/AnimatedWordLoader.tsx');
  const { AnimatedHamburger } = await import('../src/components/uiverse/AnimatedHamburger.tsx');
  const { ThreeBallLoader } = await import('../src/components/uiverse/ThreeBallLoader.tsx');
  const { PixelArtSwitch } = await import('../src/components/uiverse/PixelArtSwitch.tsx');
  const { MinimalToggleSwitch } = await import('../src/components/uiverse/MinimalToggleSwitch.tsx');
  const { InteractiveCalendarCard } = await import('../src/components/uiverse/InteractiveCalendarCard.tsx');

  // 1-3 + 7 in DeployView
  const deployIdleHtml = renderToStaticMarkup(
    h(MotionProvider, null, h(DialogProvider, null, h(DeployView, { sim: ownerSim }))),
  );
  assert.match(deployIdleHtml, /uiv-copy-btn/);
  assert.match(deployIdleHtml, /uiv-copy-btn__drawer--top/);
  assert.match(deployIdleHtml, /play\.nebula-demo\.net:19132/);
  assert.match(deployIdleHtml, /uiv-demo-btn/);
  assert.match(deployIdleHtml, /uiv-demo-btn__ping/);
  assert.match(deployIdleHtml, /Preview server\.properties/);
  assert.match(deployIdleHtml, /uiv-launch-btn/);
  assert.doesNotMatch(deployIdleHtml, /uiv-wordload/);

  const deployBusyHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(
        DialogProvider,
        null,
        h(DeployView, {
          sim: { ...ownerSim, pipelineBusy: true, pipelineStep: 'extracting' },
        }),
      ),
    ),
  );
  assert.match(deployBusyHtml, /uiv-wordload/);
  assert.match(deployBusyHtml, /loading/);

  // 4, 5, 12 in OverviewView
  const overviewHtml = renderToStaticMarkup(
    h(MotionProvider, null, h(DialogProvider, null, h(OverviewView, { sim: ownerSim }))),
  );
  assert.match(overviewHtml, /uiv-util-dock/);
  assert.match(overviewHtml, /uiv-util-shell/);
  assert.match(overviewHtml, /uiv-util-rail/);
  assert.match(overviewHtml, /uiv-cards__card/);
  assert.match(overviewHtml, /uiv-cal__grid/);
  assert.match(overviewHtml, /uiv-cal__day--has-events/);

  // 6, 8 in TopHeader
  const headerClosedHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(TopHeader, {
        activeTab: 'overview',
        serverStatus: 'running',
        role: 'owner',
        demoUser: 'owner.preview',
        canOperate: true,
        pipelineBusy: false,
        notifications: ownerSim.notifications,
        unreadCount: 1,
        worlds: ownerSim.worlds,
        diagnostics: ownerSim.diagnostics,
        mobileNavOpen: false,
        onOpenMobileNav: () => undefined,
        onSwitchRole: () => undefined,
        onSelectTab: () => undefined,
        onStartServer: () => undefined,
        onStopServer: () => undefined,
        onMarkAllRead: () => undefined,
        onDismissNotification: () => undefined,
        onOpenSettings: () => undefined,
        onOpenAbout: () => undefined,
        onOpenCommandPalette: () => undefined,
        onLockDemo: () => undefined,
      }),
    ),
  );
  assert.match(headerClosedHtml, /uiv-hamburger/);
  assert.match(headerClosedHtml, /data-open="false"/);
  assert.match(headerClosedHtml, /uiv-search__halo/);
  assert.match(headerClosedHtml, /uiv-search__filter-frame/);
  assert.match(headerClosedHtml, /uiv-search__input/);
  assert.match(headerClosedHtml, /Filter search scope/);

  // 9, 10, 11 in OperationsView & ConsoleView
  const opsProbeHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(
        DialogProvider,
        null,
        h(OperationsView, {
          sim: { ...ownerSim, networkProbeRunning: true, snapshotCreating: true },
        }),
      ),
    ),
  );
  assert.match(opsProbeHtml, /uiv-pixel-sw/);
  assert.match(opsProbeHtml, /\/assets\/minecraft\/netherrack\.png/);
  assert.match(opsProbeHtml, /uiv-min-sw/);
  assert.match(opsProbeHtml, /uiv-balls__stage/);
  assert.match(opsProbeHtml, /Pinging UDP relay…/);
  assert.match(opsProbeHtml, /Probe External \(mc-api\.io\)/);

  const deployGamertagHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(
        DialogProvider,
        null,
        h(DeployView, {
          sim: {
            ...ownerSim,
            draftConfig: { ...ownerSim.draftConfig, adminXuids: ['Jcexans3575'] },
          },
        }),
      ),
    ),
  );
  assert.match(deployGamertagHtml, /Xbox XUID \(16 digits\) or Bedrock gamertag/);
  assert.match(deployGamertagHtml, /Resolve XUID/);

  const consoleReconnectHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(
        DialogProvider,
        null,
        h(ConsoleView, {
          sim: { ...ownerSim, consoleConnected: 'reconnecting' },
        }),
      ),
    ),
  );
  assert.match(consoleReconnectHtml, /Syncing stream…/);

  // Direct standalone checks for interactive props
  assert.match(
    renderToStaticMarkup(h(AnimatedCopyButton, { value: '127.0.0.1:19132' })),
    /uiv-copy-btn/,
  );
  assert.match(
    renderToStaticMarkup(h(AnimatedDemoButton, { label: 'Preview', badge: 5, onClick: () => undefined })),
    /uiv-demo-btn__badge/,
  );
  assert.match(
    renderToStaticMarkup(h(AnimatedLaunchButton, { state: 'launched', onClick: () => undefined })),
    /data-state="launched"/,
  );
  const utilMenuHtml = renderToStaticMarkup(
    h(MotionProvider, null, h(ExpandableUtilityMenu, { sim: ownerSim })),
  );
  assert.match(utilMenuHtml, /Workspace Utility Deck/);
  assert.match(utilMenuHtml, /Operator Notes/);
  assert.match(utilMenuHtml, /Recent Alerts \(/);
  assert.match(
    renderToStaticMarkup(h(InteractiveThreeCards, { sim: ownerSim })),
    /Bedrock Engine/,
  );
  assert.match(
    renderToStaticMarkup(
      h(AnimatedSearchInput, {
        tabs: PANEL_TABS,
        worlds: ownerSim.worlds,
        diagnostics: ownerSim.diagnostics,
        onSelectTab: () => undefined,
        onRunProbe: () => undefined,
        onRerunDiagnostics: () => undefined,
        onOpenSettings: () => undefined,
        onOpenCommandPalette: () => undefined,
      }),
    ),
    /Find a control\.\.\./,
  );
  assert.match(
    renderToStaticMarkup(h(MotionProvider, null, h(AnimatedWordLoader, {}))),
    /uiv-wordload/,
  );
  assert.match(
    renderToStaticMarkup(h(AnimatedHamburger, { open: true, onToggle: () => undefined })),
    /data-open="true"/,
  );
  assert.match(
    renderToStaticMarkup(h(ThreeBallLoader, { label: 'Probing…' })),
    /uiv-balls__circle/,
  );
  assert.match(
    renderToStaticMarkup(
      h(PixelArtSwitch, { checked: false, ariaLabel: 'Ambient toggle', onChange: () => undefined }),
    ),
    /\/assets\/minecraft\/grass-block\.webp/,
  );
  assert.match(
    renderToStaticMarkup(
      h(MinimalToggleSwitch, { checked: true, ariaLabel: 'Compact density', onChange: () => undefined }),
    ),
    /aria-checked="true"/,
  );
  assert.match(
    renderToStaticMarkup(h(MotionProvider, null, h(InteractiveCalendarCard, { sim: ownerSim }))),
    /uiv-cal__notch/,
  );

  // Verify attribution headers, zero placeholder copy, and zero external URLs across uiverse modules
  const componentFiles = [
    'AnimatedCopyButton.tsx',
    'AnimatedDemoButton.tsx',
    'AnimatedLaunchButton.tsx',
    'ExpandableUtilityMenu.tsx',
    'InteractiveThreeCards.tsx',
    'AnimatedSearchInput.tsx',
    'AnimatedWordLoader.tsx',
    'AnimatedHamburger.tsx',
    'ThreeBallLoader.tsx',
    'PixelArtSwitch.tsx',
    'MinimalToggleSwitch.tsx',
    'InteractiveCalendarCard.tsx',
  ];
  for (const file of componentFiles) {
    const cssFile = file.replace(/\.tsx$/, '.css');
    const [src, css] = await Promise.all([
      readFile(path.resolve('src/components/uiverse', file), 'utf8'),
      readFile(path.resolve('src/components/uiverse', cssFile), 'utf8'),
    ]);
    assert.match(src, /From Uiverse\.io by/);
    assert.match(src, /https:\/\/uiverse\.io\//);
    assert.match(src, /MIT License/);
    assert.doesNotMatch(src, /Hello10|Lorem Ipsum|Hover Me/i);
    assert.doesNotMatch(src, /https:\/\/(?!uiverse\.io\/)/);
    assert.match(css, /From Uiverse\.io by/);
    assert.match(css, /https:\/\/uiverse\.io\//);
    assert.match(css, /MIT License/);
    assert.doesNotMatch(css, /https:\/\/(?!uiverse\.io\/)/);
  }
});

test('parseServerPropertiesText applies edited properties cleanly and rejects invalid values', () => {
  const base = createInitialDeployConfig();
  const parsed = parseServerPropertiesText(
    [
      '# comment ignored',
      'server-name=Obsidian Realm',
      'gamemode=creative',
      'difficulty=hard',
      'allow-cheats=true',
      'max-players=24',
      'level-name=Obsidian_Realm',
      'level-seed=424242',
      'level-type=FLAT',
      'view-distance=16',
      'simulation-distance=6',
    ].join('\n'),
    base,
  );
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.config.serverName, 'Obsidian Realm');
    assert.equal(parsed.config.gamemode, 'creative');
    assert.equal(parsed.config.difficulty, 'hard');
    assert.equal(parsed.config.allowCheats, true);
    assert.equal(parsed.config.maxPlayers, 24);
    assert.equal(parsed.config.levelName, 'Obsidian_Realm');
    assert.equal(parsed.config.seed, '424242');
    assert.equal(parsed.config.advanced.levelType, 'flat');
    assert.equal(parsed.config.viewDistance, 16);
    assert.equal(parsed.config.advanced.simulationDistance, 6);
    assert.ok(parsed.updatedKeys >= 8);
  }

  const invalid = parseServerPropertiesText('max-players=999', base);
  assert.equal(invalid.ok, false);
});

test('Live Bedrock gamerules, auto-backup before stop, playtime stats, and player quick actions render cleanly', () => {
  const ownerSim = createMockSim('owner');

  assert.equal(formatCompactPlaytime(45), '45s');
  assert.equal(formatCompactPlaytime(185), '3m');
  assert.equal(formatCompactPlaytime(8100), '2h 15m');
  assert.equal(formatCompactPlaytime(93600), '1d 2h');

  const opsHtml = renderToStaticMarkup(h(DialogProvider, null, h(OperationsView, { sim: ownerSim })));
  assert.match(opsHtml, /Backup before stop/);
  assert.match(opsHtml, /Live Bedrock Gamerules/);
  assert.match(opsHtml, /Keep Inventory/);
  assert.match(opsHtml, /Show Coordinates/);

  const worldsHtml = renderToStaticMarkup(h(DialogProvider, null, h(WorldsView, { sim: ownerSim })));
  assert.match(worldsHtml, /Gamerules/);

  const customRulesHtml = renderToStaticMarkup(
    h(
      GamerulesCard,
      {
        sim: {
          ...ownerSim,
          gamerules: {
            ...DEFAULT_GAMERULES_SNAPSHOT,
            rules: { ...DEFAULT_GAMERULES_SNAPSHOT.rules, keepinventory: true },
            overrides: { keepinventory: true },
            overriddenKeys: ['keepinventory'],
          },
        },
      },
    ),
  );
  assert.match(customRulesHtml, /Live Console Ready/);
  assert.match(customRulesHtml, /Sync from Server/);
  assert.match(customRulesHtml, /Custom/);

  const rosterHtml = renderToStaticMarkup(
    h(
      MotionProvider,
      null,
      h(PlayerRosterDrawer, {
        open: true,
        onClose: () => undefined,
        players: ownerSim.players,
        maxPlayers: 10,
        serverStatus: 'running',
        role: 'owner',
        canOperate: true,
        canAdmin: true,
        activeWorldName: 'Aetheria',
        onToggleOp: () => undefined,
        onKickPlayer: () => undefined,
        onWhisperPlayer: () => undefined,
        onPlayerAction: async () => true,
        onCopyText: async () => undefined,
        onOpenConsole: () => undefined,
      }),
    ),
  );
  assert.match(rosterHtml, /Session /);
  assert.match(rosterHtml, /Total /);
  assert.match(rosterHtml, />Actions</);
});

test('Expanded Player Manager panels and Command Palette player search render cleanly', async () => {
  const ownerSim = createMockSim('owner');

  const analyticsHtml = renderToStaticMarkup(
    h(PlayerAnalyticsPanel, {
      sim: ownerSim,
      onSelectPlayer: () => undefined,
    }),
  );
  assert.match(analyticsHtml, /Avg Session/);
  assert.match(analyticsHtml, /New vs Returning/);
  assert.match(analyticsHtml, /Playtime Leaderboard/);
  assert.match(analyticsHtml, /Activity Heatmap/);

  const toolkitHtml = renderToStaticMarkup(
    h(PlayerToolkitPanel, { sim: ownerSim }),
  );
  assert.match(toolkitHtml, /Waypoints/);
  assert.match(toolkitHtml, /Announcement/i);
  assert.match(toolkitHtml, /Kits/);
  assert.match(toolkitHtml, /Macros/);

  const policyHtml = renderToStaticMarkup(
    h(PlayerPolicyPanel, { sim: ownerSim }),
  );
  assert.match(policyHtml, /Strike Threshold/i);
  assert.match(policyHtml, /Webhook/i);
  assert.match(policyHtml, /Export CSV/);
  assert.match(policyHtml, /Export JSON/);

  const paletteSrc = await readFile(path.resolve('src/components/CommandPalette.tsx'), 'utf8');
  assert.match(paletteSrc, /group:\s*'Players'/);
  assert.match(paletteSrc, /focusPlayer/);
});

test('Live Map v2.0 renders cleanly and validates 4x4 terrain, chat pins, 1.21 biomes, and LevelDB 1:1 scanning', async () => {
  const ownerSim = createMockSim('owner');
  const mapHtml = renderToStaticMarkup(h(DialogProvider, null, h(MapView, { sim: ownerSim })));
  assert.match(mapHtml, /Live Map/);
  assert.match(mapHtml, /Overworld/);
  assert.match(mapHtml, /Nether/);
  assert.match(mapHtml, /The End/);
  assert.match(mapHtml, /Seed Preview/);
  assert.match(mapHtml, /Find Biome/);
  assert.match(mapHtml, /Cave \(-40\)/);
  assert.match(mapHtml, /Go to/);
  assert.match(mapHtml, /Slime Chunks/);
  assert.match(mapHtml, /Seed Structures/);
  assert.match(mapHtml, /Player Trails/);
  assert.match(mapHtml, /Death Points/);
  assert.match(mapHtml, /Scan 1:1/);
  assert.match(mapHtml, /aria-label="Fullscreen map"/);
  assert.match(mapHtml, /Map Layers/);
  assert.match(mapHtml, /Install on World/);
  assert.match(mapHtml, /aria-label="Download \.mcpack"/);
  assert.match(mapHtml, /Bridge Pack/);
  assert.match(mapHtml, /Pinned Structures/);
  assert.match(mapHtml, /Pack GUI/);
  assert.match(mapHtml, /Preview In-Game GUI/);

  const installedMapHtml = renderToStaticMarkup(
    h(
      DialogProvider,
      null,
      h(MapView, {
        sim: {
          ...ownerSim,
          liveMapPackStatus: {
            worldFolder: 'Aetheria',
            installed: true,
            active: true,
            version: '2.2.0',
            folderName: 'nebula_map_bridge',
          },
        },
      }),
    ),
  );
  assert.match(installedMapHtml, /Update Pack/);
  assert.match(installedMapHtml, /Active v2\.2\.0/);

  const parsedPlayers = parseLiveMapLine(
    '[2026-12-24 11:20:00:123 INFO] NC_MAP:{"k":"p","v":"2.0.0","d":[{"n":"Steve","x":12.5,"y":70,"z":-44.2,"dim":"overworld","r":90,"h":20,"mh":20}]}',
  );
  assert.ok(parsedPlayers && parsedPlayers.kind === 'p' && parsedPlayers.players?.length === 1);
  assert.equal(parsedPlayers?.players?.[0].name, 'Steve');
  assert.equal(parsedPlayers?.players?.[0].x, 12.5);

  const parsedEntities = parseLiveMapLine(
    'NC_MAP:{"k":"e","v":"2.0.0","d":[{"id":"e1","t":"minecraft:zombie","x":5,"y":64,"z":9,"dim":"minecraft:nether"}]}',
  );
  assert.ok(parsedEntities && parsedEntities.kind === 'e' && parsedEntities.entities?.[0].category === 'hostile');
  assert.equal(parsedEntities?.entities?.[0].dimension, 'nether');

  const parsedBiomes = parseLiveMapLine(
    'NC_MAP:{"k":"b","v":"2.0.0","d":[{"cx":1,"cz":-2,"dim":"overworld","b":"desert"}]}',
  );
  assert.ok(parsedBiomes && parsedBiomes.kind === 'b' && parsedBiomes.biomeCells?.length === 1);

  // 4x4 high-res terrain tile packet, death marker, and chat delete command
  const parsedTerrain = parseLiveMapLine(
    `NC_MAP:${JSON.stringify({
      k: 't',
      v: '2.0.0',
      d: [{
        cx: 2,
        cz: -3,
        dim: 'overworld',
        res: 4,
        b: 'cherry_grove',
        h: new Array(16).fill(88),
        c: new Array(16).fill('cherry_leaves'),
      }],
    })}`,
  );
  assert.ok(parsedTerrain && parsedTerrain.kind === 't' && parsedTerrain.terrainTiles?.length === 1);
  assert.equal(parsedTerrain.terrainTiles[0].res, 4);
  assert.equal(parsedTerrain.terrainTiles[0].biome, 'cherry_grove');
  assert.equal(parsedTerrain.terrainTiles[0].colors[0], '#E397BC');

  const parsedDeath = parseLiveMapLine(
    'NC_MAP:{"k":"death","v":"2.0.0","d":{"n":"Steve","x":100.2,"y":64,"z":-50.4,"dim":"overworld"}}',
  );
  assert.ok(parsedDeath && parsedDeath.kind === 'death' && parsedDeath.death?.playerName === 'Steve');

  const parsedDelPin = parseLiveMapLine(
    'NC_MAP:{"k":"sd","v":"2.0.0","d":{"l":"Ma Base","by":"Steve"}}',
  );
  assert.ok(parsedDelPin && parsedDelPin.kind === 'sd' && parsedDelPin.deleteStructure?.label === 'Ma Base');

  assert.equal(parseLiveMapLine('normal chat message'), null);
  assert.equal(parseLiveMapLine('NC_MAP:{bad json'), null);
  assert.equal(parseLiveMapLine('NC_MAP:{"k":"p","d":[{"n":"X","x":999999999,"y":0,"z":0}]}')?.players?.length, 0);

  // LiveMapManager ingestion state: trails, deaths, terrainTiles, !base add & !delpin delete
  const dataDir = await mkdtemp(path.join(tmpdir(), 'nc-livemap-mgr-'));
  try {
    const mgr = new LiveMapManager(dataDir);
    await mgr.initialize();
    mgr.ingestPacket(parsedPlayers!);
    mgr.ingestPacket(parsedTerrain!);
    mgr.ingestPacket(parsedDeath!);
    mgr.ingestPacket(parseLiveMapLine('NC_MAP:{"k":"s","v":"2.0.0","d":[{"t":"base","l":"Ma Base","x":12,"y":70,"z":-44,"dim":"overworld","by":"Steve"}]}')!);
    let snap = mgr.getSnapshot();
    assert.equal(snap.terrainTiles.length, 1);
    assert.equal(snap.deaths.length, 1);
    assert.equal(snap.playerTrails.Steve?.length, 1);
    assert.ok(snap.structures.some((s) => s.label === 'Ma Base' && s.createdBy === 'Steve'));
    mgr.ingestPacket(parsedDelPin!);
    snap = mgr.getSnapshot();
    assert.equal(snap.structures.some((s) => s.label === 'Ma Base'), false);
    await mgr.shutdown();
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }

  // 1.21 Multi-noise Biome Engine + Finder + Hillshaded Buffer
  const sampler = createBiomeAtlasSampler('123456789');
  const s1 = sampler.sample(0, 0, 'overworld', 'surface');
  const sCave = sampler.sample(0, 0, 'overworld', 'cave');
  assert.ok(s1.name.length > 0 && Number.isFinite(s1.elevation));
  assert.ok(sCave.id.length > 0);
  const atlas = renderBiomeAtlasBuffer({
    seed: '123456789',
    dimension: 'overworld',
    depthMode: 'surface',
    width: 64,
    height: 64,
    camX: 0,
    camZ: 0,
    scale: 0.25,
    cssW: 64,
    cssH: 64,
    stepPx: 4,
  });
  assert.equal(atlas.cols, 16);
  assert.equal(atlas.rows, 16);
  assert.equal(atlas.rgba.length, 16 * 16 * 4);
  const foundBiome = findNearestBiome121({
    seed: '123456789',
    dimension: 'overworld',
    targetBiomeId: 'plains',
    originX: 0,
    originZ: 0,
    maxRadius: 3200,
  });
  assert.ok(foundBiome && foundBiome.id === 'plains');

  // Chunkbase-style helpers: 1:8 Overworld <-> Nether, deterministic preview structures & slime chunks
  assert.deepEqual(getLinkedCoords(800, -160, 'overworld'), { label: 'Nether', x: 100, z: -20 });
  assert.deepEqual(getLinkedCoords(100, -20, 'nether'), { label: 'Overworld', x: 800, z: -160 });
  assert.equal(getLinkedCoords(100, 100, 'the_end'), null);

  const seedNum = hashSeedString('nebula-test-seed');
  assert.equal(isPreviewSlimeChunk(3, -5, seedNum), isPreviewSlimeChunk(3, -5, seedNum));
  const structsA = generatePreviewStructures(seedNum, 'overworld', -1200, 1200, -1200, 1200);
  const structsB = generatePreviewStructures(seedNum, 'overworld', -1200, 1200, -1200, 1200);
  assert.ok(structsA.length > 0);
  assert.deepEqual(structsA, structsB);
  assert.ok(structsA.every((s) => s.isPreview === true));

  // LevelDB 1:1 world scanner on a real ClassicLevel temp DB (Data3D heightmap + chunk)
  const tempDbWorld = await mkdtemp(path.join(tmpdir(), 'nc-leveldb-test-'));
  try {
    const dbPath = path.join(tempDbWorld, 'db');
    await mkdir(dbPath, { recursive: true });
    const levelDb = new ClassicLevel<Buffer, Buffer>(dbPath, { keyEncoding: 'buffer', valueEncoding: 'buffer' });
    await levelDb.open();
    const key = Buffer.alloc(9);
    key.writeInt32LE(1, 0);
    key.writeInt32LE(-2, 4);
    key[8] = 0x2b; // TAG_DATA_3D
    const val = Buffer.alloc(512);
    for (let i = 0; i < 256; i += 1) {
      val.writeInt16LE(140, i * 2); // 140 - 64 = Y 76
    }
    await levelDb.put(key, val);
    await levelDb.close();

    const scanResult = await scanWorldLevelDbToTiles({ worldDir: tempDbWorld, sourceLabel: 'TestDB' });
    assert.equal(scanResult.chunkCount, 1);
    assert.equal(scanResult.tiles[0].cx, 1);
    assert.equal(scanResult.tiles[0].cz, -2);
    assert.equal(scanResult.tiles[0].res, 16);
    assert.equal(scanResult.tiles[0].source, 'leveldb');
    assert.equal(scanResult.tiles[0].heights[0], 76);
  } finally {
    await rm(tempDbWorld, { recursive: true, force: true });
  }

  // Companion pack safe installer/remover preserves existing behavior packs
  const tempWorldDir = await mkdtemp(path.join(tmpdir(), 'nc-map-pack-test-'));
  try {
    const existingPack = { pack_id: '11111111-2222-3333-4444-555555555555', version: [2, 1, 0] };
    await writeFile(
      path.join(tempWorldDir, 'world_behavior_packs.json'),
      JSON.stringify([existingPack], null, 2),
      'utf8',
    );

    const before = await getCompanionPackStatusForWorld(tempWorldDir);
    assert.equal(before.installed, false);
    assert.equal(before.active, false);

    const afterInstall = await installCompanionPackToWorld(tempWorldDir, { sampleRadius: 64, maxEntities: 90 });
    assert.equal(afterInstall.installed, true);
    assert.equal(afterInstall.active, true);
    assert.equal(afterInstall.version, '2.2.0');

    // Companion pack v2.2.0 targets Bedrock 1.20.40+ & 1.21+ (@minecraft/server 1.6.0 & @minecraft/server-ui 1.1.0)
    const defaultPack = buildCompanionPackFiles({ sampleRadius: 80, maxEntities: 120 });
    const header = defaultPack.manifest.header as { min_engine_version?: number[] };
    assert.deepEqual(header.min_engine_version, [1, 20, 40]);
    const deps = (defaultPack.manifest.dependencies ?? []) as Array<{ module_name: string; version: string }>;
    assert.ok(deps.some((d) => d.module_name === '@minecraft/server' && d.version === '1.6.0'));
    assert.ok(deps.some((d) => d.module_name === '@minecraft/server-ui' && d.version === '1.1.0'));
    assert.match(defaultPack.scriptSource, /getBlockFromRay/);
    assert.match(defaultPack.scriptSource, /inferBiomeFromSurface/);
    assert.match(defaultPack.scriptSource, /ActionFormData/);
    assert.match(defaultPack.scriptSource, /ModalFormData/);
    assert.match(defaultPack.scriptSource, /UserBusy/);
    assert.match(defaultPack.scriptSource, /"!map"/);
    assert.match(defaultPack.scriptSource, /itemUse/);
    assert.match(defaultPack.scriptSource, /const GUI_ENABLED = true;/);
    assert.match(defaultPack.scriptSource, /const GUI_TRIGGER_ITEM = "minecraft:compass";/);
    assert.match(defaultPack.scriptSource, /const GUI_GIVE_ON_JOIN = false;/);
    assert.match(defaultPack.scriptSource, /playerSpawn/);
    assert.match(defaultPack.scriptSource, /ItemStack/);

    const customPack = buildCompanionPackFiles({
      inGameGuiEnabled: false,
      guiTriggerItem: 'clock',
      guiGiveTriggerItemOnJoin: true,
    });
    assert.match(customPack.scriptSource, /const GUI_ENABLED = false;/);
    assert.match(customPack.scriptSource, /const GUI_TRIGGER_ITEM = "minecraft:clock";/);
    assert.match(customPack.scriptSource, /const GUI_GIVE_ON_JOIN = true;/);

    const installedList = JSON.parse(
      await readFile(path.join(tempWorldDir, 'world_behavior_packs.json'), 'utf8'),
    ) as Array<{ pack_id: string }>;
    assert.equal(installedList.length, 2);
    assert.ok(installedList.some((p) => p.pack_id === existingPack.pack_id));
    assert.ok(installedList.some((p) => p.pack_id === COMPANION_PACK_UUID));

    // Re-installing updates in place without duplicating entries
    await installCompanionPackToWorld(tempWorldDir, { sampleRadius: 96, maxEntities: 120 });
    const updatedList = JSON.parse(
      await readFile(path.join(tempWorldDir, 'world_behavior_packs.json'), 'utf8'),
    ) as Array<{ pack_id: string }>;
    assert.equal(updatedList.length, 2);

    const afterRemove = await removeCompanionPackFromWorld(tempWorldDir);
    assert.equal(afterRemove.installed, false);
    assert.equal(afterRemove.active, false);

    const finalList = JSON.parse(
      await readFile(path.join(tempWorldDir, 'world_behavior_packs.json'), 'utf8'),
    ) as Array<{ pack_id: string }>;
    assert.deepEqual(finalList, [existingPack]);
  } finally {
    await rm(tempWorldDir, { recursive: true, force: true });
  }

  // Verify Bedrock level.dat NBT parser (RandomSeed, SpawnX/Y/Z, LevelName) & per-world map isolation
  const nbtParts: Buffer[] = [];
  const pushTagHeader = (type: number, name: string) => {
    const nb = Buffer.from(name, 'utf8');
    const hdr = Buffer.alloc(3 + nb.length);
    hdr[0] = type;
    hdr.writeUInt16LE(nb.length, 1);
    nb.copy(hdr, 3);
    nbtParts.push(hdr);
  };
  // Root compound
  nbtParts.push(Buffer.from([0x0a, 0x00, 0x00]));
  // RandomSeed TAG_Long (4)
  pushTagHeader(4, 'RandomSeed');
  const seedBuf = Buffer.alloc(8);
  seedBuf.writeBigInt64LE(-429496729123n, 0);
  nbtParts.push(seedBuf);
  // SpawnX / SpawnY / SpawnZ TAG_Int (3)
  for (const [k, v] of [['SpawnX', -128], ['SpawnY', 78], ['SpawnZ', 342]] as const) {
    pushTagHeader(3, k);
    const iv = Buffer.alloc(4);
    iv.writeInt32LE(v, 0);
    nbtParts.push(iv);
  }
  // LevelName TAG_String (8)
  pushTagHeader(8, 'LevelName');
  const worldNameBuf = Buffer.from('Survival Realms', 'utf8');
  const strHdr = Buffer.alloc(2);
  strHdr.writeUInt16LE(worldNameBuf.length, 0);
  nbtParts.push(strHdr, worldNameBuf);
  // End TAG_End (0)
  nbtParts.push(Buffer.from([0x00]));
  const payload = Buffer.concat(nbtParts);
  const levelDatHeader = Buffer.alloc(8);
  levelDatHeader.writeInt32LE(10, 0);
  levelDatHeader.writeInt32LE(payload.length, 4);
  const levelDatMeta = parseBedrockLevelDatBuffer(Buffer.concat([levelDatHeader, payload]));
  assert.equal(levelDatMeta.seed, '-429496729123');
  assert.deepEqual(levelDatMeta.spawn, { x: -128, y: 78, z: 342 });
  assert.equal(levelDatMeta.levelName, 'Survival Realms');

  const isoDir = await mkdtemp(path.join(tmpdir(), 'nc-livemap-iso-'));
  try {
    const isoMgr = new LiveMapManager(isoDir);
    await isoMgr.initialize();
    isoMgr.setWorldContext({
      worldFolder: 'worldA',
      worldSeed: '11111',
      worldSpawn: { x: 10, y: 70, z: -20 },
    });
    await isoMgr.addStructure({ type: 'base', label: 'Base Alpha', x: 100, y: 70, z: 200, dimension: 'overworld', createdBy: 'Steve' });
    isoMgr.ingestPacket(parseLiveMapLine('NC_MAP:{"k":"b","v":"2.2.0","d":[{"cx":5,"cz":6,"dim":"overworld","b":"desert"}]}')!);
    assert.equal(isoMgr.getSnapshot().structures.length, 1);
    assert.equal(isoMgr.getSnapshot().biomeCells.length, 1);
    assert.equal(isoMgr.getSnapshot().worldSeed, '11111');

    // Switching to worldB isolates structures and biome cells cleanly
    isoMgr.setWorldContext({
      worldFolder: 'worldB',
      worldSeed: '22222',
      worldSpawn: { x: -50, y: 65, z: 80 },
    });
    assert.equal(isoMgr.getSnapshot().structures.length, 0);
    assert.equal(isoMgr.getSnapshot().biomeCells.length, 0);
    assert.equal(isoMgr.getSnapshot().worldSeed, '22222');

    // Switching back to worldA restores worldA's pins & cells
    isoMgr.setWorldContext({
      worldFolder: 'worldA',
      worldSeed: '11111',
      worldSpawn: { x: 10, y: 70, z: -20 },
    });
    assert.equal(isoMgr.getSnapshot().structures.length, 1);
    assert.equal(isoMgr.getSnapshot().structures[0].label, 'Base Alpha');
    assert.equal(isoMgr.getSnapshot().biomeCells.length, 1);
    await isoMgr.shutdown();
  } finally {
    await rm(isoDir, { recursive: true, force: true });
  }
});

