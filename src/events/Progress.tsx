import { ClockCircleOutlined } from '@ant-design/icons';
import { Detail, stageDate, dateOnly } from './api';

export function StageProgress({ stages, id }: { id: string; stages: Detail['stages'] }) {
  const known = stages
    .filter((s) => s.dueAt)
    .sort((a, b) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!));
  const passed = known.filter((s) => Date.parse(s.dueAt!) <= Date.now()).length;
  const next = known[passed];
  if (!stages.length) return <small>Организатор пока не опубликовал этапы</small>;
  const format = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Moscow',
  });
  return (
    <div className="ev-progress">
      <b>
        <ClockCircleOutlined />{' '}
        {next?.dueAt
          ? next.title +
            ' · ' +
            (dateOnly(id)
              ? stageDate(id, next.dueAt)
              : format.format(new Date(next.dueAt)) + ' МСК')
          : known.length === stages.length
            ? 'Все сроки прошли'
            : 'Ждём публикации дат'}
      </b>
      <div className="ev-track" aria-hidden="true">
        {stages.map((s, i) => (
          <span
            key={s.id}
            className={i < passed ? 'elapsed' : s.id === next?.id ? 'current' : ''}
          />
        ))}
      </div>
      <small>
        Сроки прошли: {passed} из {known.length}
        {stages.length > known.length ? ' · Без даты: ' + (stages.length - known.length) : ''}
      </small>
    </div>
  );
}
