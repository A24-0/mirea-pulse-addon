import { test, expect, type Page } from '@playwright/test';

async function login(page: Page, index: number, path: string) {
  await page.goto(path);
  await page.locator('.auth-demo-card').nth(index).click();
  await expect(page.locator('.auth-demo-card').first()).toBeHidden({ timeout: 30000 });
}
test('Карта, ошибки, повтор и недельный рейтинг', async ({ page }) => {
  await login(page, 0, '/lessons/visiting-logs?subjectId=18590');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Проверить знания').click();
  await page.locator('.px-topic').first().click();
  for (const term of ['Коммит', 'Коммит', 'Ветка']) {
    await page.getByText(term, { exact: true }).click();
    await page.locator('.px-body form .px-main').click();
  }
  await expect(page.getByText('Верно 2 из 3')).toBeVisible();
  await expect(page.locator('.px-review a')).toHaveAttribute('href', /942575/);
  await button('Повторить ошибки').click();
  await page.getByText('Репозиторий', { exact: true }).click();
  await button('Показать результат').click();
  await expect(page.getByText('Верно 1 из 1')).toBeVisible();
  await button('Закрыть карту предмета').click();
  await button('Рейтинг группы за неделю').click();
  await expect(page.locator('.px-place.px-me')).toBeVisible();
  await button('← Неделей ранее').click();
  await expect(page.locator('.px-place.px-me')).toBeVisible();
});

test('Поиск команды, чат и общая задача двух студентов', async ({ page, browser }) => {
  test.skip(
    process.env.PULSE_DISPOSABLE_DB !== '1' || !process.env.PULSE_E2E_URL,
    'Только на отдельной демонстрационной базе',
  );
  const other = await browser.newPage({ baseURL: process.env.PULSE_E2E_URL });
  const title = 'Группа ' + Date.now();
  const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
  try {
    for (const [index, p] of [page, other].entries()) {
      await login(p, index, '/events/data');
      await button(p, 'Принимаю участие').or(button(p, 'Отказаться от участия')).waitFor();
      if (await button(p, 'Отказаться от участия').isVisible()) {
        await button(p, 'Отказаться от участия').click();
        await button(p, 'Да, отказаться').click();
      }
      await button(p, 'Принимаю участие').click();
      await button(p, 'Команды и планер').click();
    }
    await page.getByLabel('Название команды').fill(title);
    await button(page, 'Создать команду').click();
    await expect(button(page, 'Чат команды')).toHaveAttribute('aria-pressed', 'true');
    await page.getByLabel('Сообщение', { exact: true }).fill('Проверяем данные');
    await button(page, 'Отправить').click();
    await expect(page.getByText('Проверяем данные', { exact: false })).toBeVisible();
    await expect(other.getByText('Проверяем данные', { exact: false })).toHaveCount(0);
    await other
      .locator('.px-row')
      .filter({ hasText: title })
      .getByRole('button', { name: 'Вступить' })
      .click({ timeout: 20000 });
    await expect(other.getByText('Проверяем данные', { exact: false })).toBeVisible();
    await button(other, 'Планер').click();
    await other.getByLabel('Задача', { exact: true }).fill('Собрать отчёт');
    await other.getByLabel('Этап', { exact: true }).selectOption('submit');
    await other.getByLabel('Ответственный', { exact: true }).selectOption('demo-efbo-13');
    await other
      .locator('input[name=due]')
      .fill(new Date(Date.now() + 86400000).toISOString().slice(0, 16));
    await button(other, 'Добавить задачу').click();
    await expect(other.getByText('Собрать отчёт', { exact: true })).toBeVisible();
    await button(page, 'Планер').click();
    const task = page.getByRole('checkbox', { name: 'Собрать отчёт' });
    await task.click({ timeout: 20000 });
    await expect(task).toBeChecked();
    await expect(other.getByText('Выполнено 1 из 1')).toBeVisible({ timeout: 20000 });
  } finally {
    await other.close();
  }
});

test('Подтверждённый сертификат попадает в рейтинг потока', async ({ page, browser }, info) => {
  test.skip(
    info.project.name !== 'desktop' ||
      process.env.PULSE_DISPOSABLE_DB !== '1' ||
      !process.env.PULSE_E2E_URL,
    'Только на отдельной базе с новым сертификатом',
  );
  const office = await browser.newPage({ baseURL: process.env.PULSE_E2E_URL });
  try {
    await login(page, 0, '/events/code');
    await page.locator('input[type=file]').setInputFiles('Тестовая загрузка.pdf');
    await page.getByText('Отправить на проверку').click();
    await expect(page.getByText('Сертификат на проверке')).toBeVisible();
    await page.goto('/events');
    const board = page.getByRole('button', { name: 'Рейтинг потока' });
    await board.click();
    await expect(page.getByText('Пока нет подтверждённых результатов')).toBeVisible();
    await login(office, 3, '/events/staff');
    await expect(office.locator('input[name=points]')).toHaveValue('5');
    await office.getByLabel('Комментарий студенту').fill('Демонстрационная проверка');
    await office.getByText('Проверить решение').click();
    await office.getByText('Подтвердить решение').click();
    await expect(office.getByText('Решение сохранено', { exact: false })).toBeVisible();
    await page.reload();
    await board.click();
    await expect(page.locator('.px-me strong')).toHaveText('5');
    await page.goto('/events/code');
    await expect(page.getByText('Баллы: 5')).toBeVisible();
  } finally {
    await office.close();
  }
});
