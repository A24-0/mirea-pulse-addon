import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { getCanonicalScheduleTarget } from './scheduleTarget';

describe('scheduleTarget (property-based & invariants)', () => {
  it('извлекает канонический ключ targetType:id из iCalLink для всех типов 1..3', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 1, max: 999999 }),
        fc.string({ minLength: 1, maxLength: 30 }),
        (targetType, targetId, title) => {
          const out = getCanonicalScheduleTarget({
            targetTitle: title,
            iCalLink: `https://schedule-of.mirea.ru/schedule/api/ical/${targetType}/${targetId}`,
          });
          expect(out).toBe(`${targetType}:${targetId}`);
        }
      ),
      { numRuns: 200 }
    );
  });

  it('возвращает обрезанный targetTitle, если iCalLink и числовой id отсутствуют', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 40 }), (title) => {
        const out = getCanonicalScheduleTarget({ targetTitle: `  ${title}  ` });
        expect(out).toBe(title.trim());
      }),
      { numRuns: 150 }
    );
  });
});
