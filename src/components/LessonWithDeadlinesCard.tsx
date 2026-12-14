import React, { useState } from 'react';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  DownOutlined,
  ExclamationCircleOutlined,
  NodeIndexOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { AlignedDeadline, AttendanceStatus, LessonItem, LessonType } from '../types';
import { formatMskTime } from '../utils/dateFormat';
import {
  AttachedDeadlineTone,
  formatDeadlinePoints,
  getAttachedDeadlineTone,
} from '../utils/lessonDeadlines';

export interface LessonWithDeadlinesCardProps {
  lesson: LessonItem;
  attachedDeadlines?: AlignedDeadline[];
  onOpenLesson: (lessonId: string) => void;
  onSelectDeadline: (deadline: AlignedDeadline) => void;
  onOpenRoadmap?: (subject: string) => void;
}

function getTypeClass(type: LessonType): string {
  if (type === 'ПР') return 'is-pr';
  if (type === 'ЛК') return 'is-lk';
  if (type === 'ЛАБ') return 'is-lab';
  return 'is-dop';
}

function getAttendanceView(status: AttendanceStatus): { cls: string; label: string } {
  if (status === 'present') return { cls: 'is-present', label: '+' };
  if (status === 'absent') return { cls: 'is-absent', label: 'Н' };
  return { cls: 'is-none', label: '•' };
}

function getDeadlineStatusMeta(status: AlignedDeadline['status']): {
  label: string;
  cls: string;
  icon: React.ReactNode;
} {
  switch (status) {
    case 'submitted':
      return {
        label: 'Сдано',
        cls: 'is-submitted',
        icon: <CheckCircleOutlined />,
      };
    case 'overdue':
      return {
        label: 'Просрочено',
        cls: 'is-overdue',
        icon: <ExclamationCircleOutlined />,
      };
    default:
      return {
        label: 'Предстоит',
        cls: 'is-upcoming',
        icon: <ClockCircleOutlined />,
      };
  }
}

function getToggleLabel(tone: AttachedDeadlineTone, count: number): string {
  if (tone === 'overdue') return `Просрочено к паре · ${count}`;
  if (tone === 'submitted') return `Сдано на паре · ${count}`;
  return `Сдать на паре · ${count}`;
}

export const LessonWithDeadlinesCard: React.FC<LessonWithDeadlinesCardProps> = ({
  lesson,
  attachedDeadlines = [],
  onOpenLesson,
  onSelectDeadline,
  onOpenRoadmap,
}) => {
  const [expanded, setExpanded] = useState(false);

  const att = getAttendanceView(lesson.attendance);
  const hasDeadlines = attachedDeadlines.length > 0;
  const tone = hasDeadlines ? getAttachedDeadlineTone(attachedDeadlines) : null;

  const lessonBodyContent = (
    <>
      <a
        className="lesson-card-top lesson-card-body-link"
        href={`/lessons/visiting-logs/${lesson.id}`}
        onClick={(event) => {
          event.preventDefault();
          onOpenLesson(lesson.id);
        }}
      >
        <div className="lesson-badges">
          <span className={`lesson-type-pill ${getTypeClass(lesson.type)}`}>{lesson.type}</span>
          <span className={`attendance-circle ${att.cls}`}>{att.label}</span>
          <span className="lesson-pair-pill">{lesson.pairNumber} пара</span>
        </div>
        <span className="lesson-time">
          {lesson.timeStart} - {lesson.timeEnd}
        </span>
      </a>

      <h5 className="lesson-title">
        {onOpenRoadmap ? (
          <button
            type="button"
            className="lesson-subject-roadmap"
            onClick={() => onOpenRoadmap(lesson.subject)}
          >
            {lesson.subject}
          </button>
        ) : (
          lesson.subject
        )}
      </h5>
      <div className="lesson-divider" />

      <div className="lesson-footer">
        <a
          className="lesson-room"
          href={`/lessons/visiting-logs/${lesson.id}`}
          onClick={(event) => {
            event.preventDefault();
            onOpenLesson(lesson.id);
          }}
        >
          {lesson.room || 'Аудитория уточняется'}
        </a>
        <span className="lesson-teacher">{lesson.teacher || 'Преподаватель не указан'}</span>
      </div>
    </>
  );

  const roadmapButton = onOpenRoadmap ? (
    <button
      type="button"
      className="lesson-roadmap-btn"
      data-testid="lesson-roadmap-btn"
      title={`Путь сдач: ${lesson.subject}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpenRoadmap(lesson.subject);
      }}
    >
      <NodeIndexOutlined />
      <span className="lesson-roadmap-label-desktop">Путь сдач</span>
      <span className="lesson-roadmap-label-mobile">Путь</span>
    </button>
  ) : null;

  if (!hasDeadlines || !tone) {
    return (
      <div className="lesson-card lesson-card-with-actions">
        <div className="lesson-card-body-link">{lessonBodyContent}</div>

        {roadmapButton && (
          <div className="lesson-card-actions is-roadmap-only">{roadmapButton}</div>
        )}
      </div>
    );
  }

  return (
    <div className={`lesson-card has-attached-deadlines has-deadline-${tone}`}>
      <div className="lesson-card-body-link">{lessonBodyContent}</div>

      <div className="lesson-card-actions">
        <button
          type="button"
          className={`lesson-deadlines-toggle is-${tone} ${expanded ? 'is-expanded' : ''}`}
          aria-expanded={expanded}
          data-testid="lesson-deadlines-toggle"
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span className="lesson-deadlines-toggle-left">
            <span className={`lesson-deadlines-dot is-${tone}`} aria-hidden="true" />
            <span className="lesson-deadlines-toggle-label">
              {getToggleLabel(tone, attachedDeadlines.length)}
            </span>
          </span>
          <DownOutlined className="lesson-deadlines-chevron" />
        </button>

        {roadmapButton}
      </div>

      <div
        className={`lesson-deadlines-panel ${expanded ? 'is-open' : ''}`}
        data-testid="lesson-deadlines-panel"
        aria-hidden={!expanded}
      >
        <div className="lesson-deadlines-panel-inner">
          <div className="lesson-deadlines-list">
            {attachedDeadlines.map((d) => {
              const st = getDeadlineStatusMeta(d.status);
              const kindLabel = d.kind === 'quiz' ? 'Тест СДО' : 'Дедлайн СДО';
              const timeStr = d.effectiveDueAt ? formatMskTime(d.effectiveDueAt) : '';
              const pointsLabel = formatDeadlinePoints(d.points, d.maxPoints);

              return (
                <button
                  key={d.id}
                  type="button"
                  className={`lesson-deadline-item ${st.cls}`}
                  data-testid="lesson-deadline-item"
                  tabIndex={expanded ? 0 : -1}
                  onClick={() => onSelectDeadline(d)}
                >
                  <div className="lesson-deadline-item-top">
                    <div className="lesson-deadline-item-badges">
                      <span
                        className={`deadline-kind-pill ${
                          d.kind === 'quiz' ? 'is-quiz' : 'is-assign'
                        }`}
                      >
                        {kindLabel}
                      </span>
                      <span className={`deadline-status-pill ${st.cls}`}>
                        {st.icon}
                        <span>{st.label}</span>
                      </span>
                      {pointsLabel && <span className="deadline-points-pill">{pointsLabel}</span>}
                    </div>
                    {timeStr && <span className="lesson-deadline-item-time">до {timeStr}</span>}
                  </div>

                  <div className="lesson-deadline-item-title">{d.title}</div>

                  {(d.divergenceHint || d.isStaleSdoDue) && (
                    <div className="lesson-deadline-item-meta">
                      {d.isStaleSdoDue && (
                        <span className="deadline-stale-pill">
                          <WarningOutlined /> Устаревшая дата в СДО
                        </span>
                      )}
                      {d.divergenceHint && (
                        <span className="lesson-deadline-item-hint">{d.divergenceHint}</span>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
