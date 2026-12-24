export type GameMode = 'survival' | 'creative' | 'adventure';
export type Difficulty = 'peaceful' | 'easy' | 'normal' | 'hard';
export type VersionChannel = 'stable' | 'preview';

export type PanelTabId =
  | 'overview'
  | 'deploy'
  | 'worlds'
  | 'players'
  | 'map'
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

export type PlayerQuickAction = 'gamemode' | 'heal' | 'clear-effects' | 'tp-player' | 'effect' | 'tp-coords';

export type PlayerEffectId =
  | 'speed'
  | 'night_vision'
  | 'haste'
  | 'resistance'
  | 'water_breathing'
  | 'invisibility'
  | 'jump_boost'
  | 'strength'
  | 'regeneration'
  | 'fire_resistance'
  | 'slow_falling'
  | 'slowness'
  | 'mining_fatigue';

export type PlayerActionPayload =
  | { action: 'gamemode'; gamemode: GameMode | 'spectator' }
  | { action: 'heal' }
  | { action: 'clear-effects' }
  | { action: 'effect'; effect: PlayerEffectId; durationSeconds?: number; amplifier?: number }
  | { action: 'give-xp'; levels?: number }
  | { action: 'tp-spawn' }
  | { action: 'tp-coords'; x: number; y: number; z: number }
  | { action: 'kill' }
  | { action: 'clear-inventory' }
  | { action: 'give'; item: string; amount?: number }
  | { action: 'tp-player'; targetName: string };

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

export interface PlayerUndoEntry {
  playerName: string;
  label: string;
  restorePayload: PlayerActionPayload;
  timestamp: string;
}

export type BulkPlayerActionType =
  | 'heal'
  | 'clear-effects'
  | 'gamemode'
  | 'tp-spawn'
  | 'tp-player'
  | 'whisper'
  | 'kick'
  | 'allowlist-add'
  | 'effect'
  | 'give-xp'
  | 'warn'
  | 'tag-add'
  | 'tag-remove'
  | 'kit'
  | 'title';

export interface BulkPlayerActionRequest {
  playerNames: string[];
  action: BulkPlayerActionType;
  gamemode?: GameMode | 'spectator';
  targetName?: string;
  message?: string;
  reason?: string;
  effect?: PlayerEffectId;
  durationSeconds?: number;
  amplifier?: number;
  levels?: number;
  tag?: string;
  kitId?: string;
  title?: string;
  subtitle?: string;
}

export interface BulkPlayerActionResult {
  action: BulkPlayerActionType;
  total: number;
  succeeded: string[];
  failed: Array<{ name: string; error: string }>;
}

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
  res: number;
  heights: number[];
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

