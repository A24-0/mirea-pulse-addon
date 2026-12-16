import React, { useMemo, useState } from 'react';
import {
  ArrowLeftOutlined,
  CalendarOutlined,
  CameraOutlined,
  CheckCircleOutlined,
  CloseOutlined,
  EnvironmentOutlined,
  LaptopOutlined,
  MoreOutlined,
  SearchOutlined,
  ToolOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import { EquipmentItem, ReservationBooking } from '../types';

interface ReservationsViewProps {
  isMobile?: boolean;
  onBack: () => void;
  onOpenLocationOnMap: () => void;
}

const EQUIPMENT_SEED: EquipmentItem[] = [
  {
    id: 'eq-1',
    title: 'Объектив для фотокамер Canon EF 16-35mm f/2.8L III USM',
    category: 'Фото и Видео',
    tags: ['Для сотрудников', 'Фото и Видео', 'Объектив'],
    isNew: true,
    available: true,
    accentColor: '#1e293b',
    specs: 'Широкоугольный зум-объектив L-серии, байонет EF, диафрагма f/2.8.',
  },
  {
    id: 'eq-2',
    title: 'Объектив для фотокамер Canon EF 24-70mm f/2.8L II USM',
    category: 'Фото и Видео',
    tags: ['Для сотрудников', 'Фото и Видео', 'Объектив'],
    isNew: true,
    available: true,
    accentColor: '#1f2937',
    specs: 'Стандартный профессиональный зум-объектив для репортажной и студийной съёмки.',
  },
  {
    id: 'eq-3',
    title: 'Объектив для фотокамер Canon EF 70-200mm f/2.8L IS III USM',
    category: 'Фото и Видео',
    tags: ['Для сотрудников', 'Фото и Видео', 'Объектив'],
    isNew: true,
    available: true,
    accentColor: '#27272a',
    specs: 'Телеобъектив со стабилизацией изображения 3.5 ступени.',
  },
  {
    id: 'eq-4',
    title: 'Фотокамера цифровая Canon EOS R6 Body',
    category: 'Фото и Видео',
    tags: ['Для сотрудников', 'Фото и Видео', 'Камера'],
    isNew: true,
    available: true,
    accentColor: '#18181b',
    specs: 'Полнокадровая беззеркальная камера 20 Мп, 4K 60fps, Dual Pixel CMOS AF II.',
  },
  {
    id: 'eq-5',
    title: 'Док-станция ATEN UH 3240',
    category: 'Компьютеры',
    tags: ['Для студентов', 'Периферия', 'USB-C'],
    isNew: true,
    available: true,
    accentColor: '#1e3a5f',
    specs: 'USB-C док-станция с Dual HDMI, Power Delivery 100W, Gigabit Ethernet.',
  },
  {
    id: 'eq-6',
    title: 'Микроконтроллер Рудирон (учебный набор)',
    category: 'Электроника',
    tags: ['Для студентов', 'Микроконтроллеры', 'Электроника'],
    isNew: true,
    available: true,
    accentColor: '#451a03',
    specs: 'Российская отладочная плата с набором датчиков, светодиодов и макетной платой.',
  },
  {
    id: 'eq-7',
    title: '3D-принтер Bambu Lab X1-Carbon',
    category: 'Прототипирование',
    tags: ['Для студентов', '3D-печать', 'Прототипирование'],
    available: true,
    accentColor: '#0f2942',
    specs: 'Высокоскоростной FDM 3D-принтер с AMS-системой, PLA/PETG/ABS.',
  },
  {
    id: 'eq-8',
    title: 'VR-гарнитура Meta Quest 3 (128 ГБ)',
    category: 'VR / AR',
    tags: ['Для студентов', 'VR / AR', 'Проекты'],
    available: true,
    accentColor: '#2e1065',
    specs: 'Автономная гарнитура смешанной реальности с контроллерами Touch Plus.',
  },
];

const LS_BOOKINGS_KEY = 'new_pulse_bookings_v1';

export const ReservationsView: React.FC<ReservationsViewProps> = ({
  isMobile = false,
  onBack,
  onOpenLocationOnMap,
}) => {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<'catalog' | 'my'>('catalog');
  const [selectedEq, setSelectedEq] = useState<EquipmentItem | null>(null);
  const [bookDate, setBookDate] = useState('2026-12-15');
  const [bookSlot, setBookSlot] = useState('12:40 – 14:10');
  const [bookings, setBookings] = useState<ReservationBooking[]>(() => {
    try {
      const raw = localStorage.getItem(LS_BOOKINGS_KEY);
      if (raw) return JSON.parse(raw) as ReservationBooking[];
    } catch {
      // ignore
    }
    return [];
  });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return EQUIPMENT_SEED;
    return EQUIPMENT_SEED.filter(
      (eq) =>
        eq.title.toLowerCase().includes(q) ||
        eq.category.toLowerCase().includes(q) ||
        eq.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [query]);

  const newItems = filtered.filter((e) => e.isNew);
  const otherItems = filtered.filter((e) => !e.isNew);

  const handleConfirmBooking = () => {
    if (!selectedEq) return;
    const next: ReservationBooking = {
      id: `bk-${Date.now()}`,
      equipmentId: selectedEq.id,
      equipmentTitle: selectedEq.title,
      dateIso: bookDate,
      slot: bookSlot,
      status: 'pending',
    };
    const updated = [next, ...bookings];
    setBookings(updated);
    try {
      localStorage.setItem(LS_BOOKINGS_KEY, JSON.stringify(updated));
    } catch {
      // ignore
    }
    setSelectedEq(null);
    setTab('my');
  };

  const handleCancelBooking = (id: string) => {
    const updated = bookings.filter((b) => b.id !== id);
    setBookings(updated);
    try {
      localStorage.setItem(LS_BOOKINGS_KEY, JSON.stringify(updated));
    } catch {
      // ignore
    }
  };

  const renderIcon = (cat: string) => {
    if (cat === 'Фото и Видео') return <CameraOutlined />;
    if (cat === 'Электроника' || cat === 'Прототипирование') return <ToolOutlined />;
    return <LaptopOutlined />;
  };

  return (
    <>
      <div className={isMobile ? 'm-page-pad' : 'pulse-card'}>
        <div className="pulse-card-header" style={{ marginBottom: 16, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              className="pulse-back-icon-btn"
              onClick={tab === 'my' ? () => setTab('catalog') : onBack}
              aria-label="Назад"
            >
              <ArrowLeftOutlined />
            </button>
            <h1 className={isMobile ? 'm-page-title' : 'pulse-page-title'}>
              {tab === 'my' ? 'Мои бронирования' : 'Проектная зона'}
            </h1>
            {tab === 'catalog' && <span className="lesson-pair-pill">В-78</span>}
          </div>

          <div className="pulse-header-actions">
            {isMobile ? (
              <>
                <button
                  type="button"
                  className="pulse-btn pulse-btn-icon"
                  onClick={onOpenLocationOnMap}
                  title="Расположение"
                  aria-label="Расположение"
                >
                  <EnvironmentOutlined />
                </button>
                <button
                  type="button"
                  className={`pulse-btn pulse-btn-icon ${tab === 'my' ? 'is-selected-btn' : ''}`}
                  onClick={() => setTab((t) => (t === 'my' ? 'catalog' : 'my'))}
                  title="Мои бронирования"
                  aria-label="Мои бронирования"
                >
                  <UnorderedListOutlined />
                </button>
                <button
                  type="button"
                  className="pulse-btn pulse-btn-icon"
                  title="Режим работы: Пн–Сб 09:00–20:00"
                  aria-label="Дополнительно"
                >
                  <MoreOutlined />
                </button>
              </>
            ) : (
              <>
                <button type="button" className="pulse-btn" onClick={onOpenLocationOnMap}>
                  <EnvironmentOutlined />
                  <span>Расположение</span>
                </button>
                <button
                  type="button"
                  className={`pulse-btn ${tab === 'my' ? 'is-selected-btn' : ''}`}
                  onClick={() => setTab((t) => (t === 'my' ? 'catalog' : 'my'))}
                >
                  <UnorderedListOutlined />
                  <span>Мои бронирования{bookings.length > 0 ? ` (${bookings.length})` : ''}</span>
                </button>
                <button
                  type="button"
                  className="pulse-btn pulse-btn-icon"
                  title="Режим работы: Пн–Сб 09:00–20:00"
                  aria-label="Дополнительно"
                >
                  <MoreOutlined />
                </button>
              </>
            )}
          </div>
        </div>

        <div className="pulse-alert-warning" role="status">
          Сегодня проектная зона работает с 10:00 до 19:00
        </div>

        {tab === 'my' ? (
          bookings.length === 0 ? (
            <div className="empty-day-card">
              У вас пока нет активных бронирований оборудования. Выберите позицию в каталоге.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {bookings.map((b) => (
                <div key={b.id} className="acs-event-row">
                  <div>
                    <div style={{ fontWeight: 500 }}>{b.equipmentTitle}</div>
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--ant-color-text-tertiary)',
                        marginTop: 4,
                      }}
                    >
                      <CalendarOutlined /> {b.dateIso} · {b.slot} ·{' '}
                      <span style={{ color: 'var(--pulse-success-text)' }}>Ожидает подтверждения</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="pulse-btn"
                    style={{ color: 'var(--pulse-danger-text)', borderColor: '#5c2324' }}
                    onClick={() => handleCancelBooking(b.id)}
                  >
                    Отменить
                  </button>
                </div>
              ))}
            </div>
          )
        ) : (
          <>
            <div style={{ position: 'relative', marginBottom: 20 }}>
              <SearchOutlined
                style={{
                  position: 'absolute',
                  left: 12,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--ant-color-text-tertiary)',
                }}
              />
              <input
                type="text"
                className="pulse-input"
                style={{ paddingLeft: 36, height: 38 }}
                placeholder="Поиск по названию оборудования или категории"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            {newItems.length > 0 && (
              <>
                <div className="res-section-heading">Новое оборудование</div>
                <div className={`res-grid ${isMobile ? 'is-mobile-2col-res' : ''}`}>
                  {newItems.map((eq) => (
                    <button
                      key={eq.id}
                      type="button"
                      className="res-card"
                      onClick={() => setSelectedEq(eq)}
                    >
                      <div
                        className="res-card-thumb"
                        style={{
                          background: `linear-gradient(135deg, ${eq.accentColor}, #111827)`,
                        }}
                      >
                        <span className="res-thumb-icon">{renderIcon(eq.category)}</span>
                        <span className="res-thumb-cat">{eq.category}</span>
                      </div>
                      <div className="res-card-title">{eq.title}</div>
                      <div className="res-card-tags">
                        {isMobile ? (
                          <>
                            <span className="res-tag">{eq.tags[0]}</span>
                            {eq.tags.length > 1 && (
                              <span className="res-tag">+{eq.tags.length - 1}</span>
                            )}
                          </>
                        ) : (
                          eq.tags.map((tag) => (
                            <span key={tag} className="res-tag">
                              {tag}
                            </span>
                          ))
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </>
            )}

            {otherItems.length > 0 && (
              <>
                <div className="res-section-heading" style={{ marginTop: 24 }}>
                  Оборудование для проектов
                </div>
                <div className={`res-grid ${isMobile ? 'is-mobile-2col-res' : ''}`}>
                  {otherItems.map((eq) => (
                    <button
                      key={eq.id}
                      type="button"
                      className="res-card"
                      onClick={() => setSelectedEq(eq)}
                    >
                      <div
                        className="res-card-thumb"
                        style={{
                          background: `linear-gradient(135deg, ${eq.accentColor}, #111827)`,
                        }}
                      >
                        <span className="res-thumb-icon">{renderIcon(eq.category)}</span>
                        <span className="res-thumb-cat">{eq.category}</span>
                      </div>
                      <div className="res-card-title">{eq.title}</div>
                      <div className="res-card-tags">
                        {isMobile ? (
                          <>
                            <span className="res-tag">{eq.tags[0]}</span>
                            {eq.tags.length > 1 && (
                              <span className="res-tag">+{eq.tags.length - 1}</span>
                            )}
                          </>
                        ) : (
                          eq.tags.map((tag) => (
                            <span key={tag} className="res-tag">
                              {tag}
                            </span>
                          ))
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>

      {selectedEq && (
        <div
          className="pulse-modal-backdrop"
          onClick={() => setSelectedEq(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="pulse-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pulse-modal-header">
              <h3 className="pulse-modal-title">Бронирование оборудования</h3>
              <button
                type="button"
                className="pulse-btn pulse-btn-icon"
                onClick={() => setSelectedEq(null)}
                aria-label="Закрыть"
              >
                <CloseOutlined />
              </button>
            </div>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>{selectedEq.title}</div>
            <p
              style={{
                margin: '0 0 14px',
                fontSize: 13,
                color: 'var(--ant-color-text-secondary)',
              }}
            >
              {selectedEq.specs}
            </p>
            <div className="detail-rows" style={{ marginBottom: 16 }}>
              <div className="detail-row">
                <span className="detail-label">Дата</span>
                <input
                  type="date"
                  className="pulse-select"
                  value={bookDate}
                  onChange={(e) => setBookDate(e.target.value)}
                />
              </div>
              <div className="detail-row">
                <span className="detail-label">Временной слот</span>
                <select
                  className="pulse-select"
                  value={bookSlot}
                  onChange={(e) => setBookSlot(e.target.value)}
                >
                  <option value="09:00 – 10:30">09:00 – 10:30</option>
                  <option value="10:40 – 12:10">10:40 – 12:10</option>
                  <option value="12:40 – 14:10">12:40 – 14:10</option>
                  <option value="14:20 – 15:50">14:20 – 15:50</option>
                  <option value="16:20 – 17:50">16:20 – 17:50</option>
                </select>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="pulse-btn" onClick={() => setSelectedEq(null)}>
                Отмена
              </button>
              <button
                type="button"
                className="pulse-btn pulse-btn-primary"
                onClick={handleConfirmBooking}
              >
                <CheckCircleOutlined />
                <span>Забронировать</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
