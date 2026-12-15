import { Board } from '../events/Community';
import { useEventCalendar, periodRows } from '../events/calendar';
import { EventStrip } from '../events/Strip';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  DownOutlined,
  ExclamationCircleOutlined,
  ExpandAltOutlined,
  HistoryOutlined,
  LeftOutlined,
  LoadingOutlined,
  NodeIndexOutlined,
  RightOutlined,
  ScanOutlined,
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
  LessonType,
  StudentSubmissionSummary,
  SyncResult,
} from '../types';
import {
  DEFAULT_PERIOD_DAYS,
  addDaysIso,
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
import { DeadlineDetailModal } from './DeadlineDetailModal';
import { LessonWithDeadlinesCard } from './LessonWithDeadlinesCard';
import { LiquidCalendarOverlay, LiquidOrigin } from './LiquidCalendarOverlay';
import { LiquidNeckSelect } from './LiquidNeckSelect';
import { attachDeadlinesToLessons, formatDeadlinePoints } from '../utils/lessonDeadlines';

interface VisitingLogsViewProps {
  isMobile?: boolean;
  selectedDate: string;
  onSelectDate: (dateIso: string) => void;
  go: (path: string) => void;
  onOpenLesson: (lessonId: string) => void;
  onOpenScanner: () => void;
  onOpenRoadmap?: (subject: string) => void;
  scheduleByDate: Record<string, LessonItem[]>;
  scheduleLoading?: boolean;
  scheduleError?: string | null;
  scheduleSource?: string;
  onEnsureDateRange: (from: string, to: string) => void;
  activeGroup: string;
  onChangeActiveGroup: (groupTitle: string) => Promise<void> | void;
  calendarMode: CalendarMode;
  onChangeCalendarMode: (mode: CalendarMode) => Promise<void> | void;
  deadlinePeriod: DeadlinePeriod;
  onChangeDeadlinePeriod: (period: DeadlinePeriod) => Promise<void> | void;
  periodDays?: number[];
  periodDeadlines: AlignedDeadline[];
  calendarDeadlines: AlignedDeadline[];
  deadlinesCache?: DeadlinesCacheMeta | null;
  studentSummary?: StudentSubmissionSummary | null;
  undatedCount: number;
  deadlinesLoading?: boolean;
  deadlinesError?: string | null;
  onRetryDeadlines?: () => void;
  syncingSdo?: boolean;
  sdoError?: string | null;
  lastSyncResult?: SyncResult | null;
  onSyncSdo: () => Promise<void> | void;
  onOpenSdoAuth?: () => void;
  prefsError?: string | null;
  showEventStrip?: boolean;
  showDeadlinesBlock?: boolean;
  isExpanded: boolean;
  onToggleExpand: () => void;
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

export { addDaysIso, formatRuDate } from '../utils/dateFormat';

function toIsoDateUTC(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getWeekDaysForIso(dateIso: string): { dateIso: string; dayNum: number }[] {
  const [y, m, d] = dateIso.split('-').map(Number);
  const target = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const dow = (target.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) - dow));
  const out: { dateIso: string; dayNum: number }[] = [];
  for (let i = 0; i < 7; i++) {
    const cur = new Date(
      Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate() + i)
    );
    out.push({ dateIso: toIsoDateUTC(cur), dayNum: cur.getUTCDate() });
  }
  return out;
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function getStudyWeekNumber(dateIso: string): number {
  const [y, m, d] = dateIso.split('-').map(Number);
  const target = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const sept1Year = (m || 1) >= 9 ? y : y - 1;
  const sept1 = new Date(Date.UTC(sept1Year, 8, 1));
  const sept1Day = (sept1.getUTCDay() + 6) % 7;
  const week1Monday = new Date(Date.UTC(sept1Year, 8, 1 - sept1Day));
  const diffDays = Math.floor((target.getTime() - week1Monday.getTime()) / 86400000);
  return Math.max(1, Math.floor(diffDays / 7) + 1);
}

export function getTypeClass(type: LessonType): string {
  if (type === 'ПР') return 'is-pr';
  if (type === 'ЛК') return 'is-lk';
  if (type === 'ЛАБ') return 'is-lab';
  return 'is-dop';
}

export { getAttendanceView, isLessonStarted } from '../utils/attendance';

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

export const VisitingLogsView: React.FC<VisitingLogsViewProps> = ({
  isMobile = false,
  selectedDate,
  onSelectDate,
  go,
  onOpenLesson,
  onOpenScanner,
  onOpenRoadmap,
  scheduleByDate,
  scheduleLoading = false,
  scheduleError = null,
  scheduleSource,
  onEnsureDateRange,
  activeGroup,
  onChangeActiveGroup,
  calendarMode,
  onChangeCalendarMode,
  deadlinePeriod,
  onChangeDeadlinePeriod,
  periodDays,
  periodDeadlines,
  calendarDeadlines,
  deadlinesCache = null,
  studentSummary = null,
  undatedCount,
  deadlinesLoading = false,
  deadlinesError = null,
  onRetryDeadlines,
  syncingSdo = false,
  sdoError = null,
  lastSyncResult = null,
  onSyncSdo,
  onOpenSdoAuth,
  prefsError = null,
  showEventStrip = true,
  showDeadlinesBlock = true,
  isExpanded,
  onToggleExpand,
}) => {
  const initialParts = selectedDate.split('-').map(Number);
  const [viewYear, setViewYear] = useState(initialParts[0] || 2026);
  const [viewMonth, setViewMonth] = useState((initialParts[1] || 12) - 1);
  const [desktopCalendarOpen, setDesktopCalendarOpen] = useState(false);
  const [liquidCalendarOpen, setLiquidCalendarOpen] = useState(false);
  const [liquidOrigin, setLiquidOrigin] = useState<LiquidOrigin>({ x: 356, y: 28 });
  const events = useEventCalendar(go);
  const allDeadlines = periodRows(periodDeadlines, events.data, parsePeriodDays(deadlinePeriod));
  const [selectedDeadline, setSelectedDeadline] = useState<AlignedDeadline | null>(null);

  const openLiquidCalendarFromElement = (el: HTMLElement | null) => {
    if (el) {
      const rect = el.getBoundingClientRect();
      setLiquidOrigin({
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      });
    }
    const [cy, cm] = selectedDate.split('-').map(Number);
    if (cy && cm) {
      setViewYear(cy);
      setViewMonth(cm - 1);
    }
    setLiquidCalendarOpen(true);
  };

  const touchStartX = useRef<number | null>(null);
  const weekTouchStartX = useRef<number | null>(null);

  const todayIso = getTodayMskIso();

  // Keep visible month grid synchronized with backend date range
  useEffect(() => {
    const bounds = getMonthGridBounds(viewYear, viewMonth);
    onEnsureDateRange(bounds.from, bounds.to);
  }, [viewYear, viewMonth, onEnsureDateRange]);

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

  // Group all calendar deadlines by Moscow effectiveDueAt date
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

  const weekDays = useMemo(() => getWeekDaysForIso(selectedDate), [selectedDate]);
  const selectedParts = selectedDate.split('-').map(Number);
  const selectedMonthLabel = `${MONTHS_RU[(selectedParts[1] || 12) - 1]} ${selectedParts[0] || 2026}`;

  const selectedLessons = scheduleByDate[selectedDate] || [];
  const selectedDayDeadlines = deadlinesByDate[selectedDate] || [];
  const studyWeek = getStudyWeekNumber(selectedDate);

  const { deadlinesByLessonId, unattachedDeadlines } = useMemo(
    () => attachDeadlinesToLessons(selectedLessons, selectedDayDeadlines),
    [selectedLessons, selectedDayDeadlines]
  );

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

  const renderDayDeadlineCard = (d: AlignedDeadline) => {
    const st = deadlineStatusMeta(d.status);
    const kindLabel = d.kind === 'quiz' ? 'Тест СДО' : 'Дедлайн СДО';
    const timeStr = d.effectiveDueAt ? formatMskTime(d.effectiveDueAt) : '';
    const pointsLabel = formatDeadlinePoints(d.points, d.maxPoints);

    return (
      <button
        key={d.id}
        type="button"
        className={`lesson-card deadline-day-card ${st.cls}`}
        onClick={() => setSelectedDeadline(d)}
      >
        <div className="lesson-card-top">
          <div className="lesson-badges">
            <span className={`deadline-kind-pill ${d.kind === 'quiz' ? 'is-quiz' : 'is-assign'}`}>
              {kindLabel}
            </span>
            <span className={`deadline-status-pill ${st.cls}`}>
              {st.icon}
              <span>{st.label}</span>
            </span>
            {pointsLabel && <span className="deadline-points-pill">{pointsLabel}</span>}
            {d.matchedLesson && (
              <span className="lesson-pair-pill">пара №{d.matchedLesson.pairNumber}</span>
            )}
          </div>
          {timeStr && <span className="lesson-time">до {timeStr}</span>}
        </div>

        <h5 className="lesson-title" style={{ marginBottom: 6 }}>
          {d.title}
        </h5>
        <div style={{ fontSize: 13, color: 'var(--ant-color-text-secondary)' }}>
          {d.subjectName}
        </div>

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
  };

  const renderDayFeed = () => {
    const showLessons = calendarMode === 'schedule_and_deadlines';
    const hasDeadlines = selectedDayDeadlines.length > 0;
    const hasLessons = showLessons && selectedLessons.length > 0;

    if (!hasLessons && !hasDeadlines && events.has(selectedDate)) return null;
    if (!showLessons) {
      return (
        <>
          {hasDeadlines ? (
            <div className="day-deadlines-group">
              <div className="day-section-caption">Дедлайны на {formatRuDate(selectedDate)}</div>
              {selectedDayDeadlines.map(renderDayDeadlineCard)}
            </div>
          ) : (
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
      );
    }

    return (
      <>
        {scheduleError && (
          <div className="pulse-alert-error" style={{ marginBottom: 8 }}>
            {scheduleError}
          </div>
        )}

        {scheduleLoading && !hasLessons ? (
          <div className="empty-day-card">
            <LoadingOutlined style={{ marginRight: 8 }} />
            Загружаем расписание для {activeGroup}…
          </div>
        ) : !hasLessons && !hasDeadlines ? (
          <div className="empty-day-card">
            Занятий и дедлайнов на {formatRuDate(selectedDate)} нет
          </div>
        ) : (
          <>
            {hasLessons ? (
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
                      lesson={lesson.dateIso ? lesson : { ...lesson, dateIso: selectedDate }}
                      attachedDeadlines={deadlinesByLessonId[lesson.id] || []}
                      onOpenLesson={onOpenLesson}
                      onSelectDeadline={setSelectedDeadline}
                      onOpenRoadmap={onOpenRoadmap}
                    />
                  </React.Fragment>
                );
              })
            ) : (
              <div className="empty-day-card" style={{ padding: '22px 16px' }}>
                Занятий на {formatRuDate(selectedDate)} нет
              </div>
            )}

            {unattachedDeadlines.length > 0 && (
              <div className="day-deadlines-group">
                <div className="day-section-caption">
                  Дедлайны вне пар · {formatRuDate(selectedDate)}
                </div>
                {unattachedDeadlines.map(renderDayDeadlineCard)}
              </div>
            )}
          </>
        )}
      </>
    );
  };

  const normalizedPeriodDays = useMemo(
    () => normalizePeriodDays(periodDays ?? [...DEFAULT_PERIOD_DAYS]),
    [periodDays]
  );

  const renderDeadlinesBlock = () => {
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

    const metaParts: string[] = [activeGroup];
    if (studentSummary) {
      metaParts.push(`Сдано ${studentSummary.submittedCount}`);
    }

    return (
      <section className="deadlines-block" aria-label="Умные дедлайны СДО">
        <div className="deadlines-block-head">
          <div className="deadlines-title-row">
            <div className="deadlines-title-stack">
              <div className="deadlines-title-line">
                <h2 className="detail-section-title" style={{ margin: 0 }}>
                  Дедлайны
                </h2>
                <span className="deadlines-count-chip">{allDeadlines.length}</span>
              </div>
              <div className="deadlines-meta-line">{metaParts.join(' · ')}</div>
            </div>

            <div className="deadlines-mobile-actions">
              <LiquidNeckSelect
                value={deadlinePeriod}
                options={periodTabs.map((t) => ({ id: t.id, label: t.label }))}
                onChange={onChangeDeadlinePeriod}
                ariaLabel="Период дедлайнов"
                testId="deadlines-period-neck-select"
                className="deadlines-period-neck-trigger"
              />

              <button
                type="button"
                className="pulse-btn deadlines-sync-btn"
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

          <div className="deadlines-block-controls">
            <div
              className="pulse-mode-segmented deadlines-period-segmented"
              role="tablist"
              aria-label="Период дедлайнов"
            >
              {periodTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={deadlinePeriod === tab.id}
                  className={`pulse-mode-seg-btn ${deadlinePeriod === tab.id ? 'is-active' : ''}`}
                  onClick={() => onChangeDeadlinePeriod(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {prefsError && (
          <div className="pulse-alert-error" style={{ marginBottom: 12 }}>
            {prefsError}
          </div>
        )}

        {lastSyncResult && !sdoError && (
          <div className="deadlines-sync-banner" role="status">
            <CheckCircleOutlined style={{ color: '#52c41a', flexShrink: 0 }} />
            <span>
              СДО обновлено · загружено заданий: <strong>{lastSyncResult.syncedActivities}</strong>
            </span>
          </div>
        )}

        {sdoError && (
          <div className="pulse-alert-error" style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span>{sdoError}</span>
              {isSessionExpiredError && onOpenSdoAuth && (
                <button
                  type="button"
                  className="pulse-btn"
                  style={{ height: 28, fontSize: 12 }}
                  onClick={onOpenSdoAuth}
                >
                  Обновить MoodleSession
                </button>
              )}
            </div>
          </div>
        )}

        {deadlinesError ? (
          <div className="pulse-alert-error" style={{ marginBottom: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span>{deadlinesError}</span>
              {onRetryDeadlines && (
                <button type="button" className="pulse-btn" style={{ height: 28 }} onClick={onRetryDeadlines}>
                  Повторить
                </button>
              )}
            </div>
          </div>
        ) : deadlinesLoading ? (
          <div className="empty-day-card" style={{ padding: 24 }}>
            <LoadingOutlined style={{ marginRight: 8 }} />
            Загружаем дедлайны для {activeGroup}…
          </div>
        ) : allDeadlines.length === 0 ? (
          <div className="empty-day-card" style={{ padding: 28 }}>
            На период «{formatPeriodDaysLabel(parsePeriodDays(deadlinePeriod))}» дедлайнов нет
          </div>
        ) : (
          <div className="deadlines-grid">
            {allDeadlines.map((d) => {
              if ('stageId' in d) return events.card(d, true);
              const st = deadlineStatusMeta(d.status);
              const kindLabel = d.kind === 'quiz' ? 'Тест' : 'Задание';
              const effStr = d.effectiveDueAt ? formatMskDateTime(d.effectiveDueAt) : 'Без даты';
              const sdoStr = d.sdoDueAt ? formatMskDateTime(d.sdoDueAt) : null;
              const pointsLabel = formatDeadlinePoints(d.points, d.maxPoints);

              return (
                <div
                  key={d.id}
                  role="button"
                  tabIndex={0}
                  className={`deadline-card ${st.cls}`}
                  onClick={() => setSelectedDeadline(d)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedDeadline(d);
                    }
                  }}
                >
                  <div className="lesson-card-top">
                    <div className="lesson-badges">
                      <span className={`deadline-kind-pill ${d.kind === 'quiz' ? 'is-quiz' : 'is-assign'}`}>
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

                      {sdoStr && !d.divergenceHint && (
                        <div className="deadline-card-sdo">В СДО: {sdoStr}</div>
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
            })}
          </div>
        )}
      </section>
    );
  };

  const renderCellDots = (dateIso: string) => {
    const lessons = calendarMode === 'schedule_and_deadlines' ? scheduleByDate[dateIso] || [] : [];
    const dayDeadlines = deadlinesByDate[dateIso] || [];

    return (
      <span className="calendar-dots">
        {events.marker(dateIso)}
        {lessons.slice(0, 5).map((l) => (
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
            title={`Дедлайн: ${d.title}`}
          />
        ))}
      </span>
    );
  };

  // ==========================================================================
  // MOBILE VISITING LOGS (< 1095px)
  // ==========================================================================
  if (isMobile) {
    return (
      <>
        <div className="m-visiting-wrap">
          <div className="m-week-header-card">
            <div className="m-page-header">
              <div className="m-page-header-left">
                <h1 className="m-page-title">Журнал студента</h1>
                <span className="lesson-pair-pill">{activeGroup}</span>
              </div>
              <div className="m-page-header-actions">
                {selectedDate !== todayIso && (
                  <button
                    type="button"
                    className="m-today-btn"
                    aria-label="Вернуться на сегодня"
                    title="Вернуться на сегодня"
                    data-testid="mobile-today-btn"
                    onClick={() => onSelectDate(todayIso)}
                  >
                    Сегодня
                  </button>
                )}
                <button
                  type="button"
                  className={`m-calendar-liquid-trigger ${liquidCalendarOpen ? 'is-open' : ''}`}
                  aria-label="Открыть календарь"
                  aria-expanded={liquidCalendarOpen}
                  aria-haspopup="dialog"
                  data-testid="mobile-calendar-trigger"
                  title="Открыть календарь"
                  onClick={(e) => openLiquidCalendarFromElement(e.currentTarget)}
                >
                  <CalendarOutlined />
                </button>
              </div>
            </div>

            <div className="m-week-topbar">
              <button
                type="button"
                className="calendar-arrow-btn m-week-arrow-btn"
                aria-label="Предыдущая неделя"
                onClick={() => {
                  const nextDate = addDaysIso(selectedDate, -7);
                  onSelectDate(nextDate);
                  const [ny, nm] = nextDate.split('-').map(Number);
                  setViewYear(ny);
                  setViewMonth(nm - 1);
                }}
              >
                <LeftOutlined />
              </button>

              <button
                type="button"
                className="m-open-calendar-trigger"
                aria-label="Выбрать месяц в календаре"
                onClick={(e) => openLiquidCalendarFromElement(e.currentTarget)}
              >
                <span>
                  {selectedMonthLabel} · {studyWeek} нед.
                </span>
                <DownOutlined className="m-open-calendar-chevron" aria-hidden="true" />
              </button>

              <button
                type="button"
                className="calendar-arrow-btn m-week-arrow-btn"
                aria-label="Следующая неделя"
                onClick={() => {
                  const nextDate = addDaysIso(selectedDate, 7);
                  onSelectDate(nextDate);
                  const [ny, nm] = nextDate.split('-').map(Number);
                  setViewYear(ny);
                  setViewMonth(nm - 1);
                }}
              >
                <RightOutlined />
              </button>
            </div>

            <div
              className="m-week-strip"
              onTouchStart={(e) => {
                weekTouchStartX.current = e.touches[0]?.clientX ?? null;
              }}
              onTouchEnd={(e) => {
                if (weekTouchStartX.current === null) return;
                const dx =
                  (e.changedTouches[0]?.clientX ?? weekTouchStartX.current) - weekTouchStartX.current;
                weekTouchStartX.current = null;
                if (Math.abs(dx) > 45) {
                  const nextDate = addDaysIso(selectedDate, dx < 0 ? 7 : -7);
                  onSelectDate(nextDate);
                  const [ny, nm] = nextDate.split('-').map(Number);
                  setViewYear(ny);
                  setViewMonth(nm - 1);
                }
              }}
            >
              <div className="calendar-weekdays">
                {WEEKDAYS.map((day) => (
                  <div key={day} className="calendar-weekday">
                    {day}
                  </div>
                ))}
              </div>

              <div className="m-week-days-row">
                {weekDays.map((wd) => {
                  const isSelected = wd.dateIso === selectedDate;
                  const isToday = wd.dateIso === todayIso;
                  return (
                    <button
                      key={wd.dateIso}
                      type="button"
                      className={[
                        'calendar-day-cell',
                        isSelected ? 'is-selected' : '',
                        isToday ? 'is-today' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => onSelectDate(wd.dateIso)}
                    >
                      <span className="calendar-day-num">{wd.dayNum}</span>
                      {renderCellDots(wd.dateIso)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {showEventStrip && <EventStrip go={go} />}
          <div
            className="m-lessons-feed"
            onTouchStart={(e) => {
              touchStartX.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              if (touchStartX.current === null) return;
              const dx =
                (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current;
              touchStartX.current = null;
              if (Math.abs(dx) > 50) {
                onSelectDate(addDaysIso(selectedDate, dx < 0 ? 1 : -1));
              }
            }}
          >
            <div className="schedule-list">{events.deadlines(selectedDate)}{renderDayFeed()}</div>
            {showDeadlinesBlock && renderDeadlinesBlock()}
            <Board weekly />
          </div>
        </div>

        <LiquidCalendarOverlay
          open={liquidCalendarOpen}
          origin={liquidOrigin}
          onClose={() => setLiquidCalendarOpen(false)}
          selectedDate={selectedDate}
          onSelectDate={onSelectDate}
          onOpenLesson={onOpenLesson}
          onSelectDeadline={(d) => setSelectedDeadline(d)}
          onOpenRoadmap={onOpenRoadmap}
          scheduleByDate={scheduleByDate}
          scheduleLoading={scheduleLoading}
          scheduleError={scheduleError}
          onEnsureDateRange={onEnsureDateRange}
          activeGroup={activeGroup}
          onChangeActiveGroup={onChangeActiveGroup}
          calendarMode={calendarMode}
          onChangeCalendarMode={onChangeCalendarMode}
          deadlinePeriod={deadlinePeriod}
          onChangeDeadlinePeriod={onChangeDeadlinePeriod}
          periodDays={normalizedPeriodDays}
          events={events}
          periodDeadlines={periodDeadlines}
          calendarDeadlines={calendarDeadlines}
          undatedCount={undatedCount}
          deadlinesLoading={deadlinesLoading}
          deadlinesError={deadlinesError}
          onRetryDeadlines={onRetryDeadlines}
          deadlinesCache={deadlinesCache}
          studentSummary={studentSummary}
          syncingSdo={syncingSdo}
          sdoError={sdoError}
          lastSyncResult={lastSyncResult}
          onSyncSdo={onSyncSdo}
          onOpenSdoAuth={onOpenSdoAuth}
        />

        <DeadlineDetailModal
          deadline={selectedDeadline}
          onClose={() => setSelectedDeadline(null)}
        />
      </>
    );
  }

  const selectDateAndSyncMonth = (nextIso: string) => {
    onSelectDate(nextIso);
    const [ny, nm] = nextIso.split('-').map(Number);
    if (ny && nm) {
      setViewYear(ny);
      setViewMonth(nm - 1);
    }
  };

  const handleShiftDay = (delta: number) => {
    selectDateAndSyncMonth(addDaysIso(selectedDate, delta));
  };

  const desktopDayLabel = (() => {
    const dt = new Date(`${selectedDate}T12:00:00+03:00`);
    if (Number.isNaN(dt.getTime())) return formatRuDate(selectedDate);
    const raw = new Intl.DateTimeFormat('ru-RU', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'Europe/Moscow',
    }).format(dt);
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  })();

  // ==========================================================================
  // DESKTOP VISITING LOGS (> 1095px)
  // ==========================================================================
  return (
    <>
      <div className="pulse-card">
        <div className="pulse-card-accent-bar" />

        <div className="pulse-card-header" style={{ flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <h1 className="pulse-page-title">Журнал студента</h1>
            <span className="lesson-pair-pill">{activeGroup}</span>
            {scheduleSource && (
              <span className="schedule-source-badge" title="Источник данных расписания">
                {scheduleSource === 'live'
                  ? 'МИРЭА live'
                  : scheduleSource === 'cache'
                    ? 'МИРЭА кэш'
                    : scheduleSource}
              </span>
            )}
          </div>

          <div className="pulse-header-actions" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="pulse-btn" onClick={onOpenScanner}>
              <ScanOutlined />
              <span>Сканер QR-кода</span>
            </button>
            <button
              type="button"
              className="pulse-btn pulse-btn-icon"
              aria-label="expand-alt"
              title={isExpanded ? 'Свернуть' : 'Расширить интерфейс'}
              onClick={onToggleExpand}
            >
              <ExpandAltOutlined />
            </button>
            <button
              type="button"
              className="pulse-btn"
              aria-expanded={desktopCalendarOpen}
              aria-controls="desktop-calendar"
              aria-label={desktopCalendarOpen ? 'Скрыть календарь' : 'Открыть календарь'}
              onClick={() => setDesktopCalendarOpen(open => !open)}
            >
              <CalendarOutlined />
              {desktopCalendarOpen ? 'Скрыть календарь' : 'Календарь'}
            </button>
          </div>
        </div>

        {showEventStrip && <EventStrip go={go} />}
        <div className={desktopCalendarOpen ? "visiting-grid" : "visiting-grid calendar-closed"}>
          {/* Left column: Calendar */}
          <div id="desktop-calendar" className="calendar-panel" hidden={!desktopCalendarOpen}>
            <div className="calendar-topbar">
              <div className="calendar-month-nav">
                <button
                  type="button"
                  className="calendar-arrow-btn"
                  aria-label="Предыдущий месяц"
                  onClick={handlePrevMonth}
                >
                  <LeftOutlined />
                </button>
                <h5 className="calendar-month-label">
                  {MONTHS_RU[viewMonth]} {viewYear}
                </h5>
                <button
                  type="button"
                  className="calendar-arrow-btn"
                  aria-label="Следующий месяц"
                  onClick={handleNextMonth}
                >
                  <RightOutlined />
                </button>
              </div>

              <span className="calendar-week-label">{studyWeek} неделя</span>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {selectedDate !== todayIso && (
                  <button
                    type="button"
                    className="calendar-arrow-btn"
                    title="Вернуться на сегодня"
                    aria-label="Вернуться на сегодня"
                    onClick={() => {
                      onSelectDate(todayIso);
                      const [ty, tm] = todayIso.split('-').map(Number);
                      setViewYear(ty);
                      setViewMonth(tm - 1);
                    }}
                  >
                    <HistoryOutlined />
                  </button>
                )}
                <h5 className="calendar-date-label">{formatRuDate(selectedDate)}</h5>
              </div>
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
                      setViewYear(cy);
                      setViewMonth(cm - 1);
                    }}
                  >
                    <span className="calendar-day-num">{cell.dayNum}</span>
                    {renderCellDots(cell.dateIso)}
                  </button>
                );
              })}
            </div>

            {/* Compact legend */}
            <div className="calendar-legend">
              {calendarMode === 'schedule_and_deadlines' && (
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
                Дедлайн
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
          </div>

          {/* Right column: Day Navigation + Day Deadlines + Day Schedule */}
          <div className="schedule-list">
            <div className="desktop-day-nav" aria-label="Навигация по дням">
              <button
                type="button"
                className="desktop-day-current"
                onClick={() => setDesktopCalendarOpen((open) => !open)}
                title={desktopCalendarOpen ? 'Скрыть календарь' : 'Открыть календарь'}
              >
                <span className="desktop-day-title">{desktopDayLabel}</span>
                <span className="desktop-day-week-pill">{studyWeek} неделя</span>
              </button>

              <div className="desktop-day-segmented" role="group" aria-label="Переключение дня">
                <button
                  type="button"
                  className="desktop-day-seg-btn is-arrow"
                  aria-label="Предыдущий день"
                  title="Предыдущий день"
                  data-testid="desktop-prev-day"
                  onClick={() => handleShiftDay(-1)}
                >
                  <LeftOutlined />
                </button>
                <button
                  type="button"
                  className="desktop-day-seg-btn is-today"
                  disabled={selectedDate === todayIso}
                  data-testid="desktop-today-btn"
                  onClick={() => selectDateAndSyncMonth(todayIso)}
                >
                  Сегодня
                </button>
                <button
                  type="button"
                  className="desktop-day-seg-btn is-arrow"
                  aria-label="Следующий день"
                  title="Следующий день"
                  data-testid="desktop-next-day"
                  onClick={() => handleShiftDay(1)}
                >
                  <RightOutlined />
                </button>
              </div>
            </div>
            {events.deadlines(selectedDate)}
            {renderDayFeed()}
          </div>
        </div>

        {/* Smart Deadlines Block with Today / 7d / 30d + SDO Sync */}
        {showDeadlinesBlock && renderDeadlinesBlock()}
        <Board weekly />
      </div>

      <DeadlineDetailModal
        deadline={selectedDeadline}
        onClose={() => setSelectedDeadline(null)}
      />
    </>
  );
};
