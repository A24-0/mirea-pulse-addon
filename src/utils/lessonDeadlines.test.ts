import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { AlignedDeadline, LessonItem } from '../types';
import {
  attachDeadlinesToLessons,
  formatDeadlinePoints,
  getAttachedDeadlineTone,
  normalizeSubjectName,
  subjectsMatch,
} from './lessonDeadlines';

function makeLesson(overrides: Partial<LessonItem>): LessonItem {
  return {
    id: 'l-1',
    dateIso: '2026-12-14',
    pairNumber: 1,
    timeStart: '09:00',
    timeEnd: '10:30',
    subject: 'Компьютерный дизайн',
    type: 'ПР',
    attendance: 'none',
    room: '504',
    campusId: 'v78',
    teacher: 'Преподаватель',
    groupName: 'ЭФБО-17-24',
    sdoUrl: 'https://online-edu.mirea.ru',
    ...overrides,
  };
}

function makeDeadline(overrides: Partial<AlignedDeadline>): AlignedDeadline {
  return {
    id: 'd-1',
    groupId: 'ЭФБО-17-24',
    courseId: 1,
    sdoModId: '100',
    kind: 'assign',
    title: 'Практическое задание 1',
    subjectName: 'Компьютерный дизайн',
    dueSource: 'assign_page',
    isStaleSdoDue: false,
    status: 'upcoming',
    strategy: 'on_or_before_class',
    sdoUrl: 'https://online-edu.mirea.ru/mod/assign/view.php?id=100',
    updatedAt: '2026-12-14T10:00:00+03:00',
    ...overrides,
  };
}

describe('lessonDeadlines (property-based & invariants)', () => {
  it('normalizeSubjectName идемпотентна и не содержит буквы ё или двойных пробелов', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (raw) => {
        const once = normalizeSubjectName(raw);
        const twice = normalizeSubjectName(once);
        expect(twice).toBe(once);
        expect(once).not.toContain('ё');
        expect(once).not.toMatch(/\s{2,}/);
      }),
      { numRuns: 300 }
    );
  });

  it('subjectsMatch симметрична на любых парах названий предметов', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), fc.string({ maxLength: 60 }), (a, b) => {
        expect(subjectsMatch(a, b)).toBe(subjectsMatch(b, a));
      }),
      { numRuns: 300 }
    );
  });

  it('attachDeadlinesToLessons сохраняет каждый дедлайн ровно один раз (привязан ИЛИ unattached)', () => {
    const subjects = [
      'Компьютерный дизайн',
      'Безопасность жизнедеятельности',
      'Программирование корпоративных систем',
      'Неизвестный предмет',
    ];
    const lessonTypes: LessonItem['type'][] = ['ЛК', 'ПР', 'ЛАБ'];

    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            subjIdx: fc.integer({ min: 0, max: subjects.length - 1 }),
            pairNumber: fc.integer({ min: 1, max: 6 }),
            typeIdx: fc.integer({ min: 0, max: lessonTypes.length - 1 }),
          }),
          { maxLength: 8 }
        ),
        fc.array(
          fc.record({
            subjIdx: fc.integer({ min: 0, max: subjects.length - 1 }),
            pairNumber: fc.option(fc.integer({ min: 1, max: 6 })),
          }),
          { maxLength: 10 }
        ),
        (lessonSpecs, deadlineSpecs) => {
          const lessons = lessonSpecs.map((s, idx) =>
            makeLesson({
              id: `l-${idx}`,
              subject: subjects[s.subjIdx],
              pairNumber: s.pairNumber,
              type: lessonTypes[s.typeIdx],
            })
          );
          const deadlines = deadlineSpecs.map((d, idx) =>
            makeDeadline({
              id: `d-${idx}`,
              subjectName: subjects[d.subjIdx],
              matchedLesson:
                d.pairNumber !== null
                  ? makeLesson({ id: `ext-${idx}`, pairNumber: d.pairNumber, subject: subjects[d.subjIdx] })
                  : undefined,
            })
          );

          const res = attachDeadlinesToLessons(lessons, deadlines);
          const attachedIds = Object.values(res.deadlinesByLessonId)
            .flat()
            .map((d) => d.id);
          const unattachedIds = res.unattachedDeadlines.map((d) => d.id);
          const allIds = [...attachedIds, ...unattachedIds];

          expect(allIds).toHaveLength(deadlines.length);
          expect(new Set(allIds).size).toBe(deadlines.length);
        }
      ),
      { numRuns: 200 }
    );
  });

  it('getAttachedDeadlineTone соблюдает приоритет overdue > upcoming > submitted', () => {
    expect(getAttachedDeadlineTone([])).toBeNull();
    expect(getAttachedDeadlineTone([makeDeadline({ status: 'submitted' })])).toBe('submitted');
    expect(
      getAttachedDeadlineTone([
        makeDeadline({ status: 'submitted' }),
        makeDeadline({ id: 'd-2', status: 'upcoming' }),
      ])
    ).toBe('upcoming');
    expect(
      getAttachedDeadlineTone([
        makeDeadline({ status: 'submitted' }),
        makeDeadline({ id: 'd-2', status: 'upcoming' }),
        makeDeadline({ id: 'd-3', status: 'overdue' }),
      ])
    ).toBe('overdue');
  });

  it('formatDeadlinePoints корректно форматирует баллы и возвращает null для невалидных значений', () => {
    expect(formatDeadlinePoints(undefined, 20)).toBeNull();
    expect(formatDeadlinePoints(null, 20)).toBeNull();
    expect(formatDeadlinePoints(NaN, 20)).toBeNull();
    expect(formatDeadlinePoints(15, 20)).toBe('15 / 20 б.');
    expect(formatDeadlinePoints(4.5, 5)).toBe('4.5 / 5 б.');
    expect(formatDeadlinePoints(10, 0)).toBe('10 б.');
  });
});
