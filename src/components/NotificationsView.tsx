import React, { useMemo, useState } from 'react';
import { ArrowLeftOutlined, CloseOutlined, SettingOutlined } from '@ant-design/icons';
import { NotificationItem } from '../types';

interface NotificationsViewProps {
  notifications: NotificationItem[];
  onMarkAllRead: () => void;
  onMarkOneRead: (id: string) => void;
  onNavigate: (path: string) => void;
  onBack: () => void;
}

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  notifications,
  onMarkAllRead,
  onMarkOneRead,
  onNavigate,
  onBack,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [prefs, setPrefs] = useState({
    acs: true,
    visiting: true,
    schedule: true,
    reservations: true,
  });

  const grouped = useMemo(() => {
    const map = new Map<string, NotificationItem[]>();
    for (const n of notifications) {
      const list = map.get(n.dateGroup) || [];
      list.push(n);
      map.set(n.dateGroup, list);
    }
    return Array.from(map.entries());
  }, [notifications]);

  return (
    <>
      <div className="pulse-card">
        <div className="pulse-card-header" style={{ marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className="pulse-back-icon-btn"
              onClick={onBack}
              aria-label="Назад"
            >
              <ArrowLeftOutlined />
            </button>
            <h1 className="pulse-page-title">Уведомления</h1>
          </div>

          <div className="pulse-header-actions">
            <button type="button" className="pulse-btn" onClick={onMarkAllRead}>
              Прочитать все
            </button>
            <button
              type="button"
              className="pulse-btn pulse-btn-icon"
              onClick={() => setSettingsOpen(true)}
              title="Настройка уведомлений"
              aria-label="Настройка уведомлений"
            >
              <SettingOutlined />
            </button>
          </div>
        </div>

        <div className="notif-groups">
          {grouped.map(([dateGroup, items]) => (
            <div key={dateGroup} className="notif-group">
              <div className="notif-date-label">{dateGroup}</div>
              <div className="notif-list">
                {items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="notif-card"
                    onClick={() => {
                      onMarkOneRead(item.id);
                      if (item.targetPath) onNavigate(item.targetPath);
                    }}
                  >
                    <div className="notif-card-head">
                      <span className="notif-card-title">{item.title}</span>
                      <span className="notif-card-time">{item.time}</span>
                    </div>
                    <div className="notif-card-body">{item.body}</div>
                    {item.unread && <span className="notif-unread-dot" />}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {settingsOpen && (
        <div
          className="pulse-modal-backdrop"
          onClick={() => setSettingsOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div className="pulse-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pulse-modal-header">
              <h3 className="pulse-modal-title">Настройка уведомлений</h3>
              <button
                type="button"
                className="pulse-btn pulse-btn-icon"
                onClick={() => setSettingsOpen(false)}
                aria-label="Закрыть"
              >
                <CloseOutlined />
              </button>
            </div>
            <div className="detail-rows">
              {[
                { key: 'acs', label: 'События СКУД и пропуск' },
                { key: 'visiting', label: 'Доступ к выставлению отметок' },
                { key: 'schedule', label: 'Изменения в расписании' },
                { key: 'reservations', label: 'Бронирования Проектной зоны' },
              ].map((row) => {
                const k = row.key as keyof typeof prefs;
                return (
                  <div key={row.key} className="detail-row">
                    <span className="detail-label">{row.label}</span>
                    <button
                      type="button"
                      className={`pulse-btn ${prefs[k] ? 'is-selected-btn' : ''}`}
                      onClick={() => setPrefs((p) => ({ ...p, [k]: !p[k] }))}
                    >
                      {prefs[k] ? 'Вкл' : 'Выкл'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
