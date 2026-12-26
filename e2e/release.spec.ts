import { readFileSync } from 'node:fs';
import { expect, test, type Page, type Route } from '@playwright/test';
import { tleChecksum } from '../src/data/tle';
import { TOUR_VERSION } from '../src/state/displayPreferences';

const catalog = 'https://celestrak.org/**/gp.php?**';
const snapshotUrl = '**/data/fallback-gp.json';
const snapshot = JSON.parse(readFileSync(new URL('../public/data/fallback-gp.json', import.meta.url), 'utf8'));
const iss = snapshot.items.find((item: { NORAD_CAT_ID: number }) => item.NORAD_CAT_ID === 25544);
const data = (route: Route, items: unknown[]) => route.fulfill({
  json: items,
  headers: { 'Access-Control-Allow-Origin': '*' },
});
// WebKit может пропустить нажатие в момент смены заглушки на карту.
const waitForMap = (page: Page) => expect(page.getByRole('application', { name: /Карта с трассой/ })).toBeVisible();
async function start(page: Page) {
  await page.goto('/?view=2d');
  await waitForMap(page);
}
const searchBox = (page: Page) => page.getByRole('combobox', { name: 'Поиск спутника' });
const heading = (page: Page, name: string) => page.getByRole('heading', { name, level: 1, exact: true });

async function choose(page: Page, name: string) {
  await searchBox(page).fill(name);
  await page.getByRole('option', { name: new RegExp(name, 'i') }).first().click();
}

const errors = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  // Эти сценарии начинаются после первого посещения. Сам вход проверяем в tour.spec.ts.
  await page.addInitScript((version) => localStorage.setItem('kepler:tour', version), TOUR_VERSION);
  const unexpected: string[] = [];
  errors.set(page, unexpected);
  page.on('pageerror', (error) => unexpected.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (/Failed to load resource|net::ERR_FAILED|Load failed/.test(message.text())) return;
    unexpected.push(message.text());
  });
  await page.route(catalog, (route) => route.abort());
});

test.afterEach(({ page }) => {
  expect(errors.get(page)).toEqual([]);
});

test('F01, A06, A07. Выбор из текущего поиска и выход с клавиатуры', async ({ page, browserName }) => {
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  await page.goto('/?sat=20580&view=2d');
  await waitForMap(page);
  await expect(heading(page, 'Хаббл')).toBeVisible();
  const search = searchBox(page);
  await search.fill('ZARYA');
  await expect(page.getByRole('option', { name: /ISS \(ZARYA\)/ })).toBeVisible();
  await search.fill('QABETA');
  await search.press('Enter');
  await expect(page.getByRole('option', { name: /ZARYA/ })).toHaveCount(0);
  await expect(heading(page, 'Хаббл')).toBeVisible();
  await expect(page).toHaveURL(/sat=20580/);

  await search.press(tab);
  await expect(page.getByRole('button', { name: 'Ввести TLE вручную' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toBeFocused();
  await expect(search).toHaveAttribute('aria-expanded', 'false');
  await search.click();
  await search.press(tab);
  await page.keyboard.press(tab);
  await page.keyboard.press(tab);
  await expect(search).toHaveAttribute('aria-expanded', 'false');

  await page.getByRole('main').focus();
  await page.keyboard.press('/');
  await expect(search).not.toBeFocused();
  await page.keyboard.press('Alt+Slash');
  await expect(search).toBeFocused();
});

test('F02, A03, U01. На телефоне видны ошибка, источник и имена видов', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route(catalog, (route) => new URL(route.request().url()).searchParams.get('CATNR') === '25544'
    ? data(route, [iss]) : route.abort());
  const noSnapshot = (route: Route) => route.abort();
  await page.route(snapshotUrl, noSnapshot);
  await start(page);
  await expect(page).toHaveURL(/sat=25544/);
  expect(await searchBox(page).evaluate((el: HTMLInputElement) => el.clientWidth)).toBeGreaterThan(58);
  const views = page.getByRole('tablist', { name: 'Вид', exact: true });
  for (const name of ['Оба вида', 'Глобус', 'Карта']) await expect(views.getByRole('tab', { name, exact: true })).toBeVisible();

  await page.getByRole('button', { name: /Источник данных/ }).click();
  await expect(page.getByRole('banner').getByRole('status').filter({ hasText: 'Эпоха элементов' })).toBeVisible();
  await page.keyboard.press('Escape');

  await choose(page, 'Хаббл');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Хаббл');
  await expect(alert).toContainText('МКС');
  await expect(page).toHaveURL(/sat=25544/);
  await page.unroute(snapshotUrl, noSnapshot);
  await page.getByRole('button', { name: 'Повторить запрос' }).click();
  await expect(page).toHaveURL(/sat=20580/);
  await expect(alert).toHaveCount(0);
});

async function createOrbit(page: Page, name: string) {
  await searchBox(page).click();
  await page.getByRole('button', { name: 'Свой спутник: задать орбиту' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Название').fill(name);
  await form.getByRole('button', { name: 'Создать спутник' }).click();
  await expect(heading(page, name)).toBeVisible();
}

test('F03. Адрес своей орбиты различает профили, старый номер не подменяет орбиту', async ({ page, browser }) => {
  await start(page);
  await createOrbit(page, 'Альфа');
  const address = page.url();
  await page.reload();
  await expect(heading(page, 'Альфа')).toBeVisible();

  const other = await browser.newContext();
  try {
    await other.route(catalog, (route) => route.abort());
    await other.addInitScript((version) => {
      localStorage.setItem('kepler:tour', version);
      if (localStorage.getItem('kepler:prefs')) return;
      localStorage.setItem('kepler:prefs', JSON.stringify({
        version: 3,
        state: { customSats: [{
          id: 9000001, name: 'Бета', body: 'earth', hPeri: 500, hApo: 1800, inclinationDeg: 50,
          raanDeg: 0, argPerigeeDeg: 0, meanAnomalyDeg: 0, epochMs: Date.now(),
        }] },
      }));
    }, TOUR_VERSION);
    const copy = await other.newPage();
    await copy.goto(address);
    await expect(copy.getByRole('alert')).toContainText('сохранена в другом браузере');
    await expect(copy.locator('h1')).toHaveCount(0);
    await copy.goto(new URL('/?sat=9000001&view=2d', address).href);
    await expect(copy.getByRole('alert')).toContainText('со старым адресом');
    await copy.getByRole('button', { name: 'Бета', exact: true }).click();
    await expect(heading(copy, 'Бета')).toBeVisible();
    expect(copy.url()).not.toBe(address);
    expect(copy.url()).not.toContain('sat=9000001');
  } finally {
    await other.close();
  }
});

test('F04, F06. Наклонение TLE проверяется независимо от контрольной суммы', async ({ page }) => {
  await start(page);
  await searchBox(page).click();
  await page.getByRole('button', { name: 'Ввести TLE вручную' }).click();
  const dialog = page.getByRole('dialog');
  const input = dialog.locator('textarea');
  const example = dialog.getByRole('button', { name: 'Подставить пример (МКС)' });
  const submit = dialog.getByRole('button', { name: 'Показать орбиту' });
  await example.click();
  const [name, first, second] = (await input.inputValue()).split('\n');
  const bad = second.slice(0, 8) + '190.0000' + second.slice(16, 68);
  await input.fill(`${name}\n${first}\n${bad}${tleChecksum(bad)}`);
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('наклонение должно быть от 0 до 180°');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await example.click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(input).not.toHaveAttribute('aria-invalid', 'true');
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Источник данных.*TLE введён вручную/ })).toBeVisible();
});

test('A01, A02. Пролёты и формулы доступны с клавиатуры', async ({ page }) => {
  await start(page);
  await expect(heading(page, 'МКС')).toBeVisible();
  const map = page.getByRole('application', { name: /Карта с трассой/ });
  await map.focus();
  await map.press('ArrowRight');
  await map.press('Enter');
  await page.getByRole('button', { name: 'Все пролёты' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Пролёты над точкой' })).toBeFocused();

  await page.getByRole('button', { name: 'Выбрать точку' }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Выбрать точку' });
  await dialog.getByLabel('Широта').fill('55,75');
  await dialog.getByLabel('Долгота').fill('37,62');
  await dialog.getByRole('button', { name: 'Найти пролёты' }).press('Enter');
  await expect(page.getByRole('status').filter({ hasText: /Выбрана точка.*55,75.*37,62/ })).toHaveCount(1);

  await page.getByText('Расчёт по шагам', { exact: true }).click();
  await expect(page.locator('math')).toHaveCount(11);
  await expect(page.locator('math').first()).not.toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('math mfrac').first()).toHaveCount(1);
});

test('P01, P02. Снимок виден до сети и карта не загружает глобус заранее', async ({ page }) => {
  let releaseNetwork!: () => void;
  const network = new Promise<void>((resolve) => { releaseNetwork = resolve; });
  await page.route(catalog, async (route) => {
    await network;
    await data(route, [{ ...iss, EPOCH: '2030-01-02T00:00:00' }]);
  });
  const heavier: string[] = [];
  page.on('request', (request) => {
    if (/GlobeView-|earth_(day(_winter)?|night)_(8k|16k)/.test(request.url())) heavier.push(request.url());
  });
  await page.goto('/?view=2d');
  try {
    await expect(heading(page, 'МКС')).toBeVisible({ timeout: 3000 });
    await expect(page.getByRole('button', { name: /Источник данных.*Встроенный снимок/ })).toBeVisible();
    await page.waitForTimeout(3300);
    expect(heavier).toEqual([]);
  } finally {
    releaseNetwork();
  }
  await expect(page.getByRole('button', { name: /Источник данных.*CelesTrak, онлайн/ })).toBeVisible();
});

for (const fallback of ['повтор', 'подробный снимок'] as const) {
  test(`Дневная текстура восстанавливается после ошибки загрузки: ${fallback}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const preview = /\/textures\/earth_day_winter_2k\.webp(?:\?|$)/;
    const fixture = (route: Route) => route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1024"><rect width="100%" height="100%" fill="#1ee33a"/></svg>',
    });
    let requests = 0;
    await page.route(preview, (route) => {
      requests++;
      return fallback === 'повтор' && new URL(route.request().url()).searchParams.has('texture-retry')
        ? fixture(route) : route.fulfill({ status: 503, body: '' });
    });
    if (fallback === 'подробный снимок') await page.route('**/textures/earth_day_winter_8k.webp', fixture);

    await page.goto('/?sat=-9611&view=2d');
    await expect(heading(page, 'Восток-1')).toBeVisible();
    const map = page.getByRole('application', { name: /Карта с трассой/ });
    await expect.poll(() => map.evaluate((canvas: HTMLCanvasElement) => {
      const px = canvas.getContext('2d')!.getImageData(Math.round(canvas.width * 0.68), Math.round(canvas.height * 0.40), 1, 1).data;
      return px[1];
    }), { timeout: 8000 }).toBeGreaterThan(170);
    expect(requests).toBe(2);
  });
}

async function recordVideo(page: Page, releaseMap?: () => void) {
  await page.getByRole('button', { name: 'Выгрузка данных', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'Видео' }).click();
  await dialog.getByRole('radiogroup', { name: 'Ускорение времени' }).getByRole('radio', { name: '×300', exact: true }).click();
  const startButton = dialog.getByRole('button', { name: /^Записать / });
  if (releaseMap) {
    await expect(startButton).toBeDisabled();
    releaseMap();
  }
  await expect(startButton).toBeEnabled();
  await startButton.click();
  await expect(page.getByRole('button', { name: 'Остановить', exact: true })).toBeVisible();
  await expect(page.getByText(/Запись 0:01 из/)).toBeVisible();
}

test('F05. Запись возвращает часы при остановке и выборе аппарата', async ({ page }) => {
  let releaseMap!: () => void;
  const mapLoading = new Promise<void>((resolve) => { releaseMap = resolve; });
  await page.route('**/MapView-*.js', async (route) => {
    await mapLoading;
    await route.continue();
  });
  await page.goto('/?view=2d', { waitUntil: 'domcontentloaded' });
  await expect(heading(page, 'МКС')).toBeVisible();
  await page.getByRole('button', { name: 'Пауза', exact: true }).click();
  const speeds = page.getByRole('radiogroup', { name: 'Скорость симуляции' });
  const slow = speeds.getByRole('radio', { name: '×1', exact: true });
  try {
    await recordVideo(page, releaseMap);
  } finally {
    releaseMap();
  }
  await page.getByRole('button', { name: 'Остановить', exact: true }).click();
  await expect(page.getByText(/Видео готово/)).toBeVisible();
  await expect(slow).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('button', { name: 'Пуск', exact: true })).toBeVisible();

  await recordVideo(page);
  await choose(page, 'Хаббл');
  await expect(heading(page, 'Хаббл')).toBeVisible();
  await expect(page.getByText(/Видео готово/)).toBeVisible();
  await expect(slow).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('button', { name: 'Пуск', exact: true })).toBeVisible();

  await recordVideo(page);
  await choose(page, 'Восток-1');
  await expect(heading(page, 'Восток-1')).toBeVisible();
  await expect(speeds.getByRole('radio', { name: '×60', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('button', { name: 'Пауза', exact: true })).toBeVisible();
});

test.describe('Узкий сенсорный экран', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 568 } });

  test('A04, U02, U03. На ширине 320 доступны поиск, легенда и таблица', async ({ page }) => {
    await start(page);
    await expect(page).toHaveURL(/sat=25544/);
    const search = searchBox(page);
    expect(await search.evaluate((el: HTMLInputElement) => el.clientWidth)).toBeGreaterThan(58);
    await search.fill('25544');
    await expect(page.getByRole('option', { name: /МКС/ })).toBeVisible();
    await search.press('Escape');

    await page.getByRole('button', { name: 'Слои', exact: true }).click();
    const legend = page.getByRole('list', { name: 'Условные обозначения' });
    await expect(legend).toContainText('Солнце в зените');
    await legend.scrollIntoViewIfNeeded();
    await expect(legend).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Приблизить', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Отдалить', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Параметры спутника' }).click();
    await page.getByRole('button', { name: 'Выгрузка данных', exact: true }).click();
    const exportDialog = page.getByRole('dialog', { name: 'Выгрузка данных' });
    const preview = exportDialog.getByRole('region', { name: 'Образец выгрузки' });
    await preview.focus();
    await expect(preview).toBeFocused();
    await preview.press('ArrowRight');
    await expect.poll(() => preview.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await exportDialog.getByRole('radio', { name: 'JSON', exact: true }).click();
    await expect(exportDialog.getByRole('button', { name: 'Скопировать JSON' })).toBeVisible();
  });
});

test('F07. После сбоя загрузки глобуса можно вернуться к карте и повторить', async ({ page }) => {
  const globeModule = '**/GlobeView-*.js';
  const unavailable = (route: Route) => route.abort();
  await page.route(globeModule, unavailable);
  await start(page);
  await page.getByRole('tab', { name: 'Глобус', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Глобус не запустился' })).toBeVisible();
  await page.getByRole('button', { name: 'Открыть карту' }).click();
  await expect(page.getByRole('application', { name: /Карта с трассой/ })).toBeVisible();
  await page.unroute(globeModule, unavailable);
  await page.reload();
  await page.getByRole('tab', { name: 'Глобус', exact: true }).click();
  await expect(page.locator('section[aria-label="Трёхмерный вид"] canvas')).toBeVisible();
});

test('R01. Оба вида перестраиваются по пропорциям рабочей области', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 760 });
  await start(page);
  await page.getByRole('tab', { name: 'Оба вида' }).click();
  const map = page.locator('section[aria-label="Карта"]');
  const globe = page.locator('section[aria-label="Трёхмерный вид"]');
  const sideBySide = async () => {
    const [a, b] = await Promise.all([map.boundingBox(), globe.boundingBox()]);
    return a && b && Math.abs(a.y - b.y) < 1 && a.x > b.x;
  };
  await expect.poll(sideBySide).toBe(true);
  const camera = page.getByRole('radiogroup', { name: 'Камера', exact: true });
  await expect(camera).toBeVisible();
  for (const mode of await camera.getByRole('radio').all()) await mode.click({ trial: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(sideBySide).toBe(false);
  await expect.poll(async () => {
    const [a, b] = await Promise.all([map.boundingBox(), globe.boundingBox()]);
    return a && b && a.y > b.y && Math.abs(a.x - b.x) < 1;
  }).toBe(true);
});

test('P04. Неподвижная карта не запрашивает кадры и отзывается на ввод', async ({ page }) => {
  await page.addInitScript(() => {
    const original = window.requestAnimationFrame.bind(window);
    const probe = window as Window & { mapFrames: number };
    probe.mapFrames = 0;
    window.requestAnimationFrame = (callback) => original((now) => {
      probe.mapFrames++;
      callback(now);
    });
  });
  await start(page);
  await expect(heading(page, 'МКС')).toBeVisible();
  await page.getByRole('button', { name: 'Пауза', exact: true }).click();
  const frames = () => page.evaluate(() => (window as Window & { mapFrames: number }).mapFrames);
  await expect(async () => {
    const count = await frames();
    await page.waitForTimeout(300);
    expect(await frames()).toBe(count);
  }).toPass({ timeout: 5000 });

  const still = await frames();
  await page.getByRole('button', { name: 'Приблизить', exact: true }).click();
  await expect.poll(frames).toBeGreaterThan(still + 2);
  await page.waitForTimeout(350);
  const resumed = await frames();
  await page.getByRole('button', { name: 'Пуск', exact: true }).click();
  await expect.poll(frames).toBeGreaterThan(resumed + 4);
});

test.describe('Сенсорный экран', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 812 } });

  test('A05. Масштаб, сброс и источник доступны касанием', async ({ page }) => {
    await start(page);
    await expect(page).toHaveURL(/sat=25544/);
    await page.getByRole('button', { name: 'Пауза', exact: true }).tap();
    const canvas = page.locator('canvas');
    const capture = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
    const before = await capture();
    await page.getByRole('button', { name: 'Приблизить', exact: true }).tap();
    await expect.poll(capture).not.toBe(before);
    await page.waitForTimeout(300);
    const zoomed = await capture();
    await page.getByRole('button', { name: 'Отдалить', exact: true }).tap();
    await expect.poll(capture).not.toBe(zoomed);
    await page.getByRole('button', { name: 'Вся карта', exact: true }).tap();
    const source = page.getByRole('button', { name: /Источник данных/ });
    await source.tap();
    await expect(page.getByRole('banner').getByRole('status').filter({ hasText: 'Эпоха элементов' })).toBeVisible();
    await source.tap();
    await expect(source).toHaveAttribute('aria-expanded', 'false');
  });
});

test('Панель, избранное и выбор небесного тела', async ({ page }) => {
  await start(page);
  await expect(heading(page, 'МКС')).toBeVisible();
  const star = page.getByRole('button', { name: 'Избранное', exact: true });
  await star.click();
  await page.reload();
  await waitForMap(page);
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await searchBox(page).click();
  await expect(page.getByRole('option').first()).toContainText('МКС');
  await expect(page.getByRole('option', { name: /25544/ })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Все графики' }).click();
  await expect(page.getByRole('img', { name: /за виток/ })).toHaveCount(4);
  await page.getByText('Элементы орбиты', { exact: true }).click();
  await expect(page.getByText('NORAD', { exact: true })).toBeVisible();
  const toggle = page.getByRole('button', { name: 'Параметры спутника' });
  await toggle.click();
  await expect(heading(page, 'МКС')).toBeHidden();
  await toggle.click();
  const bodies = page.getByRole('radiogroup', { name: 'Центральное тело' });
  await expect(bodies.getByRole('radio')).toHaveCount(6);
  await bodies.getByRole('radio', { name: 'Земля' }).press('ArrowRight');
  await expect(bodies.getByRole('radio', { name: 'Луна' })).toBeChecked();
  await expect(heading(page, 'LRO')).toBeVisible();
  await expect(star).toHaveAttribute('aria-pressed', 'false');
});

test('Шкала меняет масштаб без сдвига времени и поддерживает шаг в минуту', async ({ page }) => {
  await start(page);
  await expect(heading(page, 'МКС')).toBeVisible();
  await page.getByRole('button', { name: 'Пауза', exact: true }).click();
  const slider = page.getByRole('slider', { name: 'Время симуляции' });
  const time = await slider.getAttribute('aria-valuetext');
  await page.getByLabel('Длина шкалы времени').selectOption('1');
  await expect(slider).toHaveAttribute('max', '3600000');
  await expect(slider).toHaveAttribute('aria-valuetext', time!);
  await slider.press('ArrowRight');
  await expect(slider).toHaveValue('1860000');
  await page.getByRole('button', { name: 'На минуту назад' }).click();
  await expect(slider).toHaveValue('1800000');
  await slider.hover();
  await page.mouse.wheel(0, 40);
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(1800000);
  await page.getByRole('button', { name: 'Вернуться к текущему времени' }).click();
  await expect(page.getByRole('button', { name: 'В реальном времени' })).toBeVisible();
});

test('Быстрый выбор, раскрытые параметры и масштаб по периоду спутника', async ({ page }) => {
  await start(page);
  const sidebar = page.getByRole('complementary');
  await expect(heading(page, 'МКС')).toBeVisible();
  await expect(sidebar.locator('time')).toContainText('UTC');
  await expect(page.getByRole('main').getByRole('tablist', { name: 'Вид' })).toBeVisible();
  await expect(sidebar.getByRole('button', { name: 'Параметры спутника' })).toBeVisible();
  const epoch = sidebar.getByRole('button', { name: 'к эпохе' });
  await expect(epoch).toBeVisible();
  await sidebar.getByText('Параметры движения', { exact: true }).click();
  await expect(epoch).toBeHidden();
  const slider = page.getByRole('slider', { name: 'Время симуляции' });
  const zoom = page.getByLabel('Длина шкалы времени');
  await expect(slider).toHaveAttribute('max', '172800000');
  await zoom.selectOption('rev-2');
  await expect.poll(async () => Number(await slider.getAttribute('max'))).toBeLessThan(4 * 3600000);
  await zoom.selectOption('1');
  await sidebar.getByRole('button', { name: 'Луна', exact: true }).click();
  await expect(heading(page, 'Луна')).toBeVisible();
  await expect(zoom).toHaveValue('rev-2');
  await expect.poll(async () => Number(await slider.getAttribute('max'))).toBeGreaterThan(50 * 86400000);
  await expect(epoch).toBeHidden();
  await sidebar.getByRole('button', { name: 'МКС', exact: true }).click();
  await expect(zoom).toHaveValue('48');
  await sidebar.getByText('Параметры движения', { exact: true }).click();
  await expect(epoch).toBeVisible();
});

test('Новогоднее оформление можно отключить и вернуть без смены спутника', async ({ page }) => {
  let surface = '';
  page.on('response', (response) => {
    if (response.ok() && response.url().includes('/textures/earth_day_')) surface = response.url();
  });
  await page.goto('/?sat=20580&view=2d');
  await waitForMap(page);
  await expect(heading(page, 'Хаббл')).toBeVisible();
  const views = page.getByRole('tablist', { name: 'Вид', exact: true });
  const snow = () => views.evaluate((el) => getComputedStyle(el, '::before').maskImage);
  const frost = () => views.evaluate((el) => getComputedStyle(el, '::after').maskImage);
  const settings = page.getByRole('button', { name: 'Настройки' });
  const toggle = page.getByRole('switch', { name: 'Новогоднее оформление' });
  await expect.poll(snow).toContain('url(');
  await expect.poll(frost).toContain('url(');
  await expect.poll(() => surface).toContain('earth_day_winter_2k');
  await settings.click();
  await expect(toggle).toBeChecked();
  await toggle.press('Space');
  await expect.poll(snow).toBe('none');
  await expect.poll(frost).toBe('none');
  await expect.poll(() => surface).toContain('earth_day_2k');
  await page.reload();
  await waitForMap(page);
  await settings.click();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await page.keyboard.press('Escape');
  await expect.poll(snow).toContain('url(');
  await expect.poll(frost).toContain('url(');
  await expect.poll(() => surface).toContain('earth_day_winter_2k');
  await expect(heading(page, 'Хаббл')).toBeVisible();
});

test('В поиске видны примеры и работает поиск HST даже без сети', async ({ page }) => {
  await start(page);
  const search = searchBox(page);
  await expect(search).toHaveAttribute('placeholder', /МКС, Метеор, HST, 25544/);
  await expect(page.getByText('Alt+/', { exact: true })).toBeVisible();
  await page.getByRole('main').focus();
  await page.keyboard.press('Backslash');
  await expect(search).toBeFocused();
  await page.keyboard.press('Escape');
  const toggle = page.getByRole('button', { name: 'Параметры спутника' });
  await toggle.click();
  await toggle.click();
  await page.keyboard.press('Alt+Slash');
  await page.keyboard.type('HST');
  await expect(search).toHaveValue('HST');
  await page.getByRole('option', { name: /Хаббл/ }).click();
  await expect(heading(page, 'Хаббл')).toBeVisible();
});

test.describe('Нижняя панель', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('Выбор планеты в компактном меню', async ({ page }) => {
    await start(page);
    await page.getByRole('button', { name: 'Центральное тело: Земля' }).tap();
    await expect(page.getByRole('menuitemradio')).toHaveCount(6);
    await page.getByRole('menuitemradio', { name: 'Марс' }).tap();
    await expect(page.getByRole('button', { name: 'Центральное тело: Марс' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Развернуть параметры' })).toContainText('MRO');
  });

  test('Открывается касанием, сворачивается ручкой и оставляет доступ к скорости', async ({ page }) => {
    await start(page);
    const summary = page.getByRole('button', { name: 'Развернуть параметры' });
    await expect(summary).toContainText('МКС');
    await summary.tap();
    await expect(heading(page, 'МКС')).toBeVisible();
    await page.getByRole('button', { name: 'Свернуть параметры' }).tap();
    await expect(summary).toBeVisible();
    await page.getByRole('combobox', { name: 'Скорость симуляции' }).selectOption('60');
    await expect(page.getByRole('combobox', { name: 'Скорость симуляции' })).toHaveValue('60');
  });
});

test('Глобус по умолчанию, развёртка в карту и обратная свёртка', async ({ page }) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const globe = page.getByRole('tab', { name: 'Глобус', exact: true });
  const map = page.getByRole('tab', { name: 'Карта', exact: true });
  await expect(globe).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-done="true"]')).toBeAttached({ timeout: 30_000 });
  const active = page.locator('[data-unfold]');
  for (const [tab, visible, hidden] of [[map, 'Карта', 'Трёхмерный вид'], [globe, 'Трёхмерный вид', 'Карта']] as const) {
    await tab.click();
    // Ловим кадр, когда обе панели смонтированы и поверхность рисует WebGL.
    await page.waitForFunction(() => {
      const pane = document.querySelector<HTMLElement>('[data-unfold] section[aria-label="Трёхмерный вид"]');
      return pane?.style.getPropertyValue('--globe-ui') === '0' && pane.style.getPropertyValue('--fold-opacity') === '1';
    }, undefined, { timeout: 6000 });
    await expect(active).toHaveCount(0);
    await expect(page.locator(`section[aria-label="${visible}"] canvas`)).toBeVisible();
    await expect(page.locator(`section[aria-label="${hidden}"]`)).toBeHidden();
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await map.click();
  await expect(active).toHaveCount(0);
  await expect(page.getByRole('application', { name: /Карта с трассой/ })).toBeVisible();
});
