import { DownOutlined, ScheduleOutlined } from '@ant-design/icons';
import { useState } from 'react';
import { dateOnly, useApi, useStaff } from '../events/api';
import { useStorageKey } from '../events/account';
import { arrange, minutes, clock, type Choice } from './dayPlan';
import type { AlignedDeadline, LessonItem } from '../types';
import './MyDay.css';

type Props = {
  date: string;
  today: string;
  lessons: LessonItem[];
  deadlines: AlignedDeadline[];
  stages: {
    eventId: string;
    dueAt: string;
    eventUrl: string;
    title: string;
    eventTitle: string;
    stageId: string;
  }[];
  go: (path: string) => void;
  detail: (task: AlignedDeadline) => void;
};
type TeamTask = { id: number; title: string; eventId: string; due: string };
export function MyDay(props: Props) {
  const key = useStorageKey('day.v1.' + props.date);
  const staff = useStaff();
  if (staff || props.date < props.today) return null;
  return <Day key={key} {...props} storage={key} />;
}
function Day({
  date,
  today,
  lessons,
  deadlines,
  stages,
  go,
  detail,
  storage,
}: Props & { storage: string }) {
  const [choices, setChoices] = useState<Record<string, Choice>>(() => {
    try {
      return JSON.parse(localStorage.getItem(storage) || '{}') ?? {};
    } catch {
      return {};
    }
  });
  const [saved, setSaved] = useState(true);
  const [now, tick] = useState(Date.now);
  const [open, setOpen] = useState(false);
  const tasks = useApi<TeamTask[]>('/community/my-tasks');
  const [all, setAll] = useState(false);
  function save(next: typeof choices) {
    setChoices(next);
    try {
      localStorage.setItem(storage, JSON.stringify(next));
      setSaved(true);
    } catch {
      setSaved(false);
    }
  }
  function change(id: string, patch: Choice) {
    save({ ...choices, [id]: { ...choices[id], ...patch } });
  }
  const base = Date.parse(date + 'T00:00:00+03:00');
  const minute = (iso: string) => (Date.parse(iso) - base) / 60000;
  const current = Math.ceil((now - base) / 60000);
  const active = deadlines.filter(
    (d) => d.effectiveDueAt && !d.isSubmitted && d.status !== 'submitted',
  );
  const dayStages = stages.filter((s) => minute(s.dueAt) >= 0 && minute(s.dueAt) < 1440);
  const jobs = [
    ...active.map((d) => ({
      id: 's' + d.id,
      title: d.title,
      due: minute(d.effectiveDueAt!),
      open: () => detail(d),
    })),
    ...dayStages.map((s) => ({
      id: s.eventUrl + ':' + s.stageId,
      title: s.eventTitle + ' · ' + s.title,
      due: dateOnly(s.eventId) ? 1440 : minute(s.dueAt),
      open: () => go(s.eventUrl),
    })),
    ...(tasks.data ?? [])
      .filter((t) => minute(t.due) >= 0 && minute(t.due) < 1440)
      .map((t) => ({
        id: 't' + t.id,
        title: 'Команда · ' + t.title,
        due: minute(t.due),
        open: () => go('/events/' + t.eventId),
      })),
  ];
  const rows = arrange(
    jobs,
    lessons.map((l) => [minutes(l.timeStart) - 5, minutes(l.timeEnd) + 5]),
    current,
    choices,
  );
  const planned = rows.filter((r) => !r.done && r.due > current);
  const next = planned.find((r) => r.slot !== undefined);
  const extra = rows.length - planned.length;
  const unscheduled = planned.filter((r) => r.slot === undefined).length;
  return (
    <details
      className="my-day"
      onToggle={(e) => {
        if (e.target !== e.currentTarget) return;
        setOpen(e.currentTarget.open);
        if (e.currentTarget.open) tasks.refresh();
        else setAll(false);
        tick(Date.now());
      }}
    >
      <summary>
        <ScheduleOutlined aria-hidden="true" />
        {date === today ? 'Мой день' : 'План на день'}
        <span className="day-preview">
          {open
            ? 'Подготовка'
            : next?.slot !== undefined
              ? 'Подготовка в ' + clock(next.slot)
              : unscheduled
                ? 'Без окна · ' + unscheduled
                : rows.length
                  ? 'Сводка'
                  : 'Открыть'}
        </span>
        <DownOutlined rotate={open ? 180 : 0} aria-hidden="true" />
      </summary>
      {open && (
        <>
          {tasks.error ? (
            <button onClick={tasks.refresh}>Повторить загрузку задач команды</button>
          ) : (
            !tasks.data && <small>Проверяем задачи команды…</small>
          )}
          {!saved && <small role="alert">Не удалось сохранить план на устройстве</small>}
          {!rows.length && tasks.data && <p>На этот день нет обязательных задач.</p>}

          {!all && !planned.length && extra > 0 && (
            <small>На этот день подготовки не осталось.</small>
          )}
          {(all ? rows : planned).map((r) => (
            <div className={r === next ? 'day-job day-next' : 'day-job'} key={r.id}>
              <label>
                <input
                  aria-label={'Подготовка · ' + r.title}
                  type="checkbox"
                  checked={!!r.done}
                  onChange={() => change(r.id, { done: !r.done })}
                />{' '}
                {r.done
                  ? 'Подготовка завершена'
                  : r.slot !== undefined
                    ? clock(r.slot) + ' – ' + clock(r.slot + r.length)
                    : r.due <= current
                      ? 'Срок прошёл'
                      : r.start !== undefined
                        ? 'Время занято или вне срока'
                        : 'Нет окна до срока'}
              </label>
              <button className="day-title" onClick={r.open}>
                {r.title} ›
              </button>
              {!r.done && r.due > current && (
                <details>
                  <summary>
                    Изменить · {r.length} мин ·{' '}
                    {r.due === 1440 ? 'время не указано' : 'срок ' + clock(Math.floor(r.due))}
                  </summary>
                  <div>
                    <input
                      type="time"
                      aria-label={'Начало · ' + r.title}
                      value={
                        r.start === undefined && r.slot === undefined
                          ? ''
                          : clock(r.start ?? r.slot!)
                      }
                      onChange={(e) =>
                        change(r.id, {
                          start: e.target.value ? minutes(e.target.value) : undefined,
                        })
                      }
                    />
                    <select
                      aria-label={'Длительность · ' + r.title}
                      value={r.length}
                      onChange={(e) => change(r.id, { length: +e.target.value })}
                    >
                      {[15, 30, 45, 60, 90].map((n) => (
                        <option key={n} value={n}>
                          {n} мин
                        </option>
                      ))}
                    </select>
                    {r.start !== undefined && (
                      <button onClick={() => change(r.id, { start: undefined })}>Авто</button>
                    )}
                  </div>
                </details>
              )}
            </div>
          ))}
          {extra > 0 && (
            <button className="day-history" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? 'Скрыть историю' : 'Завершённые и прошлые · ' + extra}
            </button>
          )}
          {!!planned.length && (
            <details className="day-settings">
              <summary>Настройки плана</summary>
              <small>
                Подготовка в свободные окна с 8 до 22 МСК. Отметки личные и не влияют на сдачу.
                Перестройка сбросит ручное время.
              </small>
              <button
                onClick={() => {
                  tick(Date.now());
                  tasks.refresh();
                  save(
                    Object.fromEntries(
                      Object.entries(choices).map(([id, c]) => [id, { ...c, start: undefined }]),
                    ),
                  );
                }}
              >
                Перестроить план
              </button>
            </details>
          )}
        </>
      )}
    </details>
  );
}
