import { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Check,
  Clock,
  Copy,
  Loader2,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { PanelSimulation } from '../state/usePanelSimulation.ts';
import type { BanAppealStatus, BanDurationPreset } from '../types/panel.ts';
import { formatTimestamp, isValidBedrockGamertag } from '../state/panelSimulationCore.ts';
import { convertXuid } from '../utils/xuid.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import { getFadePreset } from '../motion/motionPresets.ts';
import { AnimatedFilterSelect } from './AnimatedFilterSelect.tsx';
import { BedrockAvatar } from './BedrockAvatar.tsx';
import { NebulaEmptyState } from './NebulaEmptyState.tsx';
import { MinimalToggleSwitch } from './uiverse/MinimalToggleSwitch.tsx';

type ModerationTab = 'allowlist' | 'bans';

const DURATION_OPTIONS: Array<{ value: BanDurationPreset; label: string }> = [
  { value: '1h', label: '1 hour' },
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: 'permanent', label: 'Permanent' },
];

export function formatBanCountdown(expiresAt: string | null, nowMs: number): {
  label: string;
  permanent: boolean;
  expired: boolean;
} {
  if (expiresAt === null) {
    return { label: 'Permanent', permanent: true, expired: false };
  }
  const targetMs = Date.parse(expiresAt);
  if (Number.isNaN(targetMs)) {
    return { label: 'Scheduled', permanent: false, expired: false };
  }
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return { label: 'Expired', permanent: false, expired: true };
  }
  const totalMinutes = Math.ceil(diffMs / 60_000);
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) return { label: `${days}d ${hours}h left`, permanent: false, expired: false };
  if (hours > 0) return { label: `${hours}h ${minutes}m left`, permanent: false, expired: false };
  return { label: `${minutes}m left`, permanent: false, expired: false };
}

export function AllowlistBanManager({
  sim,
  initialTab = 'allowlist',
}: {
  sim: PanelSimulation;
  initialTab?: ModerationTab;
}) {
  const { reducedMotion } = useNebulaMotion();
  const [tab, setTab] = useState<ModerationTab>(initialTab);
  const [query, setQuery] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Allowlist form state
  const [allowName, setAllowName] = useState('');
  const [allowXuid, setAllowXuid] = useState('');
  const [allowNote, setAllowNote] = useState('');
  const [allowError, setAllowError] = useState<string | null>(null);
  const [lookingUpAllow, setLookingUpAllow] = useState(false);

  // Ban form state
  const [banName, setBanName] = useState('');
  const [banXuid, setBanXuid] = useState('');
  const [banReason, setBanReason] = useState('');
  const [banDuration, setBanDuration] = useState<BanDurationPreset>('24h');
  const [banError, setBanError] = useState<string | null>(null);
  const [lookingUpBan, setLookingUpBan] = useState(false);

  // Ban appeal editor state
  const [editingAppealId, setEditingAppealId] = useState<string | null>(null);
  const [appealStatus, setAppealStatus] = useState<BanAppealStatus>('open');
  const [appealNote, setAppealNote] = useState('');

  const canAdmin = sim.capabilities.canAdmin;
  const isViewer = sim.capabilities.isViewer;

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const allowXuidPreview = useMemo(() => {
    const raw = allowXuid.trim();
    if (!raw) return null;
    const format = raw.toLowerCase().startsWith('0x') ? 'hexadecimal' : 'decimal';
    return convertXuid(raw, format);
  }, [allowXuid]);

  const banXuidPreview = useMemo(() => {
    const raw = banXuid.trim();
    if (!raw) return null;
    const format = raw.toLowerCase().startsWith('0x') ? 'hexadecimal' : 'decimal';
    return convertXuid(raw, format);
  }, [banXuid]);

  const filteredAllowlist = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sim.allowlistEntries;
    return sim.allowlistEntries.filter(
      (entry) =>
        entry.name.toLowerCase().includes(q) ||
        entry.note.toLowerCase().includes(q) ||
        (!isViewer && entry.xuid.includes(q)),
    );
  }, [isViewer, query, sim.allowlistEntries]);

  const filteredBans = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sim.banEntries;
    return sim.banEntries.filter(
      (entry) =>
        entry.name.toLowerCase().includes(q) ||
        entry.reason.toLowerCase().includes(q) ||
        (!isViewer && entry.xuid.includes(q)),
    );
  }, [isViewer, query, sim.banEntries]);

  const handleCopyXuid = (id: string, name: string, xuid: string) => {
    if (isViewer) return;
    void sim.copyText(xuid, `${name} XUID`);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1400);
  };

  const handleAddAllowlist = (e: React.FormEvent) => {
    e.preventDefault();
    setAllowError(null);
    const res = sim.addAllowlistEntry(allowName, allowXuid, allowNote);
    if (!res.ok) {
      setAllowError(res.error ?? 'Could not add player to allowlist.');
      return;
    }
    setAllowName('');
    setAllowXuid('');
    setAllowNote('');
  };

  const handleIssueBan = (e: React.FormEvent) => {
    e.preventDefault();
    setBanError(null);
    const res = sim.banPlayer({
      name: banName,
      xuid: banXuid,
      reason: banReason,
      duration: banDuration,
    });
    if (!res.ok) {
      setBanError(res.error ?? 'Could not issue ban.');
      return;
    }
    setBanName('');
    setBanXuid('');
    setBanReason('');
    setBanDuration('24h');
  };

  const handleQuickFillPlayer = (playerId: string) => {
    const match = sim.players.find((p) => p.id === playerId);
    if (!match) return;
    setBanName(match.name);
    setBanXuid(match.xuid);
    setBanError(null);
  };

  const handleLookupAllowXuid = async () => {
    const needle = allowName.trim();
    if (!isValidBedrockGamertag(needle)) {
      setAllowError('Enter a Bedrock gamertag first to look up its XUID.');
      return;
    }
    setAllowError(null);
    setLookingUpAllow(true);
    try {
      const res = await sim.lookupBedrockPlayer(needle);
      if (!res.ok) {
        setAllowError(res.error);
        return;
      }
      if (res.data.name) setAllowName(res.data.name);
      setAllowXuid(res.data.xuid);
      sim.notify('success', 'Xbox XUID found', `${res.data.name ?? needle} → ${res.data.xuid}`);
    } finally {
      setLookingUpAllow(false);
    }
  };

  const handleLookupBanXuid = async () => {
    const needle = banName.trim();
    if (!isValidBedrockGamertag(needle)) {
      setBanError('Enter a Bedrock gamertag first to look up its XUID.');
      return;
    }
    setBanError(null);
    setLookingUpBan(true);
    try {
      const res = await sim.lookupBedrockPlayer(needle);
      if (!res.ok) {
        setBanError(res.error);
        return;
      }
      if (res.data.name) setBanName(res.data.name);
      setBanXuid(res.data.xuid);
      sim.notify('success', 'Xbox XUID found', `${res.data.name ?? needle} → ${res.data.xuid}`);
    } finally {
      setLookingUpBan(false);
    }
  };

  return (
    <section
      id="ops-moderation"
      className="scroll-mt-[120px] rounded-2xl bg-[#15111F] overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-white/[0.06] px-5 pt-5 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="nc-section-title flex items-center gap-2">
            <ShieldCheck size={16} className="text-[#A78BFA]" aria-hidden="true" />
            Allowlist &amp; Ban Manager
          </h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 nc-meta tabular-nums">
            <span>{sim.allowlistEntries.length} allowlisted</span>
            <span aria-hidden="true">·</span>
            <span>{sim.banEntries.length} active {sim.banEntries.length === 1 ? 'ban' : 'bans'}</span>
            {!canAdmin && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#FFB875]">Admin required to edit</span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-3 self-start sm:self-auto">
          <div className="text-right">
            <div className="text-xs font-semibold text-[#F3EEFC]">
              Allowlist Enforcement
            </div>
            <div
              className={`font-mono text-[11px] ${
                sim.allowlistEnabled ? 'text-[#9BE6B0]' : 'text-[#A297BC]'
              }`}
            >
              {sim.allowlistEnabled ? 'Enforced · XUID verified' : 'Open join · off'}
            </div>
          </div>
          <MinimalToggleSwitch
            checked={sim.allowlistEnabled}
            disabled={!canAdmin}
            ariaLabel="Toggle allowlist enforcement"
            onChange={(next) => sim.toggleAllowlistEnabled(next)}
          />
        </div>
      </div>

      {/* Controls row: Tabs + Search */}
      <div className="flex flex-col gap-3 px-5 py-3.5 border-b border-white/[0.05] sm:flex-row sm:items-center sm:justify-between">
        <div className="nc-segmented self-start" role="tablist" aria-label="Moderation list">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'allowlist'}
            onClick={() => setTab('allowlist')}
            className={`nc-segmented__btn font-mono tabular-nums ${
              tab === 'allowlist' ? 'is-active' : ''
            }`}
          >
            <UserCheck size={13} aria-hidden="true" />
            <span>Allowlist ({sim.allowlistEntries.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'bans'}
            onClick={() => setTab('bans')}
            className={`nc-segmented__btn font-mono tabular-nums ${
              tab === 'bans' ? 'is-active' : ''
            }`}
          >
            <Ban size={13} aria-hidden="true" />
            <span>Ban List ({sim.banEntries.length})</span>
          </button>
        </div>

        <div className="relative w-full sm:w-64">
          <Search
            size={14}
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#A297BC]"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              tab === 'allowlist'
                ? 'Search allowlist...'
                : 'Search bans or reason...'
            }
            aria-label="Filter moderation entries"
            className="nether-input !pl-9 !py-2 text-xs"
          />
        </div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {tab === 'allowlist' ? (
          <motion.div
            key="tab-allowlist"
            {...getFadePreset(reducedMotion)}
          >
            {/* Add allowlist entry form */}
            <form
              onSubmit={handleAddAllowlist}
              className="border-b border-white/[0.05] bg-[#1C1728]/35 px-5 py-4 space-y-2.5"
            >
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-[1.1fr_1.35fr_1fr_auto]">
                <input
                  type="text"
                  value={allowName}
                  disabled={!canAdmin}
                  onChange={(e) => {
                    setAllowName(e.target.value);
                    setAllowError(null);
                  }}
                  placeholder="Gamertag (e.g. AlexBedrock)"
                  aria-label="Allowlist player gamertag"
                  className="nether-input text-xs"
                />
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={allowXuid}
                    disabled={!canAdmin}
                    onChange={(e) => {
                      setAllowXuid(e.target.value);
                      setAllowError(null);
                    }}
                    placeholder={sim.backendConnected ? 'XUID (auto-resolved if blank)' : 'XUID (decimal or 0x hex)'}
                    aria-label="Allowlist player XUID"
                    className="nether-input font-mono text-xs tabular-nums flex-1 min-w-0"
                  />
                  {canAdmin && !isViewer && isValidBedrockGamertag(allowName) && (
                    <button
                      type="button"
                      disabled={lookingUpAllow}
                      onClick={() => { void handleLookupAllowXuid(); }}
                      className="nether-btn nether-btn--quiet nether-btn--tiny shrink-0"
                      title="Resolve Xbox XUID from gamertag via mc-api.io"
                    >
                      {lookingUpAllow ? (
                        <Loader2 size={12} className={reducedMotion ? '' : 'animate-spin'} />
                      ) : (
                        <Search size={12} />
                      )}
                      <span>Lookup</span>
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={allowNote}
                  disabled={!canAdmin}
                  onChange={(e) => setAllowNote(e.target.value)}
                  placeholder="Note (optional)"
                  aria-label="Allowlist note"
                  className="nether-input text-xs"
                />
                <button
                  type="submit"
                  disabled={!canAdmin || !allowName.trim() || (!sim.backendConnected && !allowXuid.trim())}
                  className="nether-btn nether-btn--primary whitespace-nowrap"
                >
                  <UserPlus size={14} aria-hidden="true" />
                  <span>Add Player</span>
                </button>
              </div>

              {(allowError || (allowXuidPreview && !allowXuidPreview.valid)) && (
                <p className="text-[11px] font-medium text-[#FF8F92]">
                  {allowError ?? (allowXuidPreview && !allowXuidPreview.valid ? allowXuidPreview.error : '')}
                </p>
              )}
              {!allowError && allowXuidPreview?.valid && (
                <p className="font-mono text-[11px] text-[#9BE6B0] tabular-nums">
                  Valid XUID · {allowXuidPreview.representations.decimal} ({allowXuidPreview.representations.hexadecimal})
                </p>
              )}
            </form>

            {/* Allowlist table */}
            {filteredAllowlist.length === 0 ? (
              <div className="p-6">
                <NebulaEmptyState
                  compact
                  motif="checks"
                  title="No allowlisted players match"
                  description="Clear your search filter or add a player gamertag and XUID above."
                  actionLabel={query ? 'Clear search' : undefined}
                  onAction={query ? () => setQuery('') : undefined}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="nc-table">
                  <thead>
                    <tr>
                      <th>Player</th>
                      <th>XUID</th>
                      <th>Note</th>
                      <th>Added</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAllowlist.map((entry) => (
                      <tr key={entry.id}>
                        <td className="font-semibold text-[#F3EEFC] whitespace-nowrap">
                          <div className="flex items-center gap-2.5">
                            <BedrockAvatar
                              name={entry.name}
                              avatarKey={isViewer ? null : (entry.xuid || entry.name)}
                              backendConnected={sim.backendConnected}
                              sizeClass="h-7 w-7"
                              pixelSize={48}
                              roundedClass="rounded-lg"
                            />
                            <span>{entry.name}</span>
                          </div>
                        </td>
                        <td className="font-mono text-xs text-[#B8AED0] tabular-nums whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <span>{isViewer ? 'Redacted · viewer' : (entry.xuid || 'Pending XUID')}</span>
                            {!isViewer && entry.xuid && (
                              <button
                                type="button"
                                aria-label={`Copy ${entry.name} XUID`}
                                onClick={() => handleCopyXuid(entry.id, entry.name, entry.xuid)}
                                className="grid h-6 w-6 place-items-center rounded-md text-[#A297BC] hover:bg-[#1C1728] hover:text-[#F3EEFC] transition-colors"
                              >
                                {copiedId === entry.id ? (
                                  <Check size={12} className="text-[#9BE6B0]" />
                                ) : (
                                  <Copy size={12} />
                                )}
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="text-xs text-[#A297BC]">
                          {entry.note || '—'}
                        </td>
                        <td className="font-mono text-xs text-[#A297BC] tabular-nums whitespace-nowrap">
                          {formatTimestamp(entry.addedAt)}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={!canAdmin}
                            aria-label={`Remove ${entry.name} from allowlist`}
                            onClick={() => sim.removeAllowlistEntry(entry.id)}
                            className="icon-button icon-button--danger"
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </motion.div>
        ) : (
          <motion.div
            key="tab-bans"
            {...getFadePreset(reducedMotion)}
          >
            {/* Issue ban form */}
            <form
              onSubmit={handleIssueBan}
              className="border-b border-white/[0.05] bg-[#1C1728]/35 px-5 py-4 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                <span className="text-xs font-semibold text-[#F3EEFC]">Issue Temporary or Permanent Ban</span>
                {canAdmin && sim.players.length > 0 && (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[#A297BC]">Quick fill:</span>
                    <AnimatedFilterSelect
                      ariaLabel="Select player to prefill ban form"
                      value=""
                      onChange={(playerId) => {
                        if (playerId) handleQuickFillPlayer(playerId);
                      }}
                      options={[
                        { value: '', label: 'Roster player…' },
                        ...sim.players.map((p) => ({
                          value: p.id,
                          label: p.online ? `${p.name} (online)` : p.name,
                        })),
                      ]}
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-[1fr_1.35fr_1fr_140px_auto]">
                <input
                  type="text"
                  value={banName}
                  disabled={!canAdmin}
                  onChange={(e) => {
                    setBanName(e.target.value);
                    setBanError(null);
                  }}
                  placeholder="Gamertag"
                  aria-label="Ban player gamertag"
                  className="nether-input text-xs"
                />
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={banXuid}
                    disabled={!canAdmin}
                    onChange={(e) => {
                      setBanXuid(e.target.value);
                      setBanError(null);
                    }}
                    placeholder={sim.backendConnected ? 'XUID (auto-resolved if blank)' : 'XUID (decimal or 0x hex)'}
                    aria-label="Ban player XUID"
                    className="nether-input font-mono text-xs tabular-nums flex-1 min-w-0"
                  />
                  {canAdmin && !isViewer && isValidBedrockGamertag(banName) && (
                    <button
                      type="button"
                      disabled={lookingUpBan}
                      onClick={() => { void handleLookupBanXuid(); }}
                      className="nether-btn nether-btn--quiet nether-btn--tiny shrink-0"
                      title="Resolve Xbox XUID from gamertag via mc-api.io"
                    >
                      {lookingUpBan ? (
                        <Loader2 size={12} className={reducedMotion ? '' : 'animate-spin'} />
                      ) : (
                        <Search size={12} />
                      )}
                      <span>Lookup</span>
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={banReason}
                  disabled={!canAdmin}
                  onChange={(e) => setBanReason(e.target.value)}
                  placeholder="Reason (e.g. Griefing near spawn)"
                  aria-label="Ban reason"
                  className="nether-input text-xs"
                />
                <AnimatedFilterSelect
                  ariaLabel="Ban duration"
                  disabled={!canAdmin}
                  value={banDuration}
                  onChange={(next) => setBanDuration(next as BanDurationPreset)}
                  options={DURATION_OPTIONS}
                />
                <button
                  type="submit"
                  disabled={!canAdmin || !banName.trim() || (!sim.backendConnected && !banXuid.trim())}
                  className="nether-btn nether-btn--danger whitespace-nowrap"
                >
                  <Ban size={14} aria-hidden="true" />
                  <span>Issue Ban</span>
                </button>
              </div>

              {(banError || (banXuidPreview && !banXuidPreview.valid)) && (
                <p className="text-[11px] font-medium text-[#FF8F92]">
                  {banError ?? (banXuidPreview && !banXuidPreview.valid ? banXuidPreview.error : '')}
                </p>
              )}
              {!banError && banXuidPreview?.valid && (
                <p className="font-mono text-[11px] text-[#FFB875] tabular-nums">
                  Verified XUID · {banXuidPreview.representations.decimal} ({banXuidPreview.representations.hexadecimal})
                </p>
              )}
            </form>

            {/* Ban list table */}
            {filteredBans.length === 0 ? (
              <div className="p-6">
                <NebulaEmptyState
                  compact
                  motif="checks"
                  title={sim.banEntries.length === 0 ? 'No active bans' : 'No matching ban entries'}
                  description={
                    sim.banEntries.length === 0
                      ? 'Your server ban list is currently clean.'
                      : 'Clear your search filter to see active bans.'
                  }
                  actionLabel={query ? 'Clear search' : undefined}
                  onAction={query ? () => setQuery('') : undefined}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="nc-table">
                  <thead>
                    <tr>
                      <th>Player</th>
                      <th>Reason</th>
                      <th>Appeal</th>
                      <th>XUID</th>
                      <th>Expiry</th>
                      <th className="text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredBans.map((entry) => {
                      const expiry = formatBanCountdown(entry.expiresAt, nowMs);
                      const appeal = sim.playerRecords.appeals[entry.id];
                      const isEditing = editingAppealId === entry.id;
                      return (
                        <tr key={entry.id}>
                          <td>
                            <div className="flex items-center gap-2.5">
                              <BedrockAvatar
                                name={entry.name}
                                avatarKey={isViewer ? null : (entry.xuid || entry.name)}
                                backendConnected={sim.backendConnected}
                                sizeClass="h-7 w-7"
                                pixelSize={48}
                                roundedClass="rounded-lg"
                              />
                              <div>
                                <button
                                  type="button"
                                  onClick={() => sim.focusPlayer(entry.name)}
                                  className="font-semibold text-[#F3EEFC] hover:text-[#A78BFA] whitespace-nowrap text-left"
                                >
                                  {entry.name}
                                </button>
                                <div className="text-[11px] text-[#A297BC] whitespace-nowrap">
                                  by {entry.createdBy}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="text-xs text-[#B8AED0] max-w-[240px]">
                            {entry.reason}
                          </td>
                          <td className="text-xs max-w-[220px]">
                            {isEditing && canAdmin ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void sim.saveBanAppeal({
                                    banId: entry.id,
                                    playerName: entry.name,
                                    status: appealStatus,
                                    note: appealNote,
                                  }).then((ok) => {
                                    if (ok) setEditingAppealId(null);
                                  });
                                }}
                                className="space-y-1.5"
                              >
                                <select
                                  value={appealStatus}
                                  onChange={(e) => setAppealStatus(e.target.value as BanAppealStatus)}
                                  aria-label="Appeal status"
                                  className="h-7 w-full rounded-lg bg-[#08060E] px-2 text-[11px] text-[#F3EEFC] ring-1 ring-white/[0.1]"
                                >
                                  <option value="open">Open</option>
                                  <option value="approved">Approved</option>
                                  <option value="denied">Denied</option>
                                </select>
                                <input
                                  type="text"
                                  value={appealNote}
                                  onChange={(e) => setAppealNote(e.target.value)}
                                  placeholder="Appeal note…"
                                  className="h-7 w-full rounded-lg bg-[#08060E] px-2 text-[11px] text-[#F3EEFC] ring-1 ring-white/[0.1]"
                                />
                                <div className="flex items-center gap-1.5">
                                  <button type="submit" className="h-6 rounded bg-[#7C3AED] px-2 text-[10px] font-semibold text-white">
                                    Save
                                  </button>
                                  <button type="button" onClick={() => setEditingAppealId(null)} className="text-[10px] text-[#A297BC] hover:text-[#F3EEFC]">
                                    Cancel
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <div className="space-y-0.5">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`font-mono text-[11px] font-medium capitalize ${
                                      !appeal
                                        ? 'text-[#A297BC]'
                                        : appeal.status === 'approved'
                                          ? 'text-[#9BE6B0]'
                                          : appeal.status === 'denied'
                                            ? 'text-[#FF8F92]'
                                            : 'text-[#FFB875]'
                                    }`}
                                  >
                                    {appeal ? appeal.status : 'No appeal'}
                                  </span>
                                  {canAdmin && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingAppealId(entry.id);
                                        setAppealStatus(appeal?.status ?? 'open');
                                        setAppealNote(appeal?.note ?? '');
                                      }}
                                      className="text-[10px] text-[#A78BFA] hover:underline"
                                    >
                                      {appeal ? 'Edit' : 'Log'}
                                    </button>
                                  )}
                                </div>
                                {appeal?.note && (
                                  <p className="truncate text-[11px] text-[#A297BC]" title={appeal.note}>
                                    {appeal.note}
                                  </p>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="font-mono text-xs text-[#A297BC] tabular-nums whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <span>{isViewer ? 'Redacted · viewer' : (entry.xuid || 'Unlinked')}</span>
                              {!isViewer && entry.xuid && (
                                <button
                                  type="button"
                                  aria-label={`Copy ${entry.name} XUID`}
                                  onClick={() => handleCopyXuid(entry.id, entry.name, entry.xuid)}
                                  className="grid h-6 w-6 place-items-center rounded-md text-[#A297BC] hover:bg-[#1C1728] hover:text-[#F3EEFC] transition-colors"
                                >
                                  {copiedId === entry.id ? (
                                    <Check size={12} className="text-[#9BE6B0]" />
                                  ) : (
                                    <Copy size={12} />
                                  )}
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 font-mono text-xs tabular-nums ${
                                expiry.permanent
                                  ? 'text-[#FF8F92]'
                                  : expiry.expired
                                    ? 'text-[#9BE6B0]'
                                    : 'text-[#FFB875]'
                              }`}
                            >
                              <Clock size={12} aria-hidden="true" />
                              {expiry.expired ? 'Expired · Ready to unban' : expiry.label}
                            </span>
                          </td>
                          <td className="text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={!canAdmin}
                              onClick={() => sim.unbanEntry(entry.id)}
                              className="nether-btn nether-btn--quiet nether-btn--tiny"
                            >
                              Unban
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
