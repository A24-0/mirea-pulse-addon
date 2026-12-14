import { category } from './EventIcon';
import type { Entry } from './api';
import { DISCIPLINES_SEED } from '../data/pulseData';

export const topics: Record<string, string> = {
  data: 'Анализ данных',
  web: 'Веб-разработка',
  infra: 'DevOps',
  design: 'Дизайн',
  code: 'Мобильная разработка',
};
export const savedTopics = (storageKey: string) =>
  Object.keys(topics).filter((key) =>
    localStorage.getItem(storageKey)?.split(',').includes(key),
  );
export const score = (entry: Entry, chosen: string[]) => Number(chosen.includes(category(entry)));
export function match(e: Entry, chosen: string[]) {
  const subject = e.subjects.find((name) => DISCIPLINES_SEED.some((d) => d.title === name));
  const topic = score(e, chosen) ? topics[category(e)] : null;
  if (topic) return 'Ваш интерес «' + topic + '»' + (subject ? ' · ' + subject : '');
  if (subject) return 'По дисциплине «' + subject + '»';
  return e.reason;
}
