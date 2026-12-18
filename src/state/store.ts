/**
 * Глобальное состояние приложения (zustand).
 *
 * Время симуляции меняется каждый кадр; компоненты, которым не нужна
 * частота 60 Гц (боковая панель, шкала), читают его через useThrottledSimTime.
 * Холсты 2D/3D берут значение напрямую из useAppStore.getState() в своём цикле отрисовки.
 */
import { create } from 'zustand';
import { persist, type PersistStorage } from 'zustand/middleware';
import { shallow } from 'zustand/shallow';
import type { SatelliteRecord } from '../data/celestrak';
import { loadByNorad } from '../data/celestrak';
import type { CustomSatellite } from '../data/custom';
import { customToRecord, isCustomId, isLegacyCustomId, isStoredCustom, newCustomId } from '../data/custom';
import type { TunePatch } from '../data/orbitTune';
import { shapeOf, tuneElements } from '../data/orbitTune';
import { historicFlight } from '../data/historicOrbiters';
import { archiveWindow, DEFAULT_SATELLITE, isOrbiterId, legacyBodyFor, loadOrbiter, ORBITERS } from '../data/orbiters';
import { POPULAR_SATELLITES } from '../data/popular';
import { isBodyId, type BodyId } from '../physics/bodies';
import type { PreparedOrbit } from '../physics/propagate';
import { prepareOrbit } from '../physics/propagate';
import { DISPLAY_ZONES, drawerSidebar, isViewMode, type DisplayZone, type ViewMode } from './displayPreferences';

export type { ViewMode } from './displayPreferences';
/** board — «Вид с борта»: камера на спутнике смотрит вниз, на подспутниковую точку. */
export type CameraMode = 'free' | 'follow' | 'earth' | 'board';
export type Quality = 'standard' | 'ultra';

export interface Layers {
  imagery: boolean;
  night: boolean;
  borders: boolean;
  grid: boolean;
  cities: boolean;
  /** 3D: оси, экватор, линия узлов, апсиды */
  helpers: boolean;
  clouds: boolean;
  /** Венера: плотный облачный слой вместо радиолокационной карты поверхности */
  venusClouds: boolean;
  /** Регионы Луны и Марса (названия IAU, справочник USGS) */
  regions: boolean;
}

export const SPEEDS = [1, 10, 60, 300, 1000, 5000] as const;

/** Место для поиска пролётов: город (name) или точка, выбранная на карте (name = null). Градусы. */
export interface PassTarget {
  name: string | null;
  lat: number;
  lon: number;
}

/** Расстояния для поиска пролётов, км: у Луны и Марса тела меньше — и круги меньше. */
export const PASS_RADIUS_OPTIONS: Record<BodyId, number[]> = {
  earth: [250, 500, 1000, 2000],
  moon: [50, 100, 250, 500],
  mars: [100, 250, 500, 1000],
  venus: [250, 500, 1000, 2000],
  saturn: [1000, 2500, 5000, 10000],
  mercury: [100, 250, 500, 1000],
};
const DEFAULT_PASS_RADIUS: Record<BodyId, number> = { earth: 1000, moon: 250, mars: 500, venus: 1000, saturn: 5000, mercury: 500 };
/** Насколько вперёд искать пролёты, сутки. */
export const PASS_DAYS_OPTIONS = [1, 3, 7] as const;

/** Место поиска пролётов на теле; null — точка не поставлена и функция выключена. */
export function passTargetOf(s: { passTargets: Partial<Record<BodyId, PassTarget>> }, body: BodyId): PassTarget | null {
  return s.passTargets[body] ?? null;
}

export function passRadiusOf(s: { passRadius: Partial<Record<BodyId, number>> }, body: BodyId): number {
  const r = s.passRadius[body];
  return r && PASS_RADIUS_OPTIONS[body].includes(r) ? r : DEFAULT_PASS_RADIUS[body];
}

interface Favorite {
  body: BodyId;
  id: number;
  title: string;
}

interface AppState {
  favorites: Favorite[];
  toggleFavorite: (item: Favorite) => void;
  /** Центральное тело: Земля, Луна или Марс. */
  body: BodyId;
  record: SatelliteRecord | null;
  orbit: PreparedOrbit | null;
  loading: boolean;
  error: string | null;
  pendingName: string | null;
  /** Номер NORAD, загрузка которого идёт сейчас (для подсветки кнопки). */
  pendingNorad: number | null;
  /** Последний запрошенный номер NORAD (для повтора и восстановления при следующем запуске). */
  lastNorad: number | null;
  lastBody: BodyId;
  /** На узком экране панель открывается поверх карты. */
  sidebarOpen: boolean;
  tourOpen: boolean;
  setTourOpen: (open: boolean) => void;
  /** Окно «Выгрузка данных». */
  exportOpen: boolean;
  /** Режим показа: шапка и панели скрыты, на весь экран только карта или глобус. Не запоминается. */
  presenting: boolean;

  /**
   * Пролёты над точкой: место (ставится щелчком по карте, по умолчанию нет — сайт прежде всего для трасс),
   * расстояние и интервал поиска. Расстояние и интервал сохраняются в браузере, место — нет.
   */
  passTargets: Partial<Record<BodyId, PassTarget>>;
  passRadius: Partial<Record<BodyId, number>>;
  passDays: number;
  setPassTarget: (t: PassTarget) => void;
  /** Убрать точку — функция выключается. */
  clearPassTarget: () => void;
  setPassRadius: (km: number) => void;
  setPassDays: (days: number) => void;

  simTime: number;
  playing: boolean;
  speed: number;
  recordingClock: { speed: number; playing: boolean } | null;
  startRecordingClock: (speed: number) => void;
  endRecordingClock: () => void;
  /**
   * Опорная точка часов: t_sim = anchorSim + (t_реальное − anchorReal)·скорость.
   * Время не «отстаёт», даже если кадры пропускаются (свёрнутая вкладка, тяжёлая сцена).
   */
  anchorSim: number;
  anchorReal: number;
  /**
   * Исторический полёт (Восток-1): момент, на котором часы сами встают на паузу, — пролёт над местом посадки.
   * null — у выбранного спутника такого момента нет.
   */
  flightEnd: number | null;

  view: ViewMode;
  startupView: ViewMode;
  displayZone: DisplayZone;
  winterTheme: boolean;
  camera: CameraMode;
  quality: Quality;
  layers: Layers;
  revsBack: number;
  revsForward: number;

  /** Свои спутники (сохраняются в браузере). */
  customSats: CustomSatellite[];
  /** Создать свой спутник и сразу выбрать его. */
  addCustom: (c: Omit<CustomSatellite, 'id' | 'epochMs'>) => void;
  removeCustom: (id: number) => void;
  /** Загрузка спутника по телу и номеру; без тела действует формат старых ссылок. */
  loadNorad: (id: number, body?: BodyId) => Promise<void>;
  /** Переход к другому телу — с его спутником по умолчанию. */
  selectBody: (body: BodyId) => void;
  setRecord: (rec: SatelliteRecord) => void;
  /**
   * Орбита своего спутника до изменения ползунками «Изменить орбиту» (null — орбиту не меняли)
   * и его прежние параметры: изменения сохраняются в самом спутнике.
   */
  tuneBase: { record: SatelliteRecord; custom?: CustomSatellite } | null;
  /** Изменить высоту перицентра, эксцентриситет или наклонение своего спутника (настоящие не меняются). */
  tuneOrbit: (patch: TunePatch) => void;
  /** Вернуть орбиту, какой она была до изменений. */
  resetTune: () => void;
  setSimTime: (t: number) => void;
  /** Пересчёт времени симуляции по реальным часам (вызывается каждый кадр). */
  tick: (realNowMs: number) => void;
  setPlaying: (p: boolean) => void;
  setSpeed: (s: number) => void;
  resetToNow: () => void;
  setView: (v: ViewMode) => void;
  setStartupView: (v: ViewMode) => void;
  setDisplayZone: (zone: DisplayZone) => void;
  setWinterTheme: (on: boolean) => void;
  resetDisplayPreferences: () => void;
  setCamera: (c: CameraMode) => void;
  setQuality: (q: Quality) => void;
  toggleLayer: (k: keyof Layers) => void;
  setVenusClouds: (on: boolean) => void;
  setRevs: (back: number, forward: number) => void;
  setSidebarOpen: (open: boolean) => void;
  setExportOpen: (open: boolean) => void;
  setPresenting: (on: boolean) => void;
  stepTime: (deltaMs: number) => void;
}

let loadSeq = 0;

/** Скорость, с которой показывается исторический полёт: 108 минут Гагарина — за неполные две минуты. */
export const FLIGHT_SPEED = 60;

/**
 * Часы при смене спутника. Исторический полёт с Байконура начинается с момента старта и идёт ×60;
 * после него, при выборе любого другого спутника, часы возвращаются к текущему времени.
 */
export function clockOnSelect(prevId: number | null | undefined, nextId: number, realNow: number, wallNow: number) {
  const flight = historicFlight(nextId);
  if (flight) return { simTime: flight.startMs, anchorSim: flight.startMs, anchorReal: realNow, speed: FLIGHT_SPEED, playing: true, flightEnd: flight.endMs };
  if (prevId != null && historicFlight(prevId)) return { simTime: wallNow, anchorSim: wallNow, anchorReal: realNow, speed: 1, playing: true, flightEnd: null };
  return { flightEnd: null };
}

function restoredClock(state: AppState) {
  return state.recordingClock && {
    ...state.recordingClock,
    recordingClock: null,
    anchorSim: state.simTime,
    anchorReal: performance.now(),
  };
}

function clockForRecord(prev: SatelliteRecord | null, next: SatelliteRecord) {
  const realNow = performance.now();
  const { body, noradId, epochMs } = next.elements;
  const window = archiveWindow(body, noradId);
  if (window) {
    return { simTime: epochMs, anchorSim: epochMs, anchorReal: realNow, speed: window.speed, playing: false, flightEnd: null };
  }
  if (archiveWindow(prev?.elements.body, prev?.elements.noradId) && !historicFlight(noradId)) {
    const now = Date.now();
    return { simTime: now, anchorSim: now, anchorReal: realNow, speed: 1, playing: true, flightEnd: null };
  }
  return clockOnSelect(prev?.elements.noradId, noradId, realNow, Date.now());
}

const selectedWindow = ({ record }: Pick<AppState, 'record'>) => archiveWindow(record?.elements.body, record?.elements.noradId);
const selectedFlight = ({ record }: Pick<AppState, 'record'>) => historicFlight(record?.elements.noradId ?? 0);

function timeOnPlay(state: AppState, playing: boolean): number {
  const archive = selectedWindow(state);
  return playing && !state.playing && archive && state.simTime >= archive.endMs ? archive.startMs : state.simTime;
}

const defaultDisplay = {
  startupView: '3d',
  displayZone: 'MSK',
  winterTheme: true,
  camera: 'free',
  quality: 'standard',
  layers: {
    imagery: true,
    night: true,
    borders: true,
    grid: true,
    cities: true,
    helpers: false,
    clouds: true,
    venusClouds: false,
    regions: true,
  },
  revsBack: 1,
  revsForward: 2,
} satisfies Pick<AppState, 'startupView' | 'displayZone' | 'winterTheme' | 'camera' | 'quality' | 'layers' | 'revsBack' | 'revsForward'>;

const preferences = (s: AppState) => ({
  startupView: s.startupView,
  displayZone: s.displayZone,
  winterTheme: s.winterTheme,
  camera: s.camera === 'board' ? 'free' as const : s.camera,
  quality: s.quality,
  layers: s.layers,
  revsBack: s.revsBack,
  revsForward: s.revsForward,
  customSats: s.customSats,
  favorites: s.favorites,
  passRadius: s.passRadius,
  passDays: s.passDays,
});

/** Часы обновляются каждый кадр, а настройки сохраняются только при изменении. */
type Preferences = ReturnType<typeof preferences>;
let lastSaved: Preferences | undefined;
const preferenceStorage: PersistStorage<Preferences> = {
  getItem(name) {
    try {
      const saved = localStorage.getItem(name);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  },
  setItem(name, value) {
    if (shallow(lastSaved, value.state)) return;
    lastSaved = value.state;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(name, JSON.stringify(value));
    } catch {
      // Если браузер запретил запись, приложение продолжает работать с настройками в памяти.
    }
  },
  removeItem(name) {
    lastSaved = undefined;
    try {
      localStorage.removeItem(name);
    } catch {
      // Хранилище может быть недоступно.
    }
  },
};

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
  body: 'earth',
  record: null,
  orbit: null,
  loading: false,
  error: null,
  pendingNorad: null,
  pendingName: null,
  lastNorad: null,
  lastBody: 'earth',
  favorites: [],
  toggleFavorite: (item) => set(({ favorites }) => {
    const rest = favorites.filter((f) => f.body !== item.body || f.id !== item.id);
    return { favorites: rest.length === favorites.length ? [...rest, item] : rest };
  }),
  sidebarOpen: !drawerSidebar(),
  tourOpen: true,
  setTourOpen: (tourOpen) => set({ tourOpen }),
  exportOpen: false,
  presenting: false,
  passTargets: {},
  passRadius: {},
  passDays: 3,
  setPassTarget: (t) => set((s) => ({ passTargets: { ...s.passTargets, [s.body]: t } })),
  clearPassTarget: () =>
    set((s) => {
      const next = { ...s.passTargets };
      delete next[s.body];
      return { passTargets: next };
    }),
  setPassRadius: (km) => set((s) => ({ passRadius: { ...s.passRadius, [s.body]: km } })),
  setPassDays: (days) => set({ passDays: days }),

  simTime: Date.now(),
  playing: true,
  speed: 1,
  recordingClock: null,
  startRecordingClock: (speed) => {
    const state = get();
    const simTime = timeOnPlay(state, true);
    set({ recordingClock: { speed: state.speed, playing: state.playing }, speed, playing: true, simTime, anchorSim: simTime, anchorReal: performance.now() });
  },
  endRecordingClock: () => {
    const clock = restoredClock(get());
    if (clock) set(clock);
  },
  anchorSim: Date.now(),
  anchorReal: performance.now(),
  flightEnd: null,

  view: defaultDisplay.startupView,
  ...defaultDisplay,
  customSats: [],
  tuneBase: null,

  addCustom: (c) => {
    let id = newCustomId();
    while (get().customSats.some((x) => x.id === id)) id = newCustomId();
    const sat: CustomSatellite = { ...c, id, epochMs: Date.now() };
    set({ customSats: [...get().customSats, sat] });
    get().setRecord(customToRecord(sat));
  },
  removeCustom: (id) => {
    const s = get();
    set({ customSats: s.customSats.filter((x) => x.id !== id) });
    // Удалили выбранный — переходим к спутнику тела по умолчанию
    if (s.record?.elements.noradId === id) void s.loadNorad(DEFAULT_SATELLITE[s.body], s.body);
  },

  loadNorad: async (id, body = legacyBodyFor(id)) => {
    const seq = ++loadSeq;
    if (isCustomId(id)) {
      const c = get().customSats.find((x) => x.id === id && x.body === body);
      if (c) return get().setRecord(customToRecord(c));
      set({ loading: false, pendingNorad: null, pendingName: 'Своя орбита', lastNorad: id, lastBody: body,
        ...(!get().record && { body }), error: 'Эта орбита сохранена в другом браузере, удалена или создана со старым адресом. Откройте сохранённую орбиту в панели «Параметры спутника».' });
      return;
    }
    const name = ORBITERS.find((o) => o.body === body && o.naifId === id)?.title
      ?? (body === 'earth' ? POPULAR_SATELLITES.find((o) => o.noradId === id)?.title : undefined)
      ?? `Спутник ${id}`;
    set({ loading: true, error: null, pendingNorad: id, pendingName: name, lastNorad: id, lastBody: body, ...(!get().record && { body }) });
    let selected: SatelliteRecord | undefined;
    const show = (rec: SatelliteRecord) => {
      if (seq !== loadSeq || rec === selected) return;
      const orbit = prepareOrbit(rec.elements);
      if (selected) {
        if (get().record !== selected) return;
        set({ record: rec, orbit });
      } else {
        const state = get();
        const clock = clockForRecord(state.record, rec);
        set({ ...restoredClock(state), ...clock, record: rec, body: rec.elements.body ?? 'earth', orbit, loading: false, pendingNorad: null, tuneBase: null });
      }
      selected = rec;
    };
    try {
      const orbiter = isOrbiterId(body, id);
      if (!orbiter && (body !== 'earth' || id < 0)) {
        throw new Error(`Спутник ${id} не найден в каталоге выбранного тела`);
      }
      show(orbiter ? await loadOrbiter(body, id) : await loadByNorad(id, {}, show));
    } catch (e) {
      if (seq !== loadSeq || selected) return;
      const message = e instanceof TypeError ? 'Источник элементов недоступен. Проверьте подключение к интернету.' :
        e instanceof Error ? e.message : 'Не удалось получить элементы орбиты.';
      set({ loading: false, pendingNorad: null, error: message });
    }
  },
  setRecord: (rec) => {
    loadSeq++;
    const state = get();
    const clock = clockForRecord(state.record, rec);
    const body = rec.elements.body ?? 'earth';
    set({ ...restoredClock(state), ...clock, record: rec, body, orbit: prepareOrbit(rec.elements), loading: false, error: null, pendingNorad: null, pendingName: null, lastNorad: rec.elements.noradId, lastBody: body, tuneBase: null });
  },
  tuneOrbit: (patch) => {
    const s = get();
    if (!s.record) return;
    const id = s.record.elements.noradId;
    // Менять можно только свои спутники: орбиты настоящих аппаратов не подменяем
    const custom = isCustomId(id) ? s.customSats.find((x) => x.id === id) : undefined;
    if (!custom) return;
    const tuneBase = s.tuneBase ?? { record: s.record, custom };
    let elements = tuneElements(s.record.elements, patch);
    // Повторяющаяся трасса держится, пока период тот же, что при создании (меняли только наклонение)
    const base = tuneBase.custom;
    const repeat = base?.repeat && Math.abs(elements.meanMotion / tuneBase.record.elements.meanMotion - 1) < 1e-9 ? base.repeat : undefined;
    elements = { ...elements, repeatRevs: repeat?.n };
    const record = { ...s.record, elements };
    loadSeq++; // загрузка другого спутника, начатая раньше, уже не нужна
    // Свой спутник запоминает новую орбиту (одним обновлением — без лишней перерисовки)
    const sh = shapeOf(elements);
    const hPeri = Math.max(1, sh.hPeri);
    const next = { ...custom, hPeri, hApo: Math.max(hPeri, Math.min(1_000_000, sh.hApo)), inclinationDeg: elements.inclinationDeg, repeat };
    const customSats = s.customSats.map((x) => (x.id === id ? next : x));
    set({ ...restoredClock(s), record, orbit: prepareOrbit(elements), tuneBase, customSats, loading: false, pendingNorad: null, pendingName: null, error: null });
  },
  resetTune: () => {
    const { tuneBase, customSats } = get();
    if (!tuneBase) return;
    const c = tuneBase.custom;
    if (c) set({ customSats: customSats.map((x) => (x.id === c.id ? c : x)) });
    get().setRecord(tuneBase.record);
  },

  setSimTime: (t) => {
    const state = get();
    const window = selectedWindow(state);
    const start = window?.startMs ?? selectedFlight(state)?.startMs ?? -Infinity;
    const time = Math.min(window?.endMs ?? Infinity, Math.max(start, t));
    set({ simTime: time, anchorSim: time, anchorReal: performance.now() });
  },
  tick: (realNow) => {
    const { playing, speed, anchorSim, anchorReal, simTime, flightEnd } = get();
    if (!playing || realNow < anchorReal) return;
    const t = anchorSim + (realNow - anchorReal) * speed;
    if (t <= simTime) return;
    const window = selectedWindow(get());
    if (window && t >= window.endMs) {
      set({ simTime: window.endMs, anchorSim: window.endMs, anchorReal: realNow, playing: false });
      return;
    }
    // Исторический полёт: часы встают на паузу над местом посадки (один раз — дальше можно пустить снова)
    if (flightEnd !== null && simTime < flightEnd && t >= flightEnd) {
      set({ simTime: flightEnd, anchorSim: flightEnd, anchorReal: realNow, playing: false });
      return;
    }
    set({ simTime: t });
  },
  setPlaying: (p) => set((s) => {
    const time = timeOnPlay(s, p);
    return { playing: p, simTime: time, anchorSim: time, anchorReal: performance.now() };
  }),
  setSpeed: (v) => set((s) => ({ speed: v, anchorSim: s.simTime, anchorReal: performance.now() })),
  resetToNow: () => {
    const state = get();
    const start = selectedWindow(state)?.startMs ?? selectedFlight(state)?.startMs;
    if (start !== undefined) {
      set({ simTime: start, anchorSim: start, anchorReal: performance.now(), playing: false });
      return;
    }
    const now = Date.now();
    set({ simTime: now, anchorSim: now, anchorReal: performance.now(), speed: 1, playing: true });
  },

  setView: (v) => set({ view: v }),
  setStartupView: (v) => set({ startupView: v }),
  setDisplayZone: (zone) => set({ displayZone: zone }),
  setWinterTheme: (winterTheme) => set({ winterTheme }),
  resetDisplayPreferences: () => set(defaultDisplay),
  setCamera: (c) => set({ camera: c }),
  setQuality: (q) => set({ quality: q }),
  toggleLayer: (k) => {
    if (k === 'venusClouds') {
      const { layers, setVenusClouds } = get();
      setVenusClouds(!(layers.venusClouds && layers.imagery));
      return;
    }
    set((s) => ({ layers: { ...s.layers, [k]: !s.layers[k] } }));
  },
  setVenusClouds: (on) =>
    set((s) => (s.layers.venusClouds === on && s.layers.imagery ? s : { layers: { ...s.layers, venusClouds: on, imagery: true } })),
  setRevs: (back, forward) => set({ revsBack: back, revsForward: forward }),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  setExportOpen: (open) => set({ exportOpen: open }),
  // В показе выдвижная панель и окна закрыты: на экране только вид
  setPresenting: (on) => set(on
    ? { presenting: true, exportOpen: false, ...(drawerSidebar() && { sidebarOpen: false }) }
    : { presenting: false }),
  selectBody: (body) => {
    if (get().body === body && (get().record || get().loading)) return;
    const current = get();
    const prevId = current.record?.elements.noradId;
    const now = Date.now();
    const clock = selectedWindow(current) || (prevId !== undefined && historicFlight(prevId))
      ? { simTime: now, anchorSim: now, anchorReal: performance.now(), speed: 1, playing: true, flightEnd: null }
      : {};
    set({ ...restoredClock(current), ...clock, body, record: null, orbit: null, ...(body === 'saturn' && { view: '3d' as const, camera: 'free' as const }) });
    void get().loadNorad(DEFAULT_SATELLITE[body], body);
  },
  stepTime: (deltaMs) => {
    get().setSimTime(get().simTime + deltaMs);
  },
    }),
    {
      // Настройки интерфейса запоминаются в браузере; данные спутника — нет (они в кэше CelesTrak)
      name: 'kepler:prefs',
      version: 3,
      // v2: вид и последний спутник больше не запоминаются
      // v3: новые слои по умолчанию (вспомогательная геометрия выключена) — сохранённые слои сбрасываются
      migrate: (persisted, version) => {
        const p = persisted as Preferences | null;
        return (version < 3 ? { ...p, layers: undefined } : p) as Preferences;
      },
      storage: preferenceStorage,
      partialize: preferences,
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AppState>;
        // Берём только существующие слои: у старых версий был слой эталона SGP4
        const saved = (p.layers ?? {}) as Partial<Layers>;
        const layers = { ...current.layers };
        // «День и ночь» при каждом запуске включены — сохранённое выключение не восстанавливается
        for (const k of Object.keys(layers) as (keyof Layers)[]) if (k !== 'night' && typeof saved[k] === 'boolean') layers[k] = saved[k];
        // Место пролётов не восстанавливается (его сохраняла прошлая версия): при запуске — только трассы
        // Свои спутники — только целые записи (испорченная запись в хранилище не должна ронять панель)
        const customSats = Array.isArray(p.customSats)
          ? p.customSats.filter(isStoredCustom).map((sat) => isLegacyCustomId(sat.id) ? { ...sat, id: newCustomId() } : sat)
          : [];
        const passRadius = Object.fromEntries(
          Object.entries(PASS_RADIUS_OPTIONS)
            .flatMap(([body, options]) => {
              const value = p.passRadius?.[body as BodyId];
              return value !== undefined && options.includes(value) ? [[body, value]] : [];
            }),
        );
        const count = (v: number | undefined, min: number, max: number, fallback: number) =>
          typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback;
        return {
          ...current,
          // При первом запуске приложение само сохраняет настройки. Их наличие
          // отличает повторный вход, даже если обучение прервали перезагрузкой.
          tourOpen: persisted == null,
          startupView: isViewMode(p.startupView) ? p.startupView : current.startupView,
          displayZone: DISPLAY_ZONES.find((zone) => zone === p.displayZone) ?? current.displayZone,
          winterTheme: typeof p.winterTheme === 'boolean' ? p.winterTheme : current.winterTheme,
          camera: p.camera === 'free' || p.camera === 'follow' || p.camera === 'earth' ? p.camera : current.camera,
          quality: p.quality === 'ultra' ? 'ultra' : current.quality,
          layers,
          customSats,
          favorites: Array.isArray(p.favorites) ? p.favorites.filter((f) =>
            f && isBodyId(f.body) && Number.isSafeInteger(f.id) && typeof f.title === 'string') : [],
          passRadius,
          passDays: PASS_DAYS_OPTIONS.some((days) => days === p.passDays) ? p.passDays! : current.passDays,
          revsBack: count(p.revsBack, 0, 5, current.revsBack),
          revsForward: count(p.revsForward, 1, 8, current.revsForward),
        };
      },
    },
  ),
);

// Доступ к состоянию из консоли браузера при разработке (для проверки и отладки)
if (import.meta.env.DEV) (globalThis as Record<string, unknown>).__kepler = useAppStore;
