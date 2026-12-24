// Adapted from JCVERSA/noto (mcversionselectionanimation.txt); animation and interaction model retained.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import { ArrowDown01Icon, Tick02Icon } from '@hugeicons/core-free-icons';
import { Search, X } from 'lucide-react';

import './GlideSelect.css';

const SIZES = {
  sm: { chip: 28, row: 26, font: 12 },
  md: { chip: 32, row: 30, font: 13 },
  lg: { chip: 44, row: 40, font: 14 }
};
const MENU_GAP = 6;
const DEFAULT_OPTIONS = ['One', 'Two', 'Three'];

const norm = o => (typeof o === 'string' ? { value: o, label: o } : o);
const textOf = it => (typeof it.label === 'string' ? it.label : it.value);
const typeaheadIndex = (items, from, ch) => {
  const c = ch.toLowerCase();
  const n = items.length;
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n;
    if (textOf(items[i]).toLowerCase().startsWith(c)) return i;
  }
  return from;
};

const matchesQuery = (it, q) => {
  if (!q) return true;
  const hay = `${it.label ?? ''} ${it.value ?? ''} ${it.tag ?? ''} ${it.group ?? ''} ${it.keywords ?? ''}`.toLowerCase();
  return q.split(/\s+/).every(token => hay.includes(token));
};

export default function GlideSelect({
  options = DEFAULT_OPTIONS,
  value,
  defaultValue,
  onChange,
  placeholder = 'Select…',
  showTags = true,
  searchable = false,
  searchPlaceholder = 'Search…',
  emptyText = 'No matching options.',
  grouped,
  accentColor = '#f5f5f5',
  surfaceColor = '#27272a',
  highlightColor = '#3f3f46',
  textColor = '#f5f5f5',
  size = 'md',
  radius = 10,
  menuWidth = 176,
  placement = 'bottom',
  align = 'left',
  popDuration = 180,
  glideDuration = 220,
  rememberPosition = true,
  disabled = false,
  ariaLabel = 'Select',
  labelledBy,
  describedBy,
  required = false,
  invalid,
  className = ''
}) {
  const items = useMemo(() => options.map(norm), [options]);
  const [inner, setInner] = useState(defaultValue ?? '');
  const current = value ?? inner;
  const selectedAllIndex = items.findIndex(it => it.value === current);
  const isInvalid = invalid ?? (required && selectedAllIndex < 0);
  const [phase, setPhase] = useState('closed');
  const [active, setActive] = useState(null);
  const [query, setQuery] = useState('');
  const [side, setSide] = useState(placement);
  const [menuStyle, setMenuStyle] = useState({});
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const listRef = useRef(null);
  const searchInputRef = useRef(null);
  const pillRef = useRef(null);
  const instant = useRef(false);
  const closeTimer = useRef(undefined);
  const scrub = useRef(null);
  const id = useId();
  const S = SIZES[size] ?? SIZES.md;
  const popOut = Math.round((popDuration * 2) / 3);

  const normalizedQuery = searchable ? query.trim().toLowerCase() : '';
  const filteredItems = useMemo(
    () => (normalizedQuery ? items.filter(it => matchesQuery(it, normalizedQuery)) : items),
    [items, normalizedQuery]
  );

  const useGroups = grouped ?? items.some(it => Boolean(it.group));
  const groupedSections = useMemo(() => {
    if (!useGroups) return [{ key: '__all__', label: null, entries: filteredItems.map((item, index) => ({ item, index })) }];
    const order = [];
    const map = new Map();
    filteredItems.forEach((item, index) => {
      const key = item.group || 'Other';
      let bucket = map.get(key);
      if (!bucket) {
        bucket = { key, label: key, entries: [] };
        map.set(key, bucket);
        order.push(bucket);
      }
      bucket.entries.push({ item, index });
    });
    return order;
  }, [filteredItems, useGroups]);

  const selectedFilteredIndex = filteredItems.findIndex(it => it.value === current);

  const positionMenu = useCallback(() => {
    const el = menuRef.current;
    const anchor = triggerRef.current ?? rootRef.current;
    if (!el || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const viewportPadding = 12;
    const roomBelow = Math.max(0, window.innerHeight - r.bottom - MENU_GAP - viewportPadding);
    const roomAbove = Math.max(0, r.top - MENU_GAP - viewportPadding);
    const maxBudget = searchable ? 400 : 360;
    const desiredHeight = Math.min(searchable ? maxBudget : el.scrollHeight, maxBudget, Math.max(48, window.innerHeight - viewportPadding * 2));
    const preferredSpace = placement === 'top' ? roomAbove : roomBelow;
    const alternateSpace = placement === 'top' ? roomBelow : roomAbove;
    const nextSide = preferredSpace < Math.min(desiredHeight, 260) && alternateSpace > preferredSpace
      ? placement === 'top' ? 'bottom' : 'top'
      : placement;
    const availableSpace = nextSide === 'top' ? roomAbove : roomBelow;
    const width = Math.min(Math.max(r.width, menuWidth), Math.max(160, window.innerWidth - viewportPadding * 2));
    const rawLeft = align === 'right' ? r.right - width : r.left;
    const left = Math.max(viewportPadding, Math.min(rawLeft, window.innerWidth - width - viewportPadding));
    setSide(nextSide);
    setMenuStyle({
      position: 'fixed',
      left: `${left}px`,
      width: `${width}px`,
      maxHeight: `${Math.max(120, Math.min(desiredHeight, availableSpace))}px`,
      ...(nextSide === 'top'
        ? { bottom: `${Math.max(viewportPadding, window.innerHeight - r.top + MENU_GAP)}px`, top: 'auto' }
        : { top: `${r.bottom + MENU_GAP}px`, bottom: 'auto' }),
    });
  }, [align, menuWidth, placement, searchable]);

  const placePillAt = useCallback((index, forceInstant = false) => {
    const p = pillRef.current;
    const list = listRef.current;
    if (!p || !list) return;
    if (index === null || index < 0 || index >= filteredItems.length) {
      p.style.opacity = '0';
      return;
    }
    const rowEl = list.querySelector(`[data-index="${index}"]`);
    if (!rowEl) {
      p.style.opacity = '0';
      return;
    }
    const jump = forceInstant || p.style.opacity !== '1';
    p.style.transitionDuration = jump ? '0ms, 150ms' : '';
    p.style.height = `${rowEl.offsetHeight}px`;
    p.style.transform = `translateY(${rowEl.offsetTop}px)`;
    p.style.opacity = '1';
  }, [filteredItems.length]);

  useLayoutEffect(() => {
    if (phase !== 'open') return;
    const el = menuRef.current;
    if (!el) return;
    positionMenu();
    el.style.transitionDuration = instant.current ? '0ms' : '';
    el.dataset.state = 'closed';
    void el.offsetHeight;
    el.dataset.state = 'open';
    const p = pillRef.current;
    if (p) {
      p.style.transition = 'none';
      const initialIdx = selectedFilteredIndex >= 0 ? selectedFilteredIndex : 0;
      const rowEl = listRef.current?.querySelector(`[data-index="${initialIdx}"]`);
      if (rowEl) {
        p.style.height = `${rowEl.offsetHeight}px`;
        p.style.transform = `translateY(${rowEl.offsetTop}px)`;
      }
      p.style.opacity = '0';
      void p.offsetHeight;
      p.style.transition = '';
    }
    if (searchable) {
      searchInputRef.current?.focus({ preventScroll: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  useEffect(() => {
    if (phase === 'closed') return undefined;
    const handleViewportChange = () => positionMenu();
    window.addEventListener('scroll', handleViewportChange, true);
    window.addEventListener('resize', handleViewportChange);
    return () => {
      window.removeEventListener('scroll', handleViewportChange, true);
      window.removeEventListener('resize', handleViewportChange);
    };
  }, [phase, positionMenu]);

  useLayoutEffect(() => {
    if (phase !== 'open') return;
    placePillAt(active, instant.current);
    instant.current = false;
  }, [active, phase, filteredItems, placePillAt]);

  useLayoutEffect(() => {
    if (phase !== 'open' || active === null) return;
    const rowEl = listRef.current?.querySelector(`[data-index="${active}"]`);
    rowEl?.scrollIntoView({ block: 'nearest' });
  }, [active, phase]);

  const open = viaKey => {
    if (disabled) return;
    clearTimeout(closeTimer.current);
    setQuery('');
    instant.current = true;
    setActive(selectedAllIndex >= 0 ? selectedAllIndex : viaKey || searchable ? (items.length > 0 ? 0 : null) : null);
    setPhase('open');
  };
  const close = mode => {
    setActive(null);
    setQuery('');
    clearTimeout(closeTimer.current);
    const el = menuRef.current;
    if (mode === 'instant' || !el) {
      setPhase('closed');
      return;
    }
    el.style.transitionDuration = '';
    el.dataset.state = 'closed';
    setPhase('closing');
    closeTimer.current = setTimeout(() => setPhase('closed'), popOut + 20);
  };
  const pick = (i, viaKey) => {
    const it = filteredItems[i];
    if (!it) {
      close('instant');
      return;
    }
    if (it.value !== current) {
      if (value === undefined) setInner(it.value);
      onChange?.(it.value, it);
      if (!viaKey && rootRef.current) rootRef.current.dataset.swap = '';
    }
    close('instant');
    triggerRef.current?.focus({ preventScroll: true });
  };

  const handleSearchChange = nextValue => {
    setQuery(nextValue);
    instant.current = true;
    const nextQ = nextValue.trim().toLowerCase();
    const hasMatch = nextQ ? items.some(it => matchesQuery(it, nextQ)) : items.length > 0;
    setActive(hasMatch ? 0 : null);
    if (listRef.current) {
      listRef.current.scrollTop = 0;
    }
  };

  const clearSearch = () => {
    handleSearchChange('');
    searchInputRef.current?.focus({ preventScroll: true });
  };

  const handleNavKey = e => {
    const k = e.key;
    const n = filteredItems.length;
    const cur = active ?? (selectedFilteredIndex >= 0 ? selectedFilteredIndex : 0);
    const go = i => {
      if (n === 0) return;
      e.preventDefault();
      instant.current = true;
      setActive(Math.min(n - 1, Math.max(0, i)));
    };
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      go(active === null ? (k === 'ArrowDown' ? 0 : n - 1) : cur + (k === 'ArrowDown' ? 1 : -1));
      return true;
    }
    if (k === 'Home' && (!searchable || e.target !== searchInputRef.current)) {
      go(0);
      return true;
    }
    if (k === 'End' && (!searchable || e.target !== searchInputRef.current)) {
      go(n - 1);
      return true;
    }
    if (k === 'Enter') {
      e.preventDefault();
      if (n > 0) pick(cur, true);
      return true;
    }
    if (k === 'Escape') {
      e.preventDefault();
      if (searchable && query) {
        clearSearch();
      } else {
        close('instant');
        triggerRef.current?.focus({ preventScroll: true });
      }
      return true;
    }
    if (k === 'Tab') {
      close('instant');
      return true;
    }
    return false;
  };

  const onTriggerKey = e => {
    const k = e.key;
    if (phase !== 'open') {
      if (k === 'Enter' || k === ' ' || k === 'ArrowDown' || k === 'ArrowUp') {
        e.preventDefault();
        open(true);
      }
      return;
    }
    if (handleNavKey(e)) return;
    if (k === ' ') {
      e.preventDefault();
      if (filteredItems.length > 0) pick(active ?? Math.max(0, selectedFilteredIndex), true);
    } else if (!searchable && k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const cur = active ?? Math.max(0, selectedFilteredIndex);
      e.preventDefault();
      instant.current = true;
      setActive(typeaheadIndex(filteredItems, cur, k));
    }
  };

  const onSearchKeyDown = e => {
    handleNavKey(e);
  };

  useEffect(() => {
    if (phase === 'closed') return undefined;
    const onDown = e => {
      const target = e.target;
      const inRoot = rootRef.current && rootRef.current.contains(target);
      const inMenu = menuRef.current && menuRef.current.contains(target);
      if (!inRoot && !inMenu) close('pop');
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);
  useEffect(() => {
    if (disabled && phase !== 'closed') close('instant');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);
  useEffect(() => () => clearTimeout(closeTimer.current), []);

  const rowAt = (x, y) => {
    const list = listRef.current;
    if (!scrub.current || !list) return null;
    const listRect = list.getBoundingClientRect();
    if (y < listRect.top || y > listRect.bottom) return null;
    const hit = typeof document !== 'undefined' ? document.elementFromPoint(x, y) : null;
    const option = hit && list.contains(hit) ? hit.closest('[data-index]') : null;
    if (!option) return null;
    const idx = Number(option.dataset.index);
    return Number.isInteger(idx) && idx >= 0 && idx < filteredItems.length ? idx : null;
  };
  const onListDown = e => {
    if (scrub.current) return;
    if (e.target.closest?.('.glide-select__clear-empty')) return;
    if (e.pointerType === 'touch') {
      scrub.current = { id: e.pointerId, touch: true, startX: e.clientX, startY: e.clientY, moved: false };
      return;
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    scrub.current = { id: e.pointerId };
    instant.current = true;
    setActive(rowAt(e.clientX, e.clientY));
  };
  const onListMove = e => {
    if (!scrub.current || scrub.current.id !== e.pointerId) return;
    if (scrub.current.touch) {
      if (Math.hypot(e.clientX - scrub.current.startX, e.clientY - scrub.current.startY) > 8) scrub.current.moved = true;
      return;
    }
    const i = rowAt(e.clientX, e.clientY);
    if (i !== active) setActive(i);
  };
  const onListUp = e => {
    if (!scrub.current || scrub.current.id !== e.pointerId) return;
    if (scrub.current.touch) {
      const i = e.type === 'pointerup' && !scrub.current.moved ? rowAt(e.clientX, e.clientY) : null;
      scrub.current = null;
      if (i !== null) pick(i, false);
      return;
    }
    const i = e.type === 'pointerup' ? rowAt(e.clientX, e.clientY) : null;
    scrub.current = null;
    if (i !== null) pick(i, false);
    else if (!rememberPosition) setActive(null);
  };
  const onListOver = e => {
    if (e.pointerType === 'touch' || scrub.current) return;
    const row = e.target.closest('[data-index]');
    if (!row) return;
    const i = Number(row.dataset.index);
    if (i !== active) setActive(i);
  };

  const origin = `${side === 'bottom' ? 'top' : 'bottom'} ${align}`;
  const cssVars = {
    '--gs-accent': accentColor,
    '--gs-surface': surfaceColor,
    '--gs-highlight': highlightColor,
    '--gs-text': textColor,
    '--gs-radius': `${radius}px`,
    '--gs-inner-radius': `${Math.max(3, radius - 4)}px`,
    '--gs-chip': `${S.chip}px`,
    '--gs-row': `${S.row}px`,
    '--gs-font': `${S.font}px`,
    '--gs-menu-w': `${menuWidth}px`,
    '--gs-pop': `${popDuration}ms`,
    '--gs-pop-out': `${popOut}ms`,
    '--gs-glide': `${glideDuration}ms`,
    '--gs-origin': origin
  };

  const countLabel = normalizedQuery ? `${filteredItems.length} / ${items.length}` : `${items.length}`;

  const menuNode = phase !== 'closed' ? (
    <div
      ref={menuRef}
      className={`glide-select__menu${searchable ? ' glide-select__menu--searchable' : ''}${className ? ` ${className}` : ''}`}
      data-size={size}
      data-state="open"
      data-side={side}
      data-align={align}
      style={{ ...cssVars, ...menuStyle }}
    >
      {searchable && (
        <div className="glide-select__search-header">
          <Search size={14} className="glide-select__search-icon" aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={e => handleSearchChange(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            aria-controls={`${id}-list`}
            autoComplete="off"
            spellCheck={false}
            className="glide-select__search-input"
          />
          {query && (
            <button
              type="button"
              onClick={clearSearch}
              aria-label="Clear search"
              className="glide-select__search-clear"
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
          <span className="glide-select__search-count" aria-live="polite">
            {countLabel}
          </span>
        </div>
      )}

      <div
        ref={listRef}
        id={`${id}-list`}
        role="listbox"
        aria-label={labelledBy ? undefined : ariaLabel}
        aria-labelledby={labelledBy || undefined}
        className={`glide-select__list${searchable ? ' glide-select__list--scroll' : ''}`}
        data-live={active !== null ? '' : undefined}
        onPointerOver={onListOver}
        onPointerLeave={() => {
          if (!scrub.current && !rememberPosition) setActive(null);
        }}
        onPointerDown={onListDown}
        onPointerMove={onListMove}
        onPointerUp={onListUp}
        onPointerCancel={onListUp}
        onLostPointerCapture={onListUp}
      >
        <span ref={pillRef} className="glide-select__pill" aria-hidden="true" />
        {filteredItems.length === 0 ? (
          <div className="glide-select__empty" role="status">
            <p className="glide-select__empty-text">{emptyText}</p>
            {searchable && query && (
              <button
                type="button"
                onClick={clearSearch}
                className="glide-select__clear-empty"
              >
                Clear search
              </button>
            )}
          </div>
        ) : (
          groupedSections.map(section => (
            <div key={section.key} role="group" aria-label={section.label || undefined} className="glide-select__group">
              {section.label && (
                <div role="presentation" className="glide-select__group-header">
                  <span className="glide-select__group-title">{section.label}</span>
                  <span className="glide-select__group-sep" aria-hidden="true">·</span>
                  <span className="glide-select__group-count">
                    {section.entries.length} {section.entries.length === 1 ? 'build' : 'builds'}
                  </span>
                </div>
              )}
              {section.entries.map(({ item: it, index: i }) => (
                <div
                  key={it.value}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={it.value === current}
                  data-index={i}
                  className="glide-select__option"
                >
                  <span className="glide-select__name">{it.label}</span>
                  {showTags && it.tag ? <span className="glide-select__tag">{it.tag}</span> : null}
                  <span className="glide-select__check" data-on={it.value === current ? '' : undefined} aria-hidden="true">
                    <HugeiconsIcon icon={Tick02Icon} size={13} strokeWidth={2.5} />
                  </span>
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  ) : null;

  return (
    <div
      ref={rootRef}
      className={`glide-select${className ? ` ${className}` : ''}`}
      data-size={size}
      data-disabled={disabled ? '' : undefined}
      style={cssVars}
      onAnimationEnd={e => {
        if (e.animationName === 'gs-swap' && rootRef.current) delete rootRef.current.dataset.swap;
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={phase === 'open'}
        aria-controls={`${id}-list`}
        aria-activedescendant={active !== null ? `${id}-${active}` : undefined}
        aria-label={labelledBy ? undefined : ariaLabel}
        aria-labelledby={labelledBy || undefined}
        aria-describedby={describedBy || undefined}
        aria-required={required || undefined}
        aria-invalid={isInvalid || undefined}
        disabled={disabled}
        className="glide-select__trigger"
        onPointerDown={e => {
          if (e.button !== 0 || disabled) return;
          e.currentTarget.focus({ preventScroll: true });
          if (phase === 'open') close('pop');
          else open(false);
        }}
        onKeyDown={onTriggerKey}
      >
        <span className="glide-select__label" key={current} data-empty={selectedAllIndex < 0 ? '' : undefined}>
          {selectedAllIndex >= 0 ? items[selectedAllIndex].label : placeholder}
        </span>
        <span className="glide-select__chevron" aria-hidden="true">
          <HugeiconsIcon icon={ArrowDown01Icon} size={12} strokeWidth={2.5} />
        </span>
      </button>
      {menuNode && typeof document !== 'undefined' ? createPortal(menuNode, document.body) : menuNode}
    </div>
  );
}
