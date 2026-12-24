import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  Check,
  Clock,
  Copy,
  Heart,
  MessageSquare,
  Navigation,
  Search,
  Send,
  Shield,
  ShieldOff,
  Sliders,
  Sparkles,
  Terminal,
  User,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { BanDurationPreset, GameMode, ManagedPlayer, PanelRole, PlayerActionPayload, ServerLifecycle } from '../types/panel.ts';
import { formatCompactPlaytime, formatTimestamp } from '../state/panelSimulationCore.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import { getInteractiveButtonProps } from '../motion/motionPresets.ts';
import { BedrockAvatar } from './BedrockAvatar.tsx';
import { NebulaEmptyState } from './NebulaEmptyState.tsx';

type RosterFilter = 'all' | 'online' | 'operators' | 'offline';

interface PlayerRosterDrawerProps {
  open: boolean;
  onClose: () => void;
  players: ManagedPlayer[];
  maxPlayers: number;
  serverStatus: ServerLifecycle;
  role: PanelRole;
  canOperate: boolean;
  canAdmin: boolean;
  backendConnected?: boolean;
  activeWorldName: string;
  onToggleOp: (playerId: string) => void;
  onTogglePresence?: (playerId: string) => void;
  onKickPlayer: (playerId: string) => void;
  onWhisperPlayer: (playerId: string, message: string) => void;
  onPlayerAction?: (playerId: string, payload: PlayerActionPayload) => Promise<boolean> | void;
  onBanPlayer?: (params: { name: string; xuid: string; reason: string; duration: BanDurationPreset }) => { ok: boolean; error?: string };
  onCopyText: (value: string, label: string) => void | Promise<void>;
  onOpenConsole: () => void;
  onOpenModeration?: () => void;
}

const AVATAR_PALETTES = [
  { bg: 'bg-[#241A35]', ring: 'rgba(167, 139, 250, 0.35)', text: '#DDD6FE' },
  { bg: 'bg-[#15251D]', ring: 'rgba(155, 230, 176, 0.32)', text: '#BBF7D0' },
  { bg: 'bg-[#13222B]', ring: 'rgba(105, 229, 234, 0.32)', text: '#A5F3FC' },
  { bg: 'bg-[#2D1E18]', ring: 'rgba(255, 184, 117, 0.34)', text: '#FED7AA' },
  { bg: 'bg-[#2B1722]', ring: 'rgba(255, 143, 146, 0.32)', text: '#FECDD3' },
];

export function getPlayerAvatarPalette(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTES[hash % AVATAR_PALETTES.length];
}

export function getPlayerInitials(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9]/g, '');
  return (cleaned.slice(0, 2) || 'PL').toUpperCase();
}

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
      <span className="inline-flex items-end gap-[2px] h-2.5" aria-hidden="true">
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

export function PlayerRosterDrawer({
  open,
  onClose,
  players,
  maxPlayers,
  serverStatus,
  role,
  canOperate,
  canAdmin,
  backendConnected = false,
  activeWorldName,
  onToggleOp,
  onTogglePresence: _onTogglePresence,
  onKickPlayer,
  onWhisperPlayer,
  onPlayerAction,
  onBanPlayer,
  onCopyText,
  onOpenConsole,
  onOpenModeration,
}: PlayerRosterDrawerProps) {
  const { reducedMotion, isTouch } = useNebulaMotion();
  const [filter, setFilter] = useState<RosterFilter>('all');
  const [query, setQuery] = useState('');
  const [whisperTargetId, setWhisperTargetId] = useState<string | null>(null);
  const [whisperText, setWhisperText] = useState('');
  const [actionsTargetId, setActionsTargetId] = useState<string | null>(null);
  const [tpTargetByPlayer, setTpTargetByPlayer] = useState<Record<string, string>>({});
  const [giveItemByPlayer, setGiveItemByPlayer] = useState<Record<string, string>>({});
  const [giveAmountByPlayer, setGiveAmountByPlayer] = useState<Record<string, number>>({});
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [banTargetId, setBanTargetId] = useState<string | null>(null);
  const [banReason, setBanReason] = useState('');
  const [banDuration, setBanDuration] = useState<BanDurationPreset>('24h');
  const [expandedSkinPlayerId, setExpandedSkinPlayerId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const isViewer = role === 'viewer';
  const serverRunning = serverStatus === 'running';
  const onlinePlayers = useMemo(
    () => (serverRunning ? players.filter((p) => p.online) : []),
    [players, serverRunning],
  );
  const onlineCount = onlinePlayers.length;
  const opCount = players.filter((p) => p.isOperator).length;
  const offlineCount = players.length - onlineCount;

  useEffect(() => {
    if (!open || !serverRunning || typeof window === 'undefined') return undefined;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [open, serverRunning]);

  useEffect(() => {
    if (!open) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => closeBtnRef.current?.focus(), 60);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const filteredPlayers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...players]
      .sort((a, b) => {
        const aOn = serverRunning && a.online ? 1 : 0;
        const bOn = serverRunning && b.online ? 1 : 0;
        if (aOn !== bOn) return bOn - aOn;
        if (a.isOperator !== b.isOperator) return b.isOperator ? 1 : -1;
        return a.name.localeCompare(b.name);
      })
      .filter((player) => {
        const isOnline = serverRunning && player.online;
        if (filter === 'online' && !isOnline) return false;
        if (filter === 'operators' && !player.isOperator) return false;
        if (filter === 'offline' && isOnline) return false;
        if (!q) return true;
        return (
          player.name.toLowerCase().includes(q) ||
          (!isViewer && player.xuid.includes(q))
        );
      });
  }, [filter, isViewer, players, query, serverRunning]);

  const handleCopyXuid = (player: ManagedPlayer) => {
    if (isViewer) return;
    void onCopyText(player.xuid, `${player.name} XUID`);
    setCopiedId(player.id);
    window.setTimeout(() => setCopiedId((curr) => (curr === player.id ? null : curr)), 1500);
  };

  const handleSendWhisper = (player: ManagedPlayer) => {
    const trimmed = whisperText.trim();
    if (!trimmed) return;
    onWhisperPlayer(player.id, trimmed);
    setWhisperText('');
    setWhisperTargetId(null);
  };

  const handleConfirmBan = (player: ManagedPlayer) => {
    if (!onBanPlayer) return;
    const res = onBanPlayer({
      name: player.name,
      xuid: player.xuid,
      reason: banReason.trim() || 'Banned from live roster',
      duration: banDuration,
    });
    if (res.ok) {
      setBanTargetId(null);
      setBanReason('');
      setBanDuration('24h');
    }
  };

  const triggerQuickAction = async (player: ManagedPlayer, payload: PlayerActionPayload, busyTag: string) => {
    if (!onPlayerAction || actionBusy) return;
    setActionBusy(`${player.id}:${busyTag}`);
    try {
      await onPlayerAction(player.id, payload);
    } finally {
      setActionBusy(null);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Live player roster"
        >
          {/* Scrim */}
          <motion.div
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.18 }}
            onClick={onClose}
            className="absolute inset-0 bg-[#06040D]/84"
            aria-hidden="true"
          />

          {/* Slide-over panel */}
          <motion.aside
            initial={reducedMotion ? { opacity: 0 } : { x: '100%', opacity: 0.9 }}
            animate={{ x: 0, opacity: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { x: '100%', opacity: 0.9 }}
            transition={
              reducedMotion
                ? { duration: 0.08 }
                : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }
            }
            className="relative z-10 flex h-full w-full max-w-[420px] flex-col border-l border-white/[0.08] bg-[#08060E] text-[#F3EEFC] shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Users size={16} className="text-[#A78BFA] shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-bold tracking-tight text-[#F3EEFC]">Player Roster</h2>
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-[#A297BC] tabular-nums">
                  <span className={serverRunning ? 'text-[#9BE6B0] font-medium' : 'text-[#A297BC]'}>
                    {onlineCount} / {maxPlayers} online
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{activeWorldName}</span>
                </p>
              </div>
              <motion.button
                ref={closeBtnRef}
                type="button"
                aria-label="Close player roster"
                {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
                onClick={onClose}
                className="icon-button shrink-0"
              >
                <X size={16} />
              </motion.button>
            </div>

            {/* Search & Filter */}
            <div className="space-y-3 border-b border-white/[0.06] px-5 py-3.5">
              <div className="relative">
                <Search
                  size={14}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#A297BC]"
                />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={isViewer ? 'Search players...' : 'Search name or XUID...'}
                  className="nether-input !pl-9 !py-2 text-xs"
                  aria-label="Search player roster"
                />
              </div>

              <div className="nc-segmented w-full" role="tablist" aria-label="Filter players">
                {(
                  [
                    { id: 'all', label: `All (${players.length})` },
                    { id: 'online', label: `Online (${onlineCount})` },
                    { id: 'operators', label: `Ops (${opCount})` },
                    { id: 'offline', label: `Off (${offlineCount})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={filter === item.id}
                    onClick={() => setFilter(item.id)}
                    className={`nc-segmented__btn flex-1 !min-h-[30px] !px-2 !text-[11px] font-mono tabular-nums ${
                      filter === item.id ? 'is-active' : ''
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Offline banner */}
            {!serverRunning && (
              <div className="mx-5 mt-3 rounded-xl bg-[#1C1728] px-3.5 py-2.5 text-xs text-[#B8AED0] ring-1 ring-white/[0.06]">
                Server is currently <span className="font-semibold text-[#F3EEFC] capitalize">{serverStatus}</span>. Start the server to see live player connections and send whispers or kicks.
              </div>
            )}

            {/* Player list */}
            <div className="flex-1 overflow-y-auto px-5 py-3">
              {filteredPlayers.length === 0 ? (
                <NebulaEmptyState
                  compact
                  motif="checks"
                  title="No matching players"
                  description="Try clearing the search query or switching roster filters."
                  actionLabel="Reset filter"
                  onAction={() => {
                    setFilter('all');
                    setQuery('');
                  }}
                />
              ) : (
                <ul className="divide-y divide-white/[0.05]">
                  {filteredPlayers.map((player) => {
                    const isOnline = serverRunning && player.online;
                    const palette = getPlayerAvatarPalette(player.name);
                    const whisperOpen = whisperTargetId === player.id;
                    const actionsOpen = actionsTargetId === player.id;
                    const banOpen = banTargetId === player.id;
                    const skinOpen = expandedSkinPlayerId === player.id;
                    const isCopied = copiedId === player.id;
                    const sessionStartedMs = isOnline && player.sessionStartedAt ? Date.parse(player.sessionStartedAt) : Number.NaN;
                    const sessionSeconds = isOnline && !Number.isNaN(sessionStartedMs)
                      ? Math.max(0, Math.floor((nowMs - sessionStartedMs) / 1000))
                      : 0;
                    const baseTotalSeconds = typeof player.totalPlaytimeSeconds === 'number' && Number.isFinite(player.totalPlaytimeSeconds)
                      ? Math.max(0, Math.floor(player.totalPlaytimeSeconds))
                      : 0;
                    const liveTotalSeconds = baseTotalSeconds + sessionSeconds;
                    const otherOnlinePlayers = onlinePlayers.filter((candidate) => candidate.id !== player.id);
                    const selectedTpTarget = tpTargetByPlayer[player.id] && otherOnlinePlayers.some((c) => c.name === tpTargetByPlayer[player.id])
                      ? tpTargetByPlayer[player.id]!
                      : (otherOnlinePlayers[0]?.name ?? '');

                    return (
                      <li key={player.id} className="py-3.5 first:pt-1">
                        <div className="flex items-start gap-3">
                          {/* Avatar */}
                          <BedrockAvatar
                            name={player.name}
                            avatarKey={player.id}
                            backendConnected={backendConnected}
                            style="face"
                            sizeClass={`h-10 w-10 ${isOnline ? '' : 'opacity-70'}`}
                            pixelSize={64}
                            roundedClass="rounded-[13px]"
                            fallbackClassName={`${palette.bg} font-mono text-xs font-bold ring-1 ring-white/15`}
                            badge={
                              player.isOperator ? (
                                <span
                                  title="Operator"
                                  className="absolute -bottom-1 -right-1 grid h-4 w-4 place-items-center rounded-md bg-[#2C2140] text-[#A78BFA] ring-2 ring-[#08060E]"
                                >
                                  <Shield size={9} aria-hidden="true" />
                                </span>
                              ) : null
                            }
                          />

                          {/* Identity & metadata */}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-sm font-semibold text-[#F3EEFC]">
                                {player.name}
                              </span>
                              <PingMeter pingMs={isOnline ? player.pingMs : null} />
                            </div>

                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[#A297BC]">
                              <span className={isOnline ? 'text-[#9BE6B0]' : 'text-[#A297BC]'}>
                                {isOnline ? 'Online' : 'Offline'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{player.isOperator ? 'Operator' : 'Member'}</span>
                              {!isOnline && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    Seen {formatTimestamp(player.lastSeenAt)}
                                  </span>
                                </>
                              )}
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-[#A297BC]">
                              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                                <Clock size={10} className={isOnline ? 'text-[#69E5EA]' : 'text-[#A297BC]'} aria-hidden="true" />
                                {isOnline ? `Session ${formatCompactPlaytime(sessionSeconds)}` : 'Total playtime'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums text-[#B8AED0]">
                                {isOnline ? `Total ${formatCompactPlaytime(liveTotalSeconds)}` : formatCompactPlaytime(liveTotalSeconds)}
                              </span>
                            </div>

                            <div className="mt-1.5 flex items-center gap-2">
                              <span className="truncate font-mono text-[11px] text-[#A297BC] tabular-nums">
                                XUID {isViewer ? '••••••••••••' : player.xuid}
                              </span>
                              {!isViewer && (
                                <button
                                  type="button"
                                  aria-label={`Copy ${player.name} XUID`}
                                  onClick={() => handleCopyXuid(player)}
                                  className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium text-[#B8AED0] hover:bg-[#1C1728] hover:text-[#F3EEFC] transition-colors shrink-0"
                                >
                                  {isCopied ? (
                                    <>
                                      <Check size={10} className="text-[#9BE6B0]" />
                                      Copied
                                    </>
                                  ) : (
                                    <>
                                      <Copy size={10} />
                                      Copy
                                    </>
                                  )}
                                </button>
                              )}
                            </div>

                            {/* Quick action bar */}
                            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                              {isOnline && canOperate && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setWhisperTargetId((curr) => (curr === player.id ? null : player.id));
                                    setWhisperText('');
                                  }}
                                  className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                                    whisperOpen
                                      ? 'bg-[#A78BFA]/20 text-[#DDD6FE]'
                                      : 'bg-[#1C1728] text-[#B8AED0] hover:bg-[#241A35] hover:text-[#F3EEFC]'
                                  }`}
                                >
                                  <MessageSquare size={11} aria-hidden="true" />
                                  Whisper
                                </button>
                              )}

                              {canAdmin && (
                                <button
                                  type="button"
                                  onClick={() => onToggleOp(player.id)}
                                  className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#1C1728] px-2.5 text-[11px] font-medium text-[#B8AED0] hover:bg-[#241A35] hover:text-[#F3EEFC] transition-colors whitespace-nowrap shrink-0"
                                >
                                  {player.isOperator ? (
                                    <>
                                      <ShieldOff size={11} aria-hidden="true" />
                                      De-op
                                    </>
                                  ) : (
                                    <>
                                      <Shield size={11} aria-hidden="true" />
                                      Make Op
                                    </>
                                  )}
                                </button>
                              )}

                              {isOnline && canOperate && (
                                <button
                                  type="button"
                                  onClick={() => onKickPlayer(player.id)}
                                  className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#FF8F92]/10 px-2.5 text-[11px] font-medium text-[#FF8F92] hover:bg-[#FF8F92]/20 transition-colors whitespace-nowrap shrink-0"
                                >
                                  <UserMinus size={11} aria-hidden="true" />
                                  Kick
                                </button>
                              )}

                              {canAdmin && onBanPlayer && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setBanTargetId((curr) => (curr === player.id ? null : player.id));
                                    setWhisperTargetId(null);
                                    setBanReason('');
                                  }}
                                  className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                                    banOpen
                                      ? 'bg-[#FF8F92]/24 text-[#FFE4E6]'
                                      : 'bg-[#1C1728] text-[#FF8F92] hover:bg-[#FF8F92]/16'
                                  }`}
                                >
                                  <Ban size={11} aria-hidden="true" />
                                  Ban
                                </button>
                              )}
                              {isOnline && canOperate && onPlayerAction && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActionsTargetId((curr) => (curr === player.id ? null : player.id));
                                    setWhisperTargetId(null);
                                  }}
                                  className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                                    actionsOpen
                                      ? 'bg-[#69E5EA]/20 text-[#A5F3FC]'
                                      : 'bg-[#1C1728] text-[#B8AED0] hover:bg-[#241A35] hover:text-[#F3EEFC]'
                                  }`}
                                >
                                  <Sliders size={11} aria-hidden="true" />
                                  Actions
                                </button>
                              )}

                              {backendConnected && (
                                <button
                                  type="button"
                                  onClick={() => setExpandedSkinPlayerId((curr) => (curr === player.id ? null : player.id))}
                                  className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                                    skinOpen
                                      ? 'bg-[#69E5EA]/20 text-[#A5F3FC]'
                                      : 'bg-[#1C1728] text-[#B8AED0] hover:bg-[#241A35] hover:text-[#F3EEFC]'
                                  }`}
                                >
                                  <User size={11} aria-hidden="true" />
                                  Skin
                                </button>
                              )}
                            </div>

                            {/* Quick Player Actions (Gamemode, Heal, Clear FX, TP) */}
                            <AnimatePresence initial={false}>
                              {actionsOpen && isOnline && canOperate && onPlayerAction && (
                                <motion.div
                                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                  animate={{ opacity: 1, height: 'auto' }}
                                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                  transition={{ duration: reducedMotion ? 0.01 : 0.18 }}
                                  className="mt-2.5 space-y-2.5 overflow-hidden rounded-xl bg-[#181326] p-3 ring-1 ring-white/[0.06]"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[11px] font-semibold text-[#B8AED0]">Gamemode</span>
                                    <div className="flex flex-wrap items-center gap-1">
                                      {(['survival', 'creative', 'adventure', 'spectator'] as const).map((gm) => (
                                        <button
                                          key={gm}
                                          type="button"
                                          disabled={actionBusy !== null}
                                          onClick={() => { void triggerQuickAction(player, { action: 'gamemode', gamemode: gm }, gm); }}
                                          className="rounded-md bg-[#08060E] px-2 py-1 text-[10.5px] font-medium capitalize text-[#CEC6E2] hover:bg-[#241A35] hover:text-[#F3EEFC] disabled:opacity-50 transition-colors"
                                        >
                                          {gm}
                                        </button>
                                      ))}
                                    </div>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={actionBusy !== null}
                                      onClick={() => { void triggerQuickAction(player, { action: 'heal' }, 'heal'); }}
                                      className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#9BE6B0]/12 px-2.5 text-[11px] font-medium text-[#9BE6B0] hover:bg-[#9BE6B0]/22 disabled:opacity-50 transition-colors"
                                    >
                                      <Heart size={11} aria-hidden="true" />
                                      Heal &amp; Feed
                                    </button>
                                    <button
                                      type="button"
                                      disabled={actionBusy !== null}
                                      onClick={() => { void triggerQuickAction(player, { action: 'clear-effects' }, 'clear'); }}
                                      className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#08060E] px-2.5 text-[11px] font-medium text-[#B8AED0] hover:bg-[#241A35] hover:text-[#F3EEFC] disabled:opacity-50 transition-colors"
                                    >
                                      <Sparkles size={11} aria-hidden="true" />
                                      Clear Effects
                                    </button>
                                    <button
                                      type="button"
                                      disabled={actionBusy !== null}
                                      onClick={() => { void triggerQuickAction(player, { action: 'give-xp', levels: 5 }, 'give-xp'); }}
                                      className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#08060E] px-2.5 text-[11px] font-medium text-[#69E5EA] hover:bg-[#241A35] disabled:opacity-50 transition-colors"
                                    >
                                      +5 XP
                                    </button>
                                    <button
                                      type="button"
                                      disabled={actionBusy !== null}
                                      onClick={() => { void triggerQuickAction(player, { action: 'tp-spawn' }, 'tp-spawn'); }}
                                      className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#08060E] px-2.5 text-[11px] font-medium text-[#B8AED0] hover:bg-[#241A35] hover:text-[#F3EEFC] disabled:opacity-50 transition-colors"
                                    >
                                      TP Spawn
                                    </button>
                                    <button
                                      type="button"
                                      disabled={actionBusy !== null}
                                      onClick={() => { void triggerQuickAction(player, { action: 'clear-inventory' }, 'clear-inv'); }}
                                      className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#08060E] px-2.5 text-[11px] font-medium text-[#F5B041] hover:bg-[#241A35] disabled:opacity-50 transition-colors"
                                    >
                                      Clear Inv
                                    </button>
                                    <button
                                      type="button"
                                      disabled={actionBusy !== null}
                                      onClick={() => { void triggerQuickAction(player, { action: 'kill' }, 'kill'); }}
                                      className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-[#F06B7E]/12 px-2.5 text-[11px] font-medium text-[#F06B7E] hover:bg-[#F06B7E]/22 disabled:opacity-50 transition-colors"
                                    >
                                      Kill
                                    </button>
                                  </div>

                                  <div className="flex items-center gap-1.5 pt-1 border-t border-white/[0.05]">
                                    <input
                                      type="text"
                                      aria-label={`Item to give ${player.name}`}
                                      placeholder="Item (e.g. diamond)"
                                      value={giveItemByPlayer[player.id] ?? ''}
                                      onChange={(e) => setGiveItemByPlayer((prev) => ({ ...prev, [player.id]: e.target.value }))}
                                      className="nether-input !py-1 !px-2 text-xs flex-1 min-w-0"
                                    />
                                    <input
                                      type="number"
                                      min={1}
                                      max={64}
                                      aria-label={`Amount to give ${player.name}`}
                                      value={giveAmountByPlayer[player.id] ?? 1}
                                      onChange={(e) => setGiveAmountByPlayer((prev) => ({ ...prev, [player.id]: Math.max(1, Math.min(64, Number(e.target.value) || 1)) }))}
                                      className="nether-input !py-1 !px-2 text-xs w-14 font-mono"
                                    />
                                    <button
                                      type="button"
                                      disabled={actionBusy !== null || !(giveItemByPlayer[player.id] ?? '').trim()}
                                      onClick={() => {
                                        const item = (giveItemByPlayer[player.id] ?? '').trim();
                                        if (!item) return;
                                        void triggerQuickAction(player, { action: 'give', item, amount: giveAmountByPlayer[player.id] ?? 1 }, 'give');
                                      }}
                                      className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#8C70FF]/20 px-2.5 text-[11px] font-semibold text-[#C8B9FF] hover:bg-[#8C70FF]/30 disabled:opacity-50 transition-colors"
                                    >
                                      Give
                                    </button>
                                  </div>

                                  {otherOnlinePlayers.length > 0 && (
                                    <div className="flex items-center gap-2 pt-1 border-t border-white/[0.05]">
                                      <select
                                        aria-label={`Teleport ${player.name} to player`}
                                        value={selectedTpTarget}
                                        onChange={(e) => setTpTargetByPlayer((prev) => ({ ...prev, [player.id]: e.target.value }))}
                                        className="nether-input !py-1 !px-2 text-xs flex-1"
                                      >
                                        {otherOnlinePlayers.map((target) => (
                                          <option key={target.id} value={target.name}>
                                            TP to {target.name}
                                          </option>
                                        ))}
                                      </select>
                                      <button
                                        type="button"
                                        disabled={!selectedTpTarget || actionBusy !== null}
                                        onClick={() => {
                                          if (!selectedTpTarget) return;
                                          void triggerQuickAction(player, { action: 'tp-player', targetName: selectedTpTarget }, 'tp');
                                        }}
                                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-[#69E5EA]/15 px-2.5 text-[11px] font-semibold text-[#69E5EA] hover:bg-[#69E5EA]/25 disabled:opacity-50 transition-colors"
                                      >
                                        <Navigation size={11} aria-hidden="true" />
                                        Teleport
                                      </button>
                                    </div>
                                  )}
                                </motion.div>
                              )}
                            </AnimatePresence>

                            {/* Expandable 3D Skin Bust Preview */}
                            <AnimatePresence initial={false}>
                              {skinOpen && backendConnected && (
                                <motion.div
                                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                  animate={{ opacity: 1, height: 'auto' }}
                                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                  transition={{ duration: reducedMotion ? 0.01 : 0.18 }}
                                  className="mt-2.5 flex items-center gap-3 overflow-hidden rounded-xl bg-[#181326] p-3 ring-1 ring-white/[0.06]"
                                >
                                  <BedrockAvatar
                                    name={player.name}
                                    avatarKey={player.id}
                                    backendConnected={backendConnected}
                                    style="bust"
                                    sizeClass="h-20 w-20"
                                    pixelSize={128}
                                    roundedClass="rounded-xl"
                                  />
                                  <div className="min-w-0 text-xs">
                                    <div className="font-semibold text-[#F3EEFC] truncate">{player.name}</div>
                                    <div className="mt-0.5 text-[11px] text-[#A297BC]">
                                      Bedrock skin bust via mc-api.io
                                    </div>
                                    <div className="mt-1 font-mono text-[10.5px] text-[#69E5EA]">
                                      {player.isOperator ? 'Operator permissions active' : 'Standard player'}
                                    </div>
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>

                            {/* Inline Ban confirmation */}
                            <AnimatePresence initial={false}>
                              {banOpen && canAdmin && onBanPlayer && (
                                <motion.form
                                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                  animate={{ opacity: 1, height: 'auto' }}
                                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                  transition={{ duration: reducedMotion ? 0.01 : 0.18 }}
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    handleConfirmBan(player);
                                  }}
                                  className="mt-2.5 space-y-2 overflow-hidden rounded-xl bg-[#1A111A] p-2.5 ring-1 ring-[#FF8F92]/25"
                                >
                                  <input
                                    type="text"
                                    value={banReason}
                                    onChange={(e) => setBanReason(e.target.value)}
                                    placeholder={`Reason for banning ${player.name}...`}
                                    className="nether-input !py-1.5 !px-2.5 text-xs w-full"
                                    autoFocus
                                  />
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1">
                                      {(['1h', '24h', '7d', 'permanent'] as const).map((preset) => (
                                        <button
                                          key={preset}
                                          type="button"
                                          onClick={() => setBanDuration(preset)}
                                          className={`rounded-md px-2 py-1 font-mono text-[10.5px] transition-colors ${
                                            banDuration === preset
                                              ? 'bg-[#FF8F92]/25 text-[#FFE4E6]'
                                              : 'bg-[#08060E] text-[#A297BC] hover:text-[#F3EEFC]'
                                          }`}
                                        >
                                          {preset === 'permanent' ? 'Perm' : preset}
                                        </button>
                                      ))}
                                    </div>
                                    <button
                                      type="submit"
                                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-[#D94B57] px-2.5 text-[11px] font-semibold text-white hover:bg-[#C13D48] transition-colors whitespace-nowrap"
                                    >
                                      <Ban size={11} aria-hidden="true" />
                                      Confirm
                                    </button>
                                  </div>
                                </motion.form>
                              )}
                            </AnimatePresence>

                            {/* Inline Whisper composer */}
                            <AnimatePresence initial={false}>
                              {whisperOpen && isOnline && canOperate && (
                                <motion.form
                                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                  animate={{ opacity: 1, height: 'auto' }}
                                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
                                  transition={{ duration: reducedMotion ? 0.01 : 0.18 }}
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    handleSendWhisper(player);
                                  }}
                                  className="mt-2.5 flex items-center gap-2 overflow-hidden"
                                >
                                  <input
                                    type="text"
                                    value={whisperText}
                                    onChange={(e) => setWhisperText(e.target.value)}
                                    placeholder={`Message ${player.name}...`}
                                    className="nether-input !py-1.5 !px-2.5 text-xs flex-1"
                                    autoFocus
                                  />
                                  <button
                                    type="submit"
                                    disabled={!whisperText.trim()}
                                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[#7C3AED] px-2.5 text-[11px] font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-45 transition-colors whitespace-nowrap"
                                  >
                                    <Send size={11} aria-hidden="true" />
                                    Send
                                  </button>
                                </motion.form>
                              )}
                            </AnimatePresence>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] bg-[#15111F] px-5 py-3.5">
              {onOpenModeration ? (
                <button
                  type="button"
                  onClick={() => {
                    onOpenModeration();
                    onClose();
                  }}
                  className="text-xs font-medium text-[#A78BFA] hover:text-[#F3EEFC] transition-colors whitespace-nowrap"
                >
                  Allowlist &amp; Bans &rarr;
                </button>
              ) : (
                <span className="text-[11px] text-[#A297BC]">
                  {isViewer ? 'Viewer mode · read-only roster' : 'Actions log to Bedrock Console'}
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  onOpenConsole();
                  onClose();
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#1C1728] px-3 text-xs font-semibold text-[#F3EEFC] ring-1 ring-white/[0.08] hover:bg-[#241A35] transition-colors whitespace-nowrap"
              >
                <Terminal size={13} className="text-[#A78BFA]" aria-hidden="true" />
                Open Console
              </button>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
