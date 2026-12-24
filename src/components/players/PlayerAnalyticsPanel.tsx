import { useMemo } from 'react';
import { BarChart3, Clock, Flame, UserCheck, Users } from 'lucide-react';
import type { PanelSimulation } from '../../state/usePanelSimulation.ts';
import { formatCompactPlaytime } from '../../state/panelSimulationCore.ts';
import { BedrockAvatar } from '../BedrockAvatar.tsx';
import { getPlayerAvatarPalette } from '../PlayerRosterDrawer.tsx';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const HOUR_TICKS = [0, 4, 8, 12, 16, 20] as const;

export function PlayerAnalyticsPanel({
  sim,
  onSelectPlayer,
}: {
  sim: PanelSimulation;
  onSelectPlayer: (playerName: string) => void;
}) {
  const analytics = useMemo(() => {
    const nowMs = Date.now();
    const dayMs = 86_400_000;
    const sessions = sim.playerRecords.sessions;
    const events = sim.playerRecords.events;

    const avgSessionSeconds = sessions.length > 0
      ? Math.round(sessions.reduce((sum, s) => sum + s.durationSeconds, 0) / sessions.length)
      : 0;

    let newPlayers = 0;
    let returningPlayers = 0;
    let inactive14 = 0;
    let inactive30 = 0;
    let inactive90 = 0;

    for (const p of sim.players) {
      const firstMs = Date.parse(p.firstSeenAt);
      const lastMs = Date.parse(p.lastSeenAt);
      const sessionCount = sessions.filter((s) => s.playerName.toLowerCase() === p.name.toLowerCase()).length;
      if (!Number.isNaN(firstMs) && nowMs - firstMs < 7 * dayMs && sessionCount <= 1) {
        newPlayers += 1;
      } else {
        returningPlayers += 1;
      }
      if (!p.online && !Number.isNaN(lastMs)) {
        const ageDays = (nowMs - lastMs) / dayMs;
        if (ageDays >= 14) inactive14 += 1;
        if (ageDays >= 30) inactive30 += 1;
        if (ageDays >= 90) inactive90 += 1;
      }
    }

    const leaderboard = [...sim.players]
      .sort((a, b) => (b.totalPlaytimeSeconds ?? 0) - (a.totalPlaytimeSeconds ?? 0))
      .slice(0, 10);
    const maxPlaytime = Math.max(600, ...leaderboard.map((p) => p.totalPlaytimeSeconds ?? 0));

    // 7 x 24 activity heatmap (day of week x hour of day)
    const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    let maxBucket = 1;
    const bump = (iso: string) => {
      const ms = Date.parse(iso);
      if (Number.isNaN(ms)) return;
      const d = new Date(ms);
      const day = d.getDay();
      const hour = d.getHours();
      grid[day]![hour] = (grid[day]![hour] ?? 0) + 1;
      if (grid[day]![hour]! > maxBucket) maxBucket = grid[day]![hour]!;
    };

    for (const s of sessions) bump(s.startedAt);
    for (const ev of events) {
      if (ev.type === 'join' || ev.type === 'leave') bump(ev.timestamp);
    }

    let peakDay = 0;
    let peakHour = 0;
    let peakVal = 0;
    for (let d = 0; d < 7; d += 1) {
      for (let h = 0; h < 24; h += 1) {
        const val = grid[d]![h] ?? 0;
        if (val > peakVal) {
          peakVal = val;
          peakDay = d;
          peakHour = h;
        }
      }
    }

    return {
      avgSessionSeconds,
      newPlayers,
      returningPlayers,
      inactive14,
      inactive30,
      inactive90,
      leaderboard,
      maxPlaytime,
      grid,
      maxBucket,
      peakLabel: peakVal > 0 ? `${DAY_LABELS[peakDay]} · ${String(peakHour).padStart(2, '0')}:00` : 'No activity yet',
    };
  }, [sim.playerRecords.events, sim.playerRecords.sessions, sim.players]);

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="nc-surface rounded-2xl p-4">
          <div className="flex items-center gap-2 text-xs text-[#A297BC]">
            <Clock size={14} className="text-[#A78BFA]" aria-hidden="true" />
            <span>Avg Session</span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-[#F3EEFC] tabular-nums">
            {analytics.avgSessionSeconds > 0 ? formatCompactPlaytime(analytics.avgSessionSeconds) : '—'}
          </p>
          <p className="mt-0.5 text-[11px] text-[#A297BC] tabular-nums">
            {sim.playerRecords.sessions.length} recorded sessions
          </p>
        </div>

        <div className="nc-surface rounded-2xl p-4">
          <div className="flex items-center gap-2 text-xs text-[#A297BC]">
            <UserCheck size={14} className="text-[#9BE6B0]" aria-hidden="true" />
            <span>New vs Returning</span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-[#F3EEFC] tabular-nums">
            {analytics.newPlayers} / {analytics.returningPlayers}
          </p>
          <p className="mt-0.5 text-[11px] text-[#A297BC]">
            7-day newcomers vs regulars
          </p>
        </div>

        <div className="nc-surface rounded-2xl p-4">
          <div className="flex items-center gap-2 text-xs text-[#A297BC]">
            <Flame size={14} className="text-[#FFB875]" aria-hidden="true" />
            <span>Peak Hour</span>
          </div>
          <p className="mt-2 font-mono text-xl font-bold text-[#F3EEFC] tabular-nums">
            {analytics.peakLabel}
          </p>
          <p className="mt-0.5 text-[11px] text-[#A297BC]">
            Local browser time
          </p>
        </div>

        <div className="nc-surface rounded-2xl p-4">
          <div className="flex items-center gap-2 text-xs text-[#A297BC]">
            <Users size={14} className="text-[#69E5EA]" aria-hidden="true" />
            <span>Inactive Players</span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-[#F3EEFC] tabular-nums">
            {analytics.inactive14}
          </p>
          <p className="mt-0.5 text-[11px] text-[#A297BC] tabular-nums">
            14d+: {analytics.inactive14} · 30d+: {analytics.inactive30} · 90d+: {analytics.inactive90}
          </p>
        </div>
      </div>

      {/* Leaderboard + Heatmap */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="nc-surface rounded-2xl p-5 lg:col-span-5">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-white/[0.06]">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#F3EEFC]">
              <BarChart3 size={15} className="text-[#A78BFA]" aria-hidden="true" />
              <span>Playtime Leaderboard</span>
            </h3>
            <span className="font-mono text-[11px] text-[#A297BC] tabular-nums">
              Top {analytics.leaderboard.length}
            </span>
          </div>
          {analytics.leaderboard.length === 0 ? (
            <p className="py-10 text-center text-xs text-[#A297BC]">No players recorded yet.</p>
          ) : (
            <div className="mt-4 space-y-3">
              {analytics.leaderboard.map((player, index) => {
                const secs = player.totalPlaytimeSeconds ?? 0;
                const pct = Math.max(4, Math.min(100, (secs / analytics.maxPlaytime) * 100));
                const palette = getPlayerAvatarPalette(player.name);
                return (
                  <button
                    key={player.id}
                    type="button"
                    onClick={() => onSelectPlayer(player.name)}
                    className="group flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-white/[0.03] transition-colors"
                  >
                    <span className="w-5 shrink-0 font-mono text-[11px] text-[#A297BC] tabular-nums">
                      {index + 1}.
                    </span>
                    <BedrockAvatar
                      name={player.name}
                      avatarKey={player.id}
                      backendConnected={sim.backendConnected}
                      style="face"
                      sizeClass="h-7 w-7 shrink-0"
                      pixelSize={48}
                      roundedClass="rounded-lg"
                      fallbackClassName={`${palette.bg} font-mono text-[10px] font-bold`}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-[#F3EEFC] group-hover:text-[#A78BFA]">
                          {player.name}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-[#B8AED0] tabular-nums">
                          {formatCompactPlaytime(secs)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className={`h-full rounded-full ${player.online && sim.serverStatus === 'running' ? 'bg-[#9BE6B0]' : 'bg-[#A78BFA]'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="nc-surface rounded-2xl p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-white/[0.06]">
            <div>
              <h3 className="text-sm font-semibold text-[#F3EEFC]">Activity Heatmap (7d × 24h)</h3>
              <p className="mt-0.5 text-[11px] text-[#A297BC]">
                Join events and session starts grouped by weekday and hour.
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-[#A297BC]">
              <span>Quiet</span>
              <span className="h-2.5 w-2.5 rounded-[3px] bg-white/[0.05]" />
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[#A78BFA]/30" />
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[#A78BFA]/65" />
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[#9BE6B0]" />
              <span>Peak</span>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <div className="min-w-[520px] space-y-1.5">
              <div className="grid grid-cols-[40px_repeat(24,minmax(0,1fr))] gap-1 text-[10px] font-mono text-[#A297BC]">
                <span />
                {Array.from({ length: 24 }, (_, hour) => (
                  <span key={hour} className="text-center">
                    {HOUR_TICKS.includes(hour as (typeof HOUR_TICKS)[number]) ? `${hour}` : ''}
                  </span>
                ))}
              </div>
              {DAY_LABELS.map((day, dIdx) => (
                <div key={day} className="grid grid-cols-[40px_repeat(24,minmax(0,1fr))] items-center gap-1">
                  <span className="font-mono text-[11px] text-[#A297BC]">{day}</span>
                  {Array.from({ length: 24 }, (_, hIdx) => {
                    const count = analytics.grid[dIdx]![hIdx] ?? 0;
                    const ratio = count / analytics.maxBucket;
                    const colorClass = count === 0
                      ? 'bg-white/[0.04]'
                      : ratio > 0.75
                        ? 'bg-[#9BE6B0]'
                        : ratio > 0.4
                          ? 'bg-[#A78BFA]/70'
                          : 'bg-[#A78BFA]/30';
                    return (
                      <div
                        key={hIdx}
                        title={`${day} ${String(hIdx).padStart(2, '0')}:00 — ${count} ${count === 1 ? 'event' : 'events'}`}
                        className={`h-6 rounded-[4px] ${colorClass} transition-opacity hover:opacity-85`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
