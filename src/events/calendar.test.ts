import { expect, test, vi } from 'vitest';
import { periodRows } from './calendar';

vi.mock('./api', () => ({}));

test('Московская полночь, границы периодов и общий порядок', () => {
  const now = new Date('2026-12-13T21:15:00Z');
  const stages = ['13T20:59', '13T21:00', '19T10:00', '20T21:00'].map((time, i) => ({
    eventId: 'data', eventTitle: 'Данные', stageId: String(i), title: 'Отбор',
    eventUrl: '/events/data', dueAt: '2026-12-' + time + ':00Z',
  }));
  const task = { effectiveDueAt: '2026-12-15T10:00:00Z' };
  expect(periodRows([], stages, 1, now)).toEqual([stages[1]]);
  expect(periodRows([task], stages, 7, now)).toEqual([stages[1], task, stages[2]]);
  expect(periodRows([], stages, 30, now)).toEqual(stages.slice(1));
  expect(periodRows([task], [], 7, now)).toEqual([task]);
});
