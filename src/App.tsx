import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppstoreOutlined,
  BookOutlined,
  CheckOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { INITIAL_SAVED_SCHEDULES, SCHEDULE_BY_DATE } from './data/pulseData';
import {
  getQuickServiceById,
  INITIAL_NOTIFICATIONS,
  QUICK_SERVICES,
} from './data/quickServices';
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
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const quickMenuRef = useRef<HTMLLIElement | null>(null);

  const navigate = useCallback((to: string) => {
    const target = to === '/lessons' ? '/lessons/visiting-logs?date=2026-12-12' : to;
    if (window.location.pathname + window.location.search !== target) {
      window.history.pushState(null, '', target);
    }
    setRoute(target);
  }, []);

  const syncMapUrl = useCallback(
    (params: { campus: string; room?: string; from?: string; to?: string }) => {
      const sp = new URLSearchParams();
      sp.set('campus', params.campus);
      if (params.room) sp.set('room', params.room);
      if (params.from) sp.set('from', params.from);
      if (params.to) sp.set('to', params.to);
      const next = `/services/maps?${sp.toString()}`;
      if (window.location.pathname.startsWith('/services/maps') && window.location.pathname + window.location.search !== next) {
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
      if (quickMenuRef.current && !quickMenuRef.current.contains(e.target as Node)) {
        setQuickMenuOpen(false);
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

  // Determine active top-nav tab
  const activeTab: NavTab | null = pathname.startsWith('/scanner')
    ? null
    : pathname.startsWith(activeQuickService.path)
      ? 'quick'
      : pathname.startsWith('/services')
        ? 'services'
        : pathname.startsWith('/settings')
          ? 'settings'
          : 'lessons';

  const selectedDate = searchParams.get('date') || '2026-12-12';
  const lessonMatch = pathname.match(/^\/lessons\/visiting-logs\/([^/]+)$/);
  const lessonEntry = lessonMatch ? findLessonById(scheduleByDate, lessonMatch[1]) : null;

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
    setScheduleByDate(SCHEDULE_BY_DATE);
    setSavedSchedules(INITIAL_SAVED_SCHEDULES);
    setColoredTags(true);
    setQuickServiceId('maps');
    setThemeMode('dark');
    setNotifications(INITIAL_NOTIFICATIONS);
    navigate('/lessons/visiting-logs?date=2026-12-12');
  };

  const breadcrumbs: { label: string; path?: string }[] = [];
  if (pathname.startsWith('/scanner')) {
    breadcrumbs.push({ label: 'Сканер' });
  } else if (pathname.startsWith('/lessons/visiting-logs/') && lessonEntry) {
    breadcrumbs.push({
      label: 'Журнал студента',
      path: `/lessons/visiting-logs?date=${lessonEntry.dateIso}`,
    });
    breadcrumbs.push({ label: lessonEntry.lesson.subject });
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

          {pathname.startsWith('/scanner') ? (
            <ScannerView />
          ) : lessonEntry ? (
            <LessonDetailView
              dateIso={lessonEntry.dateIso}
              lesson={lessonEntry.lesson}
              scheduleByDate={scheduleByDate}
              onBack={() => navigate(`/lessons/visiting-logs?date=${lessonEntry.dateIso}`)}
              onOpenGroupSchedule={() => navigate('/services/my-schedule')}
              onOpenRoomOnMap={(campusId, room) =>
                navigate(
                  `/services/maps?campus=${encodeURIComponent(campusId)}&room=${encodeURIComponent(room)}`
                )
              }
              onUpdateMyAttendance={handleUpdateMyAttendance}
            />
          ) : pathname.startsWith('/lessons') ? (
            <VisitingLogsView
              selectedDate={selectedDate}
              onSelectDate={(d) => navigate(`/lessons/visiting-logs?date=${d}`)}
              onOpenLesson={(id) => navigate(`/lessons/visiting-logs/${id}`)}
              onOpenScanner={() => navigate('/scanner')}
              scheduleByDate={scheduleByDate}
              isExpanded={isExpanded}
              onToggleExpand={() => setIsExpanded((v) => !v)}
            />
          ) : pathname === '/services/merged-disciplines' ? (
            <DisciplinesView />
          ) : pathname === '/services/my-schedule' ? (
            <MyScheduleView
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
          ) : pathname === '/services/schedule' ? (
            <ScheduleCompareView />
          ) : pathname === '/services/acs' ? (
            <AcsView
              onBack={() => navigate('/services')}
              onOpenDigitalPass={() => navigate('/settings/digital-pass')}
            />
          ) : pathname === '/services/group' ? (
            <GroupView />
          ) : pathname === '/services/reservations' ? (
            <ReservationsView
              onBack={() => navigate('/services')}
              onOpenLocationOnMap={() =>
                navigate('/services/maps?campus=v78&to=proj-zone')
              }
            />
          ) : pathname.startsWith('/services/maps') ? (
            <MapView
              initialCampus={searchParams.get('campus') || undefined}
              initialRoom={searchParams.get('room') || undefined}
              initialFrom={searchParams.get('from') || undefined}
              initialTo={searchParams.get('to') || undefined}
              onBack={() => navigate('/services')}
              onUrlSync={syncMapUrl}
            />
          ) : pathname.startsWith('/services') ? (
            <ServicesView
              savedSchedulesCount={savedSchedules.length}
              onNavigate={navigate}
            />
          ) : pathname === '/settings/notifications' ? (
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
          ) : pathname === '/settings/digital-pass' ? (
            <DigitalPassView onBack={() => navigate('/settings')} />
          ) : (
            <ProfileView
              coloredTags={coloredTags}
              onToggleColoredTags={setColoredTags}
              themeMode={themeMode}
              onChangeTheme={setThemeMode}
              quickServiceId={quickServiceId}
              onChangeQuickService={setQuickServiceId}
              unreadNotificationsCount={unreadNotificationsCount}
              onOpenNotifications={() => navigate('/settings/notifications')}
              onOpenDigitalPass={() => navigate('/settings/digital-pass')}
              onResetDemo={handleResetDemo}
            />
          )}
        </div>
      </main>

      <footer className="pulse-footer">
        <a href="https://vk.com/rtu_tc" target="_blank" rel="noreferrer">
          RTU-TC
        </a>{' '}
        @2026
      </footer>

      {/* Mobile bottom navigation bar (< 1095px) */}
      <nav className="pulse-mobile-nav" aria-label="Мобильная навигация">
        <button
          type="button"
          className={`pulse-mobile-nav-btn ${activeTab === 'lessons' ? 'is-active' : ''}`}
          onClick={() => navigate(`/lessons/visiting-logs?date=${selectedDate}`)}
        >
          <BookOutlined />
          <span>Занятия</span>
        </button>
        <button
          type="button"
          className={`pulse-mobile-nav-btn ${activeTab === 'services' ? 'is-active' : ''}`}
          onClick={() => navigate('/services')}
        >
          <AppstoreOutlined />
          <span>Сервисы</span>
        </button>
        <button
          type="button"
          className={`pulse-mobile-nav-btn ${activeTab === 'quick' ? 'is-active' : ''}`}
          onClick={() => navigate(activeQuickService.path)}
        >
          {activeQuickService.icon}
          <span>{activeQuickService.title}</span>
        </button>
        <button
          type="button"
          className={`pulse-mobile-nav-btn ${activeTab === 'settings' ? 'is-active' : ''}`}
          onClick={() => navigate('/settings')}
        >
          <span className="pulse-profile-icon-wrap">
            <UserOutlined />
            {unreadNotificationsCount > 0 && <span className="pulse-profile-dot" />}
          </span>
          <span>Профиль</span>
        </button>
      </nav>
    </div>
  );
}

export default App;
