import React, { useMemo, useState } from 'react';
import {
  ArrowLeftOutlined,
  BellOutlined,
  CalendarOutlined,
  CloseOutlined,
  DeleteOutlined,
  FileAddOutlined,
  HistoryOutlined,
  PlusOutlined,
  SearchOutlined,
  SwapOutlined,
  TableOutlined,
} from '@ant-design/icons';
import { SEARCHABLE_SCHEDULES } from '../data/pulseData';
import { SavedScheduleItem } from '../types';

interface MyScheduleViewProps {
  isMobile?: boolean;
  onBack?: () => void;
  savedSchedules: SavedScheduleItem[];
  onAddSchedule: (item: SavedScheduleItem) => void;
  onRemoveSchedule: (id: string) => void;
  onOpenNotifications: () => void;
  onOpenCompare: () => void;
}

export const MyScheduleView: React.FC<MyScheduleViewProps> = ({
  isMobile = false,
  onBack,
  savedSchedules,
  onAddSchedule,
  onRemoveSchedule,
  onOpenNotifications,
  onOpenCompare,
}) => {
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [expandedMode, setExpandedMode] = useState<Record<string, 'changes' | 'table' | null>>({});

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const savedIds = new Set(savedSchedules.map((s) => s.id));
    return SEARCHABLE_SCHEDULES.filter(
      (s) =>
        !savedIds.has(s.id) &&
        (!q || s.title.toLowerCase().includes(q) || s.subtitle.toLowerCase().includes(q))
    );
  }, [query, savedSchedules]);

  const canAddCustom =
    query.trim().length >= 2 &&
    !savedSchedules.some((s) => s.title.toLowerCase() === query.trim().toLowerCase()) &&
    !suggestions.some((s) => s.title.toLowerCase() === query.trim().toLowerCase());

  const handleAddCustom = () => {
    const label = query.trim();
    if (!label) return;
    const id = `custom-${label.toLowerCase().replace(/[^a-zа-я0-9]+/gi, '-')}`;
    onAddSchedule({
      id,
      title: label,
      kind: 'group',
      subtitle: 'Добавленное расписание · РТУ МИРЭА',
      recentChanges: ['Изменений за последние 7 дней нет'],
    });
    setQuery('');
    setFocused(false);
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
                <CalendarOutlined />
              </button>
            </>
          ) : (
            <>
              <button type="button" className="pulse-btn" onClick={onOpenNotifications}>
                <BellOutlined />
                <span>Push-уведомления</span>
              </button>
              <button type="button" className="pulse-btn" onClick={onOpenCompare}>
                <SwapOutlined />
                <span>Сравнение расписаний</span>
              </button>
            </>
          )}
        </div>
      </div>

      <div style={{ position: 'relative', marginBottom: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <SearchOutlined
            style={{ color: 'var(--ant-color-text-tertiary)', position: 'absolute', left: 12 }}
          />
          <input
            type="text"
            className="pulse-input"
            style={{ paddingLeft: 36, height: isMobile ? 38 : 32 }}
            placeholder="Введите номер группы, аудиторию или ФИО преподавателя"
            value={query}
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 160)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canAddCustom) {
                e.preventDefault();
                handleAddCustom();
              }
            }}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {focused && (suggestions.length > 0 || canAddCustom) && (
          <div className="search-dropdown">
            {suggestions.map((item) => (
              <button
                key={item.id}
                type="button"
                className="search-dropdown-item"
                onMouseDown={() => {
                  onAddSchedule(item);
                  setQuery('');
                  setFocused(false);
                }}
              >
                <div>
                  <div style={{ fontWeight: 500 }}>{item.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--ant-color-text-tertiary)' }}>
                    {item.subtitle}
                  </div>
                </div>
                <PlusOutlined style={{ color: '#1668dc' }} />
              </button>
            ))}

            {canAddCustom && (
              <button
                type="button"
                className="search-dropdown-item"
                onMouseDown={handleAddCustom}
              >
                <div>
                  <div style={{ fontWeight: 500 }}>Добавить «{query.trim()}»</div>
                  <div style={{ fontSize: 12, color: 'var(--ant-color-text-tertiary)' }}>
                    Сохранить в список моих расписаний
                  </div>
                </div>
                <PlusOutlined style={{ color: '#49aa19' }} />
              </button>
            )}
          </div>
        )}
      </div>

      {savedSchedules.length === 0 ? (
        <div className="empty-day-card">
          Нет сохранённых расписаний — воспользуйтесь поиском выше.
        </div>
      ) : (
        <div className="schedule-list">
          {savedSchedules.map((item) => {
            const mode = expandedMode[item.id] || null;
            return (
              <div key={item.id} className="lesson-card">
                <div className="lesson-card-top" style={{ flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ fontSize: 16, fontWeight: 600 }}>{item.title}</div>
                    {!isMobile && (
                      <div
                        style={{
                          fontSize: 13,
                          color: 'var(--ant-color-text-tertiary)',
                          marginTop: 2,
                        }}
                      >
                        {item.subtitle}
                      </div>
                    )}
                  </div>

                  {isMobile ? (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className={`pulse-btn pulse-btn-icon ${mode === 'changes' ? 'is-selected-btn' : ''}`}
                        style={{ width: 36, height: 36 }}
                        title="Изменения"
                        onClick={() =>
                          setExpandedMode((m) => ({
                            ...m,
                            [item.id]: mode === 'changes' ? null : 'changes',
                          }))
                        }
                      >
                        <FileAddOutlined />
                      </button>
                      <button
                        type="button"
                        className={`pulse-btn pulse-btn-icon ${mode === 'table' ? 'is-selected-btn' : ''}`}
                        style={{ width: 36, height: 36 }}
                        title="Табличный вид"
                        onClick={() =>
                          setExpandedMode((m) => ({
                            ...m,
                            [item.id]: mode === 'table' ? null : 'table',
                          }))
                        }
                      >
                        <CalendarOutlined />
                      </button>
                      <button
                        type="button"
                        className="pulse-btn pulse-btn-icon"
                        style={{
                          width: 36,
                          height: 36,
                          color: '#dc4446',
                          borderColor: 'rgba(220, 68, 70, 0.45)',
                        }}
                        title="Убрать"
                        onClick={() => onRemoveSchedule(item.id)}
                      >
                        <CloseOutlined />
                      </button>
                    </div>
                  ) : (
                    <div className="pulse-header-actions" style={{ flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="pulse-btn"
                        onClick={() =>
                          setExpandedMode((m) => ({
                            ...m,
                            [item.id]: mode === 'changes' ? null : 'changes',
                          }))
                        }
                      >
                        <HistoryOutlined />
                        <span>Изменения</span>
                      </button>
                      <button
                        type="button"
                        className="pulse-btn"
                        onClick={() =>
                          setExpandedMode((m) => ({
                            ...m,
                            [item.id]: mode === 'table' ? null : 'table',
                          }))
                        }
                      >
                        <TableOutlined />
                        <span>Табличный вид</span>
                      </button>
                      <button
                        type="button"
                        className="pulse-btn"
                        onClick={() => onRemoveSchedule(item.id)}
                      >
                        <DeleteOutlined />
                        <span>Убрать</span>
                      </button>
                    </div>
                  )}
                </div>

                {mode === 'changes' && (
                  <div className="detail-subbox">
                    {item.recentChanges.map((ch) => (
                      <div
                        key={ch}
                        style={{
                          fontSize: 13,
                          color: 'var(--ant-color-text-secondary)',
                          marginBottom: 4,
                        }}
                      >
                        • {ch}
                      </div>
                    ))}
                  </div>
                )}

                {mode === 'table' && (
                  <div className="detail-subbox" style={{ overflowX: 'auto' }}>
                    <table className="pulse-table">
                      <thead>
                        <tr>
                          <th>День</th>
                          <th>Пара</th>
                          <th>Дисциплина</th>
                          <th>Аудитория</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td>Ср</td>
                          <td>09:00 – 10:30</td>
                          <td>Инструменты девопс (ПР)</td>
                          <td>В-401-2</td>
                        </tr>
                        <tr>
                          <td>Чт</td>
                          <td>09:00 – 12:10</td>
                          <td>Создание программного обеспечения (ПР)</td>
                          <td>В-401-2</td>
                        </tr>
                        <tr>
                          <td>Сб</td>
                          <td>12:40 – 14:10</td>
                          <td>Технологии разработки приложений (ПР)</td>
                          <td>В-401-1</td>
                        </tr>
                      </tbody>
                    </table>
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
