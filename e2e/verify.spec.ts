import { expect, test, type Page } from '@playwright/test';

function trackRuntimeErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

async function loginWithDemoAccount(page: Page) {
  const authTitle = page.locator('#auth-modal-title');
  const firstDemo = page.locator('.auth-demo-card').first();
  await expect(firstDemo).toBeVisible({ timeout: 30000 });
  await firstDemo.click();
  await expect(authTitle).toBeHidden({ timeout: 30000 });
}

test.describe('new_pulse E2E verification', () => {
  test('AuthModal: защита от пустой отправки, вкладка «Сессия СДО» и демо-вход', async ({ page }) => {
    const errors = trackRuntimeErrors(page);
    await page.goto('/');

    const authTitle = page.locator('#auth-modal-title');
    await expect(authTitle).toBeVisible();

    // Вкладка МИРЭА: кнопка отправки неактивна при пустых полях
    await page.getByRole('tab', { name: 'МИРЭА' }).click();
    const mireaSubmit = page.getByRole('button', { name: 'Войти через МИРЭА' });
    await expect(mireaSubmit).toBeDisabled();

    // Вкладка «Сессия СДО»: 3-шаговая инструкция и неактивная кнопка при пустом токене
    await page.getByRole('tab', { name: 'Сессия СДО' }).click();
    await expect(page.locator('.auth-steps-list li')).toHaveCount(3);
    const sdoSubmit = page.getByRole('button', { name: 'Войти по сессии СДО' });
    await expect(sdoSubmit).toBeDisabled();

    // Возврат на демо-аккаунты и успешный вход
    await page.getByRole('tab', { name: 'Демо-аккаунты' }).click();
    const firstDemo = page.locator('.auth-demo-card').first();
    await expect(firstDemo).toBeVisible();
    await firstDemo.click();
    await expect(authTitle).toBeHidden({ timeout: 10000 });

    // Проверка сохранения сессии после перезагрузки страницы (в т.ч. восстановление по HttpOnly-куке)
    await page.evaluate(() => localStorage.removeItem('pulse_session_token_v1'));
    await page.reload();
    const schedule = page.getByRole('tab', { name: 'Расписание', exact: true });
    await expect(schedule).toHaveAttribute('aria-selected', 'true', { timeout: 12000 });
    await schedule.press('ArrowRight');
    await expect(page.locator('.deadline-card').first()).toBeVisible({ timeout: 12000 });
    await expect(authTitle).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('Дедлайны: карточка открывает детали, а кнопка «Путь сдач» открывает roadmap без конфликта', async ({
    page,
  }, testInfo) => {
    const errors = trackRuntimeErrors(page);
    await page.goto('/');
    await loginWithDemoAccount(page);

    if (testInfo.project.name === 'mobile') {
      // На мобилке выбор периода работает через Liquid Glass Neck Select без артефактов выделения и SVG feColorMatrix
      await page.getByRole('tab', {name:'Дедлайны',exact:true}).click();
      const neckTrigger = page.locator('[data-testid="deadlines-period-neck-select"]');
      await expect(neckTrigger).toBeVisible();
      const triggerSelect = await neckTrigger.evaluate((el) => window.getComputedStyle(el).userSelect);
      expect(triggerSelect).toBe('none');
      await neckTrigger.click();

      const neckMenu = page.locator('[data-testid="deadlines-period-neck-select-menu"]');
      await expect(neckMenu).toBeVisible();
      await expect(neckMenu).toHaveClass(/is-open/, { timeout: 8000 });
      await expect(neckMenu.locator('.liquid-neck-bridge-svg')).toBeVisible();
      await expect(page.locator('feColorMatrix')).toHaveCount(0);
      await neckMenu.getByRole('option', { name: /30 дней/i }).click();
      await expect(neckMenu).toBeHidden({ timeout: 2000 });
    } else {
      // На десктопе — сегментный переключатель периодов
      const calendar = page.locator('#desktop-calendar');
      await page.getByRole('button', { name: 'Открыть календарь' }).click();
      await expect(calendar).toBeVisible();
      await page.getByRole('button', { name: 'Скрыть календарь' }).click();
      await expect(calendar).toBeHidden();
      await page.getByRole('tab', {name:'Дедлайны',exact:true}).click();
      const tab30 = page.getByRole('tab', { name: /30 дней/i }).first();
      if (await tab30.isVisible().catch(() => false)) {
        await tab30.click();
      }
    }

    const firstCard = page.locator('.deadline-card').first();
    await expect(firstCard).toBeVisible({ timeout: 12000 });

    // Кнопка синхронизации использует единое название «Обновить СДО»
    await expect(page.getByRole('button', { name: /Обновить СДО/i }).first()).toBeVisible();

    // Клик по кнопке «Путь сдач» внутри карточки открывает только SubjectRoadmapModal
    const roadmapBtn = firstCard.locator('[data-testid="deadline-roadmap-btn"]');
    await expect(roadmapBtn).toBeVisible();
    await roadmapBtn.click();

    const roadmapModal = page.locator('[data-testid="subject-roadmap-modal"]');
    await expect(roadmapModal).toBeVisible();
    await expect(page.locator('#deadline-modal-title')).toHaveCount(0);

    await roadmapModal.getByRole('button', { name: 'Закрыть карту предмета' }).click();
    await expect(roadmapModal).toBeHidden();

    // Клик по самой карточке открывает DeadlineDetailModal
    await firstCard.locator('.deadline-card-title').click();
    await expect(page.locator('#deadline-modal-title')).toBeVisible();
    await page.getByRole('button', { name: 'Закрыть' }).first().click();
    await expect(page.locator('#deadline-modal-title')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('Календарь: открытие, выбор даты на ПК и мобильная анимация', async ({ page }, testInfo) => {
    const errors = trackRuntimeErrors(page);
    await page.goto('/');
    await loginWithDemoAccount(page);

    if (testInfo.project.name === 'desktop') {
      const panel = page.locator('#desktop-calendar');
      const toggle = page.locator('button[aria-controls="desktop-calendar"]');
      await expect(panel).toBeHidden();
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(panel).toBeVisible();
      const day = panel.locator('.calendar-day-cell:not(.is-outside):not(.is-selected)').first();
      const number = await day.locator('.calendar-day-num').innerText();
      await day.click();
      await expect(panel.locator('.is-selected .calendar-day-num')).toHaveText(number);
      await toggle.click();
      await expect(panel).toBeHidden();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(errors).toEqual([]);
      return;
    }

    const openCalBtn = page.getByRole('button', { name: 'Открыть календарь' });
    await expect(openCalBtn).toBeVisible();

    // Проверка Apple HIG / M3: зона касания кнопки календаря >= 44x44px и круглая форма
    const triggerBox = await openCalBtn.boundingBox();
    expect(triggerBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(triggerBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    await openCalBtn.click();

    const overlay = page.locator('[data-testid="mobile-calendar-overlay"]');
    await expect(overlay).toBeVisible();
    await expect(overlay.locator('.liquid-cal-grabber')).toBeVisible();

    // Проверяем, что оверлей перешёл в финальную фазу is-open и clip-path реально раскрылся (> 400px)
    await expect(overlay).toHaveClass(/is-open/, { timeout: 3000 });
    await expect
      .poll(
        async () => {
          const clip = await overlay.evaluate((el) => window.getComputedStyle(el).clipPath);
          const match = /circle\(([\d.]+)px/.exec(clip);
          return match ? Number(match[1]) : 0;
        },
        { timeout: 2500 }
      )
      .toBeGreaterThan(400);

    // Проверка Apple HIG / M3 внутри календаря: кнопка закрытия и стрелки месяцев >= 44x44px
    const closeBtn = page.locator('[data-testid="mobile-calendar-close"]');
    const closeBox = await closeBtn.boundingBox();
    expect(closeBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(closeBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    const prevMonthBox = await overlay.getByRole('button', { name: 'Предыдущий месяц' }).boundingBox();
    expect(prevMonthBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(prevMonthBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    // Закрываем и проверяем фазу is-closing -> размонтирование
    await closeBtn.click();
    await expect(overlay).toBeHidden({ timeout: 3000 });

    expect(errors).toEqual([]);
  });

  test('Навигация: переключение разделов и настройка быстрого доступа', async ({ page }, testInfo) => {
    const errors = trackRuntimeErrors(page);
    await page.goto('/');
    await loginWithDemoAccount(page);

    if (testInfo.project.name === 'desktop') {
      const nav = page.locator('.pulse-nav-btn');
      await nav.filter({ hasText: 'Сервисы' }).click();
      await expect(page).toHaveURL(/\/services$/);
      await expect(page.locator('.pulse-nav-btn.is-active')).toHaveText('Сервисы');
      const quick = page.locator('.pulse-nav-btn[title*="Быстрый доступ"]');
      await quick.click({ button: 'right' });
      const option = page.locator('.header-quick-dropdown .profile-pop-item:not(.is-active)').first();
      const title = await option.innerText();
      await option.click();
      await expect(quick).toContainText(title.trim());
      const target = page.url();
      await nav.filter({ hasText: 'Мои занятия' }).click();
      await expect(page).toHaveURL(/visiting-logs/);
      await quick.click();
      await expect(page).toHaveURL(target);
      expect(errors).toEqual([]);
      return;
    }

    const capsule = page.locator('.lg-tab-capsule');
    const quickOrb = page.locator('[data-testid="mobile-quick-orb"]');
    await expect(capsule).toBeVisible();
    await expect(quickOrb).toBeVisible();

    // Проверка правил Liquid Glass UI: одинаковая высота (60px) и зазор >= 8px между стёклами
    const capBox = await capsule.boundingBox();
    const orbBox = await quickOrb.boundingBox();
    expect(capBox).not.toBeNull();
    expect(orbBox).not.toBeNull();
    expect(Math.abs((capBox?.height ?? 0) - (orbBox?.height ?? 0))).toBeLessThanOrEqual(1);
    expect((orbBox?.x ?? 0) - ((capBox?.x ?? 0) + (capBox?.width ?? 0))).toBeGreaterThanOrEqual(8);

    // Переключение на Профиль через нижнюю капсулу
    await page.locator('[data-testid="mobile-tab-settings"]').click();
    await expect(page.getByText('Быстрый доступ')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Открыть каталог' })).toHaveCount(0);

    // Переключатель «Мероприятия в журнале» работает и сохраняет состояние
    const eventStripSwitch = page.locator('[data-testid="toggle-event-strip"]');
    await expect(eventStripSwitch).toHaveAttribute('aria-checked', 'true');
    await eventStripSwitch.click();
    await expect(eventStripSwitch).toHaveAttribute('aria-checked', 'false');
    await eventStripSwitch.click();
    await expect(eventStripSwitch).toHaveAttribute('aria-checked', 'true');

    // Удержание правой круглой кнопки открывает меню и НЕ закрывает его при долгом удержании (contextmenu) и отпускании
    await quickOrb.dispatchEvent('pointerdown', { button: 0, pointerId: 1, pointerType: 'touch' });
    const quickMenu = page.locator('[data-testid="mobile-quick-menu"]');
    await expect(quickMenu).toBeVisible({ timeout: 1500 });
    await expect(quickMenu.getByRole('menuitemradio', { name: 'Мероприятия' })).toBeVisible();
    // Эмулируем нативный contextmenu мобильного браузера при продолжении удержания (~1s+)
    await quickOrb.dispatchEvent('contextmenu');
    await page.waitForTimeout(800);
    await expect(quickMenu).toBeVisible();
    // Отпускаем палец и проверяем, что синтетический click не закрыл меню
    await quickOrb.dispatchEvent('pointerup', { button: 0, pointerId: 1, pointerType: 'touch' });
    await quickOrb.dispatchEvent('click');
    await page.waitForTimeout(450);
    await expect(quickMenu).toBeVisible();

    // Повторное нажатие на кнопку закрывает меню и переходит в закреплённый сервис
    await quickOrb.click();
    await expect(quickMenu).toBeHidden();
    await expect(quickOrb).toHaveClass(/is-active/);

    // Выбор сервиса из меню закрепляет его на правой кнопке и активирует её
    await quickOrb.dispatchEvent('pointerdown', { button: 0, pointerId: 2, pointerType: 'touch' });
    await expect(quickMenu).toBeVisible({ timeout: 1500 });
    await expect(quickMenu.getByRole('menuitemradio', { name: 'Мероприятия' })).toBeVisible();
    await quickOrb.dispatchEvent('pointerup', { button: 0, pointerId: 2, pointerType: 'touch' });
    await quickMenu.getByRole('menuitemradio', { name: 'Дисциплины' }).click();
    await expect(quickMenu).toBeHidden();
    await expect(quickOrb).toHaveAttribute('aria-label', /Дисциплины/);
    await expect(quickOrb).toHaveClass(/is-active/);

    // Закрытие меню по нажатию в пустую область
    await quickOrb.dispatchEvent('pointerdown', { button: 0, pointerId: 3, pointerType: 'touch' });
    await expect(quickMenu).toBeVisible({ timeout: 1500 });
    await quickOrb.dispatchEvent('pointerup', { button: 0, pointerId: 3, pointerType: 'touch' });
    await page.mouse.click(20, 120);
    await expect(quickMenu).toBeHidden();

    expect(errors).toEqual([]);
  });

  test('Интерактивные карты кампусов: загрузка реального SVG-плана, смена кампуса и многоэтажный маршрут', async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);
    await page.goto('/services/maps');
    await loginWithDemoAccount(page);

    const floorSvg = page.locator('[data-testid="map-floor-svg"]');
    await expect(floorSvg).toBeVisible({ timeout: 10000 });

    // Вернадского 78: сотни реальных помещений на этаже
    const v78RoomCount = await floorSvg.locator('.pmap-room-poly').count();
    expect(v78RoomCount).toBeGreaterThan(80);

    // Переключаемся на Стромынку 20
    await page.locator('[data-testid="map-campus-trigger"]').click();
    await page.locator('[data-testid="map-campus-menu"]').getByRole('button', { name: 'Стромынка 20' }).click();
    await expect(floorSvg).toHaveAttribute('aria-label', /Стромынка 20/, { timeout: 10000 });

    // Находим аудиторию 200 через поиск и строим многоэтажный маршрут от Главного входа
    const searchInput = page.locator('[data-testid="map-search-input"]');
    await searchInput.fill('200');
    const dropdown = page.locator('[data-testid="map-search-dropdown"]');
    await expect(dropdown).toBeVisible();
    await dropdown.locator('.pmap-search-option').filter({ hasText: /^200Этаж/ }).first().click();

    await expect(page.locator('[data-testid="map-room-card"]')).toBeVisible();
    await page.locator('[data-testid="map-route-to-btn"]').click();

    const routeCard = page.locator('[data-testid="map-route-card"]');
    await expect(routeCard).toBeVisible();
    await expect(routeCard).toContainText(/Шаг 1 из [2-9]/);
    await expect(floorSvg.locator('.pmap-layer-route path').first()).toBeVisible();
    await expect(page.locator('.pmap-float-badge').first()).toBeVisible();

    expect(errors).toEqual([]);
  });
});
