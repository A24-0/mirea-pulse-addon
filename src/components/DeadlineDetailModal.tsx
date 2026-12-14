import React from 'react';
import {
  CalendarOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  ExclamationCircleOutlined,
  ExportOutlined,
  InfoCircleOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { AlignedDeadline } from '../types';
import {
  formatDueSourceLabel,
  formatMskDateTime,
  formatRuDate,
} from '../utils/dateFormat';
import { formatDeadlinePoints } from '../utils/lessonDeadlines';

interface DeadlineDetailModalProps {
  deadline: AlignedDeadline | null;
  onClose: () => void;
}

function getStatusMeta(status: AlignedDeadline['status']): {
  label: string;
  cls: string;
  icon: React.ReactNode;
} {
  switch (status) {
    case 'submitted':
      return { label: 'Сдано', cls: 'is-submitted', icon: <CheckCircleOutlined /> };
    case 'overdue':
      return { label: 'Просрочено', cls: 'is-overdue', icon: <ExclamationCircleOutlined /> };
    default:
      return { label: 'Предстоит', cls: 'is-upcoming', icon: <ClockCircleOutlined /> };
  }
}

export const DeadlineDetailModal: React.FC<DeadlineDetailModalProps> = ({ deadline, onClose }) => {
  if (!deadline) return null;

  const statusMeta = getStatusMeta(deadline.status);
  const kindLabel = deadline.kind === 'quiz' ? 'Тест в СДО' : 'Практика / Задание';
  const matched = deadline.matchedLesson;
  const matchedDate = matched?.dateIso ? formatRuDate(matched.dateIso) : null;
  const pointsLabel = formatDeadlinePoints(deadline.points, deadline.maxPoints);

  return (
    <div
      className="pulse-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="deadline-modal-title"
    >
      <div
        className={`pulse-modal pulse-deadline-modal is-${deadline.status}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pulse-modal-header" style={{ alignItems: 'flex-start', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              <span className={`deadline-kind-pill ${deadline.kind === 'quiz' ? 'is-quiz' : 'is-assign'}`}>
                {kindLabel}
              </span>
              <span className={`deadline-status-pill ${statusMeta.cls}`}>
                {statusMeta.icon}
                <span>{statusMeta.label}</span>
              </span>
              {pointsLabel && (
                <span className="deadline-points-pill">{pointsLabel}</span>
              )}
              {deadline.isStaleSdoDue && (
                <span className="deadline-stale-pill">
                  <WarningOutlined />
                  <span>Устаревшая дата в СДО</span>
                </span>
              )}
            </div>
            <h2 id="deadline-modal-title" className="pulse-modal-title" style={{ lineHeight: 1.35 }}>
              {deadline.title}
            </h2>
            <div style={{ fontSize: 13, color: 'var(--ant-color-text-secondary)', marginTop: 4 }}>
              {deadline.subjectName}
            </div>
          </div>

          <button
            type="button"
            className="pulse-btn pulse-btn-icon"
            onClick={onClose}
            aria-label="Закрыть"
          >
            <CloseOutlined />
          </button>
        </div>

        {deadline.divergenceHint && (
          <div className="deadline-hint-banner">
            <InfoCircleOutlined style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{deadline.divergenceHint}</span>
          </div>
        )}

        {deadline.isStaleSdoDue && (
          <div className="pulse-alert-warning" style={{ marginBottom: 12, fontSize: 13 }}>
            <WarningOutlined style={{ marginRight: 6 }} />
            В СДО указана устаревшая дата (возможно, осталась с начала семестра или копирования курса).
            Фактический срок выровнен по расписанию группы {deadline.groupId}.
          </div>
        )}

        <div className="detail-rows" style={{ marginTop: 8 }}>
          <div className="detail-row">
            <span className="detail-label">Срок с учётом пары</span>
            <span className="detail-value" style={{ fontWeight: 600 }}>
              {deadline.effectiveDueAt ? formatMskDateTime(deadline.effectiveDueAt) : 'Дата не назначена'}
            </span>
          </div>

          <div className="detail-row">
            <span className="detail-label">Официальный срок в СДО</span>
            <span className="detail-value">
              {deadline.sdoDueAt ? formatMskDateTime(deadline.sdoDueAt) : 'Не указан в СДО'}
            </span>
          </div>

          <div className="detail-row">
            <span className="detail-label">Источник даты</span>
            <span className="detail-value">{formatDueSourceLabel(deadline.dueSource)}</span>
          </div>

          <div className="detail-row">
            <span className="detail-label">Группа</span>
            <span className="detail-value">{deadline.groupId}</span>
          </div>

          {deadline.submissionStatus && (
            <div className="detail-row">
              <span className="detail-label">Статус ответа СДО</span>
              <span
                className="detail-value"
                style={
                  deadline.isSubmitted || deadline.status === 'submitted'
                    ? { color: 'var(--ant-color-success)', fontWeight: 600 }
                    : undefined
                }
              >
                {deadline.submissionStatus}
              </span>
            </div>
          )}

          {pointsLabel && (
            <div className="detail-row">
              <span className="detail-label">Оценка</span>
              <span className="detail-value">
                <span className="deadline-points-pill">{pointsLabel}</span>
              </span>
            </div>
          )}

          {deadline.submittedAt && (
            <div className="detail-row">
              <span className="detail-label">Отправлено в СДО</span>
              <span className="detail-value" style={{ color: 'var(--ant-color-success)' }}>
                {formatMskDateTime(deadline.submittedAt)}
              </span>
            </div>
          )}
        </div>

        {matched && (
          <div className="detail-subbox" style={{ marginTop: 14 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontWeight: 600,
                fontSize: 13,
                marginBottom: 6,
              }}
            >
              <CalendarOutlined style={{ color: 'var(--ant-color-primary)' }} />
              <span>Привязанная пара для сдачи / защиты</span>
            </div>
            <div style={{ fontSize: 13, color: 'var(--ant-color-text-secondary)', lineHeight: 1.5 }}>
              <div>
                {matchedDate ? `${matchedDate} · ` : ''}
                <strong>пара №{matched.pairNumber}</strong> ({matched.timeStart}–{matched.timeEnd}) ·{' '}
                {matched.type}
              </div>
              <div>
                Аудитория: <strong>{matched.room}</strong>
                {matched.teacher ? ` · ${matched.teacher}` : ''}
              </div>
            </div>
          </div>
        )}

        {deadline.alignmentReason && (
          <details className="deadline-tech-details">
            <summary>Как рассчитан срок</summary>
            <div className="deadline-tech-details-body">
              Правило: <code>{deadline.alignmentReason}</code> ({deadline.strategy})
            </div>
          </details>
        )}

        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 8,
            marginTop: 18,
            flexWrap: 'wrap',
          }}
        >
          <button type="button" className="pulse-btn" onClick={onClose}>
            Закрыть
          </button>
          {deadline.sdoUrl && (
            <a
              href={deadline.sdoUrl}
              target="_blank"
              rel="noreferrer"
              className="pulse-btn pulse-btn-primary"
            >
              <span>Открыть в СДО</span>
              <ExportOutlined />
            </a>
          )}
        </div>
      </div>
    </div>
  );
};
