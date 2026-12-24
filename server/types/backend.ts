export type GameMode = 'survival' | 'creative' | 'adventure';
export type Difficulty = 'peaceful' | 'easy' | 'normal' | 'hard';

export type VersionChannel = 'stable' | 'preview';

export interface VersionEntry {
  /** Exact Bedrock Dedicated Server build identifier. */
  version: string;
  /** Matching Bedrock client version shown in the release history. */
  clientVersion: string;
  channel: VersionChannel;
  label: string;
  downloadUrl: string;
  releaseDate: string | null;
}

export type WorldSource = 'created' | 'imported' | 'legacy';
export type WorldAvailability = 'ready' | 'pending' | 'missing' | 'unassigned' | 'unsafe';

export interface ManagedWorld {
  id: string;
  /** Friendly name shown in the manager; never used as a filesystem path. */
  name: string;
  /** Private folder name beneath BEDROCK_SERVER_DIR/worlds. */
  folder: string;
  /** Exact BDS build assigned to this world, null until an operator assigns it. */
  version: string | null;
  /** Configured generation seed; null means unknown (for imported/legacy worlds). */
  seed: string | null;
  configuration: DeployConfiguration | null;
  source: WorldSource;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  status: WorldAvailability;
  sizeBytes: number | null;
  lastModifiedAt: string | null;
}

export type WorldSelection =
  | { mode: 'existing'; id: string }
  | { mode: 'new'; name: string };

/** A complete, validated deployment request. Never contains a download URL. */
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
  /** Explicit operator confirmation of Mojang's EULA before automatic prompt handling. */
  eulaAccepted: boolean;
}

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
export type ScheduledRestartPhase = 'idle' | 'countdown' | 'restarting' | 'failed';
export interface ScheduledRestartSnapshot {
  enabled: boolean;
  time: string;
  timeZone: string;
  warningMinutes: number;
  nextRestartAt: string | null;
  phase: ScheduledRestartPhase;
  countdownSeconds: number | null;
  error: string | null;
}
export type ServerLifecycle = 'stopped' | 'stopping' | 'starting' | 'running' | 'failed';
export type TunnelProvider = 'portwarp' | 'localtonet' | 'playit';

/** Non-secret, restart-required settings editable only by an administrator. Null removes an override. */
export interface RuntimeSettingsPatch {
  provider?: TunnelProvider | null;
  restartEnabled?: boolean | null;
  restartTime?: string | null;
  restartTimeZone?: string | null;
  restartWarningMinutes?: number | null;
}
export interface RuntimeSettingsSnapshot {
  active: { [K in keyof Required<RuntimeSettingsPatch>]: NonNullable<Required<RuntimeSettingsPatch>[K]> };
  stored: { [K in keyof Required<RuntimeSettingsPatch>]: NonNullable<Required<RuntimeSettingsPatch>[K]> | null } | null;
  externallyConfigured: string[];
  /** Keys whose .env value changed since the dashboard override was saved. */
  conflicts: string[];
  editable: boolean;
  error: string | null;
}

export interface AdvancedBedrockPatch {
  tickDistance?: number;
  playerIdleTimeout?: number;
  compressionThreshold?: number;
  texturePackRequired?: boolean;
}
export interface AdvancedBedrockSnapshot {
  available: boolean;
  values: { [K in keyof Required<AdvancedBedrockPatch>]: Required<AdvancedBedrockPatch>[K] | null } | null;
  writable: Array<keyof AdvancedBedrockPatch>;
  issues: string[];
}
export type PortwarpLifecycle =
  | 'starting'
  | 'client_missing'
  | 'authentication_required'
  | 'awaiting_approval'
  | 'tunnel_missing'
  | 'tunnel_misconfigured'
  | 'connecting'
  | 'running'
  | 'failed';
export type PortwarpLoginPhase = 'idle' | 'starting' | 'waiting_for_approval' | 'authenticated' | 'failed';

/** Device code is exposed only to the authenticated dashboard and kept in memory. */
export interface PortwarpLoginSnapshot {
  phase: PortwarpLoginPhase;
  verificationUrl: string | null;
  userCode: string | null;
  error: string | null;
}

export interface PortwarpState {
  status: PortwarpLifecycle;
  address: string | null;
  error: string | null;
  tunnelName: string;
  localPort: number | null;
  publicPort: number | null;
  startedAt: string | null;
  addressDetectedAt: string | null;
}

export type LocaltonetLifecycle =
  | 'starting'
  | 'running'
  | 'address_not_detected'
  | 'configuration_missing'
  | 'failed'
  | 'exited';
export interface LocaltonetState {
  status: LocaltonetLifecycle;
  address: string | null;
  error: string | null;
  startedAt: string | null;
  addressDetectedAt: string | null;
}
export type PlayitLifecycle =
  | 'starting'
  | 'waiting_for_secret'
  | 'claim_pending'
  | 'running'
  | 'address_not_detected'
  | 'configuration_missing'
  | 'failed'
  | 'exited';

export type PlayitSetupPhase = 'starting' | 'waiting_for_secret' | 'claim_pending' | 'configured' | 'failed';

/** Ephemeral, authenticated dashboard data. The one-time claim URL is never persisted. */
export interface PlayitSetupSnapshot {
  phase: PlayitSetupPhase;
  claimUrl: string | null;
  error: string | null;
}

export interface PersistentPanelState {
  schemaVersion: 1;
  pipeline: {
    status: PipelineStatus;
    step: PipelineStep;
    error: string | null;
    updatedAt: string;
  };
  server: {
    status: ServerLifecycle;
    pid: number | null;
    startedAt: string | null;
    /** True when the operator expects Bedrock to return after a crash or panel restart. */
    desiredRunning: boolean;
    error: string | null;
    playersOnline: number | null;
    cpuPercent: number | null;
    memoryBytes: number | null;
    metricsUpdatedAt: string | null;
  };
  playit: {
    status: PlayitLifecycle;
    address: string | null;
    error: string | null;
    startedAt: string | null;
    addressDetectedAt: string | null;
  };
  portwarp: PortwarpState;
  localtonet: LocaltonetState;
  activeConfig: DeployConfiguration | null;
  verification: {
    eula: 'unverified' | 'prompt_accepted' | 'no_prompt_observed';
    operatorPersistence: 'unverified';
    /** Runtime authentication mode is not independently verified. */
    onlineMode: boolean | null;
  };
}

export type LogLevel = 'info' | 'warn' | 'error' | 'success' | 'exec';

export interface ConsoleLog {
  id: string;
  timestamp: string;
  tag: string;
  message: string;
  level: LogLevel;
}

export interface SystemCheck {
  ok: boolean;
  detail: string;
}

export interface SystemPreflight {
  checkedAt: string;
  platform: string;
  arch: string;
  nodeVersion: string;
  glibcVersion: string | null;
  glibc: SystemCheck;
  libcurl: SystemCheck;
  legacyOpenSsl: SystemCheck;
  memoryLimitBytes: number | null;
  memoryRequirementBytes: number;
  memoryWarning: boolean;
  diskFreeBytes: number | null;
  dataDiskFreeBytes: number | null;
  serverDiskFreeBytes: number | null;
  dataDiskRequiredBytes: number;
  serverDiskRequiredBytes: number;
  sharedDiskVolume: boolean | null;
  diskWarning: boolean;
  portwarpBinary: SystemCheck;
  localtonetBinary: SystemCheck;
  playitBinary: SystemCheck;
  playitCliBinary: SystemCheck;
  bedrockBinary: SystemCheck;
  deployReady: boolean;
  warnings: string[];
}

export type PanelRole = 'owner' | 'admin' | 'operator' | 'viewer';

export interface AuthStatus {
  configured: boolean;
  authenticated: boolean;
  role: PanelRole | null;
  username: string | null;
}

export interface PanelUserSummary {
  id: string;
  username: string;
  role: Exclude<PanelRole, 'owner'>;
  createdAt: string;
}

export interface ManagedPlayer {
  id: string;
  xuid: string | null;
  name: string;
  online: boolean;
  isOperator?: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  sessionStartedAt?: string | null;
  totalPlaytimeSeconds?: number;
}

export type BedrockPackKind = 'resource' | 'behavior';
export type BedrockPackVersion = [number, number, number];
export type BedrockPackDependency =
  | { type: 'pack'; uuid: string; version: BedrockPackVersion }
  | { type: 'module'; moduleName: string; version: string };

export interface ManagedBedrockPack {
  uuid: string;
  name: string;
  description: string;
  kind: BedrockPackKind;
  version: BedrockPackVersion;
  dependencies: BedrockPackDependency[];
  active: boolean;
}

export interface WorldBedrockPacksSnapshot {
  worldId: string;
  worldName: string;
  packs: ManagedBedrockPack[];
}

export type SnapshotReason = 'manual' | 'scheduled' | 'before-deploy' | 'before-restore' | 'before-stop';

export interface WorldSnapshot {
  id: string;
  worldId: string;
  worldName: string;
  createdAt: string;
  reason: SnapshotReason;
  sizeBytes: number;
}

export interface SnapshotSettings {
  enabled: boolean;
  intervalHours: number;
  retentionPerWorld: number;
  maxStorageBytes: number;
  backupBeforeStop: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastError: string | null;
}

export interface SnapshotManagerSnapshot {
  settings: SnapshotSettings;
  snapshots: WorldSnapshot[];
  storageUsedBytes: number;
  diskFreeBytes: number | null;
  diskWarning: boolean;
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

export interface RecoverySettings {
  restartAfterCrash: boolean;
  startAfterPanelRestart: boolean;
  maxAttempts: number;
  delaySeconds: number;
}

export interface RecoverySnapshot {
  settings: RecoverySettings;
  phase: 'idle' | 'waiting' | 'starting' | 'exhausted';
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  startupPending: boolean;
}

export interface MonitoringSettings {
  lowDiskBytes: number;
  highCpuPercent: number;
  highMemoryBytes: number;
}

export interface MonitoringSample {
  timestamp: string;
  cpuPercent: number | null;
  memoryBytes: number | null;
  playersOnline: number | null;
  dataDiskFreeBytes: number | null;
  serverDiskFreeBytes: number | null;
}

export interface OperationAlert {
  id: string;
  severity: 'warning' | 'error';
  title: string;
  detail: string;
  since: string;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  actor: string;
  role: PanelRole;
  action: string;
  detail: string;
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

export type PlayerQuickAction = 'gamemode' | 'heal' | 'clear-effects' | 'tp-player' | 'effect' | 'tp-coords';

export type PlayerWarningSeverity = 'warning' | 'strike';

export interface PlayerWarningRecord {
  id: string;
  caseNumber?: number;
  playerId: string;
  playerName: string;
  reason: string;
  severity: PlayerWarningSeverity;
  active: boolean;
  createdBy: string;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  notifiedInGame: boolean;
}

export interface PlayerStaffNote {
  id: string;
  playerId: string;
  playerName: string;
  content: string;
  author: string;
  createdAt: string;
  pinned: boolean;
}

export type PlayerLiveEventType =
  | 'join'
  | 'leave'
  | 'kick'
  | 'ban'
  | 'unban'
  | 'warning'
  | 'strike'
  | 'note'
  | 'op'
  | 'allowlist'
  | 'preset'
  | 'bulk'
  | 'whisper'
  | 'freeze'
  | 'unfreeze'
  | 'title'
  | 'announcement'
  | 'kit'
  | 'macro'
  | 'tag'
  | 'waypoint'
  | 'appeal'
  | 'server-action';

export interface PlayerLiveEvent {
  id: string;
  type: PlayerLiveEventType;
  playerId: string;
  playerName: string;
  summary: string;
  actor: string;
  timestamp: string;
  durationSeconds: number | null;
}

export interface PlayerSessionSegment {
  id: string;
  playerId: string;
  playerName: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
}

export type PlayerDimension = 'overworld' | 'nether' | 'the_end';

export interface PlayerWaypoint {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  dimension: PlayerDimension;
  isJail?: boolean;
}

export interface PlayerAnnouncementTemplate {
  id: string;
  label: string;
  mode: 'title' | 'actionbar' | 'chat';
  title: string;
  subtitle: string;
}

export interface PlayerKitItem {
  item: string;
  amount: number;
}

export interface PlayerKit {
  id: string;
  name: string;
  description: string;
  items: PlayerKitItem[];
}

export type PlayerMacroStepKind =
  | 'gamemode'
  | 'heal'
  | 'clear-effects'
  | 'effect'
  | 'tp-waypoint'
  | 'give-xp'
  | 'kit'
  | 'title';

export interface PlayerMacroStep {
  kind: PlayerMacroStepKind;
  value?: string;
  amount?: number;
  durationSeconds?: number;
  amplifier?: number;
  subtitle?: string;
}

export interface PlayerMacro {
  id: string;
  name: string;
  description: string;
  steps: PlayerMacroStep[];
}

export interface PlayerFrozenState {
  playerId: string;
  playerName: string;
  reason: string;
  frozenBy: string;
  frozenAt: string;
  previousGamemode: GameMode | 'spectator' | null;
  waypointId: string | null;
}

export type BanAppealStatus = 'open' | 'approved' | 'denied';

export interface PlayerBanAppeal {
  banId: string;
  playerName: string;
  status: BanAppealStatus;
  note: string;
  updatedBy: string;
  updatedAt: string;
}

export interface PlayerModerationPolicy {
  strikeThreshold: number;
  strikeExpiryDays: number;
  escalationAction: 'suggest-ban' | 'auto-freeze-note' | 'staff-alert';
  webhookEnabled: boolean;
  /** Stored server-side; masked when returned to non-admin roles. */
  webhookUrl: string;
  webhookEvents: {
    onJoinFlagged: boolean;
    onStrikeThreshold: boolean;
    onKick: boolean;
    onBan: boolean;
    onFreeze: boolean;
  };
}

export interface PlayerRecordsSnapshot {
  warnings: PlayerWarningRecord[];
  notes: PlayerStaffNote[];
  events: PlayerLiveEvent[];
  sessions: PlayerSessionSegment[];
  tags: Record<string, string[]>;
  frozen: PlayerFrozenState[];
  waypoints: PlayerWaypoint[];
  announcements: PlayerAnnouncementTemplate[];
  kits: PlayerKit[];
  macros: PlayerMacro[];
  appeals: Record<string, PlayerBanAppeal>;
  policy: PlayerModerationPolicy;
  nextCaseNumber: number;
}

export type LiveMapEntityCategory = 'hostile' | 'passive' | 'item' | 'vehicle' | 'projectile' | 'other';

export type LiveMapStructureType =
  | 'village'
  | 'stronghold'
  | 'fortress'
  | 'bastion'
  | 'monument'
  | 'temple'
  | 'mansion'
  | 'end_city'
  | 'trial_chamber'
  | 'ancient_city'
  | 'outpost'
  | 'portal'
  | 'base'
  | 'custom';

export interface LiveMapPlayerMarker {
  name: string;
  x: number;
  y: number;
  z: number;
  dimension: PlayerDimension;
  yaw: number;
  health: number | null;
  maxHealth: number | null;
  gamemode?: GameMode | 'spectator' | null;
  updatedAt: string;
}

export interface LiveMapEntityMarker {
  id: string;
  typeId: string;
  label: string;
  category: LiveMapEntityCategory;
  x: number;
  y: number;
  z: number;
  dimension: PlayerDimension;
  health: number | null;
  maxHealth: number | null;
  updatedAt: string;
}

export interface LiveMapStructureMarker {
  id: string;
  type: LiveMapStructureType;
  label: string;
  x: number;
  y: number | null;
  z: number;
  dimension: PlayerDimension;
  source: 'manual' | 'bridge';
  createdBy: string;
  createdAt: string;
}

export interface LiveMapBiomeCell {
  cx: number;
  cz: number;
  dimension: PlayerDimension;
  biome: string;
  color: string;
  updatedAt: string;
}

export interface LiveMapTerrainTile {
  cx: number;
  cz: number;
  dimension: PlayerDimension;
  biome: string;
  /** Grid resolution per 16x16 chunk: 4 = 4x4 (live bridge), 16 = 16x16 1:1 blocks (LevelDB scan). */
  res: number;
  /** Surface Y heights in row-major order (length = res * res). */
  heights: number[];
  /** Hex colors in row-major order (length = res * res). */
  colors: string[];
  source: 'bridge' | 'leveldb';
  updatedAt: string;
}

export interface LiveMapDeathMarker {
  id: string;
  playerName: string;
  x: number;
  y: number;
  z: number;
  dimension: PlayerDimension;
  diedAt: string;
}

export interface LiveMapTrailPoint {
  x: number;
  y: number;
  z: number;
  dimension: PlayerDimension;
  at: string;
}

export interface LiveMapLevelDbStatus {
  scannedAt: string | null;
  sourceLabel: string | null;
  chunkCount: number;
  dimensions: PlayerDimension[];
}

export type LiveMapGuiTriggerItem = 'compass' | 'recovery_compass' | 'clock' | 'none';

export interface LiveMapSettings {
  enabled: boolean;
  sampleRadius: number;
  maxEntities: number;
  hideBridgeLogs: boolean;
  seedPreviewEnabled: boolean;
  autoInstallOnNewWorlds: boolean;
  inGameGuiEnabled: boolean;
  guiTriggerItem: LiveMapGuiTriggerItem;
  guiGiveTriggerItemOnJoin: boolean;
}

export interface LiveMapPackStatus {
  worldFolder: string | null;
  installed: boolean;
  active: boolean;
  version: string | null;
  folderName: string;
}

export interface LiveMapSnapshot {
  bridgeConnected: boolean;
  lastPacketAt: string | null;
  packetCount: number;
  packVersion: string | null;
  worldFolder?: string | null;
  worldSeed?: string | null;
  worldSpawn?: { x: number; y: number; z: number } | null;
  players: LiveMapPlayerMarker[];
  entities: LiveMapEntityMarker[];
  structures: LiveMapStructureMarker[];
  biomeCells: LiveMapBiomeCell[];
  terrainTiles: LiveMapTerrainTile[];
  deaths: LiveMapDeathMarker[];
  playerTrails: Record<string, LiveMapTrailPoint[]>;
  levelDbScan: LiveMapLevelDbStatus;
  settings: LiveMapSettings;
}

