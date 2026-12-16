import React, { useMemo, useState } from 'react';
import {
  ArrowLeftOutlined,
  BarChartOutlined,
  BookOutlined,
  CheckOutlined,
  CloseOutlined,
  CrownOutlined,
  DownOutlined,
  ExportOutlined,
  LockOutlined,
  NodeIndexOutlined,
  OrderedListOutlined,
  ReadOutlined,
  RightOutlined,
  SyncOutlined,
  TeamOutlined,
  UpOutlined,
} from '@ant-design/icons';
import { GROUP_ROSTER_DEMO } from '../data/pulseData';
import { AttendanceStatus, LessonItem, User } from '../types';
import { formatRuDate } from '../utils/dateFormat';
import { getTypeClass } from './VisitingLogsView';
import { getAttendanceView } from '../utils/attendance';

interface LessonDetailViewProps {
  isMobile?: boolean;
  isQueueSubpage?: boolean;
  user: User | null;
  dateIso: string;
  lesson: LessonItem;
  scheduleByDate: Record<string, LessonItem[]>;
  onBack: () => void;
  onOpenQueueSubpage?: () => void;
  onOpenGroupSchedule: () => void;
  onOpenRoomOnMap: (campusId: string, room: string) => void;
  onUpdateMyAttendance: (dateIso: string, lessonId: string, next: AttendanceStatus) => void;
  onOpenRoadmap?: (subject: string) => void;
}

export const LessonDetailView: React.FC<LessonDetailViewProps> = ({
  isMobile = false,
  isQueueSubpage = false,
  user,
  dateIso,
  lesson,
  scheduleByDate,
  onBack,
  onOpenQueueSubpage,
  onOpenGroupSchedule,
  onOpenRoomOnMap,
  onUpdateMyAttendance,
  onOpenRoadmap,
}) => {
  const [canMarkGroup, setCanMarkGroup] = useState(false);
  const [infoExpanded, setInfoExpanded] = useState(true);
  const [rosterExpanded, setRosterExpanded] = useState(true);
  const [queueOpen, setQueueOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [queueList, setQueueList] = useState<string[]>([
    'Студент Демо-1',
    'Студент Демо-2',
  ]);

  const roster = useMemo(() => {
    return GROUP_ROSTER_DEMO.map((st, idx) => {
      if (idx === 0 && user) {
        return {
          ...st,
          name: user.displayName,
          email: user.email || st.email,
          isStarosta: user.role === 'starosta',
        };
      }
      return st;
    });
  }, [user]);

  const [rosterMarks, setRosterMarks] = useState<Record<string, AttendanceStatus>>(() => {
    const initial: Record<string, AttendanceStatus> = {};
    GROUP_ROSTER_DEMO.forEach((st, idx) => {
      if (st.num === 1 || st.isStarosta) {
        initial[st.id] = lesson.attendance === 'none' ? 'present' : lesson.attendance;
      } else {
        initial[st.id] = idx % 2 === 0 ? 'present' : 'absent';
      }
    });
    return initial;
  });

  const markedCount = Object.values(rosterMarks).filter((s) => s === 'present').length;
  const att = getAttendanceView(lesson.attendance, {
    ...lesson,
    dateIso: lesson.dateIso || dateIso,
  });
  const myName = user?.displayName || 'Гость (Демо)';
  const inQueue = queueList.includes(myName);

  const stats = useMemo(() => {
    let present = 0;
    let absent = 0;
    for (const dayLessons of Object.values(scheduleByDate)) {
      for (const l of dayLessons) {
        if (l.attendance === 'present') present += 1;
        if (l.attendance === 'absent') absent += 1;
      }
    }
    const total = present + absent;
    const pct = total > 0 ? Math.round((present / total) * 100) : 0;
    return { present, absent, total, pct };
  }, [scheduleByDate]);

  const handleToggleStudent = (studentId: string, isStarosta?: boolean) => {
    if (!canMarkGroup) return;
    setRosterMarks((prev) => {
      const cur = prev[studentId] || 'none';
      const next: AttendanceStatus = cur === 'present' ? 'absent' : cur === 'absent' ? 'none' : 'present';
      if (studentId === 'st-1' || isStarosta) {
        onUpdateMyAttendance(dateIso, lesson.id, next);
      }
      return { ...prev, [studentId]: next };
    });
  };

  const handleMarkAll = () => {
    if (!canMarkGroup) return;
    const allPresent = Object.values(rosterMarks).every((s) => s === 'present');
    const nextStatus: AttendanceStatus = allPresent ? 'absent' : 'present';
    const updated: Record<string, AttendanceStatus> = {};
    for (const st of roster) {
      updated[st.id] = nextStatus;
    }
    setRosterMarks(updated);
    onUpdateMyAttendance(dateIso, lesson.id, nextStatus);
  };

  const handleToggleQueue = () => {
    setQueueList((prev) =>
      prev.includes(myName) ? prev.filter((name) => name !== myName) : [...prev, myName]
    );
  };

  if (isQueueSubpage) {
    return (
      <div className={isMobile ? 'm-page-pad' : 'pulse-card'}>
        <div className="m-subpage-header">
          <button type="button" className="pulse-back-icon-btn" onClick={onBack} aria-label="Назад">
            <ArrowLeftOutlined />
          </button>
          <h1 className={isMobile ? 'm-page-title' : 'pulse-page-title'}>Очередь</h1>
        </div>

        <div className="m-queue-alert-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span>Попросите преподавателя создать очередь для занятия</span>
            <RightOutlined style={{ fontSize: 12, opacity: 0.7 }} />
          </div>
        </div>

        <div className="detail-panel" style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <strong>Запись на защиту ({queueList.length})</strong>
            <button type="button" className="pulse-btn pulse-btn-primary" onClick={handleToggleQueue}>
              {inQueue ? 'Выйти из очереди' : 'Записаться'}
            </button>
          </div>
          {queueList.map((name, idx) => (
            <div key={name} className="detail-row">
              <span>
                <span className="roster-num">{idx + 1}.</span> {name}
              </span>
              {name === myName && <span className="nfc-status-pill">Вы</span>}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (isMobile) {
    return (
      <>
        <div className="m-page-pad">
          <div className="m-subpage-header">
            <button type="button" className="pulse-back-icon-btn" onClick={onBack} aria-label="Назад">
              <ArrowLeftOutlined />
            </button>
            <h1 className="m-page-title">{lesson.subject}</h1>
          </div>

          <div className="m-collapse-card">
            <button
              type="button"
              className="m-collapse-head"
              onClick={() => setInfoExpanded((v) => !v)}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <ReadOutlined style={{ color: 'var(--ant-color-text-secondary)' }} />
                <span>Информация о занятии</span>
              </span>
              {infoExpanded ? <UpOutlined style={{ fontSize: 12 }} /> : <DownOutlined style={{ fontSize: 12 }} />}
            </button>

            {infoExpanded && (
              <div className="m-collapse-body">
                <div className="m-info-stack">
                  <div className="m-info-field">
                    <span className="m-info-label">Тип</span>
                    <div>
                      <span className={`lesson-type-pill ${getTypeClass(lesson.type)}`}>
                        {lesson.type}
                      </span>
                    </div>
                  </div>

                  <div className="m-info-field">
                    <span className="m-info-label">Дата</span>
                    <div className="m-info-val">
                      {dateIso.replace(/-/g, '.')} {lesson.timeStart} - {lesson.timeEnd}
                    </div>
                  </div>

                  <div className="m-info-field">
                    <span className="m-info-label">Группа</span>
                    <div>
                      <button type="button" className="m-navy-chip" onClick={onOpenGroupSchedule}>
                        {lesson.groupName}
                      </button>
                    </div>
                  </div>

                  <div className="m-info-field">
                    <span className="m-info-label">Аудитория</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <button
                        type="button"
                        className="m-navy-chip"
                        onClick={() => onOpenRoomOnMap(lesson.campusId, lesson.room)}
                      >
                        {lesson.room}
                      </button>
                      <span style={{ fontSize: 13, color: 'var(--ant-color-text-secondary)' }}>
                        {lesson.campusId === 'sg22' ? 'С-20' : 'В-78'}
                      </span>
                    </div>
                  </div>

                  <div className="m-info-field">
                    <span className="m-info-label">Преподаватель</span>
                    <div>
                      <button type="button" className="m-navy-chip" onClick={onOpenGroupSchedule}>
                        {lesson.teacher || 'Не указан'}
                      </button>
                    </div>
                  </div>

                  <div className="m-info-field">
                    <span className="m-info-label">Статус</span>
                    <div>
                      <span className={`attendance-circle ${att.cls}`}>{att.label}</span>
                    </div>
                  </div>
                </div>

                <a
                  href={lesson.sdoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="m-sdo-btn"
                >
                  <BookOutlined />
                  <span>Курс в СДО</span>
                </a>
              </div>
            )}
          </div>

          {onOpenRoadmap && (
            <button
              type="button"
              className="m-standalone-queue-btn m-standalone-roadmap-btn"
              data-testid="lesson-roadmap-btn"
              onClick={() => onOpenRoadmap(lesson.subject)}
            >
              <NodeIndexOutlined />
              <span>Путь сдач по предмету</span>
            </button>
          )}

          <button
            type="button"
            className="m-standalone-queue-btn"
            onClick={() => onOpenQueueSubpage?.()}
          >
            <OrderedListOutlined />
            <span>Очередь</span>
          </button>

          <div className="m-section-card">
            <div className="m-section-card-title">Отметка посещений</div>
            <div className="m-section-card-sub">
              Включите режим, чтобы отмечать посещение одногруппников на занятии.
            </div>

            <div className="m-resp-block">
              <div className="m-info-label">
                <LockOutlined /> Ответственный
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
                <span style={{ fontWeight: 600, fontSize: 14 }}>{myName}</span>
                <span className="nfc-status-pill">Вы</span>
              </div>
            </div>

            <div className="m-resp-block" style={{ marginBottom: 14 }}>
              <div className="m-info-label">Запрос доступа</div>
              <div style={{ fontSize: 14, marginTop: 2 }}>Нет</div>
            </div>

            <button
              type="button"
              className={`m-full-action-btn ${canMarkGroup ? 'is-active' : ''}`}
              onClick={() => setCanMarkGroup((v) => !v)}
            >
              <SyncOutlined />
              <span>{canMarkGroup ? 'Завершить отметку' : 'Включить отметку'}</span>
            </button>
          </div>

          <div className="m-section-card" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="m-roster-head">
              <span style={{ fontWeight: 600 }}>{lesson.groupName}</span>
              <span style={{ fontSize: 13, color: 'var(--ant-color-text-secondary)' }}>
                Отмечено <span style={{ color: 'var(--ant-color-primary)', fontWeight: 600 }}>{markedCount}</span> из{' '}
                {roster.length}
              </span>
            </div>

            <div style={{ padding: '12px 14px' }}>
              <div className="m-roster-actions">
                <button
                  type="button"
                  className="pulse-btn"
                  style={{ flex: 1 }}
                  onClick={handleMarkAll}
                  disabled={!canMarkGroup}
                >
                  <span className="attendance-circle is-present" style={{ width: 18, height: 18, fontSize: 12 }}>
                    ＋
                  </span>
                  <span>→</span>
                  <span className="attendance-circle is-absent" style={{ width: 18, height: 18, fontSize: 11 }}>
                    Н
                  </span>
                </button>
                <button
                  type="button"
                  className="pulse-btn"
                  style={{ flex: 1.4 }}
                  onClick={() => setStatsOpen(true)}
                >
                  Статистика журнала
                </button>
              </div>

              {!canMarkGroup && (
                <div className="m-roster-alert">
                  Чтобы отмечать одногруппников, нажмите <strong>Включить отметку</strong> выше.
                </div>
              )}

              <div className="m-student-cells">
                {roster.map((st) => {
                  const status = rosterMarks[st.id] || 'none';
                  const label = status === 'present' ? '＋' : 'Н';
                  return (
                    <div key={st.id} className="m-student-cell">
                      <div className="m-student-fio">
                        <span>{st.name}</span>
                        {st.isStarosta && (
                          <span className="m-crown-badge" title="Староста">
                            <CrownOutlined />
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
                        <button
                          type="button"
                          className={`m-mark-pill ${
                            status === 'present'
                              ? 'is-present'
                              : status === 'absent'
                                ? 'is-absent'
                                : ''
                          }`}
                          disabled={!canMarkGroup}
                          onClick={() => handleToggleStudent(st.id, st.isStarosta)}
                        >
                          {label}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {statsOpen && (
          <div
            className="pulse-modal-backdrop"
            onClick={() => setStatsOpen(false)}
            role="dialog"
            aria-modal="true"
          >
            <div className="pulse-modal" onClick={(e) => e.stopPropagation()}>
              <div className="pulse-modal-header">
                <h3 className="pulse-modal-title">Статистика журнала</h3>
                <button
                  type="button"
                  className="pulse-btn pulse-btn-icon"
                  onClick={() => setStatsOpen(false)}
                  aria-label="Закрыть"
                >
                  <CloseOutlined />
                </button>
              </div>
              <div className="detail-rows">
                <div className="detail-row">
                  <span className="detail-label">Посещено занятий (+)</span>
                  <span className="detail-value" style={{ color: 'var(--pulse-success-text)', fontWeight: 600 }}>
                    {stats.present}
                  </span>
                </div>
                <div className="detail-row">
                  <span className="detail-label">Пропущено занятий (Н)</span>
                  <span className="detail-value" style={{ color: 'var(--pulse-danger-text)', fontWeight: 600 }}>
                    {stats.absent}
                  </span>
                </div>
                <div className="detail-row">
                  <span className="detail-label">Итоговая посещаемость</span>
                  <span className="detail-value" style={{ fontWeight: 600 }}>
                    {stats.pct}% ({stats.present} из {stats.total})
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <div className="pulse-card">
        <div className="pulse-card-header" style={{ marginBottom: 20, flexWrap: 'wrap' }}>
          <h1 className="pulse-page-title">{lesson.subject}</h1>
          <div className="pulse-header-actions">
            {onOpenRoadmap && (
              <button
                type="button"
                className="pulse-btn lesson-roadmap-header-btn"
                data-testid="lesson-roadmap-btn"
                onClick={() => onOpenRoadmap(lesson.subject)}
              >
                <NodeIndexOutlined />
                <span>Путь сдач</span>
              </button>
            )}
            <button type="button" className="pulse-btn" onClick={() => setQueueOpen((v) => !v)}>
              <OrderedListOutlined />
              <span>Очередь ({queueList.length})</span>
            </button>
            <button type="button" className="pulse-btn" onClick={onBack}>
              Назад к журналу
            </button>
          </div>
        </div>

        <div className="detail-two-col">
          <div className="detail-panel">
            <h2 className="detail-section-title">Информация о занятии</h2>

            <div className="detail-rows">
              <div className="detail-row">
                <span className="detail-label">Тип</span>
                <span className={`lesson-type-pill ${getTypeClass(lesson.type)}`}>{lesson.type}</span>
              </div>

              <div className="detail-row">
                <span className="detail-label">Дата</span>
                <span className="detail-value">
                  {formatRuDate(dateIso)}, {lesson.timeStart} – {lesson.timeEnd} ({lesson.pairNumber} пара)
                </span>
              </div>

              <div className="detail-row">
                <span className="detail-label">Группа</span>
                <button type="button" className="detail-link-btn" onClick={onOpenGroupSchedule}>
                  {lesson.groupName}
                </button>
              </div>

              <div className="detail-row">
                <span className="detail-label">Аудитория</span>
                <button
                  type="button"
                  className="detail-link-btn"
                  onClick={() => onOpenRoomOnMap(lesson.campusId, lesson.room)}
                >
                  {lesson.room}
                </button>
              </div>

              <div className="detail-row">
                <span className="detail-label">Преподаватель</span>
                <span className="detail-value">{lesson.teacher || 'Не указан'}</span>
              </div>

              <div className="detail-row">
                <span className="detail-label">Статус</span>
                <span className={`attendance-circle ${att.cls}`}>{att.label}</span>
              </div>

              <div className="detail-row">
                <span className="detail-label">Курс в СДО</span>
                <a
                  href={lesson.sdoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="detail-link-btn"
                >
                  Открыть в СДО <ExportOutlined style={{ fontSize: 12 }} />
                </a>
              </div>
            </div>

            {queueOpen && (
              <div className="detail-subbox">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <strong>Очередь на защиту / ответ</strong>
                  <button type="button" className="pulse-btn" onClick={handleToggleQueue}>
                    {inQueue ? 'Выйти из очереди' : 'Записаться'}
                  </button>
                </div>
                <div style={{ color: 'var(--ant-color-text-secondary)', fontSize: 13 }}>
                  {queueList.map((name, idx) => (
                    <div key={name} style={{ marginBottom: 4 }}>
                      {idx + 1}. {name}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="detail-panel">
            <div className="detail-panel-head">
              <h2 className="detail-section-title" style={{ margin: 0 }}>
                Посещение
              </h2>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`pulse-btn ${canMarkGroup ? 'is-selected-btn' : ''}`}
                  onClick={() => setCanMarkGroup((v) => !v)}
                >
                  <TeamOutlined />
                  <span>{canMarkGroup ? 'Завершить отметку' : 'Включить отметку'}</span>
                </button>
                <button type="button" className="pulse-btn" onClick={() => setStatsOpen(true)}>
                  <BarChartOutlined />
                  <span>Статистика журнала</span>
                </button>
              </div>
            </div>

            <div className="roster-summary-bar">
              <button
                type="button"
                className="roster-collapse-btn"
                onClick={() => setRosterExpanded((v) => !v)}
              >
                <span>
                  {lesson.groupName} · Отмечено {markedCount} из {roster.length}
                </span>
                {rosterExpanded ? <UpOutlined /> : <DownOutlined />}
              </button>

              {canMarkGroup && (
                <button type="button" className="pulse-btn" onClick={handleMarkAll}>
                  <CheckOutlined />
                  <span>Отметить всех</span>
                </button>
              )}
            </div>

            {rosterExpanded && (
              <div className="roster-list">
                {roster.map((st) => {
                  const status = rosterMarks[st.id] || 'none';
                  const stAtt = getAttendanceView(status);
                  return (
                    <div key={st.id} className="roster-row">
                      <span className="roster-name">
                        <span className="roster-num">{st.num}.</span> {st.name}
                      </span>
                      <button
                        type="button"
                        className={`attendance-circle ${stAtt.cls}`}
                        disabled={!canMarkGroup}
                        title={
                          canMarkGroup
                            ? 'Переключить статус (+ / Н / —)'
                            : 'Включите режим отметки, чтобы менять статусы'
                        }
                        style={!canMarkGroup ? { cursor: 'default', opacity: 0.9 } : undefined}
                        onClick={() => handleToggleStudent(st.id, st.isStarosta)}
                      >
                        {stAtt.label}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {statsOpen && (
        <div
          className="pulse-modal-backdrop"
          onClick={() => setStatsOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div className="pulse-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pulse-modal-header">
              <h3 className="pulse-modal-title">Статистика журнала</h3>
              <button
                type="button"
                className="pulse-btn pulse-btn-icon"
                onClick={() => setStatsOpen(false)}
                aria-label="Закрыть"
              >
                <CloseOutlined />
              </button>
            </div>
            <div className="detail-rows">
              <div className="detail-row">
                <span className="detail-label">Посещено занятий (+)</span>
                <span className="detail-value" style={{ color: 'var(--pulse-success-text)', fontWeight: 600 }}>
                  {stats.present}
                </span>
              </div>
              <div className="detail-row">
                <span className="detail-label">Пропущено занятий (Н)</span>
                <span className="detail-value" style={{ color: 'var(--pulse-danger-text)', fontWeight: 600 }}>
                  {stats.absent}
                </span>
              </div>
              <div className="detail-row">
                <span className="detail-label">Итоговая посещаемость</span>
                <span className="detail-value" style={{ fontWeight: 600 }}>
                  {stats.pct}% ({stats.present} из {stats.total})
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
