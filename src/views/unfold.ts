import type { RefObject } from 'react';
import type { View } from './map2d/renderMap';

export interface MapFrame {
  view: View;
  surface: () => HTMLCanvasElement;
}

export interface Unfold {
  fromMap: boolean;
  map: RefObject<MapFrame | null>;
  pane: RefObject<HTMLElement | null>;
  finish: () => void;
}

export const UNFOLD_MS = 1400;

function smooth(a: number, b: number, t: number) {
  const x = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Путь в обе стороны один. Сначала поворачиваем к зрителю Гринвич, затем раскрываем
 * края у 180°. В конце подводим уже плоскую карту к её фактическому масштабу и центру. */
export function unfoldFrame(t: number, v: View, distance: number, focal: number) {
  const align = smooth(0.08, 0.53, t);
  const open = smooth(0.23, 0.88, t);
  const zoom = smooth(0.68, 0.96, t);
  const fit = Math.min(v.w, 2 * v.h) / (2 * Math.PI);
  const overview = Math.min(v.w, v.h) * 0.35;
  // В середине движения края дуги шире силуэта шара. Оставляем их в кадре до
  // приближения к спутнику, особенно на вертикальном экране.
  const k = 1 - open;
  const halfWidth = k === 0 ? Math.PI : Math.sin(Math.min(Math.PI / 2, Math.PI * k)) / k;
  const radius = mix(focal / distance, overview, smooth(0.08, 0.41, t));
  const scale = mix(radius, fit * Math.PI, open) / halfWidth;
  return {
    align, open,
    tilt: Math.sin(Math.PI * open),
    scale: mix(scale, v.s * 180 / Math.PI, zoom),
    x: (v.ox + v.s * 180 - v.w / 2) * zoom,
    y: (v.h / 2 - v.oy - v.s * 90) * zoom,
    perspective: (1 - smooth(0.08, 0.76, t)) / distance,
    surface: smooth(0, 0.14, t),
    backdrop: smooth(0.05, 0.2, t),
    map: smooth(0.85, 1, t),
  };
}
