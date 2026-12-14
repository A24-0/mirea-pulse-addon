import { periodRows, type useEventCalendar } from '../events/calendar';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined,
  LeftOutlined,
  LoadingOutlined,
  NodeIndexOutlined,
  RightOutlined,
  SyncOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { DOT_COLOR_BY_TYPE } from '../data/pulseData';
import {
  AlignedDeadline,
  CalendarMode,
  DeadlinePeriod,
  DeadlinesCacheMeta,
  LessonItem,
  StudentSubmissionSummary,
  SyncResult,
} from '../types';
import {
  DEFAULT_PERIOD_DAYS,
  formatMskDateTime,
  formatMskTime,
  formatPeriodDaysLabel,
  formatRuDate,
  getMonthGridBounds,
  getTodayMskIso,
  normalizePeriodDays,
  parsePeriodDays,
  periodCodeForDays,
  toMskDateIso,
} from '../utils/dateFormat';
import { attachDeadlinesToLessons, formatDeadlinePoints } from '../utils/lessonDeadlines';
import { LessonWithDeadlinesCard } from './LessonWithDeadlinesCard';
import { LiquidNeckSelect } from './LiquidNeckSelect';

export interface LiquidOrigin {
  x: number;
  y: number;
}

export interface LiquidCalendarOverlayProps {
  open: boolean;
  origin: LiquidOrigin;
  onClose: () => void;
  selectedDate: string;
  onSelectDate: (dateIso: string) => void;
  onOpenLesson: (lessonId: string) => void;
  onSelectDeadline: (deadline: AlignedDeadline) => void;
  onOpenRoadmap?: (subject: string) => void;
  scheduleByDate: Record<string, LessonItem[]>;
  scheduleLoading?: boolean;
  scheduleError?: string | null;
  onEnsureDateRange: (from: string, to: string) => void;
  activeGroup: string;
  onChangeActiveGroup: (groupTitle: string) => Promise<void> | void;
  calendarMode: CalendarMode;
  onChangeCalendarMode: (mode: CalendarMode) => Promise<void> | void;
  deadlinePeriod: DeadlinePeriod;
  onChangeDeadlinePeriod: (period: DeadlinePeriod) => Promise<void> | void;
  periodDays?: number[];
  events: ReturnType<typeof useEventCalendar>;
  periodDeadlines: AlignedDeadline[];
  calendarDeadlines: AlignedDeadline[];
  undatedCount: number;
  deadlinesLoading?: boolean;
  deadlinesError?: string | null;
  onRetryDeadlines?: () => void;
  deadlinesCache?: DeadlinesCacheMeta | null;
  studentSummary?: StudentSubmissionSummary | null;
  syncingSdo?: boolean;
  sdoError?: string | null;
  lastSyncResult?: SyncResult | null;
  onSyncSdo: () => Promise<void> | void;
  onOpenSdoAuth?: () => void;
}

const MONTHS_RU = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

const CLOSE_DURATION_MS = 300;
const REDUCED_CLOSE_DURATION_MS = 150;

function toIsoDateUTC(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getStudyWeekNumber(dateIso: string): number {
  const [y, m, d] = dateIso.split('-').map(Number);
  const target = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const sept1Year = (m || 1) >= 9 ? y : y - 1;
  const sept1 = new Date(Date.UTC(sept1Year, 8, 1));
  const sept1Day = (sept1.getUTCDay() + 6) % 7;
  const week1Monday = new Date(Date.UTC(sept1Year, 8, 1 - sept1Day));
  const diffDays = Math.floor((target.getTime() - week1Monday.getTime()) / 86400000);
  return Math.max(1, Math.floor(diffDays / 7) + 1);
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function deadlineStatusMeta(status: AlignedDeadline['status']): {
  label: string;
  cls: string;
  dotColor: string;
  icon: React.ReactNode;
} {
  switch (status) {
    case 'submitted':
      return {
        label: 'Сдано',
        cls: 'is-submitted',
        dotColor: '#52c41a',
        icon: <CheckCircleOutlined />,
      };
    case 'overdue':
      return {
        label: 'Просрочено',
        cls: 'is-overdue',
        dotColor: '#ff4d4f',
        icon: <ExclamationCircleOutlined />,
      };
    default:
      return {
        label: 'Предстоит',
        cls: 'is-upcoming',
        dotColor: '#fa8c16',
        icon: <ClockCircleOutlined />,
      };
  }
}

function getCacheBadgeInfo(cache?: DeadlinesCacheMeta | null): {
  label: string;
  cls: string;
  title: string;
} {
  if (cache?.source === 'live') {
    return {
      label: 'СДО live',
      cls: 'is-live',
      title: cache.syncedAt
        ? `Актуальные данные СДО (обновлено ${formatMskDateTime(cache.syncedAt)})`
        : 'Актуальные данные СДО',
    };
  }
  if (cache?.cached) {
    return {
      label: 'Кэш группы',
      cls: 'is-cached',
      title: cache.syncedAt
        ? `Общий кэш группы ${cache.group} (обновлено ${formatMskDateTime(cache.syncedAt)})`
        : 'Общий кэш группы',
    };
  }
  return {
    label: 'Умный кэш',
    cls: 'is-smart',
    title: 'Умное выравнивание дедлайнов по расписанию группы',
  };
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const LiquidCalendarOverlay: React.FC<LiquidCalendarOverlayProps> = ({
  open,
  origin,
  onClose,
  selectedDate,
  onSelectDate,
  onOpenLesson,
  onSelectDeadline,
  onOpenRoadmap,
  scheduleByDate,
  scheduleLoading = false,
  scheduleError = null,
  onEnsureDateRange,
  activeGroup,
  onChangeActiveGroup: _onChangeActiveGroup,
  calendarMode,
  onChangeCalendarMode,
  deadlinePeriod,
  onChangeDeadlinePeriod,
  periodDays,
  events,
  periodDeadlines,
  calendarDeadlines,
  undatedCount: _undatedCount,
  deadlinesLoading = false,
  deadlinesError = null,
  onRetryDeadlines,
  deadlinesCache = null,
  studentSummary = null,
  syncingSdo = false,
  sdoError = null,
  lastSyncResult = null,
  onSyncSdo,
  onOpenSdoAuth,
}) => {
  const [rendered, setRendered] = useState(open);
  const [phase, setPhase] = useState<'entering' | 'open' | 'closing'>('entering');
  const [maxRadius, setMaxRadius] = useState(1200);

  const initialParts = selectedDate.split('-').map(Number);
  const [viewYear, setViewYear] = useState(initialParts[0] || 2026);
  const [viewMonth, setViewMonth] = useState((initialParts[1] || 12) - 1);

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);
  const monthSwipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const sheetDragRef = useRef<{ startY: number; startTs: number; active: boolean }>({
    startY: 0,
    startTs: 0,
    active: false,
  });
  const [dragOffsetY, setDragOffsetY] = useState(0);

  const todayIso = getTodayMskIso();

  // Compute radial expansion distance & drive liquid-fill mount/unmount lifecycle
  useEffect(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    if (open) {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
      const r = Math.ceil(
        Math.hypot(Math.max(origin.x, vw - origin.x), Math.max(origin.y, vh - origin.y)) + 32
      );
      setMaxRadius(r);

      const parts = selectedDate.split('-').map(Number);
      if (parts[0] && parts[1]) {
        setViewYear(parts[0]);
        setViewMonth(parts[1] - 1);
      }

      setDragOffsetY(0);
      setPhase('entering');
      setRendered(true);
    } else if (rendered) {
      setDragOffsetY(0);
      setPhase('closing');
      const delay = prefersReducedMotion() ? REDUCED_CLOSE_DURATION_MS : CLOSE_DURATION_MS;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, origin.x, origin.y]);

  // Trigger enter transition ONLY after overlay DOM node is actually mounted & painted
  useEffect(() => {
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

    // Force browser to commit initial `is-entering` styles (clip-path: circle(0px ...))
    const el = overlayRef.current;
    if (el) {
      void el.getBoundingClientRect();
      void window.getComputedStyle(el).clipPath;
    }

    raf1Ref.current = window.requestAnimationFrame(() => {
      raf2Ref.current = window.requestAnimationFrame(() => {
        setPhase('open');
      });
    });

    return clearRafs;
  }, [rendered, open]);

  // Lock body scroll while overlay is mounted
  useEffect(() => {
    if (!rendered) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [rendered]);

  // Escape key closes overlay
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Ensure visible month range is loaded whenever month changes inside overlay
  useEffect(() => {
    if (!rendered) return;
    const bounds = getMonthGridBounds(viewYear, viewMonth);
    onEnsureDateRange(bounds.from, bounds.to);
  }, [rendered, viewYear, viewMonth, onEnsureDateRange]);

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
    const startOffset = (firstOfMonth.getUTCDay() + 6) % 7;
    const gridStart = new Date(Date.UTC(viewYear, viewMonth, 1 - startOffset));

    const cells: { dateIso: string; dayNum: number; isOutside: boolean }[] = [];
    for (let i = 0; i < 42; i++) {
      const cellDate = new Date(
        Date.UTC(gridStart.getUTCFullYear(), gridStart.getUTCMonth(), gridStart.getUTCDate() + i)
      );
      cells.push({
        dateIso: toIsoDateUTC(cellDate),
        dayNum: cellDate.getUTCDate(),
        isOutside: cellDate.getUTCMonth() !== viewMonth,
      });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const deadlinesByDate = useMemo(() => {
    const map: Record<string, AlignedDeadline[]> = {};
    for (const d of calendarDeadlines) {
      if (!d.effectiveDueAt) continue;
      const dateIso = toMskDateIso(d.effectiveDueAt);
      if (!map[dateIso]) map[dateIso] = [];
      map[dateIso].push(d);
    }
    return map;
  }, [calendarDeadlines]);

  const allDeadlines = periodRows(periodDeadlines, events.data, parsePeriodDays(deadlinePeriod));
  const eventCount = events.data.filter(s => toMskDateIso(s.dueAt) === selectedDate).length;
  const selectedLessons = scheduleByDate[selectedDate] || [];
  const selectedDayDeadlines = deadlinesByDate[selectedDate] || [];

  const { deadlinesByLessonId, unattachedDeadlines } = useMemo(
    () => attachDeadlinesToLessons(selectedLessons, selectedDayDeadlines),
    [selectedLessons, selectedDayDeadlines]
  );

  const normalizedPeriodDays = useMemo(
    () => normalizePeriodDays(periodDays ?? [...DEFAULT_PERIOD_DAYS]),
    [periodDays]
  );

  if (!rendered) return null;

  const studyWeek = getStudyWeekNumber(selectedDate);
  const cacheBadge = getCacheBadgeInfo(deadlinesCache);
  const showLessons = calendarMode === 'schedule_and_deadlines';

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleJumpToday = () => {
    onSelectDate(todayIso);
    const [ty, tm] = todayIso.split('-').map(Number);
    setViewYear(ty);
    setViewMonth(tm - 1);
  };

  const periodTabs = normalizedPeriodDays.map((d) => ({
    id: periodCodeForDays(d),
    days: d,
    label: formatPeriodDaysLabel(d),
  }));

  const isSessionExpiredError =
    sdoError &&
    (sdoError.toLowerCase().includes('сесс') ||
      sdoError.toLowerCase().includes('moodlesession') ||
      sdoError.toLowerCase().includes('авториз'));

  const isOnToday = selectedDate === todayIso;

  const handleTopbarTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    sheetDragRef.current = { startY: touch.clientY, startTs: performance.now(), active: true };
  };

  const handleTopbarTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    if (!sheetDragRef.current.active) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dy = touch.clientY - sheetDragRef.current.startY;
    if (dy > 0) {
      setDragOffsetY(Math.min(180, dy * 0.85));
    } else {
      setDragOffsetY(0);
    }
  };

  const handleTopbarTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    if (!sheetDragRef.current.active) return;
    const touch = e.changedTouches[0];
    const dy = touch ? touch.clientY - sheetDragRef.current.startY : dragOffsetY;
    const dt = Math.max(1, performance.now() - sheetDragRef.current.startTs);
    const velocity = dy / dt;
    sheetDragRef.current.active = false;
    if (dy > 72 || (dy > 28 && velocity > 0.45)) {
      setDragOffsetY(0);
      onClose();
    } else {
      setDragOffsetY(0);
    }
  };

  const overlayStyle = {
    '--liquid-x': `${origin.x}px`,
    '--liquid-y': `${origin.y}px`,
    '--liquid-r': `${maxRadius}px`,
    transform: dragOffsetY > 0 ? `translate3d(0, ${dragOffsetY.toFixed(1)}px, 0)` : undefined,
    transition: dragOffsetY > 0 ? 'none' : undefined,
  } as React.CSSProperties;

  const overlayNode = (
    <div
      ref={overlayRef}
      className={`liquid-cal-overlay is-${phase} ${dragOffsetY > 0 ? 'is-dragging' : ''}`}
      style={overlayStyle}
      role="dialog"
      aria-modal="true"
      aria-label="Календарь расписания и дедлайнов"
      data-testid="mobile-calendar-overlay"
    >
      {/* Organic water-wave ripple sheen expanding ahead of the fill */}
      <div className="liquid-cal-ripple" aria-hidden="true" />

      {/* Sticky Liquid Glass Top Bar with Grabber & Swipe-Down to Dismiss */}
      <header
        className="liquid-cal-topbar"
        onTouchStart={handleTopbarTouchStart}
        onTouchMove={handleTopbarTouchMove}
        onTouchEnd={handleTopbarTouchEnd}
        onTouchCancel={() => {
          sheetDragRef.current.active = false;
          setDragOffsetY(0);
        }}
      >
        <div className="liquid-cal-grabber-row" aria-hidden="true">
          <span className="liquid-cal-grabber" />
        </div>
        <div className="liquid-cal-topbar-row">
          <div className="liquid-cal-topbar-left">
            <span className="liquid-cal-topbar-title">Календарь</span>
            <span className="lesson-pair-pill">{activeGroup}</span>
            <span
              className={`liquid-cal-cache-pill ${cacheBadge.cls}`}
              title={cacheBadge.title}
              data-testid="calendar-cache-pill"
            >
              <span className="liquid-cal-cache-dot" aria-hidden="true" />
              <span>{cacheBadge.label}</span>
            </span>
          </div>

          <button
            type="button"
            className="liquid-cal-close-btn"
            aria-label="Закрыть календарь"
            data-testid="mobile-calendar-close"
            onClick={onClose}
          >
            <CloseOutlined />
          </button>
        </div>
      </header>

      {/* Scrollable Body */}
      <div className="liquid-cal-scroll">
        {/* Full Month Calendar Grid Card (supports horizontal month swipe) */}
        <section
          className="liquid-cal-grid-card"
          aria-label="Календарь месяца"
          onTouchStart={(e) => {
            const t = e.touches[0];
            if (t) monthSwipeStartRef.current = { x: t.clientX, y: t.clientY };
          }}
          onTouchEnd={(e) => {
            const start = monthSwipeStartRef.current;
            monthSwipeStartRef.current = null;
            const t = e.changedTouches[0];
            if (!start || !t) return;
            const dx = t.clientX - start.x;
            const dy = t.clientY - start.y;
            if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
              if (dx < 0) {
                handleNextMonth();
              } else {
                handlePrevMonth();
              }
            }
          }}
        >
          <div className="liquid-cal-month-bar">
            <div className="liquid-cal-month-nav">
              <button
                type="button"
                className="calendar-arrow-btn liquid-cal-arrow-btn"
                aria-label="Предыдущий месяц"
                onClick={handlePrevMonth}
              >
                <LeftOutlined />
              </button>
              <h2 className="liquid-cal-month-title">
                {MONTHS_RU[viewMonth]} {viewYear}
              </h2>
              <button
                type="button"
                className="calendar-arrow-btn liquid-cal-arrow-btn"
                aria-label="Следующий месяц"
                onClick={handleNextMonth}
              >
                <RightOutlined />
              </button>
            </div>

            <button
              type="button"
              className={`liquid-cal-today-btn ${isOnToday ? 'is-current' : ''}`}
              onClick={handleJumpToday}
            >
              Сегодня
            </button>
          </div>

          <div className="liquid-cal-week-meta">
            <span className="liquid-cal-study-week">{studyWeek} учебная неделя</span>
            <span className="liquid-cal-selected-date">{formatRuDate(selectedDate)}</span>
          </div>

          <div className="calendar-weekdays">
            {WEEKDAYS.map((day) => (
              <div key={day} className="calendar-weekday">
                {day}
              </div>
            ))}
          </div>

          <div className="calendar-days-grid">
            {calendarCells.map((cell) => {
              const isSelected = cell.dateIso === selectedDate;
              const isToday = cell.dateIso === todayIso;
              const lessons = showLessons ? scheduleByDate[cell.dateIso] || [] : [];
              const dayDeadlines = deadlinesByDate[cell.dateIso] || [];

              return (
                <button
                  key={cell.dateIso}
                  type="button"
                  className={[
                    'calendar-day-cell',
                    cell.isOutside ? 'is-outside' : '',
                    isSelected ? 'is-selected' : '',
                    isToday ? 'is-today' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => {
                    onSelectDate(cell.dateIso);
                    const [cy, cm] = cell.dateIso.split('-').map(Number);
                    if (cy !== viewYear || cm - 1 !== viewMonth) {
                      setViewYear(cy);
                      setViewMonth(cm - 1);
                    }
                  }}
                >
                  <span className="calendar-day-num">{cell.dayNum}</span>
                  <span className="calendar-dots">
                    {events.marker(cell.dateIso)}
                    {lessons.slice(0, 4).map((l) => (
                      <span
                        key={l.id}
                        className="calendar-dot"
                        style={{ backgroundColor: DOT_COLOR_BY_TYPE[l.type] }}
                      />
                    ))}
                    {dayDeadlines.slice(0, 3).map((d) => (
                      <span
                        key={d.id}
                        className="calendar-dot is-deadline"
                        style={{ backgroundColor: deadlineStatusMeta(d.status).dotColor }}
                      />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Compact Legend */}
          <div className="liquid-cal-legend">
            {showLessons && (
              <>
                <span className="calendar-legend-item">
                  <span className="calendar-dot" style={{ backgroundColor: DOT_COLOR_BY_TYPE.ПР }} />
                  ПР
                </span>
                <span className="calendar-legend-item">
                  <span className="calendar-dot" style={{ backgroundColor: DOT_COLOR_BY_TYPE.ЛК }} />
                  ЛК
                </span>
                <span className="calendar-legend-item">
                  <span className="calendar-dot" style={{ backgroundColor: DOT_COLOR_BY_TYPE.ЛАБ }} />
                  ЛАБ
                </span>
              </>
            )}
            <span className="calendar-legend-item">
              <span className="calendar-dot is-deadline" style={{ backgroundColor: '#fa8c16' }} />
              Предстоит
            </span>
            <span className="calendar-legend-item">
              <span className="calendar-dot is-deadline" style={{ backgroundColor: '#ff4d4f' }} />
              Просрочено
            </span>
            <span className="calendar-legend-item">
              <span className="calendar-dot is-deadline" style={{ backgroundColor: '#52c41a' }} />
              Сдано
            </span>
          </div>
        </section>

        {/* Selected-Day Smart Feed */}
        <section className="liquid-cal-day-feed" aria-label="События выбранного дня">
          <div className="liquid-cal-section-head">
            <h3 className="liquid-cal-section-title">События на {formatRuDate(selectedDate)}</h3>
            <div className="liquid-cal-section-counts">
              {selectedDayDeadlines.length + eventCount > 0 && (
                <span className="liquid-cal-count-pill is-deadline">
                  Дедлайны: {selectedDayDeadlines.length + eventCount}
                </span>
              )}
              {showLessons && selectedLessons.length > 0 && (
                <span className="liquid-cal-count-pill">Пары: {selectedLessons.length}</span>
              )}
            </div>
          </div>

          {events.deadlines(selectedDate)}
          {!showLessons && (
            <>
              {selectedDayDeadlines.length > 0 ? (
                <div className="liquid-cal-subblock">
                  <div className="day-section-caption">Умные дедлайны СДО</div>
                  {selectedDayDeadlines.map((d) => {
                    const st = deadlineStatusMeta(d.status);
                    const kindLabel = d.kind === 'quiz' ? 'Тест СДО' : 'Дедлайн СДО';
                    const timeStr = d.effectiveDueAt ? formatMskTime(d.effectiveDueAt) : '';
                    const sdoStr = d.sdoDueAt ? formatMskDateTime(d.sdoDueAt) : null;
                    const matchedDate = d.matchedLesson?.dateIso
                      ? formatRuDate(d.matchedLesson.dateIso)
                      : null;
                    const pointsLabel = formatDeadlinePoints(d.points, d.maxPoints);

                    return (
                      <button
                        key={d.id}
                        type="button"
                        className={`lesson-card deadline-day-card liquid-cal-deadline-card ${st.cls}`}
                        onClick={() => onSelectDeadline(d)}
                      >
                        <div className="lesson-card-top">
                          <div className="lesson-badges">
                            <span
                              className={`deadline-kind-pill ${d.kind === 'quiz' ? 'is-quiz' : 'is-assign'
                                }`}
                            >
                              {kindLabel}
                            </span>
                            <span className={`deadline-status-pill ${st.cls}`}>
                              {st.icon}
                              <span>{st.label}</span>
                            </span>
                            {pointsLabel && (
                              <span className="deadline-points-pill">{pointsLabel}</span>
                            )}
                            {d.matchedLesson && (
                              <span className="lesson-pair-pill">
                                пара №{d.matchedLesson.pairNumber}
                              </span>
                            )}
                          </div>
                          {timeStr && <span className="lesson-time">до {timeStr}</span>}
                        </div>

                        <h5 className="lesson-title" style={{ marginBottom: 4 }}>
                          {d.title}
                        </h5>
                        <div className="liquid-cal-deadline-subject">{d.subjectName}</div>

                        {/* Smart placement explanation */}
                        <div className="liquid-cal-placement-box">
                          {d.matchedLesson && (
                            <div className="liquid-cal-placement-row">
                              <CalendarOutlined style={{ color: 'var(--ant-color-primary)' }} />
                              <span>
                                Привязано к паре:{' '}
                                <strong>
                                  {matchedDate ? `${matchedDate} · ` : ''}пара №
                                  {d.matchedLesson.pairNumber} ({d.matchedLesson.timeStart}–
                                  {d.matchedLesson.timeEnd})
                                </strong>
                                {d.matchedLesson.room ? ` · ${d.matchedLesson.room}` : ''}
                              </span>
                            </div>
                          )}

                          {sdoStr && (
                            <div className="liquid-cal-placement-row is-muted">
                              <ClockCircleOutlined />
                              <span>Официально в СДО: {sdoStr}</span>
                            </div>
                          )}

                          {d.divergenceHint && (
                            <div className="liquid-cal-placement-row is-hint">
                              <InfoCircleOutlined />
                              <span>{d.divergenceHint}</span>
                            </div>
                          )}

                          {d.isStaleSdoDue && (
                            <div style={{ marginTop: 4 }}>
                              <span className="deadline-stale-pill">
                                <WarningOutlined /> Устаревшая дата в СДО
                              </span>
                            </div>
                          )}

                          {d.alignmentReason && (
                            <div className="liquid-cal-alignment-reason">
                              Правило: <code>{d.alignmentReason}</code>
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : eventCount ? null : (
                <div className="empty-day-card">
                  Дедлайнов на {formatRuDate(selectedDate)} нет
                  <div style={{ fontSize: 12, marginTop: 6, opacity: 0.75 }}>
                    Включён режим «Только дедлайны». Учебные пары скрыты.
                  </div>
                  <button
                    type="button"
                    className="pulse-btn"
                    style={{ marginTop: 10, height: 30, fontSize: 12 }}
                    onClick={() => onChangeCalendarMode('schedule_and_deadlines')}
                  >
                    Показать пары
                  </button>
                </div>
              )}
            </>
          )}

          {/* Mode: Schedule + Attached Deadlines */}
          {showLessons && (
            <>
              <div className="liquid-cal-subblock">
                {selectedLessons.length > 0 && (
                  <div className="day-section-caption">Расписание пар</div>
                )}

                {scheduleError && (
                  <div className="pulse-alert-error" style={{ marginBottom: 8 }}>
                    {scheduleError}
                  </div>
                )}

                {scheduleLoading && selectedLessons.length === 0 ? (
                  <div className="empty-day-card">
                    <LoadingOutlined style={{ marginRight: 8 }} />
                    Загружаем расписание для {activeGroup}…
                  </div>
                ) : selectedLessons.length === 0 && selectedDayDeadlines.length === 0 && !eventCount ? (
                  <div className="empty-day-card">
                    Занятий и дедлайнов на {formatRuDate(selectedDate)} нет
                  </div>
                ) : selectedLessons.length === 0 ? (
                  <div className="empty-day-card" style={{ padding: '18px 16px' }}>
                    Занятий на {formatRuDate(selectedDate)} нет
                  </div>
                ) : (
                  selectedLessons.map((lesson, idx) => {
                    const prev = idx > 0 ? selectedLessons[idx - 1] : null;
                    const breakMinutes = prev
                      ? Math.max(0, parseMinutes(lesson.timeStart) - parseMinutes(prev.timeEnd))
                      : 0;

                    return (
                      <React.Fragment key={lesson.id}>
                        {idx > 0 && breakMinutes > 0 && (
                          <div className="break-row">
                            <span>Перерыв</span>
                            <span>{breakMinutes} мин</span>
                          </div>
                        )}

                        <LessonWithDeadlinesCard
                          lesson={lesson}
                          attachedDeadlines={deadlinesByLessonId[lesson.id] || []}
                          onOpenLesson={(id) => {
                            onClose();
                            onOpenLesson(id);
                          }}
                          onSelectDeadline={onSelectDeadline}
                          onOpenRoadmap={onOpenRoadmap}
                        />
                      </React.Fragment>
                    );
                  })
                )}
              </div>

              {unattachedDeadlines.length > 0 && (
                <div className="liquid-cal-subblock">
                  <div className="day-section-caption">
                    Дедлайны вне пар · {formatRuDate(selectedDate)}
                  </div>
                  {unattachedDeadlines.map((d) => {
                    const st = deadlineStatusMeta(d.status);
                    const kindLabel = d.kind === 'quiz' ? 'Тест СДО' : 'Дедлайн СДО';
                    const timeStr = d.effectiveDueAt ? formatMskTime(d.effectiveDueAt) : '';
                    const pointsLabel = formatDeadlinePoints(d.points, d.maxPoints);

                    return (
                      <button
                        key={d.id}
                        type="button"
                        className={`lesson-card deadline-day-card liquid-cal-deadline-card ${st.cls}`}
                        onClick={() => onSelectDeadline(d)}
                      >
                        <div className="lesson-card-top">
                          <div className="lesson-badges">
                            <span
                              className={`deadline-kind-pill ${d.kind === 'quiz' ? 'is-quiz' : 'is-assign'
                                }`}
                            >
                              {kindLabel}
                            </span>
                            <span className={`deadline-status-pill ${st.cls}`}>
                              {st.icon}
                              <span>{st.label}</span>
                            </span>
                            {pointsLabel && (
                              <span className="deadline-points-pill">{pointsLabel}</span>
                            )}
                          </div>
                          {timeStr && <span className="lesson-time">до {timeStr}</span>}
                        </div>

                        <h5 className="lesson-title" style={{ marginBottom: 4 }}>
                          {d.title}
                        </h5>
                        <div className="liquid-cal-deadline-subject">{d.subjectName}</div>

                        {(d.divergenceHint || d.isStaleSdoDue) && (
                          <div className="deadline-inline-hint">
                            {d.isStaleSdoDue && (
                              <span className="deadline-stale-pill">
                                <WarningOutlined /> Устаревшая дата в СДО
                              </span>
                            )}
                            {d.divergenceHint && <span>{d.divergenceHint}</span>}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>

        {/* Period Deadlines Tabs (Today / 7d / 30d) */}
        <section className="liquid-cal-period-section" aria-label="Дедлайны по периодам">
          <div className="liquid-cal-period-head">
            <div className="deadlines-title-stack">
              <div className="deadlines-title-line">
                <h3 className="liquid-cal-section-title">Ближайшие дедлайны</h3>
                <span className="deadlines-count-chip">{allDeadlines.length}</span>
              </div>
              <div className="deadlines-meta-line">
                {[
                  activeGroup,
                  studentSummary ? `Сдано ${studentSummary.submittedCount}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>

            <div className="deadlines-mobile-actions">
              <LiquidNeckSelect
                value={deadlinePeriod}
                options={periodTabs.map((t) => ({ id: t.id, label: t.label }))}
                onChange={onChangeDeadlinePeriod}
                ariaLabel="Период дедлайнов"
                testId="calendar-period-neck-select"
              />

              <button
                type="button"
                className="pulse-btn deadlines-sync-btn liquid-cal-sync-btn"
                disabled={syncingSdo}
                aria-label={syncingSdo ? 'Обновляем СДО' : 'Обновить СДО'}
                title={syncingSdo ? 'Обновляем СДО' : 'Обновить СДО'}
                onClick={() => onSyncSdo()}
              >
                <SyncOutlined spin={syncingSdo} />
                <span className="deadlines-sync-label">
                  {syncingSdo ? 'Обновляем…' : 'Обновить СДО'}
                </span>
              </button>
            </div>
          </div>

          {lastSyncResult && !sdoError && (
            <div className="deadlines-sync-banner" role="status" style={{ marginTop: 10, marginBottom: 0 }}>
              <CheckCircleOutlined style={{ color: '#52c41a', flexShrink: 0 }} />
              <span>
                СДО обновлено · загружено заданий: <strong>{lastSyncResult.syncedActivities}</strong>
              </span>
            </div>
          )}

          {sdoError && (
            <div className="pulse-alert-error" style={{ marginTop: 10, marginBottom: 0 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span>{sdoError}</span>
                {isSessionExpiredError && onOpenSdoAuth && (
                  <button
                    type="button"
                    className="pulse-btn"
                    style={{ height: 28, fontSize: 12 }}
                    onClick={onOpenSdoAuth}
                  >
                    Обновить сессию
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="liquid-cal-period-list">
            {deadlinesError ? (
              <div className="pulse-alert-error" style={{ marginBottom: 0 }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <span>{deadlinesError}</span>
                  {onRetryDeadlines && (
                    <button
                      type="button"
                      className="pulse-btn"
                      style={{ height: 28 }}
                      onClick={onRetryDeadlines}
                    >
                      Повторить
                    </button>
                  )}
                </div>
              </div>
            ) : deadlinesLoading ? (
              <div className="empty-day-card" style={{ padding: 20 }}>
                <LoadingOutlined style={{ marginRight: 8 }} />
                Загружаем дедлайны…
              </div>
            ) : allDeadlines.length === 0 ? (
              <div className="empty-day-card" style={{ padding: 20 }}>
                На период «{formatPeriodDaysLabel(parsePeriodDays(deadlinePeriod))}» дедлайнов нет.
              </div>
            ) : (
              allDeadlines.map((d) => {
                if ('stageId' in d) return events.card(d, true);
                const st = deadlineStatusMeta(d.status);
                const kindLabel = d.kind === 'quiz' ? 'Тест' : 'Задание';
                const effStr = d.effectiveDueAt ? formatMskDateTime(d.effectiveDueAt) : 'Без даты';
                const pointsLabel = formatDeadlinePoints(d.points, d.maxPoints);

                return (
                  <div
                    key={d.id}
                    role="button"
                    tabIndex={0}
                    className={`deadline-card ${st.cls}`}
                    onClick={() => onSelectDeadline(d)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectDeadline(d);
                      }
                    }}
                  >
                    <div className="lesson-card-top">
                      <div className="lesson-badges">
                        <span
                          className={`deadline-kind-pill ${d.kind === 'quiz' ? 'is-quiz' : 'is-assign'
                            }`}
                        >
                          {kindLabel}
                        </span>
                        <span className={`deadline-status-pill ${st.cls}`}>
                          {st.icon}
                          <span>{st.label}</span>
                        </span>
                        {pointsLabel && (
                          <span className="deadline-points-pill">{pointsLabel}</span>
                        )}
                      </div>
                      <span className="deadline-date-badge">{effStr}</span>
                    </div>

                    <div className="deadline-card-title">{d.title}</div>
                    <div className="deadline-card-subject">{d.subjectName}</div>

                    {d.matchedLesson && (
                      <div className="deadline-card-lesson">
                        Пара №{d.matchedLesson.pairNumber} ({d.matchedLesson.timeStart}) ·{' '}
                        {d.matchedLesson.room}
                      </div>
                    )}

                    <div className="deadline-card-footer">
                      <div className="deadline-card-meta">
                        {d.divergenceHint && (
                          <div className="deadline-card-hint">{d.divergenceHint}</div>
                        )}

                        {d.isStaleSdoDue && (
                          <div style={{ marginTop: 6 }}>
                            <span className="deadline-stale-pill">
                              <WarningOutlined /> Дата в СДО устарела
                            </span>
                          </div>
                        )}
                      </div>

                      {onOpenRoadmap && d.subjectName && (
                        <button
                          type="button"
                          className="lesson-roadmap-btn deadline-roadmap-btn"
                          data-testid="deadline-roadmap-btn"
                          title={`Путь сдач: ${d.subjectName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenRoadmap(d.subjectName);
                          }}
                        >
                          <NodeIndexOutlined />
                          <span>Путь сдач</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );

  return createPortal(overlayNode, document.body);
};
