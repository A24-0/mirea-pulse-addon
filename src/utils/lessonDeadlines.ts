import { AlignedDeadline, LessonItem } from '../types';

export type AttachedDeadlineTone = 'overdue' | 'upcoming' | 'submitted' | null;

export interface AttachedDeadlinesResult {
  deadlinesByLessonId: Record<string, AlignedDeadline[]>;
  unattachedDeadlines: AlignedDeadline[];
}

const STOP_WORDS = new Set([
  'для',
  'при',
  'или',
  'под',
  'над',
  'без',
  'про',
  'как',
  'что',
  'это',
  'все',
  'его',
  'она',
  'они',
  'курс',
  'часть',
]);

export function normalizeSubjectName(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeSubject(normalized: string): string[] {
  if (!normalized) return [];
  return normalized
    .split(' ')
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[i] === b[i]) i++;
  return i;
}

function tokensSimilar(a: string, b: string): boolean {
  if (a === b) return true;
  const minLen = Math.min(a.length, b.length);
  const maxLen = Math.max(a.length, b.length);
  if (minLen >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  if (minLen >= 3 && maxLen - minLen <= 1 && (a.startsWith(b) || b.startsWith(a))) return true;
  if (minLen >= 5) {
    const prefix = commonPrefixLength(a, b);
    if (prefix >= Math.max(5, minLen - 2)) return true;
  }
  return false;
}

export function subjectsMatch(subjectA: string | undefined | null, subjectB: string | undefined | null): boolean {
  const a = normalizeSubjectName(subjectA);
  const b = normalizeSubjectName(subjectB);
  if (!a || !b) return false;
  if (a === b) return true;

  if ((a.length >= 4 && b.includes(a)) || (b.length >= 4 && a.includes(b))) {
    return true;
  }

  const tokensA = tokenizeSubject(a);
  const tokensB = tokenizeSubject(b);
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const [smaller, larger] = tokensA.length <= tokensB.length ? [tokensA, tokensB] : [tokensB, tokensA];
  let matched = 0;
  for (const t of smaller) {
    if (larger.some((other) => tokensSimilar(t, other))) {
      matched++;
    }
  }

  if (smaller.length === 1) return matched === 1;
  if (smaller.length === 2) return matched === 2;
  return matched >= 2 && matched / smaller.length >= 0.6;
}

/**
 * Attach same-day deadlines to matching lessons on that day.
 * Priority:
 *  1. Exact `d.matchedLesson?.id` matching a lesson's `id` on that day.
 *  2. Same `d.matchedLesson?.pairNumber` AND normalized subject match.
 *  3. Fallback same-day subject match, preferring the first ПР / ЛАБ lesson of that subject.
 */
export function attachDeadlinesToLessons(
  lessons: LessonItem[],
  dayDeadlines: AlignedDeadline[]
): AttachedDeadlinesResult {
  const deadlinesByLessonId: Record<string, AlignedDeadline[]> = {};
  const unattachedDeadlines: AlignedDeadline[] = [];

  if (dayDeadlines.length === 0) {
    return { deadlinesByLessonId, unattachedDeadlines };
  }

  if (lessons.length === 0) {
    return { deadlinesByLessonId, unattachedDeadlines: [...dayDeadlines] };
  }

  const lessonById = new Map<string, LessonItem>();
  for (const l of lessons) {
    lessonById.set(l.id, l);
  }

  for (const d of dayDeadlines) {
    let target: LessonItem | undefined;

    // 1. Exact matchedLesson.id match
    if (d.matchedLesson?.id) {
      target = lessonById.get(d.matchedLesson.id);
    }

    // 2. Same pairNumber + normalized subject match
    if (!target && d.matchedLesson && typeof d.matchedLesson.pairNumber === 'number') {
      const targetPair = d.matchedLesson.pairNumber;
      target = lessons.find(
        (l) => l.pairNumber === targetPair && subjectsMatch(d.subjectName, l.subject)
      );
    }

    // 3. Fallback same-day subject match, preferring ПР / ЛАБ first
    if (!target) {
      const subjectCandidates = lessons.filter((l) => subjectsMatch(d.subjectName, l.subject));
      if (subjectCandidates.length > 0) {
        target =
          subjectCandidates.find((l) => l.type === 'ПР' || l.type === 'ЛАБ') ||
          subjectCandidates[0];
      }
    }

    if (target) {
      if (!deadlinesByLessonId[target.id]) {
        deadlinesByLessonId[target.id] = [];
      }
      deadlinesByLessonId[target.id].push(d);
    } else {
      unattachedDeadlines.push(d);
    }
  }

  return { deadlinesByLessonId, unattachedDeadlines };
}

export function getAttachedDeadlineTone(deadlines: AlignedDeadline[]): AttachedDeadlineTone {
  if (!deadlines || deadlines.length === 0) return null;
  if (deadlines.some((d) => d.status === 'overdue')) return 'overdue';
  if (deadlines.some((d) => d.status === 'upcoming')) return 'upcoming';
  return 'submitted';
}

function formatPointsNumber(value: number): string {
  return Number(value.toFixed(2)).toString();
}

export function formatDeadlinePoints(
  points?: number | null,
  maxPoints?: number | null
): string | null {
  if (points === undefined || points === null || !Number.isFinite(points)) {
    return null;
  }
  const earned = formatPointsNumber(points);
  if (maxPoints !== undefined && maxPoints !== null && Number.isFinite(maxPoints) && maxPoints > 0) {
    return `${earned} / ${formatPointsNumber(maxPoints)} б.`;
  }
  return `${earned} б.`;
}
