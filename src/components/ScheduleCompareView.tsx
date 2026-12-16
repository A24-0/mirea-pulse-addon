import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftOutlined,
  CheckCircleOutlined,
  CloseOutlined,
  LeftOutlined,
  LoadingOutlined,
  MoreOutlined,
  PlusOutlined,
  RightOutlined,
  SearchOutlined,
  TeamOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import { ApiError, compareSchedule, searchSchedule } from '../api/client';
import {
  FreeSlot,
  LessonItem,
  SavedSchedule,
  ScheduleCompareResult,
  ScheduleTarget,
} from '../types';
import { addDaysIso, formatRuDate, getTodayMskIso } from '../utils/dateFormat';
import { getCanonicalScheduleTarget } from '../utils/scheduleTarget';
import { getStudyWeekNumber, getWeekDaysForIso } from './VisitingLogsView';

interface CompareTargetItem {
  query: string;
  label: string;
}

function buildCompareTargetFromTitle(
  title: string,
  savedSchedules: SavedSchedule[]
): CompareTargetItem {
  const clean = title.trim();
  const saved = savedSchedules.find(
    (s) => s.targetTitle.toLowerCase() === clean.toLowerCase()
  );
  if (saved) {
    return {
      query: getCanonicalScheduleTarget(saved) || saved.targetTitle,
      label: saved.targetTitle,
    };
  }
  return { query: clean, label: clean };
}

function buildCompareTargetFromSearch(target: ScheduleTarget): CompareTargetItem {
  return {
    query: getCanonicalScheduleTarget(target) || target.targetTitle,
    label: target.targetTitle,
  };
}

interface ScheduleCompareViewProps {
  isMobile?: boolean;
  onBack?: () => void;
  activeGroup: string;
  savedSchedules?: SavedSchedule[];
}

const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const WEEKDAY_SHORT = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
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
const HOURS = ['09:00', '10:40', '12:40', '14:20', '16:20', '18:00'];

function formatShortDay(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const wd = WEEKDAY_SHORT[dt.getUTCDay()];
  return `${wd} ${formatRuDate(dateIso).slice(0, 5)}`;
}

export const ScheduleCompareView: React.FC<ScheduleCompareViewProps> = ({
  isMobile = false,
  onBack,
  activeGroup,
  savedSchedules = [],
}) => {
  const todayIso = getTodayMskIso();
  const [selectedDate, setSelectedDate] = useState(todayIso);

  const initialTargets = useMemo<CompareTargetItem[]>(() => {
    const firstTitle = activeGroup || 'ЭФБО-13-24';
    const first = buildCompareTargetFromTitle(firstTitle, savedSchedules);
    const otherSaved = savedSchedules.find(
      (s) => s.targetTitle.toLowerCase() !== first.label.toLowerCase()
    );
    const second = otherSaved
      ? {
          query: getCanonicalScheduleTarget(otherSaved) || otherSaved.targetTitle,
          label: otherSaved.targetTitle,
        }
      : buildCompareTargetFromTitle(
          first.label === 'ЭФБО-17-24' ? 'ЭФБО-13-24' : 'ЭФБО-17-24',
          savedSchedules
        );
    return [first, second];
  }, [activeGroup, savedSchedules]);

  const [targets, setTargets] = useState<CompareTargetItem[]>(initialTargets);
  const [compareData, setCompareData] = useState<ScheduleCompareResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [onlyCommonFree, setOnlyCommonFree] = useState(false);

  // Target search picker state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ScheduleTarget[]>([]);
  const [searching, setSearching] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const weekDays = useMemo(() => getWeekDaysForIso(selectedDate), [selectedDate]);
  const weekFrom = weekDays[0]?.dateIso || selectedDate;
  const weekTo = weekDays[6]?.dateIso || addDaysIso(selectedDate, 6);
  const studyWeek = getStudyWeekNumber(selectedDate);
  const parts = selectedDate.split('-').map(Number);
  const monthLabel = `${MONTHS_RU[(parts[1] || 12) - 1]} ${parts[0] || 2026}`;

  // Ensure activeGroup stays seeded if targets are empty
  useEffect(() => {
    if (targets.length === 0 && activeGroup) {
      setTargets([buildCompareTargetFromTitle(activeGroup, savedSchedules)]);
    }
  }, [activeGroup, savedSchedules, targets.length]);

  // Fetch comparison whenever targets or week changes
  useEffect(() => {
    if (targets.length === 0) {
      setCompareData(null);
      return;
    }
    const controller = new AbortController();
    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await compareSchedule({
          targets: targets.map((t) => t.query),
          from: weekFrom,
          to: weekTo,
          signal: controller.signal,
        });
        setCompareData(res);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof ApiError ? err.message : 'Не удалось сравнить расписания');
      } finally {
        setLoading(false);
      }
    };
    run();
    return () => controller.abort();
  }, [targets, weekFrom, weekTo]);

  // Debounced search for adding targets
  useEffect(() => {
    if (!searchOpen && !drawerOpen) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await searchSchedule(searchQuery.trim(), 'all', controller.signal);
        setSearchResults(res.items || []);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      } finally {
        setSearching(false);
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, searchOpen, drawerOpen]);

  const handleAddTarget = (target: ScheduleTarget) => {
    const next = buildCompareTargetFromSearch(target);
    if (!next.query) return;
    setTargets((prev) => {
      if (
        prev.some(
          (t) =>
            t.query.toLowerCase() === next.query.toLowerCase() ||
            t.label.toLowerCase() === next.label.toLowerCase()
        )
      ) {
        return prev;
      }
      if (prev.length >= 6) return prev;
      return [...prev, next];
    });
    setSearchQuery('');
    setSearchOpen(false);
  };

  const handleRemoveTarget = (query: string) => {
    setTargets((prev) => (prev.length <= 1 ? prev : prev.filter((t) => t.query !== query)));
  };

  const schedules = compareData?.schedules || [];
  const commonFreeSlots = compareData?.commonFreeSlots || [];

  const comparedColumns = useMemo(() => {
    return schedules.map((sc, idx) => {
      const scCanonical = getCanonicalScheduleTarget(sc.target).toLowerCase();
      const scTitleLower = sc.target.targetTitle.toLowerCase();
      const matchedTarget =
        targets.find(
          (t) =>
            t.query.toLowerCase() === scCanonical ||
            t.query.toLowerCase() === scTitleLower ||
            t.label.toLowerCase() === scTitleLower
        ) || targets[idx];
      const key = matchedTarget?.query || scCanonical || `${idx}:${sc.target.targetTitle}`;
      const label = matchedTarget?.label || sc.target.targetTitle;
      return {
        key,
        label,
        schedule: sc,
      };
    });
  }, [schedules, targets]);

  const commonFreeKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const s of commonFreeSlots) {
      set.add(`${s.dateIso}#${s.pairNumber}`);
    }
    return set;
  }, [commonFreeSlots]);

  // Build unified desktop rows for the selected week (pairs 1..6 across Mon-Sat)
  const comparisonRows = useMemo(() => {
    const out: {
      key: string;
      dateIso: string;
      pairNumber: number;
      timeStart: string;
      timeEnd: string;
      isCommonFree: boolean;
      lessonsByTarget: Record<string, LessonItem[]>;
    }[] = [];

    for (const wd of weekDays) {
      // Skip Sunday unless lessons exist
      const anySundayLesson = schedules.some(
        (sc) => (sc.lessonsByDate?.[wd.dateIso] || []).length > 0
      );
      const [wy, wm, wday] = wd.dateIso.split('-').map(Number);
      const dt = new Date(Date.UTC(wy, (wm || 1) - 1, wday || 1));
      if (dt.getUTCDay() === 0 && !anySundayLesson) continue;

      for (let pair = 1; pair <= 6; pair++) {
        const key = `${wd.dateIso}#${pair}`;
        const isCommonFree = commonFreeKeySet.has(key);
        const lessonsByTarget: Record<string, LessonItem[]> = {};
        let hasAnyLesson = false;

        for (const col of comparedColumns) {
          const dayItems = (col.schedule.lessonsByDate?.[wd.dateIso] || []).filter(
            (l) => l.pairNumber === pair
          );
          if (dayItems.length > 0) hasAnyLesson = true;
          lessonsByTarget[col.key] = dayItems;
        }

        if (onlyCommonFree && !isCommonFree) continue;
        if (!onlyCommonFree && !hasAnyLesson && !isCommonFree) continue;

        const freeMatch = commonFreeSlots.find(
          (f) => f.dateIso === wd.dateIso && f.pairNumber === pair
        );
        const sampleLesson = comparedColumns
          .flatMap((col) => lessonsByTarget[col.key] || [])
          .find(Boolean);

        out.push({
          key,
          dateIso: wd.dateIso,
          pairNumber: pair,
          timeStart: freeMatch?.timeStart || sampleLesson?.timeStart || HOURS[pair - 1] || '',
          timeEnd: freeMatch?.timeEnd || sampleLesson?.timeEnd || '',
          isCommonFree,
          lessonsByTarget,
        });
      }
    }
    return out;
  }, [weekDays, schedules, comparedColumns, commonFreeKeySet, commonFreeSlots, onlyCommonFree]);

  // Mobile selected day lessons across all compared schedules + common free slots
  const mobileDayLessons = useMemo(() => {
    const out: { targetKey: string; targetLabel: string; lesson: LessonItem }[] = [];
    for (const col of comparedColumns) {
      for (const l of col.schedule.lessonsByDate?.[selectedDate] || []) {
        out.push({ targetKey: col.key, targetLabel: col.label, lesson: l });
      }
    }
    out.sort((a, b) => a.lesson.pairNumber - b.lesson.pairNumber);
    return out;
  }, [comparedColumns, selectedDate]);

  const mobileDayFreeSlots: FreeSlot[] = useMemo(
    () => commonFreeSlots.filter((s) => s.dateIso === selectedDate),
    [commonFreeSlots, selectedDate]
  );

  // ==========================================================================
  // MOBILE SCHEDULE COMPARISON (< 1095px)
  // ==========================================================================
  if (isMobile) {
    return (
      <>
        <div className="m-visiting-wrap">
          <div className="m-week-header-card">
            <div className="m-page-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {onBack && (
                  <button
                    type="button"
                    className="pulse-back-icon-btn"
                    onClick={onBack}
                    aria-label="Назад"
                  >
                    <ArrowLeftOutlined />
                  </button>
                )}
                <h1 className="m-page-title">Сравнение расписаний</h1>
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="pulse-btn pulse-btn-icon"
                  style={{ position: 'relative' }}
                  aria-label="Выбранные расписания"
                  onClick={() => setDrawerOpen(true)}
                >
                  <UnorderedListOutlined />
                  <span className="m-counter-badge is-blue">{targets.length}</span>
                </button>
                <button
                  type="button"
                  className="pulse-btn pulse-btn-icon"
                  style={{ position: 'relative' }}
                  aria-label="Добавить расписание"
                  onClick={() => setDrawerOpen(true)}
                >
                  <MoreOutlined />
                  {mobileDayFreeSlots.length > 0 && (
                    <span className="m-counter-badge is-blue" style={{ backgroundColor: 'var(--pulse-success-fill)' }}>
                      {mobileDayFreeSlots.length}
                    </span>
                  )}
                </button>
              </div>
            </div>

            <div className="m-week-topbar">
              <button
                type="button"
                className="calendar-arrow-btn"
                aria-label="Предыдущая неделя"
                onClick={() => setSelectedDate(addDaysIso(selectedDate, -7))}
              >
                <LeftOutlined />
              </button>
              <span className="m-open-calendar-trigger" style={{ cursor: 'default' }}>
                {monthLabel} &nbsp;-&nbsp; {studyWeek} неделя
              </span>
              <button
                type="button"
                className="calendar-arrow-btn"
                aria-label="Следующая неделя"
                onClick={() => setSelectedDate(addDaysIso(selectedDate, 7))}
              >
                <RightOutlined />
              </button>
            </div>

            <div className="m-week-strip">
              <div className="calendar-weekdays">
                {WEEKDAYS.map((d) => (
                  <div key={d} className="calendar-weekday">
                    {d}
                  </div>
                ))}
              </div>
              <div className="m-week-days-row">
                {weekDays.map((wd) => {
                  const hasLesson = schedules.some(
                    (sc) => (sc.lessonsByDate?.[wd.dateIso] || []).length > 0
                  );
                  const hasFree = commonFreeSlots.some((f) => f.dateIso === wd.dateIso);
                  const isSel = wd.dateIso === selectedDate;
                  const isTod = wd.dateIso === todayIso;
                  return (
                    <button
                      key={wd.dateIso}
                      type="button"
                      className={[
                        'calendar-day-cell',
                        isSel ? 'is-selected' : '',
                        isTod ? 'is-today' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => setSelectedDate(wd.dateIso)}
                    >
                      <span className="calendar-day-num">{wd.dayNum}</span>
                      <span className="calendar-dots">
                        {hasLesson && (
                          <span className="calendar-dot" style={{ backgroundColor: '#1668dc' }} />
                        )}
                        {hasFree && (
                          <span className="calendar-dot" style={{ backgroundColor: '#49aa19' }} />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              gap: 8,
              padding: '12px 16px 4px',
              flexWrap: 'wrap',
            }}
          >
            {targets.map((t) => (
              <span key={t.query} className="m-timeline-group-pill">
                <TeamOutlined />
                <span>{t.label}</span>
              </span>
            ))}
          </div>

          {error && (
            <div className="pulse-alert-error" style={{ margin: '10px 16px 0' }}>
              {error}
            </div>
          )}

          {loading ? (
            <div className="empty-day-card" style={{ margin: 16 }}>
              <LoadingOutlined style={{ marginRight: 8 }} />
              Загрузка сравнения расписаний...
            </div>
          ) : (
            <div className="m-timeline-wrap">
              <div className="m-timeline-hours">
                {HOURS.map((h) => (
                  <div key={h} className="m-timeline-hour">
                    {h}
                  </div>
                ))}
              </div>

              <div className="m-timeline-events">
                {mobileDayFreeSlots.length > 0 && (
                  <div className="compare-free-card">
                    <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>
                      <CheckCircleOutlined style={{ marginRight: 6, color: 'var(--pulse-success-text)' }} />
                      Общие свободные окна ({mobileDayFreeSlots.length})
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {mobileDayFreeSlots.map((slot) => (
                        <span
                          key={`${slot.dateIso}-${slot.pairNumber}`}
                          className="compare-free-chip"
                        >
                          {slot.pairNumber} пара ({slot.timeStart}–{slot.timeEnd})
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {mobileDayLessons.length === 0 ? (
                  <div className="empty-day-card" style={{ marginTop: 4 }}>
                    Занятий на {formatRuDate(selectedDate)} у выбранных расписаний нет
                  </div>
                ) : (
                  mobileDayLessons.map(({ targetKey, targetLabel, lesson }) => (
                    <div key={`${targetKey}-${lesson.id}`} className="m-timeline-block">
                      <div className="m-timeline-block-meta">
                        <strong>{targetLabel}</strong> · {lesson.type} · {lesson.timeStart} -{' '}
                        {lesson.timeEnd}
                      </div>
                      <div className="m-timeline-block-title">{lesson.subject}</div>
                      <div className="m-timeline-block-sub">
                        {lesson.room}
                        {lesson.teacher ? ` · ${lesson.teacher}` : ''}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Drawer: Выбранные расписания + живой поиск */}
        {drawerOpen && (
          <div
            className="pulse-modal-backdrop"
            style={{ alignItems: 'flex-end', padding: 0 }}
            onClick={() => setDrawerOpen(false)}
          >
            <div className="m-bottom-drawer" onClick={(e) => e.stopPropagation()}>
              <div className="m-bottom-drawer-head">
                <button
                  type="button"
                  className="pmap-card-icon-btn"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Закрыть"
                >
                  <CloseOutlined />
                </button>
                <h3 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>
                  Выбранные расписания ({targets.length})
                </h3>
              </div>

              <div style={{ padding: 16, maxHeight: '70vh', overflowY: 'auto' }}>
                <div style={{ marginBottom: 12 }}>
                  {targets.map((t) => (
                    <div key={t.query} className="m-selected-sched-row is-selected">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
                        <TeamOutlined />
                        <span>{t.label}</span>
                      </span>
                      {targets.length > 1 && (
                        <button
                          type="button"
                          className="m-seg-icon"
                          style={{ borderRadius: 6, border: '1px solid var(--ant-color-border)' }}
                          title="Убрать"
                          onClick={() => handleRemoveTarget(t.query)}
                        >
                          <CloseOutlined />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="group-search-input-wrap" style={{ marginBottom: 10 }}>
                  <SearchOutlined className="group-search-icon" />
                  <input
                    type="text"
                    className="pulse-input"
                    style={{ height: 40, paddingLeft: 34 }}
                    placeholder="Найти группу, преподавателя или аудиторию..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>

                {searching ? (
                  <div className="group-picker-status">
                    <LoadingOutlined style={{ marginRight: 8 }} />
                    Поиск...
                  </div>
                ) : (
                  searchResults
                    .filter((sr) => {
                      const candQuery = getCanonicalScheduleTarget(sr).toLowerCase();
                      const candLabel = sr.targetTitle.toLowerCase();
                      return !targets.some(
                        (t) => t.query.toLowerCase() === candQuery || t.label.toLowerCase() === candLabel
                      );
                    })
                    .slice(0, 10)
                    .map((sr) => (
                      <button
                        key={`${sr.id}-${sr.targetTitle}`}
                        type="button"
                        className="m-selected-sched-row"
                        style={{ width: '100%', background: 'transparent', textAlign: 'left' }}
                        onClick={() => handleAddTarget(sr)}
                      >
                        <span>
                          <div style={{ fontWeight: 500 }}>{sr.targetTitle}</div>
                          {sr.fullTitle && sr.fullTitle !== sr.targetTitle && (
                            <div style={{ fontSize: 12, color: 'var(--ant-color-text-tertiary)' }}>
                              {sr.fullTitle}
                            </div>
                          )}
                        </span>
                        <PlusOutlined style={{ color: 'var(--ant-color-primary)' }} />
                      </button>
                    ))
                )}
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  // ==========================================================================
  // DESKTOP SCHEDULE COMPARISON (> 1095px)
  // ==========================================================================
  return (
    <div className="pulse-card">
      <div className="pulse-card-header" style={{ flexWrap: 'wrap', marginBottom: 16 }}>
        <div>
          <h1 className="pulse-page-title">Сравнение расписаний</h1>
          <div style={{ fontSize: 13, color: 'var(--ant-color-text-tertiary)', marginTop: 4 }}>
            Неделя {studyWeek} ({formatRuDate(weekFrom)} – {formatRuDate(weekTo)}) · Общих свободных окон:{' '}
            <strong>{commonFreeSlots.length}</strong>
          </div>
        </div>

        <div className="pulse-header-actions" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            className="pulse-btn"
            onClick={() => setSelectedDate(addDaysIso(selectedDate, -7))}
          >
            <LeftOutlined />
            <span>Пред. неделя</span>
          </button>
          <button
            type="button"
            className="pulse-btn"
            onClick={() => setSelectedDate(todayIso)}
          >
            Текущая
          </button>
          <button
            type="button"
            className="pulse-btn"
            onClick={() => setSelectedDate(addDaysIso(selectedDate, 7))}
          >
            <span>След. неделя</span>
            <RightOutlined />
          </button>
        </div>
      </div>

      {/* Target chips + live search */}
      <div className="compare-toolbar">
        <div className="compare-target-chips">
          {targets.map((t) => (
            <span key={t.query} className="compare-target-chip">
              <TeamOutlined style={{ color: 'var(--ant-color-primary)' }} />
              <span>{t.label}</span>
              {targets.length > 1 && (
                <button
                  type="button"
                  className="compare-chip-remove"
                  aria-label={`Удалить ${t.label}`}
                  onClick={() => handleRemoveTarget(t.query)}
                >
                  <CloseOutlined style={{ fontSize: 10 }} />
                </button>
              )}
            </span>
          ))}
        </div>

        <div className="compare-search-wrap">
          <div className="group-search-input-wrap">
            <SearchOutlined className="group-search-icon" />
            <input
              type="text"
              className="pulse-input"
              style={{ paddingLeft: 34 }}
              placeholder="Добавить группу / преподавателя..."
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!searchOpen) setSearchOpen(true);
              }}
            />
          </div>

          {searchOpen && (
            <div className="search-dropdown" style={{ top: 36, maxHeight: 260, overflowY: 'auto' }}>
              {searching ? (
                <div className="group-picker-status">
                  <LoadingOutlined style={{ marginRight: 8 }} />
                  Поиск...
                </div>
              ) : searchResults.length === 0 ? (
                <div className="group-picker-status">Ничего не найдено</div>
              ) : (
                searchResults
                  .filter((sr) => {
                    const candQuery = getCanonicalScheduleTarget(sr).toLowerCase();
                    const candLabel = sr.targetTitle.toLowerCase();
                    return !targets.some(
                      (t) => t.query.toLowerCase() === candQuery || t.label.toLowerCase() === candLabel
                    );
                  })
                  .map((sr) => (
                    <button
                      key={`${sr.id}-${sr.targetTitle}`}
                      type="button"
                      className="search-dropdown-item"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleAddTarget(sr);
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 500 }}>{sr.targetTitle}</div>
                        {sr.fullTitle && sr.fullTitle !== sr.targetTitle && (
                          <div style={{ fontSize: 12, color: 'var(--ant-color-text-tertiary)' }}>
                            {sr.fullTitle}
                          </div>
                        )}
                      </div>
                      <PlusOutlined style={{ color: 'var(--ant-color-primary)' }} />
                    </button>
                  ))
              )}
            </div>
          )}
        </div>

        <label className="compare-free-toggle">
          <input
            type="checkbox"
            checked={onlyCommonFree}
            onChange={(e) => setOnlyCommonFree(e.target.checked)}
          />
          <span>Только общие свободные окна</span>
        </label>
      </div>

      {/* Common free slots quick bar */}
      {commonFreeSlots.length > 0 && (
        <div className="compare-free-summary">
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
            <CheckCircleOutlined style={{ color: 'var(--pulse-success-text)', marginRight: 6 }} />
            Ближайшие общие окна ({commonFreeSlots.length})
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {commonFreeSlots.slice(0, 12).map((slot) => (
              <span key={`${slot.dateIso}-${slot.pairNumber}`} className="compare-free-chip">
                {formatShortDay(slot.dateIso)} · {slot.pairNumber} пара ({slot.timeStart})
              </span>
            ))}
            {commonFreeSlots.length > 12 && (
              <span className="lesson-pair-pill">+{commonFreeSlots.length - 12} ещё</span>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="pulse-alert-error" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}

      {loading ? (
        <div className="empty-day-card">
          <LoadingOutlined style={{ marginRight: 8 }} />
          Загрузка расписаний МИРЭА для сравнения...
        </div>
      ) : comparisonRows.length === 0 ? (
        <div className="empty-day-card">
          На выбранной неделе нет {onlyCommonFree ? 'общих свободных окон' : 'слотов для отображения'}.
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="pulse-table">
            <thead>
              <tr>
                <th>Дата / Пара</th>
                {comparedColumns.map((col) => (
                  <th key={col.key}>{col.label}</th>
                ))}
                <th>Статус</th>
              </tr>
            </thead>
            <tbody>
              {comparisonRows.map((row) => (
                <tr key={row.key}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <strong>{formatShortDay(row.dateIso)}</strong> · {row.pairNumber} пара (
                    {row.timeStart})
                  </td>
                  {comparedColumns.map((col) => {
                    const list = row.lessonsByTarget[col.key] || [];
                    return (
                      <td key={col.key}>
                        {list.length === 0 ? (
                          <span style={{ color: 'var(--ant-color-text-tertiary)' }}>Свободно</span>
                        ) : (
                          list.map((l) => (
                            <div key={l.id} style={{ marginBottom: 2 }}>
                              <strong>{l.subject}</strong>{' '}
                              <span style={{ color: 'var(--ant-color-text-tertiary)', fontSize: 12 }}>
                                ({l.type}
                                {l.room ? `, ${l.room}` : ''})
                              </span>
                            </div>
                          ))
                        )}
                      </td>
                    );
                  })}
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {row.isCommonFree ? (
                      <span className="lesson-type-pill is-pr" style={{ backgroundColor: 'var(--pulse-success-fill)' }}>
                        Общее окно
                      </span>
                    ) : (
                      <span className="lesson-pair-pill">Занято</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
