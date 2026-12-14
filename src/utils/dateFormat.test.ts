import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  DEFAULT_PERIOD_DAYS,
  addDaysIso,
  formatPeriodDaysLabel,
  formatRuDate,
  formatShortName,
  getMonthGridBounds,
  getUserInitials,
  normalizePeriodDays,
  parsePeriodDays,
  periodCodeForDays,
  pluralizeDaysRu,
} from './dateFormat';

describe('dateFormat (property-based & invariants)', () => {
  it('normalizePeriodDays всегда возвращает 3 уникальных целых числа в диапазоне 1..365', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant(undefined),
          fc.constant(null),
          fc.array(fc.oneof(fc.integer({ min: -50, max: 500 }), fc.double({ noNaN: false })), {
            minLength: 0,
            maxLength: 6,
          })
        ),
        (raw) => {
          const out = normalizePeriodDays(raw as number[] | null | undefined);
          expect(out).toHaveLength(3);
          expect(new Set(out).size).toBe(3);
          for (const v of out) {
            expect(Number.isInteger(v)).toBe(true);
            expect(v).toBeGreaterThanOrEqual(1);
            expect(v).toBeLessThanOrEqual(365);
          }
        }
      ),
      { numRuns: 300 }
    );
  });

  it('normalizePeriodDays сохраняет валидный набор из 3 разных чисел без изменений', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 365 }), { minLength: 3, maxLength: 3 }),
        (valid) => {
          expect(normalizePeriodDays(valid)).toEqual(valid);
        }
      ),
      { numRuns: 200 }
    );
  });

  it('periodCodeForDays и parsePeriodDays образуют обратимую пару на 1..365', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 365 }), (days) => {
        const code = periodCodeForDays(days);
        expect(parsePeriodDays(code)).toBe(days);
      }),
      { numRuns: 200 }
    );
  });

  it('addDaysIso обратим: прибавление delta и вычитание delta возвращает исходную дату', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2020, max: 2035 }),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 1, max: 28 }),
        fc.integer({ min: -400, max: 400 }),
        (y, m, d, delta) => {
          const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
          const shifted = addDaysIso(iso, delta);
          expect(shifted).toMatch(/^\d{4}-\d{2}-\d{2}$/);
          expect(addDaysIso(shifted, -delta)).toBe(iso);
        }
      ),
      { numRuns: 250 }
    );
  });

  it('getMonthGridBounds всегда покрывает ровно 42 дня (от понедельника до воскресенья)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2020, max: 2035 }), fc.integer({ min: 0, max: 11 }), (y, m0) => {
        const { from, to } = getMonthGridBounds(y, m0);
        expect(addDaysIso(from, 41)).toBe(to);
        const startDay = new Date(`${from}T00:00:00Z`).getUTCDay();
        const endDay = new Date(`${to}T00:00:00Z`).getUTCDay();
        expect(startDay).toBe(1); // Monday
        expect(endDay).toBe(0); // Sunday
      }),
      { numRuns: 150 }
    );
  });

  it('pluralizeDaysRu и formatPeriodDaysLabel корректны для крайних значений', () => {
    expect(formatPeriodDaysLabel(1)).toBe('Сегодня');
    expect(pluralizeDaysRu(2)).toBe('дня');
    expect(pluralizeDaysRu(5)).toBe('дней');
    expect(pluralizeDaysRu(11)).toBe('дней');
    expect(pluralizeDaysRu(21)).toBe('день');
    expect(DEFAULT_PERIOD_DAYS).toEqual([1, 7, 30]);
    expect(formatRuDate('2026-12-14')).toBe('14.12.2026');
    expect(formatShortName('Иванов Иван Иванович')).toBe('Иванов И. И.');
    expect(formatShortName('')).toBe('Войти');
    expect(getUserInitials('Иванов Иван')).toBe('ИИ');
  });
});
