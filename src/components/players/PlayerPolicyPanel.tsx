import { useEffect, useState } from 'react';
import { BellRing, Download, Save, Send, ShieldAlert } from 'lucide-react';
import type { PanelSimulation } from '../../state/usePanelSimulation.ts';
import type { PlayerModerationPolicy } from '../../types/panel.ts';

export function PlayerPolicyPanel({ sim }: { sim: PanelSimulation }) {
  const canAdmin = sim.capabilities.canAdmin;
  const policy = sim.playerRecords.policy;

  const [strikeThreshold, setStrikeThreshold] = useState(policy.strikeThreshold);
  const [strikeExpiryDays, setStrikeExpiryDays] = useState(policy.strikeExpiryDays);
  const [escalationAction, setEscalationAction] = useState<PlayerModerationPolicy['escalationAction']>(policy.escalationAction);
  const [webhookEnabled, setWebhookEnabled] = useState(policy.webhookEnabled);
  const [webhookUrl, setWebhookUrl] = useState(policy.webhookUrl);
  const [webhookEvents, setWebhookEvents] = useState(policy.webhookEvents);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    setStrikeThreshold(policy.strikeThreshold);
    setStrikeExpiryDays(policy.strikeExpiryDays);
    setEscalationAction(policy.escalationAction);
    setWebhookEnabled(policy.webhookEnabled);
    setWebhookUrl(policy.webhookUrl);
    setWebhookEvents(policy.webhookEvents);
  }, [policy]);

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdmin) return;
    setSaving(true);
    try {
      await sim.updateModerationPolicy({
        strikeThreshold,
        strikeExpiryDays,
        escalationAction,
        webhookEnabled,
        webhookUrl: webhookUrl.trim(),
        webhookEvents,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestWebhook = async () => {
    if (!canAdmin) return;
    setTesting(true);
    try {
      await sim.testModerationWebhook(webhookUrl.trim());
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      <form
        onSubmit={(e) => void handleSavePolicy(e)}
        className="nc-surface rounded-2xl p-5 space-y-6 xl:col-span-8"
      >
        <div className="border-b border-white/[0.06] pb-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[#F3EEFC]">
            <ShieldAlert size={15} className="text-[#FFB875]" aria-hidden="true" />
            <span>Strike Escalation &amp; Expiry Policy</span>
          </h3>
          <p className="mt-0.5 text-xs text-[#A297BC]">
            Configure how many active strikes trigger escalation warnings and when older strikes expire automatically.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-[#F3EEFC]">Strike Threshold</span>
            <input
              type="number"
              min={2}
              max={10}
              disabled={!canAdmin}
              value={strikeThreshold}
              onChange={(e) => setStrikeThreshold(Math.max(2, Math.min(10, Number(e.target.value) || 3)))}
              className="h-9 w-full rounded-xl bg-[#08060E] px-3 font-mono text-xs text-[#F3EEFC] tabular-nums ring-1 ring-white/[0.08] disabled:opacity-45"
            />
            <span className="block text-[11px] text-[#A297BC]">Active strikes before escalation (2–10)</span>
          </label>

          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-[#F3EEFC]">Auto-Expiry (Days)</span>
            <input
              type="number"
              min={0}
              max={365}
              disabled={!canAdmin}
              value={strikeExpiryDays}
              onChange={(e) => setStrikeExpiryDays(Math.max(0, Math.min(365, Number(e.target.value) || 0)))}
              className="h-9 w-full rounded-xl bg-[#08060E] px-3 font-mono text-xs text-[#F3EEFC] tabular-nums ring-1 ring-white/[0.08] disabled:opacity-45"
            />
            <span className="block text-[11px] text-[#A297BC]">Set to 0 to keep strikes indefinitely</span>
          </label>

          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-[#F3EEFC]">Escalation Action</span>
            <select
              disabled={!canAdmin}
              value={escalationAction}
              onChange={(e) => setEscalationAction(e.target.value as PlayerModerationPolicy['escalationAction'])}
              className="h-9 w-full rounded-xl bg-[#08060E] px-3 text-xs text-[#F3EEFC] ring-1 ring-white/[0.08] disabled:opacity-45"
            >
              <option value="suggest-ban">Suggest temporary ban</option>
              <option value="auto-freeze-note">Highlight freeze / holding</option>
              <option value="staff-alert">Staff alert only</option>
            </select>
            <span className="block text-[11px] text-[#A297BC]">Shown in the player inspector banner</span>
          </label>
        </div>

        {/* Webhook alerts */}
        <div className="space-y-4 border-t border-white/[0.06] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="flex items-center gap-2 text-sm font-semibold text-[#F3EEFC]">
                <BellRing size={15} className="text-[#A78BFA]" aria-hidden="true" />
                <span>HTTPS Webhook Alerts</span>
              </h4>
              <p className="mt-0.5 text-[11px] text-[#A297BC]">
                Optional Discord or webhook notifications. URLs must use HTTPS, block private addresses, and stay masked after saving.
              </p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#F3EEFC]">
              <input
                type="checkbox"
                disabled={!canAdmin}
                checked={webhookEnabled}
                onChange={(e) => setWebhookEnabled(e.target.checked)}
                className="h-4 w-4 rounded accent-[#A78BFA]"
              />
              <span>Enabled</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="url"
              disabled={!canAdmin}
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://discord.com/api/webhooks/…"
              aria-label="HTTPS webhook URL"
              className="h-9 min-w-[240px] flex-1 rounded-xl bg-[#08060E] px-3 font-mono text-xs text-[#F3EEFC] ring-1 ring-white/[0.08] disabled:opacity-45"
            />
            <button
              type="button"
              disabled={!canAdmin || testing || !webhookUrl.trim()}
              onClick={() => void handleTestWebhook()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#241A35] px-3.5 text-xs font-medium text-[#69E5EA] ring-1 ring-[#69E5EA]/25 hover:bg-[#2C2140] disabled:opacity-45"
            >
              <Send size={13} aria-hidden="true" />
              <span>{testing ? 'Sending…' : 'Test Webhook'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs text-[#B8AED0]">
            {(
              [
                { key: 'onJoinFlagged', label: 'Flagged / Watchlist player joins' },
                { key: 'onStrikeThreshold', label: 'Strike threshold reached' },
                { key: 'onFreeze', label: 'Player frozen / held' },
                { key: 'onKick', label: 'Player kicked' },
                { key: 'onBan', label: 'Player banned' },
              ] as const
            ).map((item) => (
              <label key={item.key} className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#15111F] px-3 py-2 ring-1 ring-white/[0.06]">
                <input
                  type="checkbox"
                  disabled={!canAdmin}
                  checked={webhookEvents[item.key]}
                  onChange={(e) =>
                    setWebhookEvents((prev) => ({ ...prev, [item.key]: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 rounded accent-[#A78BFA]"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.06] pt-4">
          <span className="text-[11px] text-[#A297BC]">
            {canAdmin ? `Next case number: #${sim.playerRecords.nextCaseNumber}` : 'Admin or Owner role required to edit policy.'}
          </span>
          <button
            type="submit"
            disabled={!canAdmin || saving}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#7C3AED] px-4 text-xs font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-45"
          >
            <Save size={13} aria-hidden="true" />
            <span>{saving ? 'Saving…' : 'Save Policy'}</span>
          </button>
        </div>
      </form>

      {/* Exports & Record Summary */}
      <aside className="nc-surface rounded-2xl p-5 space-y-4 xl:col-span-4">
        <div className="border-b border-white/[0.06] pb-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[#F3EEFC]">
            <Download size={15} className="text-[#9BE6B0]" aria-hidden="true" />
            <span>Export Moderation Records</span>
          </h3>
          <p className="mt-0.5 text-xs text-[#A297BC]">
            Download warnings, strikes, case numbers, notes, appeals, and live events for audits.
          </p>
        </div>

        <div className="space-y-2 text-xs text-[#B8AED0]">
          <div className="flex items-center justify-between">
            <span>Warnings &amp; strikes</span>
            <span className="font-mono text-[#F3EEFC] tabular-nums">{sim.playerRecords.warnings.length}</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Staff notes</span>
            <span className="font-mono text-[#F3EEFC] tabular-nums">{sim.playerRecords.notes.length}</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Ban appeals</span>
            <span className="font-mono text-[#F3EEFC] tabular-nums">{Object.keys(sim.playerRecords.appeals).length}</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Live events</span>
            <span className="font-mono text-[#F3EEFC] tabular-nums">{sim.playerRecords.events.length}</span>
          </div>
        </div>

        <div className="space-y-2 pt-2">
          <button
            type="button"
            disabled={!canAdmin}
            onClick={() => void sim.exportPlayerRecords('csv')}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-xl bg-[#241A35] text-xs font-semibold text-[#9BE6B0] ring-1 ring-[#9BE6B0]/25 hover:bg-[#2C2140] disabled:opacity-45"
          >
            <Download size={13} aria-hidden="true" />
            <span>Export CSV (Spreadsheet-safe)</span>
          </button>
          <button
            type="button"
            disabled={!canAdmin}
            onClick={() => void sim.exportPlayerRecords('json')}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-xl bg-[#15111F] text-xs font-semibold text-[#F3EEFC] ring-1 ring-white/[0.08] hover:bg-[#241A35] disabled:opacity-45"
          >
            <Download size={13} aria-hidden="true" />
            <span>Export JSON Snapshot</span>
          </button>
        </div>

        <p className="text-[11px] leading-relaxed text-[#A297BC]">
          Webhook endpoints are masked in exports, and spreadsheet formula prefixes are neutralized automatically.
        </p>
      </aside>
    </div>
  );
}
