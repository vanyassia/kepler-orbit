import type { BodyId } from '../physics/bodies';

// Та же граница, что у выдвижной панели в App.module.css и Sidebar.module.css.
export const DRAWER_QUERY = '(max-width: 1100px)';
export const drawerSidebar = () => typeof matchMedia !== 'undefined' && matchMedia(DRAWER_QUERY).matches;

// Версия обучения независима от настроек. Смена номера повторит показ для всех.
export const TOUR_VERSION = '2';
const TOUR_KEY = 'kepler:tour';

export function shouldShowTour(): boolean {
  try {
    return localStorage.getItem(TOUR_KEY) !== TOUR_VERSION;
  } catch {
    return true;
  }
}

export function markTourShown() {
  try {
    localStorage.setItem(TOUR_KEY, TOUR_VERSION);
  } catch {
    // Если браузер запретил запись, обучение по-прежнему можно закрыть.
  }
}

export const VIEW_MODES = ['2d', '3d', 'split'] as const;
export type ViewMode = (typeof VIEW_MODES)[number];

export const DISPLAY_ZONES = ['MSK', 'UTC', 'local'] as const;
export type DisplayZone = (typeof DISPLAY_ZONES)[number];

export function isViewMode(value: unknown): value is ViewMode {
  return VIEW_MODES.some((view) => view === value);
}

export function initialView(requestedView: string | null, body: BodyId, startupView: ViewMode): ViewMode {
  if (isViewMode(requestedView)) return requestedView;
  return body === 'saturn' ? '3d' : startupView;
}
