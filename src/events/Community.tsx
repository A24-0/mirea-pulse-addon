import { useEffect, useRef, useState } from 'react';
import {
  TeamOutlined,
  TrophyOutlined,
  SendOutlined,
  DeleteOutlined,
  DownOutlined,
} from '@ant-design/icons';
import { api, date, useStaff, type Detail } from './api';
import { shared } from './account';
import '../components/extension.css';

type BoardData = {
  title: string;
  start?: string;
  end?: string;
  rows: { name: string; me: boolean; place: number; score: number; results?: number }[];
};
export function Board({ weekly = false }: { weekly?: boolean }) {
  const [open, setOpen] = useState(false);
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
  return (
    <div className="px-box">
      <button className="px-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <TrophyOutlined aria-hidden="true" />
        {weekly ? 'Рейтинг группы за неделю' : 'Рейтинг потока'}
        <DownOutlined aria-hidden="true" rotate={open ? 180 : 0} />
      </button>
      {open && (
        <div className="px-body">
          {weekly && (
            <div className="px-row">
              <button disabled={back >= 52} onClick={() => setBack(back + 1)}>
                ← Неделей ранее
              </button>
              <button disabled={!back} onClick={() => setBack(back - 1)}>
                Позже →
              </button>
            </div>
          )}
          {error ? (
            <span role="alert">{error}</span>
          ) : !data ? (
            'Загружаем…'
          ) : (
            <>
              <b>
                {data.title}
                {weekly ? ' · ' + data.start + ' — ' + data.end : ''}
              </b>
              <small>
                {weekly
                  ? 'Практические и лабораторные работы, сданные в срок за неделю по Москве. Данные после синхронизации с СДО.'
                  : 'Баллы за подтверждённые сертификаты по всем мероприятиям. При равной сумме место общее.'}
              </small>
              {!data.rows.length && (
                <span>
                  {weekly
                    ? 'Пока нет синхронизированных данных'
                    : 'Пока нет подтверждённых результатов'}
                </span>
              )}
              {data.rows.map((r, i) => (
                <div key={i} className={'px-place ' + (r.me ? 'px-me' : '')}>
                  <b>{r.place}</b>
                  <span>
                    {r.name}
                    {r.me ? ' · вы' : ''}
                    {!weekly && <small>Зачтено сертификатов · {r.results}</small>}
                  </span>
                  <strong>{r.score}</strong>
                </div>
              ))}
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
  members: { id: string; name: string }[];
  messages: {
    id: number;
    team: number | null;
    me: boolean;
    name: string;
    body: string;
    sent: string;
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
function Room({ event }: { event: Detail }) {
  const path = '/community/' + encodeURIComponent(event.id) + '/room';
  const [data, setData] = useState<RoomData>();
  const [tab, setTab] = useState(0);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [editing, setEditing] = useState<RoomData['tasks'][number]>();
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
          setTab(0);
          setEditing(undefined);
        }
      }
    } catch {
      if (n === seq.current) {
        setOffline(true);
        setData(undefined);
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
  const messages = data?.messages.filter((m) =>
    tab === 0 ? m.team === null : m.team === data.team,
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
      await api(path, { action, ...params });
      form?.reset();
      if (action === 'task' || action === 'remove') setEditing(undefined);
      if (action === 'create' || action === 'join') setTab(1);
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
  return (
    <div className="px-body">
      <div className="px-row">
        {['Поиск команды', 'Чат команды', 'Планер'].map((name, i) => (
          <button
            key={i}
            disabled={i > 0 && !team}
            aria-pressed={tab === i}
            onClick={() => {
              setTab(i);
              setError('');
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {error && <span role="alert">{error}</span>}
      {team && (
        <div className="px-row">
          <b>{team.title}</b>
          <small>{data.members.map((m) => m.name).join(' · ')}</small>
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
      )}
      {tab === 0 && !team && (
        <>
          {data.teams.map((t) => (
            <div key={t.id} className="px-row">
              <b>
                {t.title} · {t.size}
              </b>
              <span>{t.description}</span>
              <button disabled={busy} onClick={() => send('join', { target: t.id })}>
                Вступить
              </button>
            </div>
          ))}
          <form
            className="px-row"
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
            <input aria-label="Кого ищете" name="body" placeholder="Кого ищете?" maxLength={250} />
            <button disabled={busy} className="px-main">
              Создать команду
            </button>
          </form>
        </>
      )}
      {tab !== 2 ? (
        <>
          <small>
            {tab === 0
              ? 'Общий чат участников. Здесь можно найти сокомандников.'
              : 'Переписку видят участники вашей команды, включая новых.'}
          </small>
          <div ref={log} className="px-log" role="log">
            {!messages?.length
              ? 'Пока нет сообщений'
              : messages.map((m) => (
                  <div key={m.id} className={m.me ? 'px-me' : ''}>
                    <small>
                      {m.me ? 'Вы' : m.name} · {date(m.sent)} МСК
                    </small>
                    {m.body}
                  </div>
                ))}
          </div>
          <form
            key={tab}
            className="px-row"
            onSubmit={(e) => {
              e.preventDefault();
              void send(
                'message',
                { private: tab === 1, body: new FormData(e.currentTarget).get('body') },
                e.currentTarget,
              );
            }}
          >
            <input
              name="body"
              aria-label="Сообщение"
              maxLength={1000}
              placeholder={tab ? 'Сообщение команде' : 'Расскажите о своих навыках'}
              required
            />
            <button className="px-main" disabled={busy}>
              <SendOutlined aria-hidden="true" /> Отправить
            </button>
          </form>
        </>
      ) : (
        <>
          <b>
            Выполнено {data.tasks.filter((t) => t.done).length} из {data.tasks.length}
          </b>
          {data.tasks.map((t) => (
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
              <button disabled={busy} onClick={() => setEditing(t)}>
                Изменить
              </button>
              <button
                aria-label={'Удалить задачу ' + t.title}
                disabled={busy}
                onClick={() => send('remove', { target: t.id })}
              >
                <DeleteOutlined />
              </button>
            </div>
          ))}
          <form
            key={editing?.id ?? 'new'}
            className="px-row"
            onSubmit={(e) => {
              e.preventDefault();
              const fields = Object.fromEntries(new FormData(e.currentTarget));
              void send(
                'task',
                { ...fields, target: editing?.id, due: fields.due + ':00+03:00' },
                e.currentTarget,
              );
            }}
          >
            <input
              required
              defaultValue={editing?.title}
              name="title"
              aria-label="Задача"
              maxLength={100}
              placeholder="Задача"
            />
            <select name="stage" required aria-label="Этап" defaultValue={editing?.stageId ?? ''}>
              <option disabled value="">
                Этап
              </option>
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
            <select
              name="assignee"
              required
              aria-label="Ответственный"
              defaultValue={editing?.assignee ?? ''}
            >
              <option disabled value="">
                Ответственный
              </option>
              {data.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <label>
              Срок, МСК{' '}
              <input
                name="due"
                required
                type="datetime-local"
                defaultValue={
                  editing
                    ? new Date(Date.parse(editing.due) + 10800000).toISOString().slice(0, 16)
                    : ''
                }
              />
            </label>
            <button disabled={busy} className="px-main">
              {editing ? 'Сохранить задачу' : 'Добавить задачу'}
            </button>
            {editing && (
              <button type="button" onClick={() => setEditing(undefined)}>
                Отмена
              </button>
            )}
          </form>
        </>
      )}
    </div>
  );
}
