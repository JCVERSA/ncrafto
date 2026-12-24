import { useState } from 'react';
import { ArrowRight, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import type { PanelRole } from '../types/panel.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import { getInteractiveButtonProps, getScaleEntrancePreset } from '../motion/motionPresets.ts';
import { NebulaBrandMark } from '../components/NebulaBrandMark.tsx';

interface DemoLoginViewProps {
  initialRole: PanelRole;
  onEnterDemo: (role: PanelRole, displayName?: string) => void;
  backendAvailable?: boolean;
  setupRequired?: boolean;
  tokenConfigured?: boolean;
  authError?: string | null;
  authBusy?: boolean;
  onBackendLogin?: (username: string, password: string) => Promise<void> | void;
  onBackendSetup?: (password: string) => Promise<void> | void;
}

const DEMO_ROLES: Array<{ role: PanelRole; title: string; summary: string }> = [
  { role: 'owner', title: 'Owner', summary: 'Full control deck access including account management' },
  { role: 'admin', title: 'Admin', summary: 'Manage XUIDs, packs, snapshots, and destructive actions' },
  { role: 'operator', title: 'Operator', summary: 'Start/stop server, deploy builds, and use Bedrock console' },
  { role: 'viewer', title: 'Viewer', summary: 'Read-only inspection with seeds and sensitive fields redacted' },
];

export function DemoLoginView({
  initialRole,
  onEnterDemo,
  backendAvailable = false,
  setupRequired = false,
  tokenConfigured = false,
  authError = null,
  authBusy = false,
  onBackendLogin,
  onBackendSetup,
}: DemoLoginViewProps) {
  const { reducedMotion, isTouch } = useNebulaMotion();
  const [selectedRole, setSelectedRole] = useState<PanelRole>(initialRole);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [showDemoFallback, setShowDemoFallback] = useState(!backendAvailable);

  const isBackendMode = backendAvailable && !showDemoFallback && Boolean(onBackendLogin || onBackendSetup);
  const displayError = localError ?? authError;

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
              {isBackendMode
                ? setupRequired
                  ? 'Self-Hosted Setup · Owner Claim'
                  : 'Self-Hosted Backend · Authenticated'
                : 'Demo Mode · Interactive Preview'}
            </span>
            <h1 className="mt-0.5 nc-page-title" translate="no">
              Nebula Craft
            </h1>
            <p className="nc-meta">Your Bedrock world command desk</p>
          </div>
        </div>

        <div className="my-5 nc-divider" />

        {isBackendMode && setupRequired ? (
          <>
            <div className="text-xs leading-relaxed text-[#B8AED0]">
              <strong className="block text-[#F3EEFC] mb-1">Claim Owner Access</strong>
              No <span className="font-mono text-[#69E5EA]">PANEL_TOKEN</span> is set in your server environment yet. Choose a strong owner password to initialize this self-hosted panel. It is stored with a salted <span className="font-mono">scrypt</span> hash and locks this setup step immediately.
            </div>

            <form
              className="mt-5 grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                setLocalError(null);
                if (password.length < 8) {
                  setLocalError('Password must be at least 8 characters.');
                  return;
                }
                if (password !== confirmPassword) {
                  setLocalError('Passwords do not match.');
                  return;
                }
                void onBackendSetup?.(password);
              }}
            >
              <label className="nether-field" htmlFor="setup-owner-password">
                <span>Owner Password</span>
                <input
                  id="setup-owner-password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  className="nether-input font-mono"
                  placeholder="Minimum 8 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>

              <label className="nether-field" htmlFor="setup-owner-confirm">
                <span>Confirm Owner Password</span>
                <input
                  id="setup-owner-confirm"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  className="nether-input font-mono"
                  placeholder="Re-enter password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </label>

              {displayError && (
                <p className="rounded-lg bg-[#FF8F92]/10 border border-[#FF8F92]/25 px-3 py-2 text-xs text-[#FF8F92]">
                  {displayError}
                </p>
              )}

              <motion.button
                type="submit"
                disabled={authBusy}
                {...getInteractiveButtonProps(reducedMotion, authBusy, isTouch)}
                className="nether-btn nether-btn--primary w-full min-h-[44px] text-sm"
              >
                <KeyRound size={15} />
                {authBusy ? 'Initializing…' : 'Set Owner Password & Enter'}
              </motion.button>
            </form>

            <div className="mt-4 flex items-center justify-between gap-2 text-[11px] text-[#8D83A6]">
              <span className="flex items-center gap-1.5">
                <ShieldCheck size={14} className="shrink-0 text-[#9BE6B0]" />
                Saved locally in <span className="font-mono">data/panel-users.json</span>
              </span>
              <button
                type="button"
                onClick={() => setShowDemoFallback(true)}
                className="underline decoration-white/20 hover:text-[#F3EEFC] transition-colors"
              >
                Preview Demo
              </button>
            </div>
          </>
        ) : isBackendMode ? (
          <>
            <div className="text-xs leading-relaxed text-[#B8AED0]">
              <strong className="block text-[#F3EEFC] mb-1">Sign in to Nebula Craft</strong>
              {tokenConfigured
                ? 'Leave Username blank to sign in with your server PANEL_TOKEN as Owner, or enter a named account username and password.'
                : 'Leave Username blank to sign in with your Owner password, or enter a named account username and password.'}
            </div>

            <form
              className="mt-5 grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                setLocalError(null);
                if (!password.trim()) {
                  setLocalError('Enter your password or PANEL_TOKEN.');
                  return;
                }
                void onBackendLogin?.(username, password);
              }}
            >
              <label className="nether-field" htmlFor="login-username">
                <span>
                  Username <small>(optional for Owner)</small>
                </span>
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  className="nether-input"
                  placeholder="Blank = Owner"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </label>

              <label className="nether-field" htmlFor="login-password">
                <span>{username.trim() ? 'Password' : tokenConfigured ? 'PANEL_TOKEN' : 'Owner Password'}</span>
                <input
                  id="login-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  className="nether-input font-mono"
                  placeholder={username.trim() ? 'Enter account password' : tokenConfigured ? 'Paste PANEL_TOKEN' : 'Enter Owner password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>

              {displayError && (
                <p className="rounded-lg bg-[#FF8F92]/10 border border-[#FF8F92]/25 px-3 py-2 text-xs text-[#FF8F92]">
                  {displayError}
                </p>
              )}

              <motion.button
                type="submit"
                disabled={authBusy}
                {...getInteractiveButtonProps(reducedMotion, authBusy, isTouch)}
                className="nether-btn nether-btn--primary w-full min-h-[44px] text-sm"
              >
                <Lock size={15} />
                {authBusy ? 'Signing in…' : 'Sign In'}
              </motion.button>
            </form>

            <div className="mt-4 flex items-center justify-between gap-2 text-[11px] text-[#8D83A6]">
              <span className="flex items-center gap-1.5">
                <ShieldCheck size={14} className="shrink-0 text-[#9BE6B0]" />
                Session token kept in memory only
              </span>
              <button
                type="button"
                onClick={() => setShowDemoFallback(true)}
                className="underline decoration-white/20 hover:text-[#F3EEFC] transition-colors"
              >
                Preview Demo
              </button>
            </div>
          </>
        ) : (
          <>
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

            <div className="mt-5 flex items-center justify-between gap-2 text-[11px] text-[#8D83A6]">
              <p className="flex items-center gap-2">
                <ShieldCheck size={14} className="shrink-0 text-[#9BE6B0]" />
                Local preview mode. No credentials are requested, sent, or stored.
              </p>
              {backendAvailable && (
                <button
                  type="button"
                  onClick={() => setShowDemoFallback(false)}
                  className="shrink-0 underline decoration-white/20 hover:text-[#F3EEFC] transition-colors"
                >
                  Backend Sign In
                </button>
              )}
            </div>
          </>
        )}
      </motion.main>
    </div>
  );
}
