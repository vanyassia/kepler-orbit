import type { BodyId } from '../physics/bodies';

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
