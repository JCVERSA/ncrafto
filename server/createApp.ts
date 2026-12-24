import dotenv from 'dotenv';
import express, { type ErrorRequestHandler, type Express } from 'express';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import type { Server as HttpServer } from 'node:http';
import path from 'node:path';
import { AuditLog } from './audit.ts';
import { PanelAuthService, redactPlayerForRole } from './auth.ts';
import { BedrockConsole, attachConsoleWebSocket } from './bedrock/console.ts';
import { DeployPipeline } from './bedrock/deployPipeline.ts';
import { BedrockMetricsSampler } from './bedrock/processMetrics.ts';
import { PlayerRoster } from './bedrock/playerRoster.ts';
import { PlayerRecordsManager } from './bedrock/playerRecords.ts';
import { LiveMapManager, installCompanionPackToWorld, type ParsedLiveMapPacket } from './bedrock/liveMap.ts';
import { resolveWorldMapContext } from './bedrock/worldMapScanner.ts';
import { BedrockRecoveryManager } from './bedrock/recovery.ts';
import { BedrockRestartScheduler } from './bedrock/scheduler.ts';
import { BedrockSnapshotManager, tryCreateBeforeStopSnapshot } from './bedrock/snapshots.ts';
import { WorldManager } from './bedrock/worldManager.ts';
import { WelcomeMessageManager } from './bedrock/welcomeMessage.ts';
import { BedrockGamerulesManager } from './bedrock/gamerules.ts';
import { ModerationStore } from './moderation.ts';
import { MonitoringService } from './monitoring.ts';
import { BedrockNetworkMonitor } from './networkProbe.ts';
import { McApiClient, type McApiFetch } from './mcApi/mcApiClient.ts';
import { SystemInspector } from './preflight.ts';
import { PortwarpRunner } from './portwarp/portwarpRunner.ts';
import { PlayitRunner } from './playit/playitRunner.ts';
import { LocaltonetRunner } from './localtonet/localtonetRunner.ts';
import { createAuthRouter } from './routes/auth.routes.ts';
import { createServerRouter } from './routes/server.routes.ts';
import { RUNTIME_SETTING_KEYS, RuntimeSettingsManager } from './runtimeSettings.ts';
import { isHttpsRequest, requireHttpsInProduction } from './security.ts';
import { StateStore } from './state.ts';
import { resolveTunnelProvider } from './tunnelProvider.ts';
import { VersionCatalog } from './versionCatalog.ts';

export interface NebulaServerOptions {
  projectDirectory?: string;
  dataDirectory?: string;
  serverDirectory?: string;
  panelToken?: string;
  startServices?: boolean;
  seedVersionsPath?: string;
  mcApiFetch?: McApiFetch;
}

export interface NebulaServerInstance {
  app: Express;
  auth: PanelAuthService;
  audit: AuditLog;
  state: StateStore;
  catalog: VersionCatalog;
  worldManager: WorldManager;
  bedrockConsole: BedrockConsole;
  pipeline: DeployPipeline;
  snapshots: BedrockSnapshotManager;
  recovery: BedrockRecoveryManager;
  players: PlayerRoster;
  playerRecords: PlayerRecordsManager;
  liveMap: LiveMapManager;
  welcomeMessage: WelcomeMessageManager;
  gamerules: BedrockGamerulesManager;
  moderation: ModerationStore;
  monitoring: MonitoringService;
  scheduler: BedrockRestartScheduler;
  network: BedrockNetworkMonitor;
  mcApi: McApiClient;
  inspector: SystemInspector;
  portwarpRunner: PortwarpRunner;
  playitRunner: PlayitRunner;
  localtonetRunner: LocaltonetRunner;
  getRuntimeMode: () => Promise<'real'>;
  attachWebSocket: (httpServer: HttpServer) => { close: () => Promise<void> };
  startServices: () => void;
  shutdown: () => Promise<void>;
}

export async function createNebulaServer(options: NebulaServerOptions = {}): Promise<NebulaServerInstance> {
  const externallyConfiguredSettings = new Set<string>(
    RUNTIME_SETTING_KEYS.filter((key) => Object.hasOwn(process.env, key)),
  );
  dotenv.config({ quiet: true });

  const projectDirectory = path.resolve(options.projectDirectory ?? process.cwd());
  const dataDirectory = path.resolve(
    projectDirectory,
    options.dataDirectory ?? (process.env.DATA_DIR?.trim() || 'data'),
  );
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });

  const runtimeSettings = new RuntimeSettingsManager(projectDirectory, externallyConfiguredSettings, dataDirectory);
  await runtimeSettings.applyAtStartup(process.env).catch(() => undefined);

  const serverDirectory = path.resolve(
    projectDirectory,
    options.serverDirectory ?? (process.env.BEDROCK_SERVER_DIR?.trim() || path.join('bedrock', 'server')),
  );
  const tunnelProvider = resolveTunnelProvider();
  const state = new StateStore(dataDirectory);
  await state.initialize();

  const seedVersionsPath = options.seedVersionsPath ?? path.resolve(projectDirectory, 'data', 'versions.json');
  const catalog = new VersionCatalog(dataDirectory, seedVersionsPath);
  await catalog.load();

  const worldManager = new WorldManager(dataDirectory, serverDirectory);
  const bedrockConsole = new BedrockConsole(dataDirectory);
  const inspector = new SystemInspector(
    dataDirectory,
    serverDirectory,
    process.env.PLAYIT_BIN?.trim() || 'playitd',
    process.env.PLAYIT_CLI_BIN || 'playit',
    process.env.LOCALTONET_BIN || 'localtonet',
    tunnelProvider,
    process.env.PORTWARP_BIN?.trim() || 'pwrp',
  );
  const pipeline = new DeployPipeline(
    state,
    bedrockConsole,
    inspector,
    dataDirectory,
    serverDirectory,
    (version) => catalog.get(version),
    undefined,
    worldManager,
  );
  await pipeline.initializeWorldSwitchRecovery().catch(() => undefined);
  await worldManager.initialize(state.getSnapshot().activeConfig).catch(() => undefined);

  const effectivePanelToken = options.panelToken !== undefined ? options.panelToken : process.env.PANEL_TOKEN;
  const auth = new PanelAuthService(effectivePanelToken, dataDirectory);
  await auth.initialize();

  const audit = new AuditLog(dataDirectory);
  await audit.initialize();

  const metricsSampler = new BedrockMetricsSampler(state);
  const snapshots = new BedrockSnapshotManager(
    dataDirectory,
    worldManager,
    bedrockConsole,
    state,
    () => pipeline.isRunning || pipeline.isShuttingDown,
  );
  await snapshots.initialize();

  const scheduler = new BedrockRestartScheduler(state, bedrockConsole, pipeline, process.env, async () => {
    const result = await tryCreateBeforeStopSnapshot(snapshots, state, worldManager, bedrockConsole);
    if (result.snapshot) {
      await audit.record(null, 'world-snapshot-created', `Auto-backup before scheduled restart created (${result.snapshot.sizeBytes} bytes).`).catch(() => undefined);
    }
  });

  const recovery = new BedrockRecoveryManager(dataDirectory, state, bedrockConsole, pipeline);
  await recovery.initialize();

  const players = new PlayerRoster(dataDirectory, bedrockConsole);
  await players.initialize();

  const playerRecords = new PlayerRecordsManager(dataDirectory, bedrockConsole);
  await playerRecords.initialize();

  const liveMap = new LiveMapManager(dataDirectory);
  await liveMap.initialize();

  const syncLiveMapWorldContext = async () => {
    const ctx = await resolveWorldMapContext(pipeline.serverDirectoryPath, state.getSnapshot().activeConfig);
    liveMap.setWorldContext(ctx);
  };
  await syncLiveMapWorldContext().catch(() => undefined);

  pipeline.setBeforeStartWorldHook(async (worldDirectory, _config, isNewWorld) => {
    await syncLiveMapWorldContext().catch(() => undefined);
    if (!isNewWorld) return;
    const settings = liveMap.getSnapshot().settings;
    if (!settings.autoInstallOnNewWorlds) return;
    await installCompanionPackToWorld(worldDirectory, {
      sampleRadius: settings.sampleRadius,
      maxEntities: settings.maxEntities,
      inGameGuiEnabled: settings.inGameGuiEnabled,
      guiTriggerItem: settings.guiTriggerItem,
      guiGiveTriggerItemOnJoin: settings.guiGiveTriggerItemOnJoin,
    });
  });

  const welcomeMessage = new WelcomeMessageManager(dataDirectory, bedrockConsole, state);
  await welcomeMessage.initialize();

  const gamerules = new BedrockGamerulesManager(dataDirectory, bedrockConsole, state);
  await gamerules.initialize();

  const moderation = new ModerationStore(dataDirectory, bedrockConsole);
  await moderation.initialize();

  const monitoring = new MonitoringService(dataDirectory, state, inspector);
  await monitoring.initialize();

  const mcApi = new McApiClient({
    fetchImpl: options.mcApiFetch,
    apiKey: process.env.MC_API_KEY,
  });

  const network = new BedrockNetworkMonitor(state, bedrockConsole, tunnelProvider, mcApi);
  const portwarpRunner = new PortwarpRunner(state, {
    binaryCommand: process.env.PORTWARP_BIN?.trim() || 'pwrp',
    tunnelName: process.env.PORTWARP_TUNNEL_NAME?.trim() || 'Minecraft Bedrock',
  });
  const playitRunner = new PlayitRunner(
    process.env.PLAYIT_BIN?.trim() || 'playitd',
    undefined,
    state,
    {
      cliCommand: process.env.PLAYIT_CLI_BIN?.trim() || 'playit',
      dataDirectory,
    },
  );
  const localtonetRunner = new LocaltonetRunner(state, {
    binaryCommand: process.env.LOCALTONET_BIN?.trim() || 'localtonet',
    dataDirectory,
  });

  const getRuntimeMode = async (): Promise<'real'> => 'real';

  const app = express();
  app.disable('x-powered-by');
  app.use((request, response, next) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'same-origin');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    // The dashboard needs no inline script, no remote asset and no plugin. The
    // console WebSocket is same-host, so its exact origin is derived from the
    // requested authority instead of widening connect-src to every host.
    const authority = request.get('host');
    const socketOrigin = authority && /^[A-Za-z0-9.\-:[\]]+$/.test(authority)
      ? ` ws://${authority} wss://${authority}`
      : '';
    response.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      `connect-src 'self'${socketOrigin}`,
      "media-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "manifest-src 'self'",
    ].join('; '));
    if (isHttpsRequest(request)) {
      response.setHeader('Strict-Transport-Security', 'max-age=31536000');
    }
    if (request.path.startsWith('/api/')) {
      response.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  app.use(express.json({ limit: '64kb', strict: true }));

  app.get('/api/health', async (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.json({
      ok: true,
      panelTokenConfigured: auth.tokenConfigured,
      setupRequired: auth.setupRequired,
      runtimeMode: await getRuntimeMode(),
      engine: 'n-craft-core',
    });
  });

  const playerIdKey = randomBytes(32);

  app.use('/api', requireHttpsInProduction);
  app.use('/api/auth', createAuthRouter(auth, audit, getRuntimeMode));
  app.use('/api/server', createServerRouter({
    auth,
    state,
    pipeline,
    bedrockConsole,
    scheduler,
    inspector,
    catalog,
    worldManager,
    snapshots,
    recovery,
    players,
    playerRecords,
    liveMap,
    welcomeMessage,
    gamerules,
    network,
    monitoring,
    audit,
    tunnelProvider,
    portwarpRunner,
    playitRunner,
    localtonetRunner,
    moderation,
    mcApi,
    getRuntimeMode,
    playerIdKey,
    runtimeSettings,
  }));

  app.use('/api', (_request, response) => {
    response.status(404).json({ error: 'API route not found.' });
  });

  const errorHandler: ErrorRequestHandler = (error, request, response, next) => {
    if (response.headersSent) return next(error);
    if (request.path.startsWith('/api/')) {
      const status = typeof (error as { status?: unknown })?.status === 'number'
        ? (error as { status: number }).status
        : 500;
      response.status(status).json({ error: status === 400 ? 'Invalid JSON body.' : 'Server error.' });
      return;
    }
    response.status(500).type('text/plain').send('Server error.');
  };
  app.use(errorHandler);

  bedrockConsole.on('players', (playersOnline: number) => {
    if (state.getSnapshot().server.playersOnline === playersOnline) return;
    void state.updateServer({ playersOnline }).catch(() => undefined);
  });

  bedrockConsole.on('liveMap', (packet: ParsedLiveMapPacket) => {
    liveMap.ingestPacket(packet);
    if (!liveMap.getSnapshot().worldSeed && state.getSnapshot().activeConfig?.levelName) {
      void syncLiveMapWorldContext().catch(() => undefined);
    }
  });

  bedrockConsole.on('exit', (event: { code: number | null; signal: NodeJS.Signals | null; wasReady: boolean; intentional?: boolean }) => {
    void players.markAllOffline().catch(() => undefined);
    void playerRecords.closeAllOpenSessions().catch(() => undefined);
    liveMap.clearLiveState();
    if (event.intentional) {
      void state.updateServer({
        status: 'stopped', pid: null, startedAt: null, error: null,
        playersOnline: 0, cpuPercent: null, memoryBytes: null, metricsUpdatedAt: null,
      }).catch(() => undefined);
      return;
    }
    if (event.wasReady) {
      const reason = event.signal ? `signal ${event.signal}` : `code ${event.code ?? 'unknown'}`;
      const message = `bedrock_server stopped unexpectedly (${reason}).`;
      void state.updateServer({
        status: 'failed', pid: null, startedAt: null, error: message,
        playersOnline: 0, cpuPercent: null, memoryBytes: null, metricsUpdatedAt: null,
      }).catch(() => undefined);
      void state.updatePipeline({ status: 'failed', step: 'running', error: message }).catch(() => undefined);
    }
  });

  let wsClose: (() => Promise<void>) | null = null;
  let servicesStarted = false;

  const startServices = () => {
    if (servicesStarted) return;
    servicesStarted = true;
    metricsSampler.start();
    monitoring.start();
    snapshots.start();
    scheduler.start();
    recovery.start();
    if (tunnelProvider === 'portwarp') portwarpRunner.startOnce();
    else if (tunnelProvider === 'playit') playitRunner.startOnce();
    else if (tunnelProvider === 'localtonet') localtonetRunner.startOnce();
  };

  if (options.startServices) {
    startServices();
  }

  const attachWebSocket = (httpServer: HttpServer) => {
    const gateway = attachConsoleWebSocket(
      httpServer,
      auth,
      bedrockConsole,
      state,
      () => pipeline.isRunning || pipeline.isShuttingDown || worldManager.isBusy,
      audit,
      {
        listForRole: (role) => {
          const adminXuids = state.getSnapshot().activeConfig?.adminXuids ?? [];
          return players.list().map((player) => redactPlayerForRole(player, role, playerIdKey, adminXuids));
        },
        onChange: (listener) => {
          players.on('change', listener);
          return () => {
            players.removeListener('change', listener);
          };
        },
        onlineCount: () => players.list().filter((player) => player.online).length,
        getRecords: () => playerRecords.getSnapshot({ maskWebhook: true }),
        onEvent: (listener) => {
          playerRecords.on('event', listener);
          return () => {
            playerRecords.removeListener('event', listener);
          };
        },
        onRecordsChange: (listener) => {
          playerRecords.on('change', listener);
          return () => {
            playerRecords.removeListener('change', listener);
          };
        },
      },
      {
        getSnapshot: (role) => liveMap.getSnapshot({ redactCoords: role === 'viewer' }),
        onChange: (listener) => {
          liveMap.on('change', listener);
          return () => {
            liveMap.removeListener('change', listener);
          };
        },
      },
    );
    wsClose = gateway.close;
    return gateway;
  };

  const shutdown = async () => {
    pipeline.beginShutdown();
    await Promise.all([
      wsClose ? wsClose().catch(() => undefined) : Promise.resolve(),
      scheduler.shutdown().catch(() => undefined),
      recovery.shutdown().catch(() => undefined),
      snapshots.shutdown().catch(() => undefined),
      monitoring.shutdown().catch(() => undefined),
      players.shutdown().catch(() => undefined),
      playerRecords.shutdown().catch(() => undefined),
      liveMap.shutdown().catch(() => undefined),
      welcomeMessage.shutdown().catch(() => undefined),
      gamerules.shutdown().catch(() => undefined),
      metricsSampler.shutdown().catch(() => undefined),
      portwarpRunner.shutdown().catch(() => undefined),
      playitRunner.shutdown().catch(() => undefined),
      localtonetRunner.shutdown().catch(() => undefined),
    ]);
    await pipeline.shutdown().catch(() => undefined);
    await audit.flush().catch(() => undefined);
    await bedrockConsole.close().catch(() => undefined);
    await state.flush().catch(() => undefined);
  };

  return {
    app,
    auth,
    audit,
    state,
    catalog,
    worldManager,
    bedrockConsole,
    pipeline,
    snapshots,
    recovery,
    players,
    playerRecords,
    liveMap,
    welcomeMessage,
    gamerules,
    moderation,
    monitoring,
    scheduler,
    network,
    mcApi,
    inspector,
    portwarpRunner,
    playitRunner,
    localtonetRunner,
    getRuntimeMode,
    attachWebSocket,
    startServices,
    shutdown,
  };
}
