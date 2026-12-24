import { useEffect, useRef, useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  InformationCircleIcon,
  Notification03Icon,
  PlayIcon,
  Settings02Icon,
  StopIcon,
  UserCircleIcon,
} from '@hugeicons/core-free-icons';
import { Check, ChevronDown, Users, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type {
  DiagnosticCheckItem,
  ManagedWorld,
  PanelNotification,
  PanelRole,
  PanelTabId,
  ServerLifecycle,
} from '../types/panel.ts';
import { PANEL_TABS, formatTimestamp } from '../state/panelSimulationCore.ts';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import {
  getInteractiveButtonProps,
  getNotificationItemPreset,
  getPopoverPreset,
} from '../motion/motionPresets.ts';
import { NebulaEmptyState } from './NebulaEmptyState.tsx';
import { NebulaStatus, serverStatusPresentation } from './StatusPill.tsx';
import { AnimatedHamburger } from './uiverse/AnimatedHamburger.tsx';
import { AnimatedSearchInput } from './uiverse/AnimatedSearchInput.tsx';

interface TopHeaderProps {
  activeTab: PanelTabId;
  activeWorldName?: string;
  serverStatus: ServerLifecycle;
  role: PanelRole;
  demoUser: string;
  canOperate: boolean;
  pipelineBusy: boolean;
  notifications: PanelNotification[];
  unreadCount: number;
  worlds?: ManagedWorld[];
  diagnostics?: DiagnosticCheckItem[];
  mobileNavOpen?: boolean;
  onOpenMobileNav?: () => void;
  mobileMenuTriggerRef?: React.RefObject<HTMLButtonElement | null>;
  onSwitchRole: (role: PanelRole) => void;
  onSelectTab: (tab: PanelTabId) => void;
  onStartServer: () => void;
  onStopServer: () => void;
  onRunProbe?: () => void;
  onRerunDiagnostics?: () => void;
  onMarkNotificationRead?: (id: string) => void;
  onMarkAllRead: () => void;
  onDismissNotification: (id: string) => void;
  onOpenSettings: () => void;
  onOpenAbout: () => void;
  onOpenCommandPalette: () => void;
  onLockDemo: () => void;
  onlinePlayersCount?: number;
  onOpenRoster?: () => void;
  backendConnected?: boolean;
}

const ROLES: Array<{ role: PanelRole; label: string; hint: string }> = [
  { role: 'owner', label: 'Owner', hint: 'Full control & demo accounts' },
  { role: 'admin', label: 'Admin', hint: 'XUIDs, packs, snapshots & delete' },
  { role: 'operator', label: 'Operator', hint: 'Start/stop, deploy & console' },
  { role: 'viewer', label: 'Viewer', hint: 'Read-only (sensitive fields redacted)' },
];

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  const clean = parts[0] ?? 'NC';
  return clean.slice(0, 2).toUpperCase();
}

export function TopHeader({
  activeWorldName,
  serverStatus,
  role,
  demoUser,
  canOperate,
  pipelineBusy,
  notifications,
  unreadCount,
  worlds = [],
  diagnostics = [],
  mobileNavOpen = false,
  onOpenMobileNav,
  mobileMenuTriggerRef,
  onSwitchRole,
  onSelectTab,
  onStartServer,
  onStopServer,
  onRunProbe = () => undefined,
  onRerunDiagnostics = () => undefined,
  onMarkNotificationRead,
  onMarkAllRead,
  onDismissNotification,
  onOpenSettings,
  onOpenAbout,
  onOpenCommandPalette,
  onLockDemo,
  onlinePlayersCount = 0,
  onOpenRoster,
  backendConnected = false,
}: TopHeaderProps) {
  const { reducedMotion, isTouch } = useNebulaMotion();
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  const statusInfo = serverStatusPresentation(serverStatus);
  const busy = serverStatus === 'starting' || serverStatus === 'stopping' || pipelineBusy;
  const initials = getInitials(demoUser);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) setProfileOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0B0912]/96">
      <div className="nc-liquid-glass-bar mx-auto flex h-[52px] w-full min-w-0 max-w-[1400px] items-center justify-between gap-2.5 sm:gap-4 px-3.5 sm:px-6 lg:px-8">
        {/* Left: Animated Mobile Drawer Toggle + Animated Search Field */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {onOpenMobileNav && (
            <AnimatedHamburger
              ref={mobileMenuTriggerRef}
              open={mobileNavOpen}
              onToggle={() => {
                setNotifOpen(false);
                setProfileOpen(false);
                onOpenMobileNav();
              }}
              className="md:hidden"
            />
          )}

          <AnimatedSearchInput
            tabs={PANEL_TABS}
            worlds={worlds}
            diagnostics={diagnostics}
            onSelectTab={onSelectTab}
            onRunProbe={onRunProbe}
            onRerunDiagnostics={onRerunDiagnostics}
            onOpenSettings={onOpenSettings}
            onOpenCommandPalette={onOpenCommandPalette}
          />
        </div>

        {/* Right: Live Roster, Notifications & User Avatar Menu */}
        <div className="flex items-center gap-2 shrink-0">
          {onOpenRoster && (
            <motion.button
              type="button"
              aria-label={`Player roster (${onlinePlayersCount} online)`}
              {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
              onClick={() => {
                setNotifOpen(false);
                setProfileOpen(false);
                onOpenRoster();
              }}
              className="relative inline-flex h-9 md:h-8 items-center gap-1.5 rounded-lg bg-[#15111F] ring-1 ring-white/[0.06] px-2.5 text-xs font-medium text-[#B8AED0] hover:bg-[#1C1728] hover:text-[#F3EEFC] transition-colors whitespace-nowrap shrink-0"
            >
              <Users size={15} className="text-[#A78BFA] shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline font-mono text-[11px] tabular-nums text-[#F3EEFC]">
                {onlinePlayersCount}
              </span>
            </motion.button>
          )}

          {/* Notifications */}
          <div ref={notifRef} className="relative">
            <motion.button
              type="button"
              aria-label="Notifications"
              aria-expanded={notifOpen}
              {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
              onClick={() => {
                setNotifOpen((open) => !open);
                setProfileOpen(false);
              }}
              className="relative inline-flex h-9 w-9 md:h-8 md:w-8 items-center justify-center rounded-lg bg-[#15111F] ring-1 ring-white/[0.06] text-[#B8AED0] hover:bg-[#1C1728] hover:text-[#F3EEFC] transition-colors"
            >
              <HugeiconsIcon icon={Notification03Icon} size={16} />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-[#7C3AED] px-1 font-mono text-[9.5px] font-bold leading-none text-white ring-2 ring-[#0B0912] tabular-nums">
                  {unreadCount}
                </span>
              )}
            </motion.button>

            <AnimatePresence>
              {notifOpen && (
                <motion.div
                  role="dialog"
                  aria-label="Panel notifications"
                  {...getPopoverPreset(reducedMotion, 'top right')}
                  className="absolute right-0 mt-2 w-[min(340px,calc(100vw-24px))] rounded-xl border border-white/[0.1] bg-[#1C1728] p-3 shadow-2xl z-50"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-2.5">
                    <span className="text-xs font-bold text-[#F3EEFC]">Notifications</span>
                    {notifications.length > 0 && (
                      <button
                        type="button"
                        onClick={onMarkAllRead}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#A78BFA] hover:text-[#F3EEFC]"
                      >
                        <Check size={12} /> Mark all read
                      </button>
                    )}
                  </div>

                  <div className="mt-2 flex max-h-72 flex-col overflow-y-auto overflow-x-hidden">
                    <AnimatePresence initial={false}>
                      {notifications.length === 0 ? (
                        <motion.div
                          key="notifications-empty"
                          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0, scale: 0.98 }}
                          animate={{
                            opacity: 1,
                            height: 'auto',
                            scale: 1,
                            transition: reducedMotion
                              ? { duration: 0.08 }
                              : {
                                  height: { duration: 0.2, delay: 0.12, ease: [0, 0, 0.2, 1] },
                                  opacity: { duration: 0.18, delay: 0.16, ease: [0, 0, 0.2, 1] },
                                  scale: { duration: 0.18, delay: 0.16, ease: [0, 0, 0.2, 1] },
                                },
                          }}
                          exit={
                            reducedMotion
                              ? { opacity: 0, transition: { duration: 0.08 } }
                              : { opacity: 0, height: 0, transition: { duration: 0.12, ease: [0.4, 0, 1, 1] } }
                          }
                          className="overflow-hidden"
                        >
                          <NebulaEmptyState
                            compact
                            motif="checks"
                            title="All caught up"
                            description="Alerts and lifecycle notices will appear here."
                          />
                        </motion.div>
                      ) : (
                        notifications.map((item) => (
                          <motion.div
                            key={item.id}
                            {...getNotificationItemPreset(reducedMotion)}
                            className="overflow-hidden pb-1 last:pb-0"
                          >
                            <div
                              className={`rounded-lg py-2 px-2 text-left transition-colors hover:bg-[#241A35]/70 ${
                                item.read ? 'opacity-75' : ''
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onMarkNotificationRead?.(item.id);
                                    if (item.targetTab) onSelectTab(item.targetTab);
                                    setNotifOpen(false);
                                  }}
                                  className="min-w-0 flex-1 text-left"
                                >
                                  <p className="text-xs font-semibold text-[#F3EEFC]">{item.title}</p>
                                  <p className="mt-0.5 text-[11px] leading-snug text-[#B8AED0]">{item.detail}</p>
                                  <span className="mt-1 block font-mono text-[10px] text-[#A297BC] tabular-nums">
                                    {formatTimestamp(item.timestamp)}
                                  </span>
                                </button>
                                <motion.button
                                  type="button"
                                  aria-label={`Dismiss ${item.title}`}
                                  {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
                                  onClick={() => onDismissNotification(item.id)}
                                  className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-[#A297BC] transition-colors hover:bg-[#2C2140] hover:text-[#F3EEFC]"
                                >
                                  <X size={13} />
                                </motion.button>
                              </div>
                            </div>
                          </motion.div>
                        ))
                      )}
                    </AnimatePresence>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* User Avatar & Role Dropdown */}
          <div ref={profileRef} className="relative">
            <motion.button
              type="button"
              aria-label={`Account menu (${demoUser}, ${role})`}
              aria-expanded={profileOpen}
              {...getInteractiveButtonProps(reducedMotion, false, isTouch)}
              onClick={() => {
                setProfileOpen((open) => !open);
                setNotifOpen(false);
              }}
              className="inline-flex h-9 md:h-8 items-center gap-2 rounded-lg bg-[#15111F] ring-1 ring-white/[0.06] px-1.5 md:px-2 text-xs font-medium text-[#F3EEFC] hover:bg-[#1C1728] hover:ring-white/[0.1] transition-colors whitespace-nowrap"
            >
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#241A35] ring-1 ring-[#A78BFA]/35 font-mono text-[10px] font-bold text-[#F3EEFC]">
                {initials}
              </span>
              <span className="hidden md:inline max-w-[104px] truncate text-xs text-[#F3EEFC]">{demoUser}</span>
              <span className="hidden lg:inline font-mono text-[11px] capitalize text-[#A78BFA]">{role}</span>
              <ChevronDown size={13} className="hidden md:block text-[#A297BC] shrink-0" aria-hidden="true" />
            </motion.button>

            <AnimatePresence>
              {profileOpen && (
                <motion.div
                  role="menu"
                  aria-label="Account, runtime posture, and RBAC role"
                  {...getPopoverPreset(reducedMotion, 'top right')}
                  className="absolute right-0 mt-2 w-[min(280px,calc(100vw-24px))] rounded-xl border border-white/[0.1] bg-[#1C1728] p-2.5 shadow-2xl z-50"
                >
                  <div className="flex items-center justify-between gap-2 px-2 pb-2.5 border-b border-white/[0.06]">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#F3EEFC]">{demoUser}</p>
                      <p className="font-mono text-[10.5px] capitalize text-[#A78BFA]">
                        {backendConnected ? 'Live' : 'Demo'} · {role}
                      </p>
                    </div>
                    <NebulaStatus
                      label={statusInfo.shortLabel}
                      tone={statusInfo.tone}
                      pulse={serverStatus === 'starting' || serverStatus === 'stopping'}
                      surface="inline"
                    />
                  </div>

                  {/* Quick Instance Action inside menu to keep Topbar uncluttered */}
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-[#15111F] px-2.5 py-2">
                    <div className="min-w-0">
                      <div className="text-[10.5px] text-[#A297BC]">Active Instance</div>
                      <div className="truncate text-xs font-semibold text-[#F3EEFC]">
                        {activeWorldName || 'Nebula Craft'}
                      </div>
                    </div>
                    {canOperate && (
                      serverStatus === 'running' ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            onStopServer();
                            setProfileOpen(false);
                          }}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-[#FF8F92]/14 px-2 text-[11px] font-semibold text-[#FF8F92] hover:bg-[#FF8F92]/24 disabled:opacity-45 transition-colors"
                        >
                          <HugeiconsIcon icon={StopIcon} size={11} />
                          Stop
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            onStartServer();
                            setProfileOpen(false);
                          }}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-[#9BE6B0]/14 px-2 text-[11px] font-semibold text-[#9BE6B0] hover:bg-[#9BE6B0]/24 disabled:opacity-45 transition-colors"
                        >
                          <HugeiconsIcon icon={PlayIcon} size={11} />
                          {serverStatus === 'starting' ? 'Starting…' : 'Start'}
                        </button>
                      )
                    )}
                  </div>

                  <div className="mt-2 px-2 pt-1 text-[10.5px] font-medium text-[#A297BC]">
                    Switch Demo Role
                  </div>
                  <div className="mt-1 flex flex-col gap-0.5">
                    {ROLES.map((item) => {
                      const selected = item.role === role;
                      return (
                        <button
                          key={item.role}
                          type="button"
                          role="menuitemradio"
                          aria-checked={selected}
                          onClick={() => {
                            onSwitchRole(item.role);
                            setProfileOpen(false);
                          }}
                          className={`flex items-start justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                            selected
                              ? 'bg-[#2C2140] text-[#F3EEFC]'
                              : 'text-[#B8AED0] hover:bg-[#241A35] hover:text-[#F3EEFC]'
                          }`}
                        >
                          <div>
                            <div className="text-xs font-semibold">{item.label}</div>
                            <div className="text-[11px] text-[#A297BC]">{item.hint}</div>
                          </div>
                          {selected && <Check size={14} className="mt-0.5 shrink-0 text-[#9BE6B0]" />}
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-2 pt-2 border-t border-white/[0.06] grid grid-cols-3 gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        onOpenSettings();
                        setProfileOpen(false);
                      }}
                      className="flex flex-col items-center gap-1 rounded-lg py-2 text-[11px] text-[#B8AED0] hover:bg-[#241A35] hover:text-[#F3EEFC]"
                    >
                      <HugeiconsIcon icon={Settings02Icon} size={14} />
                      Settings
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenAbout();
                        setProfileOpen(false);
                      }}
                      className="flex flex-col items-center gap-1 rounded-lg py-2 text-[11px] text-[#B8AED0] hover:bg-[#241A35] hover:text-[#F3EEFC]"
                    >
                      <HugeiconsIcon icon={InformationCircleIcon} size={14} />
                      About
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onLockDemo();
                        setProfileOpen(false);
                      }}
                      className="flex flex-col items-center gap-1 rounded-lg py-2 text-[11px] text-[#B8AED0] hover:bg-[#241A35] hover:text-[#F3EEFC]"
                    >
                      <HugeiconsIcon icon={UserCircleIcon} size={14} />
                      Login UI
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </header>
  );
}
