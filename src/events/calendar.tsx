import { CalendarOutlined, RightOutlined } from '@ant-design/icons';
import { Go, useApi, useStaff, stageDate, dateOnly } from './api';

type Milestone = {
  eventId: string;
  stageId: string;
  dueAt: string;
  eventTitle: string;
  title: string;
  eventUrl: string;
};
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });
const clock = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow',
  hour: '2-digit',
  minute: '2-digit',
});
export function periodRows<T extends { effectiveDueAt?: string | null }>(
  tasks: T[], stages: Milestone[], days: number, now = new Date(),
) {
  const start = day.format(now);
  const end = new Date(Date.parse(start) + days * 86400000).toISOString().slice(0, 10);
  const selected = stages.filter(s => {
    const iso = day.format(new Date(s.dueAt));
    return iso >= start && iso < end;
  });
  const timestamp = (item: T | Milestone) => 'stageId' in item
    ? Date.parse(item.dueAt)
    : item.effectiveDueAt ? Date.parse(item.effectiveDueAt) : Infinity;
  return [...tasks, ...selected].sort((a,b) => timestamp(a) - timestamp(b));
}

export function useEventCalendar(go: Go) {
  const { data = [], error, refresh } = useApi<Milestone[]>('/me/milestones', !useStaff());
  const stages = (iso: string) => data.filter((s) => day.format(new Date(s.dueAt)) === iso);
  function marker(iso: string) {
    const count = stages(iso).length;
    return count > 0 ? (
      <span className="calendar-dot ev-marker" aria-label={'Этапов мероприятий: ' + count} />
    ) : null;
  }
  function card(s: Milestone, full = false) {
    return (
      <button key={JSON.stringify([s.eventId,s.stageId])}
        className={full ? 'ev-deadline ev-period' : 'ev-deadline'}
        onClick={() => go(s.eventUrl)}>
        <CalendarOutlined />
        <span>
          <b>{s.title} · {full ? stageDate(s.eventId, s.dueAt) :
            dateOnly(s.eventId) ? 'Без точного времени' : clock.format(new Date(s.dueAt)) + ' МСК'}</b>
          <br />{s.eventTitle}
        </span>
        <RightOutlined />
      </button>
    );
  }
  function deadlines(iso: string) {
    if (error) return <button className="pulse-btn" onClick={refresh}>Повторить загрузку сроков мероприятий</button>;
    return stages(iso).map(s => card(s));
  }
  return { marker, deadlines, card, data, has: (iso: string) => stages(iso).length > 0 };
}

export function EventDeadlines({ go }: { go: Go }) {
  const { data, error, refresh } = useApi<Milestone[]>('/me/milestones');
  if (error)
    return (
      <button className="pulse-btn" onClick={refresh}>
        Повторить загрузку сроков
      </button>
    );
  const upcoming = data?.filter((s) => Date.parse(s.dueAt) > Date.now());
  if (!upcoming?.length) return null;
  return (
    <details className="ev-preferences" open>
      <summary>Ближайшие дедлайны · {upcoming.length}</summary>
      {upcoming.map((s) => {
        const dueDateLabel = stageDate(s.eventId, s.dueAt);
        return (
          <div className="ev-due" key={s.eventId + ':' + s.stageId}>
            <button
              type="button"
              className="ev-due-main"
              onClick={() => go(s.eventUrl)}
            >
              <b>{s.title}</b>
              <small>{s.eventTitle}</small>
              <span className="ev-due-date">{dueDateLabel}</span>
            </button>
            <button
              type="button"
              className="ev-due-day-btn"
              title="Открыть расписание и дедлайны на этот день"
              aria-label={`Нагрузка дня на ${dueDateLabel}`}
              onClick={() => go('/lessons/visiting-logs?date=' + day.format(new Date(s.dueAt)))}
            >
              <CalendarOutlined aria-hidden="true" />
              <span>Нагрузка дня</span>
            </button>
          </div>
        );
      })}
    </details>
  );
}
