import { Fragment, useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftOutlined,
  BulbOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  DownOutlined,
  ExportOutlined,
  FileTextOutlined,
  LoadingOutlined,
  QuestionCircleOutlined,
  ReadOutlined,
  ReloadOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import {
  askStudyCourse,
  getStudyChapter,
  getStudyCourse,
  getStudyPractice,
  submitStudyQuiz,
  type StudyAskResponse,
  type StudyChapterDetail,
  type StudyCourseOverview,
  type StudyQuestionPublic,
  type StudySubmitResponse,
} from '../api/client';
import './extension.css';

type MainTab = 'chapters' | 'cheatsheet' | 'ask';
type ChapterSubTab = 'lesson' | 'flashcards' | 'sources';
type QuizMode = 'chapter_quiz' | 'diagnostic' | 'weak_drill' | 'daily_review';

interface ActiveQuiz {
  mode: QuizMode;
  title: string;
  chapterId: number | null;
  questions: StudyQuestionPublic[];
  idempotencyKey: string;
}

const CHAPTER_STATUS_LABELS: Record<string, string> = {
  unlocked: 'Доступно',
  in_progress: 'В процессе',
  passed: 'Пройдено',
  mastered: 'Освоено',
};

const DIFFICULTY_LABELS: Record<string, string> = {
  easy: 'Базовый',
  basic: 'Базовый',
  medium: 'Средний',
  hard: 'Сложный',
};

const QUESTION_TYPE_LABELS: Record<string, string> = {
  definition: 'Определение',
  understand: 'Понимание',
  distinguish: 'Сравнение',
  sequence: 'Последовательность',
  apply: 'Применение',
  recall: 'Определение',
  conceptual: 'Понимание',
};

const CALLOUT_LABELS: Record<string, string> = {
  warning: 'Важно',
  important: 'Важно',
  note: 'Заметка',
  tip: 'Совет',
};

function formatNextReview(days: number): string {
  if (!Number.isFinite(days) || days <= 0.02) {
    return 'Повтор через 10 мин';
  }
  if (days < 1) {
    return 'Повтор сегодня';
  }
  return `Повтор через ${Math.round(days)} дн.`;
}

function sameNormalizedText(a?: string, b?: string): boolean {
  const na = (a || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const nb = (b || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!na || !nb) return false;
  return na === nb || na.includes(nb);
}

function safeUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

function renderInline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="px-study-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function splitMarkdownTableRow(row: string): string[] {
  const placeholder = '\u0000';
  return row
    .trim()
    .replace(/\\\|/g, placeholder)
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.replace(new RegExp(placeholder, 'g'), '|').trim());
}

function StudyMarkdown({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    if (!line) {
      i += 1;
      continue;
    }
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim().split(/\s+/)[0] || '';
      const codeLines: string[] = [];
      const startIdx = i;
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) {
        i += 1;
      }
      blocks.push(
        <pre key={`code-${startIdx}`} className="px-study-pre">
          <code data-lang={lang || undefined}>{codeLines.join('\n')}</code>
        </pre>
      );
      continue;
    }
    if (line.startsWith('#### ')) {
      blocks.push(
        <h4 key={i} className="px-study-h4">
          {renderInline(line.slice(5))}
        </h4>
      );
      i += 1;
      continue;
    }
    if (line.startsWith('### ')) {
      blocks.push(
        <h4 key={i} className="px-study-h4">
          {renderInline(line.slice(4))}
        </h4>
      );
      i += 1;
      continue;
    }
    if (line.startsWith('## ')) {
      blocks.push(
        <h3 key={i} className="px-study-h3">
          {renderInline(line.slice(3))}
        </h3>
      );
      i += 1;
      continue;
    }
    if (line.startsWith('# ')) {
      blocks.push(
        <h3 key={i} className="px-study-h3">
          {renderInline(line.slice(2))}
        </h3>
      );
      i += 1;
      continue;
    }
    if (line.startsWith('|') && i + 1 < lines.length && /^\|[\s:-]+\|/.test(lines[i + 1].trim())) {
      const headers = splitMarkdownTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitMarkdownTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="px-study-table-wrap">
          <table className="px-study-table">
            <thead>
              <tr>
                {headers.map((h, idx) => (
                  <th key={idx}>{renderInline(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx}>{renderInline(row[cIdx] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }
    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const firstMatch = quoteLines[0]?.match(/^\[!(warning|note|tip|important)\]\s*(.*)$/i);
      if (firstMatch) {
        const calloutKind = firstMatch[1].toLowerCase();
        const label = CALLOUT_LABELS[calloutKind] || 'Заметка';
        const restLines = [firstMatch[2], ...quoteLines.slice(1)].filter((l) => l.trim());
        blocks.push(
          <blockquote key={`q-${i}`} className={`px-study-quote is-callout is-${calloutKind}`}>
            <strong className="px-study-callout-title">{label}</strong>
            {restLines.map((ql, idx) => (
              <p key={idx}>{renderInline(ql)}</p>
            ))}
          </blockquote>
        );
      } else {
        blocks.push(
          <blockquote key={`q-${i}`} className="px-study-quote">
            {quoteLines.filter((l) => l.trim()).map((ql, idx) => (
              <p key={idx}>{renderInline(ql)}</p>
            ))}
          </blockquote>
        );
      }
      continue;
    }
    if (/^\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="px-study-olist">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>
      );
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="px-study-list">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>
      );
      continue;
    }
    const para: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('>') &&
      !lines[i].trim().startsWith('|') &&
      !lines[i].trim().startsWith('```') &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+[.)]\s+/.test(lines[i].trim())
    ) {
      para.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} className="px-study-p">
        {renderInline(para.join(' '))}
      </p>
    );
  }

  return <div className="px-study-md">{blocks}</div>;
}

export function Study({
  embedded = false,
  course,
  user,
  subject,
}: {
  embedded?: boolean;
  course: number;
  user: string;
  subject?: string;
}) {
  const [open, setOpen] = useState(embedded);
  const [overview, setOverview] = useState<StudyCourseOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [tab, setTab] = useState<MainTab>('chapters');
  const [chapter, setChapter] = useState<StudyChapterDetail | null>(null);
  const [chapterLoading, setChapterLoading] = useState(false);
  const [chapterTab, setChapterTab] = useState<ChapterSubTab>('lesson');
  const [cardIndex, setCardIndex] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);

  const [quiz, setQuiz] = useState<ActiveQuiz | null>(null);
  const [quizIndex, setQuizIndex] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, string>>({});
  const [hintsUsed, setHintsUsed] = useState<Record<number, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [quizResult, setQuizResult] = useState<StudySubmitResponse | null>(null);

  const [askInput, setAskInput] = useState('');
  const [askLoading, setAskLoading] = useState(false);
  const [askError, setAskError] = useState('');
  const [askAnswer, setAskAnswer] = useState<StudyAskResponse | null>(null);

  const loadCourse = useCallback(
    async (forceRefresh = false, signal?: AbortSignal) => {
      if (!course || course < 1) {
        setError('Для этого предмета пока не найден курс СДО.');
        return;
      }
      if (forceRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError('');
      try {
        const data = await getStudyCourse(course, {
          subject,
          refresh: forceRefresh,
          signal,
        });
        setOverview(data);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Не удалось загрузить учебные материалы.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [course, subject]
  );

  useEffect(() => {
    setOverview(null);
    setError('');
    setTab('chapters');
    setChapter(null);
    setChapterTab('lesson');
    setCardIndex(0);
    setCardFlipped(false);
    setQuiz(null);
    setQuizIndex(0);
    setSelectedAnswers({});
    setHintsUsed({});
    setQuizResult(null);
    setAskInput('');
    setAskError('');
    setAskAnswer(null);
  }, [course]);

  useEffect(() => {
    if (!open || overview) return;
    const controller = new AbortController();
    void loadCourse(false, controller.signal);
    return () => controller.abort();
  }, [open, overview, loadCourse]);

  const openChapter = async (chapterId: number, startQuizImmediately = false) => {
    setChapterLoading(true);
    setError('');
    setQuiz(null);
    setQuizResult(null);
    try {
      const detail = await getStudyChapter(course, chapterId);
      setChapter(detail);
      setChapterTab('lesson');
      setCardIndex(0);
      setCardFlipped(false);
      if (startQuizImmediately) {
        if (!detail.questions.length) {
          setError('Для этой главы пока нет тестовых вопросов.');
          return;
        }
        startQuizSession({
          mode: 'chapter_quiz',
          title: `Глава ${detail.position}: ${detail.title}`,
          chapterId: detail.id,
          questions: detail.questions,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось открыть главу.');
    } finally {
      setChapterLoading(false);
    }
  };

  const startQuizSession = (params: {
    mode: QuizMode;
    title: string;
    chapterId: number | null;
    questions: StudyQuestionPublic[];
  }) => {
    setQuiz({
      ...params,
      idempotencyKey: `${user}-${course}-${params.mode}-${params.chapterId ?? 'all'}-${Date.now()}`,
    });
    setQuizIndex(0);
    setSelectedAnswers({});
    setHintsUsed({});
    setQuizResult(null);
    setError('');
  };

  const startPractice = async (mode: 'diagnostic' | 'weak_drill', limit = 8) => {
    setChapterLoading(true);
    setError('');
    try {
      const res = await getStudyPractice(course, mode, limit);
      if (!res.questions.length) {
        setError(
          mode === 'weak_drill'
            ? 'Сейчас нет ошибок к повторению.'
            : 'Для этого курса пока нет вопросов.'
        );
        return;
      }
      startQuizSession({
        mode,
        title: mode === 'weak_drill' ? 'Повторение ошибок' : 'Диагностика по курсу',
        chapterId: null,
        questions: res.questions.slice(0, limit),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить тренировку.');
    } finally {
      setChapterLoading(false);
    }
  };

  const handleQuizSubmit = async () => {
    if (!quiz) return;
    setSubmitting(true);
    setError('');
    try {
      const answers = quiz.questions.map((q) => ({
        questionId: q.id,
        selectedId: selectedAnswers[q.id] ?? '',
        usedHint: Boolean(hintsUsed[q.id]),
      }));
      const res = await submitStudyQuiz(course, {
        chapterId: quiz.chapterId,
        mode: quiz.mode,
        answers,
        idempotencyKey: quiz.idempotencyKey,
      });
      setQuizResult(res);
      window.dispatchEvent(
        new CustomEvent('pulse:study-xp-updated', {
          detail: { totalStudyXp: res.totalStudyXp, xpAwarded: res.xpAwarded },
        })
      );
      void loadCourse(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить ответы.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = askInput.trim();
    if (q.length < 2) return;
    setAskLoading(true);
    setAskError('');
    try {
      const res = await askStudyCourse(course, {
        question: q,
        chapterId: chapter?.id ?? null,
      });
      setAskAnswer(res);
    } catch (err) {
      setAskError(err instanceof Error ? err.message : 'Не удалось выполнить поиск по курсу.');
    } finally {
      setAskLoading(false);
    }
  };

  const returnToOverview = () => {
    setQuiz(null);
    setQuizResult(null);
    setChapter(null);
    setError('');
  };

  const currentQuestion = quiz ? quiz.questions[quizIndex] : null;
  const currentSelected = currentQuestion ? selectedAnswers[currentQuestion.id] ?? '' : '';
  const allAnswered = quiz ? quiz.questions.every((q) => Boolean(selectedAnswers[q.id])) : false;

  const nextUnfinishedChapterId =
    overview?.chapters.find((c) => c.questionsCount > 0 && c.status !== 'passed' && c.status !== 'mastered')?.id ??
    overview?.chapters.find((c) => c.status !== 'passed' && c.status !== 'mastered')?.id ?? null;

  return (
    <div className={embedded ? "px-box px-study-box study-embedded" : "px-box px-study-box"}>
      {!embedded && <button
        type="button"
        className="px-head"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <ReadOutlined aria-hidden="true" />
        <span>Учебный модуль</span>
        {overview && !open && (
          <small className="px-study-head-meta">
            {overview.stats.dueReviews > 0
              ? `Повторить · ${overview.stats.dueReviews}`
              : `Глав: ${overview.stats.passedChapters}/${overview.stats.totalChapters}`}
          </small>
        )}
        <DownOutlined aria-hidden="true" rotate={open ? 180 : 0} />
      </button>}

      {open && (
        <div className="px-body">
          {overview && !chapter && !quiz && (
            <details className="study-info" open={!embedded || !overview.chapters.length || !!overview.warning}>
              <summary>Материалы курса · {overview.sourceCount}</summary>
            <div className="px-study-meta-bar">
              <div className="px-study-meta-chips">
                <span className="px-study-chip">
                  {overview.demo
                    ? 'Демо-курс'
                    : overview.cachedForGroup
                      ? `Материалы группы ${overview.groupTitle}`
                      : `Собрано из СДО · ${overview.groupTitle}`}
                </span>
                <span className="px-study-chip is-xp">
                  <ThunderboltOutlined aria-hidden="true" /> {overview.stats.studyXp} XP
                </span>
              </div>
              <button
                type="button"
                className="px-study-icon-btn"
                disabled={refreshing || loading}
                onClick={() => void loadCourse(true)}
                title="Пересобрать конспект и вопросы из СДО"
              >
                <ReloadOutlined spin={refreshing} aria-hidden="true" />
                <span>Обновить</span>
              </button>
            </div>
            {overview.warning && <div className="px-study-note">{overview.warning}</div>}
            </details>
          )}

          {error && (
            <div className="px-study-error">
              <span role="alert">{error}</span>
              {!!course && (
                <button type="button" onClick={() => void loadCourse(false)}>
                  Повторить
                </button>
              )}
            </div>
          )}

          {(loading || chapterLoading) && (
            <div className="px-study-loading" role="status">
              <LoadingOutlined aria-hidden="true" />
              <span>
                {loading
                  ? 'Собираем материалы СДО и строим конспект…'
                  : 'Открываем материалы…'}
              </span>
            </div>
          )}

          {!loading && !chapterLoading && overview && (
            <>
              {/* QUIZ RESULTS VIEW */}
              {quiz && quizResult ? (
                <div className="px-study-section">
                  <div className="px-study-subbar">
                    <button type="button" className="px-study-back" onClick={returnToOverview}>
                      <ArrowLeftOutlined aria-hidden="true" /> К главам
                    </button>
                    <span className="px-study-subbar-title">{quiz.title}</span>
                  </div>

                  <div className="px-study-score-card" role="status">
                    <div>
                      <strong className="px-study-score-val">
                        {quizResult.correctCount} из {quizResult.totalCount} ({quizResult.scorePct}%)
                      </strong>
                      <small>
                        {quizResult.scorePct >= 70
                          ? 'Тест пройден'
                          : 'Чтобы зачесть главу, наберите от 70%.'}
                      </small>
                    </div>
                    {quizResult.xpAwarded > 0 && (
                      <div className="px-study-xp-gain">+{quizResult.xpAwarded} XP</div>
                    )}
                  </div>

                  {quizResult.rewards.length > 0 && (
                    <div className="px-study-rewards">
                      {quizResult.rewards.map((rw) => (
                        <span key={rw.kind} className="px-study-chip is-xp">
                          <ThunderboltOutlined aria-hidden="true" /> {rw.label}: +{rw.amount} XP
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="px-study-results-list">
                    {quizResult.results.map((item) => {
                      const href = safeUrl(item.sourceUrl);
                      return (
                        <div key={item.questionId} className="px-review">
                          <div className="px-study-result-head">
                            <span
                              className={`px-study-status-badge ${item.correct ? 'is-ok' : 'is-err'}`}
                            >
                              {item.correct ? (
                                <CheckCircleOutlined aria-hidden="true" />
                              ) : (
                                <CloseCircleOutlined aria-hidden="true" />
                              )}
                              {item.correct ? 'Верно' : 'Ошибка'}
                            </span>
                            <strong>{item.conceptTitle}</strong>
                            <small className="px-study-sm2">
                              {formatNextReview(item.nextReviewDays)}
                            </small>
                          </div>
                          {!item.correct && (
                            <small>
                              Ваш ответ: {item.selectedText}. Верно: {item.correctText}.
                            </small>
                          )}
                          <span>{item.explanation}</span>
                          {item.verifiedQuote &&
                            !sameNormalizedText(item.explanation, item.verifiedQuote) && (
                              <blockquote className="px-study-quote">
                                <p>{item.verifiedQuote}</p>
                              </blockquote>
                            )}
                          {href && (
                            <a
                              href={href}
                              target="_blank"
                              rel="noreferrer"
                              className="px-study-source-link"
                            >
                              {item.sourceTitle}
                              {item.locator ? ` (${item.locator})` : ''}{' '}
                              <ExportOutlined aria-hidden="true" />
                            </a>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="px-row">
                    {quizResult.correctCount < quizResult.totalCount && (
                      <button
                        type="button"
                        className="px-main"
                        onClick={() => void startPractice('weak_drill')}
                      >
                        Повторить ошибки
                      </button>
                    )}
                    <button type="button" onClick={returnToOverview}>
                      Вернуться к главам
                    </button>
                  </div>
                </div>
              ) : quiz && currentQuestion ? (
                /* ACTIVE QUIZ RUNNER */
                <div className="px-study-section">
                  <div className="px-study-subbar">
                    <button type="button" className="px-study-back" onClick={returnToOverview}>
                      <ArrowLeftOutlined aria-hidden="true" /> Выйти
                    </button>
                    <span className="px-study-subbar-title">
                      Вопрос {quizIndex + 1} из {quiz.questions.length}
                    </span>
                  </div>

                  <div className="px-study-progress-track" aria-hidden="true">
                    <div
                      style={{
                        width: `${((quizIndex + 1) / quiz.questions.length) * 100}%`,
                      }}
                    />
                  </div>

                  <div className="px-study-question-meta">
                    <span className="px-study-chip">
                      {currentQuestion.questionTypeLabel ||
                        QUESTION_TYPE_LABELS[currentQuestion.questionType] ||
                        'Вопрос'}
                    </span>
                    <span className="px-study-chip">
                      {DIFFICULTY_LABELS[currentQuestion.difficulty] ?? currentQuestion.difficulty}
                    </span>
                    {currentQuestion.locator && (
                      <span className="px-study-chip">{currentQuestion.locator}</span>
                    )}
                  </div>

                  <b className="px-study-stem">{currentQuestion.stem}</b>

                  <div className="px-study-options">
                    {currentQuestion.options.map((opt) => (
                      <label key={opt.id} className="px-option">
                        <input
                          type="radio"
                          name={`study-q-${currentQuestion.id}`}
                          checked={currentSelected === opt.id}
                          onChange={() =>
                            setSelectedAnswers((prev) => ({
                              ...prev,
                              [currentQuestion.id]: opt.id,
                            }))
                          }
                        />
                        <span>{opt.text}</span>
                      </label>
                    ))}
                  </div>

                  {currentQuestion.hint && (
                    <div className="px-study-hint-block">
                      {hintsUsed[currentQuestion.id] ? (
                        <div className="px-study-hint-text">
                          <BulbOutlined aria-hidden="true" />
                          <span>{currentQuestion.hint}</span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="px-study-link-btn"
                          onClick={() =>
                            setHintsUsed((prev) => ({ ...prev, [currentQuestion.id]: true }))
                          }
                        >
                          <BulbOutlined aria-hidden="true" /> Показать подсказку
                        </button>
                      )}
                    </div>
                  )}

                  <div className="px-row">
                    {quizIndex > 0 && (
                      <button type="button" onClick={() => setQuizIndex((idx) => idx - 1)}>
                        Назад
                      </button>
                    )}
                    {quizIndex + 1 < quiz.questions.length ? (
                      <button
                        type="button"
                        className="px-main"
                        disabled={!currentSelected}
                        onClick={() => setQuizIndex((idx) => idx + 1)}
                      >
                        Далее
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="px-main"
                        disabled={!allAnswered || submitting}
                        onClick={() => void handleQuizSubmit()}
                      >
                        {submitting ? 'Проверяем…' : 'Завершить и проверить'}
                      </button>
                    )}
                  </div>
                </div>
              ) : chapter ? (
                /* CHAPTER READER VIEW */
                <div className="px-study-section">
                  <div className="px-study-subbar">
                    <button type="button" className="px-study-back" onClick={returnToOverview}>
                      <ArrowLeftOutlined aria-hidden="true" /> Все главы
                    </button>
                    <span className="px-study-subbar-title">
                      Глава {chapter.position} · ~{chapter.estMinutes} мин
                    </span>
                  </div>

                  <h3 className="px-study-chapter-heading">{chapter.title}</h3>

                  <div className="px-study-tabs" role="tablist" aria-label="Разделы главы">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={chapterTab === 'lesson'}
                      aria-pressed={chapterTab === 'lesson'}
                      onClick={() => setChapterTab('lesson')}
                    >
                      Конспект
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={chapterTab === 'flashcards'}
                      aria-pressed={chapterTab === 'flashcards'}
                      onClick={() => {
                        setChapterTab('flashcards');
                        setCardIndex(0);
                        setCardFlipped(false);
                      }}
                    >
                      Карточки ({chapter.flashcards.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={chapterTab === 'sources'}
                      aria-pressed={chapterTab === 'sources'}
                      onClick={() => setChapterTab('sources')}
                    >
                      Источники ({chapter.citations.length})
                    </button>
                  </div>

                  {chapterTab === 'lesson' && <StudyMarkdown content={chapter.lessonMd} />}

                  {chapterTab === 'flashcards' && (
                    <div className="px-study-flashcards">
                      {!chapter.flashcards.length ? (
                        <small>Карточки для этой главы не сформированы.</small>
                      ) : (
                        <>
                          <div className="px-study-card-counter">
                            Карточка {cardIndex + 1} из {chapter.flashcards.length}
                          </div>
                          <div className="px-study-flashcard">
                            <strong>{chapter.flashcards[cardIndex].term}</strong>
                            {cardFlipped ? (
                              <div className="px-study-flashcard-back">
                                <p>{chapter.flashcards[cardIndex].definition}</p>
                                {safeUrl(chapter.flashcards[cardIndex].sourceUrl) && (
                                  <a
                                    href={safeUrl(chapter.flashcards[cardIndex].sourceUrl)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="px-study-source-link"
                                  >
                                    {chapter.flashcards[cardIndex].sourceTitle}
                                    {chapter.flashcards[cardIndex].locator
                                      ? ` (${chapter.flashcards[cardIndex].locator})`
                                      : ''}{' '}
                                    <ExportOutlined aria-hidden="true" />
                                  </a>
                                )}
                              </div>
                            ) : (
                              <small>Попробуйте сформулировать определение самостоятельно.</small>
                            )}
                            <button
                              type="button"
                              onClick={() => setCardFlipped((v) => !v)}
                            >
                              {cardFlipped ? 'Скрыть ответ' : 'Показать определение'}
                            </button>
                          </div>
                          <div className="px-row">
                            <button
                              type="button"
                              disabled={cardIndex === 0}
                              onClick={() => {
                                setCardIndex((v) => v - 1);
                                setCardFlipped(false);
                              }}
                            >
                              Предыдущая
                            </button>
                            <button
                              type="button"
                              disabled={cardIndex + 1 >= chapter.flashcards.length}
                              onClick={() => {
                                setCardIndex((v) => v + 1);
                                setCardFlipped(false);
                              }}
                            >
                              Следующая
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {chapterTab === 'sources' && (
                    <div className="px-study-sources">
                      {!chapter.citations.length ? (
                        <small>Для этого материала нет ссылки на СДО.</small>
                      ) : (
                        chapter.citations.map((c, idx) => {
                          const href = safeUrl(c.sourceUrl);
                          return (
                            <div key={idx} className="px-study-source-row">
                              <FileTextOutlined aria-hidden="true" />
                              <div>
                                {href ? (
                                  <a href={href} target="_blank" rel="noreferrer">
                                    {c.sourceTitle || 'Материал СДО'}{' '}
                                    <ExportOutlined aria-hidden="true" />
                                  </a>
                                ) : (
                                  <span>{c.sourceTitle || 'Материал СДО'}</span>
                                )}
                                {c.locator && <small>{c.locator}</small>}
                                {c.quote && (
                                  <small className="px-study-citation-quote">{c.quote}</small>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {chapter.questions.length > 0 && (
                    <button
                      type="button"
                      className="px-main"
                      onClick={() =>
                        startQuizSession({
                          mode: 'chapter_quiz',
                          title: `Глава ${chapter.position}: ${chapter.title}`,
                          chapterId: chapter.id,
                          questions: chapter.questions,
                        })
                      }
                    >
                      Пройти тест главы ({chapter.questions.length} вопр.)
                    </button>
                  )}
                </div>
              ) : (
                /* COURSE OVERVIEW TABS */
                <div className="px-study-section">
                  <div className="px-study-tabs" role="tablist" aria-label="Разделы учебного модуля">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'chapters'}
                      aria-pressed={tab === 'chapters'}
                      onClick={() => setTab('chapters')}
                    >
                      Главы ({overview.chapters.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'cheatsheet'}
                      aria-pressed={tab === 'cheatsheet'}
                      onClick={() => setTab('cheatsheet')}
                    >
                      Шпаргалка
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'ask'}
                      aria-pressed={tab === 'ask'}
                      onClick={() => setTab('ask')}
                    >
                      <QuestionCircleOutlined aria-hidden="true" /> Вопрос
                    </button>
                  </div>

                  {tab === 'chapters' && (
                    <div className="px-study-chapters-pane">
                      {(overview.stats.dueReviews>0 || overview.chapters.some(c=>c.questionsCount>0)) && (
                        <div className="study-practice">
                          <button type="button" className="px-main" disabled={chapterLoading}
                            onClick={()=>void (overview.stats.dueReviews>0?startPractice('weak_drill'):startPractice('diagnostic',3))}>
                            {overview.stats.dueReviews>0?'Повторить ошибки ('+overview.stats.dueReviews+')':'Быстрая проверка'}
                          </button>
                          {overview.chapters.some(c=>c.questionsCount>0)&&<details>
                            <summary>Другие тесты</summary>
                            {overview.stats.dueReviews>0&&<button type="button" disabled={chapterLoading} onClick={()=>void startPractice('diagnostic',3)}>Быстрая проверка</button>}
                            <button type="button" disabled={chapterLoading} onClick={()=>void startPractice('diagnostic')}>Диагностика курса</button>
                          </details>}
                        </div>
                      )}

                      {overview.weakConceptsList.length > 0 && (
                        <details className="px-study-details">
                          <summary>
                            Журнал ошибок ({overview.weakConceptsList.length})
                          </summary>
                          <div className="px-study-weak-list">
                            {overview.weakConceptsList.map((wc) => (
                              <div key={wc.conceptKey} className="px-study-weak-item">
                                <strong>{wc.conceptTitle}</strong>
                                {wc.errorNote && <small>{wc.errorNote}</small>}
                              </div>
                            ))}
                          </div>
                        </details>
                      )}

                      {!overview.chapters.length ? (
                        <div className="px-study-note">
                          Для этого предмета пока нет доступных глав.
                        </div>
                      ) : (
                        <div className="px-study-chapter-list">
                          {overview.chapters.map((ch) => {
                            const isNext = ch.id === (nextUnfinishedChapterId ?? overview.chapters[0]?.id);
                            return (
                              <details key={ch.id} open={isNext} className="px-study-chapter-card"><summary>
                                <span className="px-study-chapter-top">
                                  <span className="px-study-chip">Глава {ch.position}</span>
                                  <span
                                    className={`px-study-status-pill is-${ch.status}`}
                                  >
                                    {CHAPTER_STATUS_LABELS[ch.status] ?? ch.status}
                                    {ch.bestScorePct > 0 ? ` · ${ch.bestScorePct}%` : ''}
                                  </span>
                                </span>
                                <strong className="px-study-chapter-title">{ch.title}</strong></summary>
                                <small>
                                  ~{ch.estMinutes} мин · Вопросов: {ch.questionsCount} · Карточек:{' '}
                                  {ch.flashcardsCount}
                                </small>
                                {ch.overview && !ch.overview.startsWith('Источников:') && (
                                  <p className="px-study-chapter-overview">{ch.overview}</p>
                                )}
                                <div className="px-row">
                                  <button
                                    type="button"
                                    onClick={() => void openChapter(ch.id, false)}
                                  >
                                    Конспект
                                  </button>
                                  {ch.questionsCount > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => void openChapter(ch.id, true)}
                                    >
                                      Тест главы
                                    </button>
                                  )}
                                </div>
                              </details>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {tab === 'cheatsheet' && (
                    <div className="px-study-cheatsheet">
                      {overview.quickRefMd ? (
                        <StudyMarkdown content={overview.quickRefMd} />
                      ) : (
                        <small>Шпаргалка пока не сформирована.</small>
                      )}

                      {overview.examTraps.length > 0 && (
                        <div className="px-study-traps">
                          <h4 className="px-study-h4">Частые ловушки на проверках</h4>
                          {overview.examTraps.map((trap, idx) => {
                            const href = safeUrl(trap.sourceUrl);
                            return (
                              <div key={trap.id || idx} className="px-study-trap-card">
                                <strong>{trap.title}</strong>
                                <small>{trap.warning}</small>
                                <p>{trap.explanation}</p>
                                {href && (
                                  <a
                                    href={href}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="px-study-source-link"
                                  >
                                    {trap.sourceTitle}
                                    {trap.locator ? ` (${trap.locator})` : ''}{' '}
                                    <ExportOutlined aria-hidden="true" />
                                  </a>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {overview.sources.length > 0 && (
                        <details className="px-study-details">
                          <summary>Источники СДО ({overview.sources.length})</summary>
                          <div className="px-study-sources">
                            {overview.sources.map((src) => {
                              const href = safeUrl(src.url);
                              return (
                                <div key={src.id} className="px-study-source-row">
                                  <span className="px-study-chip">{src.kind.toUpperCase()}</span>
                                  <div>
                                    {href ? (
                                      <a href={href} target="_blank" rel="noreferrer">
                                        {src.title} <ExportOutlined aria-hidden="true" />
                                      </a>
                                    ) : (
                                      <span>{src.title}</span>
                                    )}
                                    {src.section && <small>{src.section}</small>}
                                    {src.parseStatus === 'empty_scan' && (
                                      <small>Открыть в СДО</small>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </details>
                      )}
                    </div>
                  )}

                  {tab === 'ask' && (
                    <div className="px-study-ask">
                      <small>
                        Ответ строится строго по лекциям и материалам СДО этого предмета.
                      </small>
                      <form className="px-row" onSubmit={(e) => void handleAskSubmit(e)}>
                        <input
                          aria-label="Вопрос по материалам курса"
                          placeholder="Например: чем отличается контейнер от образа?"
                          value={askInput}
                          onChange={(e) => setAskInput(e.target.value)}
                          maxLength={600}
                        />
                        <button
                          type="submit"
                          className="px-main"
                          disabled={askLoading || askInput.trim().length < 2}
                        >
                          {askLoading ? 'Ищем…' : 'Спросить'}
                        </button>
                      </form>

                      {askError && <span role="alert">{askError}</span>}

                      {askAnswer && (
                        <div className="px-study-answer-card">
                          <div className="px-study-answer-meta">
                            <span className="px-study-chip">
                              {askAnswer.retrievalMode === 'bge-m3'
                                ? 'Поиск по смыслу'
                                : 'Поиск по текстам СДО'}
                            </span>
                            {!askAnswer.grounded && (
                              <span className="px-study-chip">Нет в материалах курса</span>
                            )}
                          </div>
                          <StudyMarkdown content={askAnswer.answer} />
                          {askAnswer.citations.length > 0 && (
                            <div className="px-study-citations">
                              <small>Цитаты из СДО:</small>
                              {askAnswer.citations.map((cit, idx) => {
                                const href = safeUrl(cit.sourceUrl);
                                return (
                                  <div key={idx} className="px-study-citation-item">
                                    {href ? (
                                      <a href={href} target="_blank" rel="noreferrer">
                                        {cit.sourceTitle}
                                        {cit.locator ? ` (${cit.locator})` : ''}{' '}
                                        <ExportOutlined aria-hidden="true" />
                                      </a>
                                    ) : (
                                      <strong>
                                        {cit.sourceTitle}
                                        {cit.locator ? ` (${cit.locator})` : ''}
                                      </strong>
                                    )}
                                    <small>{cit.excerpt}</small>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
