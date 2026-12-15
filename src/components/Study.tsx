import { useEffect, useState } from 'react';
import { ReadOutlined, DownOutlined, ExportOutlined } from '@ant-design/icons';
import { getStudyMaterials } from '../api/client';
import { generate, type Material, type Question } from './questions';
import './extension.css';

type Pack = { demo: boolean; items: Material[] };
function norm(value: string) {
  return value.toLowerCase().trim().replace(/ё/g, 'е').replace(/\s+/g, ' ');
}
export function Study({ course, user }: { course: number; user: string }) {
  const storage = 'pulse.review.terms.' + user + '.' + course;
  const [review, setReview] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(storage) ?? '[]');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  });
  const [open, setOpen] = useState(false);
  const [pack, setPack] = useState<Pack>();
  const [error, setError] = useState('');
  const [questions, setQuestions] = useState<Question[]>([]);
  const [quiz, setQuiz] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<string[]>([]);
  const [answer, setAnswer] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open || pack) return;
    if (!course) {
      setError('Для этого предмета нет доступных материалов СДО.');
      return;
    }
    let alive = true;
    setError('');
    getStudyMaterials(course)
      .then((data) => {
        if (alive) {
          setPack(data);
          setQuestions(generate(data.items));
        }
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [open, course, pack, attempt]);
  const keyOf = (q: Question) => JSON.stringify([q.topic, q.term]);
  const recommended = (t: string) =>
    questions.some((q) => q.topic === t && review.includes(keyOf(q)));
  const topics = [...new Set(pack?.items.map((m) => m.topic))];
  const gaps = quiz.filter((q, i) => norm(q.term) !== norm(answers[i] ?? ''));
  const active = quiz[answers.length];
  function start(qs: Question[]) {
    setQuiz(qs);
    setAnswers([]);
    setAnswer('');
  }
  function submit() {
    const next = [...answers, answer.trim()];
    setAnswers(next);
    setAnswer('');
    if (next.length === quiz.length) {
      const missing = quiz.filter((q, i) => norm(q.term) !== norm(next[i])).map(keyOf);
      const saved = [
        ...new Set([...review.filter((t) => !quiz.some((q) => keyOf(q) === t)), ...missing]),
      ];
      setReview(saved);
      try {
        localStorage.setItem(storage, JSON.stringify(saved));
      } catch {}
    }
  }
  return (
    <div className="px-box">
      <button className="px-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ReadOutlined aria-hidden="true" />
        Проверить знания{review.length > 0 && !open && <small>Повторить · {review.length}</small>}
        <DownOutlined aria-hidden="true" rotate={open ? 180 : 0} />
      </button>
      {open && (
        <div className="px-body">
          <small>
            {pack?.demo ? 'Учебные примеры по темам демокурса. ' : 'По материалам СДО. '}Без оценок
            и начисления XP.
          </small>
          {error ? (
            <>
              <span role="alert">{error}</span>
              {!!course && <button onClick={() => setAttempt(attempt + 1)}>Загрузить снова</button>}
            </>
          ) : !pack ? (
            'Загружаем темы…'
          ) : !quiz.length ? (
            <>
              {!topics.length &&
                'Недостаточно материалов для проверки. Подключите СДО или выберите другой предмет.'}
              {questions.some((q) => review.includes(keyOf(q))) && (
                <button
                  className="px-main"
                  onClick={() =>
                    start(questions.filter((q) => review.includes(keyOf(q))).slice(0, 8))
                  }
                >
                  Повторить прошлые ошибки
                </button>
              )}
              {topics
                .sort((a, b) => Number(recommended(b)) - Number(recommended(a)))
                .map((t) => {
                  const subset = questions
                    .filter((q) => q.topic === t)
                    .sort(
                      (a, b) =>
                        Number(review.includes(keyOf(b))) - Number(review.includes(keyOf(a))),
                    );
                  return (
                    <button
                      key={t}
                      className="px-topic"
                      disabled={!subset.length}
                      onClick={() => start(subset.slice(0, 4))}
                    >
                      {t}
                      <small>
                        {!subset.length
                          ? 'Недостаточно текста для вопросов'
                          : (recommended(t) ? 'Рекомендуем повторить · ' : '') +
                            'Вопросов: ' +
                            Math.min(4, subset.length)}
                      </small>
                    </button>
                  );
                })}
              {new Set(questions.map((q) => q.topic)).size > 1 && (
                <button
                  className="px-main"
                  onClick={() =>
                    start(
                      questions
                        .filter((q, i) => questions.findIndex((v) => q.topic === v.topic) === i)
                        .slice(0, 8),
                    )
                  }
                >
                  Проверка по нескольким темам
                </button>
              )}
            </>
          ) : active ? (
            <form
              key={answers.length}
              className="px-body"
              onSubmit={(e) => {
                e.preventDefault();
                if (answer.trim()) submit();
              }}
            >
              <small>
                {answers.length + 1} / {quiz.length} · {active.topic}
              </small>
              <b>{active.prompt}</b>
              {active.options.length ? (
                active.options.map((o) => (
                  <label key={o} className="px-option">
                    <input
                      type="radio"
                      name="answer"
                      checked={o === answer}
                      onChange={() => setAnswer(o)}
                    />
                    {o}
                  </label>
                ))
              ) : (
                <input
                  aria-label="Ваш ответ"
                  placeholder="Введите пропущенное слово"
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                />
              )}
              <a href={active.source.url} target="_blank" rel="noreferrer">
                {active.source.title} <ExportOutlined />
              </a>
              <button className="px-main" disabled={!answer.trim()}>
                {answers.length + 1 === quiz.length ? 'Показать результат' : 'Далее'}
              </button>
              <button type="button" onClick={() => start([])}>
                К темам
              </button>
            </form>
          ) : (
            <>
              <b role="status">
                Верно {quiz.length - gaps.length} из {quiz.length}
              </b>
              {[...new Set(quiz.map((q) => q.topic))].map((t) => {
                const all = quiz.filter((q) => q.topic === t);
                const missed = gaps.filter((q) => q.topic === t);
                return (
                  <div key={t}>
                    <b>
                      {t} · {all.length - missed.length}/{all.length}
                    </b>
                    {missed.map((q) => (
                      <div key={q.term} className="px-review">
                        <strong>Повторите понятие «{q.term}»</strong>
                        <small>Ваш ответ — {answers[quiz.indexOf(q)]}</small>
                        <span>{q.explanation}</span>
                        <a href={q.source.url} target="_blank" rel="noreferrer">
                          {q.source.title} <ExportOutlined />
                        </a>
                      </div>
                    ))}
                  </div>
                );
              })}
              {!!gaps.length && (
                <button className="px-main" onClick={() => start(gaps)}>
                  Повторить ошибки
                </button>
              )}
              <button onClick={() => start([])}>Выбрать тему</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
