import { describe, expect, it } from 'vitest';
import { SURFACE, SURFACE_CREDIT, surfaceCredit, TEXTURES, VENUS_CLOUDS, VENUS_CLOUDS_CREDIT } from '../assets';
import { globeTexturePlan } from '../globe3d/textures';
import { VENUS_CLOUD_PERIOD_MS, venusCloudShift } from '../venusClouds';

describe('Облачный слой Венеры', () => {
  it('сдвиг супервращения делает полный оборот на запад за 4 земных суток', () => {
    expect(venusCloudShift(0)).toBe(0);
    expect(venusCloudShift(VENUS_CLOUD_PERIOD_MS / 4)).toBeCloseTo(0.25, 10);
    expect(venusCloudShift(VENUS_CLOUD_PERIOD_MS / 2)).toBeCloseTo(0.5, 10);
    expect(venusCloudShift(VENUS_CLOUD_PERIOD_MS)).toBeCloseTo(0, 10);
    expect(venusCloudShift(VENUS_CLOUD_PERIOD_MS * 3.75)).toBeCloseTo(0.75, 10);
  });

  it('сдвиг остаётся в полуинтервале [0, 1) и для дат до 1970 года', () => {
    expect(venusCloudShift(-VENUS_CLOUD_PERIOD_MS / 4)).toBeCloseTo(0.75, 10);
    expect(Object.is(venusCloudShift(-VENUS_CLOUD_PERIOD_MS), 0)).toBe(true);
    for (const t of [-1e12, -1000, 0, 1000, 1.7e12]) {
      const s = venusCloudShift(t);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThan(1);
    }
  });

  it('подпись источника для Венеры меняется при включении облачного слоя, а для других тел остаётся прежней', () => {
    expect(surfaceCredit('venus', false)).toBe(SURFACE_CREDIT.venus);
    expect(surfaceCredit('venus', true)).toBe(VENUS_CLOUDS_CREDIT);
    expect(surfaceCredit('venus', true)).not.toContain('Magellan');
    for (const body of ['earth', 'moon', 'mars', 'saturn', 'mercury'] as const) {
      expect(surfaceCredit(body, false)).toBe(SURFACE_CREDIT[body]);
      expect(surfaceCredit(body, true)).toBe(SURFACE_CREDIT[body]);
    }
  });

  it('план текстур 3D-глобуса не скачивает лишний слой Венеры', () => {
    expect(globeTexturePlan('venus', 'standard', true, false, false)).toEqual({ day: [...SURFACE.venus], venusClouds: [] });
    expect(globeTexturePlan('venus', 'standard', true, false, true)).toEqual({ day: [], venusClouds: [...VENUS_CLOUDS] });
    expect(globeTexturePlan('earth', 'ultra', true, false, false).day).toEqual([TEXTURES.day2k, TEXTURES.day8k, TEXTURES.day16k]);
    expect(globeTexturePlan('earth', 'ultra', true, true, false).day).toEqual([...SURFACE.earth]);
  });

  it('список текстур облаков Венеры указывает на подготовленные WebP-файлы', () => {
    expect(VENUS_CLOUDS.length).toBeGreaterThanOrEqual(1);
    for (const url of VENUS_CLOUDS) {
      expect(url).toMatch(/venus_clouds_(2k|4k)\.webp$/);
    }
  });
});
