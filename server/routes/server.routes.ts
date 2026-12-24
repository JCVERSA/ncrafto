import { createWriteStream } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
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
  ManagedPlayer,
  PanelRole,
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
      response.status(201).json({ ban, moderation: dependencies.moderation.getSnapshot() });
    } catch (error) {
      response.status(400).json({ error: error instanceof Error ? error.message : 'Invalid ban entry.' });
    }
  });

  router.delete('/moderation/bans/:id', requireSameOrigin, async (request, response) => {
    const principal = currentPrincipal(request, response, 'admin');
    if (!principal) return;
    try {
      const removed = await dependencies.moderation.removeBan(request.params.id);
      if (!removed) {
        response.status(404).json({ error: 'Ban record not found.' });
        return;
      }
      await audit(request, 'player-unbanned', `Removed ban ${request.params.id}.`);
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
    } else {
      response.status(400).json({ error: 'Unsupported player quick action.' });
      return;
    }

    await audit(request, 'player-quick-action', detail);
    response.json({ ok: true, action, playerName });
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

  return router;
}
