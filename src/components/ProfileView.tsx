import React, { useState } from 'react';
import {
  BellOutlined,
  BgColorsOutlined,
  CheckOutlined,
  CloseOutlined,
  CreditCardOutlined,
  ExclamationCircleOutlined,
  FileTextOutlined,
  GlobalOutlined,
  HighlightOutlined,
  IdcardOutlined,
  InfoCircleOutlined,
  LogoutOutlined,
  RightOutlined,
  SafetyOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { getQuickServiceById, QUICK_SERVICES } from '../data/quickServices';
import { QuickServiceId, ThemeMode } from '../types';

interface ProfileViewProps {
  coloredTags: boolean;
  onToggleColoredTags: (next: boolean) => void;
  themeMode: ThemeMode;
  onChangeTheme: (mode: ThemeMode) => void;
  quickServiceId: QuickServiceId;
  onChangeQuickService: (id: QuickServiceId) => void;
  unreadNotificationsCount: number;
  onOpenNotifications: () => void;
  onOpenDigitalPass: () => void;
  onResetDemo: () => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  coloredTags,
  onToggleColoredTags,
  themeMode,
  onChangeTheme,
  quickServiceId,
  onChangeQuickService,
  unreadNotificationsCount,
  onOpenNotifications,
  onOpenDigitalPass,
  onResetDemo,
}) => {
  const [lang, setLang] = useState(() => localStorage.getItem('pulse_lang') || 'Английский');
  const [stressSet, setStressSet] = useState(() => localStorage.getItem('pulse_stress') === 'true');
  const [quickDropdownOpen, setQuickDropdownOpen] = useState(false);
  const [themeDropdownOpen, setThemeDropdownOpen] = useState(false);
  const [tagsDropdownOpen, setTagsDropdownOpen] = useState(false);
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [stressModalOpen, setStressModalOpen] = useState(false);
  const [infoModal, setInfoModal] = useState<{ title: string; body: string } | null>(null);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  const activeQuick = getQuickServiceById(quickServiceId);
  const completedOnboarding = 2 + (stressSet ? 1 : 0);

  const themeLabel =
    themeMode === 'dark' ? 'Тёмная' : themeMode === 'light' ? 'Светлая' : 'Системная';

  return (
    <>
      <div className="pulse-card">
        <div className="pulse-card-header" style={{ marginBottom: 20 }}>
          <h1 className="pulse-page-title">Профиль</h1>
          <div className="pulse-header-actions">
            <button
              type="button"
              className="pulse-btn pulse-btn-icon"
              onClick={() => setCardModalOpen(true)}
              title="Карточка студента"
              aria-label="Карточка студента"
            >
              <IdcardOutlined />
            </button>
            <button
              type="button"
              className="pulse-btn pulse-btn-icon"
              style={{ position: 'relative' }}
              onClick={onOpenNotifications}
              title="Уведомления"
              aria-label="Уведомления"
            >
              <BellOutlined />
              {unreadNotificationsCount > 0 && <span className="pulse-btn-red-dot" />}
            </button>
          </div>
        </div>

        {/* User identity header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 20 }}>
          <div className="profile-avatar-square">АД</div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600 }}>Ахмеров Дамир Зинурович</div>
            <div style={{ fontSize: 13, color: 'var(--ant-color-text-tertiary)' }}>
              akhmerov.d.z@edu.mirea.ru
            </div>
          </div>
        </div>

        {/* Onboarding card */}
        <div className="profile-group-box" style={{ marginBottom: 16 }}>
          <div className="profile-list-row">
            <span className="profile-row-left">
              <GlobalOutlined className="profile-row-icon" />
              <span>Выбор языка обучения</span>
            </span>
            <select
              className="profile-inline-select"
              value={lang}
              onChange={(e) => {
                setLang(e.target.value);
                localStorage.setItem('pulse_lang', e.target.value);
              }}
            >
              <option value="Английский">Английский</option>
              <option value="Немецкий">Немецкий</option>
              <option value="Французский">Французский</option>
            </select>
          </div>

          <button
            type="button"
            className="profile-list-row is-clickable"
            onClick={() => setStressModalOpen(true)}
          >
            <span className="profile-row-left">
              <HighlightOutlined className="profile-row-icon" />
              <span>Настройка ударений</span>
            </span>
            <span className="profile-row-right">
              {stressSet ? 'Настроено' : ''}
              <RightOutlined style={{ fontSize: 11 }} />
            </span>
          </button>

          <button
            type="button"
            className="profile-list-row is-clickable"
            onClick={onOpenNotifications}
          >
            <span className="profile-row-left">
              <BellOutlined className="profile-row-icon" />
              <span>Настройка уведомлений</span>
            </span>
            <span className="profile-row-right">
              {unreadNotificationsCount > 0 ? `${unreadNotificationsCount} новых` : 'Включены'}
              <RightOutlined style={{ fontSize: 11 }} />
            </span>
          </button>

          {completedOnboarding < 3 && (
            <div className="profile-onboarding-banner">
              <ExclamationCircleOutlined />
              <div>
                <div>Закончите заполнение профиля</div>
                <div style={{ fontSize: 12, opacity: 0.85 }}>
                  (Заполнено {completedOnboarding} из 3)
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 2-Column Settings Grid */}
        <div className="detail-two-col">
          {/* Left Column */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="profile-group-box">
              <div className="profile-list-row">
                <span className="profile-row-left">
                  <TeamOutlined className="profile-row-icon" />
                  <span style={{ fontWeight: 500 }}>ЭФБО-13-24</span>
                </span>
                <span style={{ color: 'var(--ant-color-text-tertiary)' }}>24Т0752</span>
              </div>
            </div>

            {/* Appearance & Quick Access Card */}
            <div className="profile-group-box" style={{ overflow: 'visible' }}>
              {/* Theme dropdown */}
              <div className="profile-dropdown-host">
                <button
                  type="button"
                  className="profile-list-row is-clickable"
                  onClick={() => {
                    setThemeDropdownOpen((v) => !v);
                    setTagsDropdownOpen(false);
                    setQuickDropdownOpen(false);
                  }}
                >
                  <span className="profile-row-left">
                    <BgColorsOutlined className="profile-row-icon" />
                    <span>Тема оформления</span>
                  </span>
                  <span className="profile-row-right">
                    <span>{themeLabel}</span>
                    <span style={{ fontSize: 12 }}>⌄</span>
                  </span>
                </button>
                {themeDropdownOpen && (
                  <div className="profile-pop-menu">
                    {(
                      [
                        { id: 'light', label: 'Светлая' },
                        { id: 'dark', label: 'Тёмная' },
                        { id: 'system', label: 'Системная' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`profile-pop-item ${themeMode === opt.id ? 'is-active' : ''}`}
                        onClick={() => {
                          onChangeTheme(opt.id);
                          setThemeDropdownOpen(false);
                        }}
                      >
                        <span>{opt.label}</span>
                        {themeMode === opt.id && <CheckOutlined style={{ fontSize: 12 }} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Attendance tags dropdown */}
              <div className="profile-dropdown-host">
                <button
                  type="button"
                  className="profile-list-row is-clickable"
                  onClick={() => {
                    setTagsDropdownOpen((v) => !v);
                    setThemeDropdownOpen(false);
                    setQuickDropdownOpen(false);
                  }}
                >
                  <span className="profile-row-left">
                    <FileTextOutlined className="profile-row-icon" />
                    <span>Отметки посещения</span>
                  </span>
                  <span className="profile-row-right">
                    <span>{coloredTags ? 'Цветные' : 'Монохромные'}</span>
                    <span style={{ fontSize: 12 }}>⌄</span>
                  </span>
                </button>
                {tagsDropdownOpen && (
                  <div className="profile-pop-menu">
                    <button
                      type="button"
                      className={`profile-pop-item ${coloredTags ? 'is-active' : ''}`}
                      onClick={() => {
                        onToggleColoredTags(true);
                        setTagsDropdownOpen(false);
                      }}
                    >
                      <span>Цветные</span>
                      {coloredTags && <CheckOutlined style={{ fontSize: 12 }} />}
                    </button>
                    <button
                      type="button"
                      className={`profile-pop-item ${!coloredTags ? 'is-active' : ''}`}
                      onClick={() => {
                        onToggleColoredTags(false);
                        setTagsDropdownOpen(false);
                      }}
                    >
                      <span>Монохромные</span>
                      {!coloredTags && <CheckOutlined style={{ fontSize: 12 }} />}
                    </button>
                  </div>
                )}
              </div>

              {/* Quick Access dropdown — ALL 7 INTERNAL SERVICES */}
              <div className="profile-dropdown-host">
                <button
                  type="button"
                  className={`profile-list-row is-clickable ${quickDropdownOpen ? 'is-open-row' : ''}`}
                  onClick={() => {
                    setQuickDropdownOpen((v) => !v);
                    setThemeDropdownOpen(false);
                    setTagsDropdownOpen(false);
                  }}
                >
                  <span className="profile-row-left">
                    <span className="profile-row-icon">{activeQuick.icon}</span>
                    <span>Быстрый доступ</span>
                  </span>
                  <span className="profile-row-right">
                    <span>{activeQuick.title}</span>
                    <span style={{ fontSize: 12 }}>⌄</span>
                  </span>
                </button>

                {quickDropdownOpen && (
                  <div className="profile-pop-menu">
                    {QUICK_SERVICES.map((srv) => (
                      <button
                        key={srv.id}
                        type="button"
                        className={`profile-pop-item ${quickServiceId === srv.id ? 'is-active' : ''}`}
                        onClick={() => {
                          onChangeQuickService(srv.id);
                          setQuickDropdownOpen(false);
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                          {srv.icon}
                          <span>{srv.title}</span>
                        </span>
                        {quickServiceId === srv.id && <CheckOutlined style={{ fontSize: 12 }} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right Column */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <button
              type="button"
              className="profile-group-box profile-excuse-card"
              onClick={() =>
                setInfoModal({
                  title: 'Уважительные отсутствия',
                  body: 'Последняя загруженная медицинская справка действует до 23.05.2026 (шифр студента 24Т0752). Подать новую справку можно через Студенческий офис.',
                })
              }
            >
              <div className="profile-list-row" style={{ borderBottom: 'none', paddingBottom: 8 }}>
                <span className="profile-row-left">
                  <FileTextOutlined className="profile-row-icon" />
                  <span style={{ fontWeight: 500 }}>Уважительные отсутствия</span>
                </span>
                <RightOutlined style={{ fontSize: 11, color: 'var(--ant-color-text-tertiary)' }} />
              </div>
              <div className="profile-excuse-meta">
                <div>
                  <div className="profile-excuse-label">Последняя справка</div>
                  <div className="profile-excuse-val">до 23.05.2026</div>
                </div>
                <div>
                  <div className="profile-excuse-label">Шифр студента</div>
                  <div className="profile-excuse-val">24Т0752</div>
                </div>
              </div>
            </button>

            <div className="profile-group-box">
              <button
                type="button"
                className="profile-list-row is-clickable"
                onClick={onOpenDigitalPass}
              >
                <span className="profile-row-left">
                  <CreditCardOutlined className="profile-row-icon" />
                  <span>NFC-пропуск</span>
                </span>
                <span className="profile-row-right">
                  <span>Не активен</span>
                  <RightOutlined style={{ fontSize: 11 }} />
                </span>
              </button>

              <button
                type="button"
                className="profile-list-row is-clickable"
                onClick={() =>
                  setInfoModal({
                    title: 'Инструкция',
                    body: 'Пульс РТУ МИРЭА объединяет электронный журнал посещаемости, QR-сканер, расписание, БРС, интерактивную карту всех 4 кампусов, СКУД и бронирование оборудования Проектной зоны В-78.',
                  })
                }
              >
                <span className="profile-row-left">
                  <FileTextOutlined className="profile-row-icon" />
                  <span>Инструкция</span>
                </span>
                <RightOutlined style={{ fontSize: 11, color: 'var(--ant-color-text-tertiary)' }} />
              </button>

              <button
                type="button"
                className="profile-list-row is-clickable"
                onClick={() =>
                  setInfoModal({
                    title: 'Контакты',
                    body: 'Разработка и поддержка: RTU-TC (https://vk.com/rtu_tc). По вопросам пропусков и расписания обращайтесь в учебный отдел вашего института.',
                  })
                }
              >
                <span className="profile-row-left">
                  <InfoCircleOutlined className="profile-row-icon" />
                  <span>Контакты</span>
                </span>
                <RightOutlined style={{ fontSize: 11, color: 'var(--ant-color-text-tertiary)' }} />
              </button>

              <button
                type="button"
                className="profile-list-row is-clickable"
                onClick={() =>
                  setInfoModal({
                    title: 'Политика конфиденциальности',
                    body: 'Все данные в локальной версии хранятся исключительно в localStorage вашего браузера и не передаются третьим лицам.',
                  })
                }
              >
                <span className="profile-row-left">
                  <SafetyOutlined className="profile-row-icon" />
                  <span>Политика конфиденциальности</span>
                </span>
                <RightOutlined style={{ fontSize: 11, color: 'var(--ant-color-text-tertiary)' }} />
              </button>

              <div className="profile-list-row">
                <span className="profile-row-left">
                  <InfoCircleOutlined className="profile-row-icon" />
                  <span>Версия</span>
                </span>
                <span style={{ fontFamily: 'var(--ant-font-mono)', fontSize: 13, color: 'var(--ant-color-text-tertiary)' }}>
                  1.10.1+12074
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Full-width Logout button */}
        <button
          type="button"
          className="profile-logout-btn"
          onClick={() => setLogoutConfirmOpen(true)}
        >
          <LogoutOutlined />
          <span>Выйти из аккаунта</span>
        </button>
      </div>

      {/* Exact Student Card Modal (from live screenshot) */}
      {cardModalOpen && (
        <div
          className="pulse-modal-backdrop"
          onClick={() => setCardModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div className="pulse-modal student-card-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="pmap-card-icon-btn"
                onClick={() => setCardModalOpen(false)}
                aria-label="Закрыть"
              >
                <CloseOutlined />
              </button>
            </div>

            <div className="student-photo-placeholder">
              <UserOutlined style={{ fontSize: 40, opacity: 0.45 }} />
              <span>Нет фотографии</span>
            </div>

            <h3 className="student-card-name">
              Ахмеров
              <br />
              Дамир Зинурович
            </h3>

            <div style={{ textAlign: 'center', marginBottom: 20 }}>
              <span className="nfc-status-pill">Активный</span>
            </div>

            <div className="student-card-grid">
              <div>
                <div className="profile-excuse-label">Группа</div>
                <div className="student-card-val">ЭФБО-13-24</div>
              </div>
              <div>
                <div className="profile-excuse-label">Личный номер</div>
                <div className="student-card-val">24Т0752</div>
              </div>
            </div>

            <button
              type="button"
              className="pulse-btn"
              style={{ width: '100%', height: 38, marginTop: 20 }}
              onClick={() => setCardModalOpen(false)}
            >
              Закрыть
            </button>
          </div>
        </div>
      )}

      {/* Stress Settings Modal */}
      {stressModalOpen && (
        <div
          className="pulse-modal-backdrop"
          onClick={() => setStressModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div className="pulse-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pulse-modal-header">
              <h3 className="pulse-modal-title">Настройка ударений</h3>
              <button
                type="button"
                className="pulse-btn pulse-btn-icon"
                onClick={() => setStressModalOpen(false)}
                aria-label="Закрыть"
              >
                <CloseOutlined />
              </button>
            </div>
            <p style={{ margin: '0 0 14px', fontSize: 14, color: 'var(--ant-color-text-secondary)' }}>
              Укажите ударение в фамилии, чтобы преподаватели правильно произносили ваше имя на перекличке:
            </p>
            <div style={{ fontSize: 20, fontWeight: 600, textAlign: 'center', margin: '12px 0 18px' }}>
              Ахме́ров Дами́р Зину́рович
            </div>
            <button
              type="button"
              className="pulse-btn pulse-btn-primary"
              style={{ width: '100%', height: 38 }}
              onClick={() => {
                setStressSet(true);
                localStorage.setItem('pulse_stress', 'true');
                setStressModalOpen(false);
              }}
            >
              Сохранить ударения
            </button>
          </div>
        </div>
      )}

      {/* Info Modal */}
      {infoModal && (
        <div
          className="pulse-modal-backdrop"
          onClick={() => setInfoModal(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="pulse-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pulse-modal-header">
              <h3 className="pulse-modal-title">{infoModal.title}</h3>
              <button
                type="button"
                className="pulse-btn pulse-btn-icon"
                onClick={() => setInfoModal(null)}
                aria-label="Закрыть"
              >
                <CloseOutlined />
              </button>
            </div>
            <p style={{ margin: '0 0 16px', fontSize: 14, color: 'var(--ant-color-text-secondary)' }}>
              {infoModal.body}
            </p>
            <button
              type="button"
              className="pulse-btn"
              style={{ width: '100%' }}
              onClick={() => setInfoModal(null)}
            >
              Понятно
            </button>
          </div>
        </div>
      )}

      {/* Logout / Reset Modal */}
      {logoutConfirmOpen && (
        <div
          className="pulse-modal-backdrop"
          onClick={() => setLogoutConfirmOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div className="pulse-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pulse-modal-header">
              <h3 className="pulse-modal-title">Выйти из аккаунта?</h3>
              <button
                type="button"
                className="pulse-btn pulse-btn-icon"
                onClick={() => setLogoutConfirmOpen(false)}
                aria-label="Закрыть"
              >
                <CloseOutlined />
              </button>
            </div>
            <p style={{ margin: '0 0 16px', color: 'var(--ant-color-text-secondary)', fontSize: 14 }}>
              Все локальные настройки, расписания и отметки посещения будут сброшены к исходному состоянию.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="pulse-btn"
                onClick={() => setLogoutConfirmOpen(false)}
              >
                Отмена
              </button>
              <button
                type="button"
                className="pulse-btn"
                style={{ backgroundColor: '#dc4446', borderColor: '#dc4446', color: '#fff' }}
                onClick={() => {
                  onResetDemo();
                  setLogoutConfirmOpen(false);
                }}
              >
                Сбросить
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
