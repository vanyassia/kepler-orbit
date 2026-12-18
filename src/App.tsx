import { useEffect } from 'react';
import styles from './App.module.css';
import { useSimClock } from './hooks/useSimClock';
import { DEFAULT_SATELLITE, legacyBodyFor } from './data/orbiters';
import { isBodyId, type BodyId } from './physics/bodies';
import { initialView } from './state/displayPreferences';
import type { ViewMode } from './state/store';
import { useAppStore } from './state/store';
import { PresentationLayer } from './ui/Presentation';
import { QuickTour } from './ui/QuickTour';
import { Sidebar } from './ui/Sidebar';
import { Timeline } from './ui/Timeline';
import { TopBar } from './ui/TopBar';
import { Workspace } from './ui/Workspace';
import { PassSearchProvider } from './ui/usePassSearch';

/** Спутник и вид из адреса страницы (?sat=25544&view=3d; для Луны и Марса — номер NAIF, ?sat=-85) — ссылкой можно поделиться. */
function readUrl(startupView: ViewMode): { sat: number; body: BodyId; view: ViewMode } {
  const q = new URLSearchParams(location.search);
  const sat = Number(q.get('sat'));
  const validSat = Number.isSafeInteger(sat) && sat !== 0;
  const requestedBody = q.get('body');
  const body = isBodyId(requestedBody) ? requestedBody : validSat ? legacyBodyFor(sat) : 'earth';
  return { sat: validSat ? sat : DEFAULT_SATELLITE[body], body, view: initialView(q.get('view'), body, startupView) };
}

// Выбираем панель до первого рендера, чтобы по ссылке на карту не загружать ещё и модуль 3D.
const initial = readUrl(useAppStore.getState().startupView);
useAppStore.setState({ view: initial.view });

export function App() {
  useSimClock();
  const loadNorad = useAppStore((s) => s.loadNorad);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const presenting = useAppStore((s) => s.presenting);
  const tourOpen = useAppStore((s) => s.tourOpen);
  const winterTheme = useAppStore((s) => s.winterTheme);

  // При запуске ссылка имеет приоритет над настройкой начального вида.
  useEffect(() => {
    void loadNorad(initial.sat, initial.body);
  }, [loadNorad]);

  // Оттенок оформления под выбранное тело
  const body = useAppStore((s) => s.body);
  useEffect(() => {
    document.documentElement.dataset.body = body;
    // Цвет строки состояния браузера (мобильные) — фон текущей темы
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg-0').trim();
    if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
  }, [body]);

  // При экранной клавиатуре диалог остаётся в видимой части страницы.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    const update = () => {
      if (viewport.scale !== 1) return;
      root.style.setProperty('--visible-height', `${viewport.height}px`);
      root.style.setProperty('--visible-top', `${viewport.offsetTop}px`);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      root.style.removeProperty('--visible-height');
      root.style.removeProperty('--visible-top');
    };
  }, []);

  // Адрес страницы следует за выбранным спутником и видом
  useEffect(
    () =>
      useAppStore.subscribe((s, p) => {
        const id = s.record?.elements.noradId;
        if (id === p.record?.elements.noradId && s.body === p.body && s.view === p.view) return;
        const q = new URLSearchParams(location.search);
        if (id) {
          q.set('sat', String(id));
          if (s.body === 'earth') q.delete('body');
          else q.set('body', s.body);
        }
        // При смене спутника не превращаем начальный вид в явный выбор в ссылке.
        if (s.view !== p.view) q.set('view', s.view);
        history.replaceState(null, '', `${location.pathname}?${q}`);
      }),
    [],
  );

  return (
    <div
      className={styles.app}
      data-collapsed={!sidebarOpen || undefined}
      data-presenting={presenting || undefined}
      data-winter={winterTheme || undefined}
    >
      <a href="#workspace" className={styles.skip} data-chrome="">
        К визуализации
      </a>
      <TopBar />
      <PassSearchProvider>
        <Sidebar />
        {sidebarOpen && <div className={styles.backdrop} onClick={() => setSidebarOpen(false)} aria-hidden="true" data-sidebar-backdrop="" />}
        <main id="workspace" className={styles.main} tabIndex={-1}>
          <Workspace />
        </main>
      </PassSearchProvider>
      <Timeline />
      <PresentationLayer />
      {tourOpen && <QuickTour />}
    </div>
  );
}
