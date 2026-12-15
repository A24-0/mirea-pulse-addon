import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  askStudyCourse,
  getStudyChapter,
  getStudyCourse,
  submitStudyQuiz,
  type StudyAskResponse,
  type StudyChapterDetail,
  type StudyCourseOverview,
  type StudySubmitResponse,
} from '../api/client';
import { Study } from './Study';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    getStudyCourse: vi.fn(),
    getStudyChapter: vi.fn(),
    submitStudyQuiz: vi.fn(),
    askStudyCourse: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const mockCourse: StudyCourseOverview = {
  courseId: 77101,
  subjectName: 'Инструменты девопс',
  groupTitle: 'ЭФБО-13-24',
  studentKey: '00Д0001',
  demo: false,
  cachedForGroup: true,
  status: 'ready',
  sourceCount: 2,
  warning: '',
  quickRefMd:
    '## Шпаргалка\n\n| Понятие | Суть |\n| --- | --- |\n| Контейнер | Изолированный запуск \\| изоляция |',
  examTraps: [
    {
      id: 'trap-1',
      topic: 'Git и контейнеризация',
      title: 'Не путать: Контейнер и Образ',
      warning: 'Частая ошибка на защите',
      explanation: 'Образ — неизменяемый шаблон, контейнер — запущенный экземпляр.',
      sourceTitle: 'Лекция 1. Docker',
      sourceUrl: 'https://online-edu.mirea.ru/mod/resource/view.php?id=101',
      locator: 'стр. 2',
    },
  ],
  lastSyncedAt: '2026-12-15T12:00:00+03:00',
  stats: {
    totalChapters: 2,
    passedChapters: 0,
    masteredChapters: 0,
    weakConcepts: 0,
    dueReviews: 0,
    studyXp: 0,
  },
  chapters: [
    {
      id: 11,
      position: 1,
      title: 'Git и контейнеризация',
      overview: 'Источников: 1 · Понятий: 4 · Вопросов: 2',
      estMinutes: 6,
      summaryMd: '',
      flashcardsCount: 1,
      questionsCount: 2,
      status: 'unlocked',
      bestScorePct: 0,
      attemptsCount: 0,
      passDaysCount: 0,
    },
    {
      id: 12,
      position: 2,
      title: 'CI/CD пайплайны',
      overview: 'Источников: 1 · Понятий: 3 · Вопросов: 1',
      estMinutes: 5,
      summaryMd: '',
      flashcardsCount: 1,
      questionsCount: 1,
      status: 'unlocked',
      bestScorePct: 0,
      attemptsCount: 0,
      passDaysCount: 0,
    },
  ],
  sources: [
    {
      id: 1,
      modId: 'resource-101',
      section: 'Git и Docker',
      title: 'Лекция 1. Docker',
      kind: 'pdf',
      url: 'https://online-edu.mirea.ru/mod/resource/view.php?id=101',
      charCount: 1200,
      parseStatus: 'ok',
    },
  ],
  weakConceptsList: [],
};

const mockChapter: StudyChapterDetail = {
  id: 11,
  courseId: 77101,
  position: 1,
  title: 'Git и контейнеризация',
  overview: 'Источников: 1 · Понятий: 4 · Вопросов: 2',
  estMinutes: 6,
  lessonMd: [
    '## Конспект',
    '',
    '| Понятие | Определение |',
    '| --- | --- |',
    '| Контейнер | Изолированный экземпляр \\| процесс |',
    '',
    '1. Подготовить Dockerfile',
    '2. Собрать образ через docker build',
    '',
    '```dockerfile',
    'FROM python:3.12-slim',
    '  WORKDIR /app',
    '```',
    '',
    '> [!warning] Проверяйте тег базового образа перед сборкой.',
  ].join('\n'),
  summaryMd: '',
  flashcards: [
    {
      id: 'fc-1-1',
      term: 'Контейнер',
      definition: 'Изолированный экземпляр приложения.',
      sourceTitle: 'Лекция 1. Docker',
      sourceUrl: 'https://online-edu.mirea.ru/mod/resource/view.php?id=101',
      locator: 'стр. 2',
    },
  ],
  citations: [
    {
      sourceTitle: 'Лекция 1. Docker',
      sourceUrl: 'https://online-edu.mirea.ru/mod/resource/view.php?id=101',
      locator: 'стр. 2',
      quote: 'Контейнер — изолированный экземпляр приложения, запущенный из образа.',
    },
  ],
  progress: { status: 'unlocked', bestScorePct: 0, attemptsCount: 0, passDaysCount: 0 },
  questions: [
    {
      id: 501,
      chapterId: 11,
      questionType: 'definition',
      questionTypeLabel: 'Определение',
      difficulty: 'basic',
      stem: 'Какое понятие соответствует описанию: «изолированный экземпляр приложения, запущенный из образа»?',
      options: [
        { id: 'a', text: 'Контейнер' },
        { id: 'b', text: 'Коммит' },
        { id: 'c', text: 'Репозиторий' },
      ],
      hint: 'Смотрите раздел конспекта (стр. 2).',
      locator: 'стр. 2',
    },
    {
      id: 502,
      chapterId: 11,
      questionType: 'understand',
      questionTypeLabel: 'Понимание',
      difficulty: 'medium',
      stem: 'Какое утверждение о понятии «Образ» верно по материалам курса?',
      options: [
        { id: 'a', text: 'Неизменяемый шаблон с файлами и зависимостями' },
        { id: 'b', text: 'Хранилище истории коммитов проекта' },
        { id: 'c', text: 'Агент-исполнитель задач пайплайна' },
      ],
      hint: 'Смотрите раздел конспекта (стр. 2).',
      locator: 'стр. 2',
    },
  ],
};

const mockSubmit: StudySubmitResponse = {
  attemptId: 9001,
  duplicate: false,
  studentKey: '00Д0001',
  correctCount: 1,
  totalCount: 2,
  scorePct: 50,
  xpAwarded: 0,
  totalStudyXp: 0,
  rewards: [],
  results: [
    {
      questionId: 501,
      conceptKey: 'container',
      conceptTitle: 'Контейнер',
      correct: true,
      selectedId: 'a',
      selectedText: 'Контейнер',
      correctId: 'a',
      correctText: 'Контейнер',
      explanation: 'Верный ответ — «Контейнер». В материалах курса это понятие раскрывается как запуск из образа.',
      verifiedQuote: 'Контейнер — изолированный экземпляр приложения, запущенный из образа.',
      sourceTitle: 'Лекция 1. Docker',
      sourceUrl: 'https://online-edu.mirea.ru/mod/resource/view.php?id=101',
      locator: 'стр. 2',
      nextReviewDays: 3,
    },
    {
      questionId: 502,
      conceptKey: 'image',
      conceptTitle: 'Образ',
      correct: false,
      selectedId: 'b',
      selectedText: 'Хранилище истории коммитов проекта',
      correctId: 'a',
      correctText: 'Неизменяемый шаблон с файлами и зависимостями',
      explanation: 'Образ — неизменяемый шаблон с файлами и зависимостями приложения.',
      verifiedQuote: 'Образ — неизменяемый шаблон с файлами и зависимостями приложения.',
      sourceTitle: 'Лекция 1. Docker',
      sourceUrl: 'https://online-edu.mirea.ru/mod/resource/view.php?id=101',
      locator: 'стр. 2',
      nextReviewDays: 0.0069,
    },
  ],
};

const mockAsk: StudyAskResponse = {
  courseId: 77101,
  retrievalMode: 'bge-m3',
  grounded: true,
  answer: 'Контейнер — запущенный экземпляр образа.',
  citations: [
    {
      sourceTitle: 'Лекция 1. Docker',
      sourceUrl: 'https://online-edu.mirea.ru/mod/resource/view.php?id=101',
      locator: 'стр. 2',
      excerpt: 'Контейнер — изолированный экземпляр приложения.',
    },
  ],
};

describe('Study Studio', () => {
  it('renders code/tables/ol/flashcards/traps, hides answer spoiler before submit, formats 10 min SM-2, and answers RAG', async () => {
    vi.mocked(getStudyCourse).mockResolvedValue(mockCourse);
    vi.mocked(getStudyChapter).mockResolvedValue(mockChapter);
    vi.mocked(submitStudyQuiz).mockResolvedValue(mockSubmit);
    vi.mocked(askStudyCourse).mockResolvedValue(mockAsk);

    const xpListener = vi.fn();
    window.addEventListener('pulse:study-xp-updated', xpListener);

    const user = userEvent.setup();
    const { container } = render(<Study course={77101} user="u1" subject="Инструменты девопс" />);

    await user.click(screen.getByRole('button', { name: /Учебный модуль/i }));
    await screen.findByText('Кэш группы ЭФБО-13-24');
    expect(screen.getByText('Git и контейнеризация')).toBeTruthy();
    expect(screen.getByText('CI/CD пайплайны')).toBeTruthy();

    // Check Cheatsheet -> Exam Traps with warning, explanation, locator
    await user.click(screen.getByRole('tab', { name: 'Шпаргалка' }));
    expect(screen.getByText('Не путать: Контейнер и Образ')).toBeTruthy();
    expect(screen.getByText('Частая ошибка на защите')).toBeTruthy();
    expect(screen.getByText(/Лекция 1\. Docker \(стр\. 2\)/)).toBeTruthy();

    // Return to Chapters and open Chapter 1 reader -> verify code, <ol>, escaped pipe table, callout
    await user.click(screen.getByRole('tab', { name: /Главы/i }));
    const lessonButtons = screen.getAllByRole('button', { name: 'Конспект' });
    await user.click(lessonButtons[0]);
    await screen.findByRole('heading', { name: 'Git и контейнеризация' });

    expect(container.querySelector('pre.px-study-pre code')?.textContent).toContain('FROM python:3.12-slim');
    expect(container.querySelector('pre.px-study-pre code')?.textContent).toContain('  WORKDIR /app');
    expect(container.querySelector('ol.px-study-olist')).toBeTruthy();
    expect(screen.getByText('Изолированный экземпляр | процесс')).toBeTruthy();
    expect(screen.getByText('Важно')).toBeTruthy();

    // Inspect flashcards & sources using exact unified contract
    await user.click(screen.getByRole('tab', { name: /Карточки/i }));
    expect(screen.getByText('Контейнер')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Показать определение' }));
    expect(screen.getByText('Изолированный экземпляр приложения.')).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: /Источники/i }));
    expect(screen.getByText(/Лекция 1\. Docker/)).toBeTruthy();
    expect(screen.getByText('стр. 2')).toBeTruthy();

    // Run chapter quiz -> verify ZERO answer spoiler above question (shows Определение + Базовый, NOT Контейнер!)
    await user.click(screen.getByRole('button', { name: /Пройти тест главы/i }));
    await screen.findByText(/изолированный экземпляр приложения/i);

    const metaRow = container.querySelector('.px-study-question-meta') as HTMLElement;
    expect(metaRow).toBeTruthy();
    expect(within(metaRow).getByText('Определение')).toBeTruthy();
    expect(within(metaRow).getByText('Базовый')).toBeTruthy();
    expect(within(metaRow).queryByText('Контейнер')).toBeNull();

    await user.click(screen.getByLabelText('Контейнер'));
    await user.click(screen.getByRole('button', { name: 'Далее' }));
    await user.click(screen.getByLabelText('Хранилище истории коммитов проекта'));
    await user.click(screen.getByRole('button', { name: 'Завершить и проверить' }));

    // Verify human-readable SM-2 intervals ("Повтор через 10 мин" instead of "0.0069 дн.") & no duplicate quote
    await screen.findByText('Повтор через 10 мин');
    expect(screen.getByText('Повтор через 3 дн.')).toBeTruthy();
    expect(screen.queryByText(/0\.0069/)).toBeNull();
    // Second question had identical explanation and verifiedQuote -> quote must NOT be duplicated!
    expect(
      screen.getAllByText('Образ — неизменяемый шаблон с файлами и зависимостями приложения.')
    ).toHaveLength(1);
    expect(xpListener).toHaveBeenCalledTimes(1);

    // Return to overview and test bge-m3 RAG Q&A with exact citation keys
    await user.click(screen.getByRole('button', { name: 'Вернуться к главам' }));
    await user.click(screen.getByRole('tab', { name: /Вопрос/i }));
    await user.type(
      screen.getByLabelText('Вопрос по материалам курса'),
      'Что такое контейнер?'
    );
    await user.click(screen.getByRole('button', { name: 'Спросить' }));
    await screen.findByText('Семантический поиск bge-m3');
    expect(screen.getByText('Контейнер — запущенный экземпляр образа.')).toBeTruthy();
    expect(screen.getByText('Контейнер — изолированный экземпляр приложения.')).toBeTruthy();

    window.removeEventListener('pulse:study-xp-updated', xpListener);
  });

  it('resets state and reloads when course prop changes', async () => {
    const secondCourse: StudyCourseOverview = {
      ...mockCourse,
      courseId: 88202,
      subjectName: 'Базы данных',
      chapters: [
        {
          ...mockCourse.chapters[0],
          id: 99,
          title: 'Нормализация отношений',
        },
      ],
    };
    vi.mocked(getStudyCourse)
      .mockResolvedValueOnce(mockCourse)
      .mockResolvedValueOnce(secondCourse);

    const user = userEvent.setup();
    const { rerender } = render(<Study course={77101} user="u1" subject="Инструменты девопс" />);

    await user.click(screen.getByRole('button', { name: /Учебный модуль/i }));
    await screen.findByText('Git и контейнеризация');

    rerender(<Study course={88202} user="u1" subject="Базы данных" />);
    await screen.findByText('Нормализация отношений');
    expect(screen.queryByText('Git и контейнеризация')).toBeNull();
  });
});
