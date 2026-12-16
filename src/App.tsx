import { EventUser, EventSubjects } from './events/account';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppstoreOutlined,
  BookOutlined,
  CheckOutlined,
  LoginOutlined,
  LogoutOutlined,
  PushpinOutlined,
  SwapOutlined,
  UserOutlined,
} from '@ant-design/icons';
import {
  ApiError,
  getAuthAccounts,
  getDeadlines,
  getMe,
  getSchedule,
  getStoredSessionToken,
  logout as apiLogout,
  syncSdo,
  updatePreferences,
} from './api/client';
import { INITIAL_NOTIFICATIONS, QUICK_SERVICES, getQuickServiceById } from './data/quickServices';
import { useIsMobile } from './hooks/useIsMobile';
import { AcsView } from './components/AcsView';
import { AuthModal, AuthModalTab } from './components/AuthModal';
import { DigitalPassView } from './components/DigitalPassView';
import { DisciplinesView } from './components/DisciplinesView';
import { GroupView } from './components/GroupView';
import { LessonDetailView } from './components/LessonDetailView';
import { LiquidTabBar } from './components/LiquidTabBar';
import { MapView } from './components/MapView';
import { MyScheduleView } from './components/MyScheduleView';
import { NotificationsView } from './components/NotificationsView';
import { ProfileView } from './components/ProfileView';
import { ReservationsView } from './components/ReservationsView';
import { ScannerView } from './components/ScannerView';
import { ScheduleCompareView } from './components/ScheduleCompareView';
import { ServicesView } from './components/ServicesView';
import { SubjectRoadmapModal } from './components/SubjectRoadmapModal';
import { VisitingLogsView } from './components/VisitingLogsView';
import {
  AlignedDeadline,
  AttendanceStatus,
  AuthLoginResponse,
  CalendarMode,
  DeadlinePeriod,
  DeadlinesCacheMeta,
  DemoAccount,
  LessonItem,
  NavTab,
  NotificationItem,
  PreferencesPatch,
  QuickServiceId,
  SavedSchedule,
  StudentSubmissionSummary,
  SyncResult,
  ThemeMode,
  User,
  UserPreferences,
} from './types';
import {
  DEFAULT_PERIOD_DAYS,
  formatShortName,
  getMonthGridBounds,
  getTodayMskIso,
  normalizePeriodDays,
  parsePeriodDays,
  periodCodeForDays,
} from './utils/dateFormat';

const LS_COLORED_KEY = 'new_pulse_colored_tags_v1';
const LS_QUICK_KEY = 'new_pulse_quick_service_v1';
const LS_THEME_KEY = 'new_pulse_theme_v1';
const LS_NOTIF_KEY = 'new_pulse_notifications_v1';
const LS_READ_REMINDERS_KEY = 'new_pulse_read_reminders_v1';
const LS_SCANNER_NAV_KEY = 'new_pulse_scanner_in_nav_v1';
const LS_PIN_BREADCRUMB_KEY = 'new_pulse_pin_breadcrumb_v1';
const LS_EVENT_STRIP_KEY = 'new_pulse_show_event_strip_v1';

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

const Events = lazy(() => import('./events/Events'));

function normalizeInitialLocation(): string {
  const { pathname, search } = window.location;
  const todayIso = getTodayMskIso();
  if (pathname === '/' || pathname === '/lessons') {
    const params = new URLSearchParams(search);
    if (!params.has('date')) params.set('date', todayIso);
    const target = `/lessons/visiting-logs?${params}`;
    window.history.replaceState(null, '', target);
    return target;
  }
  return pathname + search;
}

function applyAttendanceOverrides(
  raw: Record<string, LessonItem[]>,
  overrides: Record<string, AttendanceStatus>
): Record<string, LessonItem[]> {
  if (Object.keys(overrides).length === 0) return raw;
  const out: Record<string, LessonItem[]> = {};
  for (const [dateIso, list] of Object.entries(raw)) {
    out[dateIso] = list.map((lesson) => {
      const ov = overrides[lesson.id];
      return ov ? { ...lesson, attendance: ov } : lesson;
    });
  }
  return out;
}

function sanitizeSavedSchedules(items: SavedSchedule[]): SavedSchedule[] {
  return items.map((item) => ({
    id: item.id,
    targetType: item.targetType,
    targetTitle: item.targetTitle,
    fullTitle: item.fullTitle,
    kind: item.kind,
    ...(item.iCalLink ? { iCalLink: item.iCalLink } : {}),
    ...(item.subtitle ? { subtitle: item.subtitle } : {}),
  }));
}

export function App() {
  const isMobile = useIsMobile();
  const todayIso = getTodayMskIso();
  const [route, setRoute] = useState<string>(() => normalizeInitialLocation());
  const [isExpanded, setIsExpanded] = useState(false);

  // Auth state
  const [authChecked, setAuthChecked] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);
  const [liveAuthEnabled, setLiveAuthEnabled] = useState(false);
  const [passwordRequired, setPasswordRequired] = useState(false);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<AuthModalTab>('demo');
  // Guest fallback prefs (only used when unauthenticated)
  const [guestActiveGroup, setGuestActiveGroup] = useState('ЭФБО-13-24');
  const [guestSavedSchedules, setGuestSavedSchedules] = useState<SavedSchedule[]>([
    {
      id: 'group:ЭФБО-13-24',
      targetType: 1,
      targetTitle: 'ЭФБО-13-24',
      fullTitle: 'ЭФБО-13-24',
      kind: 'group',
      subtitle: 'Учебная группа · РТУ МИРЭА',
    },
  ]);
  const [guestCalendarMode, setGuestCalendarMode] =
    useState<CalendarMode>('schedule_and_deadlines');
  const [guestDeadlinePeriod, setGuestDeadlinePeriod] = useState<DeadlinePeriod>('7d');
  const [guestPeriodDays, setGuestPeriodDays] = useState<number[]>([...DEFAULT_PERIOD_DAYS]);

  // Derived active preferences
  const activeGroup = preferences?.activeGroup || authUser?.groupTitle || guestActiveGroup;
  const savedSchedules = preferences?.savedSchedules || guestSavedSchedules;
  const calendarMode = preferences?.calendarMode || guestCalendarMode;
  const deadlinePeriod = preferences?.deadlinePeriod || guestDeadlinePeriod;
  const periodDays = useMemo(
    () => normalizePeriodDays(preferences?.periodDays ?? guestPeriodDays),
    [preferences?.periodDays, guestPeriodDays]
  );

  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  // Live schedule state
  const [rawScheduleByDate, setRawScheduleByDate] = useState<Record<string, LessonItem[]>>({});
  const [attendanceOverrides, setAttendanceOverrides] = useState<Record<string, AttendanceStatus>>(
    {}
  );
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [scheduleSource, setScheduleSource] = useState<string | undefined>(undefined);
  const loadedRangeRef = useRef<{ group: string; from: string; to: string } | null>(null);
  const scheduleSeqRef = useRef(0);

  // Live Smart Deadlines state
  const [periodDeadlines, setPeriodDeadlines] = useState<AlignedDeadline[]>([]);
  const [calendarDeadlines, setCalendarDeadlines] = useState<AlignedDeadline[]>([]);
  const roadmapParams = new URL(route, 'http://localhost').searchParams;
  const roadmapSubjectId = roadmapParams.get('subjectId') || undefined;
  const roadmapSubject = roadmapParams.get('subject') ?? (roadmapSubjectId ? '' : null);
  const handleOpenRoadmap = useCallback((subject: string) => {
    const clean = subject.trim();
    if (!clean) return;
    const url = new URL(window.location.href);
    url.searchParams.set('subject', clean);
    const course = calendarDeadlines.find(item => item.subjectName === clean && item.courseId);
    if (course?.courseId) url.searchParams.set('subjectId', String(course.courseId));
    else url.searchParams.delete('subjectId');
    const next = url.pathname + url.search;
    window.history.pushState(null, '', next);
    setRoute(next);
  }, [calendarDeadlines]);
  const handleCloseRoadmap = useCallback(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete('subject');
    url.searchParams.delete('subjectId');
    const next = url.pathname + url.search;
    window.history.pushState(null, '', next);
    setRoute(next);
  }, []);

  const [deadlinesCache, setDeadlinesCache] = useState<DeadlinesCacheMeta | null>(null);
  const [studentSummary, setStudentSummary] = useState<StudentSubmissionSummary | null>(null);
  const [undatedCount, setUndatedCount] = useState(0);
  const [deadlinesLoading, setDeadlinesLoading] = useState(false);
  const [deadlinesError, setDeadlinesError] = useState<string | null>(null);
  const [syncingSdo, setSyncingSdo] = useState(false);
  const [sdoError, setSdoError] = useState<string | null>(null);
  const [lastSyncResult, setLastSyncResult] = useState<SyncResult | null>(null);

  // Auto-dismiss transient SDO sync confirmation (M3 Snackbar / Apple HIG feedback)
  useEffect(() => {
    if (!lastSyncResult) return;
    const timer = window.setTimeout(() => setLastSyncResult(null), 4500);
    return () => window.clearTimeout(timer);
  }, [lastSyncResult]);
  const deadlinesSeqRef = useRef(0);

  // Local UI preferences
  const [coloredTags, setColoredTags] = useState<boolean>(() => loadJson(LS_COLORED_KEY, true));
  const [quickServiceId, setQuickServiceId] = useState<QuickServiceId>(() =>
    loadJson<QuickServiceId>(LS_QUICK_KEY, 'maps')
  );
  const [themeMode, setThemeMode] = useState<ThemeMode>(() =>
    loadJson<ThemeMode>(LS_THEME_KEY, 'dark')
  );
  const [notifications, setNotifications] = useState<NotificationItem[]>(() => {
    const allowedIds = new Set(INITIAL_NOTIFICATIONS.map((n) => n.id));
    const saved = loadJson(LS_NOTIF_KEY, INITIAL_NOTIFICATIONS).filter((n) =>
      allowedIds.has(n.id)
    );
    return saved.length > 0 ? saved : INITIAL_NOTIFICATIONS;
  });
  const [scannerInNav, setScannerInNav] = useState<boolean>(() =>
    loadJson(LS_SCANNER_NAV_KEY, true)
  );
  const [pinBreadcrumbs, setPinBreadcrumbs] = useState<boolean>(() =>
    loadJson(LS_PIN_BREADCRUMB_KEY, true)
  );
  const [showEventStrip, setShowEventStrip] = useState<boolean>(() =>
    loadJson(LS_EVENT_STRIP_KEY, true)
  );

  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const [breadcrumbMenuOpen, setBreadcrumbMenuOpen] = useState(false);

  const quickMenuRef = useRef<HTMLLIElement | null>(null);
  const breadcrumbMenuRef = useRef<HTMLDivElement | null>(null);

  const scheduleByDate = useMemo(
    () => applyAttendanceOverrides(rawScheduleByDate, attendanceOverrides),
    [rawScheduleByDate, attendanceOverrides]
  );

  const navigate = useCallback(
    (to: string) => {
      const target =
        to === '/lessons' ? `/lessons/visiting-logs?date=${getTodayMskIso()}` : to;
      if (window.location.pathname + window.location.search !== target) {
        window.history.pushState(null, '', target);
      }
      setRoute(target);
      setBreadcrumbMenuOpen(false);
    },
    []
  );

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

  // Load demo accounts + check existing session on startup
  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      setLoadingAccounts(true);
      let serverHasSession = false;
      try {
        const accRes = await getAuthAccounts();
        serverHasSession = Boolean(accRes.authenticated);
        if (active) {
          setDemoAccounts(accRes.accounts || []);
          setLiveAuthEnabled(Boolean(accRes.liveAuthEnabled));
          setPasswordRequired(Boolean(accRes.passwordRequired));
          setAccountsError(null);
        }
      } catch (err) {
        if (active) {
          setAccountsError(
            err instanceof ApiError ? err.message : 'Не удалось загрузить список демо-аккаунтов'
          );
        }
      } finally {
        if (active) setLoadingAccounts(false);
      }

      const token = getStoredSessionToken();
      if (!token && !serverHasSession) {
        if (active) {
          setAuthUser(null);
          setPreferences(null);
          setStudentSummary(null);
          setAuthModalOpen(true);
          setAuthChecked(true);
        }
        return;
      }

      try {
        // Restore session from either localStorage Bearer OR HttpOnly pulse_session cookie.
        const me = await getMe();
        if (active) {
          setAuthUser(me.user);
          if (me.user.sdoConnected && me.user.authSource !== 'demo' && me.user.displayName.trim().split(/\s+/).length < 3) {
            void getMe(true).then(({user}) => {
              if (active) setAuthUser(previous => previous?.id === user.id ? user : previous);
            }).catch(() => undefined);
          }
          setPreferences(me.preferences);
          setAuthModalOpen(false);
        }
      } catch (err) {
        if (active) {
          const isAuthRejected = err instanceof ApiError && err.status === 401;
          const hasStoredToken = Boolean(getStoredSessionToken());
          // Only force login modal when unauthenticated (401) or no stored session exists.
          if (isAuthRejected || !hasStoredToken) {
            setAuthUser(null);
            setPreferences(null);
            setStudentSummary(null);
            setAuthModalOpen(true);
          }
        }
      } finally {
        if (active) setAuthChecked(true);
      }
    };
    bootstrap();
    return () => {
      active = false;
    };
  }, []);

  // Load schedule for a given group + range
  const fetchScheduleRange = useCallback(
    async (group: string, from: string, to: string, replaceAll: boolean) => {
      const seq = ++scheduleSeqRef.current;
      setScheduleLoading(true);
      setScheduleError(null);
      try {
        const res = await getSchedule({ target: group, from, to });
        if (seq !== scheduleSeqRef.current) return;
        setScheduleSource(res.source);
        setRawScheduleByDate((prev) =>
          replaceAll ? res.lessonsByDate || {} : { ...prev, ...(res.lessonsByDate || {}) }
        );
        const cur = loadedRangeRef.current;
        if (replaceAll || !cur || cur.group !== group) {
          loadedRangeRef.current = { group, from, to };
        } else {
          loadedRangeRef.current = {
            group,
            from: from < cur.from ? from : cur.from,
            to: to > cur.to ? to : cur.to,
          };
        }
      } catch (err) {
        if (seq !== scheduleSeqRef.current) return;
        setScheduleError(
          err instanceof ApiError ? err.message : 'Не удалось загрузить расписание группы'
        );
      } finally {
        if (seq === scheduleSeqRef.current) {
          setScheduleLoading(false);
        }
      }
    },
    []
  );

  // Load deadlines (period-filtered + full collection for calendar markers)
  const fetchDeadlinesData = useCallback(
    async (group: string, period: DeadlinePeriod) => {
      const seq = ++deadlinesSeqRef.current;
      setDeadlinesLoading(true);
      setDeadlinesError(null);
      try {
        const [periodRes, allRes] = await Promise.all([
          getDeadlines({ group, period }),
          getDeadlines({ group, period: 'all' }),
        ]);
        if (seq !== deadlinesSeqRef.current) return;
        setPeriodDeadlines(periodRes.deadlines || []);
        setCalendarDeadlines(allRes.deadlines || []);
        setUndatedCount(periodRes.undatedCount ?? allRes.undatedCount ?? 0);
        if (allRes.cache || periodRes.cache) {
          setDeadlinesCache(allRes.cache ?? periodRes.cache ?? null);
        }
        setStudentSummary(allRes.studentSummary ?? periodRes.studentSummary ?? null);
      } catch (err) {
        if (seq !== deadlinesSeqRef.current) return;
        setDeadlinesError(
          err instanceof ApiError ? err.message : 'Не удалось загрузить дедлайны СДО'
        );
      } finally {
        if (seq === deadlinesSeqRef.current) {
          setDeadlinesLoading(false);
        }
      }
    },
    []
  );

  // Ensure calendar month range is fetched when user navigates months
  const handleEnsureDateRange = useCallback(
    (from: string, to: string) => {
      if (!authChecked) return;
      const cur = loadedRangeRef.current;
      if (cur && cur.group === activeGroup && cur.from <= from && cur.to >= to) {
        return;
      }
      const isNewGroup = !cur || cur.group !== activeGroup;
      fetchScheduleRange(activeGroup, from, to, isNewGroup);
    },
    [authChecked, activeGroup, fetchScheduleRange]
  );

  // Reload schedule & deadlines when activeGroup or auth state changes
  useEffect(() => {
    if (!authChecked) return;
    const urlObj = new URL(route, 'http://localhost');
    const curDate = urlObj.searchParams.get('date') || todayIso;
    const [y, m] = curDate.split('-').map(Number);
    const bounds = getMonthGridBounds(y || 2026, (m || 12) - 1);

    const prevGroup = loadedRangeRef.current?.group;
    if (prevGroup !== activeGroup) {
      loadedRangeRef.current = null;
      setLastSyncResult(null);
      setSdoError(null);
      setDeadlinesCache(null);
      setStudentSummary(null);
      fetchScheduleRange(activeGroup, bounds.from, bounds.to, true);
    } else if (!loadedRangeRef.current) {
      fetchScheduleRange(activeGroup, bounds.from, bounds.to, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authChecked, activeGroup, authUser?.id]);

  // Reload period deadlines when group, period, or authenticated user changes
  useEffect(() => {
    if (!authChecked) return;
    fetchDeadlinesData(activeGroup, deadlinePeriod);
  }, [authChecked, activeGroup, deadlinePeriod, authUser?.id, fetchDeadlinesData]);

  // Patch preferences helper (always sends only the changed field!)
  const patchPreferences = useCallback(
    async (patch: PreferencesPatch) => {
      setPrefsError(null);
      if (!authUser) {
        if (patch.activeGroup !== undefined) setGuestActiveGroup(patch.activeGroup);
        if (patch.savedSchedules !== undefined) setGuestSavedSchedules(patch.savedSchedules);
        if (patch.calendarMode !== undefined) setGuestCalendarMode(patch.calendarMode);
        if (patch.deadlinePeriod !== undefined) setGuestDeadlinePeriod(patch.deadlinePeriod);
        if (patch.periodDays !== undefined) {
          setGuestPeriodDays(normalizePeriodDays(patch.periodDays));
        }
        return;
      }
      setSavingPrefs(true);
      try {
        const res = await updatePreferences(patch);
        setPreferences(res.preferences);
      } catch (err) {
        setPrefsError(
          err instanceof ApiError ? err.message : 'Не удалось сохранить настройки на сервере'
        );
      } finally {
        setSavingPrefs(false);
      }
    },
    [authUser]
  );

  const handleChangeActiveGroup = useCallback(
    async (nextGroup: string) => {
      const clean = nextGroup.trim();
      if (!clean || clean === activeGroup) return;
      setAttendanceOverrides({});
      loadedRangeRef.current = null;
      await patchPreferences({ activeGroup: clean });
    },
    [activeGroup, patchPreferences]
  );

  const handleChangeCalendarMode = useCallback(
    async (nextMode: CalendarMode) => {
      if (nextMode === calendarMode) return;
      await patchPreferences({ calendarMode: nextMode });
    },
    [calendarMode, patchPreferences]
  );

  const handleChangeDeadlinePeriod = useCallback(
    async (nextPeriod: DeadlinePeriod) => {
      if (nextPeriod === deadlinePeriod) return;
      await patchPreferences({ deadlinePeriod: nextPeriod });
    },
    [deadlinePeriod, patchPreferences]
  );

  const handleChangePeriodDays = useCallback(
    async (nextDays: number[]) => {
      const normalized = normalizePeriodDays(nextDays);
      const isSame =
        normalized.length === periodDays.length &&
        normalized.every((val, idx) => val === periodDays[idx]);
      if (isSame) return;

      if (!authUser) {
        const currentDays = parsePeriodDays(deadlinePeriod);
        const oldIdx = periodDays.indexOf(currentDays);
        setGuestPeriodDays(normalized);
        if (!normalized.includes(currentDays)) {
          const snappedDays =
            oldIdx >= 0 && oldIdx < normalized.length ? normalized[oldIdx] : normalized[1];
          setGuestDeadlinePeriod(periodCodeForDays(snappedDays));
        }
        return;
      }

      await patchPreferences({ periodDays: normalized });
    },
    [authUser, deadlinePeriod, patchPreferences, periodDays]
  );

  const handleAddSavedSchedule = useCallback(
    async (item: SavedSchedule) => {
      if (savedSchedules.some((s) => s.id === item.id || s.targetTitle === item.targetTitle)) {
        return;
      }
      const next = sanitizeSavedSchedules([...savedSchedules, item]);
      await patchPreferences({ savedSchedules: next });
    },
    [savedSchedules, patchPreferences]
  );

  const handleRemoveSavedSchedule = useCallback(
    async (id: string) => {
      const next = sanitizeSavedSchedules(savedSchedules.filter((s) => s.id !== id));
      await patchPreferences({ savedSchedules: next });
    },
    [savedSchedules, patchPreferences]
  );

  const handleSyncSdo = useCallback(async () => {
    setSyncingSdo(true);
    setSdoError(null);
    try {
      const res = await syncSdo({ group: activeGroup });
      setLastSyncResult(res);
      if (res.studentSummary !== undefined) {
        setStudentSummary(res.studentSummary);
      }
      await fetchDeadlinesData(activeGroup, deadlinePeriod);
    } catch (err) {
      setSdoError(err instanceof ApiError ? err.message : 'Не удалось синхронизировать СДО');
    } finally {
      setSyncingSdo(false);
    }
  }, [activeGroup, deadlinePeriod, fetchDeadlinesData]);

  const handleLoginSuccess = useCallback(
    (resp: AuthLoginResponse) => {
      setAuthUser(resp.user);
      setPreferences(resp.preferences);
      setAuthModalOpen(false);
      setPrefsError(null);
      setSdoError(null);
      setLastSyncResult(null);
      setAttendanceOverrides({});

      // Seed immediately with login response lessons while full month range fetches
      if (resp.lessonsByDate && Object.keys(resp.lessonsByDate).length > 0) {
        setRawScheduleByDate(resp.lessonsByDate);
        setScheduleSource(resp.scheduleSource);
      }
      // Hydrate pre-warmed group deadlines & cache metadata immediately on login
      if (Array.isArray(resp.deadlines)) {
        setCalendarDeadlines(resp.deadlines);
      }
      setDeadlinesCache(resp.deadlinesCache ?? null);
      setStudentSummary(resp.studentSummary ?? null);
      loadedRangeRef.current = null;
      const targetGroup = resp.preferences?.activeGroup || resp.user.groupTitle || 'ЭФБО-13-24';
      const curDate = new URL(route, 'http://localhost').searchParams.get('date') || todayIso;
      const [y, m] = curDate.split('-').map(Number);
      const bounds = getMonthGridBounds(y || 2026, (m || 12) - 1);
      fetchScheduleRange(targetGroup, bounds.from, bounds.to, true);
      fetchDeadlinesData(targetGroup, resp.preferences?.deadlinePeriod || '7d');
    },
    [fetchDeadlinesData, fetchScheduleRange, route, todayIso]
  );

  const handleLogout = useCallback(async () => {
    await apiLogout();
    setAuthUser(null);
    setPreferences(null);
    setLastSyncResult(null);
    setDeadlinesCache(null);
    setStudentSummary(null);
    setSdoError(null);
    setPrefsError(null);
    setAttendanceOverrides({});
    loadedRangeRef.current = null;
    setAuthModalTab('demo');
    setAuthModalOpen(true);
  }, []);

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
      if (breadcrumbMenuRef.current && !breadcrumbMenuRef.current.contains(node)) {
        setBreadcrumbMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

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

  useEffect(() => {
    try {
      localStorage.setItem(LS_EVENT_STRIP_KEY, JSON.stringify(showEventStrip));
    } catch {
      // ignore
    }
  }, [showEventStrip]);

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

  const [readReminderIds, setReadReminderIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(LS_READ_REMINDERS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem(LS_READ_REMINDERS_KEY, JSON.stringify(readReminderIds));
    } catch {
      // ignore
    }
  }, [readReminderIds]);

  const smartDeadlineNotifications = useMemo<NotificationItem[]>(() => {
    const readSet = new Set(readReminderIds);
    const nowMs = Date.now();
    const out: NotificationItem[] = [];
    for (const d of calendarDeadlines) {
      if (d.isSubmitted || d.status === 'submitted') continue;
      const dueIso = d.effectiveDueAt || d.sdoDueAt;
      if (!dueIso) continue;
      const dueMs = Date.parse(dueIso);
      if (Number.isNaN(dueMs)) continue;
      const diffDays = Math.ceil((dueMs - nowMs) / 86_400_000);
      if (diffDays < 0 || diffDays > 7) continue;
      const isUrgent = diffDays <= 3;
      const id = `${isUrgent ? 'dl-3d-' : 'dl-7d-'}${d.id}`;
      const formatted = new Intl.DateTimeFormat('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Moscow',
      }).format(new Date(dueMs));
      out.push({
        id,
        dateGroup: isUrgent ? 'Умные напоминания (≤ 3 дня)' : 'Умные напоминания (≤ 7 дней)',
        title: isUrgent ? 'Срочно: дедлайн ≤ 3 дней' : 'Напоминание: дедлайн ≤ 7 дней',
        body: `${d.subjectName}: ${d.title} — сдача ${formatted} МСК`,
        time: diffDays === 0 ? 'Сегодня' : `Через ${diffDays} дн.`,
        unread: !readSet.has(id),
        targetPath: '/lessons/visiting-logs',
      });
    }
    return out;
  }, [calendarDeadlines, readReminderIds]);

  const allNotifications = useMemo(
    () => [...smartDeadlineNotifications, ...notifications],
    [smartDeadlineNotifications, notifications]
  );

  const activeQuickService = getQuickServiceById(quickServiceId);
  const unreadNotificationsCount = allNotifications.filter((n) => n.unread).length;

  const eventPage = pathname === '/events' || pathname.startsWith('/events/');
  const isScannerRoute = pathname.startsWith('/scanner');
  const activeTab: NavTab | null = isScannerRoute
    ? null
    : pathname.startsWith(activeQuickService.path)
      ? 'quick'
      : eventPage || pathname.startsWith('/services')
        ? 'services'
        : pathname.startsWith('/settings')
          ? 'settings'
          : 'lessons';

  const selectedDate = searchParams.get('date') || todayIso;
  const lessonQueueMatch = pathname.match(/^\/lessons\/visiting-logs\/([^/]+)\/queue$/);
  const lessonMatch = pathname.match(/^\/lessons\/visiting-logs\/([^/]+)$/);
  const activeLessonId = lessonQueueMatch
    ? decodeURIComponent(lessonQueueMatch[1])
    : lessonMatch
      ? decodeURIComponent(lessonMatch[1])
      : null;
  const isLessonQueueSubpage = Boolean(lessonQueueMatch);
  const lessonEntry = activeLessonId ? findLessonById(scheduleByDate, activeLessonId) : null;

  const handleUpdateMyAttendance = (_dateIso: string, lessonId: string, next: AttendanceStatus) => {
    setAttendanceOverrides((prev) => ({
      ...prev,
      [lessonId]: next,
    }));
  };

  const handleResetDemo = () => {
    localStorage.removeItem(LS_COLORED_KEY);
    localStorage.removeItem(LS_QUICK_KEY);
    localStorage.removeItem(LS_THEME_KEY);
    localStorage.removeItem(LS_NOTIF_KEY);
    localStorage.removeItem(LS_SCANNER_NAV_KEY);
    localStorage.removeItem(LS_PIN_BREADCRUMB_KEY);
    localStorage.removeItem(LS_EVENT_STRIP_KEY);
    setAttendanceOverrides({});
    setColoredTags(true);
    setQuickServiceId('maps');
    setThemeMode('dark');
    setNotifications(INITIAL_NOTIFICATIONS);
    setScannerInNav(true);
    setPinBreadcrumbs(true);
    setShowEventStrip(true);
    navigate(`/lessons/visiting-logs?date=${todayIso}`);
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
        path: `/lessons/visiting-logs/${encodeURIComponent(lessonEntry.lesson.id)}`,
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
  } else if (eventPage) {
    breadcrumbs.push({ label: 'Сервисы', path: '/services' });
    breadcrumbs.push({ label: 'Мероприятия', path: pathname === '/events' ? undefined : '/events' });
    if (pathname !== '/events') {
      breadcrumbs.push({ label: pathname === '/events/staff' ? 'Учебный отдел' : 'Карточка' });
    }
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

  const openAuthModalWithTab = (tab: AuthModalTab = 'demo') => {
    setAuthModalTab(tab);
    setAuthModalOpen(true);
  };

  const eventSubjects = useMemo(() => {
    if (!authUser || activeGroup !== authUser.groupTitle) return [];
    return Array.from(new Set([
      ...Object.values(scheduleByDate).flat().map(lesson => lesson.subject),
      ...calendarDeadlines.map(task => task.subjectName),
    ].map(subject => subject.trim()).filter(Boolean))).sort().slice(0, 32);
  }, [authUser, activeGroup, scheduleByDate, calendarDeadlines]);

  const renderContent = () => {
    if (eventPage) {
      return (
        <Suspense fallback={<div role="status">Загрузка мероприятий…</div>}>
          <Events
            path={pathname}
            go={navigate}
            scheduleByDate={scheduleByDate}
            deadlines={calendarDeadlines}
            key={pathname}
          />
        </Suspense>
      );
    }
    if (pathname.startsWith('/scanner')) {
      return <ScannerView isMobile={isMobile} />;
    }
    if (lessonEntry) {
      return (
        <LessonDetailView
          isMobile={isMobile}
          isQueueSubpage={isLessonQueueSubpage}
          user={authUser}
          dateIso={lessonEntry.dateIso}
          lesson={lessonEntry.lesson}
          scheduleByDate={scheduleByDate}
          onBack={() =>
            navigate(
              isLessonQueueSubpage
                ? `/lessons/visiting-logs/${encodeURIComponent(lessonEntry.lesson.id)}`
                : `/lessons/visiting-logs?date=${lessonEntry.dateIso}`
            )
          }
          onOpenQueueSubpage={() =>
            navigate(`/lessons/visiting-logs/${encodeURIComponent(lessonEntry.lesson.id)}/queue`)
          }
          onOpenGroupSchedule={() => navigate('/services/my-schedule')}
          onOpenRoomOnMap={(campusId, room) =>
            navigate(
              `/services/maps?campus=${encodeURIComponent(campusId)}&room=${encodeURIComponent(room)}`
            )
          }
          onUpdateMyAttendance={handleUpdateMyAttendance}
          onOpenRoadmap={handleOpenRoadmap}
        />
      );
    }
    if (pathname.startsWith('/lessons')) {
      return (
        <VisitingLogsView
          deadlinesView={searchParams.get('view') === 'deadlines'}
          go={navigate}
          isMobile={isMobile}
          selectedDate={selectedDate}
          onSelectDate={(d) => navigate(`/lessons/visiting-logs?date=${d}`)}
          onOpenLesson={(id) => navigate(`/lessons/visiting-logs/${encodeURIComponent(id)}`)}
          onOpenScanner={() => navigate('/scanner')}
          onOpenRoadmap={handleOpenRoadmap}
          scheduleByDate={scheduleByDate}
          scheduleLoading={scheduleLoading}
          scheduleError={scheduleError}
          scheduleSource={scheduleSource}
          onEnsureDateRange={handleEnsureDateRange}
          activeGroup={activeGroup}
          onChangeActiveGroup={handleChangeActiveGroup}
          calendarMode={calendarMode}
          onChangeCalendarMode={handleChangeCalendarMode}
          deadlinePeriod={deadlinePeriod}
          onChangeDeadlinePeriod={handleChangeDeadlinePeriod}
          periodDays={periodDays}
          periodDeadlines={periodDeadlines}
          calendarDeadlines={calendarDeadlines}
          deadlinesCache={deadlinesCache}
          studentSummary={studentSummary}
          undatedCount={undatedCount}
          deadlinesLoading={deadlinesLoading}
          deadlinesError={deadlinesError}
          onRetryDeadlines={() => fetchDeadlinesData(activeGroup, deadlinePeriod)}
          syncingSdo={syncingSdo}
          sdoError={sdoError}
          lastSyncResult={lastSyncResult}
          onSyncSdo={handleSyncSdo}
          onOpenSdoAuth={() => openAuthModalWithTab('sdo_session')}
          prefsError={prefsError}
          showEventStrip={showEventStrip}
          isExpanded={isExpanded}
          onToggleExpand={() => setIsExpanded((v) => !v)}
        />
      );
    }
    if (pathname === '/services/merged-disciplines') {
      return (
        <DisciplinesView
          isMobile={isMobile}
          user={authUser}
          activeGroup={activeGroup}
          onBack={() => navigate('/services')}
          onOpenRoadmap={handleOpenRoadmap}
        />
      );
    }
    if (pathname === '/services/my-schedule') {
      return (
        <MyScheduleView
          isMobile={isMobile}
          onBack={() => navigate('/services')}
          activeGroup={activeGroup}
          savedSchedules={savedSchedules}
          savingPrefs={savingPrefs}
          prefsError={prefsError}
          onAddSchedule={handleAddSavedSchedule}
          onRemoveSchedule={handleRemoveSavedSchedule}
          onSelectActiveGroup={handleChangeActiveGroup}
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
          activeGroup={activeGroup}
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
      return (
        <GroupView
          isMobile={isMobile}
          user={authUser}
          activeGroup={activeGroup}
          onBack={() => navigate('/services')}
        />
      );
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
          notifications={allNotifications}
          onMarkAllRead={() => {
            setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
            setReadReminderIds((prev) =>
              Array.from(new Set([...prev, ...smartDeadlineNotifications.map((n) => n.id)]))
            );
          }}
          onMarkOneRead={(id) => {
            if (id.startsWith('dl-')) {
              setReadReminderIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
            } else {
              setNotifications((prev) =>
                prev.map((n) => (n.id === id ? { ...n, unread: false } : n))
              );
            }
          }}
          onNavigate={navigate}
          onBack={() => navigate('/settings')}
        />
      );
    }
    if (pathname === '/settings/digital-pass') {
      return (
        <DigitalPassView
          user={authUser}
          activeGroup={activeGroup}
          onBack={() => navigate('/settings')}
        />
      );
    }
    return (
      <ProfileView
        isMobile={isMobile}
        user={authUser}
        activeGroup={activeGroup}
        calendarMode={calendarMode}
        deadlinePeriod={deadlinePeriod}
        periodDays={periodDays}
        savingPrefs={savingPrefs}
        prefsError={prefsError}
        onChangeActiveGroup={handleChangeActiveGroup}
        onChangeCalendarMode={handleChangeCalendarMode}
        onChangeDeadlinePeriod={handleChangeDeadlinePeriod}
        onChangePeriodDays={handleChangePeriodDays}
        onOpenAuthModal={() => openAuthModalWithTab('demo')}
        onLogout={handleLogout}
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
        showEventStrip={showEventStrip}
        onToggleShowEventStrip={setShowEventStrip}
        unreadNotificationsCount={unreadNotificationsCount}
        onOpenNotifications={() => navigate('/settings/notifications')}
        onOpenDigitalPass={() => navigate('/settings/digital-pass')}
        onResetDemo={handleResetDemo}
      />
    );
  };

  const authModalElement = (
    <AuthModal
      open={authModalOpen}
      onClose={() => setAuthModalOpen(false)}
      demoAccounts={demoAccounts}
      loadingAccounts={loadingAccounts}
      accountsError={accountsError}
      liveAuthEnabled={liveAuthEnabled}
      passwordRequired={passwordRequired}
      initialTab={authModalTab}
      currentUser={authUser}
      onSuccess={handleLoginSuccess}
    />
  );

  const roadmapModalElement =
    roadmapSubject !== null && authChecked && !authModalOpen ? (
      <SubjectRoadmapModal
        userId={authUser?.id}
        key={roadmapSubject + ':' + (authUser?.id ?? 'guest')}
        subject={roadmapSubject}
        subjectId={roadmapSubjectId}
        activeGroup={activeGroup}
        isMobile={isMobile}
        onClose={handleCloseRoadmap}
      />
    ) : null;

  // ==========================================================================
  // DEDICATED MOBILE SHELL (< 1095px)
  // ==========================================================================
  if (isMobile) {
    const isMapPage = pathname.startsWith('/services/maps');
    return (
      <div className="m-shell">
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
                      setBreadcrumbMenuOpen(false);
                      openAuthModalWithTab('demo');
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <SwapOutlined />
                      <span>{authUser ? 'Сменить аккаунт' : 'Войти в аккаунт'}</span>
                    </span>
                  </button>
                  {authUser && (
                    <button
                      type="button"
                      className="profile-pop-item"
                      onClick={() => {
                        setBreadcrumbMenuOpen(false);
                        handleLogout();
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--pulse-danger-text)' }}>
                        <LogoutOutlined />
                        <span>Выйти</span>
                      </span>
                    </button>
                  )}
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

            <button
              type="button"
              className="m-header-auth-chip"
              onClick={() => openAuthModalWithTab('demo')}
              title={authUser ? 'Сменить аккаунт' : 'Войти'}
            >
              {authUser ? formatShortName(authUser.displayName) : 'Войти'}
            </button>
          </nav>
        )}

        <main className={`m-main ${isMapPage ? 'is-map-page' : ''}`}><EventUser.Provider key={authUser?.id ?? 'guest'} value={authUser}><EventSubjects.Provider value={eventSubjects}>{renderContent()}</EventSubjects.Provider></EventUser.Provider></main>

        <LiquidTabBar
          activeTab={isScannerRoute ? 'scanner' : activeTab}
          scannerInNav={scannerInNav}
          unreadNotificationsCount={unreadNotificationsCount}
          activeQuickService={activeQuickService}
          quickServices={QUICK_SERVICES}
          quickServiceId={quickServiceId}
          onSelectTab={(tab) => {
            switch (tab) {
              case 'lessons':
                navigate(`/lessons/visiting-logs?date=${selectedDate}`);
                break;
              case 'services':
                navigate('/services');
                break;
              case 'scanner':
                navigate('/scanner');
                break;
              case 'settings':
                navigate('/settings');
                break;
            }
          }}
          onOpenQuickService={() => navigate(activeQuickService.path)}
          onChangeQuickService={(srv) => {
            setQuickServiceId(srv.id);
            navigate(srv.path);
          }}
        />

        {authModalElement}
        {roadmapModalElement}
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

          <div className="pulse-header-right">
            {authUser ? (
              <>
                <button
                  type="button"
                  className="pulse-profile-btn"
                  onClick={() => navigate('/settings')}
                  title={`Профиль (${authUser.displayName})`}
                >
                  <span className="pulse-profile-icon-wrap">
                    <UserOutlined />
                    {unreadNotificationsCount > 0 && <span className="pulse-profile-dot" />}
                  </span>
                  <span className="pulse-profile-name">
                    {formatShortName(authUser.displayName)}
                  </span>
                </button>

                <button
                  type="button"
                  className="pulse-btn"
                  style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                  onClick={() => openAuthModalWithTab('demo')}
                  title="Сменить аккаунт / Войти"
                >
                  <SwapOutlined />
                  <span>Сменить</span>
                </button>

                <button
                  type="button"
                  className="pulse-btn pulse-btn-icon"
                  style={{ width: 30, height: 30 }}
                  onClick={handleLogout}
                  title="Выйти"
                  aria-label="Выйти"
                >
                  <LogoutOutlined />
                </button>
              </>
            ) : (
              <button
                type="button"
                className="pulse-btn pulse-btn-primary"
                onClick={() => openAuthModalWithTab('demo')}
              >
                <LoginOutlined />
                <span>Войти</span>
              </button>
            )}
          </div>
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

          <EventUser.Provider key={authUser?.id ?? 'guest'} value={authUser}><EventSubjects.Provider value={eventSubjects}>{renderContent()}</EventSubjects.Provider></EventUser.Provider>
        </div>
      </main>

      <footer className="pulse-footer">
        <a href="https://vk.com/rtu_tc" target="_blank" rel="noreferrer">
          RTU-TC
        </a>{' '}
        @2026
      </footer>

      {authModalElement}
      {roadmapModalElement}
    </div>
  );
}

export default App;
