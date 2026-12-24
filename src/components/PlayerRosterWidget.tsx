import { ArrowRight, Shield, Users } from 'lucide-react';
import { motion } from 'motion/react';
import type { ManagedPlayer, ServerLifecycle } from '../types/panel.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import { getInteractiveButtonProps } from '../motion/motionPresets.ts';
import { BedrockAvatar } from './BedrockAvatar.tsx';
import { getPlayerAvatarPalette } from './PlayerRosterDrawer.tsx';

interface PlayerRosterWidgetProps {
  players: ManagedPlayer[];
  onlinePlayersCount?: number;
  maxPlayers: number;
  serverStatus: ServerLifecycle;
  backendConnected?: boolean;
  onOpenRoster: () => void;
}

export function PlayerRosterWidget({
  players,
  onlinePlayersCount,
  maxPlayers,
  serverStatus,
  backendConnected = false,
  onOpenRoster,
}: PlayerRosterWidgetProps) {
  const { reducedMotion, isTouch } = useNebulaMotion();
  const serverRunning = serverStatus === 'running';
  const onlinePlayers = serverRunning ? players.filter((p) => p.online) : [];
  const effectiveOnlineCount = serverRunning
    ? Math.max(onlinePlayers.length, onlinePlayersCount ?? 0)
    : 0;
  const avgPing =
    onlinePlayers.length > 0
      ? Math.round(
          onlinePlayers.reduce((sum, p) => sum + (p.pingMs ?? 0), 0) / onlinePlayers.length,
        )
      : null;

  const shownPlayers = (onlinePlayers.length > 0 ? onlinePlayers : players).slice(0, 5);
  const overflowCount = Math.max(0, onlinePlayers.length - shownPlayers.length);

  return (
    <section
      aria-label="Live player roster summary"
      className="nc-surface--secondary flex flex-col gap-4 rounded-2xl px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-center gap-4">
        {/* Stacked player avatars */}
        <div className="flex shrink-0 -space-x-2.5" aria-hidden="true">
          {shownPlayers.map((player) => {
            const palette = getPlayerAvatarPalette(player.name);
            const active = serverRunning && player.online;
            return (
              <div key={player.id} className="ring-2 ring-[#120E1B] rounded-[12px]">
                <BedrockAvatar
                  name={player.name}
                  avatarKey={player.id}
                  backendConnected={backendConnected}
                  style="face"
                  sizeClass={`h-9 w-9 ${active ? '' : 'opacity-60'}`}
                  pixelSize={48}
                  roundedClass="rounded-[12px]"
                  fallbackClassName={`bg-gradient-to-br ${palette.bg} font-mono text-[11px] font-bold`}
                  badge={
                    player.isOperator && active ? (
                      <span className="absolute -bottom-0.5 -right-0.5 grid h-3.5 w-3.5 place-items-center rounded bg-[#2C2140] text-[#A78BFA] ring-1 ring-[#120E1B]">
                        <Shield size={8} />
                      </span>
                    ) : null
                  }
                />
              </div>
            );
          })}
          {overflowCount > 0 && (
            <span className="grid h-9 w-9 place-items-center rounded-[12px] bg-[#1C1728] font-mono text-[11px] font-semibold text-[#B8AED0] ring-2 ring-[#120E1B] tabular-nums">
              +{overflowCount}
            </span>
          )}
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <h2 className="text-sm font-semibold text-[#F3EEFC]">Live Player Roster</h2>
            <span aria-hidden="true" className="text-xs text-[#8D83A6]">·</span>
            <span
              className={`font-mono text-xs tabular-nums ${
                effectiveOnlineCount > 0 ? 'text-[#9BE6B0]' : 'text-[#8D83A6]'
              }`}
            >
              {effectiveOnlineCount}/{maxPlayers} online
            </span>
            {avgPing !== null && (
              <>
                <span aria-hidden="true" className="text-xs text-[#8D83A6]">·</span>
                <span className="font-mono text-xs text-[#B8AED0] tabular-nums">
                  {avgPing} ms avg
                </span>
              </>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-[#8D83A6]">
            {onlinePlayers.length > 0
              ? onlinePlayers.map((p) => p.name).join(', ')
              : effectiveOnlineCount > 0
                ? `${effectiveOnlineCount} player${effectiveOnlineCount === 1 ? '' : 's'} connected`
                : serverRunning
                  ? 'No players currently connected'
                  : 'Server paused · view saved roster'}
          </p>
        </div>
      </div>

      <motion.button
        type="button"
        {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
        onClick={onOpenRoster}
        className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#1C1728] px-3.5 text-xs font-semibold text-[#F3EEFC] ring-1 ring-white/[0.08] hover:bg-[#241A35] hover:ring-[#A78BFA]/30 transition-colors whitespace-nowrap"
      >
        <Users size={14} className="text-[#A78BFA]" aria-hidden="true" />
        <span>Open Roster</span>
        <ArrowRight size={13} className="text-[#8D83A6]" aria-hidden="true" />
      </motion.button>
    </section>
  );
}
