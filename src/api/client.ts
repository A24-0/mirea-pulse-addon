import {
  ApiErrorPayload,
  AuthChallengeInfo,
  AuthLoginRequest,
  AuthLoginResponse,
  AuthMeResponse,
  DeadlinePeriod,
  DeadlinesResponse,
  DemoAccount,
  PreferencesPatch,
  PersonalGamification,
  ScheduleCompareResult,
  ScheduleResult,
  ScheduleTarget,
  SubjectRoadmapResponse,
  SyncResult,
  UserPreferences,
} from '../types';

const LEGACY_SESSION_TOKEN_KEY = 'pulse_session_token_v1';
let inMemorySessionToken: string | null = null;

try {
  localStorage.removeItem(LEGACY_SESSION_TOKEN_KEY);
} catch {
  // ignore
}

export class ApiError extends Error {
  status: number;
  code: string;
  challenge?: AuthChallengeInfo;

  constructor(status: number, code: string, message: string, challenge?: AuthChallengeInfo) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.challenge = challenge;
  }
}

export function getStoredSessionToken(): string | null {
  return inMemorySessionToken;
}

export function setStoredSessionToken(token: string | null): void {
  inMemorySessionToken = token;
  try {
    localStorage.removeItem(LEGACY_SESSION_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  clearAuthOn401?: boolean;
  signal?: AbortSignal;
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, clearAuthOn401 = true, signal } = opts;
  const headers: Record<string, string> = {};

  const token = getStoredSessionToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let res: Response;
  const timeoutMs =
    path.startsWith('/api/sdo/sync') ||
    path.startsWith('/api/deadlines') ||
    path.startsWith('/api/study/courses')
      ? 100_000
      : 45_000;
  const timeoutController = !signal ? new AbortController() : null;
  const timerId = timeoutController
    ? window.setTimeout(() => timeoutController.abort(), timeoutMs)
    : null;
  try {
    res = await fetch(path, {
      method,
      credentials: 'include',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: signal ?? timeoutController?.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (timeoutController && !signal) {
        throw new ApiError(
          408,
          'ERR_TIMEOUT',
          'Сервер слишком долго отвечает. Попробуйте повторить запрос.'
        );
      }
      throw err;
    }
    throw new ApiError(
      0,
      'ERR_NETWORK',
      'Не удалось подключиться к серверу «Пульс.Навигатор». Проверьте соединение и доступность бэкенда.'
    );
  } finally {
    if (timerId !== null) {
      window.clearTimeout(timerId);
    }
  }

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    if (res.status === 401 && clearAuthOn401) {
      setStoredSessionToken(null);
    }
    const errPayload = (parsed && typeof parsed === 'object' ? parsed : {}) as ApiErrorPayload & {
      detail?: unknown;
      message?: unknown;
    };
    const fallbackMessage =
      typeof errPayload.detail === 'string'
        ? errPayload.detail
        : typeof errPayload.message === 'string'
          ? errPayload.message
          : undefined;
    throw new ApiError(
      res.status,
      errPayload.code || `HTTP_${res.status}`,
      errPayload.error || fallbackMessage || `Ошибка сервера (${res.status})`,
      errPayload.challenge
    );
  }

  return (parsed ?? {}) as T;
}

export async function getAuthAccounts(): Promise<{
  accounts: DemoAccount[];
  authenticated?: boolean;
  liveAuthEnabled?: boolean;
  passwordRequired?: boolean;
}> {
  return request<{
    accounts: DemoAccount[];
    authenticated?: boolean;
    liveAuthEnabled?: boolean;
    passwordRequired?: boolean;
  }>('/api/auth/accounts', {
    clearAuthOn401: false,
  });
}

export async function login(payload: AuthLoginRequest): Promise<AuthLoginResponse> {
  const resp = await request<AuthLoginResponse>('/api/auth/login', {
    method: 'POST',
    body: payload,
    clearAuthOn401: false,
  });
  if (resp.sessionToken) {
    setStoredSessionToken(resp.sessionToken);
  }
  return resp;
}

export async function getMe(refreshProfile = false): Promise<AuthMeResponse> {
  const res = await request<AuthMeResponse>(refreshProfile ? '/api/auth/me?profile=refresh' : '/api/auth/me', {
    clearAuthOn401: true,
  });
  if (res.sessionToken) {
    setStoredSessionToken(res.sessionToken);
  }
  return res;
}

export function getPersonalGamification(signal?: AbortSignal): Promise<PersonalGamification> {
  return request('/api/profile/gamification', { signal, clearAuthOn401: false });
}

export async function logout(): Promise<{ ok: boolean }> {
  try {
    return await request<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
      clearAuthOn401: true,
    });
  } finally {
    setStoredSessionToken(null);
  }
}

export async function searchSchedule(
  q: string,
  target: 'all' | 'group' | 'teacher' | 'auditorium' = 'all',
  signal?: AbortSignal
): Promise<{ items: ScheduleTarget[]; source: string }> {
  const sp = new URLSearchParams();
  sp.set('q', q);
  sp.set('target', target);
  return request<{ items: ScheduleTarget[]; source: string }>(`/api/schedule/search?${sp.toString()}`, {
    signal,
    clearAuthOn401: false,
  });
}

export async function getSchedule(params: {
  target?: string;
  from?: string;
  to?: string;
  signal?: AbortSignal;
}): Promise<ScheduleResult> {
  const sp = new URLSearchParams();
  if (params.target) sp.set('target', params.target);
  if (params.from) sp.set('from', params.from);
  if (params.to) sp.set('to', params.to);
  return request<ScheduleResult>(`/api/schedule?${sp.toString()}`, {
    signal: params.signal,
    clearAuthOn401: false,
  });
}

export async function compareSchedule(params: {
  targets: string[];
  from?: string;
  to?: string;
  signal?: AbortSignal;
}): Promise<ScheduleCompareResult> {
  const sp = new URLSearchParams();
  sp.set('targets', params.targets.join(','));
  if (params.from) sp.set('from', params.from);
  if (params.to) sp.set('to', params.to);
  return request<ScheduleCompareResult>(`/api/schedule/compare?${sp.toString()}`, {
    signal: params.signal,
    clearAuthOn401: false,
  });
}

export async function getPreferences(): Promise<{ preferences: UserPreferences }> {
  return request<{ preferences: UserPreferences }>('/api/profile/preferences', {
    clearAuthOn401: false,
  });
}

export async function updatePreferences(
  patch: PreferencesPatch
): Promise<{ preferences: UserPreferences }> {
  return request<{ preferences: UserPreferences }>('/api/profile/preferences', {
    method: 'PUT',
    body: patch,
    clearAuthOn401: false,
  });
}

export async function getDeadlines(params: {
  group?: string;
  period?: DeadlinePeriod | 'all';
  now?: string;
  signal?: AbortSignal;
}): Promise<DeadlinesResponse> {
  const sp = new URLSearchParams();
  if (params.group) sp.set('group', params.group);
  if (params.period) sp.set('period', params.period);
  if (params.now) sp.set('now', params.now);
  return request<DeadlinesResponse>(`/api/deadlines?${sp.toString()}`, {
    signal: params.signal,
    clearAuthOn401: false,
  });
}

export async function syncSdo(payload?: {
  group?: string;
  moodleSession?: string;
}): Promise<SyncResult> {
  return request<SyncResult>('/api/sdo/sync', {
    method: 'POST',
    body: payload ?? {},
    clearAuthOn401: false,
  });
}

export async function getSubjectRoadmap(params: {
  group?: string;
  subject: string;
  subjectId?: string;
  signal?: AbortSignal;
}): Promise<SubjectRoadmapResponse> {
  const sp = new URLSearchParams();
  if (params.group) sp.set('group', params.group);
  sp.set('subject', params.subject);
  if (params.subjectId) sp.set('subjectId', params.subjectId);
  return request<SubjectRoadmapResponse>(`/api/subjects/roadmap?${sp.toString()}`, {
    signal: params.signal,
    clearAuthOn401: false,
  });
}

export function getStudyMaterials(course: number) {
  return request<{ demo: boolean; items: import('../components/questions').Material[] }>(
    '/api/subjects/study?course=' + course,
  );
}

export interface StudyChapterSummary {
  id: number;
  position: number;
  title: string;
  overview: string;
  estMinutes: number;
  summaryMd: string;
  flashcardsCount: number;
  questionsCount: number;
  status: 'unlocked' | 'in_progress' | 'passed' | 'mastered';
  bestScorePct: number;
  attemptsCount: number;
  passDaysCount: number;
}

export interface StudyExamTrap {
  id: string;
  topic: string;
  title: string;
  warning: string;
  explanation: string;
  sourceTitle: string;
  sourceUrl: string;
  locator: string;
}

export interface StudySourceItem {
  id: number;
  modId: string;
  section: string;
  title: string;
  kind: string;
  url: string;
  charCount: number;
  parseStatus: string;
}

export interface StudyWeakConcept {
  conceptKey: string;
  conceptTitle: string;
  status: string;
  attempts: number;
  correctCount: number;
  errorNote: string;
  dueAt: string | null;
}

export interface StudyCourseOverview {
  courseId: number;
  subjectName: string;
  groupTitle: string;
  studentKey: string;
  demo: boolean;
  cachedForGroup: boolean;
  status: string;
  sourceCount: number;
  warning: string;
  quickRefMd: string;
  examTraps: StudyExamTrap[];
  lastSyncedAt: string | null;
  stats: {
    totalChapters: number;
    passedChapters: number;
    masteredChapters: number;
    weakConcepts: number;
    dueReviews: number;
    studyXp: number;
  };
  chapters: StudyChapterSummary[];
  sources: StudySourceItem[];
  weakConceptsList: StudyWeakConcept[];
}

export interface StudyFlashcard {
  id: string;
  term: string;
  definition: string;
  sourceTitle: string;
  sourceUrl: string;
  locator: string;
}

export interface StudyCitation {
  sourceTitle: string;
  sourceUrl: string;
  locator: string;
  quote: string;
}

export interface StudyQuestionPublic {
  id: number;
  chapterId: number;
  questionType: string;
  questionTypeLabel: string;
  difficulty: string;
  stem: string;
  options: Array<{ id: string; text: string }>;
  hint: string;
  locator: string;
}

export interface StudyChapterDetail {
  id: number;
  courseId: number;
  position: number;
  title: string;
  overview: string;
  estMinutes: number;
  lessonMd: string;
  summaryMd: string;
  flashcards: StudyFlashcard[];
  citations: StudyCitation[];
  progress: {
    status: string;
    bestScorePct: number;
    attemptsCount: number;
    passDaysCount: number;
  };
  questions: StudyQuestionPublic[];
}

export interface StudyPracticeResponse {
  courseId: number;
  mode: string;
  questions: StudyQuestionPublic[];
}

export interface StudySubmitResultItem {
  questionId: number;
  conceptKey: string;
  conceptTitle: string;
  correct: boolean;
  selectedId: string;
  selectedText: string;
  correctId: string;
  correctText: string;
  explanation: string;
  verifiedQuote: string;
  sourceTitle: string;
  sourceUrl: string;
  locator: string;
  nextReviewDays: number;
}

export interface StudySubmitResponse {
  attemptId: number;
  duplicate: boolean;
  studentKey?: string;
  correctCount: number;
  totalCount: number;
  scorePct: number;
  xpAwarded: number;
  totalStudyXp: number;
  rewards: Array<{ kind: string; label: string; amount: number }>;
  results: StudySubmitResultItem[];
}

export interface StudyAskResponse {
  courseId: number;
  retrievalMode: string;
  grounded: boolean;
  answer: string;
  citations: Array<{
    sourceTitle: string;
    sourceUrl: string;
    locator: string;
    excerpt: string;
  }>;
}

export interface StudyXpSummary {
  studentKey: string;
  userId: string;
  groupTitle: string;
  studyXp: number;
  rewardCount: number;
  masteredChapters: number;
  dueReviews: number;
}

export function getStudyCourse(
  courseId: number,
  opts?: { subject?: string; refresh?: boolean; signal?: AbortSignal }
): Promise<StudyCourseOverview> {
  const sp = new URLSearchParams();
  if (opts?.subject) sp.set('subject', opts.subject);
  if (opts?.refresh) sp.set('refresh', 'true');
  const qs = sp.toString();
  return request<StudyCourseOverview>(`/api/study/courses/${courseId}${qs ? `?${qs}` : ''}`, {
    signal: opts?.signal,
    clearAuthOn401: false,
  });
}

export function getStudyChapter(
  courseId: number,
  chapterId: number,
  signal?: AbortSignal
): Promise<StudyChapterDetail> {
  return request<StudyChapterDetail>(`/api/study/courses/${courseId}/chapters/${chapterId}`, {
    signal,
    clearAuthOn401: false,
  });
}

export function getStudyPractice(
  courseId: number,
  mode: 'diagnostic' | 'weak_drill' | 'daily_review',
  limit = 8
): Promise<StudyPracticeResponse> {
  const sp = new URLSearchParams({ mode, limit: String(limit) });
  return request<StudyPracticeResponse>(`/api/study/courses/${courseId}/practice?${sp.toString()}`, {
    clearAuthOn401: false,
  });
}

export function submitStudyQuiz(
  courseId: number,
  payload: {
    chapterId?: number | null;
    mode: 'chapter_quiz' | 'diagnostic' | 'weak_drill' | 'daily_review';
    answers: Array<{ questionId: number; selectedId: string; usedHint?: boolean }>;
    idempotencyKey?: string;
  }
): Promise<StudySubmitResponse> {
  return request<StudySubmitResponse>(`/api/study/courses/${courseId}/submit`, {
    method: 'POST',
    body: payload,
    clearAuthOn401: false,
  });
}

export function askStudyCourse(
  courseId: number,
  payload: { question: string; chapterId?: number | null }
): Promise<StudyAskResponse> {
  return request<StudyAskResponse>(`/api/study/courses/${courseId}/ask`, {
    method: 'POST',
    body: payload,
    clearAuthOn401: false,
  });
}

export function getStudyXp(signal?: AbortSignal): Promise<StudyXpSummary> {
  return request<StudyXpSummary>('/api/study/xp', {
    signal,
    clearAuthOn401: false,
  });
}
