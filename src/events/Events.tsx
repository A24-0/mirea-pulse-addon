import { Board, TeamRoom } from './Community';
import { useStorageKey, useEventAccess } from './account';
import { EventDeadlines } from './calendar';
import { stageDate, dateOnly } from './api';
import { match, score, topics } from './interests';
import { StageProgress } from './Progress';
import { Feedback, ordered } from './Strip';
import { Badge, category } from './EventIcon';
import { Illustration } from './Artwork';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  StarFilled, StarOutlined, SortAscendingOutlined,
  SettingOutlined,
  SearchOutlined,
  ClockCircleOutlined,
  ArrowRightOutlined,
  CalendarOutlined,
  CheckCircleFilled,
  CheckOutlined,
  ExportOutlined,
  LeftOutlined,
  ReadOutlined,
  UploadOutlined,
  FileDoneOutlined,
  CloseCircleOutlined,
  RightOutlined,
} from '@ant-design/icons';
import {
  request,
  api,
  Certificate,
  date,
  Detail,
  ended,
  Entry,
  feed,
  Go,
  office,
  useStaff,
  useApi,
  usePicks,
} from './api';
import { Office, Proof } from './Proof';
import type { AlignedDeadline, LessonItem } from '../types';
import './events.css';

function computeWorkload(
  isoDate: string | undefined,
  scheduleByDate?: Record<string, LessonItem[]>,
  deadlines?: AlignedDeadline[],
): { level: 'low' | 'medium' | 'high'; label: string } | null {
  if (!isoDate || (!scheduleByDate && !deadlines)) return null;
  const ms = Date.parse(isoDate);
  if (Number.isNaN(ms)) return null;
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(new Date(ms));
  const dlCount = (deadlines ?? []).filter((d) => {
    if (d.isSubmitted || d.status === 'submitted') return false;
    const due = d.effectiveDueAt || d.sdoDueAt;
    if (!due) return false;
    const dms = Date.parse(due);
    if (Number.isNaN(dms)) return false;
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(new Date(dms)) === dayKey;
  }).length;
  const schedKeys = scheduleByDate ? Object.keys(scheduleByDate).sort() : [];
  const inScheduleWindow =
    schedKeys.length > 0 && dayKey >= schedKeys[0] && dayKey <= schedKeys[schedKeys.length - 1];
  if (!inScheduleWindow && dlCount === 0) return null;
  const lessonsCount = scheduleByDate?.[dayKey]?.length ?? 0;
  const scoreVal = lessonsCount + dlCount * 2;
  const detail =
    lessonsCount > 0 && dlCount > 0
      ? `${lessonsCount} п., ${dlCount} дедл.`
      : lessonsCount > 0
        ? `${lessonsCount} п.`
        : `${dlCount} дедл.`;
  if (scoreVal >= 4) return { level: 'high', label: `Высокая нагрузка (${detail})` };
  if (scoreVal >= 2) return { level: 'medium', label: `Средняя нагрузка (${detail})` };
  return { level: 'low', label: 'Свободно по парам' };
}

export default function Events({
  path,
  go,
  scheduleByDate,
  deadlines,
}: {
  path: string;
  go: Go;
  scheduleByDate?: Record<string, LessonItem[]>;
  deadlines?: AlignedDeadline[];
}) {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);
  const staff = useStaff();
  if (!useEventAccess()) return <section className="pulse-card ev">Войдите в Пульс, чтобы открыть мероприятия.</section>;
  if (staff)
    return (
      <section className="pulse-card ev">
        <button className="ev-link" onClick={() => go('/settings')}>
          <LeftOutlined />
          Профиль и смена роли
        </button>
        <Office />
      </section>
    );
  if (path === office)
    return (
      <section className="pulse-card ev">
        <h2>Раздел учебного отдела</h2>
        <p>
          Проверять сертификаты может сотрудник учебного отдела. Выберите профиль сотрудника для проверки заявок.
        </p>
        <button className="pulse-btn" onClick={() => go('/settings')}>
          Открыть профиль
        </button>
      </section>
    );
  return <StudentEvents path={path} go={go} scheduleByDate={scheduleByDate} academicDeadlines={deadlines} />;
}
const normalize = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]+/g, ' ').trim();
const registrationClosed = (id: string, deadline: string, now: number) => id === 'nto-flight' || Date.parse(deadline) <= now;
const registration = (e?: Detail) => e?.stages.find(s => s.id === 'entry' || /регистрац/i.test(s.title))?.dueAt ?? '';
function Saved({event, active, toggle}: {event: Entry; active: boolean; toggle: () => void}) {
  const title = active ? 'Убрать из избранного' : 'Добавить в избранное';
  return <button className="ev-star" aria-label={title + ' · ' + event.title} title={title} aria-pressed={active} onClick={toggle}>
    {active ? <StarFilled /> : <StarOutlined />}
  </button>;
}
function StudentEvents({
  path,
  go,
  scheduleByDate,
  academicDeadlines,
}: {
  path: string;
  go: Go;
  scheduleByDate?: Record<string, LessonItem[]>;
  academicDeadlines?: AlignedDeadline[];
}) {
  const mine = useApi<string[]>('/me/participations');
  const certs = useApi<Certificate[]>('/me/certificates');
  const { picks, chosen, apply, direction, actual } = usePicks();
  const [field, setField] = useState(direction);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(chosen);
  const list = useApi<Entry[]>('/events?limit=100');
  const [filter, setFilter] = useState(
    () => Number(sessionStorage.getItem('pulse.events.tab')) || 0,
  );
  const [query, setQuery] = useState(() => sessionStorage.getItem('pulse.events.search') ?? '');
  useEffect(() => {
    if (path !== feed) return;
    sessionStorage.setItem('pulse.events.tab', String(filter));
    sessionStorage.setItem('pulse.events.search', query);
  }, [path, filter, query]);
  const term = normalize(query);
  const savedKey = useStorageKey('saved');
  const readSaved = () => (localStorage.getItem(savedKey) || '').split(',').filter(Boolean);
  const [saved, setSaved] = useState(readSaved);
  const [filtersVisible, setFiltersVisible] = useState(false);
  const [onlySaved, setOnlySaved] = useState(false);
  const [open, setOpen] = useState(false);
  const [soon, setSoon] = useState(false);
  useEffect(() => {
    const sync = () => setSaved(readSaved());
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  const star = (event: Entry) => <Saved event={event} active={saved.includes(event.id)} toggle={() => {
    const current = readSaved();
    const updated = current.includes(event.id) ? current.filter(id => id !== event.id) : [...current, event.id];
    localStorage.setItem(savedKey, updated.join(','));
    setSaved(updated);
  }} />;
  const [details, setDetails] = useState<Record<string, Detail | undefined>>({});
  const [status, setStatus] = useState(() => sessionStorage.getItem('pulse.events.cert') ?? 'all');
  const [loaded, setLoaded] = useState(false);
  const deadlines = Object.fromEntries(
    Object.entries(details).map(([id, e]) => [
      id,
      registration(e),
    ]),
  );
  useEffect(() => {
    sessionStorage.setItem('pulse.events.cert', status);
  }, [status]);
  useEffect(() => {
    if (path !== feed || !list.data) return;
    let alive = true;
    const active = list.data.filter((e) => !ended(e));
    Promise.all(
      active.map(async (e) => {
        const detail = await api<Detail>('/events/' + e.id).catch(() => undefined);
        return [e.id, detail] as const;
      }),
    ).then((all) => {
      if (alive) {
        setDetails(Object.fromEntries(all));
        setLoaded(true);
      }
    });
    return () => {
      alive = false;
    };
  }, [list.data, path]);
  const [, refreshTime] = useState(0);
  const now = Date.now();
  const nextEnd = Math.min(
    ...Object.values(details)
      .flatMap((d) => d?.stages.map((s) => Date.parse(s.dueAt ?? '')) ?? [])
      .filter((t) => t > now),
    ...(list.data ?? []).map((e) => Date.parse(e.endsAt)).filter((t) => t > now),
  );
  useEffect(() => {
    if (!Number.isFinite(nextEnd)) return;
    const timer = window.setTimeout(
      () => refreshTime((n) => n + 1),
      Math.min(nextEnd - Date.now() + 1, 2147483647),
    );
    return () => window.clearTimeout(timer);
  }, [nextEnd, now]);
  const active = (list.data ?? []).filter(e => !ended(e));
  const history = (list.data ?? []).filter(e => ended(e) && mine.data?.includes(e.id));
  const results = (certs.data ?? []).filter(c => history.some(e => e.id === c.eventId));
  const canJoin = (e: Entry) => !mine.data?.includes(e.id) && Date.parse(deadlines[e.id]) > now;
  const rows = ordered(list.data ?? [], picks).filter(
    (e) =>
      (filter === 0 || mine.data?.includes(e.id)) &&
      ended(e) === (filter === 2) &&
      (filter !== 2 ||
        status === 'all' ||
        (certs.data?.find((c) => c.eventId === e.id)?.status ?? 'upload') === status) &&
      (filter !== 0 || ((!open || canJoin(e)) && (!onlySaved || saved.includes(e.id)))) &&
      term.split(' ').every(word => normalize([e.title, e.organizer, ...e.subjects, e.description].join(' ')).includes(word)),
  );
  if (filter === 0) rows.sort((a, b) => score(b, chosen) - score(a, chosen));
  if (filter === 0 && soon) {
    const due = (e: Entry) => canJoin(e) ? Date.parse(deadlines[e.id]) : Infinity;
    rows.sort((a,b) => due(a) - due(b));
  }
  if (filter === 2) rows.sort((a, b) => Date.parse(b.endsAt) - Date.parse(a.endsAt));
  if (filter === 1) {
    const nextTime = (e: Entry) =>
      Date.parse(
        details[e.id]?.stages.find((s) => s.dueAt && Date.parse(s.dueAt) > now)?.dueAt ?? e.endsAt,
      );
    rows.sort((a, b) => nextTime(a) - nextTime(b));
  }
  const lead =
    filter === 0 && !term && !onlySaved && !open && !soon
      ? rows
          .filter((e) => !mine.data?.includes(e.id) && Date.parse(deadlines[e.id]) > Date.now())
          .sort(
            (a, b) =>
              score(b, chosen) - score(a, chosen) ||
              Number(b.source.startsWith('https://tbolimpiada.ru/')) - Number(a.source.startsWith('https://tbolimpiada.ru/')) ||
              Number(!!b.reason) - Number(!!a.reason) ||
              Date.parse(deadlines[a.id]) - Date.parse(deadlines[b.id]),
          )[0]
      : undefined;
  const clock = (iso: string) =>
    new Intl.DateTimeFormat('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/Moscow',
    }).format(new Date(iso));
  const id = path.split('/')[2];
  const back = (
    <button className="ev-link" onClick={() => go(feed)}>
      <LeftOutlined /> {filter || query ? 'Вернуться к списку' : 'Все мероприятия'}
    </button>
  );
  const state = [mine, certs, list].find((s) => s.error || !s.data);
  return (
    <section className="pulse-card ev">
      <div className="pulse-card-accent-bar" />
      {id && <div className="ev-row">{back}{active.filter(e => e.id === id).map(e => <div key={e.id}>{star(e)}</div>)}</div>}
      {state ? (
        <Feedback {...state} />
      ) : id ? (
        <Card key={id}
          id={id}
          chosen={chosen}
          reason={picks?.find((e) => e.id === id)?.reason}
          joined={!!mine.data?.includes(id)}
          cert={certs.data?.find((c) => c.eventId === id)}
          reload={() => {
            mine.refresh();
            certs.refresh();
          }}
        />
      ) : (
        <>
          <div className="ev-row">
            <h1 className="pulse-page-title">Мероприятия</h1>
            <button
              className="pulse-btn"
              aria-expanded={editing}
              onClick={() => {
                setField(direction);
                setDraft(chosen);
                setEditing(!editing);
              }}
            >
              <SettingOutlined />
              Интересы{chosen.length > 0 ? ' · ' + chosen.length : ''}
            </button>
          </div>
          {editing && (
            <section className="ev-preferences ev-pref-panel" aria-label="Настройка интересов">
              <div className="ev-pref-section">
                <label className="ev-direction" htmlFor="ev-direction-input">
                  <span className="ev-pref-label">Направление подготовки</span>
                  <span className="ev-pref-hint">
                    Помогает точнее подбирать профильные олимпиады и кейсы.
                  </span>
                  <input
                    id="ev-direction-input"
                    value={field}
                    maxLength={150}
                    onChange={(e) => setField(e.target.value)}
                    placeholder="Например, 09.03.02 Информационные системы"
                  />
                </label>
              </div>

              <div className="ev-pref-section">
                <details className="ev-pref-subjects">
                  <summary className="ev-pref-summary">
                    <span className="ev-pref-summary-left">
                      <RightOutlined className="ev-pref-chevron" aria-hidden="true" />
                      <span>Предметы из расписания и СДО</span>
                    </span>
                    <span className="ev-pref-badge">{actual.length}</span>
                  </summary>
                  <div className="ev-pref-subjects-body">
                    {actual.length > 0 ? (
                      <>
                        <p className="ev-pref-hint">
                          Подтягиваются автоматически и учитываются в подборке.
                        </p>
                        <ul className="ev-pref-subject-list">
                          {actual.map((subj) => (
                            <li key={subj}>{subj}</li>
                          ))}
                        </ul>
                      </>
                    ) : (
                      <p className="ev-pref-hint">
                        По вашей группе предметы пока не загрузились. Выберите темы ниже.
                      </p>
                    )}
                  </div>
                </details>
              </div>

              <div className="ev-pref-section">
                <div className="ev-pref-label">Интересные темы</div>
                <p className="ev-pref-hint">
                  Выбранные темы поднимутся выше в ленте, остальные останутся ниже.
                </p>
                <div className="ev-chips ev-pref-chips">
                  {Object.entries(topics).map(([key, title]) => {
                    const selected = draft.includes(key);
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          setDraft(
                            selected ? draft.filter((k) => k !== key) : [...draft, key],
                          )
                        }
                      >
                        {selected && <CheckOutlined className="ev-chip-check" aria-hidden="true" />}
                        <span>{title}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="ev-pref-footer">
                <button
                  type="button"
                  className="pulse-btn pulse-btn-primary"
                  onClick={() => {
                    apply(draft, field);
                    setEditing(false);
                    setFilter(0);
                    setQuery('');
                  }}
                >
                  Применить
                </button>
                {draft.length > 0 && (
                  <button
                    type="button"
                    className="ev-pref-ghost-btn"
                    onClick={() => setDraft([])}
                  >
                    Сбросить темы
                  </button>
                )}
                <button
                  type="button"
                  className="ev-pref-ghost-btn ev-pref-cancel-btn"
                  onClick={() => setEditing(false)}
                >
                  Отмена
                </button>
              </div>
            </section>
          )}
          <div className="ev-controls">
            <div className="ev-tabs">
              {['Все', 'Участвую', 'Завершённые'].map((name, i) => (
                <button key={name} aria-pressed={i === filter} onClick={() => setFilter(i)}>
                  {name}<span aria-hidden="true" className="ev-count">{[active.length, active.filter(e => mine.data?.includes(e.id)).length, history.length][i]}</span>
                </button>
              ))}
            </div>
            {filter === 0 && (
              <button className="pulse-btn ev-filter-toggle" aria-expanded={filtersVisible}
                onClick={() => setFiltersVisible(!filtersVisible)}>
                <SettingOutlined aria-hidden="true" /> Фильтры{[open, onlySaved, soon].filter(Boolean).length > 0 && ` · ${[open, onlySaved, soon].filter(Boolean).length}`}
              </button>
            )}
            <label className="ev-search">
              <SearchOutlined />
              <input
                type="search"
                aria-label="Поиск мероприятий"
                placeholder="Поиск"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          </div>
          {filter === 0 && filtersVisible && <div className="ev-chips ev-tools">
            <button aria-pressed={open} onClick={() => setOpen(!open)}><ClockCircleOutlined /> Открыта регистрация</button>
            <button aria-pressed={onlySaved} onClick={() => setOnlySaved(!onlySaved)}><StarOutlined /> Избранное · {active.filter(e => saved.includes(e.id)).length}</button>
            <button aria-pressed={soon} onClick={() => setSoon(!soon)}><SortAscendingOutlined /> Сначала ближайшие сроки</button>
          </div>}
          {filter === 2 && history.length > 0 && <div className="ev-totals">
            <div><b>{history.length - results.length}</b>Без сертификата</div>
            <div><b>{results.filter(c => c.status === 'pending').length}</b>На проверке</div>
            <div><b>{results.reduce((n,c) => n + (c.status === 'approved' ? c.points ?? 0 : 0), 0)}</b>Баллов зачтено</div>
          </div>}
          {filter === 2 && (
            <div className="ev-chips" aria-label="Статус сертификата">
              {Object.entries({ all: 'Все статусы', upload: 'Без сертификата', ...labels }).map(
                ([key, title]) => (
                  <button key={key} aria-pressed={status === key} onClick={() => setStatus(key)}>
                    {title}
                  </button>
                ),
              )}
            </div>
          )}
          {filter === 1 && !term && <EventDeadlines go={go} />}
          {lead && <div className="ev-feature">
            {star(lead)}
            <button
              className={'ev-lead ev-theme-' + category(lead)}
              onClick={() => go(feed + '/' + lead.id)}
            >
              <Illustration kind={category(lead)} />
              <span className="ev-kicker">
                <ClockCircleOutlined /> Регистрация до {date(deadlines[lead.id], true)} {!dateOnly(lead.id) && 'в ' + clock(deadlines[lead.id]) + ' МСК'}
              </span>
              <h2>{lead.title}</h2>
              <span className="ev-description">{lead.reason || lead.description}</span>
              <span className="ev-cta">
                Подробнее <ArrowRightOutlined />
              </span>
            </button>
          </div>}
          {(!lead || rows.length > 1) && <div className="ev-row ev-summary">
            <h2>
              {term
                ? 'Результаты поиска'
                : filter === 1
                  ? 'Мои мероприятия'
                  : filter === 2
                    ? 'Архив'
                    : onlySaved ? 'Избранное' : open ? 'Открыта регистрация' : soon ? 'По сроку регистрации' : lead
                      ? 'Другие мероприятия'
                      : chosen.length
                        ? 'По вашим интересам'
                        : picks?.length
                          ? 'По вашим дисциплинам'
                          : 'Все мероприятия'}
            </h2>
          </div>}
          <div className="ev-list">
            {rows
              .filter((e) => e.id !== lead?.id)
              .map((e) => {
                const cert = certs.data?.find((c) => c.eventId === e.id);
                const joined = mine.data?.includes(e.id);
                const deadline = deadlines[e.id];
                const upcoming = deadline && !joined && Date.parse(deadline) > Date.now();
                return (
                  <div className="ev-line" key={e.id}><button className="ev-item" onClick={() => go(feed + '/' + e.id)}>
                    <Badge event={e} />
                    <div className="ev-info">
                      <b>{e.title}</b>
                      <small>{e.organizer}</small>
                      {filter === 1 &&
                        (details[e.id] ? (
                          <StageProgress id={e.id} stages={details[e.id]!.stages} />
                        ) : (
                          <small>
                            {loaded ? 'Откройте карточку для проверки сроков' : 'Загружаем этапы…'}
                          </small>
                        ))}
                      {filter === 0 && match(e, chosen) && (
                        <div className="ev-match">
                          <ReadOutlined /> {match(e, chosen)}
                        </div>
                      )}
                    </div>
                    <div className="ev-end">
                      {joined && (
                        <span
                          className={
                            'ev-state ' + (cert?.status ?? (ended(e) ? 'upload' : 'joined'))
                          }
                        >
                          {cert ? (
                            cert.status === 'approved' ? (
                              <FileDoneOutlined />
                            ) : cert.status === 'pending' ? (
                              <ClockCircleOutlined />
                            ) : (
                              <CloseCircleOutlined />
                            )
                          ) : ended(e) ? (
                            <UploadOutlined />
                          ) : (
                            <CheckCircleFilled />
                          )}{' '}
                          {cert
                            ? labels[cert.status]
                            : ended(e)
                              ? 'Добавить сертификат'
                              : 'Участвую'}
                        </span>
                      )}
                      {!joined && registrationClosed(e.id, deadline, now) && <small className="ev-closed">Регистрация закрыта</small>}
                      {!ended(e) && (() => {
                        const load = computeWorkload(upcoming ? deadline : e.endsAt, scheduleByDate, academicDeadlines);
                        return load ? (
                          <span className={`ev-load ev-load-${load.level}`} title="Учебная нагрузка в дату ближайшего этапа">
                            {load.label}
                          </span>
                        ) : null;
                      })()}
                      <small>
                        <CalendarOutlined />{' '}
                        {ended(e) ? 'Завершено' : upcoming ? 'Регистрация до' : 'До'}{' '}
                        {date(upcoming ? deadline : e.endsAt, true)}
                      </small>
                    </div>
                    <RightOutlined />
                  </button>{filter === 0 && star(e)}</div>
                );
              })}
          </div>
          {!rows.length && (
            <div className="ev-empty">
              <SearchOutlined />
              <h2>
                {filter === 0 && onlySaved && !active.some(e => saved.includes(e.id)) ? 'Отметьте звёздочкой мероприятия, чтобы вернуться к ним позже' : term || (filter === 0 && open) || (filter === 2 && status !== 'all')
                  ? 'Совпадений нет'
                  : filter === 1
                    ? 'Нет активных участий'
                    : filter === 2
                      ? 'Здесь появятся завершённые мероприятия с вашим участием'
                      : 'Здесь пока нет мероприятий'}
              </h2>
              <button
                className="ev-link"
                onClick={() => {
                  if (!term && status === 'all') setFilter(0);
                  setOpen(false); setOnlySaved(false); setSoon(false);
                  setStatus('all');
                  setQuery('');
                }}
              >
                {term || (filter === 2 && status !== 'all') ? 'Сбросить фильтры' : 'Показать все мероприятия'}
              </button>
            </div>
          )}
          <Board />
        </>
      )}
    </section>
  );
}
const labels = { approved: 'Зачтено', rejected: 'Отклонено', pending: 'На проверке' };

function Card({
  id,
  chosen,
  reason,
  joined,
  cert,
  reload,
}: {
  id: string;
  chosen: string[];
  reason?: string;
  joined: boolean;
  cert?: Certificate;
  reload: () => void;
}) {
  const detail = useApi<Detail>('/events/' + id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const stagesHeadingRef = useRef<HTMLHeadingElement>(null);
  const anchorTopRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    const prevTop = anchorTopRef.current;
    if (prevTop === null || !stagesHeadingRef.current) return;
    anchorTopRef.current = null;
    const delta = stagesHeadingRef.current.getBoundingClientRect().top - prevTop;
    if (Math.abs(delta) > 1) {
      window.scrollBy({ top: delta, behavior: 'instant' });
    }
  }, [joined]);
  const e = detail.data;
  const [, tick] = useState(0);
  const now = Date.now();
  useEffect(() => {
    if (!e) return;
    const time = Math.min(...[e.endsAt, ...e.stages.map(s => s.dueAt ?? '')].map(Date.parse).filter(t => t > now));
    if (!Number.isFinite(time)) return;
    const timer = window.setTimeout(() => tick(n => n+1), Math.min(time - now + 1, 2147483647));
    return () => clearTimeout(timer);
  }, [e, now]);
  if (!e) return <Feedback {...detail} />;
  const closed = registrationClosed(e.id, registration(e), now);
  const next = e.stages.find((s) => s.dueAt && Date.parse(s.dueAt) > Date.now());
  async function changeParticipation(cancel = false) {
    setBusy(true);
    setError('');
    try {
      const endpoint = '/events/' + id + '/participation';
      if (cancel) await request(endpoint, undefined, 'DELETE');
      else await api(endpoint, {});
      setConfirming(false);
      setCancelled(cancel);
      anchorTopRef.current = stagesHeadingRef.current?.getBoundingClientRect().top ?? null;
      const channel = new BroadcastChannel('pulse-participation');
      channel.postMessage(id);
      channel.close();
      reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ev-detail">
      <section>
        <div className={'ev-poster ev-theme-' + category(e)}>
          <Illustration kind={category(e)} />
        </div>
        <div className="ev-head">
          <Badge event={e} />
          <div>
            <h1 className="pulse-page-title">{e.title}</h1>
            <small>{e.organizer}</small>
          </div>
        </div>
        <p>{e.description}</p>
        {!ended(e) && (reason || match(e, chosen)) && (
          <div className="ev-why">
            <b>Почему вам подходит</b>
            {reason || match(e, chosen)}
          </div>
        )}
        <h3>Профильные дисциплины</h3>
        {e.subjects.map((s) => (
          <div key={s} className="ev-subject">
            {s}
          </div>
        ))}
        {e.source.startsWith('https://example.org/') ? (
          <small>Учебная карточка. Реальная регистрация не проводится.</small>
        ) : (
          <a className="ev-link" target="_blank" rel="noreferrer" href={e.source}>
            Страница организатора <ExportOutlined />
          </a>
        )}
        {e.id.startsWith('tb27-') && <small>Организатор указал даты без времени. Для регистрации нажмите «Зарегистрироваться» на странице номинации.</small>}
        {e.id === 'nto-flight' && (
          <>
            <small>
              Источник указывает даты без точного времени. Отметка участия не регистрирует вас на
              олимпиаду.
            </small>
            <a
              className="ev-link"
              target="_blank"
              rel="noreferrer"
              href="https://ntcontest.ru/participants/nto-student-track-guide/"
            >
              Условия студенческого трека <ExportOutlined />
            </a>
          </>
        )}
        {joined && !ended(e) && <TeamRoom key={id} event={e} />}
      </section>
      <aside>
            {ended(e) && joined && (
              <div className="ev-proof">
                <Proof id={id} cert={cert} reload={reload} />
              </div>
            )}
            {joined && !ended(e) && <StageProgress id={e.id} stages={e.stages} />}
            <h2 ref={stagesHeadingRef}>Этапы мероприятия</h2>
            <small>
              {ended(e) ? 'Завершено' : 'До'} {stageDate(e.id, e.endsAt)}
            </small>
            <ol>
              {e.stages.map((s) => (
                <li
                  key={s.id}
                  className={
                    s === next
                      ? 'ev-next'
                      : s.dueAt && Date.parse(s.dueAt) <= Date.now()
                        ? 'ev-past'
                        : ''
                  }
                >
                  <b>{s.title}</b>
                  <small>{s.dueAt ? stageDate(e.id, s.dueAt) : 'Дата уточняется'}</small>
                </li>
              ))}
            </ol>
            {!ended(e) && !joined && closed && <p>Регистрация закрыта. Если вы зарегистрировались ранее, отметьте участие.</p>}
            {!ended(e) &&
              (joined ? (
                <div role="status">
                  <strong>
                    <CheckCircleFilled /> Вы участвуете
                  </strong>
                  <small>Учебный отдел уведомлён. Сроки участия сохранены.</small>
                  {confirming ? (
                    <div className="ev-cancel" role="group" aria-label="Подтверждение отказа">
                      <b>Отказаться от участия?</b>
                      <small>
                        Этапы исчезнут из календаря. Вы выйдете из команды. Если вы последний участник, её чат и задачи будут удалены.
                        {e.registration && !e.registration.startsWith('https://example.org/')
                          ? ' Регистрацию на сайте организатора нужно отменить отдельно.'
                          : ''}
                      </small>
                      <button
                        className="pulse-btn"
                        disabled={busy}
                        onClick={() => {
                          setConfirming(false);
                          setError('');
                        }}
                      >
                        Остаться
                      </button>
                      <button
                        className="pulse-btn ev-danger"
                        disabled={busy}
                        onClick={() => changeParticipation(true)}
                      >
                        {busy ? 'Отменяем…' : 'Да, отказаться'}
                      </button>
                    </div>
                  ) : (
                    <button
                      className="pulse-btn ev-leave"
                      disabled={busy}
                      onClick={() => setConfirming(true)}
                    >
                      Отказаться от участия
                    </button>
                  )}
                </div>
              ) : (
                <button
                  className="pulse-btn pulse-btn-primary"
                  disabled={busy}
                  onClick={() => changeParticipation()}
                >
                  {busy
                    ? 'Сохраняем…'
                    : closed
                      ? 'Я уже зарегистрирован'
                      : 'Принимаю участие'}
                </button>
              ))}
            {cancelled && !joined && (
              <small role="status">Участие отменено. Этапы удалены из календаря.</small>
            )}
            {error && <p role="alert">{error}</p>}
            {!ended(e) && e.registration && !e.registration.startsWith('https://example.org/') && (
              <>
                <small>{closed ? 'Новая регистрация недоступна.' : 'Организатор требует отдельной регистрации.'}</small>
                <a className="ev-link" target="_blank" rel="noreferrer" href={e.registration}>
                  {closed ? 'Условия участия' : 'Перейти к регистрации'} <ExportOutlined />
                </a>
              </>
            )}
      </aside>
    </div>
  );
}
