import React, { useMemo, useRef, useState } from 'react';
import {
  ExpandAltOutlined,
  HistoryOutlined,
  LeftOutlined,
  RightOutlined,
  ScanOutlined,
} from '@ant-design/icons';
import { DOT_COLOR_BY_TYPE } from '../data/pulseData';
import { AttendanceStatus, LessonItem, LessonType } from '../types';

interface VisitingLogsViewProps {
  isMobile?: boolean;
  selectedDate: string;
  onSelectDate: (dateIso: string) => void;
  onOpenLesson: (lessonId: string) => void;
  onOpenScanner: () => void;
  scheduleByDate: Record<string, LessonItem[]>;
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

function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysIso(dateIso: string, delta: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return toIsoDate(dt);
}

export function getWeekDaysForIso(dateIso: string): { dateIso: string; dayNum: number }[] {
  const [y, m, d] = dateIso.split('-').map(Number);
  const target = new Date(y, m - 1, d);
  const dow = (target.getDay() + 6) % 7; // Monday = 0
  const monday = new Date(y, m - 1, d - dow);
  const out: { dateIso: string; dayNum: number }[] = [];
  for (let i = 0; i < 7; i++) {
    const cur = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    out.push({ dateIso: toIsoDate(cur), dayNum: cur.getDate() });
  }
  return out;
}

export function formatRuDate(dateIso: string): string {
  const [y, m, d] = dateIso.split('-');
  return `${d}.${m}.${y}`;
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function getStudyWeekNumber(dateIso: string): number {
  const [y, m, d] = dateIso.split('-').map(Number);
  const target = new Date(y, m - 1, d);
  const sept1Year = m >= 9 ? y : y - 1;
  const sept1 = new Date(sept1Year, 8, 1);
  const sept1Day = (sept1.getDay() + 6) % 7;
  const week1Monday = new Date(sept1);
  week1Monday.setDate(sept1.getDate() - sept1Day);
  const diffDays = Math.floor((target.getTime() - week1Monday.getTime()) / 86400000);
  return Math.max(1, Math.floor(diffDays / 7) + 1);
}

export function getTypeClass(type: LessonType): string {
  if (type === 'ПР') return 'is-pr';
  if (type === 'ЛК') return 'is-lk';
  if (type === 'ЛАБ') return 'is-lab';
  return 'is-dop';
}

export function getAttendanceView(status: AttendanceStatus): { cls: string; label: string } {
  if (status === 'present') return { cls: 'is-present', label: '+' };
  if (status === 'absent') return { cls: 'is-absent', label: 'Н' };
  return { cls: 'is-none', label: '•' };
}

export const VisitingLogsView: React.FC<VisitingLogsViewProps> = ({
  isMobile = false,
  selectedDate,
  onSelectDate,
  onOpenLesson,
  onOpenScanner,
  scheduleByDate,
  isExpanded,
  onToggleExpand,
}) => {
  const initialParts = selectedDate.split('-').map(Number);
  const [viewYear, setViewYear] = useState(initialParts[0] || 2026);
  const [viewMonth, setViewMonth] = useState((initialParts[1] || 12) - 1);
  const [mobileMonthModalOpen, setMobileMonthModalOpen] = useState(false);

  const touchStartX = useRef<number | null>(null);
  const weekTouchStartX = useRef<number | null>(null);

  const todayIso = '2026-12-14';

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const startOffset = (firstOfMonth.getDay() + 6) % 7;
    const gridStart = new Date(viewYear, viewMonth, 1 - startOffset);

    const cells: { dateIso: string; dayNum: number; isOutside: boolean }[] = [];
    for (let i = 0; i < 42; i++) {
      const cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      cells.push({
        dateIso: toIsoDate(cellDate),
        dayNum: cellDate.getDate(),
        isOutside: cellDate.getMonth() !== viewMonth,
      });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const weekDays = useMemo(() => getWeekDaysForIso(selectedDate), [selectedDate]);
  const selectedParts = selectedDate.split('-').map(Number);
  const selectedMonthLabel = `${MONTHS_RU[(selectedParts[1] || 12) - 1]} ${selectedParts[0] || 2026}`;

  const selectedLessons = scheduleByDate[selectedDate] || [];
  const studyWeek = getStudyWeekNumber(selectedDate);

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

  const renderLessonsList = () => {
    if (selectedLessons.length === 0) {
      return <div className="empty-day-card">Занятий на {formatRuDate(selectedDate)} нет</div>;
    }
    return selectedLessons.map((lesson, idx) => {
      const att = getAttendanceView(lesson.attendance);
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

          <a
            href={`/lessons/visiting-logs/${lesson.id}`}
            className="lesson-card"
            onClick={(e) => {
              e.preventDefault();
              onOpenLesson(lesson.id);
            }}
          >
            <div className="lesson-card-top">
              <div className="lesson-badges">
                <span className={`lesson-type-pill ${getTypeClass(lesson.type)}`}>
                  {lesson.type}
                </span>
                <span className={`attendance-circle ${att.cls}`}>{att.label}</span>
                <span className="lesson-pair-pill">{lesson.pairNumber} пара</span>
              </div>
              <span className="lesson-time">
                {lesson.timeStart} - {lesson.timeEnd}
              </span>
            </div>

            <h5 className="lesson-title">{lesson.subject}</h5>
            <div className="lesson-divider" />

            <div className="lesson-footer">
              <span className="lesson-room">{lesson.room}</span>
              <span className="lesson-teacher">{lesson.teacher}</span>
            </div>
          </a>
        </React.Fragment>
      );
    });
  };

  // ==========================================================================
  // MOBILE VISITING LOGS (< 1095px) — Horizontal Week Strip + Month Modal
  // ==========================================================================
  if (isMobile) {
    return (
      <>
        <div className="m-visiting-wrap">
          {/* Top Mobile Header + Rounded Bottom Week Strip Card */}
          <div className="m-week-header-card">
            <div className="m-page-header">
              <h1 className="m-page-title">Журнал студента</h1>
              {selectedDate !== todayIso && (
                <button
                  type="button"
                  className="m-today-btn"
                  aria-label="Вернуться на сегодня"
                  title="Вернуться на сегодня"
                  onClick={() => onSelectDate(todayIso)}
                >
                  <HistoryOutlined />
                </button>
              )}
            </div>

            <div className="m-week-topbar">
              <button
                type="button"
                className="calendar-arrow-btn"
                aria-label="Предыдущая неделя"
                onClick={() => onSelectDate(addDaysIso(selectedDate, -7))}
              >
                <LeftOutlined />
              </button>

              <button
                type="button"
                className="m-open-calendar-trigger"
                aria-label="Открыть календарь"
                onClick={() => {
                  const [cy, cm] = selectedDate.split('-').map(Number);
                  setViewYear(cy);
                  setViewMonth(cm - 1);
                  setMobileMonthModalOpen(true);
                }}
              >
                {selectedMonthLabel} &nbsp;-&nbsp; {studyWeek} неделя
              </button>

              <button
                type="button"
                className="calendar-arrow-btn"
                aria-label="Следующая неделя"
                onClick={() => onSelectDate(addDaysIso(selectedDate, 7))}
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
                const dx = (e.changedTouches[0]?.clientX ?? weekTouchStartX.current) - weekTouchStartX.current;
                weekTouchStartX.current = null;
                if (Math.abs(dx) > 45) {
                  onSelectDate(addDaysIso(selectedDate, dx < 0 ? 7 : -7));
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
                  const lessons = scheduleByDate[wd.dateIso] || [];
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
                      <span className="calendar-dots">
                        {lessons.map((l) => (
                          <span
                            key={l.id}
                            className="calendar-dot"
                            style={{ backgroundColor: DOT_COLOR_BY_TYPE[l.type] }}
                          />
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Swipeable Day Lesson Cards */}
          <div
            className="m-lessons-feed"
            onTouchStart={(e) => {
              touchStartX.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              if (touchStartX.current === null) return;
              const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current;
              touchStartX.current = null;
              if (Math.abs(dx) > 50) {
                onSelectDate(addDaysIso(selectedDate, dx < 0 ? 1 : -1));
              }
            }}
          >
            <div className="schedule-list">{renderLessonsList()}</div>
          </div>
        </div>

        {/* Full Month Calendar Modal (opens on tapping "Декабрь 2026 - 15 неделя") */}
        {mobileMonthModalOpen && (
          <div
            className="m-calendar-modal-backdrop"
            onClick={() => setMobileMonthModalOpen(false)}
            role="dialog"
            aria-modal="true"
          >
            <div className="m-calendar-modal" onClick={(e) => e.stopPropagation()}>
              <div className="m-calendar-modal-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button
                    type="button"
                    className="m-cal-nav-box"
                    aria-label="Предыдущий месяц"
                    onClick={handlePrevMonth}
                  >
                    <LeftOutlined />
                  </button>
                  <span className="m-cal-modal-month">
                    {MONTHS_RU[viewMonth]} {viewYear}
                  </span>
                  <button
                    type="button"
                    className="calendar-arrow-btn"
                    aria-label="Следующий месяц"
                    onClick={handleNextMonth}
                  >
                    <RightOutlined />
                  </button>
                </div>

                <span className="m-cal-modal-date">{formatRuDate(selectedDate)}</span>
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
                  const lessons = scheduleByDate[cell.dateIso] || [];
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
                        setMobileMonthModalOpen(false);
                      }}
                    >
                      <span className="calendar-day-num">{cell.dayNum}</span>
                      <span className="calendar-dots">
                        {lessons.map((l) => (
                          <span
                            key={l.id}
                            className="calendar-dot"
                            style={{ backgroundColor: DOT_COLOR_BY_TYPE[l.type] }}
                          />
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  // ==========================================================================
  // DESKTOP VISITING LOGS (> 1095px)
  // ==========================================================================
  return (
    <div className="pulse-card">
      <div className="pulse-card-accent-bar" />

      <div className="pulse-card-header">
        <h1 className="pulse-page-title">Журнал студента</h1>

        <div className="pulse-header-actions">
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
        </div>
      </div>

      <div className="visiting-grid">
        {/* Left column: Calendar */}
        <div className="calendar-panel">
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

            <h5 className="calendar-date-label">{formatRuDate(selectedDate)}</h5>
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
              const lessons = scheduleByDate[cell.dateIso] || [];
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
                  <span className="calendar-dots">
                    {lessons.map((l) => (
                      <span
                        key={l.id}
                        className="calendar-dot"
                        style={{ backgroundColor: DOT_COLOR_BY_TYPE[l.type] }}
                      />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right column: Schedule */}
        <div className="schedule-list">{renderLessonsList()}</div>
      </div>
    </div>
  );
};
