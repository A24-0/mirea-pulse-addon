import React, { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppstoreOutlined,
  BookOutlined,
  CheckOutlined,
  ScanOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { QuickServiceDef } from '../data/quickServices';
import { QuickServiceId } from '../types';

export type LiquidTabKey = 'lessons' | 'services' | 'scanner' | 'settings';

interface LiquidTabBarProps {
  activeTab: LiquidTabKey | 'quick' | null;
  scannerInNav: boolean;
  unreadNotificationsCount: number;
  activeQuickService: QuickServiceDef;
  quickServices: QuickServiceDef[];
  quickServiceId: QuickServiceId;
  onSelectTab: (tab: LiquidTabKey) => void;
  onOpenQuickService: () => void;
  onChangeQuickService: (srv: QuickServiceDef) => void;
}

interface TabDef {
  id: LiquidTabKey;
  label: string;
  ariaLabel: string;
  icon: React.ReactNode;
  badgeDot?: boolean;
}

interface SpringState {
  pos: number;
  vel: number;
}

const INSET = 4;
const TAP_LEAD = { stiffness: 640, damping: 38 };
const TAP_TRAIL = { stiffness: 150, damping: 16 };
const DRAG_LEAD = { stiffness: 1100, damping: 56 };
const DRAG_TRAIL = { stiffness: 320, damping: 26 };
const NUDGE_SPRING = { stiffness: 300, damping: 18 };
const LONG_PRESS_MS = 420;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function stepSpring(s: SpringState, target: number, stiffness: number, damping: number, dt: number): boolean {
  const force = -stiffness * (s.pos - target) - damping * s.vel;
  s.vel += force * dt;
  s.pos += s.vel * dt;
  const settled = Math.abs(s.pos - target) < 0.25 && Math.abs(s.vel) < 0.5;
  if (settled) {
    s.pos = target;
    s.vel = 0;
  }
  return settled;
}

function rubberBand(overscroll: number, limit = 46): number {
  const sign = overscroll < 0 ? -1 : 1;
  const abs = Math.abs(overscroll);
  return sign * (1 - 1 / ((abs * 0.55) / limit + 1)) * limit;
}

/**
 * Floating iOS 26 / Glisse / Rubber-Dock Liquid Glass Mobile Tab Bar
 * with a separate circular Quick-Access button on the right (configurable in Settings or via long-press).
 */
export const LiquidTabBar: React.FC<LiquidTabBarProps> = ({
  activeTab,
  scannerInNav,
  unreadNotificationsCount,
  activeQuickService,
  quickServices,
  quickServiceId,
  onSelectTab,
  onOpenQuickService,
  onChangeQuickService,
}) => {
  const tabs: TabDef[] = useMemo(() => {
    const list: TabDef[] = [
      { id: 'lessons', label: 'Занятия', ariaLabel: 'Мои занятия', icon: <BookOutlined /> },
      { id: 'services', label: 'Сервисы', ariaLabel: 'Сервисы', icon: <AppstoreOutlined /> },
    ];
    if (scannerInNav) {
      list.push({ id: 'scanner', label: 'Сканер', ariaLabel: 'QR-сканер', icon: <ScanOutlined /> });
    }
    list.push({
      id: 'settings',
      label: 'Профиль',
      ariaLabel: 'Профиль',
      icon: <UserOutlined />,
      badgeDot: unreadNotificationsCount > 0,
    });
    return list;
  }, [scannerInNav, unreadNotificationsCount]);

  const activeIndex = useMemo(() => {
    if (!activeTab || activeTab === 'quick') return -1;
    return tabs.findIndex((t) => t.id === activeTab);
  }, [activeTab, tabs]);

  const capsuleRef = useRef<HTMLElement | null>(null);
  const lensRef = useRef<HTMLDivElement | null>(null);
  const quickHostRef = useRef<HTMLDivElement | null>(null);
  const quickBtnRef = useRef<HTMLButtonElement | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const [poppingTab, setPoppingTab] = useState<LiquidTabKey | null>(null);

  // Asymmetric L/R edge springs for liquid stretching lens
  const leftSpring = useRef<SpringState>({ pos: INSET, vel: 0 });
  const rightSpring = useRef<SpringState>({ pos: INSET + 72, vel: 0 });
  const nudgeSpring = useRef<SpringState>({ pos: 0, vel: 0 });
  const targetRef = useRef<{ left: number; right: number; nudge: number; dir: number }>({
    left: INSET,
    right: INSET + 72,
    nudge: 0,
    dir: 0,
  });
  const initializedRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number>(0);
  const tabWidthRef = useRef<number>(72);

  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    lastX: number;
    moved: boolean;
    dir: number;
    tabWidth: number;
    capsuleLeft: number;
    innerWidth: number;
  }>({
    active: false,
    pointerId: -1,
    startX: 0,
    lastX: 0,
    moved: false,
    dir: 0,
    tabWidth: 72,
    capsuleLeft: 0,
    innerWidth: 288,
  });

  const longPressTimerRef = useRef<number | null>(null);
  const longPressResetTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);

  const measureGeometry = useCallback(() => {
    const el = capsuleRef.current;
    if (!el || tabs.length === 0) return null;
    const rect = el.getBoundingClientRect();
    const innerWidth = Math.max(0, rect.width - INSET * 2);
    const tabWidth = innerWidth / tabs.length;
    tabWidthRef.current = tabWidth;
    if (lensRef.current && tabWidth > 0) {
      lensRef.current.style.width = `${tabWidth.toFixed(2)}px`;
    }
    return { rect, innerWidth, tabWidth };
  }, [tabs.length]);

  const applyLensDOM = useCallback(
    (left: number, right: number, nudge: number, baseTabWidth: number, dragging: boolean) => {
      const lens = lensRef.current;
      const capsule = capsuleRef.current;
      if (capsule) {
        capsule.style.transform =
          Math.abs(nudge) > 0.05 ? `translate3d(${nudge.toFixed(2)}px, 0, 0)` : '';
      }
      if (!lens) return;
      const width = Math.max(24, right - left);
      const scaleX = baseTabWidth > 0 ? Math.max(0.35, width / baseTabWidth) : 1;
      const squashY = dragging
        ? 1.08
        : Math.max(0.88, Math.min(1.06, 1 / Math.sqrt(Math.max(0.75, scaleX))));
      lens.style.transform = `translate3d(${left.toFixed(2)}px, 0, 0) scaleX(${scaleX.toFixed(4)}) scaleY(${squashY.toFixed(4)})`;
    },
    []
  );

  const startLoop = useCallback(() => {
    if (rafRef.current !== null) return;
    lastTsRef.current = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.032, Math.max(0.004, (now - lastTsRef.current) / 1000));
      lastTsRef.current = now;

      const tabW = tabWidthRef.current || 72;
      const dragging = dragRef.current.active;
      const t = targetRef.current;

      const lead = dragging ? DRAG_LEAD : TAP_LEAD;
      const trail = dragging ? DRAG_TRAIL : TAP_TRAIL;

      const movingRight = t.left + t.right >= leftSpring.current.pos + rightSpring.current.pos;
      const lParams = movingRight ? trail : lead;
      const rParams = movingRight ? lead : trail;

      const lDone = stepSpring(leftSpring.current, t.left, lParams.stiffness, lParams.damping, dt);
      const rDone = stepSpring(rightSpring.current, t.right, rParams.stiffness, rParams.damping, dt);
      const nDone = stepSpring(
        nudgeSpring.current,
        t.nudge,
        NUDGE_SPRING.stiffness,
        NUDGE_SPRING.damping,
        dt
      );

      applyLensDOM(leftSpring.current.pos, rightSpring.current.pos, nudgeSpring.current.pos, tabW, dragging);

      if (lDone && rDone && nDone && !dragging) {
        rafRef.current = null;
        return;
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, [applyLensDOM]);

  const syncLensToIndex = useCallback(
    (idx: number, instant: boolean) => {
      const geo = measureGeometry();
      if (!geo || idx < 0 || idx >= tabs.length) return;
      const left = INSET + idx * geo.tabWidth;
      const right = left + geo.tabWidth;
      targetRef.current = { left, right, nudge: 0, dir: 0 };

      if (instant || prefersReducedMotion()) {
        leftSpring.current = { pos: left, vel: 0 };
        rightSpring.current = { pos: right, vel: 0 };
        nudgeSpring.current = { pos: 0, vel: 0 };
        applyLensDOM(left, right, 0, geo.tabWidth, false);
      } else {
        startLoop();
      }
    },
    [applyLensDOM, measureGeometry, startLoop, tabs.length]
  );

  // Sync lens on active tab or tab count change
  useEffect(() => {
    if (activeIndex < 0) return;
    const isFirst = !initializedRef.current;
    initializedRef.current = true;
    syncLensToIndex(activeIndex, isFirst);
  }, [activeIndex, tabs.length, syncLensToIndex]);

  // Keep lens aligned on resize / orientation change
  useEffect(() => {
    const el = capsuleRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (!dragRef.current.active && activeIndex >= 0) {
        syncLensToIndex(activeIndex, true);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeIndex, syncLensToIndex]);

  // Cleanup animation frame & timers on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
      if (longPressResetTimerRef.current !== null) {
        window.clearTimeout(longPressResetTimerRef.current);
      }
    };
  }, []);

  // Close quick-service menu on outside pointerdown or Escape
  useEffect(() => {
    if (!quickMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (quickHostRef.current && !quickHostRef.current.contains(e.target as Node)) {
        setQuickMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setQuickMenuOpen(false);
        quickBtnRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [quickMenuOpen]);

  const triggerPop = (id: LiquidTabKey) => {
    setPoppingTab(id);
    window.setTimeout(() => {
      setPoppingTab((prev) => (prev === id ? null : prev));
    }, 280);
  };

  // Pointer drag / lift across the glass capsule (Glisse + Rubber Dock)
  const handleCapsulePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const geo = measureGeometry();
    if (!geo) return;

    const relX = e.clientX - geo.rect.left - INSET;
    const rawIdx = Math.floor(relX / geo.tabWidth);
    const clampedIdx = Math.max(0, Math.min(tabs.length - 1, rawIdx));

    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      lastX: e.clientX,
      moved: false,
      dir: 0,
      tabWidth: geo.tabWidth,
      capsuleLeft: geo.rect.left,
      innerWidth: geo.innerWidth,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }

    setIsDragging(true);
    setHoveredIdx(clampedIdx);

    // If coming from quick tab (lens hidden), teleport start to tapped tab before lifting
    if (activeIndex < 0) {
      const startLeft = INSET + clampedIdx * geo.tabWidth;
      leftSpring.current = { pos: startLeft, vel: 0 };
      rightSpring.current = { pos: startLeft + geo.tabWidth, vel: 0 };
    }

    const left = INSET + clampedIdx * geo.tabWidth;
    targetRef.current = { left, right: left + geo.tabWidth, nudge: 0, dir: 0 };
    startLoop();
  };

  const handleCapsulePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;

    const dxTotal = Math.abs(e.clientX - d.startX);
    if (dxTotal > 6) {
      d.moved = true;
    }

    const stepDx = e.clientX - d.lastX;
    if (Math.abs(stepDx) > 0.5) {
      d.dir = stepDx > 0 ? 1 : -1;
    }
    d.lastX = e.clientX;

    const localCenter = e.clientX - d.capsuleLeft - INSET;
    const minCenter = d.tabWidth / 2;
    const maxCenter = d.innerWidth - d.tabWidth / 2;

    let clampedCenter = localCenter;
    let nudge = 0;
    if (localCenter < minCenter) {
      const over = localCenter - minCenter;
      const rb = rubberBand(over);
      clampedCenter = minCenter + rb * 0.45;
      nudge = rb * 0.25;
    } else if (localCenter > maxCenter) {
      const over = localCenter - maxCenter;
      const rb = rubberBand(over);
      clampedCenter = maxCenter + rb * 0.45;
      nudge = rb * 0.25;
    }

    const left = INSET + clampedCenter - d.tabWidth / 2;
    const right = left + d.tabWidth;
    targetRef.current = { left, right, nudge, dir: d.dir };

    const overIdx = Math.max(0, Math.min(tabs.length - 1, Math.floor(localCenter / d.tabWidth)));
    setHoveredIdx(overIdx);
    startLoop();
  };

  const finishCapsuleDrag = (e: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;

    d.active = false;
    setIsDragging(false);
    setHoveredIdx(null);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (cancelled) {
      if (activeIndex >= 0) {
        syncLensToIndex(activeIndex, false);
      }
      return;
    }

    const localCenter = e.clientX - d.capsuleLeft - INSET;
    const floatIdx = (localCenter - d.tabWidth / 2) / d.tabWidth;
    const projected = d.moved ? Math.round(floatIdx + d.dir * 0.18) : Math.floor(localCenter / d.tabWidth);
    const targetIdx = Math.max(0, Math.min(tabs.length - 1, projected));
    const chosen = tabs[targetIdx];

    if (chosen) {
      syncLensToIndex(targetIdx, false);
      triggerPop(chosen.id);
      startTransition(() => {
        onSelectTab(chosen.id);
      });
    }
  };

  // Right circular Quick-Access button: tap opens service, long-press / contextmenu opens persistent service picker
  const clearQuickLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const clearQuickResetTimer = () => {
    if (longPressResetTimerRef.current !== null) {
      window.clearTimeout(longPressResetTimerRef.current);
      longPressResetTimerRef.current = null;
    }
  };

  const handleQuickPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    clearQuickLongPress();
    clearQuickResetTimer();
    longPressFiredRef.current = false;

    // If menu is already open, a fresh press on the orb should proceed to click -> close menu & navigate
    if (quickMenuOpen) return;

    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressFiredRef.current = true;
      setQuickMenuOpen(true);
    }, LONG_PRESS_MS);
  };

  const handleQuickPointerEnd = () => {
    clearQuickLongPress();
    // If browser suppresses synthetic click after long-press/contextmenu, clear the guard shortly after release
    if (longPressFiredRef.current) {
      clearQuickResetTimer();
      longPressResetTimerRef.current = window.setTimeout(() => {
        longPressFiredRef.current = false;
        longPressResetTimerRef.current = null;
      }, 350);
    }
  };

  const handleQuickClick = () => {
    if (longPressFiredRef.current) {
      clearQuickResetTimer();
      longPressFiredRef.current = false;
      return;
    }
    setQuickMenuOpen(false);
    onOpenQuickService();
  };

  const showLens = activeIndex >= 0 || isDragging;
  const isQuickActive = activeTab === 'quick';

  return (
    <div className="lg-dock-shell" data-testid="mobile-liquid-tabbar">
      <div className="lg-dock-row">
        {/* Main Floating Liquid Glass Tab Capsule */}
        <nav
          ref={capsuleRef}
          className={`lg-tab-capsule ${isDragging ? 'is-dragging' : ''}`}
          role="tablist"
          aria-label="Нижнее меню"
          style={{ ['--lg-tab-count' as string]: String(tabs.length) }}
          onPointerDown={handleCapsulePointerDown}
          onPointerMove={handleCapsulePointerMove}
          onPointerUp={(e) => finishCapsuleDrag(e, false)}
          onPointerCancel={(e) => finishCapsuleDrag(e, true)}
        >
          {/* Floating Liquid Glass Lens */}
          <div
            ref={lensRef}
            className={`lg-tab-lens ${showLens ? 'is-visible' : ''} ${isDragging ? 'is-lifted' : ''}`}
            aria-hidden="true"
          >
            <span className="lg-tab-lens-rim" />
          </div>

          {tabs.map((tab, idx) => {
            const isSelected = activeTab === tab.id;
            const isVisualActive = isDragging ? hoveredIdx === idx : isSelected;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-label={tab.ariaLabel}
                data-testid={`mobile-tab-${tab.id}`}
                className={[
                  'lg-tab-btn',
                  isVisualActive ? 'is-active' : '',
                  poppingTab === tab.id ? 'is-popping' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={(e) => {
                  // Pointer events already trigger navigation; handle keyboard Enter/Space clicks here
                  if (e.detail === 0) {
                    syncLensToIndex(idx, false);
                    triggerPop(tab.id);
                    startTransition(() => {
                      onSelectTab(tab.id);
                    });
                  }
                }}
              >
                <span className="lg-tab-icon-wrap">
                  {tab.icon}
                  {tab.badgeDot && <span className="lg-tab-red-dot" aria-hidden="true" />}
                </span>
                <span className="lg-tab-label">{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Separate Circular Liquid Glass Quick-Access Action Button (configurable in Settings) */}
        <div ref={quickHostRef} className="lg-quick-orb-host">
          <button
            ref={quickBtnRef}
            type="button"
            className={`lg-quick-orb ${isQuickActive ? 'is-active' : ''} ${quickMenuOpen ? 'is-menu-open' : ''}`}
            aria-label={`Быстрый доступ: ${activeQuickService.title}`}
            aria-haspopup="menu"
            aria-expanded={quickMenuOpen}
            title={`${activeQuickService.title} (удерживайте для смены)`}
            data-testid="mobile-quick-orb"
            onPointerDown={handleQuickPointerDown}
            onPointerUp={handleQuickPointerEnd}
            onPointerLeave={handleQuickPointerEnd}
            onPointerCancel={handleQuickPointerEnd}
            onClick={handleQuickClick}
            onContextMenu={(e) => {
              e.preventDefault();
              clearQuickLongPress();
              // Never toggle-close the menu on native mobile long-press contextmenu
              if (!quickMenuOpen) {
                setQuickMenuOpen(true);
              }
            }}
          >
            <span className="lg-quick-orb-icon">{activeQuickService.icon}</span>
          </button>

          {quickMenuOpen && (
            <div
              className="lg-quick-menu"
              role="menu"
              aria-label="Настроить кнопку быстрого доступа"
              data-testid="mobile-quick-menu"
            >
              <div className="lg-quick-menu-head">Быстрый доступ</div>
              <div className="lg-quick-menu-list">
                {quickServices.map((srv, idx) => {
                  const selected = quickServiceId === srv.id;
                  return (
                    <button
                      key={srv.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      className={`lg-quick-menu-item ${selected ? 'is-selected' : ''}`}
                      style={{ ['--q-delay' as string]: `${idx * 28}ms` }}
                      onClick={() => {
                        setQuickMenuOpen(false);
                        onChangeQuickService(srv);
                      }}
                    >
                      <span className="lg-quick-menu-item-left">
                        <span className="lg-quick-menu-item-icon">{srv.icon}</span>
                        <span>{srv.title}</span>
                      </span>
                      {selected && <CheckOutlined className="lg-quick-menu-check" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
