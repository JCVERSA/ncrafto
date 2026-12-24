/*
 * From Uiverse.io by icochran10
 * https://uiverse.io/icochran10/shaggy-quail-31
 * MIT License — Copyright (c) icochran10
 */

import { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  ChevronDown,
  ChevronRight,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  Send,
  Settings2,
  X,
} from 'lucide-react';
import type { PanelSimulation } from '../../state/usePanelSimulation.ts';
import { formatTimestamp } from '../../state/panelSimulationCore.ts';
import { useNebulaMotion } from '../../motion/MotionProvider.tsx';
import { SpringCheck } from '../SpringCheck.tsx';
import './ExpandableUtilityMenu.css';

type UtilityGroupId = 'notifications' | 'settings' | 'notes';

const NOTES_STORAGE_KEY = 'ncraft:utility-notes:v1';

interface LocalNote {
  id: string;
  text: string;
  time: string;
}

function loadStoredNotes(backendConnected: boolean): LocalNote[] {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(NOTES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          return parsed
            .filter((item): item is LocalNote => (
              Boolean(item)
              && typeof item === 'object'
              && typeof (item as LocalNote).id === 'string'
              && typeof (item as LocalNote).text === 'string'
              && typeof (item as LocalNote).time === 'string'
            ))
            .slice(0, 12);
        }
      }
    } catch {
      // Ignore storage errors
    }
  }
  return backendConnected
    ? []
    : [
        {
          id: 'note-1',
          text: 'Verified BDS 1.21.130.4 preview settings before weekend session.',
          time: 'Demo session',
        },
      ];
}

function saveStoredNotes(notes: LocalNote[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notes.slice(0, 12)));
  } catch {
    // Ignore storage quota errors
  }
}

export function ExpandableUtilityMenu({ sim }: { sim: PanelSimulation }) {
  const { reducedMotion } = useNebulaMotion();
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [openGroup, setOpenGroup] = useState<UtilityGroupId | null>('notifications');
  const [noteInput, setNoteInput] = useState('');
  const [localNotes, setLocalNotes] = useState<LocalNote[]>(() => loadStoredNotes(sim.backendConnected));

  useEffect(() => {
    setLocalNotes(loadStoredNotes(sim.backendConnected));
  }, [sim.backendConnected]);

  const isMenuExpanded = pinnedOpen || hovered;
  const serverRunning = sim.serverStatus === 'running';

  const toggleGroup = (id: UtilityGroupId) => {
    setPinnedOpen(true);
    setOpenGroup((prev) => (prev === id ? null : id));
  };

  const handleRailIconClick = (id: UtilityGroupId) => {
    setPinnedOpen(true);
    setOpenGroup(id);
  };

  const handleAddNote = () => {
    const clean = noteInput.trim();
    if (!clean) return;
    const nextNotes = [
      {
        id: `note-${Date.now()}`,
        text: clean,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
      ...localNotes.slice(0, 11),
    ];
    setLocalNotes(nextNotes);
    saveStoredNotes(nextNotes);
    if (sim.capabilities.canOperate && serverRunning) {
      sim.sendConsoleCommand(`say ${clean}`);
    } else {
      sim.notify('info', 'Note saved', serverRunning ? 'Saved locally (operator access required to broadcast).' : 'Saved locally (Bedrock is offline).');
    }
    setNoteInput('');
  };

  const handleDeleteNote = (id: string) => {
    const nextNotes = localNotes.filter((note) => note.id !== id);
    setLocalNotes(nextNotes);
    saveStoredNotes(nextNotes);
  };

  return (
    <section aria-label="Overview utility menu" className="uiv-util-dock">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h2 className="nc-section-title">Workspace Utility Deck</h2>
          <p className="mt-0.5 nc-meta">
            Expandable narrow-to-wide rail for alerts, quick preferences, and session notes
          </p>
        </div>

        <button
          type="button"
          onClick={() => setPinnedOpen((prev) => !prev)}
          aria-pressed={pinnedOpen}
          className="hidden md:inline-flex items-center gap-1.5 rounded-lg bg-[#1C1728] px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#A78BFA] hover:bg-[#241A35] hover:text-[#F3EEFC] transition-colors"
        >
          {pinnedOpen ? <PanelLeftClose size={13} /> : <PanelLeftOpen size={13} />}
          <span>{pinnedOpen ? 'Collapse Rail' : 'Pin Expanded'}</span>
        </button>
      </div>

      {/* Shaggy-Quail Narrow-to-Expanded Utility Menu */}
      <div
        className="uiv-util-shell"
        data-expanded={isMenuExpanded ? 'true' : 'false'}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocusCapture={() => setHovered(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setHovered(false);
          }
        }}
      >
        {/* Narrow Icon Strip (always visible on left on desktop) */}
        <div className="uiv-util-rail" aria-label="Utility dock quick icons">
          <button
            type="button"
            aria-label={`Notifications (${sim.unreadNotificationCount} unread)`}
            aria-pressed={openGroup === 'notifications'}
            onClick={() => handleRailIconClick('notifications')}
            className={`uiv-util-rail__btn ${openGroup === 'notifications' ? 'is-active' : ''}`}
            title="Notifications"
          >
            <Bell size={16} />
            {sim.unreadNotificationCount > 0 && (
              <span className="uiv-util-rail__dot" aria-hidden="true">
                {sim.unreadNotificationCount}
              </span>
            )}
          </button>

          <button
            type="button"
            aria-label="Quick settings"
            aria-pressed={openGroup === 'settings'}
            onClick={() => handleRailIconClick('settings')}
            className={`uiv-util-rail__btn ${openGroup === 'settings' ? 'is-active' : ''}`}
            title="Quick Settings"
          >
            <Settings2 size={16} />
          </button>

          <button
            type="button"
            aria-label="Activity and operator notes"
            aria-pressed={openGroup === 'notes'}
            onClick={() => handleRailIconClick('notes')}
            className={`uiv-util-rail__btn ${openGroup === 'notes' ? 'is-active' : ''}`}
            title="Activity & Notes"
          >
            <MessageSquareText size={16} />
            <span className="uiv-util-rail__dot uiv-util-rail__dot--moss" aria-hidden="true">
              {localNotes.length}
            </span>
          </button>

          <button
            type="button"
            aria-label={isMenuExpanded ? 'Collapse utility menu' : 'Expand utility menu'}
            onClick={() => setPinnedOpen((prev) => !prev)}
            className="uiv-util-rail__btn mt-auto hidden md:grid"
            title={isMenuExpanded ? 'Collapse menu' : 'Expand menu'}
          >
            <ChevronRight
              size={15}
              className={`transition-transform duration-200 ${isMenuExpanded ? 'rotate-180' : ''}`}
            />
          </button>
        </div>

        {/* Expanded Accordion Drawer */}
        <div className="uiv-util-drawer">
          {/* Group 1: Notifications Accordion */}
          <div className="uiv-util-acc">
            <button
              type="button"
              aria-expanded={openGroup === 'notifications'}
              aria-controls="uiv-util-panel-notifications"
              onClick={() => toggleGroup('notifications')}
              className="uiv-util-acc__trigger"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <Bell size={14} className="text-[#A78BFA] shrink-0" aria-hidden="true" />
                <span className="truncate">Notifications</span>
              </span>
              <span className="inline-flex items-center gap-1.5 shrink-0">
                <span className="uiv-util-dock__badge">{sim.unreadNotificationCount}</span>
                <ChevronDown
                  size={13}
                  className={`transition-transform duration-150 ${openGroup === 'notifications' ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </span>
            </button>

            <div
              id="uiv-util-panel-notifications"
              aria-hidden={openGroup !== 'notifications'}
              inert={openGroup !== 'notifications' ? true : undefined}
              data-expanded={openGroup === 'notifications' ? 'true' : 'false'}
              data-reduced={reducedMotion ? 'true' : 'false'}
              className="nc-grid-collapse"
            >
              <div className="nc-grid-collapse__inner">
                <div className="uiv-util-acc__body space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#F3EEFC]">
                      Recent Alerts ({sim.notifications.length})
                    </span>
                    {sim.notifications.length > 0 && (
                      <button
                        type="button"
                        onClick={sim.markAllNotificationsRead}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#A78BFA] hover:text-[#F3EEFC]"
                      >
                        <Check size={12} /> Mark all read
                      </button>
                    )}
                  </div>

                  {sim.notifications.length === 0 ? (
                    <p className="text-xs text-[#A297BC]">All notices cleared.</p>
                  ) : (
                    <ul className="grid max-h-56 gap-1.5 overflow-y-auto pr-0.5">
                      {sim.notifications.slice(0, 8).map((item) => (
                        <li
                          key={item.id}
                          className={`flex items-start justify-between gap-2 rounded-lg bg-[#15111F] px-3 py-2 text-xs ${
                            item.read ? 'opacity-70' : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              sim.markNotificationRead(item.id);
                              if (item.targetTab) sim.setActiveTab(item.targetTab);
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-1.5">
                              {!item.read && (
                                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#A78BFA]" aria-hidden="true" />
                              )}
                              <span className="font-semibold text-[#F3EEFC] truncate">{item.title}</span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#B8AED0] line-clamp-1">{item.detail}</div>
                            <div className="mt-0.5 font-mono text-[10px] text-[#A297BC] tabular-nums">
                              {formatTimestamp(item.timestamp)}
                            </div>
                          </button>
                          <button
                            type="button"
                            aria-label={`Dismiss ${item.title}`}
                            onClick={() => sim.dismissNotification(item.id)}
                            className="grid h-6 w-6 shrink-0 place-items-center rounded text-[#A297BC] hover:bg-[#241A35] hover:text-[#F3EEFC]"
                          >
                            <X size={12} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Group 2: Quick Settings Accordion */}
          <div className="uiv-util-acc">
            <button
              type="button"
              aria-expanded={openGroup === 'settings'}
              aria-controls="uiv-util-panel-settings"
              onClick={() => toggleGroup('settings')}
              className="uiv-util-acc__trigger"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <Settings2 size={14} className="text-[#69E5EA] shrink-0" aria-hidden="true" />
                <span className="truncate">Settings</span>
              </span>
              <span className="inline-flex items-center gap-1.5 shrink-0">
                <span className="uiv-util-dock__badge">2</span>
                <ChevronDown
                  size={13}
                  className={`transition-transform duration-150 ${openGroup === 'settings' ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </span>
            </button>

            <div
              id="uiv-util-panel-settings"
              aria-hidden={openGroup !== 'settings'}
              inert={openGroup !== 'settings' ? true : undefined}
              data-expanded={openGroup === 'settings' ? 'true' : 'false'}
              data-reduced={reducedMotion ? 'true' : 'false'}
              className="nc-grid-collapse"
            >
              <div className="nc-grid-collapse__inner">
                <div className="uiv-util-acc__body space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#F3EEFC]">Quick Telemetry &amp; Console Toggles</span>
                    <button
                      type="button"
                      onClick={() => sim.setActiveTab('operations')}
                      className="text-[11px] font-medium text-[#A78BFA] hover:text-[#F3EEFC]"
                    >
                      All policies &rarr;
                    </button>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <SpringCheck
                      checked={sim.preferences.showMetricSeconds}
                      onChange={(checked) =>
                        sim.setPreferences((prev) => ({ ...prev, showMetricSeconds: checked }))
                      }
                      className="flex items-center gap-2.5 rounded-lg bg-[#15111F] px-3 py-2 text-xs font-medium text-[#F3EEFC] cursor-pointer"
                    >
                      Show seconds in charts
                    </SpringCheck>
                    <SpringCheck
                      checked={sim.preferences.autoScrollConsole}
                      onChange={(checked) =>
                        sim.setPreferences((prev) => ({ ...prev, autoScrollConsole: checked }))
                      }
                      className="flex items-center gap-2.5 rounded-lg bg-[#15111F] px-3 py-2 text-xs font-medium text-[#F3EEFC] cursor-pointer"
                    >
                      Auto-scroll console log
                    </SpringCheck>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Group 3: Messages / Activity Notes Accordion */}
          <div className="uiv-util-acc">
            <button
              type="button"
              aria-expanded={openGroup === 'notes'}
              aria-controls="uiv-util-panel-notes"
              onClick={() => toggleGroup('notes')}
              className="uiv-util-acc__trigger"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <MessageSquareText size={14} className="text-[#9BE6B0] shrink-0" aria-hidden="true" />
                <span className="truncate">Activity &amp; Notes</span>
              </span>
              <span className="inline-flex items-center gap-1.5 shrink-0">
                <span className="uiv-util-dock__badge">{localNotes.length}</span>
                <ChevronDown
                  size={13}
                  className={`transition-transform duration-150 ${openGroup === 'notes' ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </span>
            </button>

            <div
              id="uiv-util-panel-notes"
              aria-hidden={openGroup !== 'notes'}
              inert={openGroup !== 'notes' ? true : undefined}
              data-expanded={openGroup === 'notes' ? 'true' : 'false'}
              data-reduced={reducedMotion ? 'true' : 'false'}
              className="nc-grid-collapse"
            >
              <div className="nc-grid-collapse__inner">
                <div className="uiv-util-acc__body space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#F3EEFC]">Operator Notes</span>
                    <span className="font-mono text-[10px] text-[#A297BC]">
                      {sim.capabilities.canOperate && serverRunning
                        ? 'Saves locally + broadcasts /say'
                        : 'Saved in browser'}
                    </span>
                  </div>

                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleAddNote();
                    }}
                  >
                    <input
                      type="text"
                      aria-label="Operator note or /say broadcast"
                      placeholder={
                        sim.capabilities.canOperate && serverRunning
                          ? 'Save note & send /say broadcast…'
                          : 'Save local operator note…'
                      }
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      className="nether-input min-h-[34px] py-1 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={!noteInput.trim()}
                      className="nether-btn nether-btn--primary nether-btn--tiny shrink-0"
                    >
                      <Send size={12} />
                      Post
                    </button>
                  </form>

                  {localNotes.length === 0 ? (
                    <p className="text-xs text-[#A297BC]">No operator notes yet.</p>
                  ) : (
                    <ul className="grid max-h-40 gap-1.5 overflow-y-auto pr-0.5">
                      {localNotes.map((note) => (
                        <li
                          key={note.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-[#15111F] px-3 py-2 text-xs"
                        >
                          <span className="min-w-0 flex-1 break-words text-[#CEC6E2]">{note.text}</span>
                          <span className="shrink-0 font-mono text-[10px] text-[#A297BC]">{note.time}</span>
                          <button
                            type="button"
                            aria-label={`Delete note ${note.text}`}
                            onClick={() => handleDeleteNote(note.id)}
                            className="grid h-5 w-5 shrink-0 place-items-center rounded text-[#A297BC] hover:bg-[#241A35] hover:text-[#F3EEFC]"
                          >
                            <X size={11} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
