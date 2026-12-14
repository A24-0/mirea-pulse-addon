import type { Entry } from './api';

const symbols = {
  web: (
    <>
      <rect x="2" y="4" width="20" height="16" rx="2.5" />
      <path d="M2 9h20M6 6.5h.2M9 6.5h.2M9 12l-3 2.5L9 17m6-5 3 2.5-3 2.5m-2-5.5-2 6" />
    </>
  ),
  data: (
    <>
      <path d="M3 3v18h18M7 17v-3m5 3v-6m5 6V9M6 10l5-4 3 1 6-5" />
    </>
  ),
  design: (
    <>
      <path d="M12 2a10 10 0 1 0 0 20c2 0 3-1.6 2-3.4-1.3-2.5.3-4.1 2.5-4.1H18c2.4 0 4-1.6 4-4C22 5.7 17.4 2 12 2Z" />
      {[
        [6.5, 12],
        [9, 7.5],
        [14, 6.8],
        [17.7, 10],
      ].map(([x, y]) => (
        <circle key={x} cx={x} cy={y} r="1.25" fill="currentColor" stroke="none" />
      ))}
    </>
  ),
  code: (
    <>
      <rect x="5" y="1.8" width="14" height="20.4" rx="3" />
      <path d="M10 5h4M11 19h2M10.5 9 8 11.5l2.5 2.5m3-5 2.5 2.5-2.5 2.5" />
    </>
  ),
  infra: (
    <>
      <path d="M6 17a4.5 4.5 0 0 1-.7-8.9A7 7 0 0 1 19 9a4 4 0 0 1-1 8M12 13v8m-3-3 3 3 3-3" />
    </>
  ),
  drone: (
    <>
      <circle cx="5" cy="5" r="3.3"/><circle cx="19" cy="5" r="3.3"/>
      <circle cx="5" cy="19" r="3.3"/><circle cx="19" cy="19" r="3.3"/>
      <path d="M5 5l5 5m4 0 5-5M5 19l5-5m4 0 5 5"/><rect x="10" y="9" width="4" height="6" rx="1"/>
    </>
  ),
  event: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M7 3v4m10-4v4M3 10h18m-13 5 3 3 5-5" />
    </>
  ),
};
const colors = {
  drone: '#169fb5',
  data: '#4289f5',
  infra: '#10a7a5',
  design: '#d668a8',
  web: '#9470f2',
  code: '#d99727',
  event: '#5089e2',
};
export function category(e: Entry): keyof typeof symbols {
  if (e.id === 'tb27-vr' || e.id === 'tb27-art') return 'design';
  if (e.id === 'tb27-linux') return 'infra';
  if (e.id === 'nto-flight') return 'drone';
  const topic = [e.title, e.description, ...e.subjects].join(' ');
  if (/облака|devops|девопс|контейнер/i.test(topic)) return 'infra';
  if (/дизайн|пиктограмм/i.test(topic)) return 'design';
  if (/веб-|веб |web|фронтенд/i.test(topic)) return 'web';
  if (/мобильн/i.test(topic)) return 'code';
  if (/данны[ех]|машинного обучения/i.test(topic)) return 'data';
  return 'event';
}
export function EventIcon({ event }: { event: Entry }) {
  return (
    <svg
      aria-hidden="true"
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {symbols[category(event)]}
    </svg>
  );
}
export function Badge({ event }: { event: Entry }) {
  const color = colors[category(event)];
  return (
    <span className="ev-icon" style={{ background: color + '20', color }}>
      <EventIcon event={event} />
    </span>
  );
}
