import { perigeeBefore } from '../physics/orbitProfile';
import { ascendingNodeTimes, type PreparedOrbit } from '../physics/propagate';
import { fmtDuration, revsLabel } from './format';

export const HOUR = 3_600_000;

/** Обычный обзор — сутки в обе стороны. На длинной орбите помещаем по витку с каждой стороны. */
export function timeScales(periodSeconds?: number) {
  const fixed = [1, 3, 12, 48].map((hours) => ({
    id: String(hours), span: hours * HOUR, label: `${hours} ч`, description: `${hours} ч`,
  }));
  const revolutions = periodSeconds ? [1, 2, 4].map((count) => ({
    id: `rev-${count}`,
    span: Math.round(periodSeconds * count * 1000),
    label: revsLabel(count),
    description: `${revsLabel(count)} · ${fmtDuration(periodSeconds * count)}`,
  })) : [];
  const options = [...fixed, ...revolutions];
  const initial = periodSeconds && periodSeconds > 86400 ? 'rev-2' : '48';
  return { options, initial };
}

export function timeWindow(center: number, span: number, min = -Infinity, max = Infinity) {
  const start = Math.max(min, Math.min(center - span / 2, max - span));
  return { start, end: Math.min(max, start + span) };
}

/** Шаг подписей меняется вместе с масштабом. Для длинных архивов подписываем даты. */
export function timeTicks(start: number, end: number, width: number) {
  const span = end - start;
  if (span <= 0 || width < 100) return [];
  const long = span > 24 * HOUR;
  const minStep = span * (long ? 96 : 70) / width;
  const minutes = [1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 720, 1440, 2880, 7200, 14400, 43200];
  const step = (minutes.find((n) => n * 60000 >= minStep) ?? Math.ceil(minStep / 86400000) * 1440) * 60000;
  const ticks: number[] = [];
  const pad = span * (long ? 40 : 24) / width;
  for (let t = Math.ceil((start + pad) / step) * step; t <= end - pad; t += step) ticks.push(t);
  return ticks.length ? ticks : [start + span / 2];
}

export type Mark = { time: number; kind: 'node' | 'peri' | 'apo' };

/** При плотной шкале оставляем только начала витков. Для круговой орбиты апсиды не выделяем. */
export function orbitMarks(orbit: PreparedOrbit, start: number, end: number, width: number): Mark[] {
  const period = orbit.T * 1000;
  const nodes = ascendingNodeTimes(orbit, start, end);
  const every = Math.max(1, Math.ceil(nodes.length * 10 / Math.max(width, 1)));
  const marks: Mark[] = nodes.filter((_, k) => k % every === 0).map((time) => ({ time, kind: 'node' }));
  if (orbit.e > 0 && period * width / (end - start) >= 20) {
    const first = perigeeBefore(orbit, start);
    for (let k = 0; first + k * period / 2 <= end; k++) {
      const time = first + k * period / 2;
      if (time >= start) marks.push({ time, kind: k % 2 ? 'apo' : 'peri' });
    }
  }
  return marks;
}
