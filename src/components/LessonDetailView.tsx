import React, { useMemo, useState } from 'react';
import {
  BarChartOutlined,
  CheckOutlined,
  CloseOutlined,
  DownOutlined,
  ExportOutlined,
  OrderedListOutlined,
  TeamOutlined,
  UpOutlined,
} from '@ant-design/icons';
import { GROUP_ROSTER_DEMO } from '../data/pulseData';
import { AttendanceStatus, LessonItem } from '../types';
import { formatRuDate, getAttendanceView, getTypeClass } from './VisitingLogsView';

interface LessonDetailViewProps {
  dateIso: string;
  lesson: LessonItem;
  scheduleByDate: Record<string, LessonItem[]>;
  onBack: () => void;
  onOpenGroupSchedule: () => void;
  onOpenRoomOnMap: (campusId: string, room: string) => void;
  onUpdateMyAttendance: (dateIso: string, lessonId: string, next: AttendanceStatus) => void;
}

export const LessonDetailView: React.FC<LessonDetailViewProps> = ({
  dateIso,
  lesson,
  scheduleByDate,
  onBack,
  onOpenGroupSchedule,
  onOpenRoomOnMap,
  onUpdateMyAttendance,
}) => {
  const [canMarkGroup, setCanMarkGroup] = useState(false);
  const [rosterExpanded, setRosterExpanded] = useState(true);
  const [queueOpen, setQueueOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [queueList, setQueueList] = useState<string[]>([
    'Студент группы №04',
    'Студент группы №11',
  ]);
  const [rosterMarks, setRosterMarks] = useState<Record<string, AttendanceStatus>>(() => {
    const initial: Record<string, AttendanceStatus> = {};
    for (const st of GROUP_ROSTER_DEMO) {
      initial[st.id] = st.num === 1 ? lesson.attendance : 'none';
    }
    return initial;
  });

  const markedCount = Object.values(rosterMarks).filter((s) => s === 'present').length;
  const att = getAttendanceView(lesson.attendance);
  const inQueue = queueList.includes('Студент А. Б. (Демо)');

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

  const handleToggleStudent = (studentId: string) => {
    if (!canMarkGroup) return;
    setRosterMarks((prev) => {
      const cur = prev[studentId] || 'none';
      const next: AttendanceStatus = cur === 'present' ? 'absent' : cur === 'absent' ? 'none' : 'present';
      if (studentId === 'st-1') {
        onUpdateMyAttendance(dateIso, lesson.id, next);
      }
      return { ...prev, [studentId]: next };
    });
  };

  const handleMarkAll = () => {
    if (!canMarkGroup) return;
    const updated: Record<string, AttendanceStatus> = {};
    for (const st of GROUP_ROSTER_DEMO) {
      updated[st.id] = 'present';
    }
    setRosterMarks(updated);
    onUpdateMyAttendance(dateIso, lesson.id, 'present');
  };

  const handleToggleQueue = () => {
    setQueueList((prev) =>
      prev.includes('Студент А. Б. (Демо)')
        ? prev.filter((name) => name !== 'Студент А. Б. (Демо)')
        : [...prev, 'Студент А. Б. (Демо)']
    );
  };

  return (
    <>
      <div className="pulse-card">
        <div className="pulse-card-header" style={{ marginBottom: 20, flexWrap: 'wrap' }}>
          <h1 className="pulse-page-title">{lesson.subject}</h1>
          <div className="pulse-header-actions">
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
          {/* Left: Информация о занятии */}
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
                <span className="detail-value">{lesson.teacher}</span>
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
                <div style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13 }}>
                  {queueList.map((name, idx) => (
                    <div key={name} style={{ marginBottom: 4 }}>
                      {idx + 1}. {name}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right: Посещение */}
          <div className="detail-panel">
            <div className="detail-panel-head">
              <h2 className="detail-section-title" style={{ margin: 0 }}>
                Посещение
              </h2>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="pulse-btn"
                  style={
                    canMarkGroup
                      ? { borderColor: '#1668dc', backgroundColor: 'rgba(22,104,220,0.2)', color: '#fff' }
                      : undefined
                  }
                  onClick={() => setCanMarkGroup((v) => !v)}
                >
                  <TeamOutlined />
                  <span>{canMarkGroup ? 'Режим отметки включён' : 'Могу отметить группу'}</span>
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
                  {lesson.groupName} — Отмечено {markedCount} из {GROUP_ROSTER_DEMO.length}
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
                {GROUP_ROSTER_DEMO.map((st) => {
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
                            ? 'Нажмите, чтобы переключить статус (+ / Н / —)'
                            : 'Включите «Могу отметить группу» для редактирования'
                        }
                        style={!canMarkGroup ? { cursor: 'default', opacity: 0.9 } : undefined}
                        onClick={() => handleToggleStudent(st.id)}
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
                <span className="detail-value" style={{ color: '#49aa19', fontWeight: 600 }}>
                  {stats.present}
                </span>
              </div>
              <div className="detail-row">
                <span className="detail-label">Пропущено занятий (Н)</span>
                <span className="detail-value" style={{ color: '#dc4446', fontWeight: 600 }}>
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
