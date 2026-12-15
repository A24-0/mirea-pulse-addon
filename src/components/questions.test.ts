import { expect, test } from 'vitest';
import { generate } from './questions';

const source = {
  title: 'КР',
  topic: 'Данные',
  url: 'https://example.org/course',
  text: 'Индекс — структура, ускоряющая поиск записей. Таблица — набор записей, организованный в строки и столбцы.',
};
test('У каждого вопроса есть источник и один правильный вариант', () => {
  const result = generate([source]);
  expect(result).toHaveLength(2);
  expect(result[0].source.url).toBe(source.url);
  expect(result[0].prompt).not.toContain('Индекс');
  expect(result[0].options.sort()).toEqual(['Индекс', 'Таблица']);
  expect(result[0].explanation).toContain('ускоряющая поиск');
});
test('Нет заданий без содержимого или допустимой ссылки', () => {
  expect(
    generate([
      { ...source, text: '' },
      { ...source, url: 'file:///tmp' },
    ]),
  ).toEqual([]);
});
