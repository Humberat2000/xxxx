import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

interface SelectFieldProps {
  id?: string;
  ariaLabel?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  fullWidth?: boolean;
  size?: 'sm' | 'md';
  textSize?: 'xs' | '13';
  tone?: 'default' | 'card' | 'soft';
  disabled?: boolean;
  className?: string;
}

interface DropdownPos {
  left: number;
  minWidth: number;
  width?: number;
  maxWidth: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

export const SelectField: React.FC<SelectFieldProps> = ({
  id,
  ariaLabel,
  value,
  options,
  onChange,
  fullWidth = false,
  size = 'md',
  textSize,
  tone = 'default',
  disabled = false,
  className = '',
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [pos, setPos] = useState<DropdownPos | null>(null);

  const selectedIndex = useMemo(
    () => options.findIndex((opt) => opt.value === value),
    [options, value],
  );
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : options[0];

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const spaceBelow = Math.max(0, viewportH - rect.bottom - 10);
    const spaceAbove = Math.max(0, rect.top - 10);
    const estimatedHeight = Math.min(280, options.length * 36 + 12);
    const openUpward = spaceBelow < Math.min(estimatedHeight, 180) && spaceAbove > spaceBelow;

    const maxAllowedWidth = Math.max(160, viewportW - 24);
    const minWidth = Math.min(Math.max(rect.width, fullWidth ? rect.width : 120), maxAllowedWidth);
    const left = Math.min(rect.left, Math.max(12, viewportW - minWidth - 12));

    setPos({
      left,
      minWidth,
      width: fullWidth ? rect.width : undefined,
      maxWidth: Math.min(340, viewportW - left - 12),
      top: openUpward ? undefined : rect.bottom + 5,
      bottom: openUpward ? viewportH - rect.top + 5 : undefined,
      maxHeight: Math.min(280, Math.max(120, openUpward ? spaceAbove : spaceBelow)),
    });
  }, [fullWidth, options.length]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);

    const onOutsideMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const onViewportChange = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current?.contains(e.target as Node)) return;
      updatePosition();
    };

    const onDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', onOutsideMouseDown);
    document.addEventListener('keydown', onDocKeyDown, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', onOutsideMouseDown);
      document.removeEventListener('keydown', onDocKeyDown, true);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, selectedIndex, updatePosition]);

  const commitSelect = (opt: SelectOption) => {
    if (opt.disabled) return;
    if (opt.value !== value) {
      onChange(opt.value);
    }
    setOpen(false);
    triggerRef.current?.focus();
  };

  const moveHighlight = (delta: number) => {
    if (options.length === 0) return;
    let idx = activeIndex >= 0 ? activeIndex : selectedIndex >= 0 ? selectedIndex : 0;
    for (let step = 0; step < options.length; step += 1) {
      idx = (idx + delta + options.length) % options.length;
      if (!options[idx].disabled) {
        setActiveIndex(idx);
        break;
      }
    }
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        moveHighlight(e.key === 'ArrowDown' ? 1 : -1);
      }
    } else if ((e.key === 'Enter' || e.key === ' ') && open) {
      e.preventDefault();
      const targetOpt = options[activeIndex];
      if (targetOpt && !targetOpt.disabled) {
        commitSelect(targetOpt);
      } else {
        setOpen(false);
      }
    }
  };

  const resolvedTextClass =
    textSize === 'xs'
      ? 'text-xs'
      : textSize === '13'
        ? 'text-[13px]'
        : size === 'sm'
          ? 'text-xs'
          : 'text-[13px]';

  const sizeClass =
    size === 'sm'
      ? `h-7 pl-2.5 pr-2 rounded-md ${resolvedTextClass} gap-1.5`
      : `h-9 pl-3 pr-2.5 rounded-lg ${resolvedTextClass} gap-2`;

  const surfaceClass =
    tone === 'card'
      ? 'bg-white dark:bg-[#111113] border-zinc-200 dark:border-zinc-800'
      : tone === 'soft'
        ? 'bg-zinc-50/80 dark:bg-[#09090B] border-zinc-200 dark:border-zinc-800'
        : 'bg-white dark:bg-[#09090B] border-zinc-200 dark:border-zinc-800';

  return (
    <div className={`${fullWidth ? 'w-full' : 'inline-block max-w-full'} relative ${className}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        className={`ui-btn-tactile ${
          fullWidth ? 'w-full flex' : 'inline-flex max-w-full'
        } items-center justify-between ${sizeClass} border ${surfaceClass} font-normal text-zinc-900 dark:text-zinc-100 hover:border-zinc-300 dark:hover:border-zinc-700 focus:outline-none focus-visible:border-zinc-900 dark:focus-visible:border-zinc-400 focus-visible:ring-2 focus-visible:ring-zinc-900/10 dark:focus-visible:ring-zinc-100/10 whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
          open ? 'border-zinc-900 dark:border-zinc-400' : ''
        }`}
      >
        <span className="truncate text-left">{selectedOption?.label ?? value}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0 transition-transform duration-200 ${
            open ? 'rotate-180 text-zinc-900 dark:text-zinc-100' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              left: `${pos.left}px`,
              minWidth: `${pos.minWidth}px`,
              width: pos.width !== undefined ? `${pos.width}px` : 'max-content',
              maxWidth: `${pos.maxWidth}px`,
              top: pos.top !== undefined ? `${pos.top}px` : undefined,
              bottom: pos.bottom !== undefined ? `${pos.bottom}px` : undefined,
              maxHeight: `${pos.maxHeight}px`,
              zIndex: 85,
            }}
            className="ui-pop ui-scroll overflow-y-auto rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111113] shadow-xl py-1"
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === activeIndex;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => commitSelect(opt)}
                  className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    isSelected
                      ? 'bg-zinc-900/6 dark:bg-zinc-100/10 text-zinc-950 dark:text-zinc-50 font-medium'
                      : isHighlighted
                        ? 'bg-zinc-100/90 dark:bg-zinc-800/80 text-zinc-900 dark:text-zinc-100'
                        : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && (
                    <Check
                      className="w-3.5 h-3.5 text-zinc-900 dark:text-zinc-100 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
};
