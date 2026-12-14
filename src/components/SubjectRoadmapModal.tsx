import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeftOutlined,
  CalendarOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  CodeOutlined,
  ExclamationCircleOutlined,
  ExperimentOutlined,
  ExportOutlined,
  InfoCircleOutlined,
  LoadingOutlined,
  NodeIndexOutlined,
  ReloadOutlined,
  ThunderboltOutlined,
  TrophyOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { ApiError, getSubjectRoadmap } from '../api/client';
import { RoadmapNode, RoadmapStepKind, SubjectRoadmapResponse } from '../types';
import { formatMskDateTime, formatRuDate } from '../utils/dateFormat';
import { formatDeadlinePoints } from '../utils/lessonDeadlines';

export interface SubjectRoadmapModalProps {
  subject: string;
  activeGroup: string;
  isMobile?: boolean;
  onClose: () => void;
}

const PATH_WIDTH = 320;
const WAVE_OFFSETS = [0, -44, 0, 44] as const;

interface RoadmapLayoutItem {
  node: RoadmapNode;
  xOffset: number;
  isMilestone: boolean;
  dividerLabel?: string;
}

interface MeasuredSvgState {
  width: number;
  height: number;
  points: Array<{ x: number; y: number }>;
}

function formatPointsNumber(value: number): string {
  return Number(value.toFixed(2)).toString();
}

function formatShortDayMonth(iso?: string | null): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: '2-digit',
  }).format(dt);
}

function getKindBadgeLabel(kind: RoadmapStepKind, isMilestone: boolean): string {
  if (isMilestone || kind === 'kr') return 'Контрольная работа';
  if (kind === 'lab') return 'Лабораторная работа';
  if (kind === 'quiz') return 'Тест СДО';
  return 'Практическая работа';
}

function getNodeStatusMeta(status: RoadmapNode['status']): {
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

function getNodeCircleIcon(node: RoadmapNode): React.ReactNode {
  if (node.nodeTier === 'milestone' || node.stepKind === 'kr') {
    return node.status === 'submitted' ? <CheckOutlined /> : <TrophyOutlined />;
  }
  if (node.stepKind === 'lab') return <ExperimentOutlined />;
  if (node.stepKind === 'quiz') return <ThunderboltOutlined />;
  return <CodeOutlined />;
}

function buildMilestoneDividerLabel(node: RoadmapNode, milestoneOrdinal: number): string {
  const stageNum = node.stageIndex > 0 ? node.stageIndex : milestoneOrdinal;
  const short = (node.shortLabel || '').trim();
  if (short && /^кр/i.test(short)) {
    return `Рубеж ${stageNum} · ${short}`;
  }
  return `Рубеж ${stageNum}`;
}

function buildRoadmapLayoutItems(nodes: RoadmapNode[]): RoadmapLayoutItem[] {
  const items: RoadmapLayoutItem[] = [];
  let stepWaveIdx = 0;
  let milestoneOrdinal = 0;

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const isMilestone = node.nodeTier === 'milestone' || node.stepKind === 'kr';

    if (isMilestone) {
      milestoneOrdinal += 1;
      stepWaveIdx = 0;
      items.push({
        node,
        xOffset: 0,
        isMilestone: true,
        dividerLabel: buildMilestoneDividerLabel(node, milestoneOrdinal),
      });
    } else {
      const xOffset = WAVE_OFFSETS[stepWaveIdx % WAVE_OFFSETS.length];
      stepWaveIdx += 1;
      items.push({
        node,
        xOffset,
        isMilestone: false,
      });
    }
  }

  return items;
}

function pickInitialSelectedNode(nodes: RoadmapNode[]): RoadmapNode | null {
  if (!nodes || nodes.length === 0) return null;
  const currentNext = nodes.find((n) => n.isCurrentNext);
  if (currentNext) return currentNext;
  const allSubmitted = nodes.every((n) => n.status === 'submitted');
  if (allSubmitted) return nodes[nodes.length - 1];
  return nodes[0];
}

export const SubjectRoadmapModal: React.FC<SubjectRoadmapModalProps> = ({
  subject,
  activeGroup,
  isMobile = false,
  onClose,
}) => {
  const [data, setData] = useState<SubjectRoadmapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const currentNextRef = useRef<HTMLButtonElement | null>(null);
  const didAutoScrollRef = useRef(false);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const circleRefs = useRef<Map<string, HTMLSpanElement>>(new Map());
  const [svgMetrics, setSvgMetrics] = useState<MeasuredSvgState>({
    width: PATH_WIDTH,
    height: 0,
    points: [],
  });

  // Fetch subject roadmap
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const load = async () => {
      setLoading(true);
      setError(null);
      didAutoScrollRef.current = false;
      try {
        const res = await getSubjectRoadmap({
          group: activeGroup,
          subject,
          signal: controller.signal,
        });
        if (!active) return;
        setData(res);
        const initial = pickInitialSelectedNode(res.nodes || []);
        setSelectedNodeId(initial ? initial.id : null);
      } catch (err) {
        if (!active) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(
          err instanceof ApiError
            ? err.message
            : 'Не удалось загрузить путь сдач по предмету'
        );
      } finally {
        if (active) setLoading(false);
      }
    };

    load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [activeGroup, subject, reloadTick]);

  // Lock body scroll while open
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Escape key closes mobile bottom sheet first, otherwise closes modal (capture phase so it intercepts before overlays below)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (isMobile && mobileSheetOpen) {
        setMobileSheetOpen(false);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isMobile, mobileSheetOpen, onClose]);

  const nodes = useMemo(() => data?.nodes || [], [data]);
  const layoutItems = useMemo(() => buildRoadmapLayoutItems(nodes), [nodes]);

  const measureConnectors = useCallback(() => {
    const canvasEl = canvasRef.current;
    if (!canvasEl || layoutItems.length === 0) {
      setSvgMetrics((prev) =>
        prev.points.length === 0 && prev.height === 0
          ? prev
          : { width: PATH_WIDTH, height: 0, points: [] }
      );
      return;
    }

    const canvasRect = canvasEl.getBoundingClientRect();
    const width = Math.max(1, Math.round(canvasEl.clientWidth || PATH_WIDTH));
    const height = Math.max(1, Math.round(canvasEl.scrollHeight || canvasEl.offsetHeight));

    const points: Array<{ x: number; y: number }> = [];
    for (const item of layoutItems) {
      const circleEl = circleRefs.current.get(item.node.id);
      if (!circleEl) return;
      const rect = circleEl.getBoundingClientRect();
      points.push({
        x: Number((rect.left - canvasRect.left + rect.width / 2).toFixed(2)),
        y: Number((rect.top - canvasRect.top + rect.height / 2).toFixed(2)),
      });
    }

    setSvgMetrics((prev) => {
      if (
        prev.width === width &&
        prev.height === height &&
        prev.points.length === points.length &&
        prev.points.every(
          (p, idx) =>
            Math.abs(p.x - points[idx].x) < 0.5 && Math.abs(p.y - points[idx].y) < 0.5
        )
      ) {
        return prev;
      }
      return { width, height, points };
    });
  }, [layoutItems]);

  useLayoutEffect(() => {
    if (loading || error || layoutItems.length === 0) return;

    measureConnectors();

    const canvasEl = canvasRef.current;
    let resizeObserver: ResizeObserver | null = null;
    if (canvasEl && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        measureConnectors();
      });
      resizeObserver.observe(canvasEl);
    }

    const rafId = window.requestAnimationFrame(() => {
      measureConnectors();
    });

    window.addEventListener('resize', measureConnectors);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', measureConnectors);
      resizeObserver?.disconnect();
    };
  }, [loading, error, layoutItems, isMobile, measureConnectors]);

  // Smoothly auto-scroll currentNext node into center of viewport on load
  useEffect(() => {
    if (loading || didAutoScrollRef.current || nodes.length === 0) return;
    const targetEl = currentNextRef.current;
    if (!targetEl) return;
    didAutoScrollRef.current = true;
    const timer = window.setTimeout(() => {
      targetEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [loading, nodes]);

  const selectedNode = useMemo(() => {
    if (nodes.length === 0) return null;
    if (selectedNodeId) {
      const found = nodes.find((n) => n.id === selectedNodeId);
      if (found) return found;
    }
    return pickInitialSelectedNode(nodes);
  }, [nodes, selectedNodeId]);

  const handleSelectNode = useCallback(
    (node: RoadmapNode) => {
      setSelectedNodeId(node.id);
      if (isMobile) {
        setMobileSheetOpen(true);
      }
    },
    [isMobile]
  );

  const progressPct = Math.max(0, Math.min(100, Math.round(data?.progressPercent ?? 0)));
  const showPoints = Boolean(data && (data.maxPoints > 0 || data.earnedPoints > 0));
  const displaySubject = data?.subjectName || subject;
  const displayGroup = data?.group || activeGroup;

  const renderInspectorContent = (node: RoadmapNode) => {
    const isMilestone = node.nodeTier === 'milestone' || node.stepKind === 'kr';
    const kindLabel = getKindBadgeLabel(node.stepKind, isMilestone);
    const statusMeta = getNodeStatusMeta(node.status);
    const pointsLabel = formatDeadlinePoints(node.points, node.maxPoints);
    const matched = node.matchedLesson;
    const matchedDate = matched?.dateIso ? formatRuDate(matched.dateIso) : null;

    return (
      <div className="roadmap-inspector-content" data-testid="roadmap-inspector">
        <div className="roadmap-inspector-badges">
          <span className={`roadmap-kind-pill ${isMilestone ? 'is-milestone' : `is-${node.stepKind}`}`}>
            {kindLabel}
          </span>
          <span className={`deadline-status-pill ${statusMeta.cls}`}>
            {statusMeta.icon}
            <span>{statusMeta.label}</span>
          </span>
          {node.isCurrentNext && (
            <span className="roadmap-current-pill">Текущий этап</span>
          )}
          {pointsLabel && <span className="deadline-points-pill">{pointsLabel}</span>}
        </div>

        <h3 className="roadmap-inspector-title">{node.title}</h3>

        {node.sectionName && (
          <div className="roadmap-inspector-section">{node.sectionName}</div>
        )}

        {node.divergenceHint && (
          <div className="deadline-hint-banner" style={{ marginTop: 12, marginBottom: 10 }}>
            <InfoCircleOutlined style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{node.divergenceHint}</span>
          </div>
        )}

        {node.isStaleSdoDue && (
          <div className="pulse-alert-warning roadmap-stale-box">
            <WarningOutlined style={{ marginRight: 6 }} />
            Дата в СДО устарела. Фактический срок выровнен по расписанию группы {displayGroup}.
          </div>
        )}

        <div className="roadmap-inspector-rows">
          {matched ? (
            <div className="roadmap-inspector-row">
              <span className="roadmap-inspector-label">
                <CalendarOutlined /> Сдать на паре
              </span>
              <span className="roadmap-inspector-value is-strong">
                {matchedDate ? `${matchedDate}, ` : ''}
                пара №{matched.pairNumber}
                {matched.room ? `, ауд. ${matched.room}` : ''}
              </span>
            </div>
          ) : (
            <div className="roadmap-inspector-row">
              <span className="roadmap-inspector-label">
                <CalendarOutlined /> Расчётный срок
              </span>
              <span className="roadmap-inspector-value is-strong">
                {node.effectiveDueAt ? formatMskDateTime(node.effectiveDueAt) : 'Не назначен'}
              </span>
            </div>
          )}

          <div className="roadmap-inspector-row">
            <span className="roadmap-inspector-label">
              <ClockCircleOutlined /> Срок в СДО
            </span>
            <span className="roadmap-inspector-value">
              {node.sdoDueAt ? formatMskDateTime(node.sdoDueAt) : 'Не указан в СДО'}
            </span>
          </div>

          {node.submissionStatus && (
            <div className="roadmap-inspector-row">
              <span className="roadmap-inspector-label">Статус в СДО</span>
              <span
                className={`roadmap-inspector-value ${
                  node.status === 'submitted' || node.isSubmitted ? 'is-success' : ''
                }`}
              >
                {node.submissionStatus}
              </span>
            </div>
          )}

          {pointsLabel && (
            <div className="roadmap-inspector-row">
              <span className="roadmap-inspector-label">Оценка</span>
              <span className="roadmap-inspector-value">
                <span className="deadline-points-pill">{pointsLabel}</span>
              </span>
            </div>
          )}

          {node.submittedAt && (
            <div className="roadmap-inspector-row">
              <span className="roadmap-inspector-label">Отправлено</span>
              <span className="roadmap-inspector-value is-success">
                {formatMskDateTime(node.submittedAt)}
              </span>
            </div>
          )}
        </div>

        {node.sdoUrl && (
          <a
            href={node.sdoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="pulse-btn pulse-btn-primary roadmap-sdo-cta"
            data-testid="roadmap-sdo-link"
          >
            <span>Открыть в СДО</span>
            <ExportOutlined />
          </a>
        )}
      </div>
    );
  };

  const renderPathContent = () => {
    if (loading) {
      return (
        <div className="roadmap-state-box">
          <LoadingOutlined style={{ fontSize: 24, color: 'var(--ant-color-primary)' }} />
          <span>Загружаем путь сдач…</span>
        </div>
      );
    }

    if (error) {
      return (
        <div className="roadmap-state-box">
          <div className="pulse-alert-error" style={{ width: '100%', textAlign: 'left' }}>
            {error}
          </div>
          <button
            type="button"
            className="pulse-btn"
            onClick={() => setReloadTick((t) => t + 1)}
          >
            <ReloadOutlined />
            <span>Повторить</span>
          </button>
        </div>
      );
    }

    if (nodes.length === 0) {
      return (
        <div className="roadmap-state-box" data-testid="roadmap-empty-state">
          <NodeIndexOutlined style={{ fontSize: 28, opacity: 0.45 }} />
          <div className="roadmap-empty-text">
            Для этого предмета задания в СДО пока не найдены. Нажмите <strong>Обновить СДО</strong> в разделе дедлайнов.
          </div>
        </div>
      );
    }

    return (
      <div className="roadmap-canvas-outer">
        <div ref={canvasRef} className="roadmap-canvas">
          {/* Smooth SVG Bezier Connectors aligned to measured circle centers */}
          {svgMetrics.points.length === layoutItems.length && svgMetrics.height > 0 && (
            <svg
              className="roadmap-svg"
              width={svgMetrics.width}
              height={svgMetrics.height}
              viewBox={`0 0 ${svgMetrics.width} ${svgMetrics.height}`}
              aria-hidden="true"
            >
              {layoutItems.map((item, idx) => {
                if (idx === 0) return null;
                const prevPoint = svgMetrics.points[idx - 1];
                const currPoint = svgMetrics.points[idx];
                const prevNode = layoutItems[idx - 1].node;
                const midY = (prevPoint.y + currPoint.y) / 2;
                const d = `M ${prevPoint.x} ${prevPoint.y} C ${prevPoint.x} ${midY}, ${currPoint.x} ${midY}, ${currPoint.x} ${currPoint.y}`;
                const isDoneSegment = prevNode.status === 'submitted';

                return (
                  <path
                    key={`${prevNode.id}->${item.node.id}`}
                    d={d}
                    fill="none"
                    className={`roadmap-connector ${isDoneSegment ? 'is-done' : 'is-idle'}`}
                  />
                );
              })}
            </svg>
          )}

          {/* Stage Dividers & Nodes in normal vertical flow */}
          {layoutItems.map((item) => {
            const { node, xOffset, isMilestone, dividerLabel } = item;
            const isSelected = selectedNode?.id === node.id;
            const dateChip =
              formatShortDayMonth(node.effectiveDueAt) || formatShortDayMonth(node.sdoDueAt);
            const pointsChip = formatDeadlinePoints(node.points, node.maxPoints);

            const statusCls =
              node.status === 'submitted'
                ? 'is-submitted'
                : node.status === 'overdue'
                  ? 'is-overdue'
                  : 'is-upcoming';

            return (
              <div
                key={node.id}
                className={`roadmap-row ${isMilestone ? 'is-milestone' : 'is-step'}`}
              >
                {dividerLabel && (
                  <div className="roadmap-stage-divider" aria-hidden="true">
                    <span className="roadmap-stage-pill">{dividerLabel}</span>
                  </div>
                )}

                <div
                  className={`roadmap-node-wrapper ${isMilestone ? 'is-milestone' : 'is-step'}`}
                  style={xOffset !== 0 ? { transform: `translateX(${xOffset}px)` } : undefined}
                >
                  {node.isCurrentNext && (
                    <span className="roadmap-floating-badge">Текущий этап</span>
                  )}

                  <button
                    ref={node.isCurrentNext ? currentNextRef : undefined}
                    type="button"
                    className={[
                      'roadmap-node-btn',
                      isMilestone ? 'is-milestone' : 'is-step',
                      statusCls,
                      node.isCurrentNext ? 'is-current-next' : '',
                      isSelected ? 'is-selected' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    aria-pressed={isSelected}
                    aria-label={`${node.shortLabel || node.title} — ${getNodeStatusMeta(node.status).label}`}
                    data-testid="roadmap-node"
                    onClick={() => handleSelectNode(node)}
                  >
                    {node.isCurrentNext && (
                      <span className="roadmap-pulse-ring" aria-hidden="true" />
                    )}
                    <span
                      ref={(el) => {
                        if (el) {
                          circleRefs.current.set(node.id, el);
                        } else {
                          circleRefs.current.delete(node.id);
                        }
                      }}
                      className="roadmap-node-circle"
                    >
                      <span className="roadmap-node-icon">{getNodeCircleIcon(node)}</span>

                      {node.status === 'submitted' && (
                        <span className="roadmap-status-corner is-submitted" aria-hidden="true">
                          <CheckOutlined />
                        </span>
                      )}
                      {node.status === 'overdue' && (
                        <span className="roadmap-status-corner is-overdue" aria-hidden="true">
                          !
                        </span>
                      )}
                    </span>

                    <span className="roadmap-node-caption">
                      <span className="roadmap-node-label">
                        {node.shortLabel || node.title}
                        {dateChip ? ` · ${dateChip}` : ''}
                      </span>
                      {pointsChip && (
                        <span className="roadmap-node-points">{pointsChip}</span>
                      )}
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderSummaryBar = () => (
    <div className="roadmap-summary-bar">
      <div className="roadmap-summary-metrics">
        <span className="roadmap-summary-primary">
          Сдано {data?.submittedNodes ?? 0} из {data?.totalNodes ?? 0} · {progressPct}%
        </span>
        <div className="roadmap-summary-chips">
          {(data?.milestonesTotal ?? 0) > 0 && (
            <span className="roadmap-metric-chip">
              КР: {data?.milestonesSubmitted ?? 0} / {data?.milestonesTotal ?? 0}
            </span>
          )}
          {showPoints && data && (
            <span className="roadmap-metric-chip is-points">
              Баллы: {formatPointsNumber(data.earnedPoints)} / {formatPointsNumber(data.maxPoints)} б.
            </span>
          )}
        </div>
      </div>

      <div
        className="roadmap-progress-track"
        role="progressbar"
        aria-valuenow={progressPct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="roadmap-progress-rail" aria-hidden="true">
          <div
            className="roadmap-progress-fill"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        {progressPct > 0 && (
          <span
            className="roadmap-progress-dot"
            style={{ left: `${progressPct}%` }}
            aria-hidden="true"
          />
        )}
      </div>
    </div>
  );

  // ==========================================================================
  // MOBILE FULL-SCREEN ROADMAP (< 1095px)
  // ==========================================================================
  if (isMobile) {
    const mobilePortal = (
      <div
        className="roadmap-mobile-screen"
        role="dialog"
        aria-modal="true"
        aria-label={`Путь сдач: ${displaySubject}`}
        data-testid="subject-roadmap-modal"
      >
        <header className="roadmap-mobile-header">
          <div className="roadmap-mobile-header-top">
            <button
              type="button"
              className="roadmap-icon-btn"
              onClick={onClose}
              aria-label="Назад"
            >
              <ArrowLeftOutlined />
            </button>

            <div className="roadmap-header-title-wrap">
              <div className="roadmap-header-title-row">
                <h2 className="roadmap-header-title">{displaySubject}</h2>
              </div>
              <span className="lesson-pair-pill roadmap-group-pill">{displayGroup}</span>
            </div>

            <button
              type="button"
              className="roadmap-icon-btn"
              onClick={onClose}
              aria-label="Закрыть путь сдач"
              data-testid="roadmap-close-btn"
            >
              <CloseOutlined />
            </button>
          </div>

          {!loading && !error && renderSummaryBar()}
        </header>

        <div className="roadmap-mobile-scroll">{renderPathContent()}</div>

        {/* Mobile Bottom-Sheet Inspector Drawer */}
        {mobileSheetOpen && selectedNode && (
          <div
            className="roadmap-sheet-backdrop"
            onClick={() => setMobileSheetOpen(false)}
          >
            <div
              className="roadmap-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="Детали задания"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="roadmap-sheet-handle-row">
                <span className="roadmap-sheet-handle" aria-hidden="true" />
                <button
                  type="button"
                  className="roadmap-sheet-close"
                  onClick={() => setMobileSheetOpen(false)}
                  aria-label="Закрыть детали"
                >
                  <CloseOutlined />
                </button>
              </div>
              <div className="roadmap-sheet-body">
                {renderInspectorContent(selectedNode)}
              </div>
            </div>
          </div>
        )}
      </div>
    );

    return typeof document !== 'undefined' ? createPortal(mobilePortal, document.body) : null;
  }

  // ==========================================================================
  // DESKTOP 2-COLUMN MODAL (>= 1095px)
  // ==========================================================================
  const desktopPortal = (
    <div
      className="roadmap-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Путь сдач: ${displaySubject}`}
      data-testid="subject-roadmap-modal"
    >
      <div className="roadmap-modal" onClick={(e) => e.stopPropagation()}>
        <header className="roadmap-desktop-header">
          <div className="roadmap-desktop-header-top">
            <div className="roadmap-header-title-wrap">
              <div className="roadmap-header-title-row">
                <NodeIndexOutlined className="roadmap-header-icon" />
                <h2 className="roadmap-header-title">{displaySubject}</h2>
                <span className="lesson-pair-pill roadmap-group-pill">{displayGroup}</span>
              </div>
            </div>

            <button
              type="button"
              className="pulse-btn pulse-btn-icon"
              onClick={onClose}
              aria-label="Закрыть путь сдач"
              data-testid="roadmap-close-btn"
            >
              <CloseOutlined />
            </button>
          </div>

          {!loading && !error && renderSummaryBar()}
        </header>

        <div className="roadmap-desktop-body">
          <div className="roadmap-path-col">{renderPathContent()}</div>

          <aside className="roadmap-inspector-col" aria-label="Детали выбранного этапа">
            {loading ? (
              <div className="roadmap-inspector-placeholder">
                <LoadingOutlined />
                <span>Загружаем детали…</span>
              </div>
            ) : selectedNode ? (
              <div className="roadmap-inspector-card">
                {renderInspectorContent(selectedNode)}
              </div>
            ) : (
              <div className="roadmap-inspector-placeholder">
                <NodeIndexOutlined style={{ fontSize: 22, opacity: 0.4 }} />
                <span>Выберите этап на пути сдач, чтобы увидеть подробности и ссылку в СДО</span>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(desktopPortal, document.body) : null;
};
