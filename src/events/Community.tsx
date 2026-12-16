import { useEffect, useRef, useState } from 'react';
import {
  RollbackOutlined,
  LeftOutlined,
  RightOutlined,
  PaperClipOutlined,
  DownloadOutlined,
  SearchOutlined,
  TeamOutlined,
  TrophyOutlined,
  SendOutlined,
  DeleteOutlined,
  DownOutlined,
} from '@ant-design/icons';
import { api, request, date, useStaff, type Detail } from './api';
import { shared, useStorageKey } from './account';
import '../components/extension.css';
import './community.css';

type BoardData = {
  title: string;
  demo?: boolean;
  start?: string;
  end?: string;
  rows: { name: string; me: boolean; place: number; score: number; results?: number }[];
};
function weekLabel(start: string, end: string) {
  const parse = (value: string) => {
    const [day, month, year] = value.split('.').map(Number);
    return new Date(year, month - 1, day);
  };
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).formatRange(parse(start), parse(end));
}

function WeekTarget({ start, score }: { start: string; score: number }) {
  const key = useStorageKey('goal.' + start);
  const [goal, setGoal] = useState(() => Number(localStorage.getItem(key)) || 3);
  return (
    <div className="week-target">
      <label>
        Сдать в срок за неделю{' '}
        <select
          value={goal}
          onChange={(e) => {
            setGoal(Number(e.target.value));
            localStorage.setItem(key, e.target.value);
          }}
        >
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <progress max={goal} value={Math.min(score, goal)} aria-label="Цель недели" />
      <small>{score >= goal ? 'Цель достигнута' : score + ' из ' + goal}</small>
    </div>
  );
}

export function Board({ weekly = false }: { weekly?: boolean }) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [back, setBack] = useState(0);
  const [data, setData] = useState<BoardData>();
  const [error, setError] = useState('');
  const staff = useStaff();
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setError('');
    setData(undefined);
    api<BoardData>(weekly ? '/profile/weekly?back=' + back : '/community/rating')
      .then((d) => {
        if (alive) setData(d);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [open, back, weekly]);
  if (staff || !shared) return null;
  const rows = data?.rows ?? [];
  const visible = expanded ? rows : rows.filter((row, i) => i < 5 || row.me);
  return (
    <div className="px-box pulse-rating">
      <button className="px-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <TrophyOutlined aria-hidden="true" />
        {weekly ? 'Рейтинг группы' : 'Рейтинг потока'}
        <DownOutlined aria-hidden="true" rotate={open ? 180 : 0} />
      </button>
      {open && (
        <div className="px-body">
          {weekly && (
            <div className="rating-week">
              <button
                aria-label="Предыдущая неделя рейтинга"
                disabled={back >= 52}
                onClick={() => setBack(back + 1)}
              >
                <LeftOutlined />
              </button>
              <span aria-live="polite">
                {data?.start && data.end
                  ? weekLabel(data.start, data.end)
                  : back
                    ? 'Выбранная неделя'
                    : 'Эта неделя'}
              </span>
              <button
                aria-label="Следующая неделя рейтинга"
                disabled={!back}
                onClick={() => setBack(back - 1)}
              >
                <RightOutlined />
              </button>
            </div>
          )}
          {weekly && !back && data?.start && (
            <WeekTarget
              key={data.start}
              start={data.start}
              score={rows.find((r) => r.me)?.score ?? 0}
            />
          )}
          {error ? (
            <span role="alert">{error}</span>
          ) : !data ? (
            'Загружаем…'
          ) : !rows.length ? (
            <small>
              {weekly
                ? 'За эту неделю пока нет результатов'
                : 'Пока нет подтверждённых сертификатов'}
            </small>
          ) : (
            <>
              <div className="rating-labels">
                <span>
                  {data.title}
                  {data.demo && ' · Демо'}
                </span>
                <span>{weekly ? 'Сдано в срок' : 'Баллы'}</span>
              </div>
              {visible.map((r, i) => (
                <div key={i} className={'px-place ' + (r.me ? 'px-me' : '')}>
                  <span>{weekly && !r.score ? '—' : r.place}</span>
                  <span>
                    {r.name}
                    {r.me ? ' · вы' : ''}
                  </span>
                  <strong>{r.score}</strong>
                </div>
              ))}
              {(rows.length > visible.length || (expanded && rows.length > 5)) && (
                <button className="rating-more" onClick={() => setExpanded(!expanded)}>
                  {expanded ? 'Свернуть список' : `Показать всех (${rows.length})`}
                </button>
              )}
              <details>
                <summary>Как считается рейтинг</summary>
                <small>
                  {weekly
                    ? 'За каждую практическую или лабораторную работу, сданную вовремя, добавляется один балл. Сроки и время сдачи берём из СДО.'
                    : 'Суммируем баллы за подтверждённые сертификаты. При равной сумме участники делят место.'}
                </small>
              </details>
            </>
          )}
        </div>
      )}
    </div>
  );
}

type RoomData = {
  team: number | null;
  teams: { id: number; title: string; description: string; size: number }[];
  members: { id: string; name: string; me?: boolean }[];
  messages: {
    id: number;
    team: number | null;
    me: boolean;
    name: string;
    body: string;
    sent: string;
    filename?: string;
    bytes?: number;
  }[];
  tasks: {
    id: number;
    title: string;
    stage: string | null;
    stageId: string | null;
    assignee: string | null;
    name: string;
    due: string;
    deadline: string | null;
    done: boolean;
  }[];
};
export function TeamRoom({ event }: { event: Detail }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="px-box px-wide">
      <button className="px-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <TeamOutlined aria-hidden="true" />
        Команды и планер
        <DownOutlined aria-hidden="true" rotate={open ? 180 : 0} />
      </button>
      {open && <Room event={event} />}
    </div>
  );
}
function Preview({ path, name }: { path: string; name: string }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    let source = '';
    request(path)
      .then((r) => r.blob())
      .then((blob) => {
        if (!alive) return;
        const type = /png$/i.test(name)
          ? 'image/png'
          : /webp$/i.test(name)
            ? 'image/webp'
            : 'image/jpeg';
        source = URL.createObjectURL(blob.slice(0, blob.size, type));
        setUrl(source);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      if (source) URL.revokeObjectURL(source);
    };
  }, [open, path, name]);
  return (
    <>
      <button
        onClick={() => {
          setFailed(false);
          setUrl('');
          setOpen(!open);
        }}
        aria-expanded={open}
      >
        {open ? 'Скрыть' : 'Посмотреть'}
      </button>
      {open &&
        (failed ? (
          <small>Не удалось открыть изображение</small>
        ) : url ? (
          <img className="team-preview" src={url} alt={name} onError={() => setFailed(true)} />
        ) : (
          <small>Открываем…</small>
        ))}
    </>
  );
}
function Room({ event }: { event: Detail }) {
  const path = '/community/' + encodeURIComponent(event.id) + '/room';
  const [data, setData] = useState<RoomData>();
  const [tab, setTab] = useState(0);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [editing, setEditing] = useState<RoomData['tasks'][number]>();
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState('');
  const [due, setDue] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, File | undefined>>({});
  const [onlyFiles, setOnlyFiles] = useState(false);
  const [chatQuery, setChatQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [searching, setSearching] = useState(false);
  const [mine, setMine] = useState(false);
  const [remove, setRemove] = useState<number>();
  const seenKey = useStorageKey('read.' + event.id + '.' + data?.team);
  const last =
    data?.messages.filter((m) => m.team !== null && m.team === data.team && !m.me).at(-1)?.id ?? 0;
  const [seen, setSeen] = useState(0);
  useEffect(() => {
    setSeen(Number(localStorage.getItem(seenKey) || 0));
  }, [seenKey]);
  useEffect(() => {
    if (tab === 1 && !onlyFiles && !chatQuery && last) {
      setSeen(last);
      localStorage.setItem(seenKey, String(last));
    }
  }, [tab, last, seenKey, onlyFiles, chatQuery]);
  const compose = useRef<HTMLTextAreaElement>(null);
  const seq = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  async function load() {
    const n = ++seq.current;
    try {
      const value = await api<RoomData>(path);
      if (n === seq.current) {
        setData(value);
        setOffline(false);
        if (!value.team) {
          setEditing(undefined);
        }
      }
    } catch {
      if (n === seq.current) {
        setOffline(true);
      }
    }
  }
  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 5000);
    return () => {
      clearInterval(timer);
      seq.current++;
    };
  }, [path]);
  const channel = tab === 0 ? 'public' : String(data?.team);
  const file = files[channel];
  const draft = drafts[channel] ?? '';
  const messages = data?.messages.filter(
    (m) =>
      (tab === 0 ? m.team === null : m.team === data.team) &&
      (!onlyFiles || m.filename) &&
      [m.name, m.body, m.filename].join(' ').toLowerCase().includes(chatQuery.trim().toLowerCase()),
  );
  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tab, messages?.at(-1)?.id]);
  async function send(action: string, params: object = {}, form?: HTMLFormElement) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (params instanceof FormData) await api(path + '/files', params);
      else await api(path, { action, ...params });
      if (action === 'message') {
        setDrafts((prev) => ({ ...prev, [channel]: '' }));
        if (file) setFiles((prev) => ({ ...prev, [channel]: undefined }));
        setChatQuery('');
        setOnlyFiles(false);
      }
      form?.reset();
      if (
        action === 'task' ||
        (action === 'remove' && editing?.id === remove) ||
        action === 'leave'
      ) {
        setEditing(undefined);
        setAdding(false);
        setStage('');
        setDue('');
      }
      if (action === 'create' || action === 'join') {
        setTab(1);
        setOnlyFiles(false);
        setChatQuery('');
      }
      if (action === 'leave') {
        setTab(0);
        setLeaving(false);
      }
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!data)
    return (
      <div className="px-body">
        {offline ? <button onClick={load}>Повторить загрузку</button> : 'Загружаем…'}
      </div>
    );
  const team = data.teams.find((t) => t.id === data.team);
  const available = data.teams.filter((t) =>
    query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every((word) => [t.title, t.description].join(' ').toLowerCase().includes(word)),
  );
  const cutoff = Math.min(
    Date.parse(event.endsAt),
    Date.parse(event.stages.find((s) => s.id === stage)?.dueAt || event.endsAt),
  );
  const localTime = (ms: number) => new Date(ms + 10800000).toISOString().slice(0, 16);
  async function download(m: RoomData['messages'][number]) {
    try {
      const response = await request(path + '/files/' + m.id);
      const url = URL.createObjectURL(await response.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = m.filename!;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="px-body team-space">
      <div className="team-tabs">
        {['Поиск команды', 'Чат команды', 'Планер'].map((name, i) => (
          <button
            key={i}
            disabled={busy}
            aria-pressed={tab === i}
            onClick={() => {
              setTab(i);
              setError('');
              setOnlyFiles(false);
              setChatQuery('');
              setLeaving(false);
            }}
          >
            {name}
            {i === 1 && last > seen && (
              <span className="team-unread" title="Новые сообщения" aria-hidden="true">
                {' '}
                ●
              </span>
            )}
          </button>
        ))}
      </div>
      {offline && <small>Нет связи. Повторяем подключение…</small>}
      {error && <span role="alert">{error}</span>}
      {team && (
        <details className="team-members">
          <summary>
            {team.title} · Участники ({data.members.length})
          </summary>
          <div className="px-row team-info">
            <div>
              <small>{data.members.map((m) => m.name).join(' · ')}</small>
              <small>История чата доступна и новым участникам команды.</small>
            </div>
            {leaving ? (
              <>
                <button disabled={busy} onClick={() => send('leave')}>
                  Подтвердить выход
                </button>
                <button onClick={() => setLeaving(false)}>Остаться</button>
                <small>Если вы последний участник, чат и задачи будут удалены.</small>
              </>
            ) : (
              <button onClick={() => setLeaving(true)}>Выйти из команды</button>
            )}
          </div>
        </details>
      )}
      {!team && tab !== 0 && (
        <div className="team-empty">
          <b>{tab === 2 ? 'Для планера нужна команда' : 'Чат доступен участникам команды'}</b>
          <small>Вступите в существующую команду или создайте свою.</small>
          <button className="px-main" onClick={() => setTab(0)}>
            Найти или создать команду
          </button>
        </div>
      )}
      {tab === 0 && (
        <>
          <label className="team-search">
            <SearchOutlined />
            <input
              type="search"
              aria-label="Поиск по командам"
              placeholder="Название, роль или навык"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {available.map((t) => (
            <div key={t.id} className="px-row team-item">
              <div>
                <b>{t.title}</b>{' '}
                <small>
                  <TeamOutlined /> {t.size} · {t.description || 'Открытая команда'}
                </small>
              </div>
              {t.id === team?.id ? (
                <small>Ваша команда</small>
              ) : (
                !team && (
                  <button disabled={busy} onClick={() => send('join', { target: t.id })}>
                    Вступить
                  </button>
                )
              )}
            </div>
          ))}
          {!available.length && (
            <small>
              {query
                ? 'Ничего не найдено. Попробуйте другой запрос.'
                : 'Пока нет команд. Создайте первую.'}
            </small>
          )}
          {!team && (
            <form
              className="px-row team-create"
              onSubmit={(e) => {
                e.preventDefault();
                void send(
                  'create',
                  Object.fromEntries(new FormData(e.currentTarget)),
                  e.currentTarget,
                );
              }}
            >
              <input
                aria-label="Название команды"
                placeholder="Название команды"
                required
                name="title"
                maxLength={100}
              />
              <input
                aria-label="Кого ищете"
                name="body"
                placeholder="Кого ищете?"
                maxLength={250}
              />
              <button disabled={busy} className="px-main">
                Создать команду
              </button>
            </form>
          )}
        </>
      )}
      {(tab === 0 || (tab === 1 && team)) && (
        <>
          <div className="px-row team-chat-head">
            <b>{tab === 0 ? 'Общий чат' : 'Только команда'}</b>
            <button
              type="button"
              aria-label="Поиск сообщений"
              aria-expanded={searching}
              onClick={() => {
                setSearching(!searching);
                setChatQuery('');
              }}
            >
              <SearchOutlined />
            </button>
            {searching && (
              <input
                autoFocus
                type="search"
                aria-label="Поиск в чате"
                placeholder="Поиск в чате"
                value={chatQuery}
                onChange={(e) => setChatQuery(e.target.value)}
              />
            )}
            <button
              aria-label="Файлы"
              aria-pressed={onlyFiles}
              onClick={() => setOnlyFiles(!onlyFiles)}
            >
              <PaperClipOutlined /> Файлы
            </button>
          </div>
          <div ref={log} className="px-log" role="log">
            {!messages?.length ? (
              <small>
                {chatQuery
                  ? 'Совпадений нет'
                  : onlyFiles
                    ? 'Пока нет файлов'
                    : 'Пока нет сообщений'}
              </small>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={m.me ? 'px-me' : ''}>
                  <small>
                    {m.me ? 'Вы' : m.name} · {date(m.sent)}
                  </small>
                  {m.body && <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>}
                  {!onlyFiles && (
                    <button
                      type="button"
                      className="team-reply"
                      aria-label="Ответить"
                      title="Ответить"
                      disabled={busy}
                      onClick={() => {
                        const quote =
                          '› ' +
                          m.name +
                          ' · ' +
                          (m.body || m.filename || '').replace(/\s+/g, ' ').slice(0, 90) +
                          '\n';
                        if (quote.length + draft.length > 1000) {
                          setError('Сократите сообщение перед ответом');
                          return;
                        }
                        setDrafts({ ...drafts, [channel]: quote + draft });
                        compose.current?.focus();
                      }}
                    >
                      <RollbackOutlined />
                    </button>
                  )}
                  {m.filename && /\.(png|jpe?g|webp)$/i.test(m.filename) && (
                    <Preview path={path + '/files/' + m.id} name={m.filename} />
                  )}
                  {m.filename && (
                    <button className="team-download" onClick={() => download(m)}>
                      <DownloadOutlined /> {m.filename} · {Math.ceil((m.bytes || 0) / 1024)} КБ
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
          {file && (
            <div className="px-row">
              <PaperClipOutlined />
              {file.name}
              <button disabled={busy} onClick={() => setFiles({ ...files, [channel]: undefined })}>
                Убрать
              </button>
            </div>
          )}
          <form
            className="team-compose"
            key={channel}
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.trim() && !file) return;
              if (file) {
                const form = new FormData();
                form.set('body', draft.trim());
                form.set('private', String(tab === 1));
                form.set('file', file);
                void send('message', form);
              } else void send('message', { private: tab === 1, body: draft.trim() });
            }}
          >
            <label className="team-attach" title="Прикрепить файл до 10 МБ">
              <PaperClipOutlined />
              <input
                disabled={busy}
                type="file"
                aria-label="Прикрепить файл"
                accept=".pdf,.docx,.xlsx,.pptx,.csv,.txt,.md,.zip,.png,.jpg,.jpeg,.webp"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  if (!f.size || f.size > 10485760) {
                    setError('Выберите непустой файл до 10 МБ');
                    return;
                  }
                  setError('');
                  setFiles({ ...files, [channel]: f });
                }}
              />
            </label>
            <textarea
              ref={compose}
              disabled={busy}
              aria-label="Сообщение"
              rows={1}
              maxLength={1000}
              value={draft}
              onChange={(e) => setDrafts({ ...drafts, [channel]: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={tab ? 'Сообщение команде' : 'Расскажите о своих навыках'}
            />
            <button
              className="px-main"
              aria-label="Отправить"
              disabled={busy || (!draft.trim() && !file)}
            >
              <SendOutlined />
            </button>
          </form>
          {file && <small>Документы, изображения и ZIP до 10 МБ</small>}
        </>
      )}
      {tab === 2 && team && (
        <>
          <b>
            Выполнено {data.tasks.filter((t) => t.done).length} из {data.tasks.length}
          </b>
          <label>
            <input type="checkbox" checked={mine} onChange={() => setMine(!mine)} /> Только мои
            задачи
          </label>
          {mine && !data.tasks.some((t) => t.assignee === data.members.find((m) => m.me)?.id) && (
            <small>На вас пока нет задач</small>
          )}
          {data.tasks
            .filter((t) => !mine || t.assignee === data.members.find((m) => m.me)?.id)
            .map((t) => (
              <div key={t.id} className="px-row px-task">
                <label>
                  <input
                    type="checkbox"
                    checked={t.done}
                    disabled={busy}
                    onChange={() => send('toggle', { target: t.id, done: !t.done })}
                  />
                  {t.done ? <s>{t.title}</s> : t.title}
                </label>
                <span>
                  {t.name}
                  <small>
                    {t.stage ?? 'Этап удалён'} · {date(t.due)} МСК
                  </small>
                </span>
                {!t.done && Date.parse(t.due) < Date.now() && <strong>Просрочено</strong>}
                {t.deadline && Date.parse(t.due) > Date.parse(t.deadline) && (
                  <strong>Срок этапа изменился</strong>
                )}
                <button
                  disabled={busy}
                  onClick={() => {
                    setStage(t.stageId ?? '');
                    setDue(localTime(Date.parse(t.due)));
                    setEditing(t);
                    requestAnimationFrame(() =>
                      document.getElementById('team-plan')?.scrollIntoView({ block: 'center' }),
                    );
                  }}
                >
                  Изменить
                </button>
                <button
                  aria-label={'Удалить задачу ' + t.title}
                  disabled={busy}
                  onClick={() => setRemove(t.id)}
                >
                  <DeleteOutlined />
                </button>
                {remove === t.id && (
                  <div>
                    Удалить задачу для всех?
                    <button disabled={busy} onClick={() => send('remove', { target: t.id })}>
                      Удалить
                    </button>
                    <button disabled={busy} onClick={() => setRemove(undefined)}>
                      Оставить
                    </button>
                  </div>
                )}
              </div>
            ))}
          {!editing && !adding && (
            <button className="px-main" onClick={() => setAdding(true)}>
              Новая задача
            </button>
          )}
          {(editing || adding) && (
            <form
              key={editing?.id ?? 'new'}
              id="team-plan"
              className="team-plan"
              onSubmit={(e) => {
                e.preventDefault();
                const fields = Object.fromEntries(new FormData(e.currentTarget));
                void send(
                  'task',
                  {
                    ...fields,
                    target: editing?.id,
                    due: String(fields.due).slice(0, 16) + ':00+03:00',
                  },
                  e.currentTarget,
                );
              }}
            >
              <label>
                Задача
                <input
                  required
                  defaultValue={editing?.title}
                  name="title"
                  aria-label="Задача"
                  maxLength={100}
                  placeholder="Что нужно сделать?"
                />
              </label>
              <label>
                Этап
                <select
                  name="stage"
                  aria-label="Этап"
                  value={stage}
                  onChange={(e) => {
                    setStage(e.target.value);
                    setDue('');
                  }}
                >
                  <option value="">Всё мероприятие</option>
                  {event.stages.map((s) => (
                    <option
                      disabled={!!s.dueAt && Date.parse(s.dueAt) <= Date.now()}
                      key={s.id}
                      value={s.id}
                    >
                      {s.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Ответственный
                <select
                  name="assignee"
                  required
                  aria-label="Ответственный"
                  defaultValue={
                    editing?.assignee ?? data.members.find((m) => m.me)?.id ?? data.members[0]?.id
                  }
                >
                  <option disabled value="">
                    Ответственный
                  </option>
                  {data.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.me ? ' (вы)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Срок, МСК{' '}
                <input
                  aria-label="Срок, МСК"
                  name="due"
                  required
                  type="datetime-local"
                  min={localTime(Date.now() + 60000)}
                  max={localTime(cutoff)}
                  value={due || localTime(Math.min(cutoff, Date.now() + 86400000))}
                  onChange={(e) => setDue(e.target.value)}
                />
              </label>
              {cutoff <= Date.now() ? (
                <small role="alert">Этап завершён. Выберите другой этап.</small>
              ) : (
                <small>Крайний срок · {date(new Date(cutoff).toISOString())} МСК</small>
              )}
              <button disabled={busy || cutoff <= Date.now()} className="px-main">
                {editing ? 'Сохранить задачу' : 'Добавить задачу'}
              </button>
              {(editing || adding) && (
                <button
                  type="button"
                  onClick={() => {
                    setEditing(undefined);
                    setAdding(false);
                    setStage('');
                    setDue('');
                  }}
                >
                  Отмена
                </button>
              )}
            </form>
          )}
        </>
      )}
    </div>
  );
}
