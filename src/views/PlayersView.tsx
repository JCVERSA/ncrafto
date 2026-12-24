import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Gift,
  Heart,
  LogIn,
  LogOut,
  MapPin,
  Megaphone,
  MessageSquare,
  Navigation,
  Pin,
  RotateCcw,
  Search,
  Send,
  Shield,
  ShieldCheck,
  ShieldOff,
  Snowflake,
  Sparkles,
  StickyNote,
  Tag,
  Terminal,
  Trash2,
  Undo2,
  UserCheck,
  UserMinus,
  Users,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { PanelSimulation } from '../state/usePanelSimulation.ts';
import type {
  BanDurationPreset,
  BulkPlayerActionType,
  GameMode,
  ManagedPlayer,
  PlayerEffectId,
  PlayerLiveEventType,
  PlayerWarningSeverity,
} from '../types/panel.ts';
import { PLAYER_EFFECT_PRESETS, PRESET_PLAYER_TAGS } from '../data/playerDefaults.ts';
import { formatCompactPlaytime, formatTimestamp } from '../state/panelSimulationCore.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import { AllowlistBanManager } from '../components/AllowlistBanManager.tsx';
import { BedrockAvatar } from '../components/BedrockAvatar.tsx';
import { NebulaEmptyState } from '../components/NebulaEmptyState.tsx';
import { PageHeader } from '../components/PageHeader.tsx';
import { getPlayerAvatarPalette } from '../components/PlayerRosterDrawer.tsx';
import { PlayerAnalyticsPanel } from '../components/players/PlayerAnalyticsPanel.tsx';
import { PlayerToolkitPanel } from '../components/players/PlayerToolkitPanel.tsx';
import { PlayerPolicyPanel } from '../components/players/PlayerPolicyPanel.tsx';

type WorkspaceTab = 'roster' | 'feed' | 'analytics' | 'toolkit' | 'allowlist' | 'bans' | 'policy';
type RosterFilter = 'all' | 'online' | 'operators' | 'flagged' | 'frozen' | 'offline' | 'inactive14' | 'inactive30';
type RosterSort = 'online' | 'recent' | 'playtime' | 'strikes' | 'name';
type InspectorTab = 'actions' | 'records' | 'access' | 'timeline';
type FeedFilter = 'all' | 'presence' | 'moderation' | 'notes' | 'presets';

const EFFECT_PRESETS = PLAYER_EFFECT_PRESETS;


const BAN_DURATIONS: Array<{ value: BanDurationPreset; label: string }> = [
  { value: '1h', label: '1 hour' },
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: 'permanent', label: 'Permanent' },
];

function pingPresentation(pingMs: number | null) {
  if (pingMs === null) return { color: 'text-[#A297BC]', barClass: 'bg-white/[0.12]', bars: 0 };
  if (pingMs < 40) return { color: 'text-[#9BE6B0]', barClass: 'bg-[#9BE6B0]', bars: 3 };
  if (pingMs < 80) return { color: 'text-[#FFB875]', barClass: 'bg-[#FFB875]', bars: 2 };
  return { color: 'text-[#FF8F92]', barClass: 'bg-[#FF8F92]', bars: 1 };
}

function PingMeter({ pingMs }: { pingMs: number | null }) {
  const info = pingPresentation(pingMs);
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums whitespace-nowrap">
      <span className="inline-flex h-2.5 items-end gap-[2px]" aria-hidden="true">
        {[1, 2, 3].map((step) => (
          <span
            key={step}
            className={`w-[2.5px] rounded-full ${step <= info.bars ? info.barClass : 'bg-white/[0.12]'}`}
            style={{ height: `${4 + step * 2}px` }}
          />
        ))}
      </span>
      <span className={info.color}>{pingMs === null ? '—' : `${pingMs} ms`}</span>
    </span>
  );
}

function eventPresentation(type: PlayerLiveEventType) {
  switch (type) {
    case 'join':
      return { label: 'Joined', color: 'text-[#9BE6B0]', icon: <LogIn size={13} aria-hidden="true" /> };
    case 'leave':
      return { label: 'Left', color: 'text-[#A297BC]', icon: <LogOut size={13} aria-hidden="true" /> };
    case 'kick':
      return { label: 'Kick', color: 'text-[#FFB875]', icon: <UserMinus size={13} aria-hidden="true" /> };
    case 'ban':
      return { label: 'Ban', color: 'text-[#FF8F92]', icon: <Ban size={13} aria-hidden="true" /> };
    case 'unban':
      return { label: 'Unban', color: 'text-[#9BE6B0]', icon: <UserCheck size={13} aria-hidden="true" /> };
    case 'strike':
      return { label: 'Strike', color: 'text-[#FF8F92]', icon: <AlertTriangle size={13} aria-hidden="true" /> };
    case 'warning':
      return { label: 'Warning', color: 'text-[#FFB875]', icon: <AlertTriangle size={13} aria-hidden="true" /> };
    case 'note':
      return { label: 'Note', color: 'text-[#A78BFA]', icon: <StickyNote size={13} aria-hidden="true" /> };
    case 'op':
      return { label: 'Role', color: 'text-[#A78BFA]', icon: <Shield size={13} aria-hidden="true" /> };
    case 'allowlist':
      return { label: 'Allowlist', color: 'text-[#69E5EA]', icon: <ShieldCheck size={13} aria-hidden="true" /> };
    case 'whisper':
      return { label: 'Whisper', color: 'text-[#69E5EA]', icon: <MessageSquare size={13} aria-hidden="true" /> };
    case 'bulk':
      return { label: 'Bulk', color: 'text-[#A78BFA]', icon: <Users size={13} aria-hidden="true" /> };
    case 'freeze':
      return { label: 'Frozen', color: 'text-[#69E5EA]', icon: <Snowflake size={13} aria-hidden="true" /> };
    case 'unfreeze':
      return { label: 'Released', color: 'text-[#9BE6B0]', icon: <CheckCircle2 size={13} aria-hidden="true" /> };
    case 'title':
      return { label: 'Title', color: 'text-[#FFB875]', icon: <Megaphone size={13} aria-hidden="true" /> };
    case 'announcement':
      return { label: 'Broadcast', color: 'text-[#FFB875]', icon: <Megaphone size={13} aria-hidden="true" /> };
    case 'kit':
      return { label: 'Kit', color: 'text-[#9BE6B0]', icon: <Gift size={13} aria-hidden="true" /> };
    case 'macro':
      return { label: 'Macro', color: 'text-[#A78BFA]', icon: <Workflow size={13} aria-hidden="true" /> };
    case 'tag':
      return { label: 'Tag', color: 'text-[#69E5EA]', icon: <Tag size={13} aria-hidden="true" /> };
    case 'waypoint':
      return { label: 'Waypoint', color: 'text-[#69E5EA]', icon: <MapPin size={13} aria-hidden="true" /> };
    case 'appeal':
      return { label: 'Appeal', color: 'text-[#FFB875]', icon: <ShieldCheck size={13} aria-hidden="true" /> };
    case 'server-action':
      return { label: 'Server', color: 'text-[#A78BFA]', icon: <Zap size={13} aria-hidden="true" /> };
    case 'preset':
    default:
      return { label: 'Preset', color: 'text-[#69E5EA]', icon: <Sparkles size={13} aria-hidden="true" /> };
  }
}

function matchesFeedFilter(type: PlayerLiveEventType, filter: FeedFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'presence') return type === 'join' || type === 'leave';
  if (filter === 'moderation') return type === 'kick' || type === 'ban' || type === 'unban' || type === 'warning' || type === 'strike' || type === 'op' || type === 'allowlist' || type === 'freeze' || type === 'unfreeze' || type === 'appeal';
  if (filter === 'notes') return type === 'note' || type === 'whisper' || type === 'title' || type === 'announcement';
  return type === 'preset' || type === 'bulk' || type === 'kit' || type === 'macro' || type === 'tag' || type === 'waypoint' || type === 'server-action';
}

function formatRelativeTime(iso: string, nowMs: number): string {
  const target = Date.parse(iso);
  if (Number.isNaN(target)) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - target) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function PlayersView({ sim }: { sim: PanelSimulation }) {
  const { reducedMotion } = useNebulaMotion();
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('roster');
  const [rosterFilter, setRosterFilter] = useState<RosterFilter>('all');
  const [rosterSort, setRosterSort] = useState<RosterSort>('online');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(() => sim.players[0]?.id ?? null);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('actions');
  const [selectedBulkIds, setSelectedBulkIds] = useState<Set<string>>(() => new Set());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Feed filters
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [feedQuery, setFeedQuery] = useState('');

  // Quick action forms
  const [whisperText, setWhisperText] = useState('');
  const [selectedEffect, setSelectedEffect] = useState<PlayerEffectId>('speed');
  const [effectDuration, setEffectDuration] = useState(120);
  const [effectAmplifier, setEffectAmplifier] = useState(1);
  const [tpTargetName, setTpTargetName] = useState('');
  const [tpX, setTpX] = useState('0');
  const [tpY, setTpY] = useState('64');
  const [tpZ, setTpZ] = useState('0');
  const [xpLevels, setXpLevels] = useState('10');
  const [giveItem, setGiveItem] = useState('cooked_beef');
  const [giveAmount, setGiveAmount] = useState('16');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmKick, setConfirmKick] = useState(false);
  const [confirmBanOpen, setConfirmBanOpen] = useState(false);
  const [banReason, setBanReason] = useState('');
  const [banDuration, setBanDuration] = useState<BanDurationPreset>('24h');

  // Warnings & Notes forms
  const [warnReason, setWarnReason] = useState('');
  const [warnSeverity, setWarnSeverity] = useState<PlayerWarningSeverity>('warning');
  const [warnNotify, setWarnNotify] = useState(true);
  const [noteContent, setNoteContent] = useState('');
  const [notePinned, setNotePinned] = useState(false);

  // Bulk toolbar state
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkWhisperText, setBulkWhisperText] = useState('');
  const [bulkWhisperOpen, setBulkWhisperOpen] = useState(false);
  const [bulkKickConfirm, setBulkKickConfirm] = useState(false);
  const [bulkGamemode, setBulkGamemode] = useState<GameMode | 'spectator'>('survival');
  const [bulkTpTarget, setBulkTpTarget] = useState('');
  const [bulkExtraMode, setBulkExtraMode] = useState<'none' | 'effect' | 'xp' | 'warn' | 'tag' | 'kit' | 'title'>('none');
  const [bulkEffect, setBulkEffect] = useState<PlayerEffectId>('speed');
  const [bulkXpLevels, setBulkXpLevels] = useState('5');
  const [bulkWarnReason, setBulkWarnReason] = useState('');
  const [bulkTagInput, setBulkTagInput] = useState('VIP');
  const [bulkKitId, setBulkKitId] = useState('');
  const [bulkTitleText, setBulkTitleText] = useState('');

  // Extended filters, broadcast bar, freeze, tags & title
  const [tagFilter, setTagFilter] = useState('');
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastMode, setBroadcastMode] = useState<'title' | 'actionbar' | 'chat'>('title');
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastSubtitle, setBroadcastSubtitle] = useState('');
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [freezeReason, setFreezeReason] = useState('');
  const [releaseToSpawn, setReleaseToSpawn] = useState(true);
  const [customTagInput, setCustomTagInput] = useState('');
  const [playerTitleMode, setPlayerTitleMode] = useState<'title' | 'actionbar'>('title');
  const [playerTitleText, setPlayerTitleText] = useState('');
  const [playerSubtitleText, setPlayerSubtitleText] = useState('');

  const canOperate = sim.capabilities.canOperate;
  const canAdmin = sim.capabilities.canAdmin;
  const serverRunning = sim.serverStatus === 'running';
  const activeWorldName = sim.activeWorld?.name ?? sim.activeConfig.levelName;
  const strikeThreshold = sim.playerRecords.policy.strikeThreshold;
  const strikeExpiryDays = sim.playerRecords.policy.strikeExpiryDays;

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // Honor global quick-jump focus requests (e.g. from Command Palette or Bans tab)
  useEffect(() => {
    if (!sim.focusedPlayerName) return;
    const targetName = sim.focusedPlayerName.toLowerCase();
    const match = sim.players.find((p) => p.name.toLowerCase() === targetName);
    if (match) {
      setSelectedId(match.id);
      setWorkspaceTab('roster');
      setMobileInspectorOpen(true);
    }
    sim.clearFocusedPlayer();
  }, [sim, sim.focusedPlayerName, sim.players]);

  // Build lookup maps for warnings/strikes/notes/allowlist/bans/frozen per player (honoring strike expiry policy)
  const strikeCountsByPlayer = useMemo(() => {
    const counts = new Map<string, { activeStrikes: number; activeWarnings: number; total: number }>();
    const expiryCutoff = strikeExpiryDays > 0 ? nowMs - strikeExpiryDays * 86_400_000 : 0;
    for (const w of sim.playerRecords.warnings) {
      const key = w.playerName.toLowerCase();
      const entry = counts.get(key) ?? { activeStrikes: 0, activeWarnings: 0, total: 0 };
      entry.total += 1;
      const createdMs = Date.parse(w.createdAt);
      const expired = expiryCutoff > 0 && !Number.isNaN(createdMs) && createdMs < expiryCutoff;
      if (w.active && !expired) {
        if (w.severity === 'strike') entry.activeStrikes += 1;
        else entry.activeWarnings += 1;
      }
      counts.set(key, entry);
    }
    return counts;
  }, [nowMs, sim.playerRecords.warnings, strikeExpiryDays]);

  const frozenByName = useMemo(() => {
    const map = new Map<string, (typeof sim.playerRecords.frozen)[number]>();
    for (const item of sim.playerRecords.frozen) {
      map.set(item.playerName.toLowerCase(), item);
    }
    return map;
  }, [sim.playerRecords.frozen]);

  const allAvailableTags = useMemo(() => {
    const set = new Set<string>(PRESET_PLAYER_TAGS);
    for (const tags of Object.values(sim.playerRecords.tags)) {
      for (const tag of tags) set.add(tag);
    }
    return [...set];
  }, [sim.playerRecords.tags]);

  const noteCountsByPlayer = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of sim.playerRecords.notes) {
      const key = n.playerName.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [sim.playerRecords.notes]);

  const allowlistByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of sim.allowlistEntries) {
      map.set(entry.name.toLowerCase(), entry.id);
    }
    return map;
  }, [sim.allowlistEntries]);

  const banByName = useMemo(() => {
    const map = new Map<string, (typeof sim.banEntries)[number]>();
    for (const ban of sim.banEntries) {
      map.set(ban.name.toLowerCase(), ban);
    }
    return map;
  }, [sim.banEntries]);

  const onlinePlayers = useMemo(
    () => (serverRunning ? sim.players.filter((p) => p.online) : []),
    [serverRunning, sim.players],
  );

  const effectiveOnlineCount = serverRunning
    ? Math.max(onlinePlayers.length, sim.onlinePlayersCount ?? 0)
    : 0;

  const avgPing = useMemo(() => {
    const withPing = onlinePlayers.filter((p) => typeof p.pingMs === 'number');
    if (withPing.length === 0) return null;
    return Math.round(withPing.reduce((sum, p) => sum + (p.pingMs ?? 0), 0) / withPing.length);
  }, [onlinePlayers]);

  const flaggedCount = useMemo(() => {
    let count = 0;
    for (const p of sim.players) {
      const info = strikeCountsByPlayer.get(p.name.toLowerCase());
      if (info && (info.activeStrikes > 0 || info.activeWarnings > 0)) count += 1;
    }
    return count;
  }, [sim.players, strikeCountsByPlayer]);

  const filteredPlayers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = sim.players.filter((player) => {
      const isOnline = serverRunning && player.online;
      const key = player.name.toLowerCase();
      const flags = strikeCountsByPlayer.get(key);
      const isFlagged = Boolean(flags && (flags.activeStrikes > 0 || flags.activeWarnings > 0));
      const isFrozen = frozenByName.has(key);
      const tags = sim.playerRecords.tags[key] ?? [];
      const lastMs = Date.parse(player.lastSeenAt);
      const inactiveDays = !isOnline && !Number.isNaN(lastMs) ? (nowMs - lastMs) / 86_400_000 : 0;

      if (rosterFilter === 'online' && !isOnline) return false;
      if (rosterFilter === 'operators' && !player.isOperator) return false;
      if (rosterFilter === 'flagged' && !isFlagged) return false;
      if (rosterFilter === 'frozen' && !isFrozen) return false;
      if (rosterFilter === 'offline' && isOnline) return false;
      if (rosterFilter === 'inactive14' && inactiveDays < 14) return false;
      if (rosterFilter === 'inactive30' && inactiveDays < 30) return false;
      if (tagFilter && !tags.some((t) => t.toLowerCase() === tagFilter.toLowerCase())) return false;
      if (!q) return true;
      return (
        key.includes(q)
        || player.xuid.toLowerCase().includes(q)
        || tags.some((t) => t.toLowerCase().includes(q))
      );
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      const aOnline = Number(serverRunning && a.online);
      const bOnline = Number(serverRunning && b.online);
      if (rosterSort === 'name') return a.name.localeCompare(b.name);
      if (rosterSort === 'playtime') return (b.totalPlaytimeSeconds ?? 0) - (a.totalPlaytimeSeconds ?? 0);
      if (rosterSort === 'strikes') {
        const sa = strikeCountsByPlayer.get(a.name.toLowerCase())?.activeStrikes ?? 0;
        const sb = strikeCountsByPlayer.get(b.name.toLowerCase())?.activeStrikes ?? 0;
        return sb - sa || a.name.localeCompare(b.name);
      }
      if (rosterSort === 'recent') return Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt);
      return bOnline - aOnline || Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt) || a.name.localeCompare(b.name);
    });
    return sorted;
  }, [frozenByName, nowMs, rosterFilter, rosterSort, searchQuery, serverRunning, sim.playerRecords.tags, sim.players, strikeCountsByPlayer, tagFilter]);

  // Keep selected player valid
  useEffect(() => {
    if (selectedId && sim.players.some((p) => p.id === selectedId)) return;
    setSelectedId(filteredPlayers[0]?.id ?? sim.players[0]?.id ?? null);
  }, [filteredPlayers, selectedId, sim.players]);

  const selectedPlayer: ManagedPlayer | null = useMemo(
    () => sim.players.find((p) => p.id === selectedId) ?? null,
    [selectedId, sim.players],
  );

  // Reset per-player transient inputs when switching player
  useEffect(() => {
    setConfirmKick(false);
    setConfirmBanOpen(false);
    setBanReason('');
    setWhisperText('');
    setWarnReason('');
    setNoteContent('');
    setTpTargetName('');
  }, [selectedId]);

  // Keep bulk selection valid if roster changes
  useEffect(() => {
    setSelectedBulkIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(sim.players.map((p) => p.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [sim.players]);

  const selectedPlayersForBulk = useMemo(
    () => sim.players.filter((p) => selectedBulkIds.has(p.id)),
    [selectedBulkIds, sim.players],
  );

  const selectedPlayerWarnings = useMemo(() => {
    if (!selectedPlayer) return [];
    const needle = selectedPlayer.name.toLowerCase();
    return sim.playerRecords.warnings.filter(
      (w) => w.playerId === selectedPlayer.id || w.playerName.toLowerCase() === needle,
    );
  }, [selectedPlayer, sim.playerRecords.warnings]);

  const selectedPlayerNotes = useMemo(() => {
    if (!selectedPlayer) return [];
    const needle = selectedPlayer.name.toLowerCase();
    return [...sim.playerRecords.notes]
      .filter((n) => n.playerId === selectedPlayer.id || n.playerName.toLowerCase() === needle)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [selectedPlayer, sim.playerRecords.notes]);

  const selectedPlayerEvents = useMemo(() => {
    if (!selectedPlayer) return [];
    const needle = selectedPlayer.name.toLowerCase();
    return sim.playerRecords.events.filter(
      (ev) => ev.playerId === selectedPlayer.id || ev.playerName.toLowerCase() === needle,
    );
  }, [selectedPlayer, sim.playerRecords.events]);

  const selectedPlayerSessions = useMemo(() => {
    if (!selectedPlayer) return [];
    const needle = selectedPlayer.name.toLowerCase();
    return sim.playerRecords.sessions
      .filter((s) => s.playerId === selectedPlayer.id || s.playerName.toLowerCase() === needle)
      .slice(0, 6);
  }, [selectedPlayer, sim.playerRecords.sessions]);

  const selectedKey = selectedPlayer?.name.toLowerCase() ?? '';
  const selectedFlags = selectedPlayer ? strikeCountsByPlayer.get(selectedKey) : undefined;
  const selectedAllowlistId = selectedPlayer ? allowlistByName.get(selectedKey) : undefined;
  const selectedBan = selectedPlayer ? banByName.get(selectedKey) : undefined;
  const selectedFrozen = selectedPlayer ? frozenByName.get(selectedKey) : undefined;
  const selectedTags = selectedPlayer ? (sim.playerRecords.tags[selectedKey] ?? []) : [];
  const selectedUndo = selectedPlayer ? sim.playerUndoByName[selectedKey] : undefined;
  const selectedIsOnline = Boolean(selectedPlayer && serverRunning && selectedPlayer.online);

  const handleJumpToPlayerName = (playerName: string) => {
    const match = sim.players.find((p) => p.name.toLowerCase() === playerName.toLowerCase());
    if (!match) return;
    setSelectedId(match.id);
    setWorkspaceTab('roster');
    setMobileInspectorOpen(true);
  };

  const otherOnlinePlayers = useMemo(
    () => (selectedPlayer ? onlinePlayers.filter((p) => p.id !== selectedPlayer.id) : onlinePlayers),
    [onlinePlayers, selectedPlayer],
  );

  const filteredFeedEvents = useMemo(() => {
    const q = feedQuery.trim().toLowerCase();
    return sim.playerRecords.events.filter((ev) => {
      if (!matchesFeedFilter(ev.type, feedFilter)) return false;
      if (!q) return true;
      return (
        ev.playerName.toLowerCase().includes(q)
        || ev.summary.toLowerCase().includes(q)
        || ev.actor.toLowerCase().includes(q)
        || ev.type.toLowerCase().includes(q)
      );
    });
  }, [feedFilter, feedQuery, sim.playerRecords.events]);

  const handleCopy = async (value: string, key: string, label: string) => {
    await sim.copyText(value, label);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
  };

  const handleToggleBulkId = (id: string) => {
    setSelectedBulkIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAllOnline = () => {
    const ids = onlinePlayers.map((p) => p.id);
    if (ids.length === 0) return;
    setSelectedBulkIds(new Set(ids));
  };

  const handleRunBulk = async (
    action: BulkPlayerActionType,
    extra?: {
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
    },
  ) => {
    if (selectedPlayersForBulk.length === 0) return;
    setBulkBusy(true);
    try {
      const result = await sim.runBulkPlayerAction({
        playerNames: selectedPlayersForBulk.map((p) => p.name),
        action,
        ...extra,
      });
      if (result) {
        if (action === 'whisper') {
          setBulkWhisperText('');
          setBulkWhisperOpen(false);
        }
        if (action === 'kick') {
          setBulkKickConfirm(false);
          setSelectedBulkIds(new Set());
        }
        if (action === 'warn') setBulkWarnReason('');
        if (action === 'title') setBulkTitleText('');
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const handleQuickAction = async (
    label: string,
    payload: Parameters<typeof sim.runPlayerAction>[1],
  ) => {
    if (!selectedPlayer) return;
    setBusyAction(label);
    try {
      await sim.runPlayerAction(selectedPlayer.id, payload);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitWarning = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedPlayer || !warnReason.trim()) return;
    const res = await sim.issuePlayerWarning({
      playerId: selectedPlayer.id,
      playerName: selectedPlayer.name,
      reason: warnReason,
      severity: warnSeverity,
      notifyInGame: warnNotify,
    });
    if (res.ok) setWarnReason('');
  };

  const handleSubmitNote = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedPlayer || !noteContent.trim()) return;
    const res = await sim.addPlayerNote({
      playerId: selectedPlayer.id,
      playerName: selectedPlayer.name,
      content: noteContent,
      pinned: notePinned,
    });
    if (res.ok) {
      setNoteContent('');
      setNotePinned(false);
    }
  };

  const handleConfirmBan = (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedPlayer) return;
    const result = sim.banPlayer({
      name: selectedPlayer.name,
      xuid: selectedPlayer.xuid,
      reason: banReason.trim() || 'Violated server rules',
      duration: banDuration,
    });
    if (result.ok) {
      setConfirmBanOpen(false);
      setBanReason('');
    }
  };

  const currentSessionDuration = useMemo(() => {
    if (!selectedPlayer || !selectedIsOnline || !selectedPlayer.sessionStartedAt) return null;
    const started = Date.parse(selectedPlayer.sessionStartedAt);
    if (Number.isNaN(started)) return null;
    return Math.max(0, Math.floor((nowMs - started) / 1000));
  }, [nowMs, selectedIsOnline, selectedPlayer]);

  const maxSessionBarSeconds = useMemo(() => {
    const vals = selectedPlayerSessions.map((s) => s.durationSeconds);
    if (currentSessionDuration !== null) vals.push(currentSessionDuration);
    return Math.max(600, ...vals);
  }, [currentSessionDuration, selectedPlayerSessions]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Player Manager"
        description={`Live presence, moderation history, bulk commands, and access rules for ${activeWorldName}.`}
        meta={
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#A297BC]">
            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
              {sim.backendConnected && (
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    sim.consoleConnected === 'connected'
                      ? 'bg-[#9BE6B0]'
                      : sim.consoleConnected === 'reconnecting'
                        ? 'bg-[#FFB875]'
                        : 'bg-[#FF8F92]'
                  }`}
                  aria-hidden="true"
                />
              )}
              <span className={effectiveOnlineCount > 0 ? 'text-[#9BE6B0]' : 'text-[#A297BC]'}>
                {effectiveOnlineCount}/{sim.activeConfig.maxPlayers} online
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{avgPing !== null ? `${avgPing} ms avg` : 'No latency'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{sim.players.filter((p) => p.isOperator).length} ops</span>
            <span aria-hidden="true">·</span>
            <span className={`font-mono tabular-nums ${flaggedCount > 0 ? 'text-[#FFB875]' : ''}`}>
              {flaggedCount} flagged
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{sim.allowlistEntries.length} allowlisted</span>
            <span aria-hidden="true">·</span>
            <span className={`font-mono tabular-nums ${sim.banEntries.length > 0 ? 'text-[#FF8F92]' : ''}`}>
              {sim.banEntries.length} banned
            </span>
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canOperate && (
              <button
                type="button"
                onClick={() => setBroadcastOpen((v) => !v)}
                className="nether-btn nether-btn--quiet h-9 px-3 text-xs whitespace-nowrap"
              >
                <Megaphone size={13} className="text-[#FFB875]" aria-hidden="true" />
                <span>Broadcast</span>
              </button>
            )}
            {canAdmin && (
              <button
                type="button"
                onClick={() => void sim.exportPlayerRecords('csv')}
                className="nether-btn nether-btn--quiet h-9 px-3 text-xs whitespace-nowrap"
              >
                <Download size={13} aria-hidden="true" />
                <span>Export CSV</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => sim.setActiveTab('console')}
              className="nether-btn nether-btn--quiet h-9 px-3 text-xs whitespace-nowrap"
            >
              <Terminal size={13} aria-hidden="true" />
              <span>Console</span>
            </button>
          </div>
        }
      />

      {/* Quick Server-Wide Actions Strip */}
      {canOperate && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#15111F] px-4 py-2.5 ring-1 ring-white/[0.06]">
          <span className="text-[11px] font-medium text-[#A297BC]">Server-wide quick actions</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'heal-all', label: 'Heal All', tone: 'text-[#9BE6B0]' },
                { id: 'tp-all-spawn', label: 'All → Spawn', tone: 'text-[#69E5EA]' },
                { id: 'clear-ground-items', label: 'Clear Ground Items', tone: 'text-[#FFB875]' },
                { id: 'slow-lobby', label: 'Slow Lobby (30s)', tone: 'text-[#A78BFA]' },
                { id: 'clear-all-effects', label: 'Clear Effects', tone: 'text-[#F3EEFC]' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                disabled={!serverRunning}
                onClick={() => void sim.runServerQuickAction(btn.id)}
                className={`h-8 rounded-lg bg-[#1C1728] px-2.5 text-[11px] font-medium ${btn.tone} ring-1 ring-white/[0.06] hover:bg-[#241A35] disabled:opacity-40 whitespace-nowrap transition-colors`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Collapsible Broadcast / Title Bar */}
      <AnimatePresence>
        {broadcastOpen && canOperate && (
          <motion.form
            initial={reducedMotion ? false : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: -6 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (!broadcastTitle.trim()) return;
              void sim.sendPlayerMessage({
                target: '@a',
                mode: broadcastMode,
                title: broadcastTitle,
                subtitle: broadcastSubtitle,
              }).then((ok) => {
                if (ok) {
                  setBroadcastTitle('');
                  setBroadcastSubtitle('');
                }
              });
            }}
            className="nc-surface rounded-2xl p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F3EEFC]">
                <Megaphone size={14} className="text-[#FFB875]" aria-hidden="true" />
                <span>Send Server Broadcast (@a)</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {sim.playerRecords.announcements.slice(0, 4).map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setBroadcastMode(tpl.mode);
                      setBroadcastTitle(tpl.title);
                      setBroadcastSubtitle(tpl.subtitle);
                    }}
                    className="rounded-lg bg-[#1C1728] px-2 py-1 text-[11px] text-[#B8AED0] hover:text-[#F3EEFC]"
                  >
                    {tpl.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setBroadcastOpen(false)}
                  aria-label="Close broadcast bar"
                  className="ml-1 text-[#A297BC] hover:text-[#F3EEFC]"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={broadcastMode}
                onChange={(e) => setBroadcastMode(e.target.value as 'title' | 'actionbar' | 'chat')}
                aria-label="Broadcast delivery mode"
                className="h-9 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              >
                <option value="title">Title</option>
                <option value="actionbar">Actionbar</option>
                <option value="chat">Chat</option>
              </select>
              <input
                type="text"
                value={broadcastTitle}
                onChange={(e) => setBroadcastTitle(e.target.value)}
                placeholder="Headline or message…"
                className="h-9 min-w-[200px] flex-1 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              />
              {broadcastMode === 'title' && (
                <input
                  type="text"
                  value={broadcastSubtitle}
                  onChange={(e) => setBroadcastSubtitle(e.target.value)}
                  placeholder="Optional subtitle…"
                  className="h-9 min-w-[180px] flex-1 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                />
              )}
              <button
                type="submit"
                disabled={!serverRunning || !broadcastTitle.trim()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#7C3AED] px-4 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-45"
              >
                <Send size={13} />
                <span>Send to All</span>
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Top segmented workspace switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Player Manager sections"
          className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-[#15111F] p-1 ring-1 ring-white/[0.06]"
        >
          {(
            [
              { id: 'roster', label: 'Live Roster', count: sim.players.length },
              { id: 'feed', label: 'Live Feed', count: sim.playerRecords.events.length },
              { id: 'analytics', label: 'Analytics' },
              { id: 'toolkit', label: 'Toolkit', count: sim.playerRecords.kits.length + sim.playerRecords.waypoints.length },
              { id: 'allowlist', label: 'Allowlist', count: sim.allowlistEntries.length },
              { id: 'bans', label: 'Bans', count: sim.banEntries.length },
              { id: 'policy', label: 'Policy' },
            ] as Array<{ id: WorkspaceTab; label: string; count?: number }>
          ).map((item) => {
            const active = workspaceTab === item.id;
            return (
              <button
                key={item.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setWorkspaceTab(item.id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#241A35] text-[#F3EEFC] ring-1 ring-[#A78BFA]/30'
                    : 'text-[#B8AED0] hover:text-[#F3EEFC]'
                }`}
              >
                <span>{item.label}</span>
                {typeof item.count === 'number' && (
                  <span className="font-mono text-[11px] text-[#A297BC] tabular-nums">{item.count}</span>
                )}
              </button>
            );
          })}
        </div>

        <p className="font-mono text-[11px] text-[#A297BC] tabular-nums">
          {sim.backendConnected
            ? sim.consoleConnected === 'connected'
              ? 'Live WebSocket stream active'
              : sim.consoleConnected === 'reconnecting'
                ? 'Reconnecting live stream…'
                : 'Stream paused'
            : 'Demo mode · simulated live updates'}
        </p>
      </div>

      {/* Section: Live Roster (Split View) */}
      {workspaceTab === 'roster' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
          {/* Left Pane: Filterable & selectable roster */}
          <section
            aria-label="Player roster list"
            className={`nc-surface--secondary flex flex-col overflow-hidden rounded-2xl lg:col-span-5 ${
              mobileInspectorOpen ? 'hidden lg:flex' : 'flex'
            }`}
          >
            {/* Search & filters */}
            <div className="space-y-3 border-b border-white/[0.06] p-4">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#A297BC]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Search gamertag or XUID…"
                    aria-label="Search players"
                    className="h-9 w-full rounded-xl bg-[#08060E] pl-9 pr-3 text-xs text-[#F3EEFC] placeholder:text-[#A297BC]/70 ring-1 ring-white/[0.08] focus:outline-none focus:ring-[#A78BFA]/50"
                  />
                </div>
                <select
                  value={rosterSort}
                  onChange={(event) => setRosterSort(event.target.value as RosterSort)}
                  aria-label="Sort players"
                  className="h-9 rounded-xl bg-[#08060E] px-2.5 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08] focus:outline-none focus:ring-[#A78BFA]/50"
                >
                  <option value="online">Online first</option>
                  <option value="recent">Recent</option>
                  <option value="playtime">Playtime</option>
                  <option value="strikes">Strikes</option>
                  <option value="name">Name</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'online', label: 'Online' },
                      { id: 'operators', label: 'Ops' },
                      { id: 'flagged', label: 'Flagged' },
                      { id: 'frozen', label: 'Frozen' },
                      { id: 'offline', label: 'Offline' },
                      { id: 'inactive14', label: '14d+' },
                      { id: 'inactive30', label: '30d+' },
                    ] as const
                  ).map((chip) => {
                    const active = rosterFilter === chip.id;
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => setRosterFilter(chip.id)}
                        className={`rounded-lg px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                          active
                            ? 'bg-[#241A35] text-[#F3EEFC] ring-1 ring-[#A78BFA]/35'
                            : 'text-[#A297BC] hover:bg-white/[0.04] hover:text-[#F3EEFC]'
                        }`}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>

                <select
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                  aria-label="Filter by player tag"
                  className="h-7 rounded-lg bg-[#08060E] px-2 text-[11px] text-[#F3EEFC] ring-1 ring-white/[0.08]"
                >
                  <option value="">All tags</option>
                  {allAvailableTags.map((tag) => (
                    <option key={tag} value={tag}>{tag}</option>
                  ))}
                </select>

                {canOperate && (
                  <div className="flex items-center gap-2 text-[11px]">
                    {selectedBulkIds.size > 0 ? (
                      <button
                        type="button"
                        onClick={() => setSelectedBulkIds(new Set())}
                        className="text-[#A297BC] hover:text-[#F3EEFC] whitespace-nowrap"
                      >
                        Clear ({selectedBulkIds.size})
                      </button>
                    ) : onlinePlayers.length > 0 ? (
                      <button
                        type="button"
                        onClick={handleSelectAllOnline}
                        className="text-[#A78BFA] hover:text-[#F3EEFC] whitespace-nowrap"
                      >
                        Select online
                      </button>
                    ) : null}
                  </div>
                )}
              </div>
            </div>

            {/* Player list */}
            <div className="divide-y divide-white/[0.05] overflow-y-auto lg:max-h-[600px]">
              {filteredPlayers.length === 0 ? (
                <div className="p-6">
                  <NebulaEmptyState
                    motif="search"
                    compact
                    title={sim.players.length === 0 ? 'No players recorded yet' : 'No matching players'}
                    description={
                      sim.players.length === 0
                        ? 'Players will appear here automatically as soon as they join your Bedrock server.'
                        : 'Try clearing your search or switching to a different roster filter.'
                    }
                    actionLabel={searchQuery || rosterFilter !== 'all' ? 'Reset filters' : undefined}
                    onAction={
                      searchQuery || rosterFilter !== 'all'
                        ? () => {
                            setSearchQuery('');
                            setRosterFilter('all');
                          }
                        : undefined
                    }
                  />
                </div>
              ) : (
                filteredPlayers.map((player) => {
                  const isOnline = serverRunning && player.online;
                  const isSelected = selectedPlayer?.id === player.id;
                  const isChecked = selectedBulkIds.has(player.id);
                  const palette = getPlayerAvatarPalette(player.name);
                  const pKey = player.name.toLowerCase();
                  const flags = strikeCountsByPlayer.get(pKey);
                  const activeStrikes = flags?.activeStrikes ?? 0;
                  const noteCount = noteCountsByPlayer.get(pKey) ?? 0;
                  const isBanned = banByName.has(pKey);
                  const isFrozen = frozenByName.has(pKey);
                  const tags = sim.playerRecords.tags[pKey] ?? [];
                  const trustBadge = isFrozen
                    ? { label: 'Frozen', color: 'text-[#69E5EA]' }
                    : activeStrikes >= strikeThreshold
                      ? { label: 'Flagged', color: 'text-[#FF8F92]' }
                      : tags.some((t) => t.toLowerCase() === 'watchlist')
                        ? { label: 'Watched', color: 'text-[#FFB875]' }
                        : Date.now() - Date.parse(player.firstSeenAt) < 7 * 86_400_000
                          ? { label: 'New', color: 'text-[#69E5EA]' }
                          : (player.totalPlaytimeSeconds ?? 0) >= 10_800
                            ? { label: 'Regular', color: 'text-[#9BE6B0]' }
                            : null;

                  return (
                    <div
                      key={player.id}
                      className={`group flex items-center gap-3 px-4 py-3 transition-colors ${
                        isSelected
                          ? 'bg-[#241A35]/85'
                          : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      {canOperate && (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleBulkId(player.id)}
                          aria-label={`Select ${player.name} for bulk actions`}
                          className="h-4 w-4 shrink-0 cursor-pointer rounded border-white/20 bg-[#08060E] accent-[#A78BFA]"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(player.id);
                          setMobileInspectorOpen(true);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <BedrockAvatar
                          name={player.name}
                          avatarKey={player.id}
                          backendConnected={sim.backendConnected}
                          style="face"
                          sizeClass={`h-9 w-9 shrink-0 ${isOnline ? '' : 'opacity-65'}`}
                          pixelSize={48}
                          roundedClass="rounded-[10px]"
                          fallbackClassName={`${palette.bg} font-mono text-[11px] font-bold`}
                          badge={
                            player.isOperator ? (
                              <span className="absolute -bottom-0.5 -right-0.5 grid h-3.5 w-3.5 place-items-center rounded bg-[#2C2140] text-[#A78BFA] ring-1 ring-[#08060E]">
                                <Shield size={8} />
                              </span>
                            ) : null
                          }
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold text-[#F3EEFC]">
                              {player.name}
                            </span>
                            {isOnline ? (
                              <PingMeter pingMs={player.pingMs} />
                            ) : (
                              <span className="font-mono text-[11px] text-[#A297BC] whitespace-nowrap">
                                Offline
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#A297BC]">
                            <span className={isOnline ? 'text-[#9BE6B0]' : ''}>
                              {isOnline ? 'Online' : formatRelativeTime(player.lastSeenAt, nowMs)}
                            </span>
                            {player.isOperator && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#A78BFA]">Op</span>
                              </>
                            )}
                            {activeStrikes > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className={activeStrikes >= strikeThreshold ? 'text-[#FF8F92]' : 'text-[#FFB875]'}>
                                  {activeStrikes} {activeStrikes === 1 ? 'strike' : 'strikes'}
                                </span>
                              </>
                            )}
                            {trustBadge && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className={trustBadge.color}>{trustBadge.label}</span>
                              </>
                            )}
                            {tags.slice(0, 2).map((t) => (
                              <span key={t} className="inline-flex items-center gap-1 text-[#B8AED0]">
                                <span aria-hidden="true">·</span>
                                <span>{t}</span>
                              </span>
                            ))}
                            {isBanned && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#FF8F92]">Banned</span>
                              </>
                            )}
                            {noteCount > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">{noteCount}n</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {formatCompactPlaytime(player.totalPlaytimeSeconds)}
                            </span>
                          </div>
                        </div>
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Bulk Action Toolbar */}
            <AnimatePresence>
              {canOperate && selectedPlayersForBulk.length > 0 && (
                <motion.div
                  initial={reducedMotion ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? undefined : { opacity: 0, y: 12 }}
                  transition={{ duration: 0.16 }}
                  className="border-t border-[#A78BFA]/25 bg-[#1C1728] p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#F3EEFC]">
                      {selectedPlayersForBulk.length} selected
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedBulkIds(new Set())}
                      className="text-[11px] text-[#A297BC] hover:text-[#F3EEFC]"
                    >
                      Clear
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={bulkBusy || !serverRunning}
                      onClick={() => void handleRunBulk('heal')}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#241A35] px-2.5 text-[11px] font-medium text-[#9BE6B0] ring-1 ring-white/[0.08] hover:bg-[#2C2140] disabled:opacity-45"
                    >
                      <Heart size={12} aria-hidden="true" />
                      Heal
                    </button>
                    <button
                      type="button"
                      disabled={bulkBusy || !serverRunning}
                      onClick={() => void handleRunBulk('clear-effects')}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#241A35] px-2.5 text-[11px] font-medium text-[#F3EEFC] ring-1 ring-white/[0.08] hover:bg-[#2C2140] disabled:opacity-45"
                    >
                      <Sparkles size={12} aria-hidden="true" />
                      Clear Effects
                    </button>
                    <button
                      type="button"
                      disabled={bulkBusy || !serverRunning}
                      onClick={() => void handleRunBulk('tp-spawn')}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#241A35] px-2.5 text-[11px] font-medium text-[#69E5EA] ring-1 ring-white/[0.08] hover:bg-[#2C2140] disabled:opacity-45"
                    >
                      <MapPin size={12} aria-hidden="true" />
                      Spawn
                    </button>
                    <button
                      type="button"
                      disabled={bulkBusy || !serverRunning}
                      onClick={() => setBulkWhisperOpen((v) => !v)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#241A35] px-2.5 text-[11px] font-medium text-[#F3EEFC] ring-1 ring-white/[0.08] hover:bg-[#2C2140] disabled:opacity-45"
                    >
                      <MessageSquare size={12} aria-hidden="true" />
                      Whisper
                    </button>
                    {canAdmin && (
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => void handleRunBulk('allowlist-add')}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#241A35] px-2.5 text-[11px] font-medium text-[#69E5EA] ring-1 ring-white/[0.08] hover:bg-[#2C2140] disabled:opacity-45"
                      >
                        <ShieldCheck size={12} aria-hidden="true" />
                        Allowlist
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={bulkBusy || !serverRunning}
                      onClick={() => setBulkKickConfirm(true)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2B151A] px-2.5 text-[11px] font-medium text-[#FF8F92] ring-1 ring-[#FF8F92]/25 hover:bg-[#3A1B21] disabled:opacity-45"
                    >
                      <UserMinus size={12} aria-hidden="true" />
                      Kick
                    </button>
                  </div>

                  {/* Bulk gamemode & TP to player row */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <select
                      value={bulkGamemode}
                      onChange={(e) => setBulkGamemode(e.target.value as GameMode | 'spectator')}
                      aria-label="Bulk gamemode"
                      className="h-8 rounded-lg bg-[#08060E] px-2 text-[11px] text-[#F3EEFC] ring-1 ring-white/[0.08]"
                    >
                      <option value="survival">Survival</option>
                      <option value="creative">Creative</option>
                      <option value="adventure">Adventure</option>
                      <option value="spectator">Spectator</option>
                    </select>
                    <button
                      type="button"
                      disabled={bulkBusy || !serverRunning}
                      onClick={() => void handleRunBulk('gamemode', { gamemode: bulkGamemode })}
                      className="h-8 rounded-lg bg-[#241A35] px-2.5 text-[11px] font-medium text-[#F3EEFC] ring-1 ring-white/[0.08] hover:bg-[#2C2140] disabled:opacity-45"
                    >
                      Apply Mode
                    </button>
                    {onlinePlayers.length > 0 && (
                      <>
                        <select
                          value={bulkTpTarget}
                          onChange={(e) => setBulkTpTarget(e.target.value)}
                          aria-label="Bulk teleport destination"
                          className="h-8 rounded-lg bg-[#08060E] px-2 text-[11px] text-[#F3EEFC] ring-1 ring-white/[0.08]"
                        >
                          <option value="">TP to…</option>
                          {onlinePlayers.map((p) => (
                            <option key={p.id} value={p.name}>{p.name}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={bulkBusy || !serverRunning || !bulkTpTarget}
                          onClick={() => void handleRunBulk('tp-player', { targetName: bulkTpTarget })}
                          className="h-8 rounded-lg bg-[#241A35] px-2.5 text-[11px] font-medium text-[#69E5EA] ring-1 ring-white/[0.08] hover:bg-[#2C2140] disabled:opacity-45"
                        >
                          Go
                        </button>
                      </>
                    )}
                  </div>

                  {/* Extended Bulk Action Controls */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {(['effect', 'xp', 'warn', 'tag', 'kit', 'title'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setBulkExtraMode((curr) => (curr === m ? 'none' : m))}
                        className={`h-7 rounded-lg px-2 text-[10px] font-medium capitalize transition-colors ${
                          bulkExtraMode === m
                            ? 'bg-[#2C2140] text-[#F3EEFC] ring-1 ring-[#A78BFA]/35'
                            : 'bg-[#15111F] text-[#A297BC] hover:text-[#F3EEFC]'
                        }`}
                      >
                        {m === 'xp' ? '+XP' : m}
                      </button>
                    ))}
                  </div>

                  {bulkExtraMode === 'effect' && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select value={bulkEffect} onChange={(e) => setBulkEffect(e.target.value as PlayerEffectId)} className="h-8 flex-1 rounded-lg bg-[#08060E] px-2 text-[11px] text-[#F3EEFC] ring-1 ring-white/[0.08]">
                        {EFFECT_PRESETS.map((fx) => <option key={fx.id} value={fx.id}>{fx.label}</option>)}
                      </select>
                      <button type="button" disabled={bulkBusy || !serverRunning} onClick={() => void handleRunBulk('effect', { effect: bulkEffect, durationSeconds: 180, amplifier: 0 })} className="h-8 rounded-lg bg-[#241A35] px-2.5 text-[11px] font-medium text-[#69E5EA] disabled:opacity-45">Apply</button>
                    </div>
                  )}
                  {bulkExtraMode === 'xp' && (
                    <div className="flex items-center gap-1.5">
                      <input type="number" min={1} max={100} value={bulkXpLevels} onChange={(e) => setBulkXpLevels(e.target.value)} className="h-8 w-20 rounded-lg bg-[#08060E] px-2 font-mono text-[11px] text-[#F3EEFC] ring-1 ring-white/[0.08]" />
                      <button type="button" disabled={bulkBusy || !serverRunning} onClick={() => void handleRunBulk('give-xp', { levels: Math.max(1, Math.min(100, Number(bulkXpLevels) || 5)) })} className="h-8 rounded-lg bg-[#241A35] px-2.5 text-[11px] font-medium text-[#FFB875] disabled:opacity-45">Give XP</button>
                    </div>
                  )}
                  {bulkExtraMode === 'warn' && (
                    <div className="flex items-center gap-1.5">
                      <input type="text" value={bulkWarnReason} onChange={(e) => setBulkWarnReason(e.target.value)} placeholder="Warning reason…" className="h-8 flex-1 rounded-lg bg-[#08060E] px-2 text-[11px] text-[#F3EEFC] ring-1 ring-white/[0.08]" />
                      <button type="button" disabled={bulkBusy || !bulkWarnReason.trim()} onClick={() => void handleRunBulk('warn', { reason: bulkWarnReason.trim() })} className="h-8 rounded-lg bg-[#FFB875] px-2.5 text-[11px] font-semibold text-[#0B0912] disabled:opacity-45">Warn All</button>
                    </div>
                  )}
                  {bulkExtraMode === 'tag' && (
                    <div className="flex items-center gap-1.5">
                      <input type="text" value={bulkTagInput} onChange={(e) => setBulkTagInput(e.target.value)} placeholder="Tag…" className="h-8 flex-1 rounded-lg bg-[#08060E] px-2 text-[11px] text-[#F3EEFC] ring-1 ring-white/[0.08]" />
                      <button type="button" disabled={bulkBusy || !bulkTagInput.trim()} onClick={() => void handleRunBulk('tag-add', { tag: bulkTagInput.trim() })} className="h-8 rounded-lg bg-[#241A35] px-2 text-[11px] font-medium text-[#9BE6B0]">+Add</button>
                      <button type="button" disabled={bulkBusy || !bulkTagInput.trim()} onClick={() => void handleRunBulk('tag-remove', { tag: bulkTagInput.trim() })} className="h-8 rounded-lg bg-[#2B151A] px-2 text-[11px] font-medium text-[#FF8F92]">−Rm</button>
                    </div>
                  )}
                  {bulkExtraMode === 'kit' && (
                    <div className="flex items-center gap-1.5">
                      <select value={bulkKitId || sim.playerRecords.kits[0]?.id || ''} onChange={(e) => setBulkKitId(e.target.value)} className="h-8 flex-1 rounded-lg bg-[#08060E] px-2 text-[11px] text-[#F3EEFC] ring-1 ring-white/[0.08]">
                        {sim.playerRecords.kits.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
                      </select>
                      <button type="button" disabled={bulkBusy || !serverRunning} onClick={() => void handleRunBulk('kit', { kitId: bulkKitId || sim.playerRecords.kits[0]?.id })} className="h-8 rounded-lg bg-[#241A35] px-2.5 text-[11px] font-medium text-[#9BE6B0] disabled:opacity-45">Deliver</button>
                    </div>
                  )}
                  {bulkExtraMode === 'title' && (
                    <div className="flex items-center gap-1.5">
                      <input type="text" value={bulkTitleText} onChange={(e) => setBulkTitleText(e.target.value)} placeholder="Title headline…" className="h-8 flex-1 rounded-lg bg-[#08060E] px-2 text-[11px] text-[#F3EEFC] ring-1 ring-white/[0.08]" />
                      <button type="button" disabled={bulkBusy || !serverRunning || !bulkTitleText.trim()} onClick={() => void handleRunBulk('title', { title: bulkTitleText.trim() })} className="h-8 rounded-lg bg-[#7C3AED] px-2.5 text-[11px] font-semibold text-white disabled:opacity-45">Send</button>
                    </div>
                  )}

                  {bulkWhisperOpen && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!bulkWhisperText.trim()) return;
                        void handleRunBulk('whisper', { message: bulkWhisperText.trim() });
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        value={bulkWhisperText}
                        onChange={(e) => setBulkWhisperText(e.target.value)}
                        placeholder={`Message ${selectedPlayersForBulk.length} players…`}
                        className="h-8 flex-1 rounded-lg bg-[#08060E] px-2.5 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                      />
                      <button
                        type="submit"
                        disabled={bulkBusy || !bulkWhisperText.trim()}
                        className="h-8 rounded-lg bg-[#7C3AED] px-3 text-xs font-medium text-white hover:bg-[#6D28D9] disabled:opacity-45"
                      >
                        Send
                      </button>
                    </form>
                  )}

                  {bulkKickConfirm && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#2B151A] px-3 py-2 text-xs text-[#FF8F92] ring-1 ring-[#FF8F92]/25">
                      <span>Kick {selectedPlayersForBulk.length} selected players?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setBulkKickConfirm(false)}
                          className="rounded-lg px-2.5 py-1 text-[11px] text-[#F3EEFC] hover:bg-white/10"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={bulkBusy}
                          onClick={() => void handleRunBulk('kick', { reason: 'Removed via bulk moderation' })}
                          className="rounded-lg bg-[#C2414D] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#B03440]"
                        >
                          Confirm Kick
                        </button>
                      </div>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </section>

          {/* Right Pane: Player Inspector */}
          <section
            aria-label="Player inspector"
            className={`nc-surface flex flex-col rounded-2xl p-5 lg:col-span-7 ${
              mobileInspectorOpen ? 'flex' : 'hidden lg:flex'
            }`}
          >
            {!selectedPlayer ? (
              <div className="grid min-h-[360px] place-items-center">
                <NebulaEmptyState
                  motif="world"
                  title="Select a player"
                  description="Pick any player from the roster to inspect session history, send quick commands, manage access, or log warnings and staff notes."
                />
              </div>
            ) : (
              <div className="space-y-5">
                <button
                  type="button"
                  onClick={() => setMobileInspectorOpen(false)}
                  className="inline-flex items-center gap-1.5 text-xs text-[#B8AED0] hover:text-[#F3EEFC] lg:hidden"
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>Back to roster</span>
                </button>

                {/* Inspector Header */}
                <div className="flex flex-col gap-4 border-b border-white/[0.06] pb-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3.5">
                    <BedrockAvatar
                      name={selectedPlayer.name}
                      avatarKey={selectedPlayer.id}
                      backendConnected={sim.backendConnected}
                      style="bust"
                      sizeClass="h-14 w-14 shrink-0"
                      pixelSize={96}
                      roundedClass="rounded-2xl"
                      fallbackClassName={`${getPlayerAvatarPalette(selectedPlayer.name).bg} font-mono text-base font-bold`}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-lg font-bold tracking-tight text-[#F3EEFC]">
                          {selectedPlayer.name}
                        </h3>
                        {selectedPlayer.isOperator && (
                          <span className="font-mono text-[11px] font-medium text-[#A78BFA]">
                            Operator
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#A297BC]">
                        <span className={selectedIsOnline ? 'text-[#9BE6B0]' : ''}>
                          {selectedIsOnline ? 'Online' : `Last seen ${formatTimestamp(selectedPlayer.lastSeenAt)}`}
                        </span>
                        {selectedIsOnline && currentSessionDuration !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{formatCompactPlaytime(currentSessionDuration)} session</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{formatCompactPlaytime(selectedPlayer.totalPlaytimeSeconds)} total</span>
                        {selectedIsOnline && (
                          <>
                            <span aria-hidden="true">·</span>
                            <PingMeter pingMs={selectedPlayer.pingMs} />
                          </>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-[#A297BC]">
                        <span className="truncate">XUID: {selectedPlayer.xuid || 'Redacted'}</span>
                        {selectedPlayer.xuid && (
                          <button
                            type="button"
                            onClick={() => void handleCopy(selectedPlayer.xuid, 'xuid', 'XUID')}
                            className="inline-flex h-5 w-5 items-center justify-center rounded text-[#A297BC] hover:bg-white/[0.06] hover:text-[#F3EEFC]"
                            aria-label="Copy XUID"
                          >
                            {copiedKey === 'xuid' ? <Check size={11} className="text-[#9BE6B0]" /> : <Copy size={11} />}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Presence toggle (Demo mode) & Quick Whisper */}
                  {!sim.backendConnected && canOperate && (
                    <button
                      type="button"
                      onClick={() => sim.togglePlayerPresence(selectedPlayer.id)}
                      className="nether-btn nether-btn--quiet h-8 self-start px-3 text-xs whitespace-nowrap sm:self-center"
                    >
                      {selectedIsOnline ? 'Simulate Leave' : 'Simulate Join'}
                    </button>
                  )}
                </div>

                {/* Strike escalation alert */}
                {(selectedFlags?.activeStrikes ?? 0) >= strikeThreshold && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#2B151A] px-4 py-3 text-xs text-[#FF8F92] ring-1 ring-[#FF8F92]/25">
                    <div className="flex items-center gap-2">
                      <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
                      <span>
                        <strong>{selectedFlags?.activeStrikes} active strikes</strong> — policy threshold ({strikeThreshold}) reached.{' '}
                        {sim.playerRecords.policy.escalationAction === 'auto-freeze-note'
                          ? 'Recommended: move player to holding cell.'
                          : sim.playerRecords.policy.escalationAction === 'staff-alert'
                            ? 'Staff review recommended.'
                            : 'Consider kicking or issuing a temporary ban.'}
                      </span>
                    </div>
                    {canAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setInspectorTab('actions');
                          setConfirmBanOpen(true);
                        }}
                        className="rounded-lg bg-[#C2414D] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#B03440]"
                      >
                        Open Ban Form
                      </button>
                    )}
                  </div>
                )}

                {/* Frozen Holding Banner */}
                {selectedFrozen && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#132229] px-4 py-3 text-xs text-[#69E5EA] ring-1 ring-[#69E5EA]/25">
                    <div className="flex items-center gap-2 min-w-0">
                      <Snowflake size={15} className="shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        <strong>Held / Frozen</strong> by {selectedFrozen.frozenBy}: {selectedFrozen.reason}
                      </span>
                    </div>
                    {canOperate && (
                      <div className="flex items-center gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#B8AED0]">
                          <input
                            type="checkbox"
                            checked={releaseToSpawn}
                            onChange={(e) => setReleaseToSpawn(e.target.checked)}
                            className="h-3.5 w-3.5 rounded accent-[#69E5EA]"
                          />
                          <span>Return to Spawn</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => void sim.togglePlayerFreeze({
                            playerId: selectedPlayer.id,
                            playerName: selectedPlayer.name,
                            freeze: false,
                            returnToSpawn: releaseToSpawn,
                          })}
                          className="rounded-lg bg-[#69E5EA] px-3 py-1.5 text-[11px] font-semibold text-[#0B0912]"
                        >
                          Release Player
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Player Tags Row */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <Tag size={12} className="text-[#A297BC]" aria-hidden="true" />
                  {selectedTags.map((tag) => (
                    <span key={tag} className="inline-flex items-center gap-1 rounded-lg bg-[#1C1728] px-2 py-0.5 text-[11px] font-medium text-[#F3EEFC] ring-1 ring-white/[0.08]">
                      <span>{tag}</span>
                      {canOperate && (
                        <button
                          type="button"
                          onClick={() => void sim.updatePlayerTag(selectedPlayer.name, tag, 'remove')}
                          aria-label={`Remove tag ${tag}`}
                          className="text-[#A297BC] hover:text-[#FF8F92]"
                        >
                          <X size={10} />
                        </button>
                      )}
                    </span>
                  ))}
                  {canOperate && (
                    <>
                      {PRESET_PLAYER_TAGS.filter((t) => !selectedTags.some((s) => s.toLowerCase() === t.toLowerCase())).slice(0, 3).map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => void sim.updatePlayerTag(selectedPlayer.name, preset, 'add')}
                          className="rounded-lg px-2 py-0.5 text-[10px] text-[#A297BC] ring-1 ring-dashed ring-white/[0.12] hover:text-[#F3EEFC] hover:ring-[#A78BFA]/40"
                        >
                          + {preset}
                        </button>
                      ))}
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!customTagInput.trim()) return;
                          void sim.updatePlayerTag(selectedPlayer.name, customTagInput, 'add').then((ok) => {
                            if (ok) setCustomTagInput('');
                          });
                        }}
                        className="inline-flex items-center gap-1"
                      >
                        <input
                          type="text"
                          value={customTagInput}
                          onChange={(e) => setCustomTagInput(e.target.value)}
                          placeholder="+ tag"
                          aria-label="Add custom player tag"
                          className="h-6 w-20 rounded-md bg-[#08060E] px-1.5 text-[10px] text-[#F3EEFC] ring-1 ring-white/[0.08]"
                        />
                      </form>
                    </>
                  )}
                </div>

                {/* Inspector Sub-Tabs */}
                <div className="flex flex-wrap items-center gap-1 border-b border-white/[0.06] pb-3">
                  {(
                    [
                      { id: 'actions', label: 'Quick Actions' },
                      {
                        id: 'records',
                        label: 'Warnings & Notes',
                        meta: `${selectedPlayerWarnings.filter((w) => w.active).length}/${selectedPlayerNotes.length}`,
                      },
                      { id: 'access', label: 'Access & Roles' },
                      { id: 'timeline', label: 'Session Timeline' },
                    ] as Array<{ id: InspectorTab; label: string; meta?: string }>
                  ).map((t) => {
                    const active = inspectorTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setInspectorTab(t.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                          active
                            ? 'bg-[#241A35] text-[#F3EEFC] ring-1 ring-[#A78BFA]/30'
                            : 'text-[#B8AED0] hover:bg-white/[0.04] hover:text-[#F3EEFC]'
                        }`}
                      >
                        <span>{t.label}</span>
                        {t.meta && (
                          <span className="font-mono text-[11px] text-[#A297BC] tabular-nums">{t.meta}</span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Inspector Tab: Quick Actions */}
                {inspectorTab === 'actions' && (
                  <div className="space-y-5">
                    {!serverRunning && (
                      <p className="rounded-xl bg-[#261D14] px-3.5 py-2.5 text-xs text-[#FFB875] ring-1 ring-[#FFB875]/20">
                        Bedrock server is stopped. Start the server to dispatch live gameplay commands.
                      </p>
                    )}

                    {/* Undo Last Preset */}
                    {selectedUndo && canOperate && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#1C1728] px-3.5 py-2.5 text-xs ring-1 ring-[#A78BFA]/25">
                        <span className="text-[#B8AED0]">
                          Last preset can be reverted: <strong className="text-[#F3EEFC]">{selectedUndo.label}</strong>
                        </span>
                        <button
                          type="button"
                          disabled={!serverRunning}
                          onClick={() => void sim.undoLastPlayerAction(selectedPlayer.name)}
                          className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#241A35] px-2.5 text-[11px] font-medium text-[#A78BFA] hover:bg-[#2C2140] disabled:opacity-45"
                        >
                          <Undo2 size={12} aria-hidden="true" />
                          <span>Undo</span>
                        </button>
                      </div>
                    )}

                    {/* Gamemode & Vitals */}
                    <div className="space-y-2.5">
                      <h4 className="text-xs font-semibold text-[#F3EEFC]">Gamemode & Vitals</h4>
                      <div className="flex flex-wrap items-center gap-2">
                        {(['survival', 'creative', 'adventure', 'spectator'] as const).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            disabled={!canOperate || !serverRunning || busyAction !== null}
                            onClick={() => void handleQuickAction(`gm-${mode}`, { action: 'gamemode', gamemode: mode })}
                            className="h-9 rounded-xl bg-[#15111F] px-3.5 text-xs font-medium capitalize text-[#F3EEFC] ring-1 ring-white/[0.08] hover:bg-[#241A35] hover:ring-[#A78BFA]/35 disabled:opacity-45 transition-colors"
                          >
                            {mode}
                          </button>
                        ))}
                        <span className="hidden h-5 w-px bg-white/[0.08] sm:inline-block" aria-hidden="true" />
                        <button
                          type="button"
                          disabled={!canOperate || !serverRunning || busyAction !== null}
                          onClick={() => void handleQuickAction('heal', { action: 'heal' })}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#15251D] px-3.5 text-xs font-medium text-[#9BE6B0] ring-1 ring-[#9BE6B0]/25 hover:bg-[#1B3126] disabled:opacity-45"
                        >
                          <Heart size={13} aria-hidden="true" />
                          <span>Heal & Feed</span>
                        </button>
                        <button
                          type="button"
                          disabled={!canOperate || !serverRunning || busyAction !== null}
                          onClick={() => void handleQuickAction('clear-fx', { action: 'clear-effects' })}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#15111F] px-3.5 text-xs font-medium text-[#F3EEFC] ring-1 ring-white/[0.08] hover:bg-[#241A35] disabled:opacity-45"
                        >
                          <Sparkles size={13} aria-hidden="true" />
                          <span>Clear Effects</span>
                        </button>
                      </div>
                    </div>

                    {/* Effect Presets */}
                    <div className="space-y-2.5 border-t border-white/[0.05] pt-4">
                      <h4 className="text-xs font-semibold text-[#F3EEFC]">Status Effect Presets</h4>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={selectedEffect}
                          onChange={(e) => {
                            const next = e.target.value as PlayerEffectId;
                            setSelectedEffect(next);
                            const preset = EFFECT_PRESETS.find((item) => item.id === next);
                            if (preset) {
                              setEffectDuration(preset.defaultDuration);
                              setEffectAmplifier(preset.defaultAmplifier);
                            }
                          }}
                          aria-label="Choose status effect"
                          className="h-9 min-w-[160px] rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                        >
                          {EFFECT_PRESETS.map((fx) => (
                            <option key={fx.id} value={fx.id}>{fx.label}</option>
                          ))}
                        </select>
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-[#A297BC]">
                          <span>Sec</span>
                          <input
                            type="number"
                            min={5}
                            max={3600}
                            value={effectDuration}
                            onChange={(e) => setEffectDuration(Number(e.target.value) || 60)}
                            className="h-9 w-20 rounded-xl bg-[#08060E] px-2.5 font-mono text-xs text-[#F3EEFC] tabular-nums ring-1 ring-white/[0.08]"
                          />
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-[#A297BC]">
                          <span>Level</span>
                          <select
                            value={effectAmplifier}
                            onChange={(e) => setEffectAmplifier(Number(e.target.value))}
                            className="h-9 rounded-xl bg-[#08060E] px-2.5 font-mono text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                          >
                            {[0, 1, 2, 3, 4].map((amp) => (
                              <option key={amp} value={amp}>Lvl {amp + 1}</option>
                            ))}
                          </select>
                        </label>
                        <button
                          type="button"
                          disabled={!canOperate || !serverRunning || busyAction !== null}
                          onClick={() =>
                            void handleQuickAction('effect', {
                              action: 'effect',
                              effect: selectedEffect,
                              durationSeconds: effectDuration,
                              amplifier: effectAmplifier,
                            })
                          }
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#241A35] px-3.5 text-xs font-medium text-[#69E5EA] ring-1 ring-[#69E5EA]/25 hover:bg-[#2C2140] disabled:opacity-45"
                        >
                          <Zap size={13} aria-hidden="true" />
                          <span>Apply Effect</span>
                        </button>
                      </div>
                    </div>

                    {/* Teleport Presets */}
                    <div className="space-y-2.5 border-t border-white/[0.05] pt-4">
                      <h4 className="text-xs font-semibold text-[#F3EEFC]">Teleport</h4>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={!canOperate || !serverRunning || busyAction !== null}
                          onClick={() => void handleQuickAction('tp-spawn', { action: 'tp-spawn' })}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#15111F] px-3.5 text-xs font-medium text-[#69E5EA] ring-1 ring-white/[0.08] hover:bg-[#241A35] disabled:opacity-45"
                        >
                          <MapPin size={13} aria-hidden="true" />
                          <span>To Spawn (0, ~, 0)</span>
                        </button>
                        {otherOnlinePlayers.length > 0 && (
                          <div className="flex items-center gap-1.5">
                            <select
                              value={tpTargetName}
                              onChange={(e) => setTpTargetName(e.target.value)}
                              aria-label="Teleport to player"
                              className="h-9 rounded-xl bg-[#08060E] px-2.5 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                            >
                              <option value="">To player…</option>
                              {otherOnlinePlayers.map((p) => (
                                <option key={p.id} value={p.name}>{p.name}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={!canOperate || !serverRunning || !tpTargetName || busyAction !== null}
                              onClick={() => void handleQuickAction('tp-player', { action: 'tp-player', targetName: tpTargetName })}
                              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#241A35] px-3 text-xs font-medium text-[#F3EEFC] ring-1 ring-white/[0.08] hover:bg-[#2C2140] disabled:opacity-45"
                            >
                              <Navigation size={12} aria-hidden="true" />
                              <span>TP</span>
                            </button>
                          </div>
                        )}
                      </div>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const x = Number(tpX);
                          const y = Number(tpY);
                          const z = Number(tpZ);
                          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
                          void handleQuickAction('tp-coords', { action: 'tp-coords', x, y, z });
                        }}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <input
                          type="number"
                          value={tpX}
                          onChange={(e) => setTpX(e.target.value)}
                          aria-label="X coordinate"
                          placeholder="X"
                          className="h-9 w-24 rounded-xl bg-[#08060E] px-2.5 font-mono text-xs text-[#F3EEFC] tabular-nums ring-1 ring-white/[0.08]"
                        />
                        <input
                          type="number"
                          value={tpY}
                          onChange={(e) => setTpY(e.target.value)}
                          aria-label="Y coordinate"
                          placeholder="Y"
                          min={-64}
                          max={320}
                          className="h-9 w-20 rounded-xl bg-[#08060E] px-2.5 font-mono text-xs text-[#F3EEFC] tabular-nums ring-1 ring-white/[0.08]"
                        />
                        <input
                          type="number"
                          value={tpZ}
                          onChange={(e) => setTpZ(e.target.value)}
                          aria-label="Z coordinate"
                          placeholder="Z"
                          className="h-9 w-24 rounded-xl bg-[#08060E] px-2.5 font-mono text-xs text-[#F3EEFC] tabular-nums ring-1 ring-white/[0.08]"
                        />
                        <button
                          type="submit"
                          disabled={!canOperate || !serverRunning || busyAction !== null}
                          className="h-9 rounded-xl bg-[#15111F] px-3.5 text-xs font-medium text-[#69E5EA] ring-1 ring-white/[0.08] hover:bg-[#241A35] disabled:opacity-45"
                        >
                          Teleport Coords
                        </button>
                      </form>

                      {/* Saved Waypoints quick TP */}
                      {sim.playerRecords.waypoints.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="text-[11px] text-[#A297BC]">Waypoints:</span>
                          {sim.playerRecords.waypoints.map((wp) => (
                            <button
                              key={wp.id}
                              type="button"
                              disabled={!canOperate || !serverRunning || busyAction !== null}
                              onClick={() => void handleQuickAction(`wp-${wp.id}`, { action: 'tp-coords', x: wp.x, y: wp.y, z: wp.z })}
                              className="h-7 rounded-lg bg-[#1C1728] px-2.5 text-[11px] text-[#69E5EA] ring-1 ring-white/[0.06] hover:bg-[#241A35] disabled:opacity-45"
                            >
                              {wp.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Kits & Action Macros */}
                    <div className="space-y-2.5 border-t border-white/[0.05] pt-4">
                      <h4 className="text-xs font-semibold text-[#F3EEFC]">Kits &amp; Action Macros</h4>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {sim.playerRecords.kits.map((kit) => (
                          <button
                            key={kit.id}
                            type="button"
                            disabled={!canOperate || !serverRunning}
                            onClick={() => void sim.giveKit(selectedPlayer.name, kit.id)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#15251D] px-2.5 text-[11px] font-medium text-[#9BE6B0] ring-1 ring-[#9BE6B0]/20 hover:bg-[#1B3126] disabled:opacity-45"
                          >
                            <Gift size={12} aria-hidden="true" />
                            <span>{kit.name}</span>
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {sim.playerRecords.macros.map((macro) => (
                          <button
                            key={macro.id}
                            type="button"
                            disabled={!canOperate || !serverRunning}
                            onClick={() => void sim.runMacro(selectedPlayer.name, macro.id)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#241A35] px-2.5 text-[11px] font-medium text-[#A78BFA] ring-1 ring-[#A78BFA]/25 hover:bg-[#2C2140] disabled:opacity-45"
                          >
                            <Workflow size={12} aria-hidden="true" />
                            <span>{macro.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Items & XP */}
                    <div className="space-y-2.5 border-t border-white/[0.05] pt-4">
                      <h4 className="text-xs font-semibold text-[#F3EEFC]">Items & Experience</h4>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={giveItem}
                          onChange={(e) => setGiveItem(e.target.value)}
                          placeholder="item id (e.g. diamond)"
                          aria-label="Item ID"
                          className="h-9 w-40 rounded-xl bg-[#08060E] px-3 font-mono text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                        />
                        <input
                          type="number"
                          min={1}
                          max={64}
                          value={giveAmount}
                          onChange={(e) => setGiveAmount(e.target.value)}
                          aria-label="Item quantity"
                          className="h-9 w-16 rounded-xl bg-[#08060E] px-2.5 font-mono text-xs text-[#F3EEFC] tabular-nums ring-1 ring-white/[0.08]"
                        />
                        <button
                          type="button"
                          disabled={!canOperate || !serverRunning || !giveItem.trim() || busyAction !== null}
                          onClick={() =>
                            void handleQuickAction('give', {
                              action: 'give',
                              item: giveItem.trim(),
                              amount: Math.max(1, Math.min(64, Number(giveAmount) || 1)),
                            })
                          }
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#15111F] px-3.5 text-xs font-medium text-[#F3EEFC] ring-1 ring-white/[0.08] hover:bg-[#241A35] disabled:opacity-45"
                        >
                          <Gift size={13} aria-hidden="true" />
                          <span>Give</span>
                        </button>
                        <span className="hidden h-5 w-px bg-white/[0.08] sm:inline-block" aria-hidden="true" />
                        <input
                          type="number"
                          min={1}
                          max={1000}
                          value={xpLevels}
                          onChange={(e) => setXpLevels(e.target.value)}
                          aria-label="XP levels"
                          className="h-9 w-20 rounded-xl bg-[#08060E] px-2.5 font-mono text-xs text-[#F3EEFC] tabular-nums ring-1 ring-white/[0.08]"
                        />
                        <button
                          type="button"
                          disabled={!canOperate || !serverRunning || busyAction !== null}
                          onClick={() =>
                            void handleQuickAction('xp', {
                              action: 'give-xp',
                              levels: Math.max(1, Math.min(1000, Number(xpLevels) || 5)),
                            })
                          }
                          className="h-9 rounded-xl bg-[#15111F] px-3.5 text-xs font-medium text-[#FFB875] ring-1 ring-white/[0.08] hover:bg-[#241A35] disabled:opacity-45"
                        >
                          +XP Levels
                        </button>
                      </div>
                    </div>

                    {/* Whisper & Moderation Controls */}
                    <div className="space-y-3 border-t border-white/[0.05] pt-4">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!whisperText.trim()) return;
                          sim.whisperPlayer(selectedPlayer.id, whisperText.trim());
                          setWhisperText('');
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={whisperText}
                          onChange={(e) => setWhisperText(e.target.value)}
                          disabled={!canOperate}
                          placeholder={`Send private message to ${selectedPlayer.name}…`}
                          aria-label="Whisper message"
                          className="h-9 flex-1 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] placeholder:text-[#A297BC]/70 ring-1 ring-white/[0.08] focus:outline-none focus:ring-[#A78BFA]/50 disabled:opacity-45"
                        />
                        <button
                          type="submit"
                          disabled={!canOperate || !whisperText.trim()}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#7C3AED] px-3.5 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-45"
                        >
                          <Send size={13} aria-hidden="true" />
                          <span>Whisper</span>
                        </button>
                      </form>

                      {/* Title / Actionbar direct alert */}
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!playerTitleText.trim()) return;
                          void sim.sendPlayerMessage({
                            target: selectedPlayer.name,
                            mode: playerTitleMode,
                            title: playerTitleText,
                            subtitle: playerSubtitleText,
                          }).then((ok) => {
                            if (ok) {
                              setPlayerTitleText('');
                              setPlayerSubtitleText('');
                            }
                          });
                        }}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <select
                          value={playerTitleMode}
                          onChange={(e) => setPlayerTitleMode(e.target.value as 'title' | 'actionbar')}
                          aria-label="Direct screen message mode"
                          className="h-9 rounded-xl bg-[#08060E] px-2.5 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                        >
                          <option value="title">Title</option>
                          <option value="actionbar">Actionbar</option>
                        </select>
                        <input
                          type="text"
                          value={playerTitleText}
                          onChange={(e) => setPlayerTitleText(e.target.value)}
                          placeholder="On-screen alert text…"
                          className="h-9 min-w-[160px] flex-1 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                        />
                        {playerTitleMode === 'title' && (
                          <input
                            type="text"
                            value={playerSubtitleText}
                            onChange={(e) => setPlayerSubtitleText(e.target.value)}
                            placeholder="Subtitle (optional)"
                            className="h-9 w-36 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                          />
                        )}
                        <button
                          type="submit"
                          disabled={!canOperate || !serverRunning || !playerTitleText.trim()}
                          className="h-9 rounded-xl bg-[#241A35] px-3.5 text-xs font-medium text-[#FFB875] ring-1 ring-[#FFB875]/25 hover:bg-[#2C2140] disabled:opacity-45"
                        >
                          Send Alert
                        </button>
                      </form>

                      <div className="flex flex-wrap items-center gap-2">
                        {!selectedFrozen && canOperate && (
                          <button
                            type="button"
                            onClick={() => setFreezeOpen((v) => !v)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#132229] px-3.5 text-xs font-medium text-[#69E5EA] ring-1 ring-[#69E5EA]/25 hover:bg-[#19303A]"
                          >
                            <Snowflake size={13} aria-hidden="true" />
                            <span>Freeze / Hold</span>
                          </button>
                        )}
                        {!confirmKick ? (
                          <button
                            type="button"
                            disabled={!canOperate || !selectedIsOnline}
                            onClick={() => setConfirmKick(true)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#261D14] px-3.5 text-xs font-medium text-[#FFB875] ring-1 ring-[#FFB875]/25 hover:bg-[#332518] disabled:opacity-45"
                          >
                            <UserMinus size={13} aria-hidden="true" />
                            <span>Kick Player</span>
                          </button>
                        ) : (
                          <div className="flex items-center gap-2 rounded-xl bg-[#261D14] px-3 py-1.5 ring-1 ring-[#FFB875]/30">
                            <span className="text-xs text-[#FFB875]">Kick {selectedPlayer.name}?</span>
                            <button
                              type="button"
                              onClick={() => setConfirmKick(false)}
                              className="text-xs text-[#F3EEFC] hover:underline"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                sim.kickPlayer(selectedPlayer.id);
                                setConfirmKick(false);
                              }}
                              className="rounded-lg bg-[#FFB875] px-2.5 py-1 text-[11px] font-semibold text-[#0B0912]"
                            >
                              Confirm
                            </button>
                          </div>
                        )}

                        {canAdmin && (
                          <button
                            type="button"
                            onClick={() => setConfirmBanOpen((v) => !v)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#2B151A] px-3.5 text-xs font-medium text-[#FF8F92] ring-1 ring-[#FF8F92]/25 hover:bg-[#3A1B21]"
                          >
                            <Ban size={13} aria-hidden="true" />
                            <span>Ban Player</span>
                          </button>
                        )}
                      </div>

                      {freezeOpen && !selectedFrozen && canOperate && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void sim.togglePlayerFreeze({
                              playerId: selectedPlayer.id,
                              playerName: selectedPlayer.name,
                              freeze: true,
                              reason: freezeReason.trim() || 'Held pending staff review',
                            }).then((ok) => {
                              if (ok) {
                                setFreezeOpen(false);
                                setFreezeReason('');
                              }
                            });
                          }}
                          className="flex flex-wrap items-center gap-2 rounded-xl bg-[#132229] p-3 ring-1 ring-[#69E5EA]/25"
                        >
                          <input
                            type="text"
                            value={freezeReason}
                            onChange={(e) => setFreezeReason(e.target.value)}
                            placeholder="Reason for freezing / moving to holding cell…"
                            className="h-8 min-w-[200px] flex-1 rounded-lg bg-[#08060E] px-2.5 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                          />
                          <button type="submit" className="h-8 rounded-lg bg-[#69E5EA] px-3 text-xs font-semibold text-[#0B0912]">
                            Confirm Freeze
                          </button>
                          <button type="button" onClick={() => setFreezeOpen(false)} className="text-xs text-[#B8AED0] hover:text-[#F3EEFC]">
                            Cancel
                          </button>
                        </form>
                      )}

                      {confirmBanOpen && canAdmin && (
                        <form
                          onSubmit={handleConfirmBan}
                          className="space-y-3 rounded-xl bg-[#15111F] p-4 ring-1 ring-[#FF8F92]/25"
                        >
                          <div className="flex items-center justify-between">
                            <h5 className="text-xs font-semibold text-[#FF8F92]">Ban {selectedPlayer.name}</h5>
                            <button
                              type="button"
                              onClick={() => setConfirmBanOpen(false)}
                              className="text-[#A297BC] hover:text-[#F3EEFC]"
                              aria-label="Close ban form"
                            >
                              <X size={14} />
                            </button>
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            <input
                              type="text"
                              value={banReason}
                              onChange={(e) => setBanReason(e.target.value)}
                              placeholder="Reason for ban…"
                              className="h-9 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08] sm:col-span-2"
                            />
                            <select
                              value={banDuration}
                              onChange={(e) => setBanDuration(e.target.value as BanDurationPreset)}
                              aria-label="Ban duration"
                              className="h-9 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                            >
                              {BAN_DURATIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                              ))}
                            </select>
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmBanOpen(false)}
                              className="nether-btn nether-btn--quiet h-8 px-3 text-xs"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              className="h-8 rounded-xl bg-[#C2414D] px-3.5 text-xs font-semibold text-white hover:bg-[#B03440]"
                            >
                              Confirm Ban
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  </div>
                )}

                {/* Inspector Tab: Warnings, Strikes & Staff Notes */}
                {inspectorTab === 'records' && (
                  <div className="space-y-6">
                    {/* Warnings & Strikes */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs font-semibold text-[#F3EEFC]">
                          Warnings & Strikes
                        </h4>
                        <span className="font-mono text-[11px] text-[#A297BC] tabular-nums">
                          {selectedFlags?.activeStrikes ?? 0} active strikes · {selectedFlags?.activeWarnings ?? 0} active warnings
                        </span>
                      </div>

                      {canOperate && (
                        <form onSubmit={handleSubmitWarning} className="space-y-2.5 rounded-xl bg-[#15111F] p-3.5 ring-1 ring-white/[0.06]">
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              value={warnSeverity}
                              onChange={(e) => setWarnSeverity(e.target.value as PlayerWarningSeverity)}
                              aria-label="Severity"
                              className="h-9 rounded-xl bg-[#08060E] px-2.5 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                            >
                              <option value="warning">Warning</option>
                              <option value="strike">Strike</option>
                            </select>
                            <input
                              type="text"
                              value={warnReason}
                              onChange={(e) => setWarnReason(e.target.value)}
                              maxLength={240}
                              placeholder="Reason (e.g. griefing near spawn, chat spam)…"
                              className="h-9 min-w-[200px] flex-1 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                            />
                            <button
                              type="submit"
                              disabled={!warnReason.trim()}
                              className="h-9 rounded-xl bg-[#FFB875] px-3.5 text-xs font-semibold text-[#0B0912] hover:bg-[#FFC791] disabled:opacity-45"
                            >
                              Issue {warnSeverity === 'strike' ? 'Strike' : 'Warning'}
                            </button>
                          </div>
                          <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-[#B8AED0]">
                            <input
                              type="checkbox"
                              checked={warnNotify}
                              onChange={(e) => setWarnNotify(e.target.checked)}
                              className="h-3.5 w-3.5 rounded accent-[#A78BFA]"
                            />
                            <span>Also whisper player in-game when server is running</span>
                          </label>
                        </form>
                      )}

                      {selectedPlayerWarnings.length === 0 ? (
                        <p className="py-4 text-center text-xs text-[#A297BC]">
                          No warnings or strikes recorded for {selectedPlayer.name}.
                        </p>
                      ) : (
                        <div className="divide-y divide-white/[0.06] rounded-xl bg-[#15111F] ring-1 ring-white/[0.06]">
                          {selectedPlayerWarnings.map((w) => (
                            <div key={w.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                                  {w.caseNumber && (
                                    <>
                                      <span className="font-mono text-[#A78BFA] tabular-nums">#{w.caseNumber}</span>
                                      <span aria-hidden="true" className="text-[#A297BC]">·</span>
                                    </>
                                  )}
                                  <span
                                    className={`font-semibold uppercase tracking-wide ${
                                      !w.active
                                        ? 'text-[#A297BC]'
                                        : w.severity === 'strike'
                                          ? 'text-[#FF8F92]'
                                          : 'text-[#FFB875]'
                                    }`}
                                  >
                                    {w.severity}
                                  </span>
                                  <span aria-hidden="true" className="text-[#A297BC]">·</span>
                                  <span className={w.active ? 'text-[#FFB875]' : 'text-[#9BE6B0]'}>
                                    {w.active ? 'Active' : 'Resolved'}
                                  </span>
                                  <span aria-hidden="true" className="text-[#A297BC]">·</span>
                                  <span className="font-mono text-[#A297BC]">{formatTimestamp(w.createdAt)}</span>
                                  <span aria-hidden="true" className="text-[#A297BC]">·</span>
                                  <span className="text-[#A297BC]">by {w.createdBy}</span>
                                </div>
                                <p className={`text-xs ${w.active ? 'text-[#F3EEFC]' : 'text-[#A297BC] line-through'}`}>
                                  {w.reason}
                                </p>
                              </div>
                              {canAdmin && (
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => void sim.togglePlayerWarningActive(w.id, !w.active)}
                                    className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#241A35] px-2 text-[11px] text-[#F3EEFC] hover:bg-[#2C2140]"
                                  >
                                    {w.active ? <CheckCircle2 size={12} className="text-[#9BE6B0]" /> : <RotateCcw size={12} />}
                                    <span>{w.active ? 'Resolve' : 'Reopen'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void sim.deletePlayerWarning(w.id)}
                                    aria-label="Delete warning record"
                                    className="grid h-7 w-7 place-items-center rounded-lg text-[#A297BC] hover:bg-[#2B151A] hover:text-[#FF8F92]"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Staff Notes */}
                    <div className="space-y-3 border-t border-white/[0.06] pt-5">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs font-semibold text-[#F3EEFC]">Internal Staff Notes</h4>
                        <span className="font-mono text-[11px] text-[#A297BC] tabular-nums">
                          {selectedPlayerNotes.length} {selectedPlayerNotes.length === 1 ? 'note' : 'notes'}
                        </span>
                      </div>

                      {canOperate && (
                        <form onSubmit={handleSubmitNote} className="space-y-2 rounded-xl bg-[#15111F] p-3.5 ring-1 ring-white/[0.06]">
                          <textarea
                            rows={2}
                            value={noteContent}
                            onChange={(e) => setNoteContent(e.target.value)}
                            maxLength={500}
                            placeholder="Add private context for other moderators (e.g. build permits, base coords, follow-ups)…"
                            className="w-full resize-none rounded-xl bg-[#08060E] px-3 py-2 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08] focus:outline-none focus:ring-[#A78BFA]/50"
                          />
                          <div className="flex items-center justify-between gap-2">
                            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[#B8AED0]">
                              <input
                                type="checkbox"
                                checked={notePinned}
                                onChange={(e) => setNotePinned(e.target.checked)}
                                className="h-3.5 w-3.5 rounded accent-[#A78BFA]"
                              />
                              <span>Pin note to top</span>
                            </label>
                            <button
                              type="submit"
                              disabled={!noteContent.trim()}
                              className="h-8 rounded-xl bg-[#7C3AED] px-3.5 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-45"
                            >
                              Save Note
                            </button>
                          </div>
                        </form>
                      )}

                      {selectedPlayerNotes.length === 0 ? (
                        <p className="py-4 text-center text-xs text-[#A297BC]">
                          No internal notes added for {selectedPlayer.name} yet.
                        </p>
                      ) : (
                        <div className="divide-y divide-white/[0.06] rounded-xl bg-[#15111F] ring-1 ring-white/[0.06]">
                          {selectedPlayerNotes.map((note) => (
                            <div key={note.id} className="flex items-start justify-between gap-3 px-4 py-3">
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-[#A297BC]">
                                  {note.pinned && (
                                    <span className="inline-flex items-center gap-1 font-medium text-[#A78BFA]">
                                      <Pin size={11} aria-hidden="true" />
                                      Pinned
                                    </span>
                                  )}
                                  <span>{note.author}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono">{formatTimestamp(note.createdAt)}</span>
                                </div>
                                <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#F3EEFC]">
                                  {note.content}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                {canOperate && (
                                  <button
                                    type="button"
                                    onClick={() => void sim.togglePlayerNotePin(note.id)}
                                    aria-label={note.pinned ? 'Unpin note' : 'Pin note'}
                                    className={`grid h-7 w-7 place-items-center rounded-lg transition-colors ${
                                      note.pinned ? 'bg-[#241A35] text-[#A78BFA]' : 'text-[#A297BC] hover:bg-white/[0.06] hover:text-[#F3EEFC]'
                                    }`}
                                  >
                                    <Pin size={12} />
                                  </button>
                                )}
                                {canAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => void sim.deletePlayerNote(note.id)}
                                    aria-label="Delete note"
                                    className="grid h-7 w-7 place-items-center rounded-lg text-[#A297BC] hover:bg-[#2B151A] hover:text-[#FF8F92]"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Inspector Tab: Access & Roles */}
                {inspectorTab === 'access' && (
                  <div className="space-y-4">
                    <div className="flex flex-col gap-3 rounded-xl bg-[#15111F] p-4 ring-1 ring-white/[0.06] sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h4 className="text-sm font-semibold text-[#F3EEFC]">Operator Privileges</h4>
                        <p className="mt-0.5 text-xs text-[#A297BC]">
                          Grants in-game Bedrock operator commands (op / deop).
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={!canAdmin}
                        onClick={() => sim.togglePlayerOp(selectedPlayer.id)}
                        className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-45 ${
                          selectedPlayer.isOperator
                            ? 'bg-[#241A35] text-[#A78BFA] ring-1 ring-[#A78BFA]/35 hover:bg-[#2C2140]'
                            : 'bg-[#1C1728] text-[#F3EEFC] ring-1 ring-white/[0.08] hover:bg-[#241A35]'
                        }`}
                      >
                        {selectedPlayer.isOperator ? <ShieldOff size={13} /> : <Shield size={13} />}
                        <span>{selectedPlayer.isOperator ? 'Revoke Operator' : 'Grant Operator'}</span>
                      </button>
                    </div>

                    <div className="flex flex-col gap-3 rounded-xl bg-[#15111F] p-4 ring-1 ring-white/[0.06] sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h4 className="text-sm font-semibold text-[#F3EEFC]">Server Allowlist</h4>
                        <p className="mt-0.5 text-xs text-[#A297BC]">
                          {selectedAllowlistId
                            ? `${selectedPlayer.name} is on the allowlist. Enforcement is currently ${sim.allowlistEnabled ? 'enabled' : 'disabled'}.`
                            : `${selectedPlayer.name} is not yet listed on the allowlist.`}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={!canAdmin}
                        onClick={() => {
                          if (selectedAllowlistId) {
                            sim.removeAllowlistEntry(selectedAllowlistId);
                          } else {
                            sim.addAllowlistEntry(selectedPlayer.name, selectedPlayer.xuid, 'Added from Players tab');
                          }
                        }}
                        className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-45 ${
                          selectedAllowlistId
                            ? 'bg-[#2B151A] text-[#FF8F92] ring-1 ring-[#FF8F92]/25 hover:bg-[#3A1B21]'
                            : 'bg-[#15251D] text-[#9BE6B0] ring-1 ring-[#9BE6B0]/25 hover:bg-[#1B3126]'
                        }`}
                      >
                        <ShieldCheck size={13} />
                        <span>{selectedAllowlistId ? 'Remove from Allowlist' : 'Add to Allowlist'}</span>
                      </button>
                    </div>

                    <div className="flex flex-col gap-3 rounded-xl bg-[#15111F] p-4 ring-1 ring-white/[0.06] sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h4 className="text-sm font-semibold text-[#F3EEFC]">Ban Status</h4>
                        <p className="mt-0.5 text-xs text-[#A297BC]">
                          {selectedBan
                            ? `Banned by ${selectedBan.createdBy}: ${selectedBan.reason}`
                            : 'No active ban on record.'}
                        </p>
                      </div>
                      {selectedBan ? (
                        <button
                          type="button"
                          disabled={!canAdmin}
                          onClick={() => sim.unbanEntry(selectedBan.id)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#15251D] px-3.5 text-xs font-semibold text-[#9BE6B0] ring-1 ring-[#9BE6B0]/25 hover:bg-[#1B3126] disabled:opacity-45"
                        >
                          <UserCheck size={13} />
                          <span>Unban Player</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setWorkspaceTab('bans')}
                          className="nether-btn nether-btn--quiet h-9 px-3.5 text-xs whitespace-nowrap"
                        >
                          Open Bans Tab
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Inspector Tab: Session Timeline */}
                {inspectorTab === 'timeline' && (
                  <div className="space-y-5">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-xs font-semibold text-[#F3EEFC]">Recent Sessions</h4>
                        <span className="font-mono text-[11px] text-[#A297BC] tabular-nums">
                          First seen {formatTimestamp(selectedPlayer.firstSeenAt)}
                        </span>
                      </div>
                      {currentSessionDuration === null && selectedPlayerSessions.length === 0 ? (
                        <p className="py-3 text-xs text-[#A297BC]">
                          Session duration bars will appear as this player joins and leaves the server.
                        </p>
                      ) : (
                        <div className="space-y-2 rounded-xl bg-[#15111F] p-4 ring-1 ring-white/[0.06]">
                          {currentSessionDuration !== null && (
                            <div className="flex items-center gap-3 text-xs">
                              <span className="w-24 shrink-0 font-mono text-[11px] text-[#9BE6B0]">Live now</span>
                              <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                                <div
                                  className="h-full rounded-full bg-[#9BE6B0]"
                                  style={{ width: `${Math.max(6, Math.min(100, (currentSessionDuration / maxSessionBarSeconds) * 100))}%` }}
                                />
                              </div>
                              <span className="w-16 shrink-0 text-right font-mono text-[11px] text-[#9BE6B0] tabular-nums">
                                {formatCompactPlaytime(currentSessionDuration)}
                              </span>
                            </div>
                          )}
                          {selectedPlayerSessions.map((sess) => (
                            <div key={sess.id} className="flex items-center gap-3 text-xs">
                              <span className="w-24 shrink-0 font-mono text-[11px] text-[#A297BC] tabular-nums">
                                {formatTimestamp(sess.startedAt)}
                              </span>
                              <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                                <div
                                  className="h-full rounded-full bg-[#A78BFA]/75"
                                  style={{ width: `${Math.max(6, Math.min(100, (sess.durationSeconds / maxSessionBarSeconds) * 100))}%` }}
                                />
                              </div>
                              <span className="w-16 shrink-0 text-right font-mono text-[11px] text-[#F3EEFC] tabular-nums">
                                {formatCompactPlaytime(sess.durationSeconds)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2.5">
                      <h4 className="text-xs font-semibold text-[#F3EEFC]">Player Event Log</h4>
                      {selectedPlayerEvents.length === 0 ? (
                        <p className="py-3 text-xs text-[#A297BC]">No recorded events for {selectedPlayer.name} yet.</p>
                      ) : (
                        <div className="divide-y divide-white/[0.05] rounded-xl bg-[#15111F] ring-1 ring-white/[0.06]">
                          {selectedPlayerEvents.slice(0, 20).map((ev) => {
                            const info = eventPresentation(ev.type);
                            return (
                              <div key={ev.id} className="flex items-start gap-3 px-4 py-2.5 text-xs">
                                <span className={`mt-0.5 shrink-0 ${info.color}`}>{info.icon}</span>
                                <div className="min-w-0 flex-1">
                                  <p className="text-[#F3EEFC]">{ev.summary}</p>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[#A297BC]">
                                    <span className={info.color}>{info.label}</span>
                                    <span aria-hidden="true">·</span>
                                    <span>by {ev.actor}</span>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono">{formatTimestamp(ev.timestamp)}</span>
                                    {ev.durationSeconds !== null && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="font-mono tabular-nums">{formatCompactPlaytime(ev.durationSeconds)}</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Section: Live Feed */}
      {workspaceTab === 'feed' && (
        <section aria-label="Live player event feed" className="nc-surface overflow-hidden rounded-2xl">
          <div className="flex flex-col gap-3 border-b border-white/[0.06] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'all', label: 'All Events' },
                  { id: 'presence', label: 'Joins & Leaves' },
                  { id: 'moderation', label: 'Moderation' },
                  { id: 'notes', label: 'Notes & Whispers' },
                  { id: 'presets', label: 'Presets & Bulk' },
                ] as const
              ).map((chip) => {
                const active = feedFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setFeedFilter(chip.id)}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-[#241A35] text-[#F3EEFC] ring-1 ring-[#A78BFA]/35'
                        : 'text-[#A297BC] hover:bg-white/[0.04] hover:text-[#F3EEFC]'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
            <div className="relative w-full sm:w-64">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#A297BC]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={feedQuery}
                onChange={(e) => setFeedQuery(e.target.value)}
                placeholder="Filter feed…"
                aria-label="Filter live event feed"
                className="h-9 w-full rounded-xl bg-[#08060E] pl-9 pr-3 text-xs text-[#F3EEFC] placeholder:text-[#A297BC]/70 ring-1 ring-white/[0.08] focus:outline-none focus:ring-[#A78BFA]/50"
              />
            </div>
          </div>

          {filteredFeedEvents.length === 0 ? (
            <div className="p-8">
              <NebulaEmptyState
                motif="archive"
                compact
                title="No matching activity"
                description="Live player joins, leaves, moderation actions, warnings, notes, and bulk commands stream here in real time."
              />
            </div>
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {filteredFeedEvents.map((ev) => {
                const info = eventPresentation(ev.type);
                return (
                  <div key={ev.id} className="flex items-start justify-between gap-4 px-5 py-3.5 hover:bg-white/[0.02]">
                    <div className="flex min-w-0 items-start gap-3">
                      <span className={`mt-0.5 shrink-0 ${info.color}`}>{info.icon}</span>
                      <div className="min-w-0">
                        <p className="text-sm text-[#F3EEFC]">{ev.summary}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#A297BC]">
                          <span className={info.color}>{info.label}</span>
                          <span aria-hidden="true">·</span>
                          {sim.players.some((p) => p.name.toLowerCase() === ev.playerName.toLowerCase()) ? (
                            <button
                              type="button"
                              onClick={() => handleJumpToPlayerName(ev.playerName)}
                              className="text-[#F3EEFC] hover:text-[#A78BFA] hover:underline"
                            >
                              {ev.playerName}
                            </button>
                          ) : (
                            <span>{ev.playerName}</span>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>by {ev.actor}</span>
                          {ev.durationSeconds !== null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                session {formatCompactPlaytime(ev.durationSeconds)}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-[#A297BC] tabular-nums whitespace-nowrap">
                      {formatRelativeTime(ev.timestamp, nowMs)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Section: Analytics & Insights */}
      {workspaceTab === 'analytics' && (
        <PlayerAnalyticsPanel sim={sim} onSelectPlayer={handleJumpToPlayerName} />
      )}

      {/* Section: Toolkit (Waypoints, Announcements, Kits, Macros) */}
      {workspaceTab === 'toolkit' && <PlayerToolkitPanel sim={sim} />}

      {/* Section: Unified Allowlist / Bans */}
      {(workspaceTab === 'allowlist' || workspaceTab === 'bans') && (
        <AllowlistBanManager
          key={workspaceTab}
          sim={sim}
          initialTab={workspaceTab === 'bans' ? 'bans' : 'allowlist'}
        />
      )}

      {/* Section: Moderation Policy, Webhooks & Exports */}
      {workspaceTab === 'policy' && <PlayerPolicyPanel sim={sim} />}
    </div>
  );
}
