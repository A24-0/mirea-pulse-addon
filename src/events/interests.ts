import { category } from './EventIcon';
import type { Entry } from './api';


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
  if (e.reason) return e.reason;
  if (score(e, chosen)) return 'Ваш интерес «' + topics[category(e)] + '»';
  return undefined;
}
