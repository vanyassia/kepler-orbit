import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initialView, markTourShown, shouldShowTour } from '../displayPreferences';
import { useAppStore } from '../store';

const storage = vi.hoisted(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  return values;
});

const KEY = 'kepler:prefs';

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  storage.clear();
});

describe('Вид при открытии', () => {
  it('при первом входе открывает глобус с обучением', () => {
    expect(useAppStore.getState()).toMatchObject({ startupView: '3d', view: '3d', tourOpen: true });
  });

  it('один раз показывает новую версию обучения независимо от сохранённых настроек', () => {
    useAppStore.getState().setDisplayZone('UTC');
    const saved = storage.get(KEY);
    storage.set('kepler:tour', '0');
    expect(shouldShowTour()).toBe(true);
    markTourShown();
    expect(shouldShowTour()).toBe(false);
    expect(storage.get(KEY)).toBe(saved);
    useAppStore.getState().resetDisplayPreferences();
    expect(shouldShowTour()).toBe(false);
  });

  it('предпочитает вид из ссылки, иначе берёт настройку пользователя', () => {
    expect(initialView('3d', 'earth', 'split')).toBe('3d');
    expect(initialView(null, 'earth', 'split')).toBe('split');
    expect(initialView('unknown', 'moon', '3d')).toBe('3d');
  });

  it('открывает Сатурн на глобусе, если в ссылке нет вида', () => {
    expect(initialView(null, 'saturn', '2d')).toBe('3d');
    expect(initialView('2d', 'saturn', '3d')).toBe('2d');
  });
});

describe('Настройки отображения', () => {
  it('восстанавливает стартовый вид и пояс из браузера', async () => {
    const { setStartupView, setDisplayZone } = useAppStore.getState();
    setStartupView('split');
    setDisplayZone('local');
    const saved = storage.get(KEY)!;
    useAppStore.setState(useAppStore.getInitialState(), true);
    storage.set(KEY, saved);

    await useAppStore.persist.rehydrate();
    expect(useAppStore.getState()).toMatchObject({ startupView: 'split', displayZone: 'local', view: '3d' });
  });

  it('запоминает отключение новогоднего оформления и возвращает его при сбросе', async () => {
    useAppStore.getState().setWinterTheme(false);
    const saved = storage.get(KEY)!;
    useAppStore.setState(useAppStore.getInitialState(), true);
    storage.set(KEY, saved);

    await useAppStore.persist.rehydrate();
    expect(useAppStore.getState().winterTheme).toBe(false);
    useAppStore.getState().resetDisplayPreferences();
    expect(useAppStore.getState().winterTheme).toBe(true);
  });

  it.each([{}, { startupView: 'unknown', displayZone: 'GMT', winterTheme: 'false' }])('читает прежние и ошибочные настройки', async (display) => {
    storage.set(KEY, JSON.stringify({ version: 4, state: { ...display, layers: { cities: false }, revsForward: 5 } }));

    await useAppStore.persist.rehydrate();
    expect(useAppStore.getState()).toMatchObject({ startupView: '3d', displayZone: 'MSK', winterTheme: true, layers: { cities: false }, revsForward: 5, tourOpen: true });
  });

  it.each([1, 2, 3])('сбрасывает настройки версии %i, включая поиск пролётов, один раз', async (version) => {
    storage.set(KEY, JSON.stringify({ version, state: {
      startupView: 'split', displayZone: 'UTC', winterTheme: false, camera: 'follow', quality: 'ultra',
      layers: { grid: false }, passDays: 7, passRadius: { earth: 500 }, revsBack: 4, revsForward: 6,
    } }));
    await useAppStore.persist.rehydrate();
    const saved = JSON.parse(storage.get(KEY)!);
    expect(saved.version).toBe(4);
    expect(saved.state).toMatchObject({
      startupView: '3d', displayZone: 'MSK', winterTheme: true, camera: 'free', quality: 'standard',
      layers: useAppStore.getInitialState().layers, passDays: 3, revsBack: 1, revsForward: 2,
    });
    expect(saved.state.passRadius).toEqual({});
    useAppStore.getState().setPassDays(7);
    await useAppStore.persist.rehydrate();
    expect(useAppStore.getState().passDays).toBe(7);
  });

  it('сбрасывает отображение и сохраняет свой спутник, его орбиту и поиск пролётов', () => {
    const defaults = useAppStore.getInitialState();
    const actions = useAppStore.getState();
    actions.addCustom({
      name: 'Свой спутник', body: 'earth', hPeri: 400, hApo: 420,
      inclinationDeg: 51, raanDeg: 0, argPerigeeDeg: 0, meanAnomalyDeg: 0,
    });
    actions.setStartupView('2d');
    actions.setDisplayZone('UTC');
    actions.setCamera('board');
    actions.setQuality('ultra');
    actions.toggleLayer('grid');
    actions.setRevs(3, 4);
    actions.setPassDays(7);
    const before = useAppStore.getState();

    actions.resetDisplayPreferences();
    const after = useAppStore.getState();
    expect(after).toMatchObject({ startupView: '3d', displayZone: 'MSK', camera: 'free', quality: 'standard', layers: defaults.layers, revsBack: 1, revsForward: 2, passDays: 7 });
    expect(after.customSats).toBe(before.customSats);
    expect(after.orbit).toBe(before.orbit);
    expect(JSON.parse(storage.get(KEY)!).state.customSats).toEqual(before.customSats);
  });
});
