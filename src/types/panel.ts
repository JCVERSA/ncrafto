export type GameMode = 'survival' | 'creative' | 'adventure';
export type Difficulty = 'peaceful' | 'easy' | 'normal' | 'hard';
export type VersionChannel = 'stable' | 'preview';

export type PanelTabId =
  | 'overview'
  | 'deploy'
  | 'worlds'
  | 'diagnostics'
  | 'operations'
  | 'console';

export type PanelRole = 'owner' | 'admin' | 'operator' | 'viewer';

export interface VersionEntry {
  version: string;
  clientVersion: string;
  channel: VersionChannel;
  label: string;
  releaseDate: string | null;
}

export interface AdvancedDeploySettings {
  tickDistance: number;
  simulationDistance: number;
  texturePackRequired: boolean;
  levelType: 'infinite' | 'flat' | 'legacy';
  compressionThreshold: number;
  playerIdleTimeoutMinutes: number;
  allowListManaged: false;
}

export interface DeployConfiguration {
  version: string;
  serverName: string;
  levelName: string;
  gamemode: GameMode;
  difficulty: Difficulty;
  maxPlayers: number;
  adminXuids: string[];
  seed: string;
  viewDistance: number;
  allowCheats: boolean;
  eulaAccepted: boolean;
  advanced: AdvancedDeploySettings;
}

export type WorldSource = 'created' | 'imported' | 'legacy';
export type WorldAvailability = 'ready' | 'pending' | 'unassigned';

export interface ManagedWorld {
  id: string;
  name: string;
  folder: string;
  version: string | null;
  seed: string | null;
  configuration: DeployConfiguration | null;
  source: WorldSource;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  status: WorldAvailability;
  sizeBytes: number;
  lastModifiedAt: string;
  dbSizeBytes: number;
  packsSizeBytes: number;
  backupCount: number;
}

export type WorldSelection =
  | { mode: 'existing'; id: string }
  | { mode: 'new'; name: string };

export type PipelineStep =
  | 'idle'
  | 'preflight'
  | 'downloading'
  | 'extracting'
  | 'stopping'
  | 'updating_files'
  | 'writing_config'
  | 'accepting_eula'
  | 'starting'
  | 'running'
  | 'failed';

export type PipelineStatus = 'idle' | 'running' | 'failed';
export type ServerLifecycle = 'stopped' | 'stopping' | 'starting' | 'running' | 'failed';

export type TunnelProvider = 'portwarp' | 'localtonet' | 'playit';
export type TunnelStatus =
  | 'starting'
  | 'running'
  | 'connecting'
  | 'client_missing'
  | 'authentication_required'
  | 'awaiting_approval'
  | 'waiting_for_secret'
  | 'claim_pending'
  | 'tunnel_missing'
  | 'tunnel_misconfigured'
  | 'failed'
  | 'stopped';

export interface TunnelSnapshot {
  provider: TunnelProvider;
  status: TunnelStatus;
  address: string | null;
  tunnelName: string;
  localPort: number;
  publicPort: number | null;
  lastCheckedAt: string;
  deviceCode?: string | null;
  verificationUrl?: string | null;
  claimUrl?: string | null;
  note: string;
}

export type LogLevel = 'info' | 'warn' | 'error' | 'success' | 'exec';

export interface ConsoleLog {
  id: string;
  timestamp: string;
  tag: string;
  message: string;
  level: LogLevel;
}

export type DiagnosticStatus = 'ok' | 'warning' | 'failed';
export type DiagnosticCategory = 'runtime' | 'storage' | 'network' | 'security';

export interface DiagnosticCheckItem {
  id: string;
  label: string;
  category: DiagnosticCategory;
  status: DiagnosticStatus;
  detail: string;
  metric?: string;
  checkedAt: string;
}

export interface DiagnosticReportSummary {
  id: string;
  createdAt: string;
  trigger: 'scheduled' | 'manual' | 'post-deploy';
  overallStatus: DiagnosticStatus;
  passedCount: number;
  warningCount: number;
  failedCount: number;
  bdsVersion: string;
  durationMs: number;
  summary: string;
  highlights: string[];
}

export type BedrockPackKind = 'resource' | 'behavior';
export type BedrockPackVersion = [number, number, number];
export type BedrockPackDependency =
  | { type: 'pack'; uuid: string; version: BedrockPackVersion }
  | { type: 'module'; moduleName: string; version: string };

export interface ManagedBedrockPack {
  uuid: string;
  worldId: string;
  name: string;
  description: string;
  kind: BedrockPackKind;
  version: BedrockPackVersion;
  sizeBytes: number;
  dependencies: BedrockPackDependency[];
  active: boolean;
}

export type SnapshotReason = 'manual' | 'scheduled' | 'before-deploy' | 'before-restore' | 'before-stop';

export interface WorldSnapshot {
  id: string;
  worldId: string;
  worldName: string;
  createdAt: string;
  reason: SnapshotReason;
  sizeBytes: number;
  checksumShort: string;
}

export interface SnapshotSettings {
  enabled: boolean;
  intervalHours: number;
  retentionPerWorld: number;
  maxStorageBytes: number;
  backupBeforeStop: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
}

export interface ExternalBedrockProbeInfo {
  online: boolean;
  version: string | null;
  protocol: number | null;
  onlinePlayers: number | null;
  maxPlayers: number | null;
  motd: string | null;
}

export interface NetworkProbeResult {
  status: 'reachable' | 'unreachable' | 'server-stopped' | 'unconfigured';
  source: 'tunnel' | 'local' | 'external' | null;
  target: string | null;
  latencyMs: number | null;
  serverName: string | null;
  checkedAt: string;
  message: string;
  external?: ExternalBedrockProbeInfo | null;
}

export interface BedrockPlayerLookupResult {
  xuid: string;
  name: string | null;
  uuid: string | null;
  source: 'mc-api.io' | 'local-roster';
  cachedAt: string | null;
}

export interface ScheduledRestartSettings {
  enabled: boolean;
  time: string;
  timeZone: string;
  warningMinutes: number;
  nextRestartAt: string | null;
}

export interface RecoverySettings {
  restartAfterCrash: boolean;
  startAfterPanelRestart: boolean;
  maxAttempts: number;
  delaySeconds: number;
}

export interface RecoveryState {
  phase: 'idle' | 'waiting' | 'starting' | 'exhausted';
  attempts: number;
  lastError: string | null;
}

export interface MonitoringSettings {
  lowDiskGiB: number;
  highCpuPercent: number;
  highMemoryGiB: number;
}

export interface OperationAlert {
  id: string;
  severity: 'warning' | 'error';
  title: string;
  detail: string;
  since: string;
}

export interface ManagedPlayer {
  id: string;
  xuid: string;
  name: string;
  online: boolean;
  isOperator: boolean;
  pingMs: number | null;
  firstSeenAt: string;
  lastSeenAt: string;
  sessionStartedAt?: string | null;
  totalPlaytimeSeconds?: number;
}

export type PlayerQuickAction = 'gamemode' | 'heal' | 'clear-effects' | 'tp-player';

export type PlayerActionPayload =
  | { action: 'gamemode'; gamemode: GameMode | 'spectator' }
  | { action: 'heal' }
  | { action: 'clear-effects' }
  | { action: 'give-xp'; levels?: number }
  | { action: 'tp-spawn' }
  | { action: 'kill' }
  | { action: 'clear-inventory' }
  | { action: 'give'; item: string; amount?: number }
  | { action: 'tp-player'; targetName: string };

export type BanDurationPreset = '1h' | '24h' | '7d' | '30d' | 'permanent';

export interface AllowlistEntry {
  id: string;
  name: string;
  xuid: string;
  note: string;
  addedAt: string;
  addedBy: string;
}

export interface BanEntry {
  id: string;
  name: string;
  xuid: string;
  reason: string;
  createdAt: string;
  createdBy: string;
  expiresAt: string | null;
}

export type WelcomeDeliveryMode = 'private' | 'broadcast';

export interface WelcomeMessageSettings {
  enabled: boolean;
  message: string;
  delivery: WelcomeDeliveryMode;
}

export type BedrockGameruleKey =
  | 'keepinventory'
  | 'showcoordinates'
  | 'pvp'
  | 'mobgriefing'
  | 'dodaylightcycle'
  | 'doweathercycle'
  | 'dofiretick'
  | 'tntexplodes'
  | 'domobspawning'
  | 'naturalregeneration'
  | 'doimmediaterespawn';

export interface GamerulesSnapshot {
  rules: Record<BedrockGameruleKey, boolean>;
  overrides: Partial<Record<BedrockGameruleKey, boolean>>;
  overriddenKeys: BedrockGameruleKey[];
  updatedAt: string | null;
}

export interface DemoAccount {
  id: string;
  username: string;
  role: Exclude<PanelRole, 'owner'>;
  createdAt: string;
  note: string;
}

export type ActivityCategory =
  | 'lifecycle'
  | 'deploy'
  | 'worlds'
  | 'snapshots'
  | 'network'
  | 'security';

export interface ActivityEvent {
  id: string;
  timestamp: string;
  actor: string;
  role: PanelRole;
  category: ActivityCategory;
  action: string;
  summary: string;
  details: Record<string, string | number | boolean>;
}

export interface PanelNotification {
  id: string;
  tone: 'info' | 'warning' | 'success' | 'error';
  title: string;
  detail: string;
  timestamp: string;
  read: boolean;
  targetTab?: PanelTabId;
}

export interface PanelPreferences {
  autoScrollConsole: boolean;
  compactDensity: boolean;
  showMetricSeconds: boolean;
  ambientGlow: boolean;
  sidebarCollapsed: boolean;
}

export interface PanelToast {
  id: number;
  tone: 'success' | 'warning' | 'error' | 'info';
  title: string;
  description: string;
}
