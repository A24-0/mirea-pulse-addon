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
export const isStaff = () => sessionStorage.getItem('pulse.events.role') === 'staff';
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
