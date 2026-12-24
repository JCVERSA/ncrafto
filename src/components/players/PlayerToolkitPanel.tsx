import { useState } from 'react';
import {
  Gift,
  MapPin,
  Megaphone,
  Plus,
  Send,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import type { PanelSimulation } from '../../state/usePanelSimulation.ts';
import type {
  PlayerDimension,
  PlayerKitItem,
  PlayerMacroStep,
  PlayerMacroStepKind,
} from '../../types/panel.ts';
import { KIT_ITEM_CATALOG, PLAYER_EFFECT_PRESETS } from '../../data/playerDefaults.ts';

export function PlayerToolkitPanel({ sim }: { sim: PanelSimulation }) {
  const canOperate = sim.capabilities.canOperate;
  const canAdmin = sim.capabilities.canAdmin;
  const serverRunning = sim.serverStatus === 'running';

  // Waypoint form
  const [wpName, setWpName] = useState('');
  const [wpX, setWpX] = useState('0');
  const [wpY, setWpY] = useState('72');
  const [wpZ, setWpZ] = useState('0');
  const [wpDim, setWpDim] = useState<PlayerDimension>('overworld');
  const [wpJail, setWpJail] = useState(false);

  // Announcement form
  const [annLabel, setAnnLabel] = useState('');
  const [annMode, setAnnMode] = useState<'title' | 'actionbar' | 'chat'>('title');
  const [annTitle, setAnnTitle] = useState('');
  const [annSubtitle, setAnnSubtitle] = useState('');

  // Kit form
  const [kitName, setKitName] = useState('');
  const [kitDesc, setKitDesc] = useState('');
  const [kitItems, setKitItems] = useState<PlayerKitItem[]>([{ item: 'cooked_beef', amount: 16 }]);
  const [nextKitItem, setNextKitItem] = useState('torch');
  const [nextKitAmt, setNextKitAmt] = useState('32');

  // Macro form
  const [macroName, setMacroName] = useState('');
  const [macroDesc, setMacroDesc] = useState('');
  const [macroSteps, setMacroSteps] = useState<PlayerMacroStep[]>([{ kind: 'heal' }]);
  const [nextStepKind, setNextStepKind] = useState<PlayerMacroStepKind>('gamemode');
  const [nextStepValue, setNextStepValue] = useState('adventure');

  const handleSaveWaypoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wpName.trim()) return;
    const ok = await sim.saveWaypoint({
      name: wpName.trim(),
      x: Math.round(Number(wpX) || 0),
      y: Math.round(Number(wpY) || 64),
      z: Math.round(Number(wpZ) || 0),
      dimension: wpDim,
      isJail: wpJail,
    });
    if (ok) {
      setWpName('');
      setWpJail(false);
    }
  };

  const handleSaveAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annLabel.trim() || !annTitle.trim()) return;
    const ok = await sim.saveAnnouncement({
      label: annLabel.trim(),
      mode: annMode,
      title: annTitle.trim(),
      subtitle: annSubtitle.trim(),
    });
    if (ok) {
      setAnnLabel('');
      setAnnTitle('');
      setAnnSubtitle('');
    }
  };

  const handleAddKitItem = () => {
    const amt = Math.max(1, Math.min(64, Math.round(Number(nextKitAmt) || 1)));
    setKitItems((prev) => [...prev.slice(0, 15), { item: nextKitItem, amount: amt }]);
  };

  const handleSaveKit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kitName.trim() || kitItems.length === 0) return;
    const ok = await sim.saveKit({
      name: kitName.trim(),
      description: kitDesc.trim(),
      items: kitItems,
    });
    if (ok) {
      setKitName('');
      setKitDesc('');
      setKitItems([{ item: 'cooked_beef', amount: 16 }]);
    }
  };

  const handleAddMacroStep = () => {
    let step: PlayerMacroStep;
    if (nextStepKind === 'heal' || nextStepKind === 'clear-effects') {
      step = { kind: nextStepKind };
    } else if (nextStepKind === 'give-xp') {
      step = { kind: 'give-xp', amount: 10 };
    } else if (nextStepKind === 'effect') {
      step = { kind: 'effect', value: nextStepValue || 'night_vision', durationSeconds: 300, amplifier: 0 };
    } else if (nextStepKind === 'tp-waypoint') {
      step = { kind: 'tp-waypoint', value: nextStepValue || sim.playerRecords.waypoints[0]?.id || '' };
    } else if (nextStepKind === 'kit') {
      step = { kind: 'kit', value: nextStepValue || sim.playerRecords.kits[0]?.id || '' };
    } else if (nextStepKind === 'title') {
      step = { kind: 'title', value: nextStepValue || 'Event Ready', subtitle: '' };
    } else {
      step = { kind: 'gamemode', value: nextStepValue || 'survival' };
    }
    setMacroSteps((prev) => [...prev.slice(0, 11), step]);
  };

  const handleSaveMacro = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!macroName.trim() || macroSteps.length === 0) return;
    const ok = await sim.saveMacro({
      name: macroName.trim(),
      description: macroDesc.trim(),
      steps: macroSteps,
    });
    if (ok) {
      setMacroName('');
      setMacroDesc('');
      setMacroSteps([{ kind: 'heal' }]);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      {/* Saved Waypoints */}
      <section className="nc-surface rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#F3EEFC]">
              <MapPin size={15} className="text-[#69E5EA]" aria-hidden="true" />
              <span>Saved Waypoints</span>
            </h3>
            <p className="mt-0.5 text-[11px] text-[#A297BC]">
              One-click teleport destinations &amp; holding cell used by Freeze/Jail mode.
            </p>
          </div>
          <span className="font-mono text-[11px] text-[#A297BC] tabular-nums">
            {sim.playerRecords.waypoints.length}
          </span>
        </div>

        <div className="divide-y divide-white/[0.05] rounded-xl bg-[#15111F] ring-1 ring-white/[0.06]">
          {sim.playerRecords.waypoints.map((wp) => (
            <div key={wp.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-[#F3EEFC] truncate">{wp.name}</span>
                  {wp.isJail && (
                    <span className="font-mono text-[10px] text-[#69E5EA]">Holding Cell</span>
                  )}
                </div>
                <p className="font-mono text-[11px] text-[#A297BC] tabular-nums">
                  {wp.x}, {wp.y}, {wp.z} · {wp.dimension.replace('_', ' ')}
                </p>
              </div>
              {canAdmin && (
                <button
                  type="button"
                  onClick={() => void sim.deleteWaypoint(wp.id)}
                  aria-label={`Delete waypoint ${wp.name}`}
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[#A297BC] hover:bg-[#2B151A] hover:text-[#FF8F92]"
                >
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          ))}
        </div>

        {canOperate && (
          <form onSubmit={(e) => void handleSaveWaypoint(e)} className="space-y-2.5 rounded-xl bg-[#15111F] p-3.5 ring-1 ring-white/[0.06]">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={wpName}
                onChange={(e) => setWpName(e.target.value)}
                placeholder="Waypoint name (e.g. Spawn Hub)"
                className="h-9 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              />
              <select
                value={wpDim}
                onChange={(e) => setWpDim(e.target.value as PlayerDimension)}
                aria-label="Dimension"
                className="h-9 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              >
                <option value="overworld">Overworld</option>
                <option value="nether">Nether</option>
                <option value="the_end">The End</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input type="number" value={wpX} onChange={(e) => setWpX(e.target.value)} placeholder="X" aria-label="Waypoint X" className="h-9 rounded-xl bg-[#08060E] px-2.5 font-mono text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]" />
              <input type="number" value={wpY} onChange={(e) => setWpY(e.target.value)} placeholder="Y" aria-label="Waypoint Y" className="h-9 rounded-xl bg-[#08060E] px-2.5 font-mono text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]" />
              <input type="number" value={wpZ} onChange={(e) => setWpZ(e.target.value)} placeholder="Z" aria-label="Waypoint Z" className="h-9 rounded-xl bg-[#08060E] px-2.5 font-mono text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-[#B8AED0]">
                <input
                  type="checkbox"
                  checked={wpJail}
                  onChange={(e) => setWpJail(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#A78BFA]"
                />
                <span>Use as Holding / Jail cell</span>
              </label>
              <button type="submit" disabled={!wpName.trim()} className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[#7C3AED] px-3 text-xs font-semibold text-white disabled:opacity-45">
                <Plus size={12} />
                <span>Add Waypoint</span>
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Announcement Templates */}
      <section className="nc-surface rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#F3EEFC]">
              <Megaphone size={15} className="text-[#FFB875]" aria-hidden="true" />
              <span>Announcement Templates</span>
            </h3>
            <p className="mt-0.5 text-[11px] text-[#A297BC]">
              Reusable title, actionbar, and chat broadcasts sent to everyone online.
            </p>
          </div>
          <span className="font-mono text-[11px] text-[#A297BC] tabular-nums">
            {sim.playerRecords.announcements.length}
          </span>
        </div>

        <div className="divide-y divide-white/[0.05] rounded-xl bg-[#15111F] ring-1 ring-white/[0.06]">
          {sim.playerRecords.announcements.map((tpl) => (
            <div key={tpl.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-[#F3EEFC] truncate">{tpl.label}</span>
                  <span className="font-mono text-[10px] text-[#A78BFA] uppercase">{tpl.mode}</span>
                </div>
                <p className="truncate text-[11px] text-[#A297BC]">
                  {tpl.title}{tpl.subtitle ? ` — ${tpl.subtitle}` : ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {canOperate && (
                  <button
                    type="button"
                    disabled={!serverRunning}
                    onClick={() => void sim.sendPlayerMessage({ target: '@a', mode: tpl.mode, title: tpl.title, subtitle: tpl.subtitle })}
                    className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#241A35] px-2.5 text-[11px] font-medium text-[#FFB875] hover:bg-[#2C2140] disabled:opacity-45"
                  >
                    <Send size={11} />
                    <span>Send</span>
                  </button>
                )}
                {canAdmin && (
                  <button
                    type="button"
                    onClick={() => void sim.deleteAnnouncement(tpl.id)}
                    aria-label={`Delete template ${tpl.label}`}
                    className="grid h-7 w-7 place-items-center rounded-lg text-[#A297BC] hover:bg-[#2B151A] hover:text-[#FF8F92]"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {canOperate && (
          <form onSubmit={(e) => void handleSaveAnnouncement(e)} className="space-y-2.5 rounded-xl bg-[#15111F] p-3.5 ring-1 ring-white/[0.06]">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={annLabel}
                onChange={(e) => setAnnLabel(e.target.value)}
                placeholder="Template label"
                className="h-9 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              />
              <select
                value={annMode}
                onChange={(e) => setAnnMode(e.target.value as 'title' | 'actionbar' | 'chat')}
                aria-label="Broadcast mode"
                className="h-9 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              >
                <option value="title">Title + Subtitle</option>
                <option value="actionbar">Actionbar</option>
                <option value="chat">Chat broadcast</option>
              </select>
            </div>
            <input
              type="text"
              value={annTitle}
              onChange={(e) => setAnnTitle(e.target.value)}
              placeholder="Headline / message text"
              className="h-9 w-full rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
            />
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={annSubtitle}
                onChange={(e) => setAnnSubtitle(e.target.value)}
                placeholder="Optional subtitle"
                className="h-9 flex-1 min-w-[160px] rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              />
              <button type="submit" disabled={!annLabel.trim() || !annTitle.trim()} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#7C3AED] px-3 text-xs font-semibold text-white disabled:opacity-45">
                <Plus size={12} />
                <span>Save Template</span>
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Starter & Custom Kits */}
      <section className="nc-surface rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#F3EEFC]">
              <Gift size={15} className="text-[#9BE6B0]" aria-hidden="true" />
              <span>Kits &amp; Item Bundles</span>
            </h3>
            <p className="mt-0.5 text-[11px] text-[#A297BC]">
              Allowlisted Bedrock items deliverable to one player or bulk selection.
            </p>
          </div>
          <span className="font-mono text-[11px] text-[#A297BC] tabular-nums">
            {sim.playerRecords.kits.length}
          </span>
        </div>

        <div className="divide-y divide-white/[0.05] rounded-xl bg-[#15111F] ring-1 ring-white/[0.06]">
          {sim.playerRecords.kits.map((kit) => (
            <div key={kit.id} className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs">
              <div className="min-w-0">
                <div className="font-medium text-[#F3EEFC]">{kit.name}</div>
                <p className="mt-0.5 text-[11px] text-[#A297BC]">
                  {kit.items.map((it) => `${it.amount}× ${it.item.replace(/_/g, ' ')}`).join(' · ')}
                </p>
              </div>
              {canAdmin && (
                <button
                  type="button"
                  onClick={() => void sim.deleteKit(kit.id)}
                  aria-label={`Delete kit ${kit.name}`}
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[#A297BC] hover:bg-[#2B151A] hover:text-[#FF8F92]"
                >
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          ))}
        </div>

        {canAdmin && (
          <form onSubmit={(e) => void handleSaveKit(e)} className="space-y-2.5 rounded-xl bg-[#15111F] p-3.5 ring-1 ring-white/[0.06]">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={kitName}
                onChange={(e) => setKitName(e.target.value)}
                placeholder="Kit name"
                className="h-9 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              />
              <input
                type="text"
                value={kitDesc}
                onChange={(e) => setKitDesc(e.target.value)}
                placeholder="Short description"
                className="h-9 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={nextKitItem}
                onChange={(e) => setNextKitItem(e.target.value)}
                aria-label="Kit item"
                className="h-8 flex-1 min-w-[140px] rounded-lg bg-[#08060E] px-2 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              >
                {KIT_ITEM_CATALOG.map((it) => (
                  <option key={it.id} value={it.id}>{it.label} ({it.category})</option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                max={64}
                value={nextKitAmt}
                onChange={(e) => setNextKitAmt(e.target.value)}
                aria-label="Item amount"
                className="h-8 w-16 rounded-lg bg-[#08060E] px-2 font-mono text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              />
              <button
                type="button"
                onClick={handleAddKitItem}
                className="h-8 rounded-lg bg-[#241A35] px-2.5 text-xs font-medium text-[#9BE6B0] hover:bg-[#2C2140]"
              >
                + Item
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {kitItems.map((entry, idx) => (
                <span key={`${entry.item}-${idx}`} className="inline-flex items-center gap-1 rounded-md bg-[#08060E] px-2 py-0.5 font-mono text-[11px] text-[#B8AED0] ring-1 ring-white/[0.06]">
                  {entry.amount}× {entry.item}
                  <button
                    type="button"
                    onClick={() => setKitItems((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label={`Remove ${entry.item}`}
                    className="text-[#A297BC] hover:text-[#FF8F92]"
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex justify-end">
              <button type="submit" disabled={!kitName.trim() || kitItems.length === 0} className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[#7C3AED] px-3 text-xs font-semibold text-white disabled:opacity-45">
                <Plus size={12} />
                <span>Save Kit</span>
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Action Macros */}
      <section className="nc-surface rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#F3EEFC]">
              <Workflow size={15} className="text-[#A78BFA]" aria-hidden="true" />
              <span>Chained Action Macros</span>
            </h3>
            <p className="mt-0.5 text-[11px] text-[#A297BC]">
              Run multi-step workflows (mode, buffs, waypoint, kit, title) in one click.
            </p>
          </div>
          <span className="font-mono text-[11px] text-[#A297BC] tabular-nums">
            {sim.playerRecords.macros.length}
          </span>
        </div>

        <div className="divide-y divide-white/[0.05] rounded-xl bg-[#15111F] ring-1 ring-white/[0.06]">
          {sim.playerRecords.macros.map((macro) => (
            <div key={macro.id} className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs">
              <div className="min-w-0">
                <div className="font-medium text-[#F3EEFC]">{macro.name}</div>
                <p className="mt-0.5 text-[11px] text-[#A297BC]">
                  {macro.steps.map((s) => (s.value ? `${s.kind}:${s.value}` : s.kind)).join(' → ')}
                </p>
              </div>
              {canAdmin && (
                <button
                  type="button"
                  onClick={() => void sim.deleteMacro(macro.id)}
                  aria-label={`Delete macro ${macro.name}`}
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[#A297BC] hover:bg-[#2B151A] hover:text-[#FF8F92]"
                >
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          ))}
        </div>

        {canAdmin && (
          <form onSubmit={(e) => void handleSaveMacro(e)} className="space-y-2.5 rounded-xl bg-[#15111F] p-3.5 ring-1 ring-white/[0.06]">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={macroName}
                onChange={(e) => setMacroName(e.target.value)}
                placeholder="Macro name"
                className="h-9 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              />
              <input
                type="text"
                value={macroDesc}
                onChange={(e) => setMacroDesc(e.target.value)}
                placeholder="Description"
                className="h-9 rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={nextStepKind}
                onChange={(e) => {
                  const kind = e.target.value as PlayerMacroStepKind;
                  setNextStepKind(kind);
                  if (kind === 'gamemode') setNextStepValue('adventure');
                  else if (kind === 'effect') setNextStepValue('night_vision');
                  else if (kind === 'tp-waypoint') setNextStepValue(sim.playerRecords.waypoints[0]?.id ?? '');
                  else if (kind === 'kit') setNextStepValue(sim.playerRecords.kits[0]?.id ?? '');
                  else if (kind === 'title') setNextStepValue('Ready');
                  else setNextStepValue('');
                }}
                aria-label="Macro step type"
                className="h-8 rounded-lg bg-[#08060E] px-2 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
              >
                <option value="gamemode">Set gamemode</option>
                <option value="heal">Heal &amp; feed</option>
                <option value="clear-effects">Clear effects</option>
                <option value="effect">Apply effect</option>
                <option value="tp-waypoint">TP waypoint</option>
                <option value="give-xp">Give +10 XP</option>
                <option value="kit">Give kit</option>
                <option value="title">Send title</option>
              </select>

              {nextStepKind === 'gamemode' && (
                <select value={nextStepValue} onChange={(e) => setNextStepValue(e.target.value)} className="h-8 rounded-lg bg-[#08060E] px-2 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]">
                  <option value="survival">survival</option>
                  <option value="creative">creative</option>
                  <option value="adventure">adventure</option>
                  <option value="spectator">spectator</option>
                </select>
              )}
              {nextStepKind === 'effect' && (
                <select value={nextStepValue} onChange={(e) => setNextStepValue(e.target.value)} className="h-8 rounded-lg bg-[#08060E] px-2 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]">
                  {PLAYER_EFFECT_PRESETS.map((fx) => <option key={fx.id} value={fx.id}>{fx.label}</option>)}
                </select>
              )}
              {nextStepKind === 'tp-waypoint' && (
                <select value={nextStepValue} onChange={(e) => setNextStepValue(e.target.value)} className="h-8 rounded-lg bg-[#08060E] px-2 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]">
                  {sim.playerRecords.waypoints.map((wp) => <option key={wp.id} value={wp.id}>{wp.name}</option>)}
                </select>
              )}
              {nextStepKind === 'kit' && (
                <select value={nextStepValue} onChange={(e) => setNextStepValue(e.target.value)} className="h-8 rounded-lg bg-[#08060E] px-2 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]">
                  {sim.playerRecords.kits.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
                </select>
              )}
              {nextStepKind === 'title' && (
                <input
                  type="text"
                  value={nextStepValue}
                  onChange={(e) => setNextStepValue(e.target.value)}
                  placeholder="Title text"
                  className="h-8 w-36 rounded-lg bg-[#08060E] px-2 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08]"
                />
              )}

              <button
                type="button"
                onClick={handleAddMacroStep}
                className="h-8 rounded-lg bg-[#241A35] px-2.5 text-xs font-medium text-[#A78BFA] hover:bg-[#2C2140]"
              >
                + Step
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {macroSteps.map((step, idx) => (
                <span key={`${step.kind}-${idx}`} className="inline-flex items-center gap-1 rounded-md bg-[#08060E] px-2 py-0.5 font-mono text-[11px] text-[#B8AED0] ring-1 ring-white/[0.06]">
                  {idx + 1}. {step.kind}{step.value ? `:${step.value}` : ''}
                  <button
                    type="button"
                    onClick={() => setMacroSteps((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Remove step"
                    className="text-[#A297BC] hover:text-[#FF8F92]"
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex justify-end">
              <button type="submit" disabled={!macroName.trim() || macroSteps.length === 0} className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[#7C3AED] px-3 text-xs font-semibold text-white disabled:opacity-45">
                <Plus size={12} />
                <span>Save Macro</span>
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
