import { memo, useState } from 'react';
import { Loader2, RefreshCw, RotateCcw, Sliders } from 'lucide-react';
import { motion } from 'motion/react';
import { BEDROCK_GAMERULE_CATALOG, DEFAULT_GAMERULES_SNAPSHOT } from '../data/mockPanelData.ts';
import type { PanelSimulation } from '../state/usePanelSimulation.ts';
import type { BedrockGameruleKey } from '../types/panel.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import { getInteractiveButtonProps } from '../motion/motionPresets.ts';
import { SpringCheck } from './SpringCheck.tsx';
import { NebulaStatus } from './StatusPill.tsx';

export const GamerulesCard = memo(function GamerulesCard({
  sim,
  embedded = false,
  idPrefix = 'gamerules',
}: {
  sim: PanelSimulation;
  embedded?: boolean;
  idPrefix?: string;
}) {
  const { reducedMotion, isTouch } = useNebulaMotion();
  const [busyKey, setBusyKey] = useState<BedrockGameruleKey | 'all' | null>(null);
  const [syncing, setSyncing] = useState(false);

  const canEdit = sim.capabilities.canOperate;
  const serverRunning = sim.serverStatus === 'running';
  const overriddenSet = new Set(sim.gamerules.overriddenKeys);

  const handleToggleRule = async (key: BedrockGameruleKey, checked: boolean) => {
    if (!canEdit || busyKey !== null) return;
    setBusyKey(key);
    try {
      await sim.updateGamerules({ [key]: checked });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSync = async () => {
    if (!canEdit || syncing || !serverRunning) return;
    setSyncing(true);
    try {
      await sim.syncGamerulesFromServer();
    } finally {
      setSyncing(false);
    }
  };

  const handleResetDefaults = async () => {
    if (!canEdit || busyKey !== null) return;
    setBusyKey('all');
    try {
      await sim.updateGamerules({ ...DEFAULT_GAMERULES_SNAPSHOT.rules });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      className={
        embedded
          ? 'rounded-xl bg-[#08060E] p-4 ring-1 ring-white/[0.06] grid gap-4'
          : 'rounded-2xl bg-[#15111F] p-5 grid gap-4'
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="nc-section-title flex items-center gap-2">
            <Sliders size={16} className="text-[#69E5EA] shrink-0" aria-hidden="true" />
            <span>Live Bedrock Gamerules</span>
          </h3>
          <p className="mt-0.5 nc-meta">
            {serverRunning
              ? 'Changes dispatch live to the running world and persist across restarts.'
              : 'Saved overrides automatically apply via console as soon as Bedrock starts.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <NebulaStatus
            label={serverRunning ? 'Live Console Ready' : 'Applies on Boot'}
            tone={serverRunning ? 'moss' : 'neutral'}
            pulse={serverRunning}
          />
          <motion.button
            type="button"
            disabled={!canEdit || syncing || !serverRunning}
            {...getInteractiveButtonProps(reducedMotion, !canEdit || syncing || !serverRunning, isTouch)}
            onClick={() => { void handleSync(); }}
            className="nether-btn nether-btn--quiet nether-btn--tiny"
            title={serverRunning ? 'Read live values from running Bedrock server' : 'Start server to sync'}
          >
            {syncing ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
            Sync from Server
          </motion.button>
          <motion.button
            type="button"
            disabled={!canEdit || busyKey !== null}
            {...getInteractiveButtonProps(reducedMotion, !canEdit || busyKey !== null, isTouch)}
            onClick={() => { void handleResetDefaults(); }}
            className="nether-btn nether-btn--quiet nether-btn--tiny"
          >
            <RotateCcw size={12} />
            Defaults
          </motion.button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {BEDROCK_GAMERULE_CATALOG.map((rule) => {
          const checked = Boolean(sim.gamerules.rules[rule.key]);
          const isOverridden = overriddenSet.has(rule.key) && checked !== rule.defaultValue;
          const fieldId = `${idPrefix}-${rule.key}`;
          const rowBusy = busyKey === rule.key || busyKey === 'all';
          return (
            <div
              key={rule.key}
              className="flex items-start justify-between gap-3 rounded-xl bg-[#1C1728]/70 px-3.5 py-2.5 ring-1 ring-white/[0.045]"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span id={fieldId} className="text-xs font-semibold text-[#F3EEFC]">
                    {rule.label}
                  </span>
                  <span className="font-mono text-[10px] text-[#A297BC]">{rule.key}</span>
                  {isOverridden && (
                    <span className="font-mono text-[10px] font-semibold text-[#69E5EA]">Custom</span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-[#A297BC]">
                  {rule.description}
                </p>
              </div>
              <SpringCheck
                checked={checked}
                disabled={!canEdit || rowBusy}
                onChange={(nextChecked) => { void handleToggleRule(rule.key, nextChecked); }}
                className="shrink-0 pt-0.5 cursor-pointer"
                describedBy={fieldId}
              >
                <span className="sr-only">Toggle {rule.label}</span>
              </SpringCheck>
            </div>
          );
        })}
      </div>
    </div>
  );
});
