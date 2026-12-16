import { getStoredSessionToken } from '../api/client';
import { useEventAccess, EventSubjects, demoStaff, shared, useStorageKey } from './account';
import { savedTopics, topics } from './interests';
import { useContext, useEffect, useState } from 'react';
import { DISCIPLINES_SEED } from '../data/pulseData';

export type Entry = {
  id: string;
  title: string;
  description: string;
  organizer: string;
  source: string;
  registration: string | null;
  endsAt: string;
  subjects: string[];
  reason?: string;
  mode?: 'subjects' | 'vector' | 'rag';
};
export type Detail = Entry & { stages: { id: string; title: string; dueAt: string | null }[] };
export type Certificate = {
  id: number;
  eventId: string;
  title: string;
  student: string;
  subjects: string[];
  submittedAt: string;
  status: 'approved' | 'rejected' | 'pending';
  points: number | null;
  result: string | null;
};
export type Go = (path: string) => void;
export { useStaff } from './account';
export const feed = '/events';
export const office = '/events/staff';
export const dateOnly = (id: string) => id === 'nto-flight' || id.startsWith('tb27-');
export const stageDate = (id: string, iso: string) =>
  dateOnly(id) ? date(iso, true) : date(iso) + ' МСК';
export const ended = (event: Entry) => Date.parse(event.endsAt) <= Date.now();
export const date = (iso: string, short = false) =>
  new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: 'numeric',
    month: short ? 'short' : 'long',
    ...(short ? {} : { year: 'numeric', hour: '2-digit', minute: '2-digit' }),
  }).format(new Date(iso));
export async function request(path: string, body?: FormData | object, method?: 'DELETE', retry = true): Promise<Response> {
  const upload = body instanceof FormData;
  const token = shared ? getStoredSessionToken() : null;
  const res = await fetch('/api' + path, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(shared
        ? (token ? { Authorization: 'Bearer ' + token } : {})
        : { 'X-API-Key': demoStaff() ? 'demo-staff' : 'demo-student' }),
      ...(body && !upload ? { 'Content-Type': 'application/json' } : {}),
    },
    body: upload ? body : JSON.stringify(body),
  });
  if (res.status === 503 && retry && !method && !body) {
    await new Promise(resolve => setTimeout(resolve, 750));
    return request(path, body, method, false);
  }
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(
      typeof detail.detail === 'string'
        ? detail.detail
        : 'Не удалось получить данные. Попробуйте ещё раз.',
    );
  }
  return res;
}
export async function api<T>(path: string, body?: FormData | object): Promise<T> {
  const res = await request(path, body);
  return res.json();
}
export function useApi<T>(path: string, enabled = true) {
  const access = useEventAccess();
  enabled = enabled && access;
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [seq, setSeq] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setError('');
    api<T>(path)
      .then((value) => {
        if (alive) setData(value);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [path, seq, enabled]);
  useEffect(() => {
    if (
      ![
        '/me/milestones',
        '/me/participations',
        '/staff/notifications',
        '/me/certificates',
        '/staff/certificates',
      ].includes(path)
    )
      return;
    if (!enabled) return;
    const sync = () => { if (!document.hidden) setSeq(n => n + 1); };
    window.addEventListener('focus', sync);
    const timer = window.setInterval(sync, 60000);
    const channel = new BroadcastChannel('pulse-participation');
    channel.onmessage = () => setSeq((n) => n + 1);
    return () => {
      channel.close();
      window.removeEventListener('focus', sync);
      window.clearInterval(timer);
    };
  }, [path, enabled]);
  return { data, error, refresh: () => setSeq((n) => n + 1) };
}
const requests = new Map<string, Promise<{ rows: Entry[]; pending: boolean }>>();
export function usePicks() {
  const access = useEventAccess();
  const actual = useContext(EventSubjects);
  const subjectList = JSON.stringify(shared ? actual : DISCIPLINES_SEED.map(s => s.title));
  const directionKey = useStorageKey('direction');
  const [direction, setDirection] = useState(() => localStorage.getItem(directionKey) ?? '');
  const key = useStorageKey('interests');
  const [chosen, setChosen] = useState(() => savedTopics(key));
  const [picks, setPicks] = useState<Entry[]>();
  const [failed, setFailed] = useState(false);
  const [refining, setRefining] = useState(false);
  useEffect(() => {
    let alive = true;
    if (!access) return;
    setPicks(undefined);
    setRefining(false);
    setFailed(false);
    const params = new URLSearchParams();
    if (direction) params.set('direction', direction);
    const interests = chosen.map((key) => topics[key]);
    for (const topic of interests) params.append('interests', topic);
    for (const subject of JSON.parse(subjectList)) params.append('subjects', subject);
    if (!params.toString()) return;
    const url = '/me/recommendations?' + params;
    function load(path: string) {
      const cacheKey = key + path;
      const current = requests.get(cacheKey);
      if (current) return current;
      const job = request(path)
        .then(async res => ({
          rows: (await res.json()) as Entry[],
          pending: res.headers.get('X-RAG-Status') === 'pending',
        }))
        .finally(() => requests.delete(cacheKey));
      requests.set(cacheKey, job);
      return job;
    }
    let timer: number | undefined;
    async function refine(delay: number, attempts = 0) {
      try {
        const { rows, pending } = await load(url);
        if (!alive) return;
        setPicks(rows);
        setRefining(pending && attempts < 90);
        if (pending && attempts < 90) {
          timer = window.setTimeout(() => refine(Math.min(delay * 2, 10000), attempts + 1), delay);
        }
      } catch {
        if (alive) {
          setRefining(false);
          setFailed(true);
        }
      }
    }
    void refine(1000);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [chosen, direction, key, subjectList, access]);
  function apply(next: string[], field: string) {
    localStorage.setItem(directionKey, field.trim());
    setDirection(field.trim());
    localStorage.setItem(key, next.join(','));
    setChosen(next);
  }
  return { picks, failed, refining, chosen, apply, direction, actual };
}
