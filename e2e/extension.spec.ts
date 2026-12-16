import { test, expect, type Page } from '@playwright/test';

async function login(page: Page, index: number, path: string) {
  await page.goto(path);
  await page.locator('.auth-demo-card').nth(index).click();
  await expect(page.locator('.auth-demo-card').first()).toBeHidden({ timeout: 30000 });
}
test('Карта, ошибки, повтор и недельный рейтинг', async ({ page }) => {
  await login(page, 0, '/lessons/visiting-logs?subjectId=18590');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const study = page.locator('.px-study-box');
  await page.getByRole('tab', { name: 'Подготовка' }).click();
  await study.getByRole('button', { name: 'Тест главы' }).first().click();
  await study.getByRole('radio').first().check();
  await page.getByRole('tab', { name: 'Работы', exact: true }).click();
  await expect(study).toBeHidden();
  await page.getByRole('tab', { name: 'Подготовка' }).click();
  await expect(study.getByRole('radio').first()).toBeChecked();
  for (let n = 0; n < 40; n++) {
    await study.getByRole('radio').first().check();
    const next = study.getByRole('button', { name: 'Далее', exact: true });
    if (!(await next.isVisible())) break;
    await next.click();
  }
  await button('Завершить и проверить').click();
  await expect(study.locator('.px-study-score-val')).toContainText('из');
  await expect(study.locator('.px-review a').first()).toHaveAttribute('href', /^https:/);
  if (await study.locator('.is-err').count()) {
    await button('Повторить ошибки').click();
    await expect(study.getByRole('radio').first()).toBeVisible();
  }
  await button('Закрыть карту предмета').click();
  await button('Рейтинг группы').click();
  await expect(page.locator('.px-place.px-me')).toBeVisible();
  await button('Предыдущая неделя рейтинга').click();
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
    await button(page, 'Планер').click();
    await button(page, 'Найти или создать команду').click();
    await page.getByLabel('Название команды').fill(title);
    await button(page, 'Создать команду').click();
    await expect(button(page, 'Чат команды')).toHaveAttribute('aria-pressed', 'true');
    await page.getByLabel('Сообщение', { exact: true }).fill('Проверяем данные');
    await button(page, 'Отправить').click();
    await expect(
      page.locator('.px-log').getByText('Проверяем данные', { exact: false }),
    ).toBeVisible();
    await expect(other.getByText('Проверяем данные', { exact: false })).toHaveCount(0);
    await expect(page.getByLabel('Прикрепить файл')).toBeEnabled();
    await page.getByLabel('Прикрепить файл').setInputFiles({
      name: 'проект.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('готово'),
    });
    await button(page, 'Отправить').click();
    await expect(page.locator('.team-download')).toBeVisible();
    await expect(other.locator('.team-download')).toHaveCount(0);
    await other.getByLabel('Поиск по командам').fill(title);
    await other
      .locator('.px-row')
      .filter({ hasText: title })
      .getByRole('button', { name: 'Вступить' })
      .click({ timeout: 20000 });
    await expect(other.getByText('Проверяем данные', { exact: false })).toBeVisible();
    await other.getByRole('button', { name: 'Ответить', exact: true }).first().click();
    await expect(other.getByLabel('Сообщение', { exact: true })).toHaveValue(/Проверяем данные/);
    await button(other, 'Файлы').click();
    const download = other.waitForEvent('download');
    await other.locator('.team-download').click();
    expect((await download).suggestedFilename()).toBe('проект.txt');
    const png = await page.locator('.team-tabs').screenshot();
    await page
      .getByLabel('Прикрепить файл')
      .setInputFiles({ name: 'план.png', mimeType: 'image/png', buffer: png });
    await button(page, 'Отправить').click();
    await page.locator('.px-log').getByRole('button', { name: 'Посмотреть', exact: true }).click();
    await expect
      .poll(() =>
        page.locator('.team-preview').evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBeGreaterThan(0);
    await button(other, 'Планер').click();
    await button(other, 'Новая задача').click();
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
    await page.getByLabel('Только мои задачи').check();
    await expect(task).toBeVisible({ timeout: 20000 });
    const day = await page.context().newPage();
    const iso = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await day.goto('/lessons/visiting-logs?date=' + iso);
    await day.locator('.my-day summary').first().click();
    await expect(day.locator('.my-day')).toContainText('Команда · Собрать отчёт');
    await day.close();
    await task.click({ timeout: 20000 });
    await expect(task).toBeChecked();
    await expect(other.getByText('Выполнено 1 из 1')).toBeVisible({ timeout: 20000 });
  } finally {
    await other.close();
  }
});

test('Подтверждённый сертификат попадает в рейтинг потока', async ({ page, browser }, info) => {
  test.skip(
    process.env.PULSE_DISPOSABLE_DB !== '1' || !process.env.PULSE_E2E_URL,
    'Только на отдельной базе с новым сертификатом',
  );
  const office = await browser.newPage({
    baseURL: process.env.PULSE_E2E_URL,
    viewport: info.project.use.viewport,
    isMobile: info.project.use.isMobile,
    hasTouch: info.project.use.hasTouch,
  });
  try {
    await login(page, 0, '/events/code');
    await page.locator('input[type=file]').setInputFiles('Тестовая загрузка.pdf');
    await page.getByText('Отправить на проверку').click();
    await expect(page.getByText('Сертификат на проверке')).toBeVisible();
    await page.goto('/events');
    const board = page.getByRole('button', { name: 'Рейтинг потока' });
    await board.click();
    await expect(page.locator('.px-place')).toHaveCount(5);
    await expect(page.locator('.px-place.px-me')).toHaveCount(0);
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

test('Режим календаря и вкладка журнала сохраняются независимо', async ({ page }) => {
  test.skip(process.env.PULSE_DISPOSABLE_DB !== '1', 'Меняет настройки демопрофиля');
  await page.addInitScript(() =>
    localStorage.setItem('new_pulse_show_deadlines_block_v1', 'false'),
  );
  await login(page, 0, '/settings');
  const mode = page.locator('.profile-calendar-mode');
  await expect(page.getByText('Дедлайны в журнале')).toHaveCount(0);
  for (const label of ['Только дедлайны', 'Расписание и дедлайны']) {
    await mode.click();
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/profile/preferences') && r.request().method() === 'PUT',
    );
    await page.locator('.profile-pop-item').filter({ hasText: label }).click();
    expect((await saved).ok()).toBeTruthy();
    await page.reload();
    await expect(mode).toContainText(label);
    await page.goto('/lessons/visiting-logs?date=2026-12-16');
    await expect(page.locator('.lesson-subject-roadmap').first()).toBeVisible();
    await page.getByRole('button', { name: 'Открыть календарь' }).click();
    const mobile = page.viewportSize()!.width < 1095;
    const legend = page.locator(mobile ? '.liquid-cal-legend' : '.calendar-legend');
    await expect(legend).toBeVisible();
    await expect(legend.getByText('ПР', { exact: true })).toHaveCount(
      label === 'Только дедлайны' ? 0 : 1,
    );
    if (mobile) await page.getByTestId('mobile-calendar-close').click();
    await page.getByRole('tab', { name: 'Дедлайны', exact: true }).click();
    await page.reload();
    await expect(page.locator('.deadlines-block')).toBeVisible();
    await expect(page.locator('.schedule-list')).toHaveCount(0);
    await page.goto('/settings');
  }
});

test('Участие связывает кабинет УО и журнал, отказ убирает этап', async ({ page, browser }) => {
  test.skip(
    process.env.PULSE_DISPOSABLE_DB !== '1' || !process.env.PULSE_E2E_URL,
    'Меняет участие в демобазе',
  );
  const staff = await browser.newPage({ baseURL: process.env.PULSE_E2E_URL });
  try {
    await login(page, 2, '/events/data');
    const event = await (await page.request.get('/api/events/data')).json();
    const day = event.stages.find((s: { id: string }) => s.id === 'entry').dueAt.slice(0, 10);
    const journal = '/lessons/visiting-logs?date=' + day;
    await page.getByRole('button', { name: 'Принимаю участие' }).click();
    await expect(page.getByRole('button', { name: 'Отказаться от участия' })).toBeVisible();
    await login(staff, 3, '/events/staff');
    const notice = staff
      .locator('.ev-notice')
      .filter({ hasText: 'Смирнов' })
      .filter({ hasText: event.title });
    await expect(notice).toHaveCount(1);
    await page.goto(journal);
    const stage = page.locator('.ev-deadline:not(.ev-period)').filter({ hasText: event.title });
    await expect(stage).toHaveCount(1);
    await stage.click();
    await page.getByRole('button', { name: 'Отказаться от участия' }).click();
    await page.getByRole('button', { name: 'Да, отказаться' }).click();
    await expect(page.getByRole('button', { name: 'Принимаю участие' })).toBeVisible();
    const loaded = page.waitForResponse((r) => r.url().endsWith('/api/me/milestones') && r.ok());
    await page.goto(journal);
    expect(
      (await (await loaded).json()).filter((s: { eventId: string }) => s.eventId === 'data'),
    ).toHaveLength(0);
    await expect(stage).toHaveCount(0);
  } finally {
    await staff.close();
  }
});

test('План дня и цель недели', async ({ page }) => {
  await login(page, 0, '/lessons/visiting-logs');
  await page.locator('.my-day summary').click();
  await expect(page.locator('.my-day')).toHaveAttribute('open', '');
  await expect(page.locator('.my-day')).not.toContainText('Проверяем задачи команды');
  await expect(page.locator('.my-day')).not.toContainText('Повторить загрузку');
  await page.getByRole('button', { name: 'Рейтинг группы' }).click();
  await page.locator('.week-target select').selectOption('5');
  await expect(page.locator('.week-target progress')).toHaveAttribute('max', '5');
});

for (const theme of ['light', 'dark']) {
  test('Цвет переключателей профиля · ' + theme, async ({ page }, info) => {
    await page.addInitScript((mode) => {
      localStorage.setItem('new_pulse_theme_v1', JSON.stringify(mode));
    }, theme);
    await login(page, 0, '/settings');
    const switches = page.locator('.m-ant-switch');
    await expect(switches).toHaveCount(info.project.name === 'mobile' ? 3 : 1);
    for (const toggle of await switches.all()) {
      const initial = await toggle.getAttribute('aria-checked');
      for (const state of [initial !== 'true', initial === 'true']) {
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-checked', String(state));
        const active = theme === 'light' ? 'rgb(22, 119, 255)' : 'rgb(22, 104, 220)';
        const inactive = theme === 'light' ? 'rgb(191, 191, 191)' : 'rgb(67, 67, 67)';
        await expect(toggle).toHaveCSS('background-color', state ? active : inactive);
      }
    }
  });

  test('Сообщение при недоступной камере · ' + theme, async ({ page }) => {
    await page.addInitScript((mode) => {
      localStorage.setItem('new_pulse_theme_v1', JSON.stringify(mode));
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('Denied', 'NotAllowedError');
      };
    }, theme);
    await login(page, 0, '/scanner');
    const message = page.getByText('Не удалось запустить камеру', { exact: true });
    await expect(message).toBeVisible();
    await expect(message).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(page.locator('.scanner-viewport, .m-scanner-viewport')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  });
}
