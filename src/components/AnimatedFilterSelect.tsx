import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useNebulaMotion } from '../motion/MotionProvider.tsx';
import { getInteractiveButtonProps, getPopoverPreset } from '../motion/motionPresets.ts';

export interface AnimatedFilterOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

interface AnimatedFilterSelectProps<T extends string> {
  ariaLabel?: string;
  labelledBy?: string;
  options: readonly AnimatedFilterOption<T>[];
  value: T;
  onChange: (value: T) => void;
  icon?: ReactNode;
  prefix?: string;
  defaultValue?: T;
  menuAlign?: 'left' | 'right';
  fullWidth?: boolean;
  disabled?: boolean;
  className?: string;
}

export function AnimatedFilterSelect<T extends string>({
  ariaLabel,
  labelledBy,
  options,
  value,
  onChange,
  icon,
  prefix,
  defaultValue,
  menuAlign = 'left',
  fullWidth = false,
  disabled = false,
  className = '',
}: AnimatedFilterSelectProps<T>) {
  const { reducedMotion, isTouch } = useNebulaMotion();
  const [open, setOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(() =>
    Math.max(0, options.findIndex((option) => option.value === value)),
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxId = useId();

  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const selectedOption = options[selectedIndex] ?? options[0];
  const isFiltered = defaultValue !== undefined && value !== defaultValue;

  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
    }
  }, [disabled, open]);

  useEffect(() => {
    if (!open) return undefined;
    setFocusedIndex(selectedIndex);

    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, selectedIndex]);

  const commitSelection = (nextValue: T) => {
    if (disabled) return;
    onChange(nextValue);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setFocusedIndex((prev) => {
        if (event.key === 'ArrowDown') return (prev + 1) % options.length;
        return (prev - 1 + options.length) % options.length;
      });
    } else if (event.key === 'Home' && open) {
      event.preventDefault();
      setFocusedIndex(0);
    } else if (event.key === 'End' && open) {
      event.preventDefault();
      setFocusedIndex(options.length - 1);
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      const target = options[focusedIndex];
      if (target) commitSelection(target.value);
    }
  };

  return (
    <div ref={rootRef} className={`relative ${fullWidth ? 'block w-full' : 'inline-block'} ${className}`}>
      <motion.button
        ref={triggerRef}
        type="button"
        role="combobox"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onKeyDown={handleTriggerKeyDown}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        {...getInteractiveButtonProps(reducedMotion, disabled, isTouch)}
        className={`group inline-flex min-h-[40px] ${
          fullWidth ? 'w-full' : ''
        } items-center justify-between gap-2 rounded-[10px] border px-3 text-[13px] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A78BFA]/70 disabled:cursor-not-allowed disabled:opacity-50 ${
          open || isFiltered
            ? 'border-[#A78BFA]/45 bg-[#1C1728] text-[#F3EEFC]'
            : 'border-white/[0.10] bg-[#120E1B] text-[#F3EEFC] hover:border-white/[0.18] hover:bg-[#171223]'
        }`}
      >
        <span className="inline-flex min-w-0 items-center gap-2">
          {icon && (
            <span
              className={`shrink-0 transition-transform duration-200 ${
                open ? 'scale-105 text-[#A78BFA]' : isFiltered ? 'text-[#A78BFA]' : 'text-[#8D83A6] group-hover:text-[#A78BFA]'
              }`}
              aria-hidden="true"
            >
              {icon}
            </span>
          )}
          {prefix && <span className="text-xs text-[#8D83A6]">{prefix}</span>}
          <span className="truncate font-medium">{selectedOption?.label}</span>
        </span>

        <ChevronDown
          size={14}
          aria-hidden="true"
          className={`shrink-0 text-[#8D83A6] transition-transform duration-200 ${
            open ? 'rotate-180 text-[#A78BFA]' : ''
          }`}
        />
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            {...getPopoverPreset(reducedMotion, menuAlign === 'right' ? 'top right' : 'top left')}
            className={`absolute ${
              menuAlign === 'right' ? 'right-0' : 'left-0'
            } z-40 mt-1.5 min-w-full w-max max-w-[240px] overflow-hidden rounded-xl border border-white/[0.10] bg-[#1C1728] p-1 shadow-2xl`}
          >
            {options.map((option, idx) => {
              const selected = option.value === value;
              const keyboardActive = idx === focusedIndex;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setFocusedIndex(idx)}
                  onClick={() => commitSelection(option.value)}
                  className={`relative flex min-h-[36px] w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors whitespace-nowrap ${
                    selected
                      ? 'bg-[#241A35] font-semibold text-[#F3EEFC]'
                      : keyboardActive
                        ? 'bg-[#241A35]/65 text-[#F3EEFC]'
                        : 'text-[#B8AED0] hover:bg-[#241A35]/65 hover:text-[#F3EEFC]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <span
                      aria-hidden="true"
                      className={`h-3.5 w-[2.5px] shrink-0 rounded-full transition-opacity duration-150 ${
                        selected ? 'bg-[#A78BFA] opacity-100' : 'opacity-0'
                      }`}
                    />
                    <span className="truncate">{option.label}</span>
                  </span>
                  {selected && (
                    <Check size={13} aria-hidden="true" className="shrink-0 text-[#A78BFA]" />
                  )}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
