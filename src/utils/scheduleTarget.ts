export interface CanonicalTargetInput {
  id?: number | string;
  targetType?: number;
  targetTitle: string;
  iCalLink?: string;
}

const ICAL_LINK_RE = /\/schedule\/api\/ical\/(\d+)\/(\d+)/;

/**
 * Extracts canonical MIREA target key (`targetType:id`, e.g. `2:1282`) from a
 * ScheduleTarget or SavedSchedule, falling back to `targetTitle` when no
 * canonical ID can be determined.
 */
export function getCanonicalScheduleTarget(target: CanonicalTargetInput): string {
  const link = target.iCalLink?.trim();
  if (link) {
    const match = link.match(ICAL_LINK_RE);
    if (match) {
      const targetType = Number(match[1]);
      const targetId = Number(match[2]);
      if (targetType >= 1 && targetType <= 3 && Number.isInteger(targetId) && targetId > 0) {
        return `${targetType}:${targetId}`;
      }
    }
  }

  const targetType = target.targetType;
  if (targetType !== undefined && targetType >= 1 && targetType <= 3 && target.id !== undefined) {
    const numericId =
      typeof target.id === 'number'
        ? target.id
        : /^\d+$/.test(target.id.trim())
          ? Number(target.id.trim())
          : NaN;
    if (Number.isInteger(numericId) && numericId > 0) {
      return `${targetType}:${numericId}`;
    }
  }

  return target.targetTitle.trim();
}
