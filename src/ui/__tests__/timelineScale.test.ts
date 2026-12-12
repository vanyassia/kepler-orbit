import { describe, expect, it } from 'vitest';
import { prepareOrbit, propagate } from '../../physics/propagate';
import { HOUR, orbitMarks, timeScales, timeTicks, timeWindow } from '../timelineScale';

const orbit = prepareOrbit({
  name: 'Пробный', noradId: 1, epochMs: Date.UTC(2026, 11, 12),
  meanMotion: 12, eccentricity: 0.02, inclinationDeg: 55,
  raanDeg: 10, argPerigeeDeg: 50, meanAnomalyDeg: 45,
});

describe('Шкала времени', () => {
  it.each([
    ['МКС', 92.5 * 60, 48 * HOUR],
    ['Молния', 12 * 3600, 48 * HOUR],
    ['Геостационарная орбита', 86164, 48 * HOUR],
    ['Луна', 27.3 * 86400, 54.6 * 24 * HOUR],
  ] as const)('%s — обзор не короче двух суток и двух витков', (_, period, expected) => {
    const { initial, options } = timeScales(period);
    expect(options.find((s) => s.id === initial)?.span).toBe(Math.round(expected));
    for (const n of [1, 2, 4]) {
      expect(options.find((s) => s.id === `rev-${n}`)?.span).toBe(Math.round(period * n * 1000));
    }
    expect(options.find((s) => s.id === '48')?.span).toBe(48 * HOUR);
  });

  it('до загрузки элементов оставляет только обычные интервалы', () => {
    expect(timeScales().options.map((s) => s.id)).toEqual(['1', '3', '12', '48']);
  });

  it('сохраняет длину у границ полёта и не выходит за пределы архива', () => {
    expect(timeWindow(100, 40)).toEqual({ start: 80, end: 120 });
    expect(timeWindow(100, 40, 100)).toEqual({ start: 100, end: 140 });
    expect(timeWindow(200, 40, 100, 200)).toEqual({ start: 160, end: 200 });
    expect(timeWindow(150, 300, 100, 200)).toEqual({ start: 100, end: 200 });
  });

  it('оставляет место для подписей, включая даты при масштабе 48 ч', () => {
    for (const width of [150, 300, 900, 1920]) {
      for (const hours of [1, 3, 12, 48, 1200]) {
        const span = hours * HOUR;
        const ticks = timeTicks(123456, 123456 + span, width);
        expect(ticks.length).toBeGreaterThan(0);
        const pixels = ticks.map((t) => (t - 123456) / span * width);
        const margin = hours > 24 ? 40 : 24;
        expect(pixels[0]).toBeGreaterThanOrEqual(margin);
        expect(pixels.at(-1)).toBeLessThanOrEqual(width - margin);
        for (let i = 1; i < pixels.length; i++) expect(pixels[i] - pixels[i-1]).toBeGreaterThanOrEqual(2 * margin);
      }
    }
  });

  it('отмечает апсиды и восходящий узел, прореживает плотную шкалу', () => {
    const start = orbit.epochMs;
    const marks = orbitMarks(orbit, start, start + 2 * HOUR, 900);
    expect(marks).toHaveLength(3);
    for (const { time, kind } of marks) {
      const state = propagate(orbit, time);
      if (kind === 'node') expect(state.lat).toBeCloseTo(0);
      else expect(state.h).toBeCloseTo(kind === 'peri' ? orbit.hPerigee : orbit.hApogee);
    }
    const dense = orbitMarks(orbit, start, start + 48 * HOUR, 150);
    expect(dense.length).toBeLessThanOrEqual(15);
    expect(dense.every((m) => m.kind === 'node')).toBe(true);
    expect(orbitMarks({ ...orbit, e: 0 }, start, start + 2 * HOUR, 900).every((m) => m.kind === 'node')).toBe(true);
  });
});
