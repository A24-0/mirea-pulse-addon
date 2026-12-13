import React, { useMemo, useState } from 'react';
import {
  ArrowLeftOutlined,
  CalendarOutlined,
  CloseOutlined,
  ControlOutlined,
  CreditCardOutlined,
  InboxOutlined,
  LoginOutlined,
  LogoutOutlined,
} from '@ant-design/icons';
import { AcsEvent } from '../types';

interface AcsViewProps {
  onBack: () => void;
  onOpenDigitalPass: () => void;
}

const ACS_EVENTS_SEED: AcsEvent[] = [
  {
    id: 'acs-1',
    dateIso: '2026-12-12',
    time: '12:24',
    direction: 'in',
    campus: 'Вернадского 78',
    checkpoint: 'Главный вход · Турникет №4',
  },
  {
    id: 'acs-2',
    dateIso: '2026-12-12',
    time: '14:07',
    direction: 'out',
    campus: 'Вернадского 78',
    checkpoint: 'Главный вход · Турникет №2',
  },
  {
    id: 'acs-3',
    dateIso: '2026-12-10',
    time: '08:49',
    direction: 'in',
    campus: 'Вернадского 78',
    checkpoint: 'Главный вход · Турникет №1',
  },
  {
    id: 'acs-4',
    dateIso: '2026-12-10',
    time: '17:58',
    direction: 'out',
    campus: 'Вернадского 78',
    checkpoint: 'Главный вход · Турникет №3',
  },
  {
    id: 'acs-5',
    dateIso: '2026-12-09',
    time: '08:52',
    direction: 'in',
    campus: 'Вернадского 78',
    checkpoint: 'Главный вход · Турникет №5',
  },
  {
    id: 'acs-6',
    dateIso: '2026-12-09',
    time: '16:02',
    direction: 'out',
    campus: 'Вернадского 78',
    checkpoint: 'Главный вход · Турникет №2',
  },
];

function formatRu(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

export const AcsView: React.FC<AcsViewProps> = ({ onBack, onOpenDigitalPass }) => {
  const [dateFrom, setDateFrom] = useState('2026-12-13');
  const [dateTo, setDateTo] = useState('2026-12-13');
  const [filterOpen, setFilterOpen] = useState(false);
  const [directionFilter, setDirectionFilter] = useState<'all' | 'in' | 'out'>('all');
  const [alertVisible, setAlertVisible] = useState(true);

  const events = useMemo(() => {
    return ACS_EVENTS_SEED.filter((ev) => {
      if (ev.dateIso < dateFrom || ev.dateIso > dateTo) return false;
      if (directionFilter !== 'all' && ev.direction !== directionFilter) return false;
      return true;
    });
  }, [dateFrom, dateTo, directionFilter]);

  return (
    <div className="pulse-card">
      <div className="pulse-card-header" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            className="pulse-back-icon-btn"
            onClick={onBack}
            aria-label="Назад"
          >
            <ArrowLeftOutlined />
          </button>
          <h1 className="pulse-page-title">Мой пропуск</h1>
        </div>

        <button
          type="button"
          className="pulse-btn"
          style={{ position: 'relative' }}
          onClick={onOpenDigitalPass}
        >
          <CreditCardOutlined />
          <span>NFC-пропуск</span>
          <span className="pulse-btn-red-dot" />
        </button>
      </div>

      {/* Date Range Bar + Filter Button */}
      <div className="acs-toolbar">
        <div className="acs-range-box">
          <input
            type="date"
            className="acs-date-input"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Дата с"
          />
          <span className="acs-range-arrow">→</span>
          <input
            type="date"
            className="acs-date-input"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Дата по"
          />
          <CalendarOutlined className="acs-range-icon" />
        </div>

        <button
          type="button"
          className={`pulse-btn pulse-btn-icon ${filterOpen ? 'is-selected-btn' : ''}`}
          onClick={() => setFilterOpen((v) => !v)}
          title="Фильтры и быстрые периоды"
          aria-label="Фильтры"
        >
          <ControlOutlined />
        </button>
      </div>

      {filterOpen && (
        <div className="acs-filter-bar">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="pulse-btn"
              onClick={() => {
                setDateFrom('2026-12-13');
                setDateTo('2026-12-13');
              }}
            >
              Сегодня (13.12)
            </button>
            <button
              type="button"
              className="pulse-btn"
              onClick={() => {
                setDateFrom('2026-12-07');
                setDateTo('2026-12-13');
              }}
            >
              За неделю (07.12 – 13.12)
            </button>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {(['all', 'in', 'out'] as const).map((dir) => (
              <button
                key={dir}
                type="button"
                className={`pulse-btn ${directionFilter === dir ? 'is-selected-btn' : ''}`}
                onClick={() => setDirectionFilter(dir)}
              >
                {dir === 'all' ? 'Все' : dir === 'in' ? 'Вход' : 'Выход'}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Events list or exact empty state */}
      {events.length === 0 ? (
        <div className="acs-empty-state">
          <InboxOutlined className="acs-empty-icon" />
          <div className="acs-empty-text">Нет событий</div>
        </div>
      ) : (
        <div className="acs-events-list">
          {events.map((ev) => (
            <div key={ev.id} className="acs-event-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span className={`acs-dir-badge ${ev.direction === 'in' ? 'is-in' : 'is-out'}`}>
                  {ev.direction === 'in' ? <LoginOutlined /> : <LogoutOutlined />}
                </span>
                <div>
                  <div style={{ fontWeight: 500 }}>
                    {ev.direction === 'in' ? 'Вход в кампус' : 'Выход из кампуса'} · {ev.campus}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ant-color-text-tertiary)' }}>
                    {ev.checkpoint}
                  </div>
                </div>
              </div>
              <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                <div style={{ fontWeight: 600 }}>{ev.time}</div>
                <div style={{ fontSize: 12, color: 'var(--ant-color-text-tertiary)' }}>
                  {formatRu(ev.dateIso)}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {alertVisible && (
        <div className="pulse-alert-info" role="alert">
          <span>Если данные не соответствуют действительности, обратитесь в бюро пропусков</span>
          <button
            type="button"
            className="pulse-alert-close"
            onClick={() => setAlertVisible(false)}
            aria-label="Закрыть уведомление"
          >
            <CloseOutlined />
          </button>
        </div>
      )}
    </div>
  );
};
