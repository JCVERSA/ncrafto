import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  Check,
  Copy,
  MessageSquare,
  Search,
  Send,
  Shield,
  ShieldOff,
  Terminal,
  User,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { BanDurationPreset, ManagedPlayer, PanelRole, ServerLifecycle } from '../types/panel.ts';
import { formatTimestamp } from '../state/panelSimulationCore.ts';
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
  onBanPlayer?: (params: { name: string; xuid: string; reason: string; duration: BanDurationPreset }) => { ok: boolean; error?: string };
  onCopyText: (value: string, label: string) => void | Promise<void>;
  onOpenConsole: () => void;
  onOpenModeration?: () => void;
}

const AVATAR_PALETTES = [
  { bg: 'from-[#2F214C] to-[#1A142B]', ring: 'rgba(167, 139, 250, 0.35)', text: '#DDD6FE' },
  { bg: 'from-[#1B372B] to-[#12201C]', ring: 'rgba(155, 230, 176, 0.32)', text: '#BBF7D0' },
  { bg: 'from-[#19343D] to-[#112028]', ring: 'rgba(105, 229, 234, 0.32)', text: '#A5F3FC' },
  { bg: 'from-[#3C251C] to-[#231515]', ring: 'rgba(255, 184, 117, 0.34)', text: '#FED7AA' },
  { bg: 'from-[#381C2C] to-[#1F1220]', ring: 'rgba(255, 143, 146, 0.32)', text: '#FECDD3' },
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
  if (pingMs === null) return { color: 'text-[#8D83A6]', barClass: 'bg-white/[0.12]', bars: 0 };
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
  const [banTargetId, setBanTargetId] = useState<string | null>(null);
  const [banReason, setBanReason] = useState('');
  const [banDuration, setBanDuration] = useState<BanDurationPreset>('24h');
  const [expandedSkinPlayerId, setExpandedSkinPlayerId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const isViewer = role === 'viewer';
  const serverRunning = serverStatus === 'running';
  const onlineCount = serverRunning ? players.filter((p) => p.online).length : 0;
  const opCount = players.filter((p) => p.isOperator).length;
  const offlineCount = players.length - (serverRunning ? players.filter((p) => p.online).length : 0);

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
            className="absolute inset-0 bg-[#06040D]/72 backdrop-blur-xs"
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
            className="relative z-10 flex h-full w-full max-w-[420px] flex-col border-l border-white/[0.08] bg-[#120E1B] text-[#F3EEFC] shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Users size={16} className="text-[#A78BFA] shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-bold tracking-tight text-[#F3EEFC]">Player Roster</h2>
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-[#8D83A6] tabular-nums">
                  <span className={serverRunning ? 'text-[#9BE6B0] font-medium' : 'text-[#8D83A6]'}>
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
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#8D83A6]"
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
                    const banOpen = banTargetId === player.id;
                    const skinOpen = expandedSkinPlayerId === player.id;
                    const isCopied = copiedId === player.id;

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
                            fallbackClassName={`bg-gradient-to-br ${palette.bg} font-mono text-xs font-bold ring-1 ring-white/15`}
                            badge={
                              player.isOperator ? (
                                <span
                                  title="Operator"
                                  className="absolute -bottom-1 -right-1 grid h-4 w-4 place-items-center rounded-md bg-[#2C2140] text-[#A78BFA] ring-2 ring-[#120E1B]"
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

                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[#8D83A6]">
                              <span className={isOnline ? 'text-[#9BE6B0]' : 'text-[#8D83A6]'}>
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

                            <div className="mt-1.5 flex items-center gap-2">
                              <span className="truncate font-mono text-[11px] text-[#8D83A6] tabular-nums">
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
                                    <div className="mt-0.5 text-[11px] text-[#8D83A6]">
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
                                              : 'bg-[#120E1B] text-[#8D83A6] hover:text-[#F3EEFC]'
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
                                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-[#8B5CF6] px-2.5 text-[11px] font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-45 transition-colors whitespace-nowrap"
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
                <span className="text-[11px] text-[#8D83A6]">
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
