import React, { useEffect, useRef, useState } from 'react';
import {
  CheckOutlined,
  DownOutlined,
  LoadingOutlined,
  SearchOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { ApiError, searchSchedule } from '../api/client';
import { ScheduleTarget } from '../types';

interface GroupSearchPickerProps {
  activeGroup: string;
  onSelectGroup: (groupTitle: string) => void;
  variant?: 'pill' | 'inline';
  disabled?: boolean;
}

export const GroupSearchPicker: React.FC<GroupSearchPickerProps> = ({
  activeGroup,
  onSelectGroup,
  variant = 'pill',
  disabled = false,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<ScheduleTarget[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await searchSchedule(query.trim(), 'group', controller.signal);
        setItems(res.items || []);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof ApiError ? err.message : 'Ошибка поиска групп');
      } finally {
        setLoading(false);
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  const handleChoose = (title: string) => {
    setOpen(false);
    setQuery('');
    if (title && title !== activeGroup) {
      onSelectGroup(title);
    }
  };

  if (variant === 'inline') {
    return (
      <div ref={rootRef} className="group-picker-inline">
        <div className="group-search-input-wrap">
          <SearchOutlined className="group-search-icon" />
          <input
            type="text"
            className="pulse-input"
            style={{ paddingLeft: 34 }}
            placeholder={`Сменить группу (сейчас ${activeGroup})...`}
            value={query}
            disabled={disabled}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!open) setOpen(true);
            }}
          />
        </div>

        {open && (
          <div className="search-dropdown group-picker-dropdown">
            {loading && (
              <div className="group-picker-status">
                <LoadingOutlined style={{ marginRight: 8 }} />
                Поиск групп МИРЭА...
              </div>
            )}
            {!loading && error && <div className="group-picker-status is-error">{error}</div>}
            {!loading && !error && items.length === 0 && (
              <div className="group-picker-status">Группы по запросу не найдены</div>
            )}
            {!loading &&
              !error &&
              items.map((item) => {
                const isSelected = item.targetTitle === activeGroup;
                return (
                  <button
                    key={`${item.id}-${item.targetTitle}`}
                    type="button"
                    className="search-dropdown-item"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleChoose(item.targetTitle);
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 500 }}>{item.targetTitle}</div>
                      {item.fullTitle && item.fullTitle !== item.targetTitle && (
                        <div style={{ fontSize: 12, color: 'var(--ant-color-text-tertiary)' }}>
                          {item.fullTitle}
                        </div>
                      )}
                    </div>
                    {isSelected && <CheckOutlined style={{ color: 'var(--ant-color-primary)' }} />}
                  </button>
                );
              })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="group-picker-pill-host">
      <button
        type="button"
        disabled={disabled}
        className="group-switcher-pill"
        onClick={() => setOpen((v) => !v)}
        title="Сменить активную учебную группу"
      >
        <TeamOutlined />
        <span>{activeGroup}</span>
        <DownOutlined style={{ fontSize: 10, opacity: 0.75 }} />
      </button>

      {open && (
        <div className="group-switcher-popover">
          <div className="group-search-input-wrap" style={{ marginBottom: 8 }}>
            <SearchOutlined className="group-search-icon" />
            <input
              type="text"
              className="pulse-input"
              style={{ paddingLeft: 34 }}
              placeholder="Найти группу (напр. ЭФБО-17-24)..."
              value={query}
              autoFocus
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="group-switcher-list">
            {loading && (
              <div className="group-picker-status">
                <LoadingOutlined style={{ marginRight: 8 }} />
                Загрузка расписания...
              </div>
            )}
            {!loading && error && <div className="group-picker-status is-error">{error}</div>}
            {!loading && !error && items.length === 0 && (
              <div className="group-picker-status">Ничего не найдено</div>
            )}
            {!loading &&
              !error &&
              items.map((item) => {
                const isSelected = item.targetTitle === activeGroup;
                return (
                  <button
                    key={`${item.id}-${item.targetTitle}`}
                    type="button"
                    className={`profile-pop-item ${isSelected ? 'is-active' : ''}`}
                    onClick={() => handleChoose(item.targetTitle)}
                  >
                    <span>{item.targetTitle}</span>
                    {isSelected && <CheckOutlined style={{ fontSize: 12 }} />}
                  </button>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
};
