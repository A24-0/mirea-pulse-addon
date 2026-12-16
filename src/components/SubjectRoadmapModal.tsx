import { Study } from './Study';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckOutlined, CloseOutlined, ExportOutlined, LoadingOutlined } from '@ant-design/icons';
import { ApiError, getSubjectRoadmap } from '../api/client';
import { RoadmapNode, SubjectRoadmapResponse } from '../types';
import { formatMskDateTime } from '../utils/dateFormat';
import './SubjectRoadmapModal.css';
import { SectionTabs } from './SectionTabs';

export interface SubjectRoadmapModalProps {
  userId?: string;
  subject: string;
  subjectId?: string;
  activeGroup: string;
  isMobile?: boolean;
  onClose: () => void;
}
const statusLabels = { submitted: 'Сдано', overdue: 'Просрочено', upcoming: 'Предстоит' };
const pointsFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
function safeSdoLink(value: string): string | undefined {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}
export function SubjectRoadmapModal({
  subject,
  userId,
  subjectId,
  activeGroup,
  isMobile = false,
  onClose,
}: SubjectRoadmapModalProps) {
  const [section, setSection] = useState(0);
  const [started, setStarted] = useState(false);
  const [data, setData] = useState<SubjectRoadmapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setSection(0);
    setStarted(false);
    setLoading(true);
    setError(null);
    setData(null);
    getSubjectRoadmap({ subject, subjectId, group: activeGroup, signal: controller.signal })
      .then((result) => {
        if (!active) return;
        setData(result);
        setSelectedId((result.nodes.find((n) => n.isCurrentNext) ?? result.nodes[0])?.id ?? null);
      })
      .catch((err) => {
        if (!active || (err instanceof DOMException && err.name === 'AbortError')) return;
        setError(err instanceof ApiError ? err.message : 'Не удалось загрузить карту предмета');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [subject, subjectId, activeGroup, reload]);
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
      if (event.key === 'Tab') {
        const elements = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input, textarea, select'
        ) ?? []).filter(el => el.tabIndex >= 0 && !el.closest('[hidden]'));
        if (!elements?.length) return;
        const first = elements[0],
          last = elements[elements.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => {
      window.removeEventListener('keydown', handleKey, true);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [onClose]);
  const dueLabel = (node: RoadmapNode) => {
    const due = node.sdoDueAt || node.effectiveDueAt;
    return due ? `${formatMskDateTime(due)} МСК` : 'Срок не назначен';
  };
  const allSubmitted = !!data?.totalNodes && data.submittedNodes === data.totalNodes;
  return createPortal(
    <div className={`compact-roadmap-backdrop ${isMobile ? 'is-mobile' : ''}`} onClick={onClose}>
      <div
        ref={dialogRef}
        className="compact-roadmap"
        role="dialog"
        aria-modal="true"
        aria-labelledby="compact-roadmap-title"
        data-testid="subject-roadmap-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="compact-roadmap-header">
          <div className="compact-roadmap-heading">
            <div>
              <span className="compact-roadmap-eyebrow">Карта предмета{data?.dataSource === 'demo' || data?.dataSource === 'fallback' ? ' · Демо' : ''}</span>
              <h2 id="compact-roadmap-title">{data?.subjectName || subject || 'Предмет'}</h2>
            </div>
            <button
              ref={closeRef}
              type="button"
              className="pulse-btn pulse-btn-icon"
              onClick={onClose}
              aria-label="Закрыть карту предмета"
            >
              <CloseOutlined />
            </button>
          </div>
          {userId && data && (
            <SectionTabs label="Предмет" names={['Работы', 'Подготовка']} selected={section}
              onSelect={(index) => {
                if (index === 1) setStarted(true);
                setSection(index);
              }}
            />
          )}
        </header>
        <div className="compact-roadmap-content" hidden={section !== 0}>
          {!loading && !error && data && (
            <>
              <div className="compact-roadmap-metrics">
                <div>
                  <span>Прогресс</span>
                  <strong>
                    {data.submittedNodes} <small>из {data.totalNodes} работ</small>
                  </strong>
                </div>
                <div className="compact-roadmap-xp">
                  <span>Опыт за сдачу вовремя</span>
                  <strong>
                    {data.earnedXp} <small>XP</small>
                  </strong>
                </div>
                <div>
                  <span>Учебные баллы</span>
                  <strong>
                    {data.maxPoints > 0 || data.earnedPoints > 0 ? (
                      <>
                        {pointsFormat.format(data.earnedPoints)}{' '}
                        {data.maxPoints > 0 && (
                          <small>/ {pointsFormat.format(data.maxPoints)}</small>
                        )}
                      </>
                    ) : (
                      <small>Нет данных</small>
                    )}
                  </strong>
                </div>
              </div>
              <div
                className="compact-roadmap-progress"
                role="progressbar"
                aria-label="Прогресс по работам"
                aria-valuenow={data.progressPercent}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div style={{ width: `${data.progressPercent}%` }} />
              </div>
            </>
          )}
          {loading && (
            <div className="compact-roadmap-state" role="status">
              <LoadingOutlined /> Загружаем работы…
            </div>
          )}
          {error && (
            <div className="compact-roadmap-state">
              <div role="alert">{error}</div>
              <button
                type="button"
                className="pulse-btn"
                onClick={() => setReload((value) => value + 1)}
              >
                Повторить
              </button>
            </div>
          )}
          {!loading && !error && data?.totalNodes === 0 && (
            <div className="compact-roadmap-state" data-testid="roadmap-empty-state">
              Для этого предмета пока нет работ в СДО.
            </div>
          )}
          {!loading && !error && allSubmitted && (
            <div className="compact-roadmap-complete" role="status">
              <CheckOutlined /> Все работы сданы!
            </div>
          )}
          {!loading && !error && !!data?.nodes.length && (
            <ol className="compact-roadmap-list" aria-label="Работы по сроку сдачи">
              {data.nodes.map((node, index) => {
                const selected = node.id === selectedId;
                const link = safeSdoLink(node.sdoUrl);
                return (
                  <li
                    key={node.id}
                    className={`compact-roadmap-item is-${node.status} ${node.isCurrentNext ? 'is-next' : ''}`}
                  >
                    <div className={`compact-roadmap-card ${selected ? 'is-selected' : ''}`}>
                      <button
                        type="button"
                        className="compact-roadmap-select"
                        onClick={() => setSelectedId(node.id)}
                        aria-expanded={selected}
                        aria-controls={`roadmap-details-${index}`}
                        data-testid="roadmap-node"
                      >
                        <span className="compact-roadmap-marker" aria-hidden="true">
                          {node.status === 'submitted' ? (
                            <CheckOutlined />
                          ) : node.status === 'overdue' ? (
                            '!'
                          ) : (
                            index + 1
                          )}
                        </span>
                        <span className="compact-roadmap-copy">
                          <strong>{node.title}</strong>
                          <span>{dueLabel(node)}</span>
                        </span>
                        <span className="compact-roadmap-badges">
                          <span className="compact-roadmap-status">
                            {statusLabels[node.status]}
                          </span>
                          {node.isCurrentNext && (
                            <span className="compact-roadmap-nearest">Ближайшая</span>
                          )}
                          {node.earnedXp > 0 && (
                            <span className="compact-roadmap-earned">+{node.earnedXp} XP</span>
                          )}
                        </span>
                      </button>
                      {selected && (
                        <div
                          className="compact-roadmap-details"
                          id={`roadmap-details-${index}`}
                          data-testid="roadmap-inspector"
                        >
                          {node.submittedAt && (
                            <span>Отправлено: {formatMskDateTime(node.submittedAt)} МСК</span>
                          )}
                          {node.submissionStatus && <span>В СДО: {node.submissionStatus}</span>}
                          {node.points != null && (
                            <span>
                              Баллы: {pointsFormat.format(node.points)}
                              {node.maxPoints != null
                                ? ` / ${pointsFormat.format(node.maxPoints)}`
                                : ''}
                            </span>
                          )}
                          {node.earnedXp > 0 ? (
                            <span>Начислено {node.earnedXp} XP за своевременную сдачу</span>
                          ) : node.status === 'upcoming' &&
                            data.xpPerAssignment > 0 &&
                            node.sdoDueAt ? (
                            <span>+{data.xpPerAssignment} XP за сдачу вовремя</span>
                          ) : null}
                          {!node.sdoDueAt && (
                            <span>
                              Срок в СДО не указан. XP возможен после получения срока и времени
                              отправки.
                            </span>
                          )}
                          {link ? (
                            <a
                              href={link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="pulse-btn compact-roadmap-sdo"
                              data-testid="roadmap-sdo-link"
                            >
                              Открыть в СДО <ExportOutlined />
                            </a>
                          ) : (
                            <span>Ссылка на работу пока недоступна.</span>
                          )}
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
        {started && data && userId && (
          <div className="compact-roadmap-content" hidden={section !== 1}>
            <Study
              embedded
              key={userId + ':' + data.subjectId}
              user={userId}
              course={data.courseId || data.nodes[0]?.courseId || Number(data.subjectId)}
              subject={data.subjectName || subject}
            />
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
