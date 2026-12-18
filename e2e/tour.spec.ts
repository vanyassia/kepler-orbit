import { expect, test, type Page } from '@playwright/test';

const tour = (page: Page) => page.getByRole('dialog', { name: 'Краткое обучение' });
const settings = (page: Page) => page.getByRole('button', { name: 'Настройки' });

test.beforeEach(async ({ page }) => {
  await page.route('https://celestrak.org/**', (route) => route.abort());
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
  await page.keyboard.press('Enter');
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
