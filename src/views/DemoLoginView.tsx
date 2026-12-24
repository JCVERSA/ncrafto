import { useCallback, useEffect, useRef, useState } from 'react';
import { Padlock, Terrain, Vault } from '@lucasmarkes/hairline/react';
import { ArrowRight, Check, Eye, EyeOff, KeyRound, Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import { AnimatePresence, motion, useAnimationControls } from 'motion/react';
import type { PanelRole } from '../types/panel.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import { getInteractiveButtonProps, getScaleEntrancePreset } from '../motion/motionPresets.ts';
import { NebulaBrandMark } from '../components/NebulaBrandMark.tsx';
import { AsciiNebulaBackground } from '../components/AsciiNebulaBackground.tsx';

interface DemoLoginViewProps {
  initialRole: PanelRole;
  onEnterDemo: (role: PanelRole, displayName?: string) => void;
  backendAvailable?: boolean;
  setupRequired?: boolean;
  tokenConfigured?: boolean;
  authError?: string | null;
  authBusy?: boolean;
  onBackendLogin?: (
    username: string,
    password: string,
    onGranted?: () => Promise<void> | void,
  ) => Promise<boolean | void> | boolean | void;
  onBackendSetup?: (
    password: string,
    onGranted?: () => Promise<void> | void,
  ) => Promise<boolean | void> | boolean | void;
}

type AuthOutcome = 'idle' | 'denied' | 'granted';

type BlueprintFigure = 'vault' | 'padlock' | 'terrain';

const FIGURE_SEQUENCE: BlueprintFigure[] = ['vault', 'padlock', 'terrain'];
const FIGURE_ROTATE_MS = 7000;

const DEMO_ROLES: Array<{ role: PanelRole; title: string; summary: string }> = [
  { role: 'owner', title: 'Owner', summary: 'Full control deck access including account management' },
  { role: 'admin', title: 'Admin', summary: 'Manage XUIDs, packs, snapshots, and destructive actions' },
  { role: 'operator', title: 'Operator', summary: 'Start/stop server, deploy builds, and use Bedrock console' },
  { role: 'viewer', title: 'Viewer', summary: 'Read-only inspection with seeds and sensitive fields redacted' },
];

const FIGURE_SPECS: Record<BlueprintFigure, { code: string; title: string; hint: string }> = {
  vault: {
    code: 'FIG-01 · VAULT',
    title: 'Access Vault Mechanism',
    hint: 'Sweep pointer around the dial to turn detents and retract locking bolts.',
  },
  padlock: {
    code: 'FIG-02 · SHACKLE',
    title: 'Owner Lock Assembly',
    hint: 'Approach the body with your pointer to release and swing the shackle.',
  },
  terrain: {
    code: 'FIG-03 · TOPOGRAPHY',
    title: 'Bedrock Chunk Matrix',
    hint: 'Move across the 81-pillar plinth to inspect local chunk elevation.',
  },
};

function CornerCrosshair({
  position,
  outcome,
  reducedMotion,
}: {
  position: 'tl' | 'tr' | 'bl' | 'br';
  outcome: AuthOutcome;
  reducedMotion: boolean;
}) {
  const posClass =
    position === 'tl'
      ? '-top-[7px] -left-[7px]'
      : position === 'tr'
        ? '-top-[7px] -right-[7px]'
        : position === 'bl'
          ? '-bottom-[7px] -left-[7px]'
          : '-bottom-[7px] -right-[7px]';

  const inwardX = position === 'tl' || position === 'bl' ? 5 : -5;
  const inwardY = position === 'tl' || position === 'tr' ? 5 : -5;
  const stroke =
    outcome === 'granted'
      ? '#9BE6B0'
      : outcome === 'denied'
        ? '#FF8F92'
        : 'rgba(255,255,255,0.34)';

  return (
    <motion.svg
      width="13"
      height="13"
      viewBox="0 0 13 13"
      aria-hidden="true"
      className={`pointer-events-none absolute z-20 ${posClass}`}
      initial={false}
      animate={
        reducedMotion
          ? { opacity: 1 }
          : outcome === 'granted'
            ? { x: inwardX, y: inwardY, rotate: 45, scale: 1.15 }
            : outcome === 'denied'
              ? { x: -inwardX * 0.6, y: -inwardY * 0.6, rotate: -15, scale: 1.1 }
              : { x: 0, y: 0, rotate: 0, scale: 1 }
      }
      transition={{ duration: reducedMotion ? 0 : 0.34, ease: [0.23, 1, 0.32, 1] }}
    >
      <path d="M6.5 0V13M0 6.5H13" stroke={stroke} strokeWidth={outcome === 'idle' ? '1' : '1.4'} />
    </motion.svg>
  );
}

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
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showDemoFallback, setShowDemoFallback] = useState(!backendAvailable);

  const isBackendMode = backendAvailable && !showDemoFallback && Boolean(onBackendLogin || onBackendSetup);
  const defaultFigure: BlueprintFigure = !isBackendMode
    ? 'terrain'
    : setupRequired
      ? 'padlock'
      : 'vault';
  const [figureMode, setFigureMode] = useState<BlueprintFigure>(defaultFigure);
  const [figureReadout, setFigureReadout] = useState<string>('READY');
  const [isStageHovered, setIsStageHovered] = useState(false);
  const [authOutcome, setAuthOutcome] = useState<AuthOutcome>('idle');
  const [outcomeNonce, setOutcomeNonce] = useState(0);
  const [isExiting, setIsExiting] = useState(false);
  const timersRef = useRef<number[]>([]);
  const frameControls = useAnimationControls();
  const formControls = useAnimationControls();

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  const clearScheduledTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  useEffect(() => () => clearScheduledTimers(), [clearScheduledTimers]);

  const triggerDenied = useCallback(() => {
    clearScheduledTimers();
    setIsExiting(false);
    setAuthOutcome('denied');
    setOutcomeNonce((n) => n + 1);
    if (!reducedMotion) {
      void frameControls.start({
        x: [0, -10, 9, -6, 4, -2, 0],
        transition: { duration: 0.44, ease: [0.36, 0.07, 0.19, 0.97] },
      });
      void formControls.start({
        x: [0, -10, 9, -6, 4, -2, 0],
        transition: { duration: 0.42, ease: [0.36, 0.07, 0.19, 0.97] },
      });
    }
    scheduleTimer(() => {
      setAuthOutcome((prev) => (prev === 'denied' ? 'idle' : prev));
    }, 1700);
  }, [clearScheduledTimers, formControls, frameControls, reducedMotion, scheduleTimer]);

  const playGrantedSequence = useCallback(async () => {
    clearScheduledTimers();
    setLocalError(null);
    setAuthOutcome('granted');
    setOutcomeNonce((n) => n + 1);
    if (!reducedMotion) {
      void frameControls.start({
        scale: [1, 1.022, 1],
        x: 0,
        transition: { duration: 0.48, ease: [0.23, 1, 0.32, 1] },
      });
      void formControls.start({
        x: 0,
        transition: { duration: 0.2 },
      });
    }
    const holdMs = reducedMotion ? 160 : 680;
    const exitMs = reducedMotion ? 80 : 280;
    await new Promise<void>((resolve) => {
      scheduleTimer(() => {
        setIsExiting(true);
        scheduleTimer(resolve, exitMs);
      }, holdMs);
    });
  }, [clearScheduledTimers, formControls, frameControls, reducedMotion, scheduleTimer]);

  const clearDeniedOnInput = useCallback(() => {
    if (authOutcome === 'denied') {
      setAuthOutcome('idle');
    }
    if (localError) {
      setLocalError(null);
    }
  }, [authOutcome, localError]);

  useEffect(() => {
    setFigureMode(defaultFigure);
    setFigureReadout('READY');
    setAuthOutcome('idle');
    setIsExiting(false);
  }, [defaultFigure]);

  useEffect(() => {
    if (reducedMotion || isStageHovered || authOutcome !== 'idle') return undefined;
    const timer = window.setInterval(() => {
      setFigureMode((prev) => {
        const nextIdx = (FIGURE_SEQUENCE.indexOf(prev) + 1) % FIGURE_SEQUENCE.length;
        return FIGURE_SEQUENCE[nextIdx];
      });
      setFigureReadout('READY');
    }, FIGURE_ROTATE_MS);
    return () => window.clearInterval(timer);
  }, [reducedMotion, isStageHovered, authOutcome]);

  const displayError = localError ?? authError;
  const activeSpec = FIGURE_SPECS[figureMode];
  const readoutText =
    authOutcome === 'granted'
      ? 'UNLOCKED'
      : authOutcome === 'denied'
        ? 'REJECTED'
        : figureReadout;
  const readoutClass =
    authOutcome === 'granted'
      ? 'text-[#9BE6B0]'
      : authOutcome === 'denied'
        ? 'text-[#FF8F92]'
        : 'text-[#D4CCE4]';
  const isLockedBusy = authBusy || authOutcome === 'granted';

  const modeKicker = isBackendMode
    ? setupRequired
      ? 'Self-Hosted Setup · Owner Claim'
      : 'Self-Hosted Backend · Authenticated'
    : 'Demo Mode · Interactive Preview';

  const credentialSpec = isBackendMode
    ? setupRequired
      ? 'Salted scrypt hash'
      : tokenConfigured
        ? 'PANEL_TOKEN / scrypt'
        : 'Salted scrypt hash'
    : 'Browser sandbox only';

  const sessionSpec = isBackendMode ? 'Memory-only bearer' : 'Role-scoped preview';

  return (
    <div className="nc-login-page min-h-screen w-full lg:grid lg:grid-cols-12">
      {/* Left 7 cols: Dimensional Drawing Architectural Blueprint Sheet + Hairline Figure */}
      <motion.aside
        aria-label="Nebula Craft system schematic"
        initial={false}
        animate={
          isExiting
            ? reducedMotion
              ? { opacity: 0 }
              : { opacity: 0, x: -24 }
            : { opacity: 1, x: 0 }
        }
        transition={{ duration: reducedMotion ? 0.08 : 0.28, ease: [0.23, 1, 0.32, 1] }}
        className="nc-blueprint-canvas relative overflow-hidden hidden lg:flex lg:col-span-7 flex-col justify-between"
      >
        <AsciiNebulaBackground
          outcome={authOutcome}
          reducedMotion={reducedMotion}
          opacity={0.94}
          className="absolute inset-0 z-0"
        />
        <div className="nc-ascii-vignette pointer-events-none absolute inset-0 z-0" aria-hidden="true" />

        {/* CAD Title Block */}
        <header className="relative z-10 flex items-center justify-between gap-6 border-b border-white/[0.09] bg-[#0D0A14]/88 shadow-[inset_0_-1px_0_rgba(255,255,255,0.05)] px-8 py-5">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-white/[0.14] bg-[#0B0912] p-1.5">
              <NebulaBrandMark />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold tracking-tight text-[#F3EEFC]" translate="no">
                Nebula Craft
              </div>
              <div className="text-[11px] text-[#958BA8]">
                Bedrock Dedicated Server Control Deck
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4 font-mono text-[10px] tracking-[0.08em] uppercase text-[#958BA8] tabular-nums shrink-0">
            <span>SHEET 01 · AUTH-GATE</span>
            <span aria-hidden="true" className="text-white/15">|</span>
            <span>SCALE 1:1</span>
          </div>
        </header>

        {/* CAD Projection Stage */}
        <div className="relative z-10 flex-1 flex flex-col justify-center px-10 py-8">
          <div className="mx-auto w-full max-w-[540px]">
            {/* Top Dimension Line (Dimensional Drawing spec style) */}
            <div className="mb-3 flex items-center justify-between gap-3 font-mono text-[10px] tracking-[0.08em] uppercase text-[#958BA8]">
              <span>{activeSpec.code}</span>
              <div className="flex-1 flex items-center gap-2" aria-hidden="true">
                <span className="h-2.5 w-px bg-white/25" />
                <span
                  className={`h-px flex-1 transition-colors duration-200 ${
                    authOutcome === 'granted'
                      ? 'bg-[#9BE6B0]/70'
                      : authOutcome === 'denied'
                        ? 'bg-[#FF8F92]/70'
                        : 'bg-white/15'
                  }`}
                />
                <span className="px-1.5 text-[9.5px] text-[#A297BC] tabular-nums">W1 = 460 · 5:4</span>
                <span
                  className={`h-px flex-1 transition-colors duration-200 ${
                    authOutcome === 'granted'
                      ? 'bg-[#9BE6B0]/70'
                      : authOutcome === 'denied'
                        ? 'bg-[#FF8F92]/70'
                        : 'bg-white/15'
                  }`}
                />
                <span className="h-2.5 w-px bg-white/25" />
              </div>
              <span className={`tabular-nums transition-colors duration-200 ${readoutClass}`}>
                STATE · {readoutText}
              </span>
            </div>

            {/* Dashed CAD Envelope with Corner Crosshairs, Side Hatching & Auth Choreography */}
            <motion.div
              className={`nc-blueprint-frame p-3 ${
                authOutcome === 'granted'
                  ? 'nc-blueprint-frame--granted'
                  : authOutcome === 'denied'
                    ? 'nc-blueprint-frame--denied'
                    : ''
              }`}
              initial={false}
              animate={frameControls}
              onMouseEnter={() => setIsStageHovered(true)}
              onMouseLeave={() => setIsStageHovered(false)}
              onFocusCapture={() => setIsStageHovered(true)}
              onBlurCapture={() => setIsStageHovered(false)}
            >
              <CornerCrosshair position="tl" outcome={authOutcome} reducedMotion={reducedMotion} />
              <CornerCrosshair position="tr" outcome={authOutcome} reducedMotion={reducedMotion} />
              <CornerCrosshair position="bl" outcome={authOutcome} reducedMotion={reducedMotion} />
              <CornerCrosshair position="br" outcome={authOutcome} reducedMotion={reducedMotion} />

              {/* One-shot Laser Scanline Sweep (Denied: red top→bottom | Granted: emerald bottom→top) */}
              {!reducedMotion && authOutcome !== 'idle' && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden z-10">
                  <motion.div
                    key={`scan-${authOutcome}-${outcomeNonce}`}
                    initial={{ y: authOutcome === 'granted' ? '110%' : '-12%', opacity: 0.95 }}
                    animate={{ y: authOutcome === 'granted' ? '-18%' : '118%', opacity: [0.95, 0.9, 0] }}
                    transition={{ duration: 0.62, ease: [0.22, 1, 0.36, 1] }}
                    className={`absolute inset-x-0 h-[2px] ${
                      authOutcome === 'granted'
                        ? 'bg-[#9BE6B0] shadow-[0_0_24px_rgba(155,230,176,0.75)]'
                        : 'bg-[#FF8F92] shadow-[0_0_24px_rgba(255,143,146,0.75)]'
                    }`}
                  />
                </div>
              )}

              {/* Concentric Vault Calibration Rings on Access Granted */}
              {!reducedMotion && authOutcome === 'granted' && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-10 grid place-items-center overflow-hidden"
                >
                  <motion.span
                    key={`ring-a-${outcomeNonce}`}
                    initial={{ scale: 0.25, opacity: 0.85 }}
                    animate={{ scale: 1.9, opacity: 0 }}
                    transition={{ duration: 0.68, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute h-44 w-44 rounded-full border border-[#9BE6B0]/80"
                  />
                  <motion.span
                    key={`ring-b-${outcomeNonce}`}
                    initial={{ scale: 0.25, opacity: 0.55 }}
                    animate={{ scale: 2.35, opacity: 0 }}
                    transition={{ duration: 0.78, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute h-44 w-44 rounded-full border border-dashed border-[#9BE6B0]/60"
                  />
                </div>
              )}

              <div className="grid grid-cols-[14px_minmax(0,1fr)_14px] gap-3 items-stretch">
                <div className="nc-blueprint-hatch border-r border-white/[0.06]" aria-hidden="true" />

                <div className="py-2">
                  <motion.div
                    className="mx-auto w-full max-w-[360px]"
                    initial={false}
                    animate={
                      reducedMotion
                        ? { scale: 1 }
                        : authOutcome === 'granted'
                          ? { scale: 1.045 }
                          : authOutcome === 'denied'
                            ? { scale: 0.975 }
                            : { scale: 1 }
                    }
                    transition={{ duration: reducedMotion ? 0 : 0.42, ease: [0.23, 1, 0.32, 1] }}
                  >
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.div
                        key={figureMode}
                        initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                        transition={{ duration: reducedMotion ? 0 : 0.28, ease: [0.23, 1, 0.32, 1] }}
                      >
                        {figureMode === 'vault' && (
                          <Vault
                            theme="dark"
                            intensity={reducedMotion ? 0 : 0.8}
                            play={!reducedMotion && authOutcome === 'idle'}
                            onRead={(text) => setFigureReadout(text.toUpperCase())}
                            label="Interactive combination vault security schematic"
                          />
                        )}
                        {figureMode === 'padlock' && (
                          <Padlock
                            theme="dark"
                            intensity={reducedMotion ? 0 : 0.8}
                            play={!reducedMotion && authOutcome === 'idle'}
                            onRead={(text) => setFigureReadout(text.toUpperCase())}
                            label="Interactive padlock latch schematic"
                          />
                        )}
                        {figureMode === 'terrain' && (
                          <Terrain
                            theme="dark"
                            intensity={reducedMotion ? 0 : 0.78}
                            play={!reducedMotion && authOutcome === 'idle'}
                            onRead={(text) => setFigureReadout(text.toUpperCase())}
                            label="Interactive isometric Minecraft world terrain schematic"
                          />
                        )}
                      </motion.div>
                    </AnimatePresence>
                  </motion.div>
                </div>

                <div className="nc-blueprint-hatch border-l border-white/[0.06]" aria-hidden="true" />
              </div>
            </motion.div>

            {/* Figure Title */}
            <div className="mt-4">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={figureMode}
                  initial={reducedMotion ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reducedMotion ? 0 : 0.2 }}
                >
                  <div className="text-xs font-medium text-[#E6DFF4]">{activeSpec.title}</div>
                  <p className="mt-0.5 text-[11px] text-[#958BA8]">{activeSpec.hint}</p>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* CAD Variable & Architecture Table */}
        <footer className="relative z-10 grid grid-cols-3 divide-x divide-white/[0.09] border-t border-white/[0.09] bg-[#0B0912]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] font-mono text-[11px]">
          <div className="px-6 py-4">
            <span className="block text-[9.5px] tracking-[0.08em] uppercase text-[#8A809D]">
              L0 · Transport
            </span>
            <span className="mt-1 block text-[#D4CCE4]">Same-origin API &amp; WS</span>
          </div>
          <div className="px-6 py-4">
            <span className="block text-[9.5px] tracking-[0.08em] uppercase text-[#8A809D]">
              L1 · Verification
            </span>
            <span className="mt-1 block text-[#D4CCE4]">{credentialSpec}</span>
          </div>
          <div className="px-6 py-4">
            <span className="block text-[9.5px] tracking-[0.08em] uppercase text-[#8A809D]">
              L2 · Session Scope
            </span>
            <span className="mt-1 block text-[#D4CCE4]">{sessionSpec}</span>
          </div>
        </footer>
      </motion.aside>

      {/* Right 5 cols: Restrained Architectural Authentication Desk */}
      <motion.main
        {...getScaleEntrancePreset(reducedMotion)}
        animate={
          isExiting
            ? reducedMotion
              ? { opacity: 0 }
              : { opacity: 0, x: 24, scale: 0.99 }
            : { opacity: 1, x: 0, scale: 1 }
        }
        transition={{ duration: reducedMotion ? 0.08 : 0.28, ease: [0.23, 1, 0.32, 1] }}
        className="relative overflow-hidden lg:col-span-5 flex min-h-screen flex-col justify-between bg-[#0F0B17] lg:border-l lg:border-white/[0.09] p-6 sm:p-10 lg:px-12 lg:py-10"
      >
        <AsciiNebulaBackground
          outcome={authOutcome}
          reducedMotion={reducedMotion}
          opacity={0.42}
          className="absolute inset-0 z-0 lg:hidden"
        />
        <div className="nc-ascii-vignette pointer-events-none absolute inset-0 z-0 lg:hidden" aria-hidden="true" />

        {/* Mobile Brand Header (shown below lg breakpoint) */}
        <div className="relative z-10 flex items-center justify-between gap-3 lg:justify-end">
          <div className="flex items-center gap-3 lg:hidden">
            <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-white/[0.14] bg-[#0B0912] p-1">
              <NebulaBrandMark />
            </div>
            <span className="text-sm font-semibold tracking-tight text-[#F3EEFC]" translate="no">
              Nebula Craft
            </span>
          </div>

          <span className="font-mono text-[10.5px] tracking-wide text-[#958BA8]">
            {modeKicker}
          </span>
        </div>

        {/* Form Container */}
        <motion.div
          className="relative z-10 mx-auto my-auto w-full max-w-[390px] py-8"
          initial={false}
          animate={formControls}
        >
          {isBackendMode && setupRequired ? (
            <>
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-[#F3EEFC] text-balance">
                  Claim Owner Access
                </h1>
                <p className="mt-2 text-xs leading-relaxed text-[#A297BC]">
                  No <span className="font-mono text-[#E6DFF4]">PANEL_TOKEN</span> is configured in your environment yet. Choose a strong owner password to lock and initialize this panel.
                </p>
              </div>

              <form
                className="mt-7 grid gap-4"
                onSubmit={async (event) => {
                  event.preventDefault();
                  setLocalError(null);
                  if (password.length < 8) {
                    setLocalError('Password must be at least 8 characters.');
                    triggerDenied();
                    return;
                  }
                  if (password !== confirmPassword) {
                    setLocalError('Passwords do not match.');
                    triggerDenied();
                    return;
                  }
                  const ok = await onBackendSetup?.(password, playGrantedSequence);
                  if (ok === false) {
                    triggerDenied();
                  }
                }}
              >
                <label className="grid gap-1.5 text-xs font-medium text-[#D4CCE4]" htmlFor="setup-owner-password">
                  <span>Owner Password</span>
                  <div className="relative">
                    <input
                      id="setup-owner-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      autoComplete="new-password"
                      disabled={isLockedBusy}
                      className={`nc-blueprint-input pr-10 font-mono ${
                        authOutcome === 'denied'
                          ? 'nc-blueprint-input--denied'
                          : authOutcome === 'granted'
                            ? 'nc-blueprint-input--granted'
                            : ''
                      }`}
                      placeholder="Minimum 8 characters"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        clearDeniedOnInput();
                      }}
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute inset-y-0 right-0 grid w-10 place-items-center text-[#958BA8] hover:text-[#F3EEFC] cursor-pointer"
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </label>

                <label className="grid gap-1.5 text-xs font-medium text-[#D4CCE4]" htmlFor="setup-owner-confirm">
                  <span>Confirm Owner Password</span>
                  <input
                    id="setup-owner-confirm"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    disabled={isLockedBusy}
                    className={`nc-blueprint-input font-mono ${
                      authOutcome === 'denied'
                        ? 'nc-blueprint-input--denied'
                        : authOutcome === 'granted'
                          ? 'nc-blueprint-input--granted'
                          : ''
                    }`}
                    placeholder="Re-enter password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      clearDeniedOnInput();
                    }}
                  />
                </label>

                <AnimatePresence initial={false}>
                  {displayError && (
                    <motion.p
                      key={displayError}
                      initial={reducedMotion ? false : { opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: reducedMotion ? 0 : 0.18 }}
                      className="rounded-lg border border-[#FF8F92]/35 bg-[#FF8F92]/10 px-3 py-2 text-xs text-[#FF8F92]"
                    >
                      {displayError}
                    </motion.p>
                  )}
                </AnimatePresence>

                <motion.button
                  type="submit"
                  disabled={isLockedBusy}
                  {...getInteractiveButtonProps(reducedMotion, isLockedBusy, isTouch)}
                  className={`nc-blueprint-submit mt-1 ${
                    authOutcome === 'granted'
                      ? 'nc-blueprint-submit--granted'
                      : authOutcome === 'denied'
                        ? 'nc-blueprint-submit--denied'
                        : ''
                  }`}
                >
                  {authOutcome === 'granted' ? (
                    <>
                      <Check size={15} strokeWidth={2.6} />
                      Access Granted
                    </>
                  ) : authOutcome === 'denied' ? (
                    <>
                      <ShieldAlert size={15} />
                      Check Password
                    </>
                  ) : (
                    <>
                      <KeyRound size={14} />
                      {authBusy ? 'Initializing…' : 'Set Owner Password & Enter'}
                    </>
                  )}
                </motion.button>
              </form>
            </>
          ) : isBackendMode ? (
            <>
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-[#F3EEFC] text-balance">
                  Sign in to Nebula Craft
                </h1>
                <p className="mt-2 text-xs leading-relaxed text-[#A297BC]">
                  {tokenConfigured
                    ? 'Leave Username blank to sign in with your server PANEL_TOKEN as Owner, or enter a named account below.'
                    : 'Leave Username blank to sign in with your Owner password, or enter a named account below.'}
                </p>
              </div>

              <form
                className="mt-7 grid gap-4"
                onSubmit={async (event) => {
                  event.preventDefault();
                  setLocalError(null);
                  if (!password.trim()) {
                    setLocalError('Enter your password or PANEL_TOKEN.');
                    triggerDenied();
                    return;
                  }
                  const ok = await onBackendLogin?.(username, password, playGrantedSequence);
                  if (ok === false) {
                    triggerDenied();
                  }
                }}
              >
                <label className="grid gap-1.5 text-xs font-medium text-[#D4CCE4]" htmlFor="login-username">
                  <span>
                    Username <span className="font-normal text-[#958BA8]">(optional for Owner)</span>
                  </span>
                  <input
                    id="login-username"
                    type="text"
                    autoComplete="username"
                    disabled={isLockedBusy}
                    className={`nc-blueprint-input ${
                      authOutcome === 'granted' ? 'nc-blueprint-input--granted' : ''
                    }`}
                    placeholder="Blank = Owner"
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      clearDeniedOnInput();
                    }}
                  />
                </label>

                <label className="grid gap-1.5 text-xs font-medium text-[#D4CCE4]" htmlFor="login-password">
                  <span>{username.trim() ? 'Password' : tokenConfigured ? 'PANEL_TOKEN' : 'Owner Password'}</span>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      disabled={isLockedBusy}
                      className={`nc-blueprint-input pr-10 font-mono ${
                        authOutcome === 'denied'
                          ? 'nc-blueprint-input--denied'
                          : authOutcome === 'granted'
                            ? 'nc-blueprint-input--granted'
                            : ''
                      }`}
                      placeholder={
                        username.trim()
                          ? 'Enter account password'
                          : tokenConfigured
                            ? 'Paste PANEL_TOKEN'
                            : 'Enter Owner password'
                      }
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        clearDeniedOnInput();
                      }}
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? 'Hide token or password' : 'Show token or password'}
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute inset-y-0 right-0 grid w-10 place-items-center text-[#958BA8] hover:text-[#F3EEFC] cursor-pointer"
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </label>

                <AnimatePresence initial={false}>
                  {displayError && (
                    <motion.p
                      key={displayError}
                      initial={reducedMotion ? false : { opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: reducedMotion ? 0 : 0.18 }}
                      className="rounded-lg border border-[#FF8F92]/35 bg-[#FF8F92]/10 px-3 py-2 text-xs text-[#FF8F92]"
                    >
                      {displayError}
                    </motion.p>
                  )}
                </AnimatePresence>

                <motion.button
                  type="submit"
                  disabled={isLockedBusy}
                  {...getInteractiveButtonProps(reducedMotion, isLockedBusy, isTouch)}
                  className={`nc-blueprint-submit mt-1 ${
                    authOutcome === 'granted'
                      ? 'nc-blueprint-submit--granted'
                      : authOutcome === 'denied'
                        ? 'nc-blueprint-submit--denied'
                        : ''
                  }`}
                >
                  {authOutcome === 'granted' ? (
                    <>
                      <Check size={15} strokeWidth={2.6} />
                      Access Granted
                    </>
                  ) : authOutcome === 'denied' ? (
                    <>
                      <ShieldAlert size={15} />
                      Access Denied
                    </>
                  ) : (
                    <>
                      <Lock size={14} />
                      {authBusy ? 'Signing in…' : 'Sign In'}
                    </>
                  )}
                </motion.button>
              </form>
            </>
          ) : (
            <>
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-[#F3EEFC] text-balance">
                  Explore Nebula Craft
                </h1>
                <p className="mt-2 text-xs leading-relaxed text-[#A297BC]">
                  Pick a role to preview server lifecycles, world tooling, and live diagnostics locally in your browser.
                </p>
              </div>

              <form
                className="mt-6 grid gap-4"
                onSubmit={async (event) => {
                  event.preventDefault();
                  await playGrantedSequence();
                  onEnterDemo(selectedRole, displayName);
                }}
              >
                <fieldset className="grid gap-2">
                  <legend className="mb-1 text-xs font-medium text-[#D4CCE4]">Preview Role</legend>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {DEMO_ROLES.map((item) => {
                      const active = selectedRole === item.role;
                      return (
                        <motion.button
                          key={item.role}
                          type="button"
                          aria-pressed={active}
                          disabled={isLockedBusy}
                          {...getInteractiveButtonProps(reducedMotion, isLockedBusy, isTouch)}
                          onClick={() => setSelectedRole(item.role)}
                          className={`rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                            active
                              ? 'border-[#F3EEFC]/65 bg-[#1C1728] text-[#F3EEFC]'
                              : 'border-white/[0.08] bg-[#0B0912] text-[#A297BC] hover:border-white/[0.18] hover:text-[#E6DFF4]'
                          }`}
                        >
                          <div className="text-xs font-semibold">{item.title}</div>
                          <div className="mt-1 text-[11px] leading-snug text-[#958BA8]">{item.summary}</div>
                        </motion.button>
                      );
                    })}
                  </div>
                </fieldset>

                <label className="grid gap-1.5 text-xs font-medium text-[#D4CCE4]" htmlFor="demo-display-name">
                  <span>
                    Preview Display Name <span className="font-normal text-[#958BA8]">(optional)</span>
                  </span>
                  <input
                    id="demo-display-name"
                    type="text"
                    disabled={isLockedBusy}
                    className={`nc-blueprint-input ${
                      authOutcome === 'granted' ? 'nc-blueprint-input--granted' : ''
                    }`}
                    maxLength={28}
                    placeholder="e.g. Alex Ops"
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                  />
                </label>

                <motion.button
                  type="submit"
                  disabled={isLockedBusy}
                  {...getInteractiveButtonProps(reducedMotion, isLockedBusy, isTouch)}
                  className={`nc-blueprint-submit mt-1 ${
                    authOutcome === 'granted' ? 'nc-blueprint-submit--granted' : ''
                  }`}
                >
                  {authOutcome === 'granted' ? (
                    <>
                      <Check size={15} strokeWidth={2.6} />
                      Workspace Ready
                    </>
                  ) : (
                    <>
                      Enter Demo Dashboard
                      <ArrowRight size={15} />
                    </>
                  )}
                </motion.button>
              </form>
            </>
          )}
        </motion.div>

        {/* Bottom Verification & Mode Toggle Footer */}
        <footer className="relative z-10 flex items-center justify-between gap-3 border-t border-white/[0.08] pt-4 text-[11px] text-[#958BA8]">
          {isBackendMode && setupRequired ? (
            <span className="flex items-center gap-1.5">
              <ShieldCheck size={14} className="shrink-0 text-[#9BE6B0]" />
              Saved locally in <span className="font-mono text-[#D4CCE4]">data/panel-users.json</span>
            </span>
          ) : isBackendMode ? (
            <span className="flex items-center gap-1.5">
              <ShieldCheck size={14} className="shrink-0 text-[#9BE6B0]" />
              Session token kept in memory only
            </span>
          ) : (
            <span className="flex items-center gap-1.5">
              <ShieldCheck size={14} className="shrink-0 text-[#9BE6B0]" />
              Local preview mode · no credentials sent
            </span>
          )}

          {isBackendMode ? (
            <button
              type="button"
              onClick={() => {
                setLocalError(null);
                setShowDemoFallback(true);
              }}
              className="shrink-0 text-[#B8AED0] underline decoration-white/20 underline-offset-4 hover:text-[#F3EEFC] transition-colors cursor-pointer"
            >
              Preview Demo
            </button>
          ) : (
            backendAvailable && (
              <button
                type="button"
                onClick={() => {
                  setLocalError(null);
                  setShowDemoFallback(false);
                }}
                className="shrink-0 text-[#B8AED0] underline decoration-white/20 underline-offset-4 hover:text-[#F3EEFC] transition-colors cursor-pointer"
              >
                Backend Sign In
              </button>
            )
          )}
        </footer>
      </motion.main>
    </div>
  );
}
