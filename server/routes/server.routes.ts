import { createWriteStream } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline as streamPipeline } from 'node:stream/promises';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import {
  hasMinimumRole,
  isOperatorConsoleCommandAllowed,
  redactPanelStateForRole,
  redactPlayerForRole,
  redactWorldForRole,
  type PanelAuthService,
} from '../auth.ts';
import { DeployInProgressError, DeployPipeline, ServerNotInstalledError, ServerNotReadyError, ServerRunningError, WorldSwitchRecoveryError } from '../bedrock/deployPipeline.ts';
import { ConfigurationError, validateDeployConfiguration } from '../bedrock/configWriter.ts';
import { CurrentWorldPreflightError } from '../bedrock/currentWorldPreflight.ts';
import { BedrockConsole, BedrockStartTimeoutError, BedrockStopTimeoutError } from '../bedrock/console.ts';
import type { BedrockRestartScheduler } from '../bedrock/scheduler.ts';
import type { StateStore } from '../state.ts';
import { requireSameOrigin } from '../security.ts';
import { SystemInspector } from '../preflight.ts';
import { VersionCatalog } from '../versionCatalog.ts';
import { getMaxArchiveBytes } from '../bedrock/limits.ts';
import { normalizeWorldName, WorldManager, WorldManagerError } from '../bedrock/worldManager.ts';
import { BedrockPackManager, BedrockPackManagerError, MAX_PACK_ARCHIVE_BYTES } from '../bedrock/packManager.ts';
import { SnapshotManagerError, tryCreateBeforeStopSnapshot, type BedrockSnapshotManager } from '../bedrock/snapshots.ts';
import type { BedrockRecoveryManager } from '../bedrock/recovery.ts';
import type { PlayerRoster } from '../bedrock/playerRoster.ts';
import {
  ALLOWED_KIT_ITEMS,
  ALLOWED_PLAYER_EFFECTS,
  DEFAULT_POLICY,
  buildRecordsCsv,
  sanitizeCommandMessage,
  sanitizeTag,
  sendWebhookPayload,
  type PlayerRecordsManager,
} from '../bedrock/playerRecords.ts';
import {
  buildCompanionPackStream,
  getCompanionPackStatusForWorld,
  installCompanionPackToWorld,
  removeCompanionPackFromWorld,
  type LiveMapManager,
} from '../bedrock/liveMap.ts';
import { resolveWorldMapContext, scanWorldLevelDbToTiles } from '../bedrock/worldMapScanner.ts';
import {
  DEFAULT_WELCOME_MESSAGE_SETTINGS,
  WelcomeMessageError,
  type WelcomeMessageManager,
} from '../bedrock/welcomeMessage.ts';
import {
  createDefaultGamerulesSnapshot,
  GamerulesError,
  type BedrockGamerulesManager,
} from '../bedrock/gamerules.ts';
import type { BedrockNetworkMonitor } from '../networkProbe.ts';
import type { MonitoringService, MonitoringSnapshot } from '../monitoring.ts';
import type { AuditLog } from '../audit.ts';
import { RuntimeSettingsCommittedError, RuntimeSettingsError, type RuntimeSettingsManager } from '../runtimeSettings.ts';
import { AdvancedBedrockSettingsError, readAdvancedBedrockSettings } from '../bedrock/advancedSettings.ts';
import { diagnosticSystemSummary, diagnosticSamples, diagnosticTimestamp } from '../diagnostics.ts';
import type { ModerationStore } from '../moderation.ts';
import { isNumericXuid, isValidAvatarStyle, isValidBedrockGamertag, McApiClient, McApiError } from '../mcApi/mcApiClient.ts';
import type { PortwarpRunner } from '../portwarp/portwarpRunner.ts';
import type { PlayitRunner } from '../playit/playitRunner.ts';
import type { LocaltonetRunner } from '../localtonet/localtonetRunner.ts';
import type {
  LiveMapGuiTriggerItem,
  LiveMapStructureType,
  ManagedPlayer,
  PanelRole,
  PlayerDimension,
  PlayitSetupSnapshot,
  PortwarpLoginSnapshot,
  RecoverySnapshot,
  SnapshotManagerSnapshot,
  SystemCheck,
  SystemPreflight,
  TunnelProvider,
  WorldSelection,
} from '../types/backend.ts';

class ProtectedConfigurationError extends Error {}

/** Merge hidden administrator fields on the server, never from a client role. */
function preserveAdminXuids(input: unknown, baseline: readonly string[] | undefined, role: PanelRole | null | undefined): unknown {
  if (hasMinimumRole(role, 'admin')) return input;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return input;
  if (!baseline?.length) throw new ProtectedConfigurationError('Un administrateur doit d’abord configurer les XUID Bedrock.');
  const raw = input as Record<string, unknown>;
  const submitted = raw.adminXuids;
  // Never compare guesses against the hidden values: even success/failure would
  // otherwise become an oracle for an administrator's XUID.
  if (submitted !== undefined && (!Array.isArray(submitted) || submitted.length !== 0)) {
    throw new ProtectedConfigurationError('Le rôle administrateur est requis pour modifier les XUID Bedrock.');
  }
  return { ...raw, adminXuids: [...baseline] };
}

async function resolveSingleAdminIdentifier(
  rawEntry: string,
  dependencies: ServerRouteDependencies,
): Promise<string> {
  const trimmed = rawEntry.trim();
  if (isNumericXuid(trimmed)) return trimmed;
  if (!isValidBedrockGamertag(trimmed)) {
    throw new ConfigurationError(`Invalid administrator XUID or Bedrock gamertag: "${trimmed}".`);
  }
  const needle = trimmed.toLowerCase();
  const knownPlayer = dependencies.players.list().find(
    (player) => player.name.toLowerCase() === needle && player.xuid && isNumericXuid(player.xuid),
  );
  if (knownPlayer?.xuid) {
    return knownPlayer.xuid;
  }
  const allowlisted = dependencies.moderation.getSnapshot().allowlist.find(
    (entry) => entry.name.toLowerCase() === needle && entry.xuid && isNumericXuid(entry.xuid),
  );
  if (allowlisted?.xuid) {
    return allowlisted.xuid;
  }
  if (!dependencies.mcApi) {
    throw new ConfigurationError('Bedrock gamertag lookup is unavailable; enter a numeric Xbox XUID.');
  }
  try {
    const profile = await dependencies.mcApi.lookupBedrockPlayer(trimmed);
    return profile.xuid;
  } catch (error) {
    if (error instanceof McApiError) {
      throw new ConfigurationError(
        error.statusCode === 404
          ? `Could not find Bedrock gamertag "${trimmed}" on Xbox Live / mc-api.io.`
          : `Could not resolve Bedrock gamertag "${trimmed}": ${error.message}`,
      );
    }
    throw new ConfigurationError(`Could not resolve Bedrock gamertag "${trimmed}".`);
  }
}

async function resolveAdminEntries(
  input: unknown,
  dependencies: ServerRouteDependencies,
  role: PanelRole | null | undefined,
): Promise<unknown> {
  if (!hasMinimumRole(role, 'admin')) return input;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return input;
  const raw = input as Record<string, unknown>;
  if (!Array.isArray(raw.adminXuids) || raw.adminXuids.length < 1 || raw.adminXuids.length > 3) {
    return input;
  }
  const resolved: string[] = [];
  for (const entry of raw.adminXuids) {
    if (typeof entry !== 'string') {
      throw new ConfigurationError('Specify 1 to 3 administrator Xbox XUIDs or Bedrock gamertags.');
    }
    resolved.push(await resolveSingleAdminIdentifier(entry, dependencies));
  }
  return { ...raw, adminXuids: resolved };
}

function hiddenDetails(value: string | null): string | null {
  return value ? 'Détails réservés aux administrateurs.' : null;
}

function safeProviderHttpsUrl(rawUrl: string | null, allowedSuffixes: readonly string[]): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    const ok = allowedSuffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
    return ok ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function redactPortwarpSetup(setup: PortwarpLoginSnapshot, role: PanelRole | null | undefined): PortwarpLoginSnapshot {
  const safeUrl = safeProviderHttpsUrl(setup.verificationUrl, ['portwarp.com']);
  if (hasMinimumRole(role, 'operator')) {
    return {
      ...setup,
      verificationUrl: safeUrl,
    };
  }
  return {
    phase: setup.phase,
    verificationUrl: null,
    userCode: null,
    error: hiddenDetails(setup.error),
  };
}

function redactPlayitSetup(setup: PlayitSetupSnapshot, role: PanelRole | null | undefined): PlayitSetupSnapshot {
  const safeUrl = safeProviderHttpsUrl(setup.claimUrl, ['playit.gg']);
  if (hasMinimumRole(role, 'operator')) {
    return {
      ...setup,
      claimUrl: safeUrl,
    };
  }
  return {
    phase: setup.phase,
    claimUrl: null,
    error: hiddenDetails(setup.error),
  };
}

function redactSystem(system: SystemPreflight, role: PanelRole | null | undefined): SystemPreflight {
  if (hasMinimumRole(role, 'admin')) return system;
  const hide = (check: SystemCheck) => check ? { ...check, detail: 'Détails réservés aux administrateurs.' } : check;
  return {
    ...system,
    glibc: hide(system.glibc), libcurl: hide(system.libcurl), legacyOpenSsl: hide(system.legacyOpenSsl),
    portwarpBinary: hide(system.portwarpBinary), localtonetBinary: hide(system.localtonetBinary),
    playitBinary: hide(system.playitBinary), playitCliBinary: hide(system.playitCliBinary), bedrockBinary: hide(system.bedrockBinary),
    warnings: Array.isArray(system.warnings) && system.warnings.length ? ['Des avertissements système sont disponibles pour un administrateur.'] : system.warnings,
  };
}

function redactMonitoring(snapshot: MonitoringSnapshot, role: PanelRole | null | undefined): MonitoringSnapshot {
  if (hasMinimumRole(role, 'admin') || !Array.isArray(snapshot.alerts)) return snapshot;
  return {
    ...snapshot,
    alerts: snapshot.alerts.map((alert) => ({
      id: alert.id, severity: alert.severity, title: alert.title, since: alert.since,
      detail: 'Détails réservés aux administrateurs.',
    })),
    samples: Array.isArray(snapshot.samples) ? snapshot.samples.map((sample) => ({
      timestamp: sample.timestamp, cpuPercent: sample.cpuPercent, memoryBytes: sample.memoryBytes,
      playersOnline: sample.playersOnline, dataDiskFreeBytes: sample.dataDiskFreeBytes, serverDiskFreeBytes: sample.serverDiskFreeBytes,
    })) : snapshot.samples,
  };
}

function redactRecovery(snapshot: RecoverySnapshot, role: PanelRole | null | undefined): RecoverySnapshot {
  return hasMinimumRole(role, 'admin') ? snapshot : { ...snapshot, lastError: hiddenDetails(snapshot.lastError) };
}

function redactSnapshots(snapshot: SnapshotManagerSnapshot, role: PanelRole | null | undefined): SnapshotManagerSnapshot {
  if (hasMinimumRole(role, 'admin') || !snapshot.settings) return snapshot;
  return { ...snapshot, settings: { ...snapshot.settings, lastError: hiddenDetails(snapshot.settings.lastError) } };
}

function parseWorldSelection(value: unknown, fallbackName: string): WorldSelection {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { mode: 'new', name: normalizeWorldName(fallbackName) };
  }
  const raw = value as Record<string, unknown>;
  if (raw.mode === 'existing' && typeof raw.id === 'string') return { mode: 'existing', id: raw.id };
  if (raw.mode === 'new') return { mode: 'new', name: normalizeWorldName(raw.name) };
  throw new WorldManagerError('Choix de monde invalide.');
}

function stoppedForWorldMutation(dependencies: ServerRouteDependencies): string | null {
  const status = dependencies.state.getSnapshot().server;
  if (dependencies.bedrockConsole.isRunning || status.status === 'running' || status.status === 'starting' || status.status === 'stopping'
    || (status.status === 'failed' && status.pid !== null)) return 'Arrête Bedrock avant de modifier, importer ou supprimer un monde ou ses packs.';
  if (dependencies.pipeline.isRunning || dependencies.pipeline.isShuttingDown || dependencies.worldManager.isBusy) return 'Attends la fin de l’opération Bedrock ou du snapshot avant de gérer les mondes.';
  return null;
}

export interface ServerRouteDependencies {
  auth: PanelAuthService;
  state: StateStore;
  pipeline: DeployPipeline;
  bedrockConsole: BedrockConsole;
  scheduler: BedrockRestartScheduler;
  inspector: SystemInspector;
  catalog: VersionCatalog;
  worldManager: WorldManager;
  snapshots: BedrockSnapshotManager;
  recovery: BedrockRecoveryManager;
  players: PlayerRoster;
  playerRecords?: PlayerRecordsManager;
  liveMap?: LiveMapManager;
  network: BedrockNetworkMonitor;
  monitoring: MonitoringService;
  audit: AuditLog;
  tunnelProvider: TunnelProvider;
  portwarpRunner: PortwarpRunner;
  playitRunner: PlayitRunner;
  localtonetRunner: LocaltonetRunner;
  moderation: ModerationStore;
  welcomeMessage?: WelcomeMessageManager;
  gamerules?: BedrockGamerulesManager;
  mcApi?: McApiClient;
  getRuntimeMode: () => Promise<'real'>;
  /** Optional shared HMAC key so REST and WebSocket player IDs match. */
  playerIdKey?: Buffer;
  /** Optional for isolated route fixtures; production always supplies it. */
  runtimeSettings?: RuntimeSettingsManager;
}

export function createServerRouter(dependencies: ServerRouteDependencies): Router {
  const router = Router();
  const playerIdKey = dependencies.playerIdKey ?? randomBytes(32);
  const packManager = new BedrockPackManager(dependencies.worldManager);
  const requireViewer = dependencies.auth.requireRole('viewer');
  const requireOperator = dependencies.auth.requireRole('operator');
  const requireAdmin = dependencies.auth.requireRole('admin');
  // Serialize the HTTP operations that can write hidden administrator XUIDs.
  // Keep the lock until the async handler settles, even if the client disconnects.
  let configurationBusy = false;
  const exclusiveConfiguration = (handler: RequestHandler): RequestHandler => (request, response, next) => {
    if (configurationBusy) {
      response.status(409).json({ error: 'Une autre modification de configuration est en cours.' });
      return;
    }
    configurationBusy = true;
    try {
      // Enter the handler synchronously after the role middleware. Deferring
      // it to a microtask would create a gap in which the role could change.
      const completion = handler(request, response, next);
      void Promise.resolve(completion).catch(next).finally(() => { configurationBusy = false; });
    } catch (error) {
      configurationBusy = false;
      next(error);
    }
  };
  router.use(requireViewer);
  router.use((request, response, next) => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return next();
    return requireOperator(request, response, next);
  });

  const audit = async (request: import('express').Request, action: string, detail = '') => {
    await dependencies.audit.record(dependencies.auth.getPrincipal(request), action, detail).catch(() => undefined);
  };
  const tryAudit = async (request: import('express').Request, action: string, detail: string): Promise<boolean> => {
    try { await dependencies.audit.record(dependencies.auth.getPrincipal(request), action, detail); return true; }
    catch { return false; }
  };
  // A request may spend time in filesystem, preflight or audit work. Its
  // principal at admission must not be reused after a role change or logout.
  const currentPrincipal = (request: Request, response: Response, minimumRole: PanelRole = 'viewer') => {
    const principal = dependencies.auth.getPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: 'Authentification requise.' });
      return null;
    }
    if (!hasMinimumRole(principal.role, minimumRole)) {
      response.status(403).json({ error: `Rôle ${minimumRole} ou supérieur requis pour cette action.` });
      return null;
    }
    return principal;
  };
  const visibleUnexpectedError = (request: Request, error: unknown, fallback: string): string => {
    const role = dependencies.auth.getPrincipal(request)?.role;
    return hasMinimumRole(role, 'admin') && error instanceof Error && error.message ? error.message : fallback;
  };
  const streamAdminArchive = async (request: Request, response: Response, archive: { fileName: string; stream: Readable }) => {
    if (!currentPrincipal(request, response, 'admin')) {
      archive.stream.destroy();
      return;
    }
    const authorized = () => hasMinimumRole(dependencies.auth.getPrincipal(request)?.role, 'admin');
    const guard = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        if (!authorized()) callback(new Error('Session ou permissions modifiées pendant le téléchargement.'));
        else callback(null, chunk);
      },
    });
    const stopIfUnauthorized = () => {
      if (authorized()) return;
      guard.destroy(new Error('Session ou permissions modifiées pendant le téléchargement.'));
      archive.stream.destroy();
    };
    const unsubscribe = dependencies.auth.onSessionChange(stopIfUnauthorized);
    const timer = setInterval(stopIfUnauthorized, 30_000);
    timer.unref();
    response.setHeader('Content-Type', 'application/zip');
    response.attachment(archive.fileName);
    try {
      await streamPipeline(archive.stream, guard, response);
    } finally {
      clearInterval(timer);
      unsubscribe();
    }
  };

  router.get('/status', async (request, response, next) => {
    try {
      response.setHeader('Cache-Control', 'no-store');
      const [system, snapshots] = await Promise.all([
        dependencies.inspector.inspect(),
        dependencies.snapshots.getSnapshotWithDisk(),
      ]);
      const principal = currentPrincipal(request, response);
      if (!principal) return;
      const runtimeMode = await dependencies.getRuntimeMode();
      response.json({
        state: redactPanelStateForRole(dependencies.state.getSnapshot(), principal.role),
        runtimeMode,
        tunnelProvider: dependencies.tunnelProvider,
        portwarpSetup: redactPortwarpSetup(dependencies.portwarpRunner.getSetupSnapshot(), principal.role),
        playitSetup: redactPlayitSetup(dependencies.playitRunner.getSetupSnapshot(), principal.role),
        localtonetSetup: (() => {
          const snap = dependencies.localtonetRunner.getSetupSnapshot();
          return hasMinimumRole(principal.role, 'operator') ? snap : { ...snap, error: hiddenDetails(snap.error) };
        })(),
        system: redactSystem(system, principal?.role),
        serverDirectory: hasMinimumRole(principal.role, 'admin') ? dependencies.pipeline.serverDirectoryPath : 'Directory restricted to administrators',
        deployBusy: dependencies.pipeline.isRunning,
        lifecycleBusy: Boolean(dependencies.pipeline.isOperationActive),
        worldSwitchRecoveryRequired: Boolean(dependencies.pipeline.isWorldSwitchRecoveryRequired),
        scheduler: (() => {
          const scheduler = dependencies.scheduler.getSnapshot();
          return hasMinimumRole(principal?.role, 'admin') ? scheduler : { ...scheduler, error: hiddenDetails(scheduler.error) };
        })(),
        snapshots: redactSnapshots(snapshots, principal?.role),
        recovery: redactRecovery(dependencies.recovery.getSnapshot(), principal?.role),
        monitoring: redactMonitoring(dependencies.monitoring.getSnapshot(1), principal?.role),
        moderation: hasMinimumRole(principal.role, 'operator') ? dependencies.moderation.getSnapshot() : {
          allowlistEnforced: dependencies.moderation.getSnapshot().allowlistEnforced,
          allowlist: [],
          bans: [],
        },
        welcomeMessage: dependencies.welcomeMessage?.getSnapshot() ?? { ...DEFAULT_WELCOME_MESSAGE_SETTINGS },
        gamerules: dependencies.gamerules?.getSnapshot() ?? createDefaultGamerulesSnapshot(),
        excludedSubsystems: {
          tunnels: false,
          chatbot: true,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/settings/bedrock-advanced', async (request, response, next) => {
    try {
      response.setHeader('Cache-Control', 'no-store');
      const settings = await readAdvancedBedrockSettings(dependencies.pipeline.serverDirectoryPath, dependencies.state.getSnapshot().activeConfig?.version ?? null);
      if (!currentPrincipal(request, response)) return;
      response.json(settings);
    } catch (error) {
      next(error);
    }
  });

  router.put('/settings/bedrock-advanced', requireSameOrigin, async (request, response) => {
    let result: { changed: boolean; backupName: string | null };
    try {
      result = await dependencies.pipeline.saveAdvancedSettings(request.body);
    } catch (error) {
      if (error instanceof AdvancedBedrockSettingsError) { response.status(error.statusCode).json({ error: error.message }); return; }
      if (error instanceof DeployInProgressError || error instanceof ServerNotInstalledError || error instanceof ServerRunningError) {
        response.status(409).json({ error: error.message }); return;
      }
      response.status(409).json({ error: 'Fichier Bedrock absent, modifié ou non sûr ; vérifie le fichier et ses sauvegardes avant de réessayer.' });
      return;
    }
    // A later audit/readback failure must not be reported as a failed write.
    const auditRecorded = result.changed
      ? await tryAudit(request, 'bedrock-advanced-settings-updated', 'Réglages avancés Bedrock enregistrés pendant l’arrêt.')
      : null;
    let settings: Awaited<ReturnType<typeof readAdvancedBedrockSettings>> | null = null;
    let readbackWarning: string | null = null;
    try {
      settings = await readAdvancedBedrockSettings(dependencies.pipeline.serverDirectoryPath, dependencies.state.getSnapshot().activeConfig?.version ?? null);
      if (!settings.available) readbackWarning = 'La relecture est indisponible ; vérifie server.properties avant de réessayer.';
    } catch { readbackWarning = 'La relecture est indisponible ; vérifie server.properties avant de réessayer.'; }
    if (!currentPrincipal(request, response)) return;
    response.json({ saved: true, changed: result.changed, backupName: result.backupName, restartRequired: result.changed, auditRecorded, settings, readbackWarning });
  });

  router.get('/settings/runtime', requireAdmin, async (_request, response) => {
    if (!dependencies.runtimeSettings) { response.status(503).json({ error: 'Gestion des réglages indisponible.' }); return; }
    response.setHeader('Cache-Control', 'no-store');
    const settings = await dependencies.runtimeSettings.getSnapshot(dependencies.tunnelProvider, dependencies.scheduler.getSnapshot());
    if (!currentPrincipal(_request, response, 'admin')) return;
    response.json(settings);
  });

  router.put('/settings/runtime', requireAdmin, requireSameOrigin, async (request, response) => {
    if (!dependencies.runtimeSettings) { response.status(503).json({ error: 'Gestion des réglages indisponible.' }); return; }
    let changed: boolean;
    let persistenceWarning: string | null = null;
    try {
      changed = await dependencies.runtimeSettings.update(request.body);
    } catch (error) {
      if (error instanceof RuntimeSettingsCommittedError) {
        changed = true;
        persistenceWarning = error.message;
      } else {
        if (error instanceof RuntimeSettingsError) { response.status(error.statusCode).json({ error: error.message }); return; }
        response.status(500).json({ error: 'Impossible de modifier les réglages en sécurité ; vérifie leur état avant de réessayer.' });
        return;
      }
    }
    const auditRecorded = changed
      ? await tryAudit(request, 'runtime-settings-updated', 'Fournisseur et/ou planification enregistrés ; redémarrage du panneau requis.')
      : null;
    let settings: Awaited<ReturnType<RuntimeSettingsManager['getSnapshot']>> | null = null;
    let readbackWarning: string | null = null;
    try {
      settings = await dependencies.runtimeSettings.getSnapshot(dependencies.tunnelProvider, dependencies.scheduler.getSnapshot());
      if (!settings.editable) readbackWarning = 'La relecture est indisponible ; vérifie les réglages avant de réessayer.';
    } catch { readbackWarning = 'La relecture est indisponible ; vérifie les réglages avant de réessayer.'; }
    if (!currentPrincipal(request, response, 'admin')) return;
    response.json({ changed, restartRequired: changed, auditRecorded, settings, readbackWarning, persistenceWarning });
  });

  router.get('/versions', (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.json({ versions: dependencies.catalog.publicEntries() });
  });

  router.get('/worlds', async (request, response, next) => {
    try {
      response.setHeader('Cache-Control', 'no-store');
      const worlds = await dependencies.worldManager.listWorlds();
      const principal = currentPrincipal(request, response);
      if (!principal) return;
      response.json({ worlds: worlds.map((world) => redactWorldForRole(world, principal.role)) });
    } catch (error) {
      next(error);
    }
  });

  router.get('/worlds/:id/resume-preflight', requireOperator, requireSameOrigin, async (request, response) => {
    // This read can reserve the world queue while scanning; prevent a different
    // site from triggering it with an authenticated operator's browser.
    response.setHeader('Cache-Control', 'no-store');
    const unavailable = stoppedForWorldMutation(dependencies);
    if (unavailable) { response.status(409).json({ error: unavailable }); return; }
    const active = dependencies.state.getSnapshot().activeConfig;
    if (!active) { response.status(409).json({ error: 'Aucune configuration Bedrock installée à comparer.' }); return; }
    try {
      // The world queue is reserved synchronously before any filesystem await.
      const world = await dependencies.worldManager.validateResumeCandidate(request.params.id, active);
      if (!currentPrincipal(request, response, 'operator')) return;
      const current = dependencies.state.getSnapshot().activeConfig;
      if (stoppedForWorldMutation(dependencies) || !current || current.version !== active.version || current.levelName !== active.levelName) {
        response.status(409).json({ error: 'L’état a changé pendant la vérification ; recommence.' });
        return;
      }
      response.setHeader('Cache-Control', 'no-store');
      response.json({ world, validated: true, loaded: false, mode: 'validation-only' });
    } catch (error) {
      if (!currentPrincipal(request, response, 'operator')) return;
      if (error instanceof WorldManagerError) { response.status(error.statusCode).json({ error: error.message }); return; }
      response.status(500).json({ error: 'Impossible de vérifier ce monde sans modification.' });
    }
  });

  router.post('/worlds/:id/switch', requireOperator, requireSameOrigin, exclusiveConfiguration(async (request, response) => {
    if (request.body?.confirm !== 'SWITCH_BEDROCK_WORLD') {
      response.status(400).json({ error: 'Confirme explicitement le changement de monde.' }); return;
    }
    const phase = dependencies.scheduler.getSnapshot().phase;
    if (phase === 'countdown' || phase === 'restarting') {
      response.status(409).json({ error: 'Un redémarrage planifié est en cours.' }); return;
    }
    try {
      const world = await dependencies.pipeline.switchWorld(request.params.id);
      await audit(request, 'world-switch-configured', `Configuration du monde ${world.id} appliquée et démarrage signalé ; identité chargée non vérifiée.`);
      if (!currentPrincipal(request, response, 'operator')) return;
      const state = dependencies.state.getSnapshot();
      const target = dependencies.worldManager.getWorld(world.id);
      if (!dependencies.bedrockConsole.isReady || dependencies.bedrockConsole.pid === null
        || state.server.status !== 'running' || state.server.pid !== dependencies.bedrockConsole.pid
        || state.activeConfig?.levelName !== target.folder || state.activeConfig.version !== target.version) {
        throw new Error('Le nouvel état ne peut plus être confirmé.');
      }
      if (dependencies.liveMap) {
        const ctx = await resolveWorldMapContext(dependencies.pipeline.serverDirectoryPath, state.activeConfig);
        dependencies.liveMap.setWorldContext(ctx);
      }
      response.json({ configurationApplied: true, startupConfirmed: true, worldIdentityVerified: false, world });
    } catch (error) {
      await audit(request, 'world-switch-failed', 'Changement de monde non confirmé ; vérifier la configuration et le processus.');
      if (!currentPrincipal(request, response, 'operator')) return;
      if (error instanceof WorldSwitchRecoveryError) {
        response.status(409).json({ error: error.message, recoveryRequired: true }); return;
      }
      if (error instanceof WorldManagerError) { response.status(error.statusCode).json({ error: error.message }); return; }
      if (error instanceof DeployInProgressError || error instanceof ServerNotReadyError || error instanceof ServerNotInstalledError
        || error instanceof CurrentWorldPreflightError || error instanceof ConfigurationError) {
        response.status(409).json({ error: error.message }); return;
      }
      const timeout = error instanceof BedrockStartTimeoutError || error instanceof BedrockStopTimeoutError;
      response.status(timeout ? 504 : 502).json({ error: 'Changement non confirmé. Vérifie l’état et la configuration avant de réessayer.' });
    }
  }));

  router.post('/world-switch/recover', requireAdmin, requireSameOrigin, exclusiveConfiguration(async (request, response) => {
    if (request.body?.confirm !== 'ALL_BEDROCK_PROCESSES_STOPPED') {
      response.status(400).json({ error: 'Confirme avoir arrêté et vérifié tous les processus Bedrock de cette installation.' }); return;
    }
    try {
      await dependencies.pipeline.recoverWorldSwitch();
      await audit(request, 'world-switch-recovered', 'Configuration précédente restaurée après confirmation manuelle ; Bedrock reste arrêté.');
      if (!currentPrincipal(request, response, 'admin')) return;
      response.json({ recovered: true, serverStarted: false });
    } catch (error) {
      await audit(request, 'world-switch-recovery-failed', 'Restauration non confirmée ; inspection manuelle requise.');
      if (!currentPrincipal(request, response, 'admin')) return;
      response.status(409).json({ error: visibleUnexpectedError(request, error, 'Restauration impossible ; inspection manuelle requise.') });
    }
  }));

  router.get('/worlds/:id/packs', async (request, response) => {
    try {
      response.setHeader('Cache-Control', 'no-store');
      const packs = await packManager.listForWorld(request.params.id);
      if (!currentPrincipal(request, response)) return;
      response.json(packs);
    } catch (error) {
      if (!currentPrincipal(request, response)) return;
      if (error instanceof BedrockPackManagerError || error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: 'Impossible de lire les packs du monde.' });
    }
  });

  router.post('/packs/import', requireAdmin, requireSameOrigin, async (request, response) => {
    const unavailable = stoppedForWorldMutation(dependencies);
    if (unavailable) {
      response.status(409).json({ error: unavailable });
      return;
    }
    const rawFileName = (typeof request.query.fileName === 'string' ? request.query.fileName : '').trim();
    if (!/\.(mcpack|mcaddon|zip)$/i.test(rawFileName)) {
      response.status(400).json({ error: 'Sélectionne un fichier .mcpack ou une archive .zip/.mcaddon contenant un seul pack.' });
      return;
    }
    const declaredLength = Number(request.header('content-length') ?? 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_PACK_ARCHIVE_BYTES) {
      response.status(413).json({ error: 'Archive de pack trop volumineuse (limite : 256 Mio).' });
      return;
    }

    const uploadPath = path.join(path.dirname(dependencies.worldManager.manifestPath), `.pack-upload-${randomUUID()}.zip`);
    let receivedBytes = 0;
    const limiter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        receivedBytes += chunk.length;
        if (receivedBytes > MAX_PACK_ARCHIVE_BYTES) callback(new BedrockPackManagerError('Archive de pack trop volumineuse (limite : 256 Mio).', 413));
        else callback(null, chunk);
      },
    });

    try {
      await streamPipeline(request, limiter, createWriteStream(uploadPath, { flags: 'wx', mode: 0o600 }));
      const unavailableAfterUpload = stoppedForWorldMutation(dependencies);
      if (unavailableAfterUpload) {
        response.status(409).json({ error: unavailableAfterUpload });
        return;
      }
      if (receivedBytes === 0) throw new BedrockPackManagerError('Le fichier importé est vide.');
      const pack = await packManager.importArchive(uploadPath);
      await audit(request, 'bedrock-pack-imported', `${pack.kind === 'resource' ? 'Resource pack' : 'Behavior pack'} « ${pack.name} » (${pack.uuid}) importé.`);
      if (!currentPrincipal(request, response, 'admin')) return;
      response.status(201).json({ pack });
    } catch (error) {
      if (!currentPrincipal(request, response, 'admin')) return;
      if (error instanceof BedrockPackManagerError || error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(400).json({ error: visibleUnexpectedError(request, error, 'Archive de pack Bedrock invalide.') });
    } finally {
      await rm(uploadPath, { force: true }).catch(() => undefined);
    }
  });

  router.put('/worlds/:id/packs/:uuid', requireAdmin, requireSameOrigin, async (request, response) => {
    const unavailable = stoppedForWorldMutation(dependencies);
    if (unavailable) {
      response.status(409).json({ error: unavailable });
      return;
    }
    try {
      const snapshot = await packManager.setActive(request.params.id, request.params.uuid, request.body?.enabled);
      const pack = snapshot.packs.find((candidate) => candidate.uuid === request.params.uuid.toLowerCase());
      await audit(request, 'world-pack-activation-changed', `${pack?.kind === 'resource' ? 'Resource pack' : 'Behavior pack'} « ${pack?.name ?? request.params.uuid} » ${request.body?.enabled ? 'activé' : 'désactivé'} dans « ${snapshot.worldName} ».`);
      if (!currentPrincipal(request, response, 'admin')) return;
      response.json(snapshot);
    } catch (error) {
      if (!currentPrincipal(request, response, 'admin')) return;
      if (error instanceof BedrockPackManagerError || error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: visibleUnexpectedError(request, error, 'Impossible de modifier les packs du monde.') });
    }
  });

  router.get('/snapshots', async (request, response, next) => {
    try {
      response.setHeader('Cache-Control', 'no-store');
      const snapshots = await dependencies.snapshots.getSnapshotWithDisk();
      const principal = currentPrincipal(request, response);
      if (!principal) return;
      response.json(redactSnapshots(snapshots, principal.role));
    } catch (error) {
      next(error);
    }
  });

  router.put('/snapshots/settings', requireAdmin, requireSameOrigin, async (request, response) => {
    try {
      const snapshot = await dependencies.snapshots.updateSettings(request.body);
      await audit(request, 'snapshot-settings-updated', `Planification ${snapshot.settings.enabled ? 'activée' : 'désactivée'}; intervalle ${snapshot.settings.intervalHours} h, rétention ${snapshot.settings.retentionPerWorld}.`);
      if (!currentPrincipal(request, response, 'admin')) return;
      response.json(snapshot);
    } catch (error) {
      if (!currentPrincipal(request, response, 'admin')) return;
      if (error instanceof SnapshotManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(400).json({ error: visibleUnexpectedError(request, error, 'Réglages de snapshots invalides.') });
    }
  });

  router.get('/worlds/:id/snapshots', (request, response) => {
    try {
      const world = dependencies.worldManager.getWorld(request.params.id);
      response.setHeader('Cache-Control', 'no-store');
      response.json({ worldId: world.id, snapshots: dependencies.snapshots.listForWorld(world.id) });
    } catch (error) {
      if (error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: 'Impossible de lister les snapshots du monde.' });
    }
  });

  router.post('/worlds/:id/snapshots', requireSameOrigin, async (request, response) => {
    try {
      const world = dependencies.worldManager.getWorld(request.params.id);
      const snapshot = await dependencies.snapshots.createSnapshot(world.id, 'manual');
      await audit(request, 'world-snapshot-created', `Snapshot manuel créé pour ${world.name} (${snapshot.sizeBytes} octets).`);
      const manager = await dependencies.snapshots.getSnapshotWithDisk();
      const principal = currentPrincipal(request, response);
      if (!principal) return;
      response.status(201).json({ snapshot, manager: redactSnapshots(manager, principal.role) });
    } catch (error) {
      if (error instanceof SnapshotManagerError) {
        // Online snapshot failures can embed filenames returned by Bedrock logs.
        response.status(error.statusCode).json({ error: visibleUnexpectedError(request, error, 'Échec de la création du snapshot.') });
        return;
      }
      if (error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: visibleUnexpectedError(request, error, 'Échec de la création du snapshot.') });
    }
  });

  router.get('/snapshots/:id/download', requireAdmin, async (request, response) => {
    try {
      const archive = await dependencies.snapshots.getArchive(request.params.id);
      await audit(request, 'snapshot-download-requested', 'Téléchargement d’une archive de snapshot demandé.');
      await streamAdminArchive(request, response, archive);
    } catch (error) {
      if (response.headersSent || response.destroyed) {
        if (!response.destroyed) response.destroy(error as Error);
        return;
      }
      if (!currentPrincipal(request, response, 'admin')) return;
      if (error instanceof SnapshotManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: 'Échec du téléchargement du snapshot.' });
    }
  });

  router.post('/snapshots/:id/restore', requireAdmin, requireSameOrigin, async (request, response) => {
    try {
      const result = await dependencies.snapshots.restoreSnapshot(request.params.id);
      await audit(request, 'world-snapshot-restored', `Snapshot ${result.restored.id} restauré; sauvegarde préalable ${result.beforeRestore?.id ?? 'non nécessaire (monde absent)'}.`);
      const manager = await dependencies.snapshots.getSnapshotWithDisk();
      if (!currentPrincipal(request, response, 'admin')) return;
      response.json({ ...result, manager });
    } catch (error) {
      if (!currentPrincipal(request, response, 'admin')) return;
      if (error instanceof SnapshotManagerError || error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: visibleUnexpectedError(request, error, 'Échec de la restauration du snapshot.') });
    }
  });

  router.delete('/snapshots/:id', requireAdmin, requireSameOrigin, async (request, response) => {
    try {
      await dependencies.snapshots.deleteSnapshot(request.params.id);
      await audit(request, 'world-snapshot-deleted', `Snapshot ${request.params.id} supprimé.`);
      if (!currentPrincipal(request, response, 'admin')) return;
      response.json({ deleted: true, id: request.params.id });
    } catch (error) {
      if (!currentPrincipal(request, response, 'admin')) return;
      if (error instanceof SnapshotManagerError || error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: 'Échec de la suppression du snapshot.' });
    }
  });

  router.get('/players', (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const principal = dependencies.auth.getPrincipal(request);
    const adminXuids = dependencies.state.getSnapshot().activeConfig?.adminXuids ?? [];
    response.json({
      players: dependencies.players.list().map((player) => redactPlayerForRole(player, principal?.role, playerIdKey, adminXuids)),
      admins: hasMinimumRole(principal?.role, 'admin') ? adminXuids : [],
    });
  });

  router.get('/players/:id/avatar', async (request, response) => {
    const principal = currentPrincipal(request, response, 'viewer');
    if (!principal) return;
    if (!dependencies.mcApi) {
      response.status(204).end();
      return;
    }
    const rawId = request.params.id.trim();
    if (!rawId) {
      response.status(204).end();
      return;
    }
    const style = isValidAvatarStyle(request.query.style) ? request.query.style : 'face';
    const parsedSize = Number(request.query.size ?? 64);
    const size = Number.isFinite(parsedSize) ? Math.max(16, Math.min(512, Math.round(parsedSize))) : 64;

    const adminXuids = dependencies.state.getSnapshot().activeConfig?.adminXuids ?? [];
    const roster = dependencies.players.list();
    const isAdmin = hasMinimumRole(principal.role, 'admin');
    const isOperator = hasMinimumRole(principal.role, 'operator');

    let resolvedIdentifier: string | null = null;
    const matchedPlayer = roster.find((player) => {
      const redactedId = redactPlayerForRole(player, principal.role, playerIdKey, adminXuids).id;
      if (redactedId === rawId) return true;
      if (!isAdmin) return false;
      return (
        player.id === rawId
        || player.xuid === rawId
        || player.name.toLowerCase() === rawId.toLowerCase()
      );
    });

    if (matchedPlayer) {
      if (matchedPlayer.xuid && isNumericXuid(matchedPlayer.xuid)) {
        resolvedIdentifier = matchedPlayer.xuid;
      } else if (isValidBedrockGamertag(matchedPlayer.name) && !matchedPlayer.name.startsWith('Player ')) {
        resolvedIdentifier = matchedPlayer.name;
      }
    } else if (isAdmin && (isNumericXuid(rawId) || isValidBedrockGamertag(rawId))) {
      resolvedIdentifier = rawId;
    } else if (isOperator && isValidBedrockGamertag(rawId)) {
      const mod = dependencies.moderation.getSnapshot();
      const allowedEntry = mod.allowlist.find((entry) => entry.name.toLowerCase() === rawId.toLowerCase())
        ?? mod.bans.find((entry) => entry.name.toLowerCase() === rawId.toLowerCase());
      if (allowedEntry) {
        resolvedIdentifier = allowedEntry.xuid && isNumericXuid(allowedEntry.xuid)
          ? allowedEntry.xuid
          : allowedEntry.name;
      }
    }

    if (!resolvedIdentifier) {
      response.status(204).end();
      return;
    }

    try {
      const png = await dependencies.mcApi.fetchAvatarPng(resolvedIdentifier, style, size);
      if (!currentPrincipal(request, response, 'viewer')) return;
      response.setHeader('Content-Type', 'image/png');
      response.setHeader('Cache-Control', 'private, max-age=300, must-revalidate');
      response.send(png);
    } catch {
      if (!response.headersSent) {
        response.status(204).end();
      }
    }
  });

  router.get('/mc-api/lookup', requireOperator, async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    const rawQuery = typeof request.query.query === 'string'
      ? request.query.query
      : typeof request.query.name === 'string'
        ? request.query.name
        : typeof request.query.xuid === 'string'
          ? request.query.xuid
          : '';
    const query = rawQuery.trim();
    if (!query || (!isNumericXuid(query) && !isValidBedrockGamertag(query))) {
      response.status(400).json({ error: 'Enter a valid Xbox XUID (digits) or Bedrock gamertag (2–20 chars).' });
      return;
    }

    if (!dependencies.mcApi) {
      const local = dependencies.players.list().find(
        (player) => (player.xuid === query || player.name.toLowerCase() === query.toLowerCase()) && player.xuid && isNumericXuid(player.xuid),
      );
      if (local?.xuid) {
        response.json({
          xuid: local.xuid,
          name: local.name,
          uuid: null,
          source: 'local-roster',
          cachedAt: local.lastSeenAt,
        });
        return;
      }
      response.status(503).json({ error: 'mc-api.io client is not configured.' });
      return;
    }

    try {
      const profile = await dependencies.mcApi.lookupBedrockPlayer(query);
      if (!currentPrincipal(request, response, 'operator')) return;
      response.json(profile);
    } catch (error) {
      if (error instanceof McApiError && error.statusCode >= 500) {
        const local = dependencies.players.list().find(
          (player) => (player.xuid === query || player.name.toLowerCase() === query.toLowerCase()) && player.xuid && isNumericXuid(player.xuid),
        );
        if (local?.xuid) {
          response.json({
            xuid: local.xuid,
            name: local.name,
            uuid: null,
            source: 'local-roster',
            cachedAt: local.lastSeenAt,
          });
          return;
        }
      }
      if (error instanceof McApiError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(502).json({ error: 'Unable to query mc-api.io.' });
    }
  });

  router.put('/access/admins', requireAdmin, requireSameOrigin, exclusiveConfiguration(async (request, response) => {
    try {
      const current = dependencies.state.getSnapshot().activeConfig;
      if (!current) throw new ServerNotInstalledError();
      const entries = request.body?.adminXuids;
      if (!Array.isArray(entries) || entries.length < 1 || entries.length > 3
        || entries.some((entry: unknown) => typeof entry !== 'string' || !entry.trim())) {
        response.status(400).json({ error: 'Fournis de 1 à 3 XUID ou gamertags Bedrock administrateur.' });
        return;
      }
      const resolvedInput = await resolveAdminEntries({ adminXuids: entries }, dependencies, 'admin') as { adminXuids: string[] };
      const adminXuids = resolvedInput.adminXuids;
      if (!Array.isArray(adminXuids) || adminXuids.length < 1 || adminXuids.length > 3
        || adminXuids.some((entry) => typeof entry !== 'string' || !/^\d{1,20}$/.test(entry))) {
        response.status(400).json({ error: 'Fournis de 1 à 3 XUID administrateur contenant uniquement des chiffres.' });
        return;
      }
      if (new Set(adminXuids).size !== adminXuids.length) {
        response.status(400).json({ error: 'Les XUID administrateur doivent être uniques.' });
        return;
      }
      const next = { ...current, adminXuids: [...adminXuids] };
      await dependencies.pipeline.saveConfiguration(next);
      const activeWorld = dependencies.worldManager.findByVersionAndFolder(current.version, current.levelName);
      if (activeWorld) await dependencies.worldManager.updateConfiguration(activeWorld.id, next);
      await audit(request, 'bedrock-admins-updated', `${adminXuids.length} XUID administrateur enregistrés dans permissions.json.`);
      if (!currentPrincipal(request, response, 'admin')) return;
      response.json({ admins: adminXuids, state: dependencies.state.getSnapshot() });
    } catch (error) {
      if (!currentPrincipal(request, response, 'admin')) return;
      if (error instanceof ConfigurationError) {
        response.status(400).json({ error: error.message });
        return;
      }
      if (error instanceof DeployInProgressError || error instanceof ServerNotInstalledError || error instanceof ServerRunningError) {
        response.status(409).json({ error: error.message });
        return;
      }
      if (error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: visibleUnexpectedError(request, error, 'Échec de la mise à jour des administrateurs Bedrock.') });
    }
  }));

  router.get('/audit', dependencies.auth.requireRole('admin'), (request, response) => {
    const limit = Number(request.query.limit ?? 100);
    response.setHeader('Cache-Control', 'no-store');
    response.json({ events: dependencies.audit.list(Number.isFinite(limit) ? limit : 100) });
  });

  router.get('/recovery', (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.json(redactRecovery(dependencies.recovery.getSnapshot(), dependencies.auth.getPrincipal(request)?.role));
  });

  router.put('/recovery/settings', requireAdmin, requireSameOrigin, async (request, response) => {
    try {
      const recovery = await dependencies.recovery.updateSettings(request.body);
      await audit(request, 'recovery-settings-updated', `Reprise crash ${recovery.settings.restartAfterCrash ? 'activée' : 'désactivée'}; démarrage après restart ${recovery.settings.startAfterPanelRestart ? 'activé' : 'désactivé'}.`);
      if (!currentPrincipal(request, response, 'admin')) return;
      response.json(recovery);
    } catch (error) {
      response.status(400).json({ error: visibleUnexpectedError(request, error, 'Réglages de reprise invalides.') });
    }
  });

  router.get('/monitoring', (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.json(redactMonitoring(dependencies.monitoring.getSnapshot(), dependencies.auth.getPrincipal(request)?.role));
  });

  router.put('/monitoring/settings', requireAdmin, requireSameOrigin, async (request, response) => {
    try {
      const monitoring = await dependencies.monitoring.updateSettings(request.body);
      await audit(request, 'monitoring-settings-updated', 'Seuils d’alertes métriques mis à jour.');
      if (!currentPrincipal(request, response, 'admin')) return;
      response.json(monitoring);
    } catch (error) {
      response.status(400).json({ error: visibleUnexpectedError(request, error, 'Réglages de supervision invalides.') });
    }
  });

  router.get('/network-check', async (request, response, next) => {
    const source = request.query.source;
    if (source !== 'local' && source !== 'tunnel' && source !== 'external') {
      response.status(400).json({ error: 'Choisis source=local, source=tunnel ou source=external.' });
      return;
    }
    try {
      response.setHeader('Cache-Control', 'no-store');
      const result = await dependencies.network.probe(source);
      if (!currentPrincipal(request, response)) return;
      response.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get('/diagnostics/export', requireAdmin, async (request, response, next) => {
    try {
      const [system, snapshots] = await Promise.all([
        dependencies.inspector.inspect(true),
        dependencies.snapshots.getSnapshotWithDisk(),
      ]);
      const state = dependencies.state.getSnapshot();
      const monitoring = dependencies.monitoring.getSnapshot(240);
      const recoverySnapshot = dependencies.recovery.getSnapshot();
      const report = {
        schemaVersion: 2,
        generatedAt: new Date().toISOString(),
        privacy: {
          secretsIncluded: false,
          environmentVariablesIncluded: false,
          worldContentsIncluded: false,
          panelPasswordsIncluded: false,
          playerIdentitiesIncluded: false,
          notes: 'Les journaux et textes libres sont omis. Les métriques et dates restent sensibles : vérifie le fichier avant de le partager.',
        },
        runtime: { nodeVersion: process.version, platform: process.platform, arch: process.arch },
        server: {
          status: state.server.status,
          desiredRunning: state.server.desiredRunning,
          playersOnline: state.server.playersOnline,
          cpuPercent: state.server.cpuPercent,
          memoryBytes: state.server.memoryBytes,
          pipelineStatus: state.pipeline.status,
          pipelineStep: state.pipeline.step,
          pipelineError: state.pipeline.error ? '[DETAILS OMITTED]' : null,
          serverError: state.server.error ? '[DETAILS OMITTED]' : null,
          activeBuild: /^\d+(?:\.\d+){1,3}$/.test(state.activeConfig?.version ?? '') ? state.activeConfig!.version : null,
          tunnelProvider: dependencies.tunnelProvider,
          tunnelLifecycle: dependencies.tunnelProvider === 'portwarp' ? state.portwarp.status
            : dependencies.tunnelProvider === 'playit' ? state.playit.status : state.localtonet.status,
          publicTunnelAddressPresent: Boolean(dependencies.tunnelProvider === 'portwarp' ? state.portwarp.address
            : dependencies.tunnelProvider === 'playit' ? state.playit.address : state.localtonet.address),
        },
        system: diagnosticSystemSummary(system),
        recovery: {
          settings: {
            restartAfterCrash: recoverySnapshot.settings.restartAfterCrash,
            startAfterPanelRestart: recoverySnapshot.settings.startAfterPanelRestart,
            maxAttempts: recoverySnapshot.settings.maxAttempts,
            delaySeconds: recoverySnapshot.settings.delaySeconds,
          },
          phase: recoverySnapshot.phase,
          attempts: recoverySnapshot.attempts,
          nextAttemptAt: diagnosticTimestamp(recoverySnapshot.nextAttemptAt),
          lastError: recoverySnapshot.lastError ? '[DETAILS OMITTED]' : null,
          startupPending: recoverySnapshot.startupPending,
        },
        snapshots: {
          settings: {
            enabled: snapshots.settings.enabled,
            intervalHours: snapshots.settings.intervalHours,
            retentionPerWorld: snapshots.settings.retentionPerWorld,
            maxStorageBytes: snapshots.settings.maxStorageBytes,
            backupBeforeStop: snapshots.settings.backupBeforeStop,
            nextRunAt: diagnosticTimestamp(snapshots.settings.nextRunAt),
            lastRunAt: diagnosticTimestamp(snapshots.settings.lastRunAt),
            lastError: snapshots.settings.lastError ? '[DETAILS OMITTED]' : null,
          },
          count: snapshots.snapshots.length,
          storageUsedBytes: snapshots.storageUsedBytes,
          diskFreeBytes: snapshots.diskFreeBytes,
          diskWarning: snapshots.diskWarning,
        },
        monitoring: {
          settings: {
            lowDiskBytes: monitoring.settings.lowDiskBytes,
            highCpuPercent: monitoring.settings.highCpuPercent,
            highMemoryBytes: monitoring.settings.highMemoryBytes,
          },
          alertCount: monitoring.alerts.length,
          samples: diagnosticSamples(monitoring.samples),
        },
        // Free-form lines may contain unlabelled identities, commands or secrets;
        // pattern matching cannot make them safe to export.
        recentLogs: [],
      };
      const filename = `ncraft-diagnostics-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      await audit(request, 'diagnostic-export-requested', 'Export du diagnostic expurgé demandé.');
      if (!currentPrincipal(request, response, 'admin')) return;
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      response.attachment(filename);
      response.send(`${JSON.stringify(report, null, 2)}\n`);
    } catch (error) {
      next(error);
    }
  });

  router.get('/worlds/:id/export', requireAdmin, async (request, response) => {
    const serverSnapshot = dependencies.state.getSnapshot().server;
    if (dependencies.bedrockConsole.isRunning || serverSnapshot.status === 'running' || (serverSnapshot.status === 'failed' && serverSnapshot.pid !== null) || dependencies.pipeline.isRunning) {
      response.status(409).json({ error: 'Arrête Bedrock et attends la fin des opérations pour garantir une archive cohérente.' });
      return;
    }
    try {
      const archive = await dependencies.worldManager.createWorldArchive(request.params.id);
      await audit(request, 'world-export-requested', 'Téléchargement d’une archive de monde demandé.');
      await streamAdminArchive(request, response, archive);
    } catch (error) {
      if (response.headersSent || response.destroyed) {
        if (!response.destroyed) response.destroy(error as Error);
        return;
      }
      if (!currentPrincipal(request, response, 'admin')) return;
      if (error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: visibleUnexpectedError(request, error, 'Échec de l’export du monde.') });
    }
  });

  router.post('/worlds/import', requireSameOrigin, async (request, response) => {
    const unavailable = stoppedForWorldMutation(dependencies);
    if (unavailable) {
      response.status(409).json({ error: unavailable });
      return;
    }
    const version = (request.header('x-world-version') ?? (typeof request.query.version === 'string' ? request.query.version : '')).trim();
    const rawFileName = (request.header('x-world-file-name') ?? (typeof request.query.fileName === 'string' ? request.query.fileName : '')).trim();
    const name = (request.header('x-world-name') ?? (typeof request.query.name === 'string' ? request.query.name : '')).trim();
    if (!dependencies.catalog.get(version)) {
      response.status(400).json({ error: 'Choisis une version BDS du catalogue pour importer ce monde.' });
      return;
    }
    if (!/\.(mcworld|zip)$/i.test(rawFileName)) {
      response.status(400).json({ error: 'Sélectionne une archive .mcworld ou .zip Bedrock.' });
      return;
    }
    const declaredLength = Number(request.header('content-length') ?? 0);
    const maxBytes = getMaxArchiveBytes();
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      response.status(413).json({ error: 'Archive trop volumineuse.' });
      return;
    }

    const uploadPath = path.join(path.dirname(dependencies.worldManager.manifestPath), `.world-upload-${randomUUID()}.zip`);
    let receivedBytes = 0;
    const limiter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        receivedBytes += chunk.length;
        if (receivedBytes > maxBytes) callback(new WorldManagerError('Archive trop volumineuse.', 413));
        else callback(null, chunk);
      },
    });

    try {
      await streamPipeline(request, limiter, createWriteStream(uploadPath, { flags: 'wx', mode: 0o600 }));
      const unavailableAfterUpload = stoppedForWorldMutation(dependencies);
      if (unavailableAfterUpload) {
        response.status(409).json({ error: unavailableAfterUpload });
        return;
      }
      if (receivedBytes === 0) throw new WorldManagerError('Le fichier importé est vide.');
      const imported = await dependencies.worldManager.importArchive(
        uploadPath,
        normalizeWorldName(name || path.basename(rawFileName, path.extname(rawFileName))),
        version,
        dependencies.state.getSnapshot().activeConfig,
      );
      await audit(request, 'world-imported', `Monde « ${imported.name} » (${imported.id}) importé pour BDS ${version}.`);
      const principal = currentPrincipal(request, response);
      if (!principal) return;
      response.status(201).json({ world: redactWorldForRole(imported, principal.role) });
    } catch (error) {
      if (error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(400).json({ error: visibleUnexpectedError(request, error, 'Archive de monde invalide.') });
    } finally {
      await rm(uploadPath, { force: true }).catch(() => undefined);
    }
  });

  router.patch('/worlds/:id', requireSameOrigin, exclusiveConfiguration(async (request, response) => {
    const unavailable = stoppedForWorldMutation(dependencies);
    if (unavailable) {
      response.status(409).json({ error: unavailable });
      return;
    }
    try {
      const principal = dependencies.auth.getPrincipal(request);
      let world;
      if (request.body?.configuration !== undefined) {
        const record = dependencies.worldManager.getWorld(request.params.id);
        if (!record.version) throw new WorldManagerError('Associe d’abord ce monde à une version BDS avant de modifier ses options.', 409);
        const allowedVersions = new Set(dependencies.catalog.allowedVersionIds());
        allowedVersions.add(record.version);
        const baselineAdmins = record.configuration?.adminXuids ?? dependencies.state.getSnapshot().activeConfig?.adminXuids;
        const preservedInput = preserveAdminXuids(request.body.configuration, baselineAdmins, principal?.role);
        const input = await resolveAdminEntries(preservedInput, dependencies, principal?.role);
        const config = validateDeployConfiguration(input, allowedVersions);
        if (config.version !== record.version) throw new WorldManagerError('La version d’un monde existant est immuable.', 409);
        if (config.levelName !== record.folder) throw new WorldManagerError('Le dossier d’un monde existant ne peut pas être renommé depuis les propriétés.', 409);
        if (dependencies.state.getSnapshot().activeConfig?.version === record.version
          && dependencies.state.getSnapshot().activeConfig?.levelName === record.folder) {
          await dependencies.pipeline.saveConfiguration(config);
        }
        await dependencies.worldManager.updateConfiguration(record.id, config);
        world = (await dependencies.worldManager.listWorlds()).find((candidate) => candidate.id === record.id);
        await audit(request, 'world-configuration-updated', `Options du monde « ${record.name} » (${record.id}) mises à jour.`);
      } else {
        world = await dependencies.worldManager.renameWorld(request.params.id, request.body?.name);
        await audit(request, 'world-renamed', `Monde ${world.id} renommé en « ${world.name} ».`);
      }
      const responsePrincipal = currentPrincipal(request, response);
      if (!responsePrincipal) return;
      response.json({ world: world ? redactWorldForRole(world, responsePrincipal.role) : world });
    } catch (error) {
      if (error instanceof ProtectedConfigurationError) {
        response.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof DeployInProgressError || error instanceof ServerNotInstalledError || error instanceof ServerRunningError) {
        response.status(409).json({ error: error.message });
        return;
      }
      if (error instanceof ConfigurationError) {
        response.status(400).json({ error: error.message });
        return;
      }
      if (error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: visibleUnexpectedError(request, error, 'Échec de la modification du monde.') });
    }
  }));

  router.post('/worlds/:id/assign', requireSameOrigin, async (request, response) => {
    const unavailable = stoppedForWorldMutation(dependencies);
    if (unavailable) {
      response.status(409).json({ error: unavailable });
      return;
    }
    try {
      const version = typeof request.body?.version === 'string' ? request.body.version : '';
      if (!dependencies.catalog.get(version)) throw new WorldManagerError('Cette version BDS ne figure pas dans le catalogue.');
      const world = await dependencies.worldManager.assignVersion(request.params.id, version);
      await audit(request, 'world-version-assigned', `Monde « ${world.name} » (${world.id}) associé à BDS ${version}.`);
      const principal = currentPrincipal(request, response);
      if (!principal) return;
      response.json({ world: redactWorldForRole(world, principal.role) });
    } catch (error) {
      if (error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: visibleUnexpectedError(request, error, 'Échec de l’association du monde à sa version.') });
    }
  });

  // A world stays usable across BDS updates only through an explicit, snapshot-backed
  // migration: an older build can never reopen a world a newer one has loaded.
  router.post('/worlds/:id/upgrade', requireOperator, requireSameOrigin, exclusiveConfiguration(async (request, response) => {
    if (request.body?.confirm !== 'UPGRADE_BEDROCK_WORLD') {
      response.status(400).json({ error: 'Confirme explicitement la migration du monde vers la version installée.' });
      return;
    }
    const unavailable = stoppedForWorldMutation(dependencies);
    if (unavailable) {
      response.status(409).json({ error: unavailable });
      return;
    }
    const active = dependencies.state.getSnapshot().activeConfig;
    if (!active) {
      response.status(409).json({ error: 'Aucune version Bedrock installée ne peut accueillir ce monde.' });
      return;
    }
    try {
      const plan = await dependencies.worldManager.prepareVersionUpgrade(request.params.id, active);
      // The snapshot is the only way back once Bedrock rewrites the world files.
      const snapshot = await dependencies.snapshots.createSnapshot(plan.id, 'manual');
      const world = await dependencies.worldManager.applyVersionUpgrade(plan.id, {
        fromVersion: plan.fromVersion,
        toVersion: plan.toVersion,
      });
      await audit(request, 'world-version-migrated', `Monde « ${world.name} » migré de BDS ${plan.fromVersion} vers ${plan.toVersion} (snapshot ${snapshot.id}).`);
      if (!currentPrincipal(request, response)) return;
      response.json({
        upgraded: true,
        fromVersion: plan.fromVersion,
        toVersion: plan.toVersion,
        snapshotId: snapshot.id,
        world,
      });
    } catch (error) {
      if (error instanceof SnapshotManagerError) {
        response.status(error.statusCode).json({ error: visibleUnexpectedError(request, error, 'La sauvegarde de sécurité a échoué : le monde n’a pas été migré.') });
        return;
      }
      if (error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: visibleUnexpectedError(request, error, 'Échec de la migration du monde.') });
    }
  }));

  router.delete('/worlds/:id', requireAdmin, requireSameOrigin, exclusiveConfiguration(async (request, response) => {
    const unavailable = stoppedForWorldMutation(dependencies);
    if (unavailable) {
      response.status(409).json({ error: unavailable });
      return;
    }
    try {
      const record = dependencies.worldManager.getWorld(request.params.id);
      const deleted = await dependencies.worldManager.deleteWorld(request.params.id, request.body?.confirmName);
      const activeConfig = dependencies.state.getSnapshot().activeConfig;
      if (activeConfig?.version === record.version && activeConfig.levelName === record.folder) {
        await dependencies.state.setActiveConfig(null);
      }
      await audit(request, 'world-deleted', `Monde « ${record.name} » (${deleted.id}) supprimé définitivement.`);
      if (!currentPrincipal(request, response, 'admin')) return;
      response.json({ deleted: true, id: deleted.id });
    } catch (error) {
      if (!currentPrincipal(request, response, 'admin')) return;
      if (error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: visibleUnexpectedError(request, error, 'Échec de la suppression du monde.') });
    }
  }));

  router.get('/logs', requireAdmin, (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.json({ lines: dependencies.bedrockConsole.getRecentLines() });
  });

  router.post('/configuration', requireSameOrigin, exclusiveConfiguration(async (request, response) => {
    try {
      const principal = dependencies.auth.getPrincipal(request);
      const currentConfig = dependencies.state.getSnapshot().activeConfig;
      const allowedVersions = new Set(dependencies.catalog.allowedVersionIds());
      if (currentConfig?.version) allowedVersions.add(currentConfig.version);
      const preservedInput = preserveAdminXuids(request.body?.config, currentConfig?.adminXuids, principal?.role);
      const input = await resolveAdminEntries(preservedInput, dependencies, principal?.role);
      const config = validateDeployConfiguration(input, allowedVersions);
      if (currentConfig && config.levelName !== currentConfig.levelName) {
        throw new WorldManagerError('Le dossier du monde ne peut pas être changé par les réglages ; utilise « Changer de monde » dans Mondes.', 409);
      }
      const activeWorld = currentConfig
        ? dependencies.worldManager.findByVersionAndFolder(currentConfig.version, currentConfig.levelName)
        : null;
      if (activeWorld) {
        if (config.seed !== (activeWorld.seed ?? '')) {
          throw new WorldManagerError('La seed d’un monde existant est verrouillée. Crée un nouveau monde pour générer une autre seed.', 409);
        }
        config.levelName = activeWorld.folder;
        config.seed = activeWorld.seed ?? '';
      }
      await dependencies.pipeline.saveConfiguration(config);
      if (activeWorld) await dependencies.worldManager.updateConfiguration(activeWorld.id, config);
      await audit(request, 'bedrock-configuration-saved', `Réglages Bedrock enregistrés (version ${config.version}, monde ${config.levelName}).`);
      const responsePrincipal = currentPrincipal(request, response);
      if (!responsePrincipal) return;
      response.json({ saved: true, state: redactPanelStateForRole(dependencies.state.getSnapshot(), responsePrincipal.role) });
    } catch (error) {
      if (error instanceof ProtectedConfigurationError) {
        response.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof DeployInProgressError || error instanceof ServerNotInstalledError || error instanceof ServerRunningError) {
        response.status(409).json({ error: error.message });
        return;
      }
      if (error instanceof ConfigurationError) {
        response.status(400).json({ error: error.message });
        return;
      }
      if (error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: visibleUnexpectedError(request, error, 'Échec de l’enregistrement des réglages.') });
    }
  }));

  router.post('/portwarp/retry', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (dependencies.tunnelProvider !== 'portwarp') {
      response.status(409).json({ error: 'Portwarp is not the active tunnel provider configured in .env.' });
      return;
    }
    try {
      const result = await dependencies.portwarpRunner.retryNow();
      await audit(request, 'portwarp-retry-requested', `Portwarp retry checked (status: ${result.status}).`);
      response.status(202).json({
        accepted: true,
        portwarp: {
          status: result.status,
          error: result.error,
          address: result.address,
        },
        portwarpSetup: redactPortwarpSetup(result.setup, principal.role),
      });
    } catch (error) {
      response.status(409).json({
        error: visibleUnexpectedError(request, error, 'Unable to retry Portwarp connection.'),
        portwarpSetup: redactPortwarpSetup(dependencies.portwarpRunner.getSetupSnapshot(), principal.role),
      });
    }
  });

  router.post('/playit/setup', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (dependencies.tunnelProvider !== 'playit') {
      response.status(409).json({ error: 'Playit is not the active tunnel provider configured in .env.' });
      return;
    }
    try {
      dependencies.playitRunner.requestSetup();
      await audit(request, 'playit-setup-requested', 'Playit tunnel initialization / claim flow requested.');
      response.status(202).json({
        accepted: true,
        playitSetup: redactPlayitSetup(dependencies.playitRunner.getSetupSnapshot(), principal.role),
      });
    } catch (error) {
      response.status(409).json({
        error: visibleUnexpectedError(request, error, 'Unable to start Playit setup.'),
        playitSetup: redactPlayitSetup(dependencies.playitRunner.getSetupSnapshot(), principal.role),
      });
    }
  });

  // Moderation: Allowlist & Ban Manager (persisted in DATA_DIR as Bedrock-compatible JSON)
  router.get('/moderation', (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    response.json(dependencies.moderation.getSnapshot());
  });

  router.put('/moderation/allowlist-mode', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    try {
      const enabled = await dependencies.moderation.setAllowlistEnforced(Boolean(request.body?.enabled));
      await audit(request, 'allowlist-mode-updated', `Allowlist enforcement set to ${enabled ? 'enabled' : 'disabled'}.`);
      response.json({ allowlistEnforced: enabled, moderation: dependencies.moderation.getSnapshot() });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Unable to update allowlist mode.' });
    }
  });

  router.post('/moderation/allowlist', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    try {
      const rawName = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
      let resolvedName = rawName;
      let resolvedXuid = typeof request.body?.xuid === 'string' ? request.body.xuid.trim() : '';
      if (!resolvedXuid && rawName && isValidBedrockGamertag(rawName)) {
        const local = dependencies.players.list().find(
          (player) => player.name.toLowerCase() === rawName.toLowerCase() && player.xuid && isNumericXuid(player.xuid),
        );
        if (local?.xuid) {
          resolvedXuid = local.xuid;
        } else if (dependencies.mcApi) {
          try {
            const profile = await dependencies.mcApi.lookupBedrockPlayer(rawName);
            resolvedXuid = profile.xuid;
            if (profile.name) resolvedName = profile.name;
          } catch (error) {
            if (error instanceof McApiError && error.statusCode === 404) {
              response.status(400).json({ error: `Could not find Bedrock gamertag "${rawName}" on Xbox Live / mc-api.io.` });
              return;
            }
            // Fall back gracefully when mc-api.io is unreachable so offline allowlist remains usable.
          }
        }
      }
      const entry = await dependencies.moderation.addAllowlist({
        name: resolvedName,
        xuid: resolvedXuid,
        ignoresPlayerLimit: request.body?.ignoresPlayerLimit,
      });
      await audit(request, 'allowlist-entry-added', `Added ${entry.name} to allowlist.`);
      await dependencies.playerRecords?.recordEvent({
        type: 'allowlist',
        playerId: entry.xuid || entry.name,
        playerName: entry.name,
        summary: `Added ${entry.name} to the allowlist.`,
        actor: principal.username,
      }).catch(() => undefined);
      response.status(201).json({ entry, moderation: dependencies.moderation.getSnapshot() });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Invalid allowlist entry.' });
    }
  });

  router.delete('/moderation/allowlist/:name', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    try {
      const removed = await dependencies.moderation.removeAllowlist(request.params.name);
      if (!removed) {
        response.status(404).json({ error: 'Allowlist entry not found.' });
        return;
      }
      await audit(request, 'allowlist-entry-removed', `Removed ${request.params.name} from allowlist.`);
      await dependencies.playerRecords?.recordEvent({
        type: 'allowlist',
        playerId: request.params.name,
        playerName: request.params.name,
        summary: `Removed ${request.params.name} from the allowlist.`,
        actor: principal.username,
      }).catch(() => undefined);
      response.json({ removed: true, moderation: dependencies.moderation.getSnapshot() });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Unable to remove allowlist entry.' });
    }
  });

  router.post('/moderation/bans', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    try {
      const rawName = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
      let resolvedXuid = typeof request.body?.xuid === 'string' ? request.body.xuid.trim() : '';
      if (!resolvedXuid && rawName && isValidBedrockGamertag(rawName)) {
        const local = dependencies.players.list().find(
          (player) => player.name.toLowerCase() === rawName.toLowerCase() && player.xuid && isNumericXuid(player.xuid),
        );
        if (local?.xuid) {
          resolvedXuid = local.xuid;
        } else if (dependencies.mcApi) {
          try {
            const profile = await dependencies.mcApi.lookupBedrockPlayer(rawName);
            resolvedXuid = profile.xuid;
          } catch {
            // Best-effort auto-resolution for bans so local/test bans never fail offline.
          }
        }
      }
      const ban = await dependencies.moderation.addBan({
        name: rawName,
        xuid: resolvedXuid,
        reason: request.body?.reason,
        expiresAt: request.body?.expiresAt,
        bannedBy: principal.username,
      });
      await audit(request, 'player-banned', `Banned ${ban.name}: ${ban.reason}`);
      await dependencies.playerRecords?.recordEvent({
        type: 'ban',
        playerId: ban.xuid || ban.name,
        playerName: ban.name,
        summary: `Banned ${ban.name}: ${ban.reason}`,
        actor: principal.username,
      }).catch(() => undefined);
      response.status(201).json({ ban, moderation: dependencies.moderation.getSnapshot() });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Invalid ban entry.' });
    }
  });

  router.delete('/moderation/bans/:id', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    try {
      const existingBan = dependencies.moderation.getSnapshot().bans.find(
        (entry) => entry.id.toLowerCase() === request.params.id.trim().toLowerCase()
          || entry.name.toLowerCase() === request.params.id.trim().toLowerCase(),
      );
      const removed = await dependencies.moderation.removeBan(request.params.id);
      if (!removed) {
        response.status(404).json({ error: 'Ban record not found.' });
        return;
      }
      await audit(request, 'player-unbanned', `Removed ban ${request.params.id}.`);
      await dependencies.playerRecords?.recordEvent({
        type: 'unban',
        playerId: existingBan?.xuid || existingBan?.name || request.params.id,
        playerName: existingBan?.name || request.params.id,
        summary: `Unbanned ${existingBan?.name || request.params.id}.`,
        actor: principal.username,
      }).catch(() => undefined);
      response.json({ removed: true, moderation: dependencies.moderation.getSnapshot() });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Unable to remove ban.' });
    }
  });

  router.post('/players/kick', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    const playerName = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
    const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim().slice(0, 120) : 'Removed by moderator';
    if (!/^[A-Za-z0-9_ ]{2,20}$/.test(playerName)) {
      response.status(400).json({ error: 'Invalid player gamertag.' });
      return;
    }
    const command = `kick "${playerName}" ${reason}`;
    if (!dependencies.bedrockConsole.isRunning) {
      response.status(409).json({ error: 'Server is not running.' });
      return;
    }
    // Report what actually happened: the console rejects a command when the
    // child is not ready, and answering `ok` would hide a failed kick.
    if (!dependencies.bedrockConsole.sendCommand(command)) {
      response.status(409).json({ error: 'Bedrock console is not ready; the kick was not sent.' });
      return;
    }
    await audit(request, 'player-kicked', `Kicked ${playerName}: ${reason}`);
    await dependencies.playerRecords?.recordEvent({
      type: 'kick',
      playerId: playerName,
      playerName,
      summary: `Kicked ${playerName}: ${reason}`,
      actor: principal.username,
    }).catch(() => undefined);
    response.json({ ok: true, playerName });
  });

  router.post('/players/whisper', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    const playerName = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
    const message = typeof request.body?.message === 'string' ? request.body.message.trim().slice(0, 200) : '';
    if (!/^[A-Za-z0-9_ ]{2,20}$/.test(playerName) || !message) {
      response.status(400).json({ error: 'Valid player name and message are required.' });
      return;
    }
    const command = `tell "${playerName}" ${message}`;
    if (!dependencies.bedrockConsole.isRunning) {
      response.status(409).json({ error: 'Server is not running.' });
      return;
    }
    if (!dependencies.bedrockConsole.sendCommand(command)) {
      response.status(409).json({ error: 'Bedrock console is not ready; the message was not sent.' });
      return;
    }
    await audit(request, 'player-whispered', `Sent message to ${playerName}.`);
    await dependencies.playerRecords?.recordEvent({
      type: 'whisper',
      playerId: playerName,
      playerName,
      summary: `Whispered ${playerName}: "${message.slice(0, 80)}${message.length > 80 ? '…' : ''}"`,
      actor: principal.username,
    }).catch(() => undefined);
    response.json({ ok: true, playerName });
  });

  router.post('/players/action', requireOperator, requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    const playerName = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
    const action = typeof request.body?.action === 'string' ? request.body.action.trim() : '';
    if (!/^[A-Za-z0-9_ ]{2,20}$/.test(playerName)) {
      response.status(400).json({ error: 'Invalid player gamertag.' });
      return;
    }
    if (!dependencies.bedrockConsole.isRunning || !dependencies.bedrockConsole.isReady) {
      response.status(409).json({ error: 'Server is not running.' });
      return;
    }

    let detail = '';
    if (action === 'gamemode') {
      const gamemode = typeof request.body?.gamemode === 'string' ? request.body.gamemode.trim().toLowerCase() : '';
      if (!['survival', 'creative', 'adventure', 'spectator'].includes(gamemode)) {
        response.status(400).json({ error: 'Invalid gamemode. Choose survival, creative, adventure, or spectator.' });
        return;
      }
      if (!dependencies.bedrockConsole.sendCommand(`gamemode ${gamemode} "${playerName}"`)) {
        response.status(409).json({ error: 'Unable to send gamemode command to Bedrock stdin.' });
        return;
      }
      detail = `Set gamemode of ${playerName} to ${gamemode}.`;
    } else if (action === 'heal') {
      const healed = dependencies.bedrockConsole.sendCommand(`effect "${playerName}" instant_health 1 10 true`);
      const fed = dependencies.bedrockConsole.sendCommand(`effect "${playerName}" saturation 1 10 true`);
      if (!healed || !fed) {
        response.status(409).json({ error: 'Unable to send heal effects to Bedrock stdin.' });
        return;
      }
      detail = `Healed and fed ${playerName}.`;
    } else if (action === 'clear-effects') {
      if (!dependencies.bedrockConsole.sendCommand(`effect "${playerName}" clear`)) {
        response.status(409).json({ error: 'Unable to clear effects via Bedrock stdin.' });
        return;
      }
      detail = `Cleared active effects on ${playerName}.`;
    } else if (action === 'give-xp') {
      const rawLevels = Number(request.body?.levels ?? 5);
      const levels = Number.isFinite(rawLevels) ? Math.max(1, Math.min(1000, Math.round(rawLevels))) : 5;
      if (!dependencies.bedrockConsole.sendCommand(`xp ${levels}L "${playerName}"`)) {
        response.status(409).json({ error: 'Unable to give XP via Bedrock stdin.' });
        return;
      }
      detail = `Gave ${levels} XP levels to ${playerName}.`;
    } else if (action === 'tp-spawn') {
      if (!dependencies.bedrockConsole.sendCommand(`tp "${playerName}" 0 ~ 0`)) {
        response.status(409).json({ error: 'Unable to teleport player to spawn via Bedrock stdin.' });
        return;
      }
      detail = `Teleported ${playerName} to spawn.`;
    } else if (action === 'kill') {
      if (!dependencies.bedrockConsole.sendCommand(`kill "${playerName}"`)) {
        response.status(409).json({ error: 'Unable to kill player via Bedrock stdin.' });
        return;
      }
      detail = `Killed ${playerName}.`;
    } else if (action === 'clear-inventory') {
      if (!dependencies.bedrockConsole.sendCommand(`clear "${playerName}"`)) {
        response.status(409).json({ error: 'Unable to clear inventory via Bedrock stdin.' });
        return;
      }
      detail = `Cleared inventory of ${playerName}.`;
    } else if (action === 'give') {
      const item = typeof request.body?.item === 'string' ? request.body.item.trim() : '';
      if (!/^[a-z0-9_:-]{2,64}$/i.test(item)) {
        response.status(400).json({ error: 'Invalid item id (e.g. diamond, cooked_beef).' });
        return;
      }
      const rawAmount = Number(request.body?.amount ?? 1);
      const amount = Number.isFinite(rawAmount) ? Math.max(1, Math.min(64, Math.round(rawAmount))) : 1;
      if (!dependencies.bedrockConsole.sendCommand(`give "${playerName}" ${item} ${amount}`)) {
        response.status(409).json({ error: 'Unable to give item via Bedrock stdin.' });
        return;
      }
      detail = `Gave ${amount}x ${item} to ${playerName}.`;
    } else if (action === 'tp-player') {
      const targetName = typeof request.body?.targetName === 'string' ? request.body.targetName.trim() : '';
      if (!/^[A-Za-z0-9_ ]{2,20}$/.test(targetName) || targetName.toLowerCase() === playerName.toLowerCase()) {
        response.status(400).json({ error: 'Choose another online player to teleport to.' });
        return;
      }
      if (!dependencies.bedrockConsole.sendCommand(`tp "${playerName}" "${targetName}"`)) {
        response.status(409).json({ error: 'Unable to teleport player via Bedrock stdin.' });
        return;
      }
      detail = `Teleported ${playerName} to ${targetName}.`;
    } else if (action === 'effect') {
      const effectId = typeof request.body?.effect === 'string' ? request.body.effect.trim().toLowerCase() : '';
      if (!ALLOWED_PLAYER_EFFECTS.has(effectId)) {
        response.status(400).json({ error: 'Unsupported status effect preset.' });
        return;
      }
      const rawDuration = Number(request.body?.durationSeconds ?? 120);
      const durationSeconds = Number.isFinite(rawDuration) ? Math.max(5, Math.min(3600, Math.round(rawDuration))) : 120;
      const rawAmplifier = Number(request.body?.amplifier ?? 0);
      const amplifier = Number.isFinite(rawAmplifier) ? Math.max(0, Math.min(5, Math.round(rawAmplifier))) : 0;
      if (!dependencies.bedrockConsole.sendCommand(`effect "${playerName}" ${effectId} ${durationSeconds} ${amplifier} true`)) {
        response.status(409).json({ error: 'Unable to apply effect preset via Bedrock stdin.' });
        return;
      }
      detail = `Applied ${effectId} (lvl ${amplifier + 1}, ${durationSeconds}s) to ${playerName}.`;
    } else if (action === 'tp-coords') {
      const x = Number(request.body?.x);
      const y = Number(request.body?.y);
      const z = Number(request.body?.z);
      if (
        !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)
        || Math.abs(x) > 30_000_000 || Math.abs(z) > 30_000_000 || y < -64 || y > 320
      ) {
        response.status(400).json({ error: 'Enter valid world coordinates (X/Z within ±30M, Y between -64 and 320).' });
        return;
      }
      const rx = Math.round(x * 100) / 100;
      const ry = Math.round(y * 100) / 100;
      const rz = Math.round(z * 100) / 100;
      if (!dependencies.bedrockConsole.sendCommand(`tp "${playerName}" ${rx} ${ry} ${rz}`)) {
        response.status(409).json({ error: 'Unable to teleport player to coordinates via Bedrock stdin.' });
        return;
      }
      detail = `Teleported ${playerName} to ${rx}, ${ry}, ${rz}.`;
    } else {
      response.status(400).json({ error: 'Unsupported player quick action.' });
      return;
    }

    await audit(request, 'player-quick-action', detail);
    await dependencies.playerRecords?.recordEvent({
      type: 'preset',
      playerId: playerName,
      playerName,
      summary: detail,
      actor: principal.username,
    }).catch(() => undefined);
    response.json({ ok: true, action, playerName });
  });

  // Player Manager (Live): warnings, strikes, staff notes, session history, live feed & bulk actions
  router.get('/players/records', (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (!dependencies.playerRecords) {
      response.json({
        warnings: [], notes: [], events: [], sessions: [],
        tags: {}, frozen: [], waypoints: [], announcements: [], kits: [], macros: [], appeals: {},
        policy: { ...DEFAULT_POLICY, webhookEvents: { ...DEFAULT_POLICY.webhookEvents } },
        nextCaseNumber: 1001,
      });
      return;
    }
    response.json(dependencies.playerRecords.getSnapshot({ maskWebhook: true }));
  });

  router.post('/players/warnings', requireOperator, requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (!dependencies.playerRecords) {
      response.status(503).json({ error: 'Player records service is unavailable.' });
      return;
    }
    const playerId = typeof request.body?.playerId === 'string' ? request.body.playerId.trim().slice(0, 128) : '';
    const playerName = typeof request.body?.playerName === 'string' ? request.body.playerName.trim() : '';
    const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim() : '';
    const severity = request.body?.severity === 'strike' ? 'strike' : 'warning';
    const notifyInGame = Boolean(request.body?.notifyInGame);
    if (!/^[A-Za-z0-9_ ]{2,20}$/.test(playerName)) {
      response.status(400).json({ error: 'Invalid player gamertag.' });
      return;
    }
    let notifiedInGame = false;
    if (notifyInGame && dependencies.bedrockConsole.isRunning && dependencies.bedrockConsole.isReady) {
      const label = severity === 'strike' ? 'STRIKE' : 'WARNING';
      notifiedInGame = dependencies.bedrockConsole.sendCommand(`tell "${playerName}" [${label}] ${reason.slice(0, 160)}`);
    }
    try {
      const { warning } = await dependencies.playerRecords.addWarning({
        playerId: playerId || playerName,
        playerName,
        reason,
        severity,
        createdBy: principal.username,
        notifiedInGame,
      });
      await audit(request, 'player-warning-issued', `Issued ${severity} to ${playerName}: ${warning.reason}`);
      response.status(201).json({ warning, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Unable to issue warning.' });
    }
  });

  router.patch('/players/warnings/:id', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    if (!dependencies.playerRecords) {
      response.status(503).json({ error: 'Player records service is unavailable.' });
      return;
    }
    const active = Boolean(request.body?.active);
    const warning = await dependencies.playerRecords.setWarningActive(request.params.id, active, principal.username);
    if (!warning) {
      response.status(404).json({ error: 'Warning record not found.' });
      return;
    }
    await audit(request, 'player-warning-updated', `${active ? 'Reopened' : 'Resolved'} ${warning.severity} for ${warning.playerName}.`);
    response.json({ warning, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
  });

  router.delete('/players/warnings/:id', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    if (!dependencies.playerRecords) {
      response.status(503).json({ error: 'Player records service is unavailable.' });
      return;
    }
    const removed = await dependencies.playerRecords.deleteWarning(request.params.id);
    if (!removed) {
      response.status(404).json({ error: 'Warning record not found.' });
      return;
    }
    await audit(request, 'player-warning-deleted', `Deleted warning record ${request.params.id}.`);
    response.json({ removed: true, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
  });

  router.post('/players/notes', requireOperator, requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (!dependencies.playerRecords) {
      response.status(503).json({ error: 'Player records service is unavailable.' });
      return;
    }
    const playerId = typeof request.body?.playerId === 'string' ? request.body.playerId.trim().slice(0, 128) : '';
    const playerName = typeof request.body?.playerName === 'string' ? request.body.playerName.trim() : '';
    const content = typeof request.body?.content === 'string' ? request.body.content.trim() : '';
    const pinned = Boolean(request.body?.pinned);
    if (!/^[A-Za-z0-9_ ]{2,20}$/.test(playerName)) {
      response.status(400).json({ error: 'Invalid player gamertag.' });
      return;
    }
    try {
      const { note } = await dependencies.playerRecords.addNote({
        playerId: playerId || playerName,
        playerName,
        content,
        author: principal.username,
        pinned,
      });
      await audit(request, 'player-note-added', `Added staff note for ${playerName}.`);
      response.status(201).json({ note, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Unable to save note.' });
    }
  });

  router.patch('/players/notes/:id', requireOperator, requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (!dependencies.playerRecords) {
      response.status(503).json({ error: 'Player records service is unavailable.' });
      return;
    }
    const note = await dependencies.playerRecords.toggleNotePin(request.params.id);
    if (!note) {
      response.status(404).json({ error: 'Note not found.' });
      return;
    }
    response.json({ note, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
  });

  router.delete('/players/notes/:id', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    if (!dependencies.playerRecords) {
      response.status(503).json({ error: 'Player records service is unavailable.' });
      return;
    }
    const removed = await dependencies.playerRecords.deleteNote(request.params.id);
    if (!removed) {
      response.status(404).json({ error: 'Note not found.' });
      return;
    }
    await audit(request, 'player-note-deleted', `Deleted staff note ${request.params.id}.`);
    response.json({ removed: true, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
  });

  router.post('/players/bulk-action', requireOperator, requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    const rawNames: unknown = request.body?.playerNames;
    const action = typeof request.body?.action === 'string' ? request.body.action.trim() : '';
    if (!Array.isArray(rawNames) || rawNames.length === 0 || rawNames.length > 50) {
      response.status(400).json({ error: 'Select between 1 and 50 players.' });
      return;
    }
    const uniqueNames = [...new Set(
      rawNames
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => /^[A-Za-z0-9_ ]{2,20}$/.test(item)),
    )];
    if (uniqueNames.length === 0) {
      response.status(400).json({ error: 'No valid player gamertags were provided.' });
      return;
    }
    if (action === 'allowlist-add' && !hasMinimumRole(principal.role, 'admin')) {
      response.status(403).json({ error: 'Admin role is required to bulk-add players to the allowlist.' });
      return;
    }
    if (action !== 'allowlist-add' && action !== 'warn' && action !== 'tag-add' && action !== 'tag-remove' && (!dependencies.bedrockConsole.isRunning || !dependencies.bedrockConsole.isReady)) {
      response.status(409).json({ error: 'Server is not running.' });
      return;
    }

    const succeeded: string[] = [];
    const failed: Array<{ name: string; error: string }> = [];

    for (const playerName of uniqueNames) {
      try {
        if (action === 'allowlist-add') {
          const local = dependencies.players.list().find((p) => p.name.toLowerCase() === playerName.toLowerCase());
          await dependencies.moderation.addAllowlist({ name: playerName, xuid: local?.xuid ?? '' });
          succeeded.push(playerName);
        } else if (action === 'heal') {
          const ok = dependencies.bedrockConsole.sendCommand(`effect "${playerName}" instant_health 1 10 true`)
            && dependencies.bedrockConsole.sendCommand(`effect "${playerName}" saturation 1 10 true`);
          if (ok) succeeded.push(playerName);
          else failed.push({ name: playerName, error: 'Console rejected command.' });
        } else if (action === 'clear-effects') {
          if (dependencies.bedrockConsole.sendCommand(`effect "${playerName}" clear`)) succeeded.push(playerName);
          else failed.push({ name: playerName, error: 'Console rejected command.' });
        } else if (action === 'gamemode') {
          const gamemode = typeof request.body?.gamemode === 'string' ? request.body.gamemode.trim().toLowerCase() : '';
          if (!['survival', 'creative', 'adventure', 'spectator'].includes(gamemode)) {
            response.status(400).json({ error: 'Invalid gamemode.' });
            return;
          }
          if (dependencies.bedrockConsole.sendCommand(`gamemode ${gamemode} "${playerName}"`)) succeeded.push(playerName);
          else failed.push({ name: playerName, error: 'Console rejected command.' });
        } else if (action === 'tp-spawn') {
          if (dependencies.bedrockConsole.sendCommand(`tp "${playerName}" 0 ~ 0`)) succeeded.push(playerName);
          else failed.push({ name: playerName, error: 'Console rejected command.' });
        } else if (action === 'tp-player') {
          const targetName = typeof request.body?.targetName === 'string' ? request.body.targetName.trim() : '';
          if (!/^[A-Za-z0-9_ ]{2,20}$/.test(targetName)) {
            response.status(400).json({ error: 'Choose a valid destination player.' });
            return;
          }
          if (playerName.toLowerCase() === targetName.toLowerCase()) {
            succeeded.push(playerName);
            continue;
          }
          if (dependencies.bedrockConsole.sendCommand(`tp "${playerName}" "${targetName}"`)) succeeded.push(playerName);
          else failed.push({ name: playerName, error: 'Console rejected command.' });
        } else if (action === 'whisper') {
          const message = sanitizeCommandMessage(request.body?.message, 200);
          if (!message) {
            response.status(400).json({ error: 'Enter a message to whisper.' });
            return;
          }
          if (dependencies.bedrockConsole.sendCommand(`tell "${playerName}" ${message}`)) succeeded.push(playerName);
          else failed.push({ name: playerName, error: 'Console rejected command.' });
        } else if (action === 'kick') {
          const reason = sanitizeCommandMessage(request.body?.reason, 120) || 'Removed by moderator';
          if (dependencies.bedrockConsole.sendCommand(`kick "${playerName}" ${reason}`)) succeeded.push(playerName);
          else failed.push({ name: playerName, error: 'Console rejected command.' });
        } else if (action === 'effect') {
          const effectId = typeof request.body?.effect === 'string' ? request.body.effect.trim().toLowerCase() : '';
          if (!ALLOWED_PLAYER_EFFECTS.has(effectId)) {
            response.status(400).json({ error: 'Unsupported status effect preset.' });
            return;
          }
          const durationSeconds = Math.max(5, Math.min(3600, Math.round(Number(request.body?.durationSeconds) || 120)));
          const amplifier = Math.max(0, Math.min(5, Math.round(Number(request.body?.amplifier) || 0)));
          if (dependencies.bedrockConsole.sendCommand(`effect "${playerName}" ${effectId} ${durationSeconds} ${amplifier} true`)) succeeded.push(playerName);
          else failed.push({ name: playerName, error: 'Console rejected command.' });
        } else if (action === 'give-xp') {
          const levels = Math.max(1, Math.min(100, Math.round(Number(request.body?.levels) || 5)));
          if (dependencies.bedrockConsole.sendCommand(`xp ${levels}L "${playerName}"`)) succeeded.push(playerName);
          else failed.push({ name: playerName, error: 'Console rejected command.' });
        } else if (action === 'warn') {
          const reason = sanitizeCommandMessage(request.body?.reason, 240);
          if (!reason || !dependencies.playerRecords) {
            response.status(400).json({ error: 'Enter a warning reason.' });
            return;
          }
          await dependencies.playerRecords.addWarning({
            playerId: playerName,
            playerName,
            reason,
            severity: 'warning',
            createdBy: principal.username,
            notifiedInGame: Boolean(dependencies.bedrockConsole.isRunning && dependencies.bedrockConsole.isReady && dependencies.bedrockConsole.sendCommand(`tell "${playerName}" [WARNING] ${reason.slice(0, 160)}`)),
          });
          succeeded.push(playerName);
        } else if (action === 'tag-add' || action === 'tag-remove') {
          const tag = sanitizeTag(request.body?.tag);
          if (!tag || !dependencies.playerRecords) {
            response.status(400).json({ error: 'Enter a valid tag.' });
            return;
          }
          await dependencies.playerRecords.setPlayerTag(playerName, tag, action === 'tag-add' ? 'add' : 'remove', principal.username);
          if (dependencies.bedrockConsole.isRunning && dependencies.bedrockConsole.isReady) {
            dependencies.bedrockConsole.sendCommand(`tag "${playerName}" ${action === 'tag-add' ? 'add' : 'remove'} ${tag}`);
          }
          succeeded.push(playerName);
        } else if (action === 'kit') {
          const kitId = typeof request.body?.kitId === 'string' ? request.body.kitId.trim() : '';
          const kit = dependencies.playerRecords?.getSnapshot({ maskWebhook: true }).kits.find((k) => k.id === kitId);
          if (!kit) {
            response.status(404).json({ error: 'Kit not found.' });
            return;
          }
          let allOk = true;
          for (const entry of kit.items) {
            if (!ALLOWED_KIT_ITEMS.has(entry.item)) continue;
            if (!dependencies.bedrockConsole.sendCommand(`give "${playerName}" ${entry.item} ${entry.amount}`)) {
              allOk = false;
            }
          }
          if (allOk) succeeded.push(playerName);
          else failed.push({ name: playerName, error: 'Console rejected one or more kit items.' });
        } else if (action === 'title') {
          const titleText = sanitizeCommandMessage(request.body?.title, 120);
          const subtitleText = sanitizeCommandMessage(request.body?.subtitle, 160);
          if (!titleText) {
            response.status(400).json({ error: 'Enter a title message.' });
            return;
          }
          if (subtitleText) {
            dependencies.bedrockConsole.sendCommand(`title "${playerName}" subtitle ${subtitleText}`);
          }
          if (dependencies.bedrockConsole.sendCommand(`title "${playerName}" title ${titleText}`)) succeeded.push(playerName);
          else failed.push({ name: playerName, error: 'Console rejected title command.' });
        } else {
          response.status(400).json({ error: 'Unsupported bulk player action.' });
          return;
        }
      } catch (err) {
        failed.push({ name: playerName, error: err instanceof Error ? err.message : 'Action failed.' });
      }
    }

    const summary = `Bulk ${action}: ${succeeded.length}/${uniqueNames.length} succeeded.`;
    await audit(request, 'player-bulk-action', summary);
    await dependencies.playerRecords?.recordEvent({
      type: 'bulk',
      playerId: 'bulk',
      playerName: `${succeeded.length} players`,
      summary: `${summary}${succeeded.length ? ` (${succeeded.slice(0, 4).join(', ')}${succeeded.length > 4 ? '…' : ''})` : ''}`,
      actor: principal.username,
    }).catch(() => undefined);

    response.json({
      action,
      total: uniqueNames.length,
      succeeded,
      failed,
      records: dependencies.playerRecords?.getSnapshot({ maskWebhook: true }),
      ...(action === 'allowlist-add' ? { moderation: dependencies.moderation.getSnapshot() } : {}),
    });
  });

  // --- Player Manager (Live) Extended Endpoints ---

  router.post('/players/message', requireOperator, requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (!dependencies.bedrockConsole.isRunning || !dependencies.bedrockConsole.isReady) {
      response.status(409).json({ error: 'Server is not running.' });
      return;
    }
    const mode = request.body?.mode === 'actionbar' || request.body?.mode === 'chat' ? request.body.mode : 'title';
    const target = typeof request.body?.target === 'string' ? request.body.target.trim() : '@a';
    const isGlobal = target === '@a';
    if (!isGlobal && !/^[A-Za-z0-9_ ]{2,20}$/.test(target)) {
      response.status(400).json({ error: 'Invalid player target.' });
      return;
    }
    const titleText = sanitizeCommandMessage(request.body?.title, 160);
    const subtitleText = sanitizeCommandMessage(request.body?.subtitle, 160);
    if (!titleText) {
      response.status(400).json({ error: 'Enter a message to send.' });
      return;
    }
    const selector = isGlobal ? '@a' : `"${target}"`;
    let sent = false;
    if (mode === 'title') {
      if (subtitleText) {
        dependencies.bedrockConsole.sendCommand(`title ${selector} subtitle ${subtitleText}`);
      }
      sent = dependencies.bedrockConsole.sendCommand(`title ${selector} title ${titleText.slice(0, 120)}`);
    } else if (mode === 'actionbar') {
      sent = dependencies.bedrockConsole.sendCommand(`title ${selector} actionbar ${titleText}`);
    } else {
      sent = dependencies.bedrockConsole.sendCommand(isGlobal ? `say ${titleText}` : `tell "${target}" ${titleText}`);
    }
    if (!sent) {
      response.status(409).json({ error: 'Bedrock console rejected the message command.' });
      return;
    }
    const summary = `Sent ${mode} to ${isGlobal ? 'all players' : target}: "${titleText.slice(0, 60)}${titleText.length > 60 ? '…' : ''}"`;
    await audit(request, 'player-message', summary);
    await dependencies.playerRecords?.recordEvent({
      type: mode === 'title' ? 'title' : 'announcement',
      playerId: isGlobal ? 'server' : target,
      playerName: isGlobal ? 'Everyone' : target,
      summary,
      actor: principal.username,
    }).catch(() => undefined);
    response.json({ ok: true, records: dependencies.playerRecords?.getSnapshot({ maskWebhook: true }) });
  });

  router.post('/players/server-action', requireOperator, requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (!dependencies.bedrockConsole.isRunning || !dependencies.bedrockConsole.isReady) {
      response.status(409).json({ error: 'Server is not running.' });
      return;
    }
    const action = typeof request.body?.action === 'string' ? request.body.action.trim() : '';
    let detail = '';
    if (action === 'heal-all') {
      const ok = dependencies.bedrockConsole.sendCommand('effect @a instant_health 1 10 true')
        && dependencies.bedrockConsole.sendCommand('effect @a saturation 1 10 true');
      if (!ok) { response.status(409).json({ error: 'Console rejected heal-all command.' }); return; }
      detail = 'Healed and fed all online players.';
    } else if (action === 'tp-all-spawn') {
      if (!dependencies.bedrockConsole.sendCommand('tp @a 0 ~ 0')) { response.status(409).json({ error: 'Console rejected teleport command.' }); return; }
      detail = 'Summoned all online players to spawn.';
    } else if (action === 'clear-ground-items') {
      if (!dependencies.bedrockConsole.sendCommand('kill @e[type=item]')) { response.status(409).json({ error: 'Console rejected item cleanup command.' }); return; }
      detail = 'Cleared dropped ground items.';
    } else if (action === 'slow-lobby') {
      const ok = dependencies.bedrockConsole.sendCommand('effect @a slowness 30 2 true')
        && dependencies.bedrockConsole.sendCommand('effect @a mining_fatigue 30 2 true');
      if (!ok) { response.status(409).json({ error: 'Console rejected lobby slow command.' }); return; }
      detail = 'Applied 30s lobby slowness & mining fatigue to all players.';
    } else if (action === 'clear-all-effects') {
      if (!dependencies.bedrockConsole.sendCommand('effect @a clear')) { response.status(409).json({ error: 'Console rejected effect clear command.' }); return; }
      detail = 'Cleared active effects from all players.';
    } else {
      response.status(400).json({ error: 'Unsupported server-wide action.' });
      return;
    }
    await audit(request, 'player-server-action', detail);
    await dependencies.playerRecords?.recordEvent({
      type: 'server-action',
      playerId: 'server',
      playerName: 'Server',
      summary: detail,
      actor: principal.username,
    }).catch(() => undefined);
    response.json({ ok: true, records: dependencies.playerRecords?.getSnapshot({ maskWebhook: true }) });
  });

  router.post('/players/freeze', requireOperator, requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    const playerName = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
    const freeze = Boolean(request.body?.freeze);
    if (!/^[A-Za-z0-9_ ]{2,20}$/.test(playerName)) {
      response.status(400).json({ error: 'Invalid player gamertag.' });
      return;
    }
    const snap = dependencies.playerRecords.getSnapshot({ maskWebhook: true });
    if (freeze) {
      const reason = sanitizeCommandMessage(request.body?.reason, 200) || 'Temporarily held by staff';
      const jailWp = snap.waypoints.find((w) => w.isJail) ?? snap.waypoints[0] ?? null;
      const previousGamemode = typeof request.body?.previousGamemode === 'string' && ['survival', 'creative', 'adventure', 'spectator'].includes(request.body.previousGamemode)
        ? (request.body.previousGamemode as 'survival' | 'creative' | 'adventure' | 'spectator')
        : null;
      if (dependencies.bedrockConsole.isRunning && dependencies.bedrockConsole.isReady) {
        if (jailWp) dependencies.bedrockConsole.sendCommand(`tp "${playerName}" ${jailWp.x} ${jailWp.y} ${jailWp.z}`);
        dependencies.bedrockConsole.sendCommand(`gamemode adventure "${playerName}"`);
        dependencies.bedrockConsole.sendCommand(`effect "${playerName}" slowness 3600 10 true`);
        dependencies.bedrockConsole.sendCommand(`effect "${playerName}" mining_fatigue 3600 10 true`);
        dependencies.bedrockConsole.sendCommand(`title "${playerName}" title Held by Staff`);
        dependencies.bedrockConsole.sendCommand(`title "${playerName}" subtitle ${reason.slice(0, 100)}`);
      }
      await dependencies.playerRecords.setFrozenState({
        playerId: typeof request.body?.playerId === 'string' ? request.body.playerId.trim().slice(0, 128) : playerName,
        playerName,
        reason,
        frozenBy: principal.username,
        frozenAt: new Date().toISOString(),
        previousGamemode,
        waypointId: jailWp?.id ?? null,
      }, playerName, principal.username);
      await audit(request, 'player-frozen', `Froze ${playerName}: ${reason}`);
    } else {
      const existing = snap.frozen.find((f) => f.playerName.toLowerCase() === playerName.toLowerCase());
      if (dependencies.bedrockConsole.isRunning && dependencies.bedrockConsole.isReady) {
        dependencies.bedrockConsole.sendCommand(`effect "${playerName}" clear`);
        const restoreMode = existing?.previousGamemode ?? 'survival';
        dependencies.bedrockConsole.sendCommand(`gamemode ${restoreMode} "${playerName}"`);
        if (request.body?.returnToSpawn) {
          dependencies.bedrockConsole.sendCommand(`tp "${playerName}" 0 ~ 0`);
        }
        dependencies.bedrockConsole.sendCommand(`title "${playerName}" actionbar Released by staff`);
      }
      await dependencies.playerRecords.setFrozenState(null, playerName, principal.username);
      await audit(request, 'player-released', `Released ${playerName} from freeze/holding.`);
    }
    response.json({ ok: true, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
  });

  router.post('/players/tags', requireOperator, requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    const playerName = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
    const mode = request.body?.mode === 'remove' ? 'remove' : 'add';
    const tag = sanitizeTag(request.body?.tag);
    if (!/^[A-Za-z0-9_ ]{2,20}$/.test(playerName) || !tag) {
      response.status(400).json({ error: 'Valid player gamertag and tag are required.' });
      return;
    }
    const tags = await dependencies.playerRecords.setPlayerTag(playerName, tag, mode, principal.username);
    if (dependencies.bedrockConsole.isRunning && dependencies.bedrockConsole.isReady) {
      dependencies.bedrockConsole.sendCommand(`tag "${playerName}" ${mode} ${tag}`);
    }
    response.json({ ok: true, tags, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
  });

  router.post('/players/waypoints', requireOperator, requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    try {
      const waypoint = await dependencies.playerRecords.upsertWaypoint({
        id: typeof request.body?.id === 'string' ? request.body.id : undefined,
        name: request.body?.name,
        x: request.body?.x,
        y: request.body?.y,
        z: request.body?.z,
        dimension: request.body?.dimension,
        isJail: Boolean(request.body?.isJail),
      }, principal.username);
      response.status(201).json({ waypoint, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Unable to save waypoint.' });
    }
  });

  router.delete('/players/waypoints/:id', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    const removed = await dependencies.playerRecords.deleteWaypoint(request.params.id);
    if (!removed) { response.status(404).json({ error: 'Waypoint not found.' }); return; }
    response.json({ removed: true, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
  });

  router.post('/players/announcements', requireOperator, requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    try {
      const announcement = await dependencies.playerRecords.upsertAnnouncement({
        id: typeof request.body?.id === 'string' ? request.body.id : undefined,
        label: request.body?.label,
        mode: request.body?.mode,
        title: request.body?.title,
        subtitle: request.body?.subtitle ?? '',
      });
      response.status(201).json({ announcement, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Unable to save template.' });
    }
  });

  router.delete('/players/announcements/:id', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    const removed = await dependencies.playerRecords.deleteAnnouncement(request.params.id);
    if (!removed) { response.status(404).json({ error: 'Template not found.' }); return; }
    response.json({ removed: true, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
  });

  router.post('/players/kits', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    try {
      const kit = await dependencies.playerRecords.upsertKit({
        id: typeof request.body?.id === 'string' ? request.body.id : undefined,
        name: request.body?.name,
        description: request.body?.description ?? '',
        items: Array.isArray(request.body?.items) ? request.body.items : [],
      });
      response.status(201).json({ kit, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Unable to save kit.' });
    }
  });

  router.delete('/players/kits/:id', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    const removed = await dependencies.playerRecords.deleteKit(request.params.id);
    if (!removed) { response.status(404).json({ error: 'Kit not found.' }); return; }
    response.json({ removed: true, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
  });

  router.post('/players/kit/give', requireOperator, requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    if (!dependencies.bedrockConsole.isRunning || !dependencies.bedrockConsole.isReady) {
      response.status(409).json({ error: 'Server is not running.' });
      return;
    }
    const playerName = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
    const kitId = typeof request.body?.kitId === 'string' ? request.body.kitId.trim() : '';
    if (!/^[A-Za-z0-9_ ]{2,20}$/.test(playerName)) {
      response.status(400).json({ error: 'Invalid player gamertag.' });
      return;
    }
    const kit = dependencies.playerRecords.getSnapshot({ maskWebhook: true }).kits.find((k) => k.id === kitId);
    if (!kit) { response.status(404).json({ error: 'Kit not found.' }); return; }
    for (const entry of kit.items) {
      if (!ALLOWED_KIT_ITEMS.has(entry.item)) continue;
      dependencies.bedrockConsole.sendCommand(`give "${playerName}" ${entry.item} ${entry.amount}`);
    }
    await dependencies.playerRecords.recordEvent({
      type: 'kit',
      playerId: playerName,
      playerName,
      summary: `Delivered kit "${kit.name}" (${kit.items.length} items) to ${playerName}.`,
      actor: principal.username,
    }).catch(() => undefined);
    response.json({ ok: true, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
  });

  router.post('/players/macros', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    try {
      const macro = await dependencies.playerRecords.upsertMacro({
        id: typeof request.body?.id === 'string' ? request.body.id : undefined,
        name: request.body?.name,
        description: request.body?.description ?? '',
        steps: Array.isArray(request.body?.steps) ? request.body.steps : [],
      });
      response.status(201).json({ macro, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Unable to save macro.' });
    }
  });

  router.delete('/players/macros/:id', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    const removed = await dependencies.playerRecords.deleteMacro(request.params.id);
    if (!removed) { response.status(404).json({ error: 'Macro not found.' }); return; }
    response.json({ removed: true, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
  });

  router.post('/players/macro/run', requireOperator, requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    if (!dependencies.bedrockConsole.isRunning || !dependencies.bedrockConsole.isReady) {
      response.status(409).json({ error: 'Server is not running.' });
      return;
    }
    const playerName = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
    const macroId = typeof request.body?.macroId === 'string' ? request.body.macroId.trim() : '';
    if (!/^[A-Za-z0-9_ ]{2,20}$/.test(playerName)) {
      response.status(400).json({ error: 'Invalid player gamertag.' });
      return;
    }
    const snap = dependencies.playerRecords.getSnapshot({ maskWebhook: true });
    const macro = snap.macros.find((m) => m.id === macroId);
    if (!macro) { response.status(404).json({ error: 'Macro not found.' }); return; }

    for (const step of macro.steps) {
      if (step.kind === 'clear-effects') {
        dependencies.bedrockConsole.sendCommand(`effect "${playerName}" clear`);
      } else if (step.kind === 'heal') {
        dependencies.bedrockConsole.sendCommand(`effect "${playerName}" instant_health 1 10 true`);
        dependencies.bedrockConsole.sendCommand(`effect "${playerName}" saturation 1 10 true`);
      } else if (step.kind === 'gamemode' && step.value && ['survival', 'creative', 'adventure', 'spectator'].includes(step.value)) {
        dependencies.bedrockConsole.sendCommand(`gamemode ${step.value} "${playerName}"`);
      } else if (step.kind === 'effect' && step.value && ALLOWED_PLAYER_EFFECTS.has(step.value)) {
        const dur = Math.max(5, Math.min(3600, Math.round(step.durationSeconds ?? 120)));
        const amp = Math.max(0, Math.min(5, Math.round(step.amplifier ?? 0)));
        dependencies.bedrockConsole.sendCommand(`effect "${playerName}" ${step.value} ${dur} ${amp} true`);
      } else if (step.kind === 'tp-waypoint' && step.value) {
        const wp = snap.waypoints.find((w) => w.id === step.value);
        if (wp) dependencies.bedrockConsole.sendCommand(`tp "${playerName}" ${wp.x} ${wp.y} ${wp.z}`);
      } else if (step.kind === 'give-xp') {
        const lvls = Math.max(1, Math.min(100, Math.round(step.amount ?? 5)));
        dependencies.bedrockConsole.sendCommand(`xp ${lvls}L "${playerName}"`);
      } else if (step.kind === 'kit' && step.value) {
        const kit = snap.kits.find((k) => k.id === step.value);
        if (kit) {
          for (const item of kit.items) {
            if (ALLOWED_KIT_ITEMS.has(item.item)) {
              dependencies.bedrockConsole.sendCommand(`give "${playerName}" ${item.item} ${item.amount}`);
            }
          }
        }
      } else if (step.kind === 'title' && step.value) {
        if (step.subtitle) dependencies.bedrockConsole.sendCommand(`title "${playerName}" subtitle ${sanitizeCommandMessage(step.subtitle, 120)}`);
        dependencies.bedrockConsole.sendCommand(`title "${playerName}" title ${sanitizeCommandMessage(step.value, 120)}`);
      }
    }

    await dependencies.playerRecords.recordEvent({
      type: 'macro',
      playerId: playerName,
      playerName,
      summary: `Ran macro "${macro.name}" (${macro.steps.length} steps) on ${playerName}.`,
      actor: principal.username,
    }).catch(() => undefined);
    response.json({ ok: true, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
  });

  router.post('/players/appeals', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    try {
      const appeal = await dependencies.playerRecords.upsertAppeal({
        banId: typeof request.body?.banId === 'string' ? request.body.banId : '',
        playerName: typeof request.body?.playerName === 'string' ? request.body.playerName : 'Unknown',
        status: request.body?.status === 'approved' || request.body?.status === 'denied' ? request.body.status : 'open',
        note: typeof request.body?.note === 'string' ? request.body.note : '',
        actor: principal.username,
      });
      response.json({ appeal, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Unable to save appeal.' });
    }
  });

  router.put('/players/policy', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    try {
      const policy = await dependencies.playerRecords.updatePolicy(request.body ?? {});
      await audit(request, 'player-policy-updated', `Updated moderation policy (threshold ${policy.strikeThreshold}, expiry ${policy.strikeExpiryDays}d).`);
      response.json({ policy, records: dependencies.playerRecords.getSnapshot({ maskWebhook: true }) });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Unable to update policy.' });
    }
  });

  router.post('/players/webhook/test', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    const submitted = typeof request.body?.webhookUrl === 'string' ? request.body.webhookUrl.trim() : '';
    const targetUrl = !submitted || submitted.includes('••••')
      ? dependencies.playerRecords.getWebhookConfig().url
      : submitted;
    const sent = await sendWebhookPayload(
      targetUrl,
      'Webhook Test',
      `Nebula Craft moderation alerts connected successfully (triggered by ${principal.username}).`,
    );
    if (!sent.ok) {
      response.status(400).json({ error: sent.error });
      return;
    }
    response.json({ ok: true });
  });

  router.get('/players/records/export', (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    if (!dependencies.playerRecords) { response.status(503).json({ error: 'Player records service unavailable.' }); return; }
    const format = request.query?.format === 'csv' ? 'csv' : 'json';
    const snapshot = dependencies.playerRecords.getSnapshot({ maskWebhook: true });
    if (format === 'csv') {
      response.setHeader('Content-Type', 'text/csv; charset=utf-8');
      response.setHeader('Content-Disposition', 'attachment; filename="nebula-player-records.csv"');
      response.send(buildRecordsCsv(snapshot));
      return;
    }
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Content-Disposition', 'attachment; filename="nebula-player-records.json"');
    response.send(`${JSON.stringify(snapshot, null, 2)}\n`);
  });

  router.get('/gamerules', (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.json({
      gamerules: dependencies.gamerules?.getSnapshot() ?? createDefaultGamerulesSnapshot(),
    });
  });

  router.put('/gamerules', requireOperator, requireSameOrigin, async (request, response) => {
    if (!dependencies.gamerules) {
      response.status(503).json({ error: 'Gamerules service is unavailable.' });
      return;
    }
    try {
      const result = await dependencies.gamerules.updateRules(request.body);
      await audit(
        request,
        'bedrock-gamerules-updated',
        `Updated gamerules (${result.appliedKeys.length || result.snapshot.overriddenKeys.length} rules; ${result.appliedLive ? 'applied live' : 'saved for next start'}).`,
      );
      if (!currentPrincipal(request, response, 'operator')) return;
      response.json({
        saved: true,
        gamerules: result.snapshot,
        appliedLive: result.appliedLive,
        appliedKeys: result.appliedKeys,
      });
    } catch (error) {
      if (!currentPrincipal(request, response, 'operator')) return;
      if (error instanceof GamerulesError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(400).json({ error: visibleUnexpectedError(request, error, 'Invalid gamerule update.') });
    }
  });

  router.post('/gamerules/sync', requireOperator, requireSameOrigin, async (request, response) => {
    if (!dependencies.gamerules) {
      response.status(503).json({ error: 'Gamerules service is unavailable.' });
      return;
    }
    try {
      const result = await dependencies.gamerules.syncFromRunningServer();
      await audit(request, 'bedrock-gamerules-synced', `Synced ${result.syncedKeys.length} gamerules from running Bedrock server.`);
      if (!currentPrincipal(request, response, 'operator')) return;
      response.json({
        synced: true,
        gamerules: result.snapshot,
        syncedKeys: result.syncedKeys,
      });
    } catch (error) {
      if (!currentPrincipal(request, response, 'operator')) return;
      if (error instanceof GamerulesError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(502).json({ error: visibleUnexpectedError(request, error, 'Unable to read live gamerules from Bedrock.') });
    }
  });

  router.get('/welcome-message', (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.json({
      welcomeMessage: dependencies.welcomeMessage?.getSnapshot() ?? { ...DEFAULT_WELCOME_MESSAGE_SETTINGS },
    });
  });

  router.put('/welcome-message', requireOperator, requireSameOrigin, async (request, response) => {
    if (!dependencies.welcomeMessage) {
      response.status(503).json({ error: 'Welcome message service is unavailable.' });
      return;
    }
    try {
      const updated = await dependencies.welcomeMessage.updateSettings(request.body);
      await audit(
        request,
        'welcome-message-updated',
        updated.enabled
          ? `Enabled join welcome message (${updated.delivery}).`
          : 'Disabled join welcome message.',
      );
      if (!currentPrincipal(request, response, 'operator')) return;
      response.json({ saved: true, welcomeMessage: updated });
    } catch (error) {
      if (!currentPrincipal(request, response, 'operator')) return;
      if (error instanceof WelcomeMessageError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(400).json({ error: visibleUnexpectedError(request, error, 'Invalid welcome message settings.') });
    }
  });

  router.post('/welcome-message/test', requireOperator, requireSameOrigin, async (request, response) => {
    if (!dependencies.welcomeMessage) {
      response.status(503).json({ error: 'Welcome message service is unavailable.' });
      return;
    }
    if (!dependencies.bedrockConsole.isRunning) {
      response.status(409).json({ error: 'Start the Bedrock server first to test the welcome message in chat.' });
      return;
    }
    try {
      const rawName = typeof request.body?.playerName === 'string' ? request.body.playerName.trim() : undefined;
      const rawMessage = typeof request.body?.message === 'string' ? request.body.message : undefined;
      const rawDelivery = request.body?.delivery === 'private' || request.body?.delivery === 'broadcast'
        ? request.body.delivery
        : undefined;
      const sent = dependencies.welcomeMessage.sendTestMessage({
        playerName: rawName,
        message: rawMessage,
        delivery: rawDelivery,
      });
      if (!sent) {
        response.status(409).json({ error: 'Unable to send test welcome message to Bedrock stdin.' });
        return;
      }
      await audit(request, 'welcome-message-tested', 'Sent test welcome message to live Bedrock chat.');
      response.json({ ok: true });
    } catch (error) {
      if (error instanceof WelcomeMessageError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(400).json({ error: visibleUnexpectedError(request, error, 'Unable to send test welcome message.') });
    }
  });

  router.post('/console/command', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    const raw = typeof request.body?.command === 'string' ? request.body.command.trim() : '';
    if (!raw || raw.length > 1000 || /[\r\n\0]/.test(raw)) {
      response.status(400).json({ error: 'Invalid console command.' });
      return;
    }
    if (!hasMinimumRole(principal.role, 'admin') && !isOperatorConsoleCommandAllowed(raw)) {
      response.status(403).json({ error: 'Administrator role required for privileged commands.' });
      return;
    }
    if (dependencies.bedrockConsole.isRunning) {
      dependencies.bedrockConsole.sendCommand(raw);
    } else {
      response.status(409).json({ error: 'Server is not running.' });
      return;
    }
    await audit(request, 'bedrock-console-command', `Command submitted: ${raw.slice(0, 80)}`);
    response.json({ ok: true, command: raw });
  });

  router.post('/deploy', requireSameOrigin, exclusiveConfiguration(async (request, response) => {
    try {
      const principal = dependencies.auth.getPrincipal(request);
      const unavailable = stoppedForWorldMutation(dependencies);
      if (unavailable) {
        response.status(409).json({ error: unavailable });
        return;
      }
      const requestedName = typeof request.body?.config?.levelName === 'string' ? request.body.config.levelName : '';
      const selection = parseWorldSelection(request.body?.world, requestedName);
      // Existing worlds must never use this older accepted-before-start path:
      // it has neither the switch journal nor rollback safeguards.
      if (selection.mode === 'existing') {
        response.status(409).json({ error: 'Use "Switch World" in Worlds to select an existing world on the installed version.' });
        return;
      }
      const currentConfig = dependencies.state.getSnapshot().activeConfig;
      const preservedInput = preserveAdminXuids(request.body?.config, currentConfig?.adminXuids, principal?.role);
      const input = await resolveAdminEntries(preservedInput, dependencies, principal?.role);
      const config = validateDeployConfiguration(input, dependencies.catalog.allowedVersionIds());
      const resolved = await dependencies.worldManager.resolveForDeployment(config, selection);
      await dependencies.recovery.prepareManualStart();
      const runtimeMode = await dependencies.getRuntimeMode();
      const system = await dependencies.inspector.inspect(true);
      const binaryInstalled = Boolean(system.bedrockBinary?.ok);
      if (binaryInstalled && currentConfig?.version === resolved.configuration.version) {
        dependencies.pipeline.startExisting(resolved.configuration);
      } else {
        dependencies.pipeline.start(resolved.configuration);
      }
      await audit(request, 'bedrock-deploy-started', `Deploy ${resolved.configuration.version} (${runtimeMode}); world ${resolved.worldId}.`);
      const responsePrincipal = currentPrincipal(request, response);
      if (!responsePrincipal) return;
      response.status(202).json({
        accepted: true,
        runtimeMode,
        worldId: resolved.worldId,
        state: redactPanelStateForRole(dependencies.state.getSnapshot(), responsePrincipal.role),
      });
    } catch (error) {
      if (error instanceof ProtectedConfigurationError) {
        response.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof DeployInProgressError) {
        response.status(409).json({ error: error.message });
        return;
      }
      if (error instanceof ConfigurationError) {
        response.status(400).json({ error: error.message });
        return;
      }
      if (error instanceof SnapshotManagerError) {
        response.status(error.statusCode).json({ error: visibleUnexpectedError(request, error, 'Deploy request failed.') });
        return;
      }
      if (error instanceof WorldManagerError) {
        response.status(error.statusCode).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: visibleUnexpectedError(request, error, 'Deploy request failed.') });
    }
  }));

  router.post('/start', requireSameOrigin, exclusiveConfiguration(async (request, response) => {
    try {
      if (dependencies.pipeline.isRunning || dependencies.pipeline.isShuttingDown) throw new DeployInProgressError();
      if (dependencies.bedrockConsole.isRunning || dependencies.state.getSnapshot().server.status === 'running') {
        response.status(409).json({ error: 'Bedrock is already running.' });
        return;
      }
      // "Start this world" must never quietly boot the previously active one: the
      // same build can host several worlds, so delegate to the journaled switch.
      const requestedWorldId = typeof request.body?.worldId === 'string' ? request.body.worldId.trim() : '';
      if (requestedWorldId) {
        if (!currentPrincipal(request, response, 'operator')) return;
        const world = await dependencies.pipeline.switchWorld(requestedWorldId);
        const principal = currentPrincipal(request, response);
        if (!principal) return;
        await audit(request, 'bedrock-start-requested', `Start requested on world « ${world.name} » (BDS ${world.version}).`);
        response.status(202).json({
          accepted: true,
          switched: true,
          world,
          state: redactPanelStateForRole(dependencies.state.getSnapshot(), principal.role),
        });
        return;
      }
      const runtimeMode = await dependencies.getRuntimeMode();
      const activeConfig = dependencies.state.getSnapshot().activeConfig;
      const system = await dependencies.inspector.inspect(true);
      if (!activeConfig || !system.bedrockBinary?.ok) {
        throw new ServerNotInstalledError();
      }
      await dependencies.worldManager.ensureActiveWorld(activeConfig);
      await dependencies.recovery.prepareManualStart();
      dependencies.pipeline.startExisting();
      await audit(request, 'bedrock-start-requested', `Manual start requested (${runtimeMode}).`);
      const principal = currentPrincipal(request, response);
      if (!principal) return;
      response.status(202).json({
        accepted: true,
        runtimeMode,
        state: redactPanelStateForRole(dependencies.state.getSnapshot(), principal.role),
      });
    } catch (error) {
      if (error instanceof WorldSwitchRecoveryError) {
        response.status(409).json({ error: error.message, recoveryRequired: true });
        return;
      }
      if (error instanceof DeployInProgressError || error instanceof ServerNotInstalledError || error instanceof WorldManagerError
        || error instanceof ConfigurationError || error instanceof CurrentWorldPreflightError) {
        response.status(error instanceof WorldManagerError ? error.statusCode : 409).json({ error: error.message });
        return;
      }
      if (error instanceof BedrockStartTimeoutError || error instanceof BedrockStopTimeoutError) {
        response.status(504).json({ error: 'Start not confirmed. Check the server state before retrying.' });
        return;
      }
      response.status(500).json({ error: visibleUnexpectedError(request, error, 'Start request failed.') });
    }
  }));

  router.post('/stop', requireSameOrigin, exclusiveConfiguration(async (request, response) => {
    try {
      const backupResult = await tryCreateBeforeStopSnapshot(
        dependencies.snapshots,
        dependencies.state,
        dependencies.worldManager,
        dependencies.bedrockConsole,
      );
      if (backupResult.snapshot) {
        await audit(request, 'world-snapshot-created', `Auto-backup before stop created (${backupResult.snapshot.sizeBytes} bytes).`);
      }
      await dependencies.pipeline.stop(() => dependencies.recovery.prepareManualStop());
      await audit(request, 'bedrock-stop-requested', 'Manual stop requested.');
      const principal = currentPrincipal(request, response);
      if (!principal) return;
      response.status(200).json({
        stopped: true,
        backupSnapshot: backupResult.snapshot,
        backupWarning: backupResult.warning,
        state: redactPanelStateForRole(dependencies.state.getSnapshot(), principal.role),
      });
    } catch (error) {
      if (error instanceof DeployInProgressError) {
        response.status(409).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: visibleUnexpectedError(request, error, 'Stop request failed.') });
    }
  }));

  router.post('/restart', requireSameOrigin, exclusiveConfiguration(async (request, response) => {
    if (request.body?.confirm !== 'RESTART_BEDROCK') {
      response.status(400).json({ error: 'Explicit restart confirmation required.' });
      return;
    }
    const schedulerPhase = dependencies.scheduler.getSnapshot().phase;
    if (schedulerPhase === 'countdown' || schedulerPhase === 'restarting') {
      response.status(409).json({ error: 'A scheduled restart is already in progress.' });
      return;
    }
    try {
      const runtimeMode = await dependencies.getRuntimeMode();
      const backupResult = await tryCreateBeforeStopSnapshot(
        dependencies.snapshots,
        dependencies.state,
        dependencies.worldManager,
        dependencies.bedrockConsole,
      );
      if (backupResult.snapshot) {
        await audit(request, 'world-snapshot-created', `Auto-backup before restart created (${backupResult.snapshot.sizeBytes} bytes).`);
      }
      await dependencies.pipeline.restartExisting();
      await audit(request, 'bedrock-restarted', `Server restarted (${runtimeMode}).`);
      const state = dependencies.state.getSnapshot();
      const principal = currentPrincipal(request, response, 'operator');
      if (!principal) return;
      response.json({
        restarted: true,
        runtimeMode,
        backupSnapshot: backupResult.snapshot,
        backupWarning: backupResult.warning,
        state: redactPanelStateForRole(state, principal.role),
      });
    } catch (error) {
      await audit(request, 'bedrock-restart-failed', 'Manual restart failed.');
      if (!currentPrincipal(request, response, 'operator')) return;
      if (error instanceof DeployInProgressError || error instanceof ServerNotInstalledError || error instanceof ServerNotReadyError) {
        response.status(409).json({ error: error.message });
        return;
      }
      const timeout = error instanceof BedrockStartTimeoutError || error instanceof BedrockStopTimeoutError;
      response.status(timeout ? 504 : 502).json({
        error: visibleUnexpectedError(request, error, 'Restart was not confirmed; check server state.'),
      });
    }
  }));

  // ── Live World Map (Console-Bridge Telemetry) ────────────────────────────
  router.get('/map', requireViewer, async (request: Request, response: Response) => {
    const principal = currentPrincipal(request, response, 'viewer');
    if (!principal) return;
    if (!dependencies.liveMap) {
      response.status(503).json({ error: 'Live map service is unavailable.' });
      return;
    }
    const ctx = await resolveWorldMapContext(
      dependencies.pipeline.serverDirectoryPath,
      dependencies.state.getSnapshot().activeConfig,
    ).catch(() => null);
    if (ctx) {
      dependencies.liveMap.setWorldContext(ctx);
    }
    response.json({
      liveMap: dependencies.liveMap.getSnapshot({ redactCoords: principal.role === 'viewer' }),
    });
  });

  router.put('/map/settings', requireAdmin, requireSameOrigin, async (request: Request, response: Response) => {
    try {
      const principal = currentPrincipal(request, response, 'admin');
      if (!principal) return;
      if (!dependencies.liveMap) {
        response.status(503).json({ error: 'Live map service is unavailable.' });
        return;
      }
      const body = (request.body ?? {}) as Record<string, unknown>;
      const validTriggers = new Set<LiveMapGuiTriggerItem>(['compass', 'recovery_compass', 'clock', 'none']);
      const guiTriggerItem = typeof body.guiTriggerItem === 'string' && validTriggers.has(body.guiTriggerItem as LiveMapGuiTriggerItem)
        ? (body.guiTriggerItem as LiveMapGuiTriggerItem)
        : undefined;
      const settings = await dependencies.liveMap.updateSettings({
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        sampleRadius: typeof body.sampleRadius === 'number' ? body.sampleRadius : undefined,
        maxEntities: typeof body.maxEntities === 'number' ? body.maxEntities : undefined,
        hideBridgeLogs: typeof body.hideBridgeLogs === 'boolean' ? body.hideBridgeLogs : undefined,
        seedPreviewEnabled: typeof body.seedPreviewEnabled === 'boolean' ? body.seedPreviewEnabled : undefined,
        autoInstallOnNewWorlds: typeof body.autoInstallOnNewWorlds === 'boolean' ? body.autoInstallOnNewWorlds : undefined,
        inGameGuiEnabled: typeof body.inGameGuiEnabled === 'boolean' ? body.inGameGuiEnabled : undefined,
        guiTriggerItem,
        guiGiveTriggerItemOnJoin: typeof body.guiGiveTriggerItemOnJoin === 'boolean' ? body.guiGiveTriggerItemOnJoin : undefined,
      });
      await audit(request, 'live-map-settings-updated', `Updated live map settings (enabled=${settings.enabled}, radius=${settings.sampleRadius}, cap=${settings.maxEntities}).`);
      response.json({
        settings,
        liveMap: dependencies.liveMap.getSnapshot({ redactCoords: false }),
      });
    } catch {
      if (!response.headersSent) response.status(500).json({ error: 'Failed to update live map settings.' });
    }
  });

  router.post('/map/structures', requireOperator, requireSameOrigin, async (request: Request, response: Response) => {
    const principal = currentPrincipal(request, response, 'operator');
    if (!principal) return;
    if (!dependencies.liveMap) {
      response.status(503).json({ error: 'Live map service is unavailable.' });
      return;
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    try {
      const marker = await dependencies.liveMap.addStructure({
        type: (typeof body.type === 'string' ? body.type : 'custom') as LiveMapStructureType,
        label: typeof body.label === 'string' ? body.label : 'Marker',
        x: Number(body.x),
        y: body.y === null || body.y === undefined || body.y === '' ? null : Number(body.y),
        z: Number(body.z),
        dimension: (typeof body.dimension === 'string' ? body.dimension : 'overworld') as PlayerDimension,
        createdBy: principal.username ?? principal.role,
      });
      await audit(request, 'live-map-structure-added', `Added map structure marker "${marker.label}" (${marker.type}) at ${marker.x}, ${marker.z}.`);
      response.status(201).json({
        marker,
        liveMap: dependencies.liveMap.getSnapshot({ redactCoords: false }),
      });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Invalid structure marker.' });
    }
  });

  router.delete('/map/structures/:id', requireAdmin, requireSameOrigin, async (request: Request, response: Response) => {
    try {
      const principal = currentPrincipal(request, response, 'admin');
      if (!principal) return;
      if (!dependencies.liveMap) {
        response.status(503).json({ error: 'Live map service is unavailable.' });
        return;
      }
      const rawId = Array.isArray(request.params.id) ? request.params.id[0] : request.params.id;
      const id = String(rawId ?? '').trim();
      const removed = await dependencies.liveMap.deleteStructure(id);
      if (!removed) {
        response.status(404).json({ error: 'Structure marker not found.' });
        return;
      }
      await audit(request, 'live-map-structure-deleted', `Deleted map structure marker ${id}.`);
      response.json({
        deleted: true,
        liveMap: dependencies.liveMap.getSnapshot({ redactCoords: false }),
      });
    } catch {
      if (!response.headersSent) response.status(500).json({ error: 'Failed to delete structure marker.' });
    }
  });

  router.post('/map/clear-explored', requireAdmin, requireSameOrigin, async (request: Request, response: Response) => {
    try {
      const principal = currentPrincipal(request, response, 'admin');
      if (!principal) return;
      if (!dependencies.liveMap) {
        response.status(503).json({ error: 'Live map service is unavailable.' });
        return;
      }
      const rawDim = (request.body as Record<string, unknown> | undefined)?.dimension;
      const dim = rawDim === 'overworld' || rawDim === 'nether' || rawDim === 'the_end' ? rawDim : undefined;
      const removed = await dependencies.liveMap.clearExplored(dim);
      await audit(request, 'live-map-explored-cleared', `Cleared ${removed} explored biome cell(s) (${dim ?? 'all'}).`);
      response.json({
        removed,
        liveMap: dependencies.liveMap.getSnapshot({ redactCoords: false }),
      });
    } catch {
      if (!response.headersSent) response.status(500).json({ error: 'Failed to clear explored chunks.' });
    }
  });

  router.get('/map/companion-pack', requireAdmin, async (request: Request, response: Response) => {
    try {
      const principal = currentPrincipal(request, response, 'admin');
      if (!principal) return;
      const settings = dependencies.liveMap?.getSnapshot().settings;
      response.setHeader('Content-Type', 'application/zip');
      response.setHeader('Content-Disposition', 'attachment; filename="nebula-craft-map-bridge.mcpack"');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      await audit(request, 'live-map-pack-downloaded', 'Downloaded Nebula Craft Live Map Bridge (.mcpack).');
      const stream = buildCompanionPackStream({
        sampleRadius: settings?.sampleRadius ?? 80,
        maxEntities: settings?.maxEntities ?? 120,
        inGameGuiEnabled: settings?.inGameGuiEnabled ?? true,
        guiTriggerItem: settings?.guiTriggerItem ?? 'compass',
        guiGiveTriggerItemOnJoin: settings?.guiGiveTriggerItemOnJoin ?? false,
      });
      stream.on('error', () => {
        if (!response.headersSent) response.status(500).json({ error: 'Failed to generate companion pack.' });
        else response.end();
      });
      stream.pipe(response);
    } catch {
      if (!response.headersSent) response.status(500).json({ error: 'Failed to generate companion pack.' });
    }
  });

  const resolveSafeActiveWorldDirectory = (): string | null => {
    const levelName = dependencies.state.getSnapshot().activeConfig?.levelName?.trim();
    if (!levelName) return null;
    if (levelName.includes('..') || /[/\\]/.test(levelName)) return null;
    const worldsRoot = path.resolve(dependencies.pipeline.serverDirectoryPath, 'worlds');
    const resolved = path.resolve(worldsRoot, levelName);
    if (!resolved.startsWith(`${worldsRoot}${path.sep}`)) return null;
    return resolved;
  };

  router.get('/map/pack-status', requireAdmin, async (request: Request, response: Response) => {
    try {
      const principal = currentPrincipal(request, response, 'admin');
      if (!principal) return;
      const worldDir = resolveSafeActiveWorldDirectory();
      const status = await getCompanionPackStatusForWorld(worldDir);
      response.json({ status });
    } catch {
      if (!response.headersSent) response.status(500).json({ error: 'Failed to check companion pack status.' });
    }
  });

  router.post('/map/install-pack', requireAdmin, requireSameOrigin, async (request: Request, response: Response) => {
    try {
      const principal = currentPrincipal(request, response, 'admin');
      if (!principal) return;
      const worldDir = resolveSafeActiveWorldDirectory();
      if (!worldDir) {
        response.status(409).json({ error: 'No active world configured yet. Deploy a world first.' });
        return;
      }
      const settings = dependencies.liveMap?.getSnapshot().settings;
      const status = await installCompanionPackToWorld(worldDir, {
        sampleRadius: settings?.sampleRadius ?? 80,
        maxEntities: settings?.maxEntities ?? 120,
        inGameGuiEnabled: settings?.inGameGuiEnabled ?? true,
        guiTriggerItem: settings?.guiTriggerItem ?? 'compass',
        guiGiveTriggerItemOnJoin: settings?.guiGiveTriggerItemOnJoin ?? false,
      });
      await audit(request, 'live-map-pack-installed', `Installed and enabled Live Map Bridge in world "${status.worldFolder}".`);
      response.json({
        status,
        restartRecommended: dependencies.bedrockConsole.isRunning,
      });
    } catch {
      if (!response.headersSent) response.status(500).json({ error: 'Failed to install companion pack into active world.' });
    }
  });

  router.post('/map/remove-pack', requireAdmin, requireSameOrigin, async (request: Request, response: Response) => {
    try {
      const principal = currentPrincipal(request, response, 'admin');
      if (!principal) return;
      const worldDir = resolveSafeActiveWorldDirectory();
      if (!worldDir) {
        response.status(409).json({ error: 'No active world configured.' });
        return;
      }
      const status = await removeCompanionPackFromWorld(worldDir);
      await audit(request, 'live-map-pack-removed', `Removed Live Map Bridge from world "${status.worldFolder}".`);
      response.json({
        status,
        restartRecommended: dependencies.bedrockConsole.isRunning,
      });
    } catch {
      if (!response.headersSent) response.status(500).json({ error: 'Failed to remove companion pack from active world.' });
    }
  });

  router.post('/map/scan-world', requireAdmin, requireSameOrigin, async (request: Request, response: Response) => {
    let tempZipDir: string | null = null;
    try {
      const principal = currentPrincipal(request, response, 'admin');
      if (!principal) return;
      if (!dependencies.liveMap) {
        response.status(503).json({ error: 'Live map service is unavailable.' });
        return;
      }
      const body = (request.body ?? {}) as Record<string, unknown>;
      const source = body.source === 'active-world' ? 'active-world' : 'latest-snapshot';
      const maxChunks = typeof body.maxChunks === 'number' && Number.isFinite(body.maxChunks)
        ? Math.max(50, Math.min(1200, Math.round(body.maxChunks)))
        : 500;

      if (source === 'active-world') {
        const serverStatus = dependencies.state.getSnapshot().server.status;
        if (
          dependencies.bedrockConsole.isRunning
          || serverStatus === 'running'
          || serverStatus === 'starting'
          || serverStatus === 'stopping'
        ) {
          response.status(409).json({
            error: 'Stop the Bedrock server first or scan from the latest snapshot so live LevelDB files are never locked.',
          });
          return;
        }
        const worldDir = resolveSafeActiveWorldDirectory();
        if (!worldDir) {
          response.status(409).json({ error: 'No active world configured yet.' });
          return;
        }
        const scan = await scanWorldLevelDbToTiles({
          worldDir,
          sourceLabel: `Offline World (${path.basename(worldDir)})`,
          maxChunks,
        });
        const levelDbScan = await dependencies.liveMap.applyLevelDbTiles(scan.sourceLabel, scan.tiles);
        await audit(request, 'live-map-leveldb-scanned', `Scanned ${scan.chunkCount} chunk(s) from offline world.`);
        response.json({
          levelDbScan,
          scannedChunks: scan.chunkCount,
          liveMap: dependencies.liveMap.getSnapshot({ redactCoords: false }),
        });
        return;
      }

      // Latest snapshot mode (safe while Bedrock server is live!)
      const activeConfig = dependencies.state.getSnapshot().activeConfig;
      const activeWorld = activeConfig
        ? dependencies.worldManager.findByVersionAndFolder(activeConfig.version, activeConfig.levelName)
        : null;
      const allSnapshots = [...dependencies.snapshots.getSnapshot().snapshots].sort(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
      );
      const targetSnapshot = (activeWorld
        ? allSnapshots.find((s) => s.worldId === activeWorld.id)
        : undefined) ?? allSnapshots[0];

      if (!targetSnapshot) {
        response.status(409).json({
          error: 'No world snapshot found yet. Create a snapshot in Operations or stop the server to scan offline.',
        });
        return;
      }

      const { stream } = await dependencies.snapshots.getArchive(targetSnapshot.id);
      tempZipDir = await mkdtemp(path.join(tmpdir(), 'nc-map-snap-'));
      const zipPath = path.join(tempZipDir, 'snapshot.mcworld');
      await streamPipeline(stream, createWriteStream(zipPath, { flags: 'wx', mode: 0o600 }));

      const scan = await scanWorldLevelDbToTiles({
        snapshotZipPath: zipPath,
        sourceLabel: `Snapshot ${targetSnapshot.worldName}`,
        maxChunks,
      });
      const levelDbScan = await dependencies.liveMap.applyLevelDbTiles(scan.sourceLabel, scan.tiles);
      await audit(request, 'live-map-leveldb-scanned', `Scanned ${scan.chunkCount} chunk(s) from snapshot ${targetSnapshot.id}.`);
      response.json({
        levelDbScan,
        scannedChunks: scan.chunkCount,
        liveMap: dependencies.liveMap.getSnapshot({ redactCoords: false }),
      });
    } catch (error) {
      if (!response.headersSent) {
        const message = error instanceof Error ? error.message : 'Failed to scan LevelDB world terrain.';
        const statusCode = error instanceof SnapshotManagerError ? error.statusCode : 500;
        response.status(statusCode).json({ error: message });
      }
    } finally {
      if (tempZipDir) {
        await rm(tempZipDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  });

  return router;
}
