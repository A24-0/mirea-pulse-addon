import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppstoreOutlined,
  BookOutlined,
  CheckOutlined,
  PushpinOutlined,
  ScanOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { INITIAL_SAVED_SCHEDULES, SCHEDULE_BY_DATE } from './data/pulseData';
import {
  getQuickServiceById,
  INITIAL_NOTIFICATIONS,
  QUICK_SERVICES,
} from './data/quickServices';
import { useIsMobile } from './hooks/useIsMobile';
import { VisitingLogsView } from './components/VisitingLogsView';
import { LessonDetailView } from './components/LessonDetailView';
import { ScannerView } from './components/ScannerView';
import { ServicesView } from './components/ServicesView';
import { DisciplinesView } from './components/DisciplinesView';
import { MyScheduleView } from './components/MyScheduleView';
import { ScheduleCompareView } from './components/ScheduleCompareView';
import { GroupView } from './components/GroupView';
import { MapView } from './components/MapView';
import { ProfileView } from './components/ProfileView';
import { AcsView } from './components/AcsView';
import { ReservationsView } from './components/ReservationsView';
import { NotificationsView } from './components/NotificationsView';
import { DigitalPassView } from './components/DigitalPassView';
import {
  AttendanceStatus,
  LessonItem,
  NavTab,
  NotificationItem,
  QuickServiceId,
  SavedScheduleItem,
  ThemeMode,
} from './types';

const LS_SCHEDULE_KEY = 'new_pulse_schedule_v1';
const LS_SAVED_KEY = 'new_pulse_saved_schedules_v1';
const LS_COLORED_KEY = 'new_pulse_colored_tags_v1';
const LS_QUICK_KEY = 'new_pulse_quick_service_v1';
const LS_THEME_KEY = 'new_pulse_theme_v1';
const LS_NOTIF_KEY = 'new_pulse_notifications_v1';
const LS_SCANNER_NAV_KEY = 'new_pulse_scanner_in_nav_v1';
const LS_PIN_BREADCRUMB_KEY = 'new_pulse_pin_breadcrumb_v1';

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function findLessonById(
  scheduleByDate: Record<string, LessonItem[]>,
  lessonId: string
): { dateIso: string; lesson: LessonItem } | null {
  for (const [dateIso, lessons] of Object.entries(scheduleByDate)) {
    const found = lessons.find((l) => l.id === lessonId);
    if (found) return { dateIso, lesson: found };
  }
  return null;
}

function normalizeInitialLocation(): string {
  const { pathname, search } = window.location;
  if (pathname === '/' || pathname === '/lessons') {
    const target = '/lessons/visiting-logs?date=2026-12-12';
    window.history.replaceState(null, '', target);
    return target;
  }
  return pathname + search;
}

export function App() {
  const isMobile = useIsMobile();
  const [route, setRoute] = useState<string>(() => normalizeInitialLocation());
  const [isExpanded, setIsExpanded] = useState(false);
  const [scheduleByDate, setScheduleByDate] = useState<Record<string, LessonItem[]>>(() =>
    loadJson(LS_SCHEDULE_KEY, SCHEDULE_BY_DATE)
  );
  const [savedSchedules, setSavedSchedules] = useState<SavedScheduleItem[]>(() =>
    loadJson(LS_SAVED_KEY, INITIAL_SAVED_SCHEDULES)
  );
  const [coloredTags, setColoredTags] = useState<boolean>(() =>
    loadJson(LS_COLORED_KEY, true)
  );
  const [quickServiceId, setQuickServiceId] = useState<QuickServiceId>(() =>
    loadJson<QuickServiceId>(LS_QUICK_KEY, 'maps')
  );
  const [themeMode, setThemeMode] = useState<ThemeMode>(() =>
    loadJson<ThemeMode>(LS_THEME_KEY, 'dark')
  );
  const [notifications, setNotifications] = useState<NotificationItem[]>(() =>
    loadJson(LS_NOTIF_KEY, INITIAL_NOTIFICATIONS)
  );
  const [scannerInNav, setScannerInNav] = useState<boolean>(() =>
    loadJson(LS_SCANNER_NAV_KEY, true)
  );
  const [pinBreadcrumbs, setPinBreadcrumbs] = useState<boolean>(() =>
    loadJson(LS_PIN_BREADCRUMB_KEY, true)
  );

  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const [mobileQuickMenuOpen, setMobileQuickMenuOpen] = useState(false);
  const [breadcrumbMenuOpen, setBreadcrumbMenuOpen] = useState(false);

  const quickMenuRef = useRef<HTMLLIElement | null>(null);
  const mobileQuickRef = useRef<HTMLDivElement | null>(null);
  const breadcrumbMenuRef = useRef<HTMLDivElement | null>(null);

  const navigate = useCallback((to: string) => {
    const target = to === '/lessons' ? '/lessons/visiting-logs?date=2026-12-12' : to;
    if (window.location.pathname + window.location.search !== target) {
      window.history.pushState(null, '', target);
    }
    setRoute(target);
    setBreadcrumbMenuOpen(false);
  }, []);

  const syncMapUrl = useCallback(
    (params: { campus: string; room?: string; from?: string; to?: string }) => {
      const sp = new URLSearchParams();
      sp.set('campus', params.campus);
      if (params.room) sp.set('room', params.room);
      if (params.from) sp.set('from', params.from);
      if (params.to) sp.set('to', params.to);
      const next = `/services/maps?${sp.toString()}`;
      if (
        window.location.pathname.startsWith('/services/maps') &&
        window.location.pathname + window.location.search !== next
      ) {
        window.history.replaceState(null, '', next);
      }
    },
    []
  );

  useEffect(() => {
    const onPopState = () => {
      setRoute(window.location.pathname + window.location.search);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      const node = e.target as Node;
      if (quickMenuRef.current && !quickMenuRef.current.contains(node)) {
        setQuickMenuOpen(false);
      }
      if (mobileQuickRef.current && !mobileQuickRef.current.contains(node)) {
        setMobileQuickMenuOpen(false);
      }
      if (breadcrumbMenuRef.current && !breadcrumbMenuRef.current.contains(node)) {
        setBreadcrumbMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LS_SCHEDULE_KEY, JSON.stringify(scheduleByDate));
    } catch {
      // ignore
    }
  }, [scheduleByDate]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_SAVED_KEY, JSON.stringify(savedSchedules));
    } catch {
      // ignore
    }
  }, [savedSchedules]);

  useEffect(() => {
    document.body.classList.toggle('colored-attendance-tags', coloredTags);
    try {
      localStorage.setItem(LS_COLORED_KEY, JSON.stringify(coloredTags));
    } catch {
      // ignore
    }
  }, [coloredTags]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_QUICK_KEY, JSON.stringify(quickServiceId));
    } catch {
      // ignore
    }
  }, [quickServiceId]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_NOTIF_KEY, JSON.stringify(notifications));
    } catch {
      // ignore
    }
  }, [notifications]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_SCANNER_NAV_KEY, JSON.stringify(scannerInNav));
    } catch {
      // ignore
    }
  }, [scannerInNav]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_PIN_BREADCRUMB_KEY, JSON.stringify(pinBreadcrumbs));
    } catch {
      // ignore
    }
  }, [pinBreadcrumbs]);

  // Apply light/dark/system theme class on body
  useEffect(() => {
    const apply = () => {
      const prefersLight =
        window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
      const resolvedLight = themeMode === 'light' || (themeMode === 'system' && prefersLight);
      document.body.classList.toggle('light', resolvedLight);
      document.body.classList.toggle('dark', !resolvedLight);
    };
    apply();
    try {
      localStorage.setItem(LS_THEME_KEY, JSON.stringify(themeMode));
    } catch {
      // ignore
    }
    const mq = window.matchMedia?.('(prefers-color-scheme: light)');
    mq?.addEventListener?.('change', apply);
    return () => mq?.removeEventListener?.('change', apply);
  }, [themeMode]);

  const url = new URL(route, 'http://localhost');
  const pathname = url.pathname;
  const searchParams = url.searchParams;

  const activeQuickService = getQuickServiceById(quickServiceId);
  const unreadNotificationsCount = notifications.filter((n) => n.unread).length;

  const isScannerRoute = pathname.startsWith('/scanner');
  const activeTab: NavTab | null = isScannerRoute
    ? null
    : pathname.startsWith(activeQuickService.path)
      ? 'quick'
      : pathname.startsWith('/services')
        ? 'services'
        : pathname.startsWith('/settings')
          ? 'settings'
          : 'lessons';

  const selectedDate = searchParams.get('date') || '2026-12-12';
  const lessonQueueMatch = pathname.match(/^\/lessons\/visiting-logs\/([^/]+)\/queue$/);
  const lessonMatch = pathname.match(/^\/lessons\/visiting-logs\/([^/]+)$/);
  const activeLessonId = lessonQueueMatch ? lessonQueueMatch[1] : lessonMatch ? lessonMatch[1] : null;
  const isLessonQueueSubpage = Boolean(lessonQueueMatch);
  const lessonEntry = activeLessonId ? findLessonById(scheduleByDate, activeLessonId) : null;

  const handleUpdateMyAttendance = (dateIso: string, lessonId: string, next: AttendanceStatus) => {
    setScheduleByDate((prev) => {
      const day = prev[dateIso];
      if (!day) return prev;
      return {
        ...prev,
        [dateIso]: day.map((l) => (l.id === lessonId ? { ...l, attendance: next } : l)),
      };
    });
  };

  const handleResetDemo = () => {
    localStorage.removeItem(LS_SCHEDULE_KEY);
    localStorage.removeItem(LS_SAVED_KEY);
    localStorage.removeItem(LS_COLORED_KEY);
    localStorage.removeItem(LS_QUICK_KEY);
    localStorage.removeItem(LS_THEME_KEY);
    localStorage.removeItem(LS_NOTIF_KEY);
    localStorage.removeItem(LS_SCANNER_NAV_KEY);
    localStorage.removeItem(LS_PIN_BREADCRUMB_KEY);
    setScheduleByDate(SCHEDULE_BY_DATE);
    setSavedSchedules(INITIAL_SAVED_SCHEDULES);
    setColoredTags(true);
    setQuickServiceId('maps');
    setThemeMode('dark');
    setNotifications(INITIAL_NOTIFICATIONS);
    setScannerInNav(true);
    setPinBreadcrumbs(true);
    navigate('/lessons/visiting-logs?date=2026-12-12');
  };

  const breadcrumbs: { label: string; path?: string }[] = [];
  if (pathname.startsWith('/scanner')) {
    breadcrumbs.push({ label: 'Сканер' });
  } else if (lessonEntry && isLessonQueueSubpage) {
    breadcrumbs.push(
      {
        label: 'Журнал студента',
        path: `/lessons/visiting-logs?date=${lessonEntry.dateIso}`,
      },
      {
        label: lessonEntry.lesson.subject,
        path: `/lessons/visiting-logs/${lessonEntry.lesson.id}`,
      },
      { label: 'Очередь' }
    );
  } else if (lessonEntry) {
    breadcrumbs.push(
      {
        label: 'Журнал студента',
        path: `/lessons/visiting-logs?date=${lessonEntry.dateIso}`,
      },
      { label: lessonEntry.lesson.subject }
    );
  } else if (pathname.startsWith('/lessons')) {
    breadcrumbs.push({ label: 'Журнал студента' });
  } else if (pathname === '/services/merged-disciplines') {
    breadcrumbs.push({ label: 'Сервисы', path: '/services' }, { label: 'Дисциплины' });
  } else if (pathname === '/services/my-schedule') {
    breadcrumbs.push({ label: 'Сервисы', path: '/services' }, { label: 'Мои расписания' });
  } else if (pathname === '/services/schedule') {
    breadcrumbs.push({ label: 'Сервисы', path: '/services' }, { label: 'Сравнение расписаний' });
  } else if (pathname === '/services/acs') {
    breadcrumbs.push({ label: 'Сервисы', path: '/services' }, { label: 'Мой пропуск' });
  } else if (pathname === '/services/group') {
    breadcrumbs.push({ label: 'Сервисы', path: '/services' }, { label: 'Учебная группа' });
  } else if (pathname === '/services/reservations') {
    breadcrumbs.push({ label: 'Сервисы', path: '/services' }, { label: 'Проектная зона (В-78)' });
  } else if (pathname.startsWith('/services/maps')) {
    breadcrumbs.push({ label: 'Сервисы', path: '/services' }, { label: 'Карта' });
  } else if (pathname.startsWith('/services')) {
    breadcrumbs.push({ label: 'Сервисы' });
  } else if (pathname === '/settings/notifications') {
    breadcrumbs.push({ label: 'Профиль', path: '/settings' }, { label: 'Уведомления' });
  } else if (pathname === '/settings/digital-pass') {
    breadcrumbs.push({ label: 'Профиль', path: '/settings' }, { label: 'NFC-пропуск' });
  } else if (pathname.startsWith('/settings')) {
    breadcrumbs.push({ label: 'Профиль' });
  }

  const renderContent = () => {
    if (pathname.startsWith('/scanner')) {
      return <ScannerView isMobile={isMobile} />;
    }
    if (lessonEntry) {
      return (
        <LessonDetailView
          isMobile={isMobile}
          isQueueSubpage={isLessonQueueSubpage}
          dateIso={lessonEntry.dateIso}
          lesson={lessonEntry.lesson}
          scheduleByDate={scheduleByDate}
          onBack={() =>
            navigate(
              isLessonQueueSubpage
                ? `/lessons/visiting-logs/${lessonEntry.lesson.id}`
                : `/lessons/visiting-logs?date=${lessonEntry.dateIso}`
            )
          }
          onOpenQueueSubpage={() =>
            navigate(`/lessons/visiting-logs/${lessonEntry.lesson.id}/queue`)
          }
          onOpenGroupSchedule={() => navigate('/services/my-schedule')}
          onOpenRoomOnMap={(campusId, room) =>
            navigate(
              `/services/maps?campus=${encodeURIComponent(campusId)}&room=${encodeURIComponent(room)}`
            )
          }
          onUpdateMyAttendance={handleUpdateMyAttendance}
        />
      );
    }
    if (pathname.startsWith('/lessons')) {
      return (
        <VisitingLogsView
          isMobile={isMobile}
          selectedDate={selectedDate}
          onSelectDate={(d) => navigate(`/lessons/visiting-logs?date=${d}`)}
          onOpenLesson={(id) => navigate(`/lessons/visiting-logs/${id}`)}
          onOpenScanner={() => navigate('/scanner')}
          scheduleByDate={scheduleByDate}
          isExpanded={isExpanded}
          onToggleExpand={() => setIsExpanded((v) => !v)}
        />
      );
    }
    if (pathname === '/services/merged-disciplines') {
      return <DisciplinesView isMobile={isMobile} onBack={() => navigate('/services')} />;
    }
    if (pathname === '/services/my-schedule') {
      return (
        <MyScheduleView
          isMobile={isMobile}
          onBack={() => navigate('/services')}
          savedSchedules={savedSchedules}
          onAddSchedule={(item) =>
            setSavedSchedules((prev) =>
              prev.some((s) => s.id === item.id) ? prev : [...prev, item]
            )
          }
          onRemoveSchedule={(id) =>
            setSavedSchedules((prev) => prev.filter((s) => s.id !== id))
          }
          onOpenNotifications={() => navigate('/settings/notifications')}
          onOpenCompare={() => navigate('/services/schedule')}
        />
      );
    }
    if (pathname === '/services/schedule') {
      return (
        <ScheduleCompareView
          isMobile={isMobile}
          onBack={() => navigate('/services')}
          scheduleByDate={scheduleByDate}
          savedSchedules={savedSchedules}
        />
      );
    }
    if (pathname === '/services/acs') {
      return (
        <AcsView
          onBack={() => navigate('/services')}
          onOpenDigitalPass={() => navigate('/settings/digital-pass')}
        />
      );
    }
    if (pathname === '/services/group') {
      return <GroupView isMobile={isMobile} onBack={() => navigate('/services')} />;
    }
    if (pathname === '/services/reservations') {
      return (
        <ReservationsView
          isMobile={isMobile}
          onBack={() => navigate('/services')}
          onOpenLocationOnMap={() => navigate('/services/maps?campus=v78&to=proj-zone')}
        />
      );
    }
    if (pathname.startsWith('/services/maps')) {
      return (
        <MapView
          isMobile={isMobile}
          initialCampus={searchParams.get('campus') || undefined}
          initialRoom={searchParams.get('room') || undefined}
          initialFrom={searchParams.get('from') || undefined}
          initialTo={searchParams.get('to') || undefined}
          onBack={() => navigate('/services')}
          onUrlSync={syncMapUrl}
        />
      );
    }
    if (pathname.startsWith('/services')) {
      return (
        <ServicesView
          isMobile={isMobile}
          savedSchedulesCount={savedSchedules.length}
          onNavigate={navigate}
        />
      );
    }
    if (pathname === '/settings/notifications') {
      return (
        <NotificationsView
          notifications={notifications}
          onMarkAllRead={() =>
            setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })))
          }
          onMarkOneRead={(id) =>
            setNotifications((prev) =>
              prev.map((n) => (n.id === id ? { ...n, unread: false } : n))
            )
          }
          onNavigate={navigate}
          onBack={() => navigate('/settings')}
        />
      );
    }
    if (pathname === '/settings/digital-pass') {
      return <DigitalPassView onBack={() => navigate('/settings')} />;
    }
    return (
      <ProfileView
        isMobile={isMobile}
        coloredTags={coloredTags}
        onToggleColoredTags={setColoredTags}
        themeMode={themeMode}
        onChangeTheme={setThemeMode}
        quickServiceId={quickServiceId}
        onChangeQuickService={setQuickServiceId}
        scannerInNav={scannerInNav}
        onToggleScannerInNav={setScannerInNav}
        pinBreadcrumbs={pinBreadcrumbs}
        onTogglePinBreadcrumbs={setPinBreadcrumbs}
        unreadNotificationsCount={unreadNotificationsCount}
        onOpenNotifications={() => navigate('/settings/notifications')}
        onOpenDigitalPass={() => navigate('/settings/digital-pass')}
        onResetDemo={handleResetDemo}
      />
    );
  };

  // ==========================================================================
  // DEDICATED MOBILE SHELL (< 1095px) — Exact Live Pulse MIREA Mobile UI
  // ==========================================================================
  if (isMobile) {
    const isMapPage = pathname.startsWith('/services/maps');
    return (
      <div className="m-shell">
        {/* Compact Sticky Top Breadcrumb Bar */}
        {pinBreadcrumbs && (
          <nav className="m-breadcrumb-bar" aria-label="Цепочка навигации">
            <div ref={breadcrumbMenuRef} style={{ position: 'relative', flexShrink: 0 }}>
              <button
                type="button"
                className="m-breadcrumb-dots-btn"
                aria-label="Меню цепочки навигации"
                onClick={() => setBreadcrumbMenuOpen((v) => !v)}
              >
                •••
              </button>

              {breadcrumbMenuOpen && (
                <div className="m-breadcrumb-dropdown">
                  <button
                    type="button"
                    className="profile-pop-item"
                    onClick={() => navigate(`/lessons/visiting-logs?date=${selectedDate}`)}
                  >
                    Журнал студента
                  </button>
                  {breadcrumbs
                    .filter((b) => b.path)
                    .map((b) => (
                      <button
                        key={b.label}
                        type="button"
                        className="profile-pop-item"
                        onClick={() => navigate(b.path!)}
                      >
                        {b.label}
                      </button>
                    ))}
                  <div className="m-breadcrumb-divider" />
                  <button
                    type="button"
                    className="profile-pop-item"
                    onClick={() => {
                      setPinBreadcrumbs(false);
                      setBreadcrumbMenuOpen(false);
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <PushpinOutlined />
                      <span>Открепить цепочку навигации</span>
                    </span>
                  </button>
                </div>
              )}
            </div>

            <div className="m-breadcrumb-trail">
              {(breadcrumbs.length > 1 &&
              (breadcrumbs.length > 2 ||
                breadcrumbs[breadcrumbs.length - 1].label.length > 24)
                ? [breadcrumbs[breadcrumbs.length - 1]]
                : breadcrumbs
              ).map((b) => (
                <span key={b.label} className="m-breadcrumb-seg">
                  <span className="m-breadcrumb-sep">/</span>
                  {b.path ? (
                    <button
                      type="button"
                      className="m-breadcrumb-link"
                      onClick={() => navigate(b.path!)}
                    >
                      {b.label}
                    </button>
                  ) : (
                    <span className="m-breadcrumb-current">{b.label}</span>
                  )}
                </span>
              ))}
            </div>
          </nav>
        )}

        {/* Mobile Main Viewport */}
        <main className={`m-main ${isMapPage ? 'is-map-page' : ''}`}>{renderContent()}</main>

        {/* Exact 5-Tab Icon-Only Bottom Navigation Bar with Protruding Center Blue QR FAB */}
        <div className="m-tabbar-wrap">
          {scannerInNav && <div className="m-tabbar-arch" aria-hidden="true" />}

          <nav
            className={`m-tabbar ${scannerInNav ? 'has-fab' : 'no-fab'}`}
            aria-label="Нижнее меню"
          >
            {/* Tab 1: Lessons */}
            <button
              type="button"
              className={`m-tab-item ${activeTab === 'lessons' ? 'is-active' : ''}`}
              aria-label="Мои занятия"
              onClick={() => navigate(`/lessons/visiting-logs?date=${selectedDate}`)}
            >
              <BookOutlined />
            </button>

            {/* Tab 2: Services */}
            <button
              type="button"
              className={`m-tab-item ${activeTab === 'services' ? 'is-active' : ''}`}
              aria-label="Сервисы"
              onClick={() => navigate('/services')}
            >
              <AppstoreOutlined />
            </button>

            {/* Tab 3: Center Protruding 60x60 Blue QR Scanner FAB */}
            {scannerInNav && (
              <div className="m-tab-fab-slot">
                <button
                  type="button"
                  className={`m-qr-fab ${isScannerRoute ? 'is-active' : ''}`}
                  aria-label="QR-сканер"
                  onClick={() => navigate('/scanner')}
                >
                  <ScanOutlined />
                </button>
              </div>
            )}

            {/* Tab 4: Customizable Quick Access Service */}
            <div ref={mobileQuickRef} className="m-tab-quick-host">
              <button
                type="button"
                className={`m-tab-item ${activeTab === 'quick' ? 'is-active' : ''}`}
                aria-label="Выбрать сервис для быстрого доступа"
                onClick={() => navigate(activeQuickService.path)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMobileQuickMenuOpen((v) => !v);
                }}
              >
                {activeQuickService.icon}
              </button>

              {mobileQuickMenuOpen && (
                <div className="m-quick-pop">
                  <div className="header-quick-dropdown-label">Быстрый доступ</div>
                  {QUICK_SERVICES.map((srv) => (
                    <button
                      key={srv.id}
                      type="button"
                      className={`profile-pop-item ${quickServiceId === srv.id ? 'is-active' : ''}`}
                      onClick={() => {
                        setQuickServiceId(srv.id);
                        setMobileQuickMenuOpen(false);
                        navigate(srv.path);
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

            {/* Tab 5: Profile with unread red dot */}
            <button
              type="button"
              className={`m-tab-item ${activeTab === 'settings' ? 'is-active' : ''}`}
              aria-label="Профиль"
              onClick={() => navigate('/settings')}
            >
              <span className="m-tab-icon-badge-wrap">
                <UserOutlined />
                {unreadNotificationsCount > 0 && <span className="m-tab-red-dot" />}
              </span>
            </button>
          </nav>
        </div>
      </div>
    );
  }

  // ==========================================================================
  // DESKTOP SHELL (> 1095px)
  // ==========================================================================
  return (
    <div className="pulse-layout">
      <header className="pulse-header">
        <div className="pulse-header-inner">
          <div className="pulse-header-left">
            <button
              type="button"
              className="pulse-brand"
              onClick={() => navigate(`/lessons/visiting-logs?date=${selectedDate}`)}
            >
              <img
                src="/mirea-crest.png"
                alt="Герб РТУ МИРЭА"
                className="pulse-brand-crest"
              />
              <h1 className="pulse-brand-title">Пульс РТУ МИРЭА</h1>
            </button>

            <ul className="pulse-nav">
              <li>
                <button
                  type="button"
                  className={`pulse-nav-btn ${activeTab === 'lessons' ? 'is-active' : ''}`}
                  onClick={() => navigate(`/lessons/visiting-logs?date=${selectedDate}`)}
                >
                  <BookOutlined />
                  <span>Мои занятия</span>
                </button>
              </li>
              <li>
                <button
                  type="button"
                  className={`pulse-nav-btn ${activeTab === 'services' ? 'is-active' : ''}`}
                  onClick={() => navigate('/services')}
                >
                  <AppstoreOutlined />
                  <span>Сервисы</span>
                </button>
              </li>
              <li ref={quickMenuRef} style={{ position: 'relative' }}>
                <button
                  type="button"
                  className={`pulse-nav-btn ${activeTab === 'quick' ? 'is-active' : ''}`}
                  onClick={() => navigate(activeQuickService.path)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setQuickMenuOpen((v) => !v);
                  }}
                  title="Быстрый доступ (ПКМ — сменить сервис)"
                >
                  {activeQuickService.icon}
                  <span>{activeQuickService.title}</span>
                </button>

                {quickMenuOpen && (
                  <div className="header-quick-dropdown">
                    <div className="header-quick-dropdown-label">Быстрый доступ</div>
                    {QUICK_SERVICES.map((srv) => (
                      <button
                        key={srv.id}
                        type="button"
                        className={`profile-pop-item ${quickServiceId === srv.id ? 'is-active' : ''}`}
                        onClick={() => {
                          setQuickServiceId(srv.id);
                          setQuickMenuOpen(false);
                          navigate(srv.path);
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
              </li>
            </ul>
          </div>

          <button
            type="button"
            className="pulse-profile-btn"
            onClick={() => navigate('/settings')}
            title="Профиль"
          >
            <span className="pulse-profile-icon-wrap">
              <UserOutlined />
              {unreadNotificationsCount > 0 && <span className="pulse-profile-dot" />}
            </span>
            <span className="pulse-profile-name">Ахмеров Д. З.</span>
          </button>
        </div>
      </header>

      <main className="pulse-main">
        <div className={`pulse-container ${isExpanded ? 'is-expanded' : ''}`}>
          <nav className="pulse-breadcrumb" aria-label="Breadcrumb">
            {breadcrumbs.map((b, i) => (
              <span key={b.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                {i > 0 && <span>/</span>}
                {b.path ? (
                  <button
                    type="button"
                    className="pulse-breadcrumb-link"
                    onClick={() => navigate(b.path!)}
                  >
                    {b.label}
                  </button>
                ) : (
                  <span className="pulse-breadcrumb-current">{b.label}</span>
                )}
              </span>
            ))}
          </nav>

          {renderContent()}
        </div>
      </main>

      <footer className="pulse-footer">
        <a href="https://vk.com/rtu_tc" target="_blank" rel="noreferrer">
          RTU-TC
        </a>{' '}
        @2026
      </footer>
    </div>
  );
}

export default App;
