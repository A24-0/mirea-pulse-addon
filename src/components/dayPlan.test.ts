import { describe, it, expect } from 'vitest';
import { arrange, minutes, clock } from './dayPlan';
const job = (id: string, due = 800) => ({ id, title: id, due, open: () => {} });
describe('План дня', () => {
  it('Учитывает пересечения, время и приоритет ближайшего срока', () => {
    const plan = arrange(
      [job('b'), job('a', 630)],
      [
        [510, 570],
        [550, 600],
      ],
      487,
      {},
    );
    expect(plan.map((r) => [r.id, r.slot])).toEqual([
      ['a', 600],
      ['b', 630],
    ]);
    expect(clock(minutes('09:05'))).toBe('09:05');
  });
  it('Сохраняет ручное окно и показывает конфликт', () => {
    const plan = arrange([job('a'), job('b'), job('c')], [], 490, {
      b: { start: 500, length: 60 },
      c: { start: 530 },
    });
    expect(plan.map((r) => r.slot)).toEqual([500, 560, undefined]);
  });
  it('Не планирует после срока, ночью и для завершённых работ', () => {
    expect(
      arrange([job('a', 470), job('b', 1440), job('c', 1440)], [], 1300, {
        c: { done: true },
      }).every((r) => r.slot === undefined),
    ).toBe(true);
  });
});
