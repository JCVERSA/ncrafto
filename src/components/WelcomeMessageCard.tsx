import { memo, useEffect, useMemo, useState } from 'react';
import { Loader2, MessageSquareHeart, Save, Send } from 'lucide-react';
import { motion } from 'motion/react';
import type { PanelSimulation } from '../state/usePanelSimulation.ts';
import type { WelcomeDeliveryMode } from '../types/panel.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import { getInteractiveButtonProps } from '../motion/motionPresets.ts';
import { RubberSegment, type SegmentOption } from './RubberSegment.tsx';
import { SpringCheck } from './SpringCheck.tsx';
import { NebulaStatus } from './StatusPill.tsx';

const MAX_WELCOME_CHARS = 500;

const PLACEHOLDER_TOKENS = [
  { token: '{player}', label: 'Player name' },
  { token: '{server}', label: 'Server MOTD' },
  { token: '{online}', label: 'Online count' },
  { token: '{maxPlayers}', label: 'Max slots' },
  { token: '{world}', label: 'World folder' },
] as const;

const DELIVERY_OPTIONS: SegmentOption<WelcomeDeliveryMode>[] = [
  { value: 'private', label: 'Private (Player)' },
  { value: 'broadcast', label: 'Public (@a)' },
];

export const WelcomeMessageCard = memo(function WelcomeMessageCard({
  sim,
  embedded = false,
  idPrefix = 'welcome',
}: {
  sim: PanelSimulation;
  embedded?: boolean;
  idPrefix?: string;
}) {
  const { reducedMotion, isTouch } = useNebulaMotion();
  const [enabled, setEnabled] = useState(sim.welcomeMessage.enabled);
  const [message, setMessage] = useState(sim.welcomeMessage.message);
  const [delivery, setDelivery] = useState<WelcomeDeliveryMode>(sim.welcomeMessage.delivery);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    setEnabled(sim.welcomeMessage.enabled);
    setMessage(sim.welcomeMessage.message);
    setDelivery(sim.welcomeMessage.delivery);
  }, [sim.welcomeMessage.delivery, sim.welcomeMessage.enabled, sim.welcomeMessage.message]);

  const canEdit = sim.capabilities.canOperate;
  const trimmed = message.trim();
  const hasChanges =
    enabled !== sim.welcomeMessage.enabled
    || message !== sim.welcomeMessage.message
    || delivery !== sim.welcomeMessage.delivery;
  const validToSave = !enabled || trimmed.length > 0;

  const samplePlayer = useMemo(
    () => sim.players.find((p) => p.online)?.name ?? sim.players[0]?.name ?? 'Steve',
    [sim.players],
  );

  const previewText = useMemo(() => {
    const raw = message || '';
    return raw
      .replace(/\{player\}/gi, samplePlayer)
      .replace(/\{server\}/gi, sim.activeConfig.serverName || 'Nebula Craft')
      .replace(/\{world\}/gi, sim.activeConfig.levelName || 'Bedrock World')
      .replace(/\{online\}/gi, String(Math.max(1, sim.onlinePlayersCount)))
      .replace(/\{maxPlayers\}/gi, String(sim.activeConfig.maxPlayers || 10));
  }, [message, samplePlayer, sim.activeConfig.levelName, sim.activeConfig.maxPlayers, sim.activeConfig.serverName, sim.onlinePlayersCount]);

  const handleToggleEnabled = async (nextChecked: boolean) => {
    if (!canEdit) return;
    setEnabled(nextChecked);
    if (nextChecked && !trimmed) {
      return;
    }
    if (!hasChanges || message === sim.welcomeMessage.message) {
      setSaving(true);
      try {
        await sim.updateWelcomeMessage({
          enabled: nextChecked,
          message,
          delivery,
        });
      } finally {
        setSaving(false);
      }
    }
  };

  const handleSave = async () => {
    if (!canEdit || !validToSave || saving) return;
    setSaving(true);
    try {
      await sim.updateWelcomeMessage({
        enabled,
        message,
        delivery,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!canEdit || testing || !trimmed || sim.serverStatus !== 'running') return;
    setTesting(true);
    try {
      await sim.testWelcomeMessage({ message, delivery });
    } finally {
      setTesting(false);
    }
  };

  const appendToken = (token: string) => {
    if (!canEdit) return;
    setMessage((prev) => {
      const spacer = prev.length > 0 && !/[\s\n]$/.test(prev) ? ' ' : '';
      const next = `${prev}${spacer}${token}`;
      return next.slice(0, MAX_WELCOME_CHARS);
    });
  };

  const messageId = `${idPrefix}-message-input`;
  const deliveryLabelId = `${idPrefix}-delivery-label`;

  return (
    <div
      className={
        embedded
          ? 'mt-2 rounded-xl bg-[#08060E] p-4 ring-1 ring-white/[0.06] grid gap-4'
          : 'rounded-2xl bg-[#15111F] p-5 grid gap-4'
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="nc-section-title flex items-center gap-2">
            <MessageSquareHeart size={16} className="text-[#A78BFA] shrink-0" />
            <span>Join Welcome Message</span>
          </h3>
          <p className="mt-0.5 nc-meta">
            Automatically greet players in Bedrock chat when they join, with live updates (no server restart required).
          </p>
        </div>
        <NebulaStatus
          label={enabled ? 'Active' : 'Disabled'}
          tone={enabled ? 'moss' : 'neutral'}
          pulse={enabled && sim.serverStatus === 'running'}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <div className="rounded-xl bg-[#1C1728]/70 px-3.5 py-2.5">
          <SpringCheck
            checked={enabled}
            disabled={!canEdit || saving}
            onChange={(checked) => { void handleToggleEnabled(checked); }}
            className="flex items-center gap-3 text-xs font-semibold text-[#F3EEFC] cursor-pointer"
          >
            Send welcome message when a player joins
          </SpringCheck>
        </div>

        <div className="min-w-0 sm:min-w-[260px]">
          <span id={deliveryLabelId} className="block mb-1.5 text-xs font-semibold text-[#B8AED0]">
            Chat Delivery
          </span>
          <RubberSegment
            labelledBy={deliveryLabelId}
            options={DELIVERY_OPTIONS}
            value={delivery}
            size="md"
            disabled={!canEdit || saving}
            onChange={setDelivery}
          />
        </div>
      </div>

      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={messageId} className="text-xs font-semibold text-[#B8AED0]">
            Welcome Message Text
          </label>
          <span className="font-mono text-[11px] tabular-nums text-[#A297BC]">
            {message.length}/{MAX_WELCOME_CHARS}
          </span>
        </div>

        <textarea
          id={messageId}
          rows={3}
          maxLength={MAX_WELCOME_CHARS}
          disabled={!canEdit || saving}
          className="nether-input min-h-[82px] resize-y font-sans text-xs leading-relaxed"
          placeholder="Welcome to {server}, {player}! Type /help or explore survival."
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[#A297BC] mr-1">Insert variable:</span>
          {PLACEHOLDER_TOKENS.map((item) => (
            <button
              key={item.token}
              type="button"
              disabled={!canEdit || saving}
              title={item.label}
              onClick={() => appendToken(item.token)}
              className="rounded-md bg-[#241A35] px-2 py-0.5 font-mono text-[11px] text-[#A78BFA] hover:bg-[#2F2246] hover:text-[#F3EEFC] transition-colors disabled:opacity-50"
            >
              {item.token}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl bg-[#0F0C18] px-3.5 py-2.5 ring-1 ring-white/[0.05] grid gap-1">
        <div className="flex items-center justify-between gap-2 text-[11px] text-[#A297BC]">
          <span className="font-semibold uppercase tracking-wider">Bedrock Chat Preview</span>
          <span className="font-mono">
            {delivery === 'private' ? `tellraw "${samplePlayer}"` : 'tellraw @a'}
          </span>
        </div>
        <p className="whitespace-pre-wrap break-words font-mono text-xs text-[#F3EEFC]/90 leading-relaxed">
          {previewText || '(Empty message)'}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-[#A297BC]">
          {enabled && !trimmed
            ? 'Enter a message before saving with Welcome Message enabled.'
            : hasChanges
              ? 'Unsaved edits — click Save to apply immediately.'
              : 'Saved to server data and ready on next join.'}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <motion.button
            type="button"
            disabled={!canEdit || testing || !trimmed || sim.serverStatus !== 'running'}
            {...getInteractiveButtonProps(
              reducedMotion,
              !canEdit || testing || !trimmed || sim.serverStatus !== 'running',
              isTouch,
            )}
            onClick={() => { void handleTest(); }}
            className="nether-btn nether-btn--quiet nether-btn--tiny"
          >
            {testing ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
            Test in Chat
          </motion.button>

          <motion.button
            type="button"
            disabled={!canEdit || saving || !validToSave || !hasChanges}
            {...getInteractiveButtonProps(reducedMotion, !canEdit || saving || !validToSave || !hasChanges, isTouch)}
            onClick={() => { void handleSave(); }}
            className="nether-btn nether-btn--primary nether-btn--tiny"
          >
            {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
            {saving ? 'Saving…' : 'Save Welcome Message'}
          </motion.button>
        </div>
      </div>
    </div>
  );
});
