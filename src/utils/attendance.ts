import { AttendanceStatus, LessonItem } from '../types';
import { getTodayMskIso } from './dateFormat';

export function isLessonStarted(
  lesson?: Pick<LessonItem, 'dateIso' | 'startAt' | 'timeStart'>
): boolean {
  if (!lesson) return false;
  if (lesson.startAt) {
    const ts = Date.parse(lesson.startAt);
    if (!Number.isNaN(ts)) return ts <= Date.now();
  }
  if (!lesson.dateIso) return false;
  const todayIso = getTodayMskIso();
  if (lesson.dateIso < todayIso) return true;
  if (lesson.dateIso > todayIso) return false;
  const nowMskTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Moscow',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date());
  return Boolean(lesson.timeStart && lesson.timeStart <= nowMskTime);
}

export function getAttendanceView(
  status: AttendanceStatus,
  lesson?: Pick<LessonItem, 'dateIso' | 'startAt' | 'timeStart'>
): { cls: string; label: string; effectiveStatus: AttendanceStatus } {
  const effectiveStatus: AttendanceStatus =
    status === 'present' || status === 'absent'
      ? status
      : isLessonStarted(lesson)
        ? 'absent'
        : 'none';
  if (effectiveStatus === 'present') {
    return { cls: 'is-present', label: '＋', effectiveStatus };
  }
  if (effectiveStatus === 'absent') {
    return { cls: 'is-absent', label: 'Н', effectiveStatus };
  }
  return { cls: 'is-none', label: 'Н', effectiveStatus };
}
