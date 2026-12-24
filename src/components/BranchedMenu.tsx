import {
  isValidElement,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react';
import {
  ArrowDown01Icon,
  CursorPointer01Icon,
  Download04Icon,
  Layers01Icon,
  Notification03Icon,
  PaintBoardIcon,
  Rocket01Icon,
  Settings02Icon,
  TextFontIcon,
} from '@hugeicons/core-free-icons';
import './BranchedMenu.css';

export type BranchedMenuIcon = IconSvgElement | ReactNode;

export interface BranchedMenuChildItem {
  value: string;
  label: string;
  icon?: BranchedMenuIcon;
  meta?: ReactNode;
  done?: boolean;
  detail?: string;
}

export interface BranchedMenuItem {
  label: string;
  value?: string;
  icon?: BranchedMenuIcon;
  meta?: ReactNode;
  children?: BranchedMenuChildItem[];
}

export interface BranchedMenuProps {
  items?: BranchedMenuItem[];
  defaultOpen?: number | number[];
  openIndices?: number[];
  defaultActive?: string;
  activeValue?: string;
  onSelect?: (value: string, item: BranchedMenuItem | BranchedMenuChildItem) => void;
  onToggle?: (index: number, open: boolean) => void;
  color?: string;
  accentColor?: string;
  lineColor?: string;
  width?: number | string;
  rowHeight?: number;
  indent?: number;
  trunk?: number;
  radius?: number;
  lineWidth?: number;
  fontSize?: number;
  drawDuration?: number;
  foldDuration?: number;
  className?: string;
  ariaLabel?: string;
}

const DEFAULT_ITEMS: BranchedMenuItem[] = [
  {
    label: 'Getting started',
    children: [
      { value: 'install', label: 'Installation', icon: Download04Icon },
      { value: 'quick', label: 'Quick start', icon: Rocket01Icon },
      { value: 'config', label: 'Configuration', icon: Settings02Icon },
      { value: 'theming', label: 'Theming', icon: PaintBoardIcon },
    ],
  },
  {
    label: 'Components',
    children: [
      { value: 'buttons', label: 'Buttons', icon: CursorPointer01Icon },
      { value: 'typography', label: 'Typography', icon: TextFontIcon },
      { value: 'overlays', label: 'Overlays', icon: Layers01Icon },
      { value: 'toasts', label: 'Toasts', icon: Notification03Icon },
    ],
  },
];

const PAD = 6;
const MARK = 16;

const renderIcon = (icon: BranchedMenuIcon) =>
  isValidElement(icon) ? (
    icon
  ) : (
    <HugeiconsIcon icon={icon as IconSvgElement} size={15} strokeWidth={1.8} />
  );

const toSet = (open: number | number[]): Set<number> =>
  new Set(Array.isArray(open) ? open : open >= 0 ? [open] : []);

export function BranchedMenu({
  items = DEFAULT_ITEMS,
  defaultOpen = 0,
  openIndices,
  defaultActive = '',
  activeValue,
  onSelect,
  onToggle,
  color = '#f5f5f5',
  accentColor = '#f5f5f5',
  lineColor = '#3f3f46',
  width = 240,
  rowHeight = 36,
  indent = 40,
  trunk = 14,
  radius = 10,
  lineWidth = 1.5,
  fontSize = 14,
  drawDuration = 400,
  foldDuration = 300,
  className = '',
  ariaLabel,
}: BranchedMenuProps) {
  const [internalOpen, setInternalOpen] = useState<Set<number>>(() => toSet(defaultOpen));
  const [internalActive, setInternalActive] = useState<string>(() => {
    if (defaultActive) return defaultActive;
    const openSet = toSet(defaultOpen);
    const first = items.find((it, i) => it.children && openSet.has(i));
    return first?.children?.[0]?.value ?? '';
  });

  const open = openIndices !== undefined ? new Set(openIndices) : internalOpen;
  const active = activeValue !== undefined ? activeValue : internalActive;

  const navRef = useRef<HTMLElement | null>(null);
  const heads = useRef<Array<HTMLButtonElement | null>>([]);
  const markerRef = useRef<HTMLSpanElement | null>(null);
  const latest = useRef<{
    onSelect?: BranchedMenuProps['onSelect'];
    onToggle?: BranchedMenuProps['onToggle'];
  }>({});
  latest.current = { onSelect, onToggle };

  const activeSection = items.findIndex((it) =>
    it.children?.some((kid) => kid.value === active),
  );
  const markerShown = activeSection >= 0 && open.has(activeSection);

  useLayoutEffect(() => {
    const place = (glide: boolean) => {
      const m = markerRef.current;
      const el = heads.current[activeSection];
      if (!m) return;
      const on = Boolean(markerShown && el);
      if (!glide) m.style.transition = 'none';
      if (on && el) m.style.top = `${el.offsetTop + (el.offsetHeight - MARK) / 2}px`;
      m.toggleAttribute('data-on', on);
      if (!glide) {
        void m.offsetHeight;
        m.style.transition = '';
      }
    };
    place(true);
    if (typeof ResizeObserver === 'undefined') return undefined;
    let first = true;
    const ro = new ResizeObserver(() => {
      if (first) {
        first = false;
        return;
      }
      place(false);
    });
    if (navRef.current) ro.observe(navRef.current);
    return () => ro.disconnect();
  }, [activeSection, markerShown, items, fontSize, rowHeight]);

  const select = (value: string, item: BranchedMenuItem | BranchedMenuChildItem) => {
    if (activeValue === undefined) {
      setInternalActive(value);
    }
    latest.current.onSelect?.(value, item);
  };

  const toggle = (i: number) => {
    const next = new Set(open);
    const isOpen = !next.has(i);
    if (isOpen) next.add(i);
    else next.delete(i);
    if (openIndices === undefined) {
      setInternalOpen(next);
    }
    latest.current.onToggle?.(i, isOpen);
  };

  const r = Math.max(0, Math.min(radius, rowHeight / 2 - 2, indent - trunk - 8));
  const endX = Math.max(trunk, indent - 8);
  const rowY = (k: number) => PAD + k * rowHeight + rowHeight / 2;
  const branch = (k: number) =>
    `M ${trunk} ${rowY(k) - r} A ${r} ${r} 0 0 0 ${trunk + r} ${rowY(k)} H ${endX}`;
  const reach = (k: number) =>
    `M ${trunk} 0 V ${rowY(k) - r} A ${r} ${r} 0 0 0 ${trunk + r} ${rowY(k)} H ${endX}`;
  const length = (k: number) => rowY(k) - r + (Math.PI * r) / 2 + (endX - trunk - r);

  const navStyle = {
    '--bm-w': typeof width === 'number' ? `${width}px` : width,
    '--bm-ink': color,
    '--bm-accent': accentColor,
    '--bm-line': lineColor,
    '--bm-font': `${fontSize}px`,
    '--bm-row': `${rowHeight}px`,
    '--bm-indent': `${indent}px`,
    '--bm-line-w': lineWidth,
    '--bm-draw': `${drawDuration}ms`,
    '--bm-fold': `${foldDuration}ms`,
  } as CSSProperties;

  return (
    <nav
      ref={navRef}
      aria-label={ariaLabel}
      className={`branched-menu${className ? ` ${className}` : ''}`}
      style={navStyle}
    >
      <span ref={markerRef} className="branched-menu__marker" aria-hidden="true" />
      {items.map((item, i) => {
        const kids = item.children;
        const isOpen = kids ? open.has(i) : false;
        const leafValue = item.value ?? item.label;
        const leafActive = !kids && leafValue === active;
        const bodyH = kids ? PAD * 2 + kids.length * rowHeight : 0;

        return (
          <div
            key={item.value ?? item.label}
            className="branched-menu__section"
            data-open={isOpen ? '' : undefined}
          >
            <button
              ref={(el) => {
                heads.current[i] = el;
              }}
              type="button"
              className="branched-menu__head"
              aria-expanded={kids ? isOpen : undefined}
              aria-current={leafActive ? 'true' : undefined}
              data-active={leafActive ? '' : undefined}
              onClick={() => (kids ? toggle(i) : select(leafValue, item))}
            >
              <span className="branched-menu__head-label">{item.label}</span>
              {(item.meta || kids) && (
                <span className="branched-menu__head-end">
                  {item.meta ? (
                    <span className="branched-menu__head-meta">{item.meta}</span>
                  ) : null}
                  {kids ? (
                    <span className="branched-menu__chevron" aria-hidden="true">
                      <HugeiconsIcon icon={ArrowDown01Icon} size={15} strokeWidth={2} />
                    </span>
                  ) : null}
                </span>
              )}
            </button>
            {kids ? (
              <div className="branched-menu__body">
                <div className="branched-menu__fold">
                  <div
                    aria-hidden={!isOpen}
                    className="branched-menu__tree"
                    style={{ height: bodyH }}
                  >
                    <svg
                      className="branched-menu__lines"
                      width={indent}
                      height={bodyH}
                      aria-hidden="true"
                    >
                      <path
                        className="branched-menu__base"
                        d={`M ${trunk} 0 V ${rowY(kids.length - 1) - r}`}
                      />
                      {kids.map((kid, k) => (
                        <path key={kid.value} className="branched-menu__base" d={branch(k)} />
                      ))}
                      {kids.map((kid, k) => {
                        const isActiveKid = kid.value === active;
                        if (isActiveKid || !kid.done) return null;
                        return (
                          <path
                            key={`${kid.value}-done`}
                            className="branched-menu__reach"
                            data-done=""
                            d={reach(k)}
                            style={{
                              strokeDasharray: length(k),
                              strokeDashoffset: 0,
                            }}
                          />
                        );
                      })}
                      {kids.map((kid, k) => {
                        const isActiveKid = kid.value === active;
                        return (
                          <path
                            key={kid.value}
                            className="branched-menu__reach"
                            d={reach(k)}
                            style={{
                              strokeDasharray: length(k),
                              strokeDashoffset: isActiveKid ? 0 : length(k),
                            }}
                          />
                        );
                      })}
                    </svg>
                    {kids.map((kid) => {
                      const isActiveKid = kid.value === active;
                      return (
                        <button
                          key={kid.value}
                          type="button"
                          className="branched-menu__item"
                          aria-current={isActiveKid ? 'true' : undefined}
                          data-active={isActiveKid ? '' : undefined}
                          data-done={kid.done && !isActiveKid ? '' : undefined}
                          tabIndex={isOpen ? 0 : -1}
                          onClick={() => select(kid.value, kid)}
                        >
                          {kid.icon ? (
                            <span className="branched-menu__icon" aria-hidden="true">
                              {renderIcon(kid.icon)}
                            </span>
                          ) : null}
                          <span className="branched-menu__label">{kid.label}</span>
                          {kid.meta ? (
                            <span className="branched-menu__meta">{kid.meta}</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
    </nav>
  );
}

export default BranchedMenu;
