import { AuthSource, DeadlinePeriod, DueSource, UserRole } from '../types';

export const DEFAULT_PERIOD_DAYS = [1, 7, 30] as const;

export function periodCodeForDays(days: number): DeadlinePeriod {
  const n = Math.trunc(days);
  return n === 1 ? 'today' : (`${n}d` as DeadlinePeriod);
}

export function parsePeriodDays(period: DeadlinePeriod | string): number {
  const clean = String(period || '').trim().toLowerCase();
  if (clean === 'today') return 1;
  const match = /^(\d+)d$/i.exec(clean);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed)) {
      return Math.min(365, Math.max(1, parsed));
    }
  }
  return 7;
}

export function pluralizeDaysRu(days: number): string {
  const n = Math.abs(Math.trunc(days));
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return 'дней';
  const mod10 = n % 10;
  if (mod10 === 1) return 'день';
  if (mod10 >= 2 && mod10 <= 4) return 'дня';
  return 'дней';
}

export function formatPeriodDaysLabel(days: number): string {
  const n = Math.trunc(days);
  return n === 1 ? 'Сегодня' : `${n} ${pluralizeDaysRu(n)}`;
}

export function normalizePeriodDays(raw?: number[] | null): number[] {
  if (!Array.isArray(raw) || raw.length !== 3) {
    return [...DEFAULT_PERIOD_DAYS];
  }
  const seen = new Set<number>();
  for (const item of raw) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 1 || item > 365) {
      return [...DEFAULT_PERIOD_DAYS];
    }
    if (seen.has(item)) {
      return [...DEFAULT_PERIOD_DAYS];
    }
    seen.add(item);
  }
  return [raw[0], raw[1], raw[2]];
}

const MSK_TZ = 'Europe/Moscow';

/** Returns current calendar date YYYY-MM-DD in Europe/Moscow. */
export function getTodayMskIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: MSK_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Extracts YYYY-MM-DD in Europe/Moscow from an RFC3339 timestamp. */
export function toMskDateIso(isoTimestamp: string): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) {
    return isoTimestamp.slice(0, 10);
  }
  return getTodayMskIso(dt);
}

/** Formats an RFC3339 timestamp as DD.MM.YYYY, HH:mm in Europe/Moscow. */
export function formatMskDateTime(isoTimestamp: string): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return isoTimestamp;
  const datePart = new Intl.DateTimeFormat('ru-RU', {
    timeZone: MSK_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(dt);
  const timePart = new Intl.DateTimeFormat('ru-RU', {
    timeZone: MSK_TZ,
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
  return `${datePart}, ${timePart}`;
}

/** Formats an RFC3339 timestamp as DD.MM.YYYY in Europe/Moscow. */
export function formatMskDate(isoTimestamp: string): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return isoTimestamp;
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: MSK_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(dt);
}

/** Formats an RFC3339 timestamp as HH:mm in Europe/Moscow. */
export function formatMskTime(isoTimestamp: string): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: MSK_TZ,
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

/** Calendar-safe day arithmetic on YYYY-MM-DD. */
export function addDaysIso(dateIso: string, delta: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + delta));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/** Formats YYYY-MM-DD as DD.MM.YYYY. */
export function formatRuDate(dateIso: string): string {
  const parts = dateIso.split('-');
  if (parts.length !== 3) return dateIso;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

/** Returns 42-day grid bounds [from, to] for a given year and 0-based month. */
export function getMonthGridBounds(year: number, monthIndex0: number): { from: string; to: string } {
  const firstOfMonth = new Date(Date.UTC(year, monthIndex0, 1));
  const startOffset = (firstOfMonth.getUTCDay() + 6) % 7;
  const gridStart = new Date(Date.UTC(year, monthIndex0, 1 - startOffset));
  const gridEnd = new Date(Date.UTC(year, monthIndex0, 1 - startOffset + 41));
  const fmt = (dt: Date) =>
    `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
      dt.getUTCDate()
    ).padStart(2, '0')}`;
  return { from: fmt(gridStart), to: fmt(gridEnd) };
}

/** Computes "Фамилия И. О." from full displayName without hardcoding PII. */
export function formatShortName(displayName?: string | null): string {
  const cleaned = (displayName || '').trim();
  if (!cleaned) return 'Войти';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0];
  const surname = parts[0];
  const initials = parts
    .slice(1, 3)
    .map((p) => `${p.charAt(0).toUpperCase()}.`)
    .join(' ');
  return `${surname} ${initials}`.trim();
}

/** Computes 2-letter avatar initials from full displayName. */
export function getUserInitials(displayName?: string | null): string {
  const cleaned = (displayName || '').trim();
  if (!cleaned) return 'Г';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0].charAt(0)}${parts[1].charAt(0)}`.toUpperCase();
}

export function formatRoleLabel(role?: UserRole): string {
  switch (role) {
    case 'starosta':
      return 'Староста';
    case 'officer':
      return 'Представитель УО';
    default:
      return 'Студент';
  }
}

export function formatAuthSourceLabel(source?: AuthSource, sdoConnected?: boolean): string {
  if (source === 'sdo_session' || sdoConnected) return 'СДО подключено';
  if (source === 'mirea') return 'Аккаунт МИРЭА';
  return 'Демо-профиль';
}

export function formatDueSourceLabel(source: DueSource): string {
  switch (source) {
    case 'assign_override':
      return 'Переопределение для группы в СДО';
    case 'assign_page':
      return 'Страница задания СДО';
    case 'quiz_page':
      return 'Страница теста СДО';
    case 'description_text':
      return 'Текст условия задания';
    case 'course_card':
      return 'Карточка курса в СДО';
    case 'schedule_rule':
      return 'Правило расписания группы';
    default:
      return source;
  }
}
