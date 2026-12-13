import React, { useMemo, useState } from 'react';
import {
  ArrowLeftOutlined,
  CalendarOutlined,
  CloseOutlined,
  EyeOutlined,
  FileTextOutlined,
  LeftOutlined,
  MoreOutlined,
  RightOutlined,
  SwapOutlined,
  TeamOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import { LessonItem, SavedScheduleItem } from '../types';
import { addDaysIso, getStudyWeekNumber, getWeekDaysForIso } from './VisitingLogsView';

interface ScheduleCompareViewProps {
  isMobile?: boolean;
  onBack?: () => void;
  scheduleByDate?: Record<string, LessonItem[]>;
  savedSchedules?: SavedScheduleItem[];
}

const COMPARE_SLOTS = [
  { day: 'Пн', pair: '1 пара (09:00)', a: 'Компьютерный дизайн (ПР)', b: 'Свободно' },
  { day: 'Пн', pair: '3 пара (12:40)', a: 'Свободно', b: 'Свободно' },
  { day: 'Ср', pair: '1 пара (09:00)', a: 'Инструменты девопс (ПР)', b: 'Инструменты девопс (ПР)' },
  { day: 'Ср', pair: '5 пара (16:20)', a: 'Свободно', b: 'Свободно' },
  { day: 'Чт', pair: '1 пара (09:00)', a: 'СПО (ПР)', b: 'Программирование корпоративных систем (ПР)' },
  { day: 'Сб', pair: '3 пара (12:40)', a: 'Фреймворки (ПР)', b: 'Свободно' },
];

const OPTIONS = ['ЭФБО-13-24', 'ЭФБО-17-24', 'Гиматдинов Д. М.'];
const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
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

const HOURS = ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'];

export const ScheduleCompareView: React.FC<ScheduleCompareViewProps> = ({
  isMobile = false,
  onBack,
  scheduleByDate = {},
  savedSchedules = [],
}) => {
  const [leftGroup, setLeftGroup] = useState(OPTIONS[0]);
  const [rightGroup, setRightGroup] = useState(OPTIONS[1]);

  // Mobile single-day timeline + bottom drawer state
  const [mobileDate, setMobileDate] = useState('2026-12-16');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerQuery, setDrawerQuery] = useState('');
  const [activeGroups, setActiveGroups] = useState<string[]>(['ЭФБО-13-24']);

  const weekDays = useMemo(() => getWeekDaysForIso(mobileDate), [mobileDate]);
  const studyWeek = getStudyWeekNumber(mobileDate);
  const parts = mobileDate.split('-').map(Number);
  const monthLabel = `${MONTHS_RU[(parts[1] || 12) - 1]} ${parts[0] || 2026}`;
  const dayLessons = scheduleByDate[mobileDate] || [];
  const todayIso = '2026-12-14';

  // ==========================================================================
  // MOBILE SCHEDULE COMPARISON (< 1095px) — Week Strip + Timeline + Drawer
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
                  <span className="m-counter-badge is-blue">{activeGroups.length}</span>
                </button>
                <button
                  type="button"
                  className="pulse-btn pulse-btn-icon"
                  style={{ position: 'relative' }}
                  aria-label="Действия страницы"
                  onClick={() => setDrawerOpen(true)}
                >
                  <MoreOutlined />
                  {savedSchedules.length > 0 && (
                    <span className="m-counter-badge is-red">{savedSchedules.length}</span>
                  )}
                </button>
              </div>
            </div>

            <div className="m-week-topbar">
              <button
                type="button"
                className="calendar-arrow-btn"
                aria-label="Предыдущая неделя"
                onClick={() => setMobileDate(addDaysIso(mobileDate, -7))}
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
                onClick={() => setMobileDate(addDaysIso(mobileDate, 7))}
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
                  const has = (scheduleByDate[wd.dateIso] || []).length > 0;
                  const isSel = wd.dateIso === mobileDate;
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
                      onClick={() => setMobileDate(wd.dateIso)}
                    >
                      <span className="calendar-day-num">{wd.dayNum}</span>
                      <span className="calendar-dots">
                        {has && (
                          <span
                            className="calendar-dot"
                            style={{ backgroundColor: '#1668dc' }}
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Group Header Pills */}
          <div style={{ display: 'flex', justifyContent: 'center', gap: 8, padding: '12px 16px 4px', flexWrap: 'wrap' }}>
            {activeGroups.map((grp) => (
              <span key={grp} className="m-timeline-group-pill">
                <TeamOutlined />
                <span>{grp}</span>
              </span>
            ))}
          </div>

          {/* Hourly Vertical Timeline */}
          <div className="m-timeline-wrap">
            <div className="m-timeline-hours">
              {HOURS.map((h) => (
                <div key={h} className="m-timeline-hour">
                  {h}
                </div>
              ))}
            </div>

            <div className="m-timeline-events">
              {dayLessons.length === 0 ? (
                <div className="empty-day-card" style={{ marginTop: 12 }}>
                  Свободный день — занятий нет
                </div>
              ) : (
                dayLessons.map((l) => (
                  <div key={l.id} className="m-timeline-block">
                    <div className="m-timeline-block-meta">
                      {l.type} | {l.timeStart} - {l.timeEnd}
                    </div>
                    <div className="m-timeline-block-title">{l.subject}</div>
                    <div className="m-timeline-block-sub">
                      {l.room} · {l.teacher}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Bottom Drawer: Выбранные расписания */}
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
                <h3 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Выбранные расписания</h3>
              </div>

              <div style={{ padding: 16 }}>
                <input
                  type="text"
                  className="pulse-input"
                  style={{ height: 40, marginBottom: 14 }}
                  placeholder="Введите номер группы, аудиторию или ФИО..."
                  value={drawerQuery}
                  onChange={(e) => setDrawerQuery(e.target.value)}
                />

                {OPTIONS.filter(
                  (o) => !drawerQuery.trim() || o.toLowerCase().includes(drawerQuery.trim().toLowerCase())
                ).map((opt) => {
                  const selected = activeGroups.includes(opt);
                  return (
                    <div
                      key={opt}
                      className={`m-selected-sched-row ${selected ? 'is-selected' : ''}`}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
                        <TeamOutlined />
                        <span>{opt}</span>
                      </span>

                      <div className="m-sched-segmented">
                        <button type="button" className="m-seg-icon" title="Изменения">
                          <FileTextOutlined />
                        </button>
                        <button type="button" className="m-seg-icon" title="Календарь">
                          <CalendarOutlined />
                        </button>
                        <button
                          type="button"
                          className="m-seg-icon"
                          title={selected ? 'Скрыть' : 'Показать'}
                          onClick={() =>
                            setActiveGroups((prev) =>
                              prev.includes(opt)
                                ? prev.length > 1
                                  ? prev.filter((x) => x !== opt)
                                  : prev
                                : [...prev, opt]
                            )
                          }
                        >
                          <EyeOutlined style={{ opacity: selected ? 1 : 0.35 }} />
                        </button>
                        {selected && activeGroups.length > 1 && (
                          <button
                            type="button"
                            className="m-seg-icon"
                            title="Убрать"
                            onClick={() =>
                              setActiveGroups((prev) => prev.filter((x) => x !== opt))
                            }
                          >
                            <CloseOutlined />
                          </button>
                        )}
                      </div>
                    </div>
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
  // DESKTOP SCHEDULE COMPARISON (> 1095px)
  // ==========================================================================
  return (
    <div className="pulse-card">
      <div className="pulse-card-header" style={{ flexWrap: 'wrap' }}>
        <h1 className="pulse-page-title">Сравнение расписаний</h1>
        <div className="pulse-header-actions" style={{ flexWrap: 'wrap' }}>
          <select
            className="pulse-select"
            value={leftGroup}
            onChange={(e) => setLeftGroup(e.target.value)}
          >
            {OPTIONS.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
          <SwapOutlined style={{ color: 'var(--ant-color-text-tertiary)' }} />
          <select
            className="pulse-select"
            value={rightGroup}
            onChange={(e) => setRightGroup(e.target.value)}
          >
            {OPTIONS.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table className="pulse-table">
          <thead>
            <tr>
              <th>День / Пара</th>
              <th>{leftGroup}</th>
              <th>{rightGroup}</th>
              <th>Статус</th>
            </tr>
          </thead>
          <tbody>
            {COMPARE_SLOTS.map((slot) => {
              const bothFree = slot.a === 'Свободно' && slot.b === 'Свободно';
              return (
                <tr key={`${slot.day}-${slot.pair}`}>
                  <td>
                    <strong>{slot.day}</strong> · {slot.pair}
                  </td>
                  <td>{slot.a}</td>
                  <td>{slot.b}</td>
                  <td>
                    {bothFree ? (
                      <span className="lesson-type-pill is-pr" style={{ backgroundColor: '#49aa19' }}>
                        Общее окно
                      </span>
                    ) : (
                      <span className="lesson-pair-pill">Занято</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
