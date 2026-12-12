import { Fragment, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  InformationCircleIcon,
  LockPasswordIcon,
  PlayIcon,
  StopIcon,
} from '@hugeicons/core-free-icons';
import { Check, ChevronDown, RotateCw, SlidersHorizontal, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { RESOLVED_NAV_GROUPS } from '../navigation/shellNavigation.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import {
  getBottomSheetPreset,
  getInteractiveButtonProps,
  getModalBackdropPreset,
} from '../motion/motionPresets.ts';
import type { ManagedWorld, PanelRole, PanelTabId, ServerLifecycle } from '../types/panel.ts';
import { NebulaBrandMark } from './NebulaBrandMark.tsx';
import { NebulaStatus, serverStatusPresentation } from './StatusPill.tsx';

interface MobileNavDrawerProps {
  open: boolean;
  onClose: () => void;
  activeTab: PanelTabId;
  onSelectTab: (tab: PanelTabId) => void;
  serverStatus: ServerLifecycle;
  bdsVersion: string;
  activeWorldName: string;
  activeWorldId?: string;
  worlds?: ManagedWorld[];
  canOperate?: boolean;
  pipelineBusy?: boolean;
  onSwitchWorld?: (world: ManagedWorld) => void;
  onStartServer?: () => void;
  onStopServer?: () => void;
  onRestartServer?: () => void;
  role: PanelRole;
  demoUser: string;
  onOpenSettings: () => void;
  onOpenAbout: () => void;
  onLockDemo: () => void;
  returnFocusRef?: React.RefObject<HTMLButtonElement | null>;
}

function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true');
}

export function MobileNavDrawerContent({
  onClose,
  activeTab,
  onSelectTab,
  serverStatus,
  bdsVersion,
  activeWorldName,
  activeWorldId,
  worlds = [],
  canOperate = true,
  pipelineBusy = false,
  onSwitchWorld,
  onStartServer,
  onStopServer,
  onRestartServer,
  role,
  demoUser,
  onOpenSettings,
  onOpenAbout,
  onLockDemo,
}: Omit<MobileNavDrawerProps, 'open' | 'returnFocusRef'>) {
  const { reducedMotion, isTouch } = useNebulaMotion();
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const statusInfo = serverStatusPresentation(serverStatus);
  const busy = serverStatus === 'starting' || serverStatus === 'stopping' || pipelineBusy;
  const isRunning = serverStatus === 'running';

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Sheet Grab Handle & Compact Header */}
      <div className="shrink-0 px-3.5 pt-2 pb-2.5 border-b border-white/[0.06]">
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/15" aria-hidden="true" />
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-[#1C1728] ring-1 ring-white/[0.07] p-1">
              <NebulaBrandMark />
            </div>
            <div className="min-w-0">
              <div className="truncate text-[14px] font-bold tracking-tight text-[#F3EEFC]" translate="no">
                Nebula Craft
              </div>
              <div className="truncate text-[11px] leading-tight text-[#8D83A6]">
                Bedrock Control Deck
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            data-drawer-close="true"
            aria-label="Close navigation menu"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#1C1728]/70 text-[#8D83A6] ring-1 ring-white/[0.06] hover:bg-[#1C1728] hover:text-[#F3EEFC] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A78BFA]/70"
          >
            <X size={17} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Scrollable Joined Bento Grid + Connected Status & Control Strip */}
      <div className="nc-no-scrollbar min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-3">
        <div className="nc-bento-shell">
          <nav aria-label="Mobile navigation">
            {RESOLVED_NAV_GROUPS.map((group, groupIdx) => (
              <Fragment key={group.id}>
                <div
                  className={`flex items-center justify-between px-3 py-1.5 bg-[#15111F]/70 text-[11px] font-medium text-[#8D83A6] ${
                    groupIdx > 0 ? 'border-t border-white/[0.055]' : ''
                  } border-b border-white/[0.055]`}
                >
                  <span>{group.label}</span>
                  <span className="font-mono text-[10px] text-[#8D83A6]/80">
                    {group.items.length} views
                  </span>
                </div>
                <div className="nc-bento-grid">
                  {group.items.map((tab) => {
                    const active = activeTab === tab.id;
                    return (
                      <motion.button
                        key={tab.id}
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => {
                          onSelectTab(tab.id);
                          onClose();
                        }}
                        {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
                        className={`nc-bento-tile group${active ? ' is-active' : ''}`}
                      >
                        <span
                          className={`grid h-6 w-6 shrink-0 place-items-center rounded-md transition-colors duration-150 ${
                            active ? 'text-[#A78BFA]' : 'text-[#8D83A6] group-hover:text-[#F3EEFC]'
                          }`}
                        >
                          <HugeiconsIcon icon={tab.icon} size={18} strokeWidth={1.9} />
                        </span>
                        <span className="max-w-full truncate whitespace-nowrap">{tab.label}</span>
                      </motion.button>
                    );
                  })}
                </div>
              </Fragment>
            ))}
          </nav>

          {/* Connected Live Status Strip + Inline Quick Instance Switcher + Server Controls */}
          <section aria-label="Active instance and server controls" className="nc-bento-status-strip">
            <div className="flex items-center justify-between gap-2.5 px-3 py-2.5">
              <button
                type="button"
                onClick={() => {
                  onSelectTab('overview');
                  onClose();
                }}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A78BFA]/70"
              >
                <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#1C1728] ring-1 ring-white/[0.06]">
                  <img
                    src="/assets/minecraft/grass-block.webp"
                    alt=""
                    className="h-5 w-5 object-contain [image-rendering:pixelated]"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold leading-tight text-[#F3EEFC]">
                    {activeWorldName}
                  </div>
                  <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] leading-none text-[#8D83A6]">
                    <NebulaStatus
                      label={statusInfo.shortLabel}
                      tone={statusInfo.tone}
                      pulse={statusInfo.pulse}
                      surface="inline"
                    />
                    <span aria-hidden="true">·</span>
                    <span className="truncate font-mono text-[11px] tabular-nums text-[#8D83A6]">
                      BDS {bdsVersion}
                    </span>
                  </div>
                </div>
              </button>

              {worlds.length > 0 && (
                <button
                  type="button"
                  aria-expanded={switcherOpen}
                  aria-controls="mobile-instance-switcher"
                  onClick={() => setSwitcherOpen((prev) => !prev)}
                  className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-[#1C1728] px-3 text-xs font-medium text-[#B8AED0] ring-1 ring-white/[0.07] hover:bg-[#241A35] hover:text-[#F3EEFC] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A78BFA]/70"
                >
                  <span>Switch</span>
                  <ChevronDown
                    size={14}
                    aria-hidden="true"
                    className={`text-[#8D83A6] transition-transform duration-150 ${
                      switcherOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              )}
            </div>

            {/* Expandable Quick Instance Switcher */}
            {worlds.length > 0 && (
              <div
                id="mobile-instance-switcher"
                className="nc-grid-collapse"
                data-expanded={switcherOpen ? 'true' : 'false'}
                data-reduced={reducedMotion ? 'true' : 'false'}
              >
                <div className="nc-grid-collapse__inner">
                  <div className="border-t border-white/[0.06] bg-[#0B0912]/70 px-2.5 py-2 space-y-1">
                    <div className="flex items-center justify-between px-1 pb-1 text-[11px] font-medium text-[#8D83A6]">
                      <span>Quick Instance Switcher</span>
                      {!canOperate && <span className="text-[10.5px]">Read-only</span>}
                    </div>
                    {worlds.map((world) => {
                      const isCurrent =
                        (activeWorldId && world.id === activeWorldId) || world.name === activeWorldName;
                      return (
                        <button
                          key={world.id}
                          type="button"
                          disabled={!canOperate || busy}
                          onClick={() => {
                            onSwitchWorld?.(world);
                            setSwitcherOpen(false);
                          }}
                          className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                            isCurrent
                              ? 'bg-[#1C1728] text-[#F3EEFC] ring-1 ring-[#A78BFA]/35'
                              : 'text-[#B8AED0] hover:bg-[#1C1728]/70 hover:text-[#F3EEFC]'
                          } disabled:opacity-50`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <img
                              src="/assets/minecraft/grass-block.webp"
                              alt=""
                              className="h-4 w-4 shrink-0 object-contain [image-rendering:pixelated]"
                            />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold">{world.name}</div>
                              <div className="font-mono text-[10.5px] text-[#8D83A6] tabular-nums">
                                {world.version ? `BDS ${world.version}` : 'No build assigned'}
                              </div>
                            </div>
                          </div>
                          {isCurrent ? (
                            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#A78BFA] whitespace-nowrap">
                              <Check size={13} aria-hidden="true" />
                              Active
                            </span>
                          ) : (
                            <span className="shrink-0 text-[11px] font-medium text-[#8D83A6] whitespace-nowrap">
                              {world.version ? 'Load' : 'Assign'}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* Live Server Lifecycle Controls */}
            <div className="border-t border-white/[0.06] px-3 py-2.5">
              {canOperate ? (
                <div className="grid grid-cols-2 gap-2">
                  {isRunning ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onStopServer?.()}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#FF8F92]/14 px-3 text-xs font-semibold text-[#FF8F92] ring-1 ring-[#FF8F92]/25 hover:bg-[#FF8F92]/22 disabled:opacity-45 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF8F92]/70"
                    >
                      <HugeiconsIcon icon={StopIcon} size={14} />
                      <span>Stop Server</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onStartServer?.()}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#9BE6B0]/14 px-3 text-xs font-semibold text-[#9BE6B0] ring-1 ring-[#9BE6B0]/25 hover:bg-[#9BE6B0]/22 disabled:opacity-45 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9BE6B0]/70"
                    >
                      <HugeiconsIcon icon={PlayIcon} size={14} />
                      <span>
                        {serverStatus === 'starting'
                          ? 'Starting…'
                          : serverStatus === 'stopping'
                            ? 'Stopping…'
                            : 'Start Server'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={!isRunning || busy}
                    onClick={() => onRestartServer?.()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#1C1728] px-3 text-xs font-semibold text-[#F3EEFC] ring-1 ring-white/[0.07] hover:bg-[#241A35] disabled:opacity-45 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A78BFA]/70"
                  >
                    <RotateCw size={14} aria-hidden="true" className={busy ? 'animate-spin' : ''} />
                    <span>Restart</span>
                  </button>
                </div>
              ) : (
                <div className="flex min-h-[40px] items-center justify-between gap-2 rounded-xl bg-[#15111F] px-3 text-xs text-[#8D83A6]">
                  <span>Read-only viewer role</span>
                  <span className="font-mono text-[10.5px] text-[#A78BFA]">Controls locked</span>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Bottom Utility & Demo Account Footer — Joined Two-Tone Surfaces */}
      <div className="shrink-0 border-t border-white/[0.06] p-3 grid gap-2">
        <div className="grid grid-cols-2 overflow-hidden rounded-xl bg-[#1C1728] ring-1 ring-white/[0.06] divide-x divide-white/[0.06]">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            className="flex min-h-[44px] items-center justify-center gap-2 px-3 text-xs font-medium text-[#B8AED0] hover:bg-[#241A35] hover:text-[#F3EEFC] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A78BFA]/70"
          >
            <SlidersHorizontal size={14} className="shrink-0 text-[#8D83A6]" />
            <span>Settings</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenAbout();
            }}
            className="flex min-h-[44px] items-center justify-center gap-2 px-3 text-xs font-medium text-[#B8AED0] hover:bg-[#241A35] hover:text-[#F3EEFC] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A78BFA]/70"
          >
            <HugeiconsIcon icon={InformationCircleIcon} size={15} className="shrink-0 text-[#8D83A6]" />
            <span>About</span>
          </button>
        </div>

        <div className="flex items-stretch justify-between overflow-hidden rounded-xl bg-[#1C1728] ring-1 ring-white/[0.06]">
          <div className="min-w-0 flex-1 px-3 py-2">
            <p className="truncate text-xs font-semibold text-[#F3EEFC]">{demoUser}</p>
            <p className="font-mono text-[10.5px] capitalize text-[#A78BFA]">
              Demo · {role}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              onClose();
              onLockDemo();
            }}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 border-l border-white/[0.06] bg-[#241A35] px-4 text-xs font-medium text-[#B8AED0] hover:bg-[#2C2140] hover:text-[#F3EEFC] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#A78BFA]/70"
          >
            <HugeiconsIcon icon={LockPasswordIcon} size={13} />
            Login
          </button>
        </div>
      </div>
    </div>
  );
}

export function MobileNavDrawer({
  open,
  onClose,
  returnFocusRef,
  ...contentProps
}: MobileNavDrawerProps) {
  const { reducedMotion } = useNebulaMotion();
  const drawerRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;

    const appRoot = document.getElementById('root');
    const hadInert = appRoot?.hasAttribute('inert') ?? false;
    const prevOverflow = document.body.style.overflow;
    appRoot?.setAttribute('inert', '');
    document.body.style.overflow = 'hidden';

    const panel = drawerRef.current;
    const frame = window.requestAnimationFrame(() => {
      const closeBtn = panel?.querySelector<HTMLElement>('[data-drawer-close="true"]');
      (closeBtn ?? panel)?.focus({ preventScroll: true });
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panel) return;
      const items = focusableElements(panel);
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };

    const handleResize = () => {
      if (window.innerWidth >= 768) {
        onCloseRef.current();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleResize);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleResize);
      if (!hadInert) appRoot?.removeAttribute('inert');
      document.body.style.overflow = prevOverflow;
      const returnTarget = returnFocusRef?.current;
      if (returnTarget?.isConnected) {
        window.requestAnimationFrame(() => {
          returnTarget.focus({ preventScroll: true });
        });
      }
    };
  }, [open, returnFocusRef]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] md:hidden">
          <motion.div
            aria-hidden="true"
            {...getModalBackdropPreset(reducedMotion)}
            onClick={onClose}
            className="fixed inset-0 bg-[#0B0912]/80 backdrop-blur-sm"
          />
          <motion.aside
            ref={drawerRef}
            id="nebula-mobile-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            tabIndex={-1}
            {...getBottomSheetPreset(reducedMotion)}
            className="nc-mobile-sheet relative z-10 flex w-full max-w-[440px] max-h-[86dvh] flex-col overflow-hidden rounded-3xl outline-none"
          >
            <MobileNavDrawerContent onClose={onClose} {...contentProps} />
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
