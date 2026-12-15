import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckOutlined, DownOutlined } from '@ant-design/icons';

export interface LiquidNeckOption<T extends string = string> {
  id: T;
  label: string;
}

interface LiquidNeckSelectProps<T extends string = string> {
  value: T;
  options: LiquidNeckOption<T>[];
  onChange: (value: T) => void;
  ariaLabel?: string;
  className?: string;
  testId?: string;
}

type Placement = 'bottom' | 'top';
type Phase = 'entering' | 'open' | 'closing';

interface AnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

const CLOSE_MS = 270;
const NECK_GAP = 10;
const BOTTOM_SAFE_MARGIN = 104; // clearance above mobile bottom navigation + scanner FAB

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Liquid Glass Select with "Opening on a neck" motion:
 * - The glass menu swells out of the trigger button;
 * - A fluid glass neck connects trigger and menu, stretches, and snaps as the menu settles;
 * - Options stagger in sequentially; closing plays the motion in reverse;
 * - Automatically flips upward when there is not enough room below.
 */
export function LiquidNeckSelect<T extends string = string>({
  value,
  options,
  onChange,
  ariaLabel = 'Выбор периода',
  className = '',
  testId = 'liquid-neck-select',
}: LiquidNeckSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [phase, setPhase] = useState<Phase>('entering');
  const [placement, setPlacement] = useState<Placement>('bottom');
  const [anchor, setAnchor] = useState<AnchorRect | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);
  const listboxId = useId();

  const activeOption = options.find((o) => o.id === value) || options[0];

  const measureAnchor = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const nextAnchor: AnchorRect = {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    };
    const estMenuHeight = options.length * 42 + 18;
    const spaceBelow = window.innerHeight - rect.bottom - BOTTOM_SAFE_MARGIN;
    const spaceAbove = rect.top - 16;
    const nextPlacement: Placement =
      spaceBelow < estMenuHeight && spaceAbove > spaceBelow ? 'top' : 'bottom';
    setAnchor(nextAnchor);
    setPlacement(nextPlacement);
    return nextAnchor;
  }, [options.length]);

  const startClose = useCallback(() => {
    setOpen(false);
  }, []);

  const toggleOpen = useCallback(() => {
    if (open) {
      setOpen(false);
    } else {
      measureAnchor();
      setOpen(true);
    }
  }, [open, measureAnchor]);

  // Mount / unmount lifecycle
  useEffect(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    if (open) {
      measureAnchor();
      setPhase('entering');
      setRendered(true);
    } else if (rendered) {
      setPhase('closing');
      const delay = prefersReducedMotion() ? 120 : CLOSE_MS;
      closeTimerRef.current = window.setTimeout(() => {
        setRendered(false);
        closeTimerRef.current = null;
      }, delay);
    }

    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [open, rendered, measureAnchor]);

  // Trigger enter animation strictly after portal mount + forced reflow
  useLayoutEffect(() => {
    if (!rendered || !open) return;

    const clearRafs = () => {
      if (raf1Ref.current !== null) {
        window.cancelAnimationFrame(raf1Ref.current);
        raf1Ref.current = null;
      }
      if (raf2Ref.current !== null) {
        window.cancelAnimationFrame(raf2Ref.current);
        raf2Ref.current = null;
      }
    };

    clearRafs();
    const el = menuRef.current;
    if (el) {
      void el.getBoundingClientRect();
    }

    raf1Ref.current = window.requestAnimationFrame(() => {
      raf2Ref.current = window.requestAnimationFrame(() => {
        setPhase('open');
      });
    });

    return clearRafs;
  }, [rendered, open]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        startClose();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        startClose();
        triggerRef.current?.focus();
      }
    };

    const onViewportChange = () => {
      const rect = measureAnchor();
      if (!rect || rect.bottom <= 0 || rect.top >= window.innerHeight) startClose();
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);

    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, startClose, measureAnchor]);

  const handleSelect = (nextValue: T) => {
    onChange(nextValue);
    startClose();
  };

  // Compute menu box position clamped within viewport
  const menuWidth = anchor ? Math.max(168, Math.round(anchor.width + 44)) : 176;
  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 390;
  const rawLeft = anchor ? anchor.right - menuWidth : 16;
  const clampedLeft = Math.max(12, Math.min(viewportW - menuWidth - 12, rawLeft));

  // Horizontal center of the trigger relative to the menu box (for the liquid neck anchor)
  const triggerCenterX = anchor ? anchor.left + anchor.width / 2 : clampedLeft + menuWidth / 2;
  const neckCenterOffset = Math.max(26, Math.min(menuWidth - 26, triggerCenterX - clampedLeft));

  const portalStyle: React.CSSProperties = anchor
    ? placement === 'bottom'
      ? {
          left: clampedLeft,
          top: anchor.bottom + NECK_GAP,
          width: menuWidth,
          ['--neck-x' as string]: `${neckCenterOffset}px`,
          ['--neck-gap' as string]: `${NECK_GAP}px`,
        }
      : {
          left: clampedLeft,
          bottom: window.innerHeight - anchor.top + NECK_GAP,
          width: menuWidth,
          ['--neck-x' as string]: `${neckCenterOffset}px`,
          ['--neck-gap' as string]: `${NECK_GAP}px`,
        }
    : {};

  const menuPortal =
    rendered && anchor && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            data-testid={`${testId}-menu`}
            data-placement={placement}
            className={`liquid-neck-menu is-${phase} is-${placement}`}
            style={portalStyle}
          >
            {/* Glass-matched concave neck bridge that stretches from the trigger and snaps */}
            <div className="liquid-neck-bridge-wrap" aria-hidden="true">
              <svg
                className="liquid-neck-bridge-svg"
                viewBox="0 0 64 20"
                preserveAspectRatio="none"
                focusable="false"
              >
                <path
                  className="liquid-neck-bridge-fill"
                  d="M 14 0 C 24 6, 24 14, 8 20 L 56 20 C 40 14, 40 6, 50 0 Z"
                />
                <path
                  className="liquid-neck-bridge-rim"
                  d="M 14 0 C 24 6, 24 14, 8 20 M 50 0 C 40 6, 40 14, 56 20"
                />
              </svg>
            </div>

            {/* Liquid glass surface body */}
            <div className="liquid-neck-surface">
              <div className="liquid-neck-specular" aria-hidden="true" />
              <div className="liquid-neck-items">
                {options.map((opt, idx) => {
                  const isSelected = opt.id === value;
                  const reverseIdx = options.length - 1 - idx;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      className={`liquid-neck-item ${isSelected ? 'is-selected' : ''}`}
                      style={{
                        ['--item-delay-in' as string]: `${45 + idx * 38}ms`,
                        ['--item-delay-out' as string]: `${reverseIdx * 24}ms`,
                      }}
                      onClick={() => handleSelect(opt.id)}
                    >
                      <span className="liquid-neck-item-label">{opt.label}</span>
                      {isSelected && (
                        <CheckOutlined className="liquid-neck-item-check" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`liquid-neck-trigger ${open ? 'is-open' : ''} ${className}`.trim()}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={rendered ? listboxId : undefined}
        aria-label={`${ariaLabel}: ${activeOption?.label ?? ''}`}
        data-testid={testId}
        onClick={toggleOpen}
      >
        <span className="liquid-neck-trigger-label">{activeOption?.label}</span>
        <DownOutlined className={`liquid-neck-trigger-chevron ${open ? 'is-open' : ''}`} />
      </button>
      {menuPortal}
    </>
  );
}
