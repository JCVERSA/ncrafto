import type {
  ActivityCategory,
  ActivityEvent,
  AllowlistEntry,
  BanEntry,
  ConsoleLog,
  DemoAccount,
  DeployConfiguration,
  DiagnosticCheckItem,
  BedrockPackDependency,
  GamerulesSnapshot,
  LiveMapSnapshot,
  ManagedBedrockPack,
  ManagedPlayer,
  ManagedWorld,
  MonitoringSettings,
  PanelRole,
  PipelineStep,
  PlayerRecordsSnapshot,
  RecoverySettings,
  RecoveryState,
  ScheduledRestartSettings,
  ServerLifecycle,
  SnapshotReason,
  SnapshotSettings,
  TunnelProvider,
  TunnelSnapshot,
  TunnelStatus,
  VersionEntry,
  WelcomeDeliveryMode,
  WelcomeMessageSettings,
  WorldAvailability,
  WorldSnapshot,
  WorldSource,
} from '../types/panel.ts';
import { apiRequest } from './apiClient.ts';
import { hydratePlayerRecords } from '../data/playerDefaults.ts';
import { hydrateLiveMap } from '../data/mapDefaults.ts';

interface NcraftStatusResponse {
  runtimeMode?: 'real' | 'simulated';
  tunnelProvider?: TunnelProvider;
  portwarpSetup?: {
    phase?: string;
    verificationUrl?: string | null;
    userCode?: string | null;
    error?: string | null;
  };
  playitSetup?: {
    phase?: string;
    claimUrl?: string | null;
    error?: string | null;
  };
  localtonetSetup?: {
    status?: string;
    error?: string | null;
  };
  state?: {
    pipeline?: { status?: string; step?: string; error?: string | null };
    server?: {
      status?: string;
      pid?: number | null;
      startedAt?: string | null;
      version?: string | null;
      playersOnline?: number;
      cpuPercent?: number | null;
      memoryBytes?: number | null;
      error?: string | null;
    };
    portwarp?: {
      status?: string;
      address?: string | null;
      error?: string | null;
      tunnelName?: string;
      localPort?: number | null;
      publicPort?: number | null;
      addressDetectedAt?: string | null;
    };
    playit?: {
      status?: string;
      address?: string | null;
      error?: string | null;
      addressDetectedAt?: string | null;
    };
    localtonet?: {
      status?: string;
      address?: string | null;
      error?: string | null;
      addressDetectedAt?: string | null;
    };
    activeConfig?: {
      version?: string;
      serverName?: string;
      levelName?: string;
      gamemode?: 'survival' | 'creative' | 'adventure';
      difficulty?: 'peaceful' | 'easy' | 'normal' | 'hard';
      maxPlayers?: number;
      viewDistance?: number;
      allowCheats?: boolean;
      seed?: string;
      adminXuids?: string[];
      eulaAccepted?: boolean;
    } | null;
  };
  system?: {
    diskFreeBytes?: number | null;
    glibc?: { label?: string; ok?: boolean; detail?: string };
    libcurl?: { label?: string; ok?: boolean; detail?: string };
    legacyOpenSsl?: { label?: string; ok?: boolean; detail?: string };
    bedrockBinary?: { label?: string; ok?: boolean; detail?: string };
  };
  snapshots?: {
    settings?: Partial<SnapshotSettings>;
    snapshots?: Array<{
      id: string;
      worldId: string;
      worldName?: string;
      worldFolder?: string;
      reason?: string;
      createdAt: string;
      sizeBytes?: number;
      checksum?: string;
    }>;
  };
  recovery?: {
    settings?: Partial<RecoverySettings>;
    phase?: string;
    attempts?: number;
    lastError?: string | null;
  };
  monitoring?: {
    settings?: {
      lowDiskBytes?: number;
      highCpuPercent?: number;
      highMemoryBytes?: number;
    };
  };
  moderation?: {
    allowlistEnforced?: boolean;
    allowlist?: Array<{ name: string; xuid: string; ignoresPlayerLimit: boolean; addedAt: string }>;
    bans?: Array<{ id: string; name: string; xuid: string; reason: string; bannedBy: string; createdAt: string; expiresAt: string | null }>;
  };
  scheduler?: {
    enabled?: boolean;
    time?: string;
    timeZone?: string;
    warningMinutes?: number;
  };
  welcomeMessage?: {
    enabled?: boolean;
    message?: string;
    delivery?: WelcomeDeliveryMode;
  };
  gamerules?: GamerulesSnapshot;
}

interface NcraftWorldsResponse {
  worlds?: Array<{
    id: string;
    name: string;
    folder: string;
    sizeBytes?: number;
    source?: string;
    version?: string | null;
    lastVersion?: string | null;
    seed?: string | null;
    createdAt?: string;
    updatedAt?: string;
    lastUsedAt?: string | null;
    status?: string;
  }>;
}

interface NcraftPlayersResponse {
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
  admins?: string[];
}

interface NcraftAuditResponse {
  events?: Array<{
    id: string;
    timestamp: string;
    actor?: { username?: string; role?: PanelRole };
    action: string;
    detail: string;
  }>;
}

interface NcraftUsersResponse {
  users?: Array<{
    id: string;
    username: string;
    role: Exclude<PanelRole, 'owner'>;
    createdAt: string;
  }>;
}

interface NcraftVersionsResponse {
  versions?: Array<{
    version: string;
    clientVersion: string;
    channel: 'stable' | 'preview';
    label: string;
    releaseDate: string | null;
  }>;
}

export interface HydratedNcraftState {
  runtimeMode?: 'real' | 'simulated';
  versions?: VersionEntry[];
  serverStatus?: ServerLifecycle;
  pipelineStep?: PipelineStep;
  uptimeSeconds?: number;
  playersOnline?: number | null;
  cpuPercent?: number | null;
  memoryBytes?: number | null;
  diskFreeGiB?: number;
  bedrockBinaryInstalled?: boolean;
  hasActiveConfig?: boolean;
  tunnel?: TunnelSnapshot;
  activeConfig?: Partial<DeployConfiguration>;
  worlds?: ManagedWorld[];
  packs?: ManagedBedrockPack[];
  snapshots?: WorldSnapshot[];
  snapshotSettings?: Partial<SnapshotSettings>;
  players?: ManagedPlayer[];
  playerRecords?: PlayerRecordsSnapshot;
  liveMap?: LiveMapSnapshot;
  allowlistEnabled?: boolean;
  allowlistEntries?: AllowlistEntry[];
  banEntries?: BanEntry[];
  accounts?: DemoAccount[];
  activityEvents?: ActivityEvent[];
  diagnostics?: DiagnosticCheckItem[];
  recoverySettings?: Partial<RecoverySettings>;
  recoveryState?: Partial<RecoveryState>;
  restartSettings?: Partial<ScheduledRestartSettings>;
  monitoringSettings?: Partial<MonitoringSettings>;
  welcomeMessage?: Partial<WelcomeMessageSettings>;
  gamerules?: GamerulesSnapshot;
}

function mapTunnelStatus(raw?: string): TunnelStatus {
  const valid: TunnelStatus[] = [
    'starting', 'running', 'connecting', 'client_missing', 'authentication_required',
    'awaiting_approval', 'waiting_for_secret', 'claim_pending', 'tunnel_missing',
    'tunnel_misconfigured', 'failed', 'stopped',
  ];
  return raw && valid.includes(raw as TunnelStatus) ? (raw as TunnelStatus) : 'starting';
}

function mapServerStatus(raw?: string): ServerLifecycle {
  if (raw === 'running') return 'running';
  if (raw === 'starting') return 'starting';
  if (raw === 'stopping') return 'stopping';
  if (raw === 'failed') return 'failed';
  return 'stopped';
}

function mapPipelineStep(raw?: string): PipelineStep {
  const valid: PipelineStep[] = [
    'idle',
    'preflight',
    'stopping',
    'downloading',
    'extracting',
    'updating_files',
    'writing_config',
    'accepting_eula',
    'starting',
    'running',
    'failed',
  ];
  return raw && valid.includes(raw as PipelineStep) ? (raw as PipelineStep) : 'idle';
}

function mapAuditCategory(action: string): ActivityCategory {
  if (action.includes('login') || action.includes('logout') || action.includes('user') || action.includes('owner')) return 'security';
  if (action.includes('allowlist') || action.includes('ban') || action.includes('kick') || action.includes('whisper') || action.includes('player')) return 'security';
  if (action.includes('world') || action.includes('pack')) return 'worlds';
  if (action.includes('snapshot') || action.includes('backup')) return 'snapshots';
  if (action.includes('network') || action.includes('probe')) return 'network';
  if (action.includes('deploy')) return 'deploy';
  return 'lifecycle';
}

export function mapNcraftConsoleLine(line: {
  id: string;
  timestamp: string;
  tag: string;
  message: string;
  level: string;
}): ConsoleLog {
  const level: ConsoleLog['level'] =
    line.level === 'error' ? 'error'
      : line.level === 'warn' ? 'warn'
        : line.level === 'success' ? 'success'
          : line.level === 'exec' ? 'exec'
            : 'info';
  return {
    id: line.id,
    timestamp: line.timestamp,
    tag: line.tag || 'BDS',
    message: line.message,
    level,
  };
}

export function mapNcraftPlayers(
  rawPlayers: NonNullable<NcraftPlayersResponse['players']>,
  adminXuids: readonly string[] = [],
): ManagedPlayer[] {
  const nowIso = new Date().toISOString();
  const adminSet = new Set(adminXuids);
  return rawPlayers.map((p) => ({
    id: p.id,
    xuid: p.xuid ?? '',
    name: p.name,
    online: Boolean(p.online),
    isOperator: Boolean(p.isOperator) || Boolean(p.xuid && adminSet.has(p.xuid)),
    pingMs: null,
    firstSeenAt: p.firstSeenAt ?? nowIso,
    lastSeenAt: p.lastSeenAt ?? nowIso,
    sessionStartedAt: typeof p.sessionStartedAt === 'string' ? p.sessionStartedAt : null,
    totalPlaytimeSeconds: typeof p.totalPlaytimeSeconds === 'number' && Number.isFinite(p.totalPlaytimeSeconds)
      ? Math.max(0, Math.floor(p.totalPlaytimeSeconds))
      : 0,
  }));
}

export function extractNcraftServerUpdate(rawState: NcraftStatusResponse['state']): {
  serverStatus?: ServerLifecycle;
  pipelineStep?: PipelineStep;
  playersOnline?: number | null;
  cpuPercent?: number | null;
  memoryBytes?: number | null;
  uptimeSeconds?: number;
} {
  if (!rawState) return {};
  const startedAt = rawState.server?.startedAt;
  const uptimeSeconds = startedAt ? Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000)) : undefined;
  return {
    serverStatus: mapServerStatus(rawState.server?.status),
    pipelineStep: mapPipelineStep(rawState.pipeline?.step),
    playersOnline: typeof rawState.server?.playersOnline === 'number' ? rawState.server.playersOnline : null,
    cpuPercent: typeof rawState.server?.cpuPercent === 'number' ? rawState.server.cpuPercent : null,
    memoryBytes: typeof rawState.server?.memoryBytes === 'number' ? rawState.server.memoryBytes : null,
    uptimeSeconds,
  };
}

/**
 * Fetches live operational state directly from the real n-craft backend endpoints.
 */
export async function fetchNcraftDashboardState(role: PanelRole): Promise<HydratedNcraftState> {
  const [statusRes, worldsRes, playersRes, playerRecordsRes, liveMapRes, versionsRes, auditRes, usersRes] = await Promise.all([
    apiRequest<NcraftStatusResponse>('/api/server/status'),
    apiRequest<NcraftWorldsResponse>('/api/server/worlds'),
    apiRequest<NcraftPlayersResponse>('/api/server/players'),
    role !== 'viewer'
      ? apiRequest<PlayerRecordsSnapshot>('/api/server/players/records')
      : Promise.resolve({ ok: false as const, status: 403, error: 'restricted' }),
    apiRequest<{ liveMap?: LiveMapSnapshot }>('/api/server/map'),
    apiRequest<NcraftVersionsResponse>('/api/server/versions'),
    role === 'owner' || role === 'admin'
      ? apiRequest<NcraftAuditResponse>('/api/server/audit')
      : Promise.resolve({ ok: false as const, status: 403, error: 'restricted' }),
    role === 'owner'
      ? apiRequest<NcraftUsersResponse>('/api/auth/users')
      : Promise.resolve({ ok: false as const, status: 403, error: 'restricted' }),
  ]);

  const out: HydratedNcraftState = {};
  const nowIso = new Date().toISOString();

  if (versionsRes.ok && Array.isArray(versionsRes.data.versions) && versionsRes.data.versions.length > 0) {
    out.versions = versionsRes.data.versions.map((v) => ({
      version: v.version,
      clientVersion: v.clientVersion,
      channel: v.channel === 'preview' ? 'preview' : 'stable',
      label: v.label,
      releaseDate: v.releaseDate ?? null,
    }));
  }

  if (statusRes.ok) {
    const s = statusRes.data;
    out.runtimeMode = s.runtimeMode ?? 'real';
    if (s.state) {
      const serverUpdate = extractNcraftServerUpdate(s.state);
      out.serverStatus = serverUpdate.serverStatus;
      out.pipelineStep = serverUpdate.pipelineStep;
      out.playersOnline = serverUpdate.playersOnline;
      out.cpuPercent = serverUpdate.cpuPercent;
      out.memoryBytes = serverUpdate.memoryBytes;
      if (serverUpdate.uptimeSeconds !== undefined) out.uptimeSeconds = serverUpdate.uptimeSeconds;
      out.hasActiveConfig = Boolean(s.state.activeConfig);

      if (s.state.activeConfig) {
        const ac = s.state.activeConfig;
        out.activeConfig = {
          ...(ac.version ? { version: ac.version } : {}),
          ...(ac.serverName ? { serverName: ac.serverName } : {}),
          ...(ac.levelName ? { levelName: ac.levelName } : {}),
          ...(ac.gamemode ? { gamemode: ac.gamemode } : {}),
          ...(ac.difficulty ? { difficulty: ac.difficulty } : {}),
          ...(typeof ac.maxPlayers === 'number' ? { maxPlayers: ac.maxPlayers } : {}),
          ...(typeof ac.viewDistance === 'number' ? { viewDistance: ac.viewDistance } : {}),
          ...(typeof ac.allowCheats === 'boolean' ? { allowCheats: ac.allowCheats } : {}),
          ...(typeof ac.seed === 'string' ? { seed: ac.seed } : {}),
          ...(Array.isArray(ac.adminXuids) ? { adminXuids: ac.adminXuids } : {}),
          ...(typeof ac.eulaAccepted === 'boolean' ? { eulaAccepted: ac.eulaAccepted } : {}),
        };
      }
    }

    if (typeof s.system?.diskFreeBytes === 'number') {
      out.diskFreeGiB = Number((s.system.diskFreeBytes / 1024 ** 3).toFixed(1));
    }

    if (s.system) {
      const checks: DiagnosticCheckItem[] = [];
      if (s.system.glibc) {
        checks.push({
          id: 'glibc',
          label: s.system.glibc.label || 'glibc Runtime',
          status: s.system.glibc.ok ? 'ok' : 'warning',
          detail: s.system.glibc.detail || 'Checked by n-craft SystemInspector.',
          category: 'runtime',
          checkedAt: nowIso,
        });
      }
      if (s.system.libcurl) {
        checks.push({
          id: 'libcurl',
          label: s.system.libcurl.label || 'libcurl',
          status: s.system.libcurl.ok ? 'ok' : 'warning',
          detail: s.system.libcurl.detail || 'Checked by n-craft SystemInspector.',
          category: 'runtime',
          checkedAt: nowIso,
        });
      }
      if (s.system.legacyOpenSsl) {
        checks.push({
          id: 'openssl',
          label: s.system.legacyOpenSsl.label || 'OpenSSL 1.1 Isolation',
          status: s.system.legacyOpenSsl.ok ? 'ok' : 'warning',
          detail: s.system.legacyOpenSsl.detail || 'Legacy BDS support check.',
          category: 'security',
          checkedAt: nowIso,
        });
      }
      if (s.system.bedrockBinary) {
        out.bedrockBinaryInstalled = Boolean(s.system.bedrockBinary.ok);
        checks.push({
          id: 'bds',
          label: s.system.bedrockBinary.label || 'Bedrock Binary',
          status: s.system.bedrockBinary.ok ? 'ok' : 'warning',
          detail: s.system.bedrockBinary.detail || 'Click Deploy to download and install the Bedrock Dedicated Server binary.',
          category: 'runtime',
          checkedAt: nowIso,
        });
      }
      if (checks.length > 0) out.diagnostics = checks;
    }

    if (s.scheduler) {
      out.restartSettings = {
        ...(typeof s.scheduler.enabled === 'boolean' ? { enabled: s.scheduler.enabled } : {}),
        ...(typeof s.scheduler.time === 'string' ? { time: s.scheduler.time } : {}),
        ...(typeof s.scheduler.timeZone === 'string' ? { timeZone: s.scheduler.timeZone } : {}),
        ...(typeof s.scheduler.warningMinutes === 'number' ? { warningMinutes: s.scheduler.warningMinutes } : {}),
      };
    }

    if (s.snapshots?.settings) {
      out.snapshotSettings = s.snapshots.settings;
    }

    if (s.snapshots?.snapshots) {
      out.snapshots = s.snapshots.snapshots.map((snap) => ({
        id: snap.id,
        worldId: snap.worldId,
        worldName: snap.worldName || snap.worldFolder || 'World',
        reason: (snap.reason === 'scheduled' || snap.reason === 'before-deploy' || snap.reason === 'before-restore' || snap.reason === 'before-stop'
          ? snap.reason
          : 'manual') as SnapshotReason,
        createdAt: snap.createdAt,
        sizeBytes: snap.sizeBytes ?? 0,
        checksumShort: (snap.checksum || snap.id).slice(0, 8),
      }));
    }

    if (s.tunnelProvider) {
      const provider = s.tunnelProvider;
      if (provider === 'portwarp') {
        const pw = s.state?.portwarp;
        const setup = s.portwarpSetup;
        out.tunnel = {
          provider: 'portwarp',
          status: mapTunnelStatus(pw?.status),
          address: pw?.address ?? null,
          tunnelName: pw?.tunnelName || 'Minecraft Bedrock',
          localPort: pw?.localPort ?? 19132,
          publicPort: pw?.publicPort ?? null,
          lastCheckedAt: pw?.addressDetectedAt ?? nowIso,
          verificationUrl: setup?.verificationUrl ?? null,
          deviceCode: setup?.userCode ?? null,
          claimUrl: null,
          note: setup?.error || pw?.error || (pw?.status === 'running' ? 'Portwarp UDP 19132 tunnel active.' : 'Run scripts/install-portwarp.sh on your Linux host, then approve the link here.'),
        };
      } else if (provider === 'playit') {
        const pl = s.state?.playit;
        const setup = s.playitSetup;
        out.tunnel = {
          provider: 'playit',
          status: mapTunnelStatus(pl?.status),
          address: pl?.address ?? null,
          tunnelName: 'Playit UDP 19132',
          localPort: 19132,
          publicPort: null,
          lastCheckedAt: pl?.addressDetectedAt ?? nowIso,
          verificationUrl: null,
          deviceCode: null,
          claimUrl: setup?.claimUrl ?? null,
          note: setup?.error || pl?.error || (pl?.status === 'running' ? 'Playit UDP 19132 tunnel active.' : 'Start Playit claim flow from the dashboard once playitd is installed.'),
        };
      } else {
        const lt = s.state?.localtonet;
        const setup = s.localtonetSetup;
        out.tunnel = {
          provider: 'localtonet',
          status: mapTunnelStatus(lt?.status),
          address: lt?.address ?? null,
          tunnelName: 'Localtonet UDP 19132',
          localPort: 19132,
          publicPort: null,
          lastCheckedAt: lt?.addressDetectedAt ?? nowIso,
          verificationUrl: null,
          deviceCode: null,
          claimUrl: null,
          note: setup?.error || lt?.error || (lt?.status === 'running' ? 'Localtonet UDP 19132 tunnel active.' : 'Configure LOCALTONET_AUTH_TOKEN and LOCALTONET_API_KEY in .env via CLI.'),
        };
      }
    }

    if (s.monitoring?.settings) {
      const ms = s.monitoring.settings;
      out.monitoringSettings = {
        ...(typeof ms.lowDiskBytes === 'number' ? { lowDiskGiB: Number((ms.lowDiskBytes / 1024 ** 3).toFixed(1)) } : {}),
        ...(typeof ms.highCpuPercent === 'number' ? { highCpuPercent: ms.highCpuPercent } : {}),
        ...(typeof ms.highMemoryBytes === 'number' ? { highMemoryGiB: Number((ms.highMemoryBytes / 1024 ** 3).toFixed(1)) } : {}),
      };
    }

    if (s.recovery) {
      if (s.recovery.settings) out.recoverySettings = s.recovery.settings;
      out.recoveryState = {
        phase: (s.recovery.phase === 'waiting' || s.recovery.phase === 'starting' || s.recovery.phase === 'exhausted'
          ? s.recovery.phase
          : 'idle') as RecoveryState['phase'],
        attempts: s.recovery.attempts ?? 0,
        lastError: s.recovery.lastError ?? null,
      };
    }

    if (s.moderation) {
      out.allowlistEnabled = Boolean(s.moderation.allowlistEnforced);
      if (Array.isArray(s.moderation.allowlist)) {
        out.allowlistEntries = s.moderation.allowlist.map((entry) => ({
          id: `allow-${entry.name.toLowerCase()}`,
          name: entry.name,
          xuid: entry.xuid || '',
          note: entry.ignoresPlayerLimit ? 'Bypasses player limit' : 'Allowed player',
          addedAt: entry.addedAt,
          addedBy: 'owner',
        }));
      }
      if (Array.isArray(s.moderation.bans)) {
        out.banEntries = s.moderation.bans.map((entry) => ({
          id: entry.id,
          name: entry.name,
          xuid: entry.xuid || '',
          reason: entry.reason,
          createdBy: entry.bannedBy,
          createdAt: entry.createdAt,
          expiresAt: entry.expiresAt,
        }));
      }
    }

    if (s.welcomeMessage) {
      out.welcomeMessage = {
        ...(typeof s.welcomeMessage.enabled === 'boolean' ? { enabled: s.welcomeMessage.enabled } : {}),
        ...(typeof s.welcomeMessage.message === 'string' ? { message: s.welcomeMessage.message } : {}),
        ...(s.welcomeMessage.delivery === 'private' || s.welcomeMessage.delivery === 'broadcast'
          ? { delivery: s.welcomeMessage.delivery }
          : {}),
      };
    }

    if (s.gamerules && typeof s.gamerules.rules === 'object') {
      out.gamerules = s.gamerules;
    }
  }

  if (worldsRes.ok && Array.isArray(worldsRes.data.worlds)) {
    out.worlds = worldsRes.data.worlds.map((w) => ({
      id: w.id,
      name: w.name,
      folder: w.folder,
      sizeBytes: w.sizeBytes ?? 0,
      source: (w.source === 'imported' || w.source === 'legacy' ? w.source : 'created') as WorldSource,
      version: w.version ?? w.lastVersion ?? null,
      seed: w.seed ?? null,
      configuration: null,
      createdAt: w.createdAt ?? nowIso,
      updatedAt: w.updatedAt ?? nowIso,
      lastUsedAt: w.lastUsedAt ?? null,
      lastModifiedAt: w.updatedAt ?? w.createdAt ?? nowIso,
      dbSizeBytes: w.sizeBytes ?? 0,
      packsSizeBytes: 0,
      backupCount: 0,
      status: (w.status === 'pending' || w.status === 'unassigned' ? w.status : 'ready') as WorldAvailability,
    }));

    if (out.worlds.length > 0) {
      const packResponses = await Promise.all(
        out.worlds.slice(0, 8).map((world) =>
          apiRequest<{
            packs?: Array<{
              uuid: string;
              name: string;
              description?: string;
              kind: 'resource' | 'behavior';
              version: [number, number, number];
              sizeBytes?: number;
              dependencies?: BedrockPackDependency[];
              active?: boolean;
            }>;
          }>(`/api/server/worlds/${encodeURIComponent(world.id)}/packs`).then((res) => ({ worldId: world.id, res })),
        ),
      );
      const collectedPacks: ManagedBedrockPack[] = [];
      for (const { worldId, res } of packResponses) {
        if (res.ok && Array.isArray(res.data.packs)) {
          for (const p of res.data.packs) {
            collectedPacks.push({
              uuid: p.uuid,
              worldId,
              name: p.name,
              description: p.description ?? '',
              kind: p.kind,
              version: p.version,
              sizeBytes: p.sizeBytes ?? 0,
              dependencies: Array.isArray(p.dependencies) ? p.dependencies : [],
              active: Boolean(p.active),
            });
          }
        }
      }
      out.packs = collectedPacks;
    } else {
      out.packs = [];
    }
  }

  if (playersRes.ok && Array.isArray(playersRes.data.players)) {
    const admins = Array.isArray(playersRes.data.admins) && playersRes.data.admins.length > 0
      ? playersRes.data.admins
      : (out.activeConfig?.adminXuids ?? []);
    out.players = mapNcraftPlayers(playersRes.data.players, admins);
  }

  if (playerRecordsRes.ok && playerRecordsRes.data && typeof playerRecordsRes.data === 'object') {
    out.playerRecords = hydratePlayerRecords(playerRecordsRes.data);
  }

  if (liveMapRes.ok && liveMapRes.data?.liveMap && typeof liveMapRes.data.liveMap === 'object') {
    out.liveMap = hydrateLiveMap(liveMapRes.data.liveMap);
  }

  if (auditRes.ok && Array.isArray(auditRes.data.events)) {
    out.activityEvents = auditRes.data.events.map((ev) => ({
      id: ev.id,
      timestamp: ev.timestamp,
      actor: ev.actor?.username ?? 'owner',
      role: ev.actor?.role ?? 'owner',
      category: mapAuditCategory(ev.action),
      action: ev.action,
      summary: ev.detail,
      details: {},
    }));
  }

  if (usersRes.ok && Array.isArray(usersRes.data.users)) {
    out.accounts = usersRes.data.users.map((u) => ({
      id: u.id,
      username: u.username,
      role: u.role,
      createdAt: u.createdAt,
      note: 'scrypt panel account',
    }));
  }

  return out;
}
