import { useEventAccess } from './account';
import { StaffLink } from './Roles';
import { Badge } from './EventIcon';
import { score } from './interests';
import { Entry, Go, useStaff, date, ended, feed, useApi, usePicks } from './api';
import { ArrowRightOutlined, RightOutlined } from '@ant-design/icons';
import './events.css';
export function Feedback({ error, refresh }: { error: string; refresh: () => void }) {
  return (
    <div className="ev-feedback" role="status">
      {error ? (
        <>
          {error}{' '}
          <button className="pulse-btn" onClick={refresh}>
            Повторить
          </button>
        </>
      ) : (
        <div className="ev-loading" aria-label="Загрузка мероприятий">
          <i />
          <i />
          <i />
        </div>
      )}
    </div>
  );
}
export function ordered(list: Entry[], picks?: Entry[]) {
  return [
    ...(picks ?? []),
    ...list
      .filter((e) => !picks?.some((p) => p.id === e.id))
      .sort((a, b) => Date.parse(a.endsAt) - Date.parse(b.endsAt)),
  ];
}
export function EventStrip({ go }: { go: Go }) {
  const staff = useStaff();
  if (!useEventAccess()) return null;
  return staff ? <StaffLink go={go} /> : <StudentStrip go={go} />;
}
function StudentStrip({ go }: { go: Go }) {
  const list = useApi<Entry[]>('/events?limit=100');
  const { picks, chosen } = usePicks();
  const visible = ordered(list.data ?? [], picks)
    .filter((e) => !ended(e))
    .sort((a, b) => score(b, chosen) - score(a, chosen))
    .slice(0, 2);
  return (
    <section className="ev ev-strip">
      <div className="ev-row">
        <b>
          {chosen.length ? 'По интересам' : picks?.length ? 'По вашим дисциплинам' : 'Мероприятия'}
        </b>
        <button className="ev-link" onClick={() => go(feed)}>
          Все мероприятия <ArrowRightOutlined />
        </button>
      </div>
      {!list.data ? (
        <Feedback {...list} />
      ) : !visible.length ? (
        <span>Пока нет ближайших мероприятий</span>
      ) : (
        <div className="ev-pair">
          {visible.map((e) => (
            <button key={e.id} className="ev-mini" onClick={() => go(feed + '/' + e.id)}>
              <Badge event={e} />
              <span>
                <b>{e.title}</b>
                {e.reason && <small>{e.reason}</small>}
                <small>
                  До {date(e.endsAt, true)} · {e.organizer}
                </small>
              </span>
              <RightOutlined />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
