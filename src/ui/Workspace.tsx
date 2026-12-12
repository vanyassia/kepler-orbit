import { Cloud, Columns2, Globe2, Map, Mountain, RotateCw, Satellite, SatelliteDish } from 'lucide-react';
import { lazy, Suspense, useDeferredValue, useRef, ViewTransition } from 'react';
import { isCustomId } from '../data/custom';
import { satelliteTitle } from './satelliteTitle';
import { DEFAULT_SATELLITE } from '../data/orbiters';
import type { ViewMode } from '../state/store';
import { useAppStore } from '../state/store';
import { ErrorBoundary } from './ErrorBoundary';
import { RecordingChip } from './RecordingChip';
import noSignalArt from './illustrations/no-signal.webp';
import viewFailedArt from './illustrations/view-failed.webp';
import styles from './Workspace.module.css';
import { rovingKeyDown, rovingTabIndex } from './roving';

const GlobeView = lazy(() => import('../views/globe3d/GlobeView').catch((error: unknown) => {
  console.warn('Не удалось загрузить глобус:', error);
  return { default: GlobeLoadFailed };
}));
const MapView = lazy(() => import('../views/map2d/MapView'));

const VIEWS: { id: ViewMode; label: string; icon: typeof Map }[] = [
  { id: 'split', label: 'Оба вида', icon: Columns2 },
  { id: '3d', label: 'Глобус', icon: Globe2 },
  { id: '2d', label: 'Карта', icon: Map },
];
const VIEW_IDS = VIEWS.map((v) => v.id);

type VenusLayerMode = 'surface' | 'clouds';
const VENUS_MODES: { id: VenusLayerMode; label: string; hint: string; icon: typeof Cloud }[] = [
  { id: 'surface', label: 'Поверхность', hint: 'Радиолокационная карта поверхности Венеры (Magellan)', icon: Mountain },
  { id: 'clouds', label: 'Облака', hint: 'Плотный облачный слой Венеры (супервращение за ~4 суток)', icon: Cloud },
];
const VENUS_MODE_IDS = VENUS_MODES.map((m) => m.id);

/**
 * Область визуализации: 3D-глобус и/или 2D-карта.
 *
 * Смена вида анимируется переходом (View Transition): оставшаяся панель плавно меняет размер,
 * впервые добавленная проявляется. Состояние лежит в zustand, а его обновления React
 * выполняет синхронно, поэтому панели читают отложенное значение (useDeferredValue) —
 * именно оно запускает переход. Кнопки переключателя показывают выбор сразу.
 */
export function Workspace() {
  const view = useAppStore((s) => s.view);
  const shownView = useDeferredValue(view);
  const setView = useAppStore((s) => s.setView);
  const hasRecord = useAppStore((s) => !!s.record);
  const error = useAppStore((s) => s.error);
  const loading = useAppStore((s) => s.loading);

  // Открытая однажды панель остаётся в документе и только скрывается: заново создавать глобус и карту —
  // это снова загружать снимки в видеокарту, заметная остановка при каждом переключении вида
  const opened = useRef({ globe: false, map: false });
  opened.current.globe ||= shownView !== '2d';
  opened.current.map ||= shownView !== '3d';
  const { globe: globeOpened, map: mapOpened } = opened.current;

  return (
    <div className={styles.workspace} data-view={shownView}>
      <div
        className={styles.switcher}
        data-snow=""
        data-chrome=""
        role="tablist"
        aria-label="Вид"
        style={{ viewTransitionName: 'view-switcher' }}
        onKeyDown={(e) => rovingKeyDown(e, VIEW_IDS, view, setView)}
      >
        {VIEWS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-label={label}
            aria-selected={view === id}
            tabIndex={rovingTabIndex(view === id)}
            className={styles.tab}
            onClick={() => setView(id)}
          >
            <Icon size={15} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <VenusSurfaceSwitch />
      {!hasRecord && (error || loading) && <EmptyState error={error} />}
      {hasRecord && error && <SelectionError message={error} />}
      <RecordingChip />
      {globeOpened && (
        <ViewTransition key="globe" enter="pane-in" update="pane-move" default="none">
          <section className={styles.pane} aria-label="Трёхмерный вид" hidden={shownView === '2d'}>
            <ErrorBoundary fallback={<GlobeLoadFailed />}>
              <Suspense fallback={<div className={styles.loading}>Загрузка глобуса…</div>}>
                {/* Глобус проявляется, когда загрузился его код; надпись загрузки исчезает сразу */}
                <ViewTransition enter="fade-in" default="none">
                  <GlobeView />
                </ViewTransition>
              </Suspense>
            </ErrorBoundary>
          </section>
        </ViewTransition>
      )}
      {mapOpened && (
        <ViewTransition key="map" enter="pane-in" update="pane-move" default="none">
          <section className={styles.pane} aria-label="Карта" hidden={shownView === '3d'}>
            <ErrorBoundary fallback={<ViewFailed title="Карта не загрузилась" hint="Страница устарела после обновления сайта или пропала связь." />}>
              <Suspense fallback={<div className={styles.loading}>Загрузка карты…</div>}>
                <MapView />
              </Suspense>
            </ErrorBoundary>
          </section>
        </ViewTransition>
      )}
    </div>
  );
}

/** Переключатель вида Венеры: радиолокационная поверхность Magellan или плотный облачный покров. */
function VenusSurfaceSwitch() {
  const body = useAppStore((s) => s.body);
  const venusClouds = useAppStore((s) => s.layers.venusClouds && s.layers.imagery);
  const setVenusClouds = useAppStore((s) => s.setVenusClouds);
  if (body !== 'venus') return null;
  const current: VenusLayerMode = venusClouds ? 'clouds' : 'surface';
  const select = (mode: VenusLayerMode) => setVenusClouds(mode === 'clouds');
  return (
    <div
      className={styles.venusSwitch}
      data-chrome=""
      role="radiogroup"
      aria-label="Слой Венеры"
      style={{ viewTransitionName: 'venus-switch' }}
      onKeyDown={(e) => rovingKeyDown(e, VENUS_MODE_IDS, current, select)}
    >
      {VENUS_MODES.map(({ id, label, hint, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={current === id}
          tabIndex={rovingTabIndex(current === id)}
          className={styles.venusTab}
          title={hint}
          onClick={() => select(id)}
        >
          <Icon size={14} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

function GlobeLoadFailed() {
  const globeOnly = useAppStore((s) => s.view === '3d');
  return <ViewFailed title="Глобус не запустился"
    hint="Проверьте подключение к интернету и поддержку WebGL в браузере. Карту можно открыть без WebGL."
    showMap={globeOnly} />;
}

/** Панель не смогла запуститься: что случилось и что делать дальше. */
function ViewFailed({ title, hint, showMap = false }: { title: string; hint: string; showMap?: boolean }) {
  const setView = useAppStore((s) => s.setView);
  return (
    <div className={styles.empty} role="alert">
      <div className={styles.emptyCard}>
        <img className={styles.art} src={viewFailedArt} alt="" width={160} height={160} />
        <h2>{title}</h2>
        <p className={styles.emptyHint}>{hint}</p>
        <div className={styles.actions}>
          {showMap && (
            <button type="button" className={styles.retry} onClick={() => setView('2d')}>
              <Map size={15} aria-hidden="true" /> Открыть карту
            </button>
          )}
          <button type="button" className={styles.retry} onClick={() => location.reload()}>
            <RotateCw size={15} aria-hidden="true" /> Обновить страницу
          </button>
        </div>
      </div>
    </div>
  );
}

function retrySelection() {
  const s = useAppStore.getState();
  void s.loadNorad(s.lastNorad ?? DEFAULT_SATELLITE[s.body], s.lastBody);
}

function SelectionError({ message }: { message: string }) {
  const record = useAppStore((s) => s.record);
  const name = useAppStore((s) => s.pendingName);
  return (
    <div className={styles.selectionError} data-chrome="">
      <div role="alert">
        <strong>Не удалось загрузить «{name}»</strong>
        <span>{message} Показана орбита «{record && satelliteTitle(record.elements).title}».</span>
      </div>
      <button type="button" className={styles.retry} onClick={retrySelection}>Повторить запрос</button>
    </div>
  );
}

/** Нет данных: идёт загрузка или все источники недоступны. */
function EmptyState({ error }: { error: string | null }) {
  // Номера нет в каталоге (опечатка в ссылке) — повтор не поможет, нужен выход к спутнику по умолчанию
  const body = useAppStore((s) => s.body);
  const fallbackId = DEFAULT_SATELLITE[body];
  const failedId = useAppStore((s) => s.lastNorad);
  const missingCustom = failedId !== null && isCustomId(failedId);
  const hasSaved = useAppStore((s) => s.customSats.some((sat) => sat.body === body));
  return (
    <div className={styles.empty} role={error ? 'alert' : 'status'}>
      <div className={styles.emptyCard}>
        {error ? (
          <>
            <img className={styles.art} src={noSignalArt} alt="" width={160} height={160} />
            <h2>{missingCustom ? 'Своя орбита недоступна' : 'Не удалось получить элементы орбиты'}</h2>
            <p>{error}</p>
            {!missingCustom && <p className={styles.emptyHint}>
              Проверьте подключение к интернету и повторите запрос. Можно выбрать другой спутник{body === 'earth' ? ' или ввести TLE вручную через поиск' : ''}.
            </p>}
            <div className={styles.actions}>
              {missingCustom && hasSaved && (
                <button type="button" className={`${styles.retry} ${styles.openSidebar}`} onClick={() => useAppStore.getState().setSidebarOpen(true)}>
                  Открыть список спутников
                </button>
              )}
              {!missingCustom && <button type="button" className={styles.retry} onClick={retrySelection}>
                <RotateCw size={15} aria-hidden="true" /> Повторить запрос
              </button>}
              {failedId !== fallbackId && (
                <button type="button" className={styles.retry} onClick={() => void useAppStore.getState().loadNorad(fallbackId, body)}>
                  <Satellite size={15} aria-hidden="true" /> {body === 'earth' ? 'Открыть МКС' : 'Открыть спутник по умолчанию'}
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <SatelliteDish size={28} aria-hidden="true" />
            <h2>Загрузка элементов орбиты…</h2>
          </>
        )}
      </div>
    </div>
  );
}
