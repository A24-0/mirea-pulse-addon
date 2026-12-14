import React, { useEffect, useState } from 'react';
import {
  ArrowLeftOutlined,
  BellOutlined,
  CalendarOutlined,
  CheckCircleOutlined,
  CloseOutlined,
  DeleteOutlined,
  LoadingOutlined,
  PlusOutlined,
  SearchOutlined,
  SwapOutlined,
  TableOutlined,
} from '@ant-design/icons';
import { ApiError, getSchedule, searchSchedule } from '../api/client';
import { LessonItem, SavedSchedule, ScheduleTarget } from '../types';
import { addDaysIso, formatRuDate, getTodayMskIso } from '../utils/dateFormat';
import { getCanonicalScheduleTarget } from '../utils/scheduleTarget';

interface MyScheduleViewProps {
  isMobile?: boolean;
  onBack?: () => void;
  activeGroup: string;
  savedSchedules: SavedSchedule[];
  savingPrefs?: boolean;
  prefsError?: string | null;
  onAddSchedule: (item: SavedSchedule) => Promise<void> | void;
  onRemoveSchedule: (id: string) => Promise<void> | void;
  onSelectActiveGroup: (groupTitle: string) => Promise<void> | void;
  onOpenNotifications: () => void;
  onOpenCompare: () => void;
}

type SearchTargetFilter = 'all' | 'group' | 'teacher' | 'auditorium';

function kindLabel(kind: string): string {
  switch (kind) {
    case 'teacher':
      return 'Преподаватель · РТУ МИРЭА';
    case 'room':
      return 'Аудитория · РТУ МИРЭА';
    default:
      return 'Учебная группа · РТУ МИРЭА';
  }
}

function toSavedSchedule(target: ScheduleTarget): SavedSchedule {
  return {
    id: `${target.kind}:${target.targetTitle}`,
    targetType: target.targetType,
    targetTitle: target.targetTitle,
    fullTitle: target.fullTitle || target.targetTitle,
    kind: target.kind || 'group',
    iCalLink: target.iCalLink || undefined,
    subtitle: kindLabel(target.kind),
  };
}

export const MyScheduleView: React.FC<MyScheduleViewProps> = ({
  isMobile = false,
  onBack,
  activeGroup,
  savedSchedules,
  savingPrefs = false,
  prefsError = null,
  onAddSchedule,
  onRemoveSchedule,
  onSelectActiveGroup,
  onOpenNotifications,
  onOpenCompare,
}) => {
  const [query, setQuery] = useState('');
  const [targetFilter, setTargetFilter] = useState<SearchTargetFilter>('all');
  const [focused, setFocused] = useState(false);
  const [searchResults, setSearchResults] = useState<ScheduleTarget[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [expandedTableId, setExpandedTableId] = useState<string | null>(null);
  const [previewByTarget, setPreviewByTarget] = useState<
    Record<string, { loading: boolean; error: string | null; lessons: LessonItem[]; source?: string }>
  >({});

  // Debounced live MIREA schedule search
  useEffect(() => {
    if (!focused && !query.trim()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      setSearchError(null);
      try {
        const res = await searchSchedule(query.trim(), targetFilter, controller.signal);
        setSearchResults(res.items || []);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setSearchError(err instanceof ApiError ? err.message : 'Ошибка поиска расписания');
      } finally {
        setSearching(false);
      }
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, targetFilter, focused]);

  const savedTitles = new Set(savedSchedules.map((s) => s.targetTitle.toLowerCase()));
  const filteredResults = searchResults.filter(
    (item) => !savedTitles.has(item.targetTitle.toLowerCase())
  );

  const handleToggleTablePreview = async (item: SavedSchedule) => {
    if (expandedTableId === item.id) {
      setExpandedTableId(null);
      return;
    }
    setExpandedTableId(item.id);
    const existing = previewByTarget[item.targetTitle];
    if (existing && (existing.loading || existing.lessons.length > 0)) {
      return;
    }

    setPreviewByTarget((prev) => ({
      ...prev,
      [item.targetTitle]: { loading: true, error: null, lessons: [] },
    }));

    const today = getTodayMskIso();
    const to = addDaysIso(today, 7);
    const canonicalTarget = getCanonicalScheduleTarget(item) || item.targetTitle;

    try {
      const res = await getSchedule({ target: canonicalTarget, from: today, to });
      setPreviewByTarget((prev) => ({
        ...prev,
        [item.targetTitle]: {
          loading: false,
          error: null,
          lessons: res.lessons || [],
          source: res.source,
        },
      }));
    } catch (err) {
      setPreviewByTarget((prev) => ({
        ...prev,
        [item.targetTitle]: {
          loading: false,
          error: err instanceof ApiError ? err.message : 'Не удалось загрузить расписание',
          lessons: [],
        },
      }));
    }
  };

  return (
    <div className={isMobile ? 'm-page-pad' : 'pulse-card'}>
      <div className="pulse-card-header" style={{ flexWrap: 'wrap', marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {isMobile && onBack && (
            <button
              type="button"
              className="pulse-back-icon-btn"
              onClick={onBack}
              aria-label="Назад"
            >
              <ArrowLeftOutlined />
            </button>
          )}
          <h1 className={isMobile ? 'm-page-title' : 'pulse-page-title'}>Мои расписания</h1>
        </div>

        <div className="pulse-header-actions">
          {isMobile ? (
            <>
              <button
                type="button"
                className="pulse-btn pulse-btn-icon"
                onClick={onOpenNotifications}
                aria-label="Уведомления"
              >
                <BellOutlined />
              </button>
              <button
                type="button"
                className="pulse-btn pulse-btn-icon"
                onClick={onOpenCompare}
                aria-label="Сравнение расписаний"
              >
                <SwapOutlined />
              </button>
            </>
          ) : (
            <>
              <button type="button" className="pulse-btn" onClick={onOpenNotifications}>
                <BellOutlined />
                <span>Уведомления</span>
              </button>
              <button type="button" className="pulse-btn" onClick={onOpenCompare}>
                <SwapOutlined />
                <span>Сравнение расписаний</span>
              </button>
            </>
          )}
        </div>
      </div>

      {prefsError && (
        <div className="pulse-alert-error" style={{ marginBottom: 12 }}>
          {prefsError}
        </div>
      )}

      {/* Target filter chips */}
      <div className="pulse-filter-pills" style={{ marginBottom: 10 }}>
        {(
          [
            { id: 'all', label: 'Все' },
            { id: 'group', label: 'Группы' },
            { id: 'teacher', label: 'Преподаватели' },
            { id: 'auditorium', label: 'Аудитории' },
          ] as const
        ).map((f) => (
          <button
            key={f.id}
            type="button"
            className={`pulse-filter-pill ${targetFilter === f.id ? 'is-active' : ''}`}
            onClick={() => {
              setTargetFilter(f.id);
              setFocused(true);
            }}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Live Search Box */}
      <div style={{ position: 'relative', marginBottom: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <SearchOutlined
            style={{ color: 'var(--ant-color-text-tertiary)', position: 'absolute', left: 12 }}
          />
          <input
            type="text"
            className="pulse-input"
            style={{ paddingLeft: 36, height: isMobile ? 38 : 34 }}
            placeholder="Поиск группы, преподавателя или аудитории МИРЭА..."
            value={query}
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 180)}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!focused) setFocused(true);
            }}
          />
        </div>

        {focused && (
          <div className="search-dropdown" style={{ top: isMobile ? 42 : 38, maxHeight: 280, overflowY: 'auto' }}>
            {searching ? (
              <div className="group-picker-status">
                <LoadingOutlined style={{ marginRight: 8 }} />
                Поиск в расписании МИРЭА...
              </div>
            ) : searchError ? (
              <div className="group-picker-status is-error">{searchError}</div>
            ) : filteredResults.length === 0 ? (
              <div className="group-picker-status">
                {query.trim()
                  ? 'Совпадений не найдено (или уже добавлены)'
                  : 'Начните вводить номер группы или фамилию'}
              </div>
            ) : (
              filteredResults.map((target) => (
                <button
                  key={`${target.id}-${target.targetTitle}`}
                  type="button"
                  className="search-dropdown-item"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onAddSchedule(toSavedSchedule(target));
                    setQuery('');
                    setFocused(false);
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 500 }}>{target.targetTitle}</div>
                    <div style={{ fontSize: 12, color: 'var(--ant-color-text-tertiary)' }}>
                      {target.fullTitle && target.fullTitle !== target.targetTitle
                        ? `${target.fullTitle} · `
                        : ''}
                      {kindLabel(target.kind)}
                    </div>
                  </div>
                  <PlusOutlined style={{ color: 'var(--ant-color-primary)' }} />
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {savedSchedules.length === 0 ? (
        <div className="empty-day-card">
          Нет сохранённых расписаний — воспользуйтесь поиском выше, чтобы закрепить группу, преподавателя или аудиторию.
        </div>
      ) : (
        <div className="schedule-list">
          {savedSchedules.map((item) => {
            const isTableOpen = expandedTableId === item.id;
            const isActiveGroup =
              item.kind === 'group' &&
              item.targetTitle.toLowerCase() === activeGroup.toLowerCase();
            const preview = previewByTarget[item.targetTitle];

            return (
              <div key={item.id} className="lesson-card">
                <div className="lesson-card-top" style={{ flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 16, fontWeight: 600 }}>{item.targetTitle}</span>
                      {isActiveGroup && (
                        <span className="nfc-status-pill">
                          <CheckCircleOutlined style={{ marginRight: 4 }} />
                          Активная группа
                        </span>
                      )}
                    </div>
                    <div
                      style={{
                        fontSize: 13,
                        color: 'var(--ant-color-text-tertiary)',
                        marginTop: 2,
                      }}
                    >
                      {item.subtitle || kindLabel(item.kind)}
                      {item.fullTitle && item.fullTitle !== item.targetTitle
                        ? ` · ${item.fullTitle}`
                        : ''}
                    </div>
                  </div>

                  {isMobile ? (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {item.kind === 'group' && !isActiveGroup && (
                        <button
                          type="button"
                          className="pulse-btn pulse-btn-primary"
                          style={{ height: 34, padding: '0 10px', fontSize: 12 }}
                          disabled={savingPrefs}
                          onClick={() => onSelectActiveGroup(item.targetTitle)}
                        >
                          Сделать активной
                        </button>
                      )}
                      <button
                        type="button"
                        className={`pulse-btn pulse-btn-icon ${isTableOpen ? 'is-selected-btn' : ''}`}
                        style={{ width: 34, height: 34 }}
                        title="Расписание на неделю"
                        onClick={() => handleToggleTablePreview(item)}
                      >
                        <CalendarOutlined />
                      </button>
                      <button
                        type="button"
                        className="pulse-btn pulse-btn-icon"
                        style={{
                          width: 34,
                          height: 34,
                          color: '#dc4446',
                          borderColor: 'rgba(220, 68, 70, 0.45)',
                        }}
                        title="Убрать"
                        disabled={savingPrefs}
                        onClick={() => onRemoveSchedule(item.id)}
                      >
                        <CloseOutlined />
                      </button>
                    </div>
                  ) : (
                    <div className="pulse-header-actions" style={{ flexWrap: 'wrap' }}>
                      {item.kind === 'group' && !isActiveGroup && (
                        <button
                          type="button"
                          className="pulse-btn pulse-btn-primary"
                          disabled={savingPrefs}
                          onClick={() => onSelectActiveGroup(item.targetTitle)}
                        >
                          <CheckCircleOutlined />
                          <span>Сделать активной группой</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className={`pulse-btn ${isTableOpen ? 'is-selected-btn' : ''}`}
                        onClick={() => handleToggleTablePreview(item)}
                      >
                        <TableOutlined />
                        <span>Ближайшие пары</span>
                      </button>
                      <button
                        type="button"
                        className="pulse-btn"
                        disabled={savingPrefs}
                        onClick={() => onRemoveSchedule(item.id)}
                      >
                        <DeleteOutlined />
                        <span>Убрать</span>
                      </button>
                    </div>
                  )}
                </div>

                {isTableOpen && (
                  <div className="detail-subbox" style={{ overflowX: 'auto' }}>
                    {preview?.loading ? (
                      <div style={{ padding: 12, fontSize: 13, color: 'var(--ant-color-text-secondary)' }}>
                        <LoadingOutlined style={{ marginRight: 8 }} />
                        Загрузка расписания на 7 дней...
                      </div>
                    ) : preview?.error ? (
                      <div style={{ color: '#ff7875', fontSize: 13 }}>{preview.error}</div>
                    ) : !preview || preview.lessons.length === 0 ? (
                      <div style={{ fontSize: 13, color: 'var(--ant-color-text-tertiary)' }}>
                        На ближайшие 7 дней занятий не найдено.
                      </div>
                    ) : (
                      <>
                        <div
                          style={{
                            fontSize: 12,
                            color: 'var(--ant-color-text-tertiary)',
                            marginBottom: 8,
                            display: 'flex',
                            justifyContent: 'space-between',
                          }}
                        >
                          <span>Занятия на ближайшие 7 дней ({preview.lessons.length})</span>
                          {preview.source && <span>Источник: {preview.source}</span>}
                        </div>
                        <table className="pulse-table">
                          <thead>
                            <tr>
                              <th>Дата</th>
                              <th>Время</th>
                              <th>Тип</th>
                              <th>Дисциплина</th>
                              <th>Аудитория</th>
                            </tr>
                          </thead>
                          <tbody>
                            {preview.lessons.slice(0, 14).map((l) => (
                              <tr key={l.id}>
                                <td style={{ whiteSpace: 'nowrap' }}>
                                  {l.dateIso ? formatRuDate(l.dateIso) : '—'}
                                </td>
                                <td style={{ whiteSpace: 'nowrap' }}>
                                  {l.timeStart} – {l.timeEnd}
                                </td>
                                <td>{l.type}</td>
                                <td>{l.subject}</td>
                                <td>{l.room || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
