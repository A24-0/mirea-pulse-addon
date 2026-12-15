import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BellOutlined,
  BgColorsOutlined,
  CalendarOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  CreditCardOutlined,
  ExclamationCircleOutlined,
  FileTextOutlined,
  GlobalOutlined,
  HighlightOutlined,
  HistoryOutlined,
  IdcardOutlined,
  InfoCircleOutlined,
  LoginOutlined,
  LogoutOutlined,
  PushpinOutlined,
  RightOutlined,
  SafetyOutlined,
  ScanOutlined,
  SlidersOutlined,
  SwapOutlined,
  TeamOutlined,
  TrophyOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { getQuickServiceById, QUICK_SERVICES } from '../data/quickServices';
import {
  CalendarMode,
  DeadlinePeriod,
  QuickServiceId,
  ThemeMode,
  User,
} from '../types';
import {
  DEFAULT_PERIOD_DAYS,
  formatAuthSourceLabel,
  formatRoleLabel,
  getUserInitials,
  normalizePeriodDays,
} from '../utils/dateFormat';
import { GroupSearchPicker } from './GroupSearchPicker';
import { PersonalProgressCard } from './PersonalProgressCard';

interface ProfileViewProps {
  isMobile?: boolean;
  user: User | null;
  activeGroup: string;
  calendarMode: CalendarMode;
  deadlinePeriod: DeadlinePeriod;
  periodDays?: number[];
  savingPrefs?: boolean;
  prefsError?: string | null;
  onChangeActiveGroup: (groupTitle: string) => Promise<void> | void;
  onChangeCalendarMode: (mode: CalendarMode) => Promise<void> | void;
  onChangeDeadlinePeriod: (period: DeadlinePeriod) => Promise<void> | void;
  onChangePeriodDays?: (nextDays: number[]) => Promise<void> | void;
  onOpenAuthModal: () => void;
  onLogout: () => Promise<void> | void;
  coloredTags: boolean;
  onToggleColoredTags: (next: boolean) => void;
  themeMode: ThemeMode;
  onChangeTheme: (mode: ThemeMode) => void;
  quickServiceId: QuickServiceId;
  onChangeQuickService: (id: QuickServiceId) => void;
  scannerInNav?: boolean;
  onToggleScannerInNav?: (next: boolean) => void;
  pinBreadcrumbs?: boolean;
  onTogglePinBreadcrumbs?: (next: boolean) => void;
  showEventStrip?: boolean;
  onToggleShowEventStrip?: (next: boolean) => void;
  showDeadlinesBlock?: boolean;
  onToggleShowDeadlinesBlock?: (next: boolean) => void;
  unreadNotificationsCount: number;
  onOpenNotifications: () => void;
  onOpenDigitalPass: () => void;
  onResetDemo: () => void;
}

type OpenMenuKey = 'theme' | 'tags' | 'quick' | 'calMode' | null;

interface PortalMenuProps {
  anchorEl: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

const PortalDropdownMenu: React.FC<PortalMenuProps> = ({
  anchorEl,
  open,
  onClose,
  children,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchorEl) return;

    const updatePosition = () => {
      const rect = anchorEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const spaceBelow = vh - rect.bottom - 16;
      const spaceAbove = rect.top - 16;
      const flipUp = spaceBelow < 250 && spaceAbove > spaceBelow;

      const width = Math.min(Math.max(rect.width, 240), vw - 24);
      const left = Math.min(Math.max(12, rect.left), vw - width - 12);

      if (flipUp) {
        setPos({
          bottom: vh - rect.top + 6,
          left,
          width,
          maxHeight: Math.min(320, Math.max(180, spaceAbove - 12)),
        });
      } else {
        setPos({
          top: rect.bottom + 6,
          left,
          width,
          maxHeight: Math.min(320, Math.max(180, spaceBelow - 12)),
        });
      }
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, anchorEl]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (anchorEl?.contains(target)) return;
      onClose();
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open, anchorEl, onClose]);

  if (!open || !pos) return null;

  return createPortal(
    <div
      ref={menuRef}
      className="profile-portal-menu"
      style={{
        position: 'fixed',
        top: pos.top,
        bottom: pos.bottom,
        left: pos.left,
        width: pos.width,
        maxHeight: pos.maxHeight,
      }}
    >
      {children}
    </div>,
    document.body
  );
};

export const ProfileView: React.FC<ProfileViewProps> = ({
  isMobile = false,
  user,
  activeGroup,
  calendarMode,
  deadlinePeriod: _deadlinePeriod,
  periodDays,
  savingPrefs = false,
  prefsError = null,
  onChangeActiveGroup,
  onChangeCalendarMode,
  onChangeDeadlinePeriod: _onChangeDeadlinePeriod,
  onChangePeriodDays,
  onOpenAuthModal,
  onLogout,
  coloredTags,
  onToggleColoredTags,
  themeMode,
  onChangeTheme,
  quickServiceId,
  onChangeQuickService,
  scannerInNav = true,
  onToggleScannerInNav,
  pinBreadcrumbs = true,
  onTogglePinBreadcrumbs,
  showEventStrip = true,
  onToggleShowEventStrip,
  showDeadlinesBlock = true,
  onToggleShowDeadlinesBlock,
  unreadNotificationsCount,
  onOpenNotifications,
  onOpenDigitalPass,
  onResetDemo,
}) => {
  const [lang, setLang] = useState(() => localStorage.getItem('pulse_lang') || 'Английский');
  const [stressSet, setStressSet] = useState(() => localStorage.getItem('pulse_stress') === 'true');
  const [openMenu, setOpenMenu] = useState<OpenMenuKey>(null);

  const themeBtnRef = useRef<HTMLButtonElement | null>(null);
  const tagsBtnRef = useRef<HTMLButtonElement | null>(null);
  const quickBtnRef = useRef<HTMLButtonElement | null>(null);
  const calModeBtnRef = useRef<HTMLButtonElement | null>(null);

  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [stressModalOpen, setStressModalOpen] = useState(false);
  const [infoModal, setInfoModal] = useState<{ title: string; body: string } | null>(null);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  const activeQuick = getQuickServiceById(quickServiceId);
  const completedOnboarding = 2 + (stressSet ? 1 : 0);

  const displayName = user?.displayName || 'Гость (не авторизован)';
  const displayEmail = user?.email || 'Войдите для синхронизации профиля и СДО';
  const studentCode = user?.studentCode || '00Д0000';
  const initials = getUserInitials(user?.displayName);

  const normalizedPeriodDays = useMemo(
    () => normalizePeriodDays(periodDays ?? [...DEFAULT_PERIOD_DAYS]),
    [periodDays]
  );
  const [periodEditorOpen, setPeriodEditorOpen] = useState(false);
  const periodDaysKey = normalizedPeriodDays.join(',');
  const [periodDrafts, setPeriodDrafts] = useState<[string, string, string]>([
    String(normalizedPeriodDays[0]),
    String(normalizedPeriodDays[1]),
    String(normalizedPeriodDays[2]),
  ]);

  useEffect(() => {
    setPeriodDrafts([
      String(normalizedPeriodDays[0]),
      String(normalizedPeriodDays[1]),
      String(normalizedPeriodDays[2]),
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodDaysKey]);

  const parsedPeriodDrafts = useMemo(() => {
    const values = periodDrafts.map((raw) => {
      const trimmed = raw.trim();
      if (!/^\d+$/.test(trimmed)) return null;
      const num = Number.parseInt(trimmed, 10);
      if (!Number.isInteger(num) || num < 1 || num > 365) return null;
      return num;
    });
    const allValidNums = values.every((v): v is number => v !== null);
    const allDistinct = allValidNums && new Set(values as number[]).size === 3;
    const parsed = allValidNums && allDistinct ? (values as number[]) : null;
    const isDirty = parsed ? parsed.join(',') !== periodDaysKey : true;
    const isDefault =
      periodDrafts[0].trim() === '1' &&
      periodDrafts[1].trim() === '7' &&
      periodDrafts[2].trim() === '30';
    return {
      values,
      isValid: allValidNums && allDistinct,
      parsed,
      isDirty,
      isDefault,
    };
  }, [periodDrafts, periodDaysKey]);

  const themeLabel =
    themeMode === 'dark' ? 'Тёмная' : themeMode === 'light' ? 'Светлая' : 'Системная';
  const calModeLabel =
    calendarMode === 'deadlines_only' ? 'Только дедлайны' : 'Расписание и дедлайны';

  const nameLines = displayName.split(' ');
  const firstLineName = nameLines[0] || displayName;
  const secondLineName = nameLines.slice(1).join(' ');

  return (
    <>
      <div className={isMobile ? 'm-profile-wrap' : 'pulse-card'}>
        <div className="pulse-card-header" style={{ marginBottom: 20 }}>
          <h1 className={isMobile ? 'm-page-title' : 'pulse-page-title'}>Профиль</h1>
          <div className="pulse-header-actions">
            <button
              type="button"
              className="pulse-btn"
              onClick={onOpenAuthModal}
              title="Сменить аккаунт или войти"
            >
              {user ? <SwapOutlined /> : <LoginOutlined />}
              <span>{user ? 'Сменить аккаунт' : 'Войти'}</span>
            </button>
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

        {prefsError && (
          <div className="pulse-alert-error" style={{ marginBottom: 14 }}>
            {prefsError}
          </div>
        )}

        {/* User identity header */}
        <div className="profile-hero-card">
          <div className="profile-hero-identity">
            <div className="profile-avatar-square">{initials}</div>
            <div className="profile-hero-meta">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="profile-hero-name">{displayName}</span>
                {user && (
                  <span className="lesson-pair-pill" style={{ fontSize: 12 }}>
                    {formatRoleLabel(user.role)}
                  </span>
                )}
              </div>
              <div className="profile-hero-email">{displayEmail}</div>
              {user && (
                <div className="profile-hero-source">
                  {formatAuthSourceLabel(user.authSource, user.sdoConnected)}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Onboarding card */}
        <PersonalProgressCard key={user?.id ?? 'guest'} userId={user?.id} />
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
              <option value="Русский">Русский</option>
              <option value="Английский">Английский</option>
            </select>
          </div>

          <button
            type="button"
            className="profile-list-row is-clickable"
            onClick={() => setStressModalOpen(true)}
          >
            <span className="profile-row-left">
              <span style={{ position: 'relative', display: 'inline-flex' }}>
                <HighlightOutlined className="profile-row-icon" />
                {!stressSet && <span className="pulse-btn-red-dot" style={{ top: -2, right: -1 }} />}
              </span>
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

        {/* Settings Grid */}
        <div className="detail-two-col">
          {/* Left Column */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {/* Active Group + Switcher */}
            <div className="profile-group-box" style={{ overflow: 'visible' }}>
              <div className="profile-list-row">
                <span className="profile-row-left">
                  <TeamOutlined className="profile-row-icon" />
                  <span style={{ fontWeight: 500 }}>{activeGroup}</span>
                </span>
                <span style={{ color: 'var(--ant-color-text-tertiary)' }}>{studentCode}</span>
              </div>
              <div style={{ padding: '10px 16px 14px' }}>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--ant-color-text-tertiary)',
                    marginBottom: 6,
                  }}
                >
                  Поиск и переключение активной группы расписания
                </div>
                <GroupSearchPicker
                  variant="inline"
                  activeGroup={activeGroup}
                  disabled={savingPrefs}
                  onSelectGroup={onChangeActiveGroup}
                />
              </div>
            </div>

            {/* Calendar & Smart Deadlines Preferences */}
            <div className="profile-group-box">
              <button
                ref={calModeBtnRef}
                type="button"
                disabled={savingPrefs}
                className={`profile-list-row is-clickable ${openMenu === 'calMode' ? 'is-open-row' : ''}`}
                onClick={() => setOpenMenu((m) => (m === 'calMode' ? null : 'calMode'))}
              >
                <span className="profile-row-left">
                  <CalendarOutlined className="profile-row-icon" />
                  <span>Режим календаря</span>
                </span>
                <span className="profile-row-right">
                  <span>{calModeLabel}</span>
                  <span style={{ fontSize: 12 }}>⌄</span>
                </span>
              </button>

              <div className="profile-list-row">
                <span className="profile-row-left">
                  <ClockCircleOutlined className="profile-row-icon" />
                  <span>Дедлайны в журнале</span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showDeadlinesBlock}
                  aria-label="Показывать блок дедлайнов на главной странице"
                  data-testid="toggle-deadlines-block"
                  className={`m-ant-switch ${showDeadlinesBlock ? 'is-checked' : ''}`}
                  onClick={() => onToggleShowDeadlinesBlock?.(!showDeadlinesBlock)}
                >
                  <span className="m-ant-switch-handle" />
                </button>
              </div>

              <button
                type="button"
                disabled={savingPrefs}
                aria-expanded={periodEditorOpen}
                data-testid="period-days-toggle"
                className={`profile-list-row is-clickable ${periodEditorOpen ? 'is-open-row' : ''}`}
                onClick={() => setPeriodEditorOpen((v) => !v)}
              >
                <span className="profile-row-left">
                  <SlidersOutlined className="profile-row-icon" />
                  <span>Периоды дедлайнов</span>
                </span>
                <span className="profile-row-right">
                  <RightOutlined
                    className={`period-days-chevron ${periodEditorOpen ? 'is-open' : ''}`}
                  />
                </span>
              </button>

              {periodEditorOpen && (
                <div className="period-days-editor">
                  <div className="period-days-inputs-grid">
                    {[0, 1, 2].map((idx) => (
                      <label key={idx} className="period-days-field">
                        <span className="period-days-input-wrap">
                          <input
                            type="number"
                            min={1}
                            max={365}
                            step={1}
                            inputMode="numeric"
                            aria-label={`Период ${idx + 1} (дней)`}
                            data-testid={`period-day-input-${idx}`}
                            className={`period-days-input ${
                              parsedPeriodDrafts.values[idx] === null ? 'is-invalid' : ''
                            }`}
                            disabled={savingPrefs}
                            value={periodDrafts[idx]}
                            onChange={(e) => {
                              const next: [string, string, string] = [...periodDrafts] as [
                                string,
                                string,
                                string,
                              ];
                              next[idx] = e.target.value;
                              setPeriodDrafts(next);
                            }}
                          />
                          <span className="period-days-unit" aria-hidden="true">
                            дн.
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>

                  {!parsedPeriodDrafts.isValid && (
                    <div className="period-days-error" role="alert">
                      Укажите 3 разных числа от 1 до 365
                    </div>
                  )}

                  <div className="period-days-actions">
                    {(!parsedPeriodDrafts.isDefault ||
                      periodDaysKey !== DEFAULT_PERIOD_DAYS.join(',')) && (
                      <button
                        type="button"
                        data-testid="period-days-reset"
                        className="period-days-reset-link"
                        disabled={savingPrefs}
                        onClick={() => {
                          setPeriodDrafts(['1', '7', '30']);
                          onChangePeriodDays?.([...DEFAULT_PERIOD_DAYS]);
                        }}
                      >
                        Сбросить (1 / 7 / 30)
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="period-days-save"
                      className="pulse-btn pulse-btn-primary period-days-save-btn"
                      disabled={
                        savingPrefs || !parsedPeriodDrafts.isValid || !parsedPeriodDrafts.isDirty
                      }
                      onClick={() => {
                        if (parsedPeriodDrafts.parsed) {
                          onChangePeriodDays?.(parsedPeriodDrafts.parsed);
                          setPeriodEditorOpen(false);
                        }
                      }}
                    >
                      Сохранить
                    </button>
                  </div>
                </div>
              )}
            </div>

            {isMobile && (
              <button
                type="button"
                className="profile-group-box profile-excuse-card"
                onClick={() =>
                  setInfoModal({
                    title: 'Уважительные отсутствия',
                    body: `Справки и отсутствия привязаны к шифру студента ${studentCode}. Подать новую справку можно через Студенческий офис.`,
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
                    <div className="profile-excuse-label">Статус справок</div>
                    <div className="profile-excuse-val">Активно</div>
                  </div>
                  <div>
                    <div className="profile-excuse-label">Шифр студента</div>
                    <div className="profile-excuse-val">{studentCode}</div>
                  </div>
                </div>
              </button>
            )}

            {/* Appearance & Quick Access Card */}
            <div className="profile-group-box">
              <button
                ref={themeBtnRef}
                type="button"
                className={`profile-list-row is-clickable ${openMenu === 'theme' ? 'is-open-row' : ''}`}
                onClick={() => setOpenMenu((m) => (m === 'theme' ? null : 'theme'))}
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

              <button
                ref={tagsBtnRef}
                type="button"
                className={`profile-list-row is-clickable ${openMenu === 'tags' ? 'is-open-row' : ''}`}
                onClick={() => setOpenMenu((m) => (m === 'tags' ? null : 'tags'))}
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

              <button
                ref={quickBtnRef}
                type="button"
                className={`profile-list-row is-clickable ${openMenu === 'quick' ? 'is-open-row' : ''}`}
                onClick={() => setOpenMenu((m) => (m === 'quick' ? null : 'quick'))}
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

              <div className="profile-list-row">
                <span className="profile-row-left">
                  <TrophyOutlined className="profile-row-icon" />
                  <span>Мероприятия в журнале</span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Показывать мероприятия по дисциплинам в журнале"
                  aria-checked={showEventStrip}
                  data-testid="toggle-event-strip"
                  className={`m-ant-switch ${showEventStrip ? 'is-checked' : ''}`}
                  onClick={() => onToggleShowEventStrip?.(!showEventStrip)}
                >
                  <span className="m-ant-switch-handle" />
                </button>
              </div>

              {isMobile && (
                <>
                  <div className="profile-list-row">
                    <span className="profile-row-left">
                      <ScanOutlined className="profile-row-icon" />
                      <span>Сканер в нижнем меню</span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={scannerInNav}
                      className={`m-ant-switch ${scannerInNav ? 'is-checked' : ''}`}
                      onClick={() => onToggleScannerInNav?.(!scannerInNav)}
                    >
                      <span className="m-ant-switch-handle" />
                    </button>
                  </div>

                  <div className="profile-list-row">
                    <span className="profile-row-left">
                      <PushpinOutlined className="profile-row-icon" />
                      <span>Закрепить цепочку навигации</span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={pinBreadcrumbs}
                      className={`m-ant-switch ${pinBreadcrumbs ? 'is-checked' : ''}`}
                      onClick={() => onTogglePinBreadcrumbs?.(!pinBreadcrumbs)}
                    >
                      <span className="m-ant-switch-handle" />
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Right Column */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {!isMobile && (
              <button
                type="button"
                className="profile-group-box profile-excuse-card"
                onClick={() =>
                  setInfoModal({
                    title: 'Уважительные отсутствия',
                    body: `Справки и отсутствия привязаны к шифру студента ${studentCode}. Подать новую справку можно через Студенческий офис.`,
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
                    <div className="profile-excuse-label">Статус справок</div>
                    <div className="profile-excuse-val">Активно</div>
                  </div>
                  <div>
                    <div className="profile-excuse-label">Шифр студента</div>
                    <div className="profile-excuse-val">{studentCode}</div>
                  </div>
                </div>
              </button>
            )}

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
                  <span>{user ? 'Активный' : 'Демо'}</span>
                  <RightOutlined style={{ fontSize: 11 }} />
                </span>
              </button>

              <button
                type="button"
                className="profile-list-row is-clickable"
                onClick={() =>
                  setInfoModal({
                    title: 'Инструкция',
                    body: 'Пульс РТУ МИРЭА объединяет живое расписание групп, умные дедлайны СДО, электронный журнал посещаемости, QR-сканер, интерактивную карту кампусов и сравнение расписаний.',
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
                    body: 'Персональные настройки календаря и сессии хранятся на сервере Пульс МИРЭА в защищённой сессии; демо-профили полностью обезличены.',
                  })
                }
              >
                <span className="profile-row-left">
                  <SafetyOutlined className="profile-row-icon" />
                  <span>Политика конфиденциальности</span>
                </span>
                <RightOutlined style={{ fontSize: 11, color: 'var(--ant-color-text-tertiary)' }} />
              </button>
            </div>

            <div className="profile-group-box">
              <button
                type="button"
                className="profile-list-row is-clickable"
                onClick={() =>
                  setInfoModal({
                    title: 'История изменений (1.10.1+12074)',
                    body: '• Интеграция с сервером расписания МИРЭА и умными дедлайнами СДО\n• Два режима календаря и 3 периода дедлайнов с сохранением в профиле\n• Поиск и переключение любых учебных групп\n• Поддержка светлой и тёмной темы оформления',
                  })
                }
              >
                <span className="profile-row-left">
                  <HistoryOutlined className="profile-row-icon" />
                  <span>История изменений</span>
                </span>
                <RightOutlined style={{ fontSize: 11, color: 'var(--ant-color-text-tertiary)' }} />
              </button>

              <div className="profile-list-row">
                <span className="profile-row-left">
                  <InfoCircleOutlined className="profile-row-icon" />
                  <span>Версия</span>
                </span>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    fontFamily: 'var(--ant-font-mono)',
                    fontSize: 13,
                    color: 'var(--ant-color-text-secondary)',
                  }}
                >
                  <span>1.10.1+12074</span>
                  <CheckCircleOutlined style={{ color: '#49aa19', fontSize: 15 }} />
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Auth / Logout actions */}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 20 }}>
          {user ? (
            <button
              type="button"
              className="profile-logout-btn"
              style={{ flex: 1, marginTop: 0 }}
              onClick={() => setLogoutConfirmOpen(true)}
            >
              <LogoutOutlined />
              <span>Выйти из аккаунта</span>
            </button>
          ) : (
            <button
              type="button"
              className="pulse-btn pulse-btn-primary"
              style={{ flex: 1, height: 44, borderRadius: 12 }}
              onClick={onOpenAuthModal}
            >
              <LoginOutlined />
              <span>Войти в аккаунт</span>
            </button>
          )}
        </div>
      </div>

      {/* Portal Dropdowns */}
      <PortalDropdownMenu
        anchorEl={calModeBtnRef.current}
        open={openMenu === 'calMode'}
        onClose={() => setOpenMenu(null)}
      >
        {(
          [
            { id: 'schedule_and_deadlines', label: 'Расписание и дедлайны' },
            { id: 'deadlines_only', label: 'Только дедлайны' },
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`profile-pop-item ${calendarMode === opt.id ? 'is-active' : ''}`}
            onClick={() => {
              onChangeCalendarMode(opt.id);
              setOpenMenu(null);
            }}
          >
            <span>{opt.label}</span>
            {calendarMode === opt.id && <CheckOutlined style={{ fontSize: 12 }} />}
          </button>
        ))}
      </PortalDropdownMenu>

      <PortalDropdownMenu
        anchorEl={themeBtnRef.current}
        open={openMenu === 'theme'}
        onClose={() => setOpenMenu(null)}
      >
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
              setOpenMenu(null);
            }}
          >
            <span>{opt.label}</span>
            {themeMode === opt.id && <CheckOutlined style={{ fontSize: 12 }} />}
          </button>
        ))}
      </PortalDropdownMenu>

      <PortalDropdownMenu
        anchorEl={tagsBtnRef.current}
        open={openMenu === 'tags'}
        onClose={() => setOpenMenu(null)}
      >
        <button
          type="button"
          className={`profile-pop-item ${coloredTags ? 'is-active' : ''}`}
          onClick={() => {
            onToggleColoredTags(true);
            setOpenMenu(null);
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
            setOpenMenu(null);
          }}
        >
          <span>Монохромные</span>
          {!coloredTags && <CheckOutlined style={{ fontSize: 12 }} />}
        </button>
      </PortalDropdownMenu>

      <PortalDropdownMenu
        anchorEl={quickBtnRef.current}
        open={openMenu === 'quick'}
        onClose={() => setOpenMenu(null)}
      >
        {QUICK_SERVICES.map((srv) => (
          <button
            key={srv.id}
            type="button"
            className={`profile-pop-item ${quickServiceId === srv.id ? 'is-active' : ''}`}
            onClick={() => {
              onChangeQuickService(srv.id);
              setOpenMenu(null);
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
              {srv.icon}
              <span>{srv.title}</span>
            </span>
            {quickServiceId === srv.id && <CheckOutlined style={{ fontSize: 12 }} />}
          </button>
        ))}
      </PortalDropdownMenu>

      {/* Student Card Modal */}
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
              {firstLineName}
              {secondLineName && (
                <>
                  <br />
                  {secondLineName}
                </>
              )}
            </h3>

            <div style={{ textAlign: 'center', marginBottom: 20 }}>
              <span className="nfc-status-pill">{user ? 'Активный' : 'Демо'}</span>
            </div>

            <div className="student-card-grid">
              <div>
                <div className="profile-excuse-label">Группа</div>
                <div className="student-card-val">{activeGroup}</div>
              </div>
              <div>
                <div className="profile-excuse-label">Личный номер</div>
                <div className="student-card-val">{studentCode}</div>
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
              {user?.displayName || 'Студентов Алексей Борисович'}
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
            <p
              style={{
                margin: '0 0 16px',
                fontSize: 14,
                color: 'var(--ant-color-text-secondary)',
                whiteSpace: 'pre-line',
              }}
            >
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
            <p style={{ margin: '0 0 16px', color: 'var(--ant-color-text-secondary)', fontSize: 14, lineHeight: 1.5 }}>
              Вы выйдете из аккаунта на этом устройстве. Если нужно очистить тему, выбранную группу и фильтры, сбросьте настройки интерфейса.
            </p>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="pulse-btn"
                onClick={() => {
                  onResetDemo();
                  setLogoutConfirmOpen(false);
                }}
              >
                Сбросить настройки
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="pulse-btn"
                  onClick={() => setLogoutConfirmOpen(false)}
                >
                  Отмена
                </button>
                <button
                  type="button"
                  className="pulse-btn pulse-btn-danger"
                  onClick={async () => {
                    setLogoutConfirmOpen(false);
                    await onLogout();
                  }}
                >
                  Выйти
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
