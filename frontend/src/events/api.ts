import { getStoredSessionToken } from '../api/client';
import { demoStaff, shared, useStorageKey } from './account';
import { savedTopics, topics } from './interests';
import { useEffect, useState } from 'react';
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
export const stageDate = (id: string, iso: string) =>
  id === 'nto-flight' ? date(iso, true) : date(iso) + ' МСК';
export const ended = (event: Entry) => Date.parse(event.endsAt) <= Date.now();
export const date = (iso: string, short = false) =>
  new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: 'numeric',
    month: short ? 'short' : 'long',
    ...(short ? {} : { year: 'numeric', hour: '2-digit', minute: '2-digit' }),
  }).format(new Date(iso));
export async function request(path: string, body?: FormData | object, method?: 'DELETE') {
  const upload = body instanceof FormData;
  const res = await fetch('/api' + path, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(shared
        ? { Authorization: 'Bearer ' + (getStoredSessionToken() ?? '') }
        : { 'X-API-Key': demoStaff() ? 'demo-staff' : 'demo-student' }),
      ...(body && !upload ? { 'Content-Type': 'application/json' } : {}),
    },
    body: upload ? body : JSON.stringify(body),
  });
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
    const channel = new BroadcastChannel('pulse-participation');
    channel.onmessage = () => setSeq((n) => n + 1);
    return () => channel.close();
  }, [path]);
  return { data, error, refresh: () => setSeq((n) => n + 1) };
}
const requests = new Map<string, Promise<Entry[]>>();
export function usePicks() {
  const key = useStorageKey('interests');
  const [chosen, setChosen] = useState(() => savedTopics(key));
  const [picks, setPicks] = useState<Entry[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setPicks(undefined);
    setFailed(false);
    const params = new URLSearchParams({ direction: 'Программная инженерия' });
    const interests = chosen.map((key) => topics[key]);
    for (const topic of interests) params.append('interests', topic);
    for (const subject of DISCIPLINES_SEED.map((s) => s.title)) params.append('subjects', subject);
    const url = '/me/recommendations?' + params;
    const job = requests.get(url) ?? api<Entry[]>(url);
    requests.set(url, job);
    job
      .then((rows) => {
        if (alive) setPicks(rows);
      })
      .catch(() => {
        requests.delete(url);
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [chosen]);
  function apply(next: string[]) {
    localStorage.setItem(key, next.join(','));
    setChosen(next);
  }
  return { picks, failed, chosen, apply };
}
