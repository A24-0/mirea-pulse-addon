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

const SESSION_TOKEN_KEY = 'pulse_session_token_v1';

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
  try {
    return localStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredSessionToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // ignore storage quota errors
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
    path.startsWith('/api/sdo/sync') || path.startsWith('/api/deadlines') ? 100_000 : 45_000;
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
      'Не удалось подключиться к серверу Пульс (localhost:8080). Проверьте, запущен ли бэкенд.'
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
    const errPayload = (parsed && typeof parsed === 'object' ? parsed : {}) as ApiErrorPayload;
    throw new ApiError(
      res.status,
      errPayload.code || `HTTP_${res.status}`,
      errPayload.error || `Ошибка сервера (${res.status})`,
      errPayload.challenge
    );
  }

  return (parsed ?? {}) as T;
}

export async function getAuthAccounts(): Promise<{ accounts: DemoAccount[]; authenticated?: boolean }> {
  return request<{ accounts: DemoAccount[]; authenticated?: boolean }>('/api/auth/accounts', {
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

export async function getMe(): Promise<AuthMeResponse> {
  const res = await request<AuthMeResponse>('/api/auth/me', {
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
