import { CalendarOutlined, RightOutlined } from '@ant-design/icons';
import { Go, useApi, useStaff, stageDate } from './api';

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
export function useEventCalendar(go: Go) {
  const { data = [], error, refresh } = useApi<Milestone[]>('/me/milestones', !useStaff());
  const stages = (iso: string) => data.filter((s) => day.format(new Date(s.dueAt)) === iso);
  function marker(iso: string) {
    const count = stages(iso).length;
    return count > 0 ? (
      <span className="calendar-dot ev-marker" aria-label={'Этапов мероприятий: ' + count} />
    ) : null;
  }
  function deadlines(iso: string) {
    if (error)
      return (
        <button className="pulse-btn" onClick={refresh}>
          Повторить загрузку сроков мероприятий
        </button>
      );
    return stages(iso).map((s) => (
      <button
        key={s.eventId + ':' + s.stageId}
        className="ev-deadline"
        onClick={() => go(s.eventUrl)}
      >
        <CalendarOutlined />
        <span>
          <b>
            {s.title} ·{' '}
            {s.eventId === 'nto-flight'
              ? 'Время не указано'
              : clock.format(new Date(s.dueAt)) + ' МСК'}
          </b>
          <br />
          {s.eventTitle}
        </span>
        <RightOutlined />
      </button>
    ));
  }
  return { marker, deadlines };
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
      {upcoming.map((s) => (
        <button
          type="button"
          className="ev-due"
          key={s.eventId + ':' + s.stageId}
          onClick={() => go('/lessons/visiting-logs?date=' + day.format(new Date(s.dueAt)))}
        >
          <span>
            <b>{s.title}</b>
            <small>{s.eventTitle}</small>
          </span>
          <span>
            {stageDate(s.eventId, s.dueAt)} <CalendarOutlined />
          </span>
        </button>
      ))}
    </details>
  );
}
