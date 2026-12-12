import { useState } from 'react';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import type { PanelRole } from '../types/panel.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import { getInteractiveButtonProps, getScaleEntrancePreset } from '../motion/motionPresets.ts';
import { NebulaBrandMark } from '../components/NebulaBrandMark.tsx';

interface DemoLoginViewProps {
  initialRole: PanelRole;
  onEnterDemo: (role: PanelRole, displayName?: string) => void;
}

const DEMO_ROLES: Array<{ role: PanelRole; title: string; summary: string }> = [
  { role: 'owner', title: 'Owner', summary: 'Full control deck access including demo account management' },
  { role: 'admin', title: 'Admin', summary: 'Manage XUIDs, packs, snapshots, and destructive actions' },
  { role: 'operator', title: 'Operator', summary: 'Start/stop server, deploy builds, and use Bedrock console' },
  { role: 'viewer', title: 'Viewer', summary: 'Read-only inspection with seeds and sensitive fields redacted' },
];

export function DemoLoginView({ initialRole, onEnterDemo }: DemoLoginViewProps) {
  const { reducedMotion, isTouch } = useNebulaMotion();
  const [selectedRole, setSelectedRole] = useState<PanelRole>(initialRole);
  const [displayName, setDisplayName] = useState('');

  return (
    <div className="relative min-h-screen bg-[#0B0912] text-[#F3EEFC] grid place-items-center p-5">
      <div
        className="pointer-events-none fixed inset-0 opacity-75"
        style={{
          background:
            'radial-gradient(ellipse at 22% 14%, rgba(139, 92, 246, 0.2), transparent 48%), radial-gradient(ellipse at 82% 76%, rgba(255, 184, 117, 0.11), transparent 46%), radial-gradient(ellipse at 50% 95%, rgba(105, 229, 234, 0.06), transparent 44%)',
        }}
        aria-hidden="true"
      />

      <motion.main
        {...getScaleEntrancePreset(reducedMotion)}
        className="nc-surface--secondary relative z-10 w-full max-w-[480px] rounded-2xl border border-white/[0.1] p-6 sm:p-8 shadow-2xl"
      >
        <div className="flex items-center gap-4">
          <div className="grid h-13 w-13 shrink-0 place-items-center rounded-xl bg-[#1C1728] ring-1 ring-[#A78BFA]/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_8px_22px_-8px_rgba(139,92,246,0.45)] p-2">
            <NebulaBrandMark />
          </div>
          <div>
            <span className="font-mono text-xs font-medium text-[#69E5EA]">
              Demo Mode · Interactive Preview
            </span>
            <h1 className="mt-0.5 nc-page-title" translate="no">
              Nebula Craft
            </h1>
            <p className="nc-meta">Your Bedrock world command desk</p>
          </div>
        </div>

        <div className="my-5 nc-divider" />

        <div className="text-xs leading-relaxed text-[#B8AED0]">
          <strong className="block text-[#F3EEFC] mb-1">Welcome to the Nebula Craft Preview</strong>
          Pick a role below to explore live server lifecycles, worlds, and diagnostics—everything runs right in your browser with no real credentials needed.
        </div>

        <form
          className="mt-5 grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            onEnterDemo(selectedRole, displayName);
          }}
        >
          <fieldset className="grid gap-2">
            <legend className="text-xs font-semibold text-[#B8AED0] mb-1">Preview Role</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {DEMO_ROLES.map((item) => {
                const active = selectedRole === item.role;
                return (
                  <motion.button
                    key={item.role}
                    type="button"
                    {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
                    onClick={() => setSelectedRole(item.role)}
                    className={`rounded-xl p-3 text-left transition-colors ${
                      active
                        ? 'bg-[#241A35] ring-1 ring-[#8B5CF6]/70 text-[#F3EEFC]'
                        : 'bg-[#1C1728] text-[#B8AED0] hover:bg-[#241A35]/70'
                    }`}
                  >
                    <div className="text-xs font-bold">{item.title}</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-[#8D83A6]">{item.summary}</div>
                  </motion.button>
                );
              })}
            </div>
          </fieldset>

          <label className="nether-field" htmlFor="demo-display-name">
            <span>
              Preview Display Name <small>(optional)</small>
            </span>
            <input
              id="demo-display-name"
              type="text"
              className="nether-input"
              maxLength={28}
              placeholder="e.g. Alex Ops"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </label>

          <motion.button
            type="submit"
            {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
            className="nether-btn nether-btn--primary w-full min-h-[44px] text-sm"
          >
            Enter Demo Dashboard
            <ArrowRight size={16} />
          </motion.button>
        </form>

        <p className="mt-5 flex items-center gap-2 text-[11px] text-[#8D83A6]">
          <ShieldCheck size={14} className="shrink-0 text-[#9BE6B0]" />
          Client-only prototype. No credentials are requested, sent, or stored.
        </p>
      </motion.main>
    </div>
  );
}
