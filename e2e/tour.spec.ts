import { expect, test, type Page } from '@playwright/test';

const tour = (page: Page) => page.getByRole('dialog', { name: 'Краткое обучение' });
const settings = (page: Page) => page.getByRole('button', { name: 'Настройки' });

test.beforeEach(async ({ page }) => {
  await page.route('https://celestrak.org/**', (route) => route.abort());
});

test('Сброс настроек возвращает глобус и обучение, сохраняя избранное и свои спутники', async ({ page }) => {
  const saved = {
    startupView: '2d', displayZone: 'UTC', winterTheme: false,
    favorites: [{ body: 'earth', id: 25544, title: 'МКС' }],
    customSats: [{
      id: 2 ** 52 + 1, name: 'Альфа', body: 'earth', hPeri: 500, hApo: 1800, inclinationDeg: 50,
      raanDeg: 0, argPerigeeDeg: 0, meanAnomalyDeg: 0, epochMs: Date.now(),
    }],
  };
  await page.addInitScript((state) => {
    if (!localStorage.getItem('kepler:prefs')) {
      localStorage.setItem('kepler:prefs', JSON.stringify({ version: 3, state }));
      localStorage.setItem('kepler:tour', '1');
      localStorage.setItem('kepler:export', JSON.stringify({ tab: 'video', format: 'json' }));
    }
  }, saved);
  await page.goto('/');
  await expect(tour(page)).toContainText('Шаг 1 из 3');
  await expect(page.locator('[data-view]')).toHaveAttribute('data-view', '3d');
  await tour(page).getByText('Пропустить').click();
  const openExport = page.getByRole('button', { name: 'Выгрузка данных' });
  await openExport.click();
  await expect(page.getByRole('tab', { name: 'Трасса' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Картинка' }).click();
  await page.reload();
  await openExport.click();
  await expect(page.getByRole('tab', { name: 'Картинка' })).toHaveAttribute('aria-selected', 'true');
  await expect(tour(page)).toBeHidden();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('kepler:prefs')!).state)).toMatchObject({
    ...saved, startupView: '3d', displayZone: 'MSK', winterTheme: true,
  });
});

test('Обучение при первом входе, шаг назад и завершение с клавиатуры', async ({ page }) => {
  await page.goto('/?sat=20580&view=2d');
  const dialog = tour(page);
  await expect(dialog).toContainText('Шаг 1 из 3');
  await expect(dialog.getByRole('button', { name: 'Далее' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toContainText('Глобус и карта');
  await dialog.getByRole('button', { name: 'Назад' }).click();
  await expect(dialog).toContainText('Выбор спутника');
  await expect(dialog.getByRole('button', { name: 'Далее' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toContainText('Глобус и карта');
  await expect(dialog.getByRole('button', { name: 'Далее' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toContainText('Время полёта');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Хаббл', level: 1 })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Карта', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(settings(page)).toBeVisible();
  await expect(dialog).toBeHidden();
});

test('На телефоне можно пропустить обучение и повторно открыть его в настройках', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/?view=2d');
  const dialog = tour(page);
  const skip = dialog.getByRole('button', { name: 'Пропустить' });
  await expect(skip).toBeInViewport({ ratio: 1 });
  await skip.click();
  await page.reload();
  await expect(settings(page)).toBeVisible();
  await expect(dialog).toBeHidden();

  await settings(page).click();
  await page.getByRole('button', { name: 'Пройти обучение' }).click();
  await expect(dialog).toContainText('Шаг 1 из 3');
  await dialog.getByRole('button', { name: 'Далее' }).click();
  await page.setViewportSize({ width: 568, height: 320 });
  await expect(skip).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await settings(page).click();
  await expect(page.getByRole('dialog', { name: 'Настройки' })).toBeVisible();
});

test('Первый вход на глобус и перезагрузка во время обучения', async ({ page }) => {
  await page.goto('/');
  await expect(tour(page)).toBeVisible();
  await expect(page.locator('[data-view]')).toHaveAttribute('data-view', '3d');
  await page.reload();
  await expect(settings(page)).toBeVisible();
  await expect(tour(page)).toBeHidden();
});
