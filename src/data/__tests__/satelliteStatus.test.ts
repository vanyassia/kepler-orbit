import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { SatelliteRecord } from '../celestrak';
import { VOSTOK1_ID } from '../historicOrbiters';
import { MOON_NAIF_ID, POPULAR_SATELLITES } from '../popular';
import { catalogSatelliteStatus, localSatelliteStatus, type SatelliteStatusCatalog } from '../satelliteStatus';

const catalog: SatelliteStatusCatalog = JSON.parse(
  readFileSync(new URL('../../../public/data/satellite-statuses.json', import.meta.url), 'utf8'),
);

function record(noradId: number, body: SatelliteRecord['elements']['body'], source: SatelliteRecord['source']): SatelliteRecord {
  return {
    source,
    fetchedAt: 0,
    elements: {
      noradId, body, name: 'Спутник', epochMs: 0, meanMotion: 15,
      eccentricity: 0, inclinationDeg: 0, raanDeg: 0, argPerigeeDeg: 0, meanAnomalyDeg: 0,
    },
  };
}

describe('Статус аппарата', () => {
  it.each([
    [VOSTOK1_ID, 'earth', 'historic', 'historic'],
    [-82, 'saturn', 'horizons', 'historic'],
    [-202, 'mars', 'horizons', 'ended'],
    [-85, 'moon', 'horizons', 'active'],
    [MOON_NAIF_ID, 'earth', 'horizons', 'natural'],
    [MOON_NAIF_ID, 'earth', 'manual', null],
    [25544, 'earth', 'custom', 'custom'],
    [25544, undefined, 'fallback', null],
  ] as const)('различает источник и тело (%i, %s, %s)', (id, body, source, status) => {
    expect(localSatelliteStatus(record(id, body, source))).toBe(status);
  });

  it.each([
    ['+', 'active'], ['X', 'active'], ['P', 'partial'], ['B', 'standby'],
    ['S', 'standby'], ['-', 'inactive'], ['D', 'deorbited'], ['?', 'unknown'],
  ] as const)('показывает статус по коду SATCAT %s', (code, status) => {
    expect(catalogSatelliteStatus(25544, { 25544: code })).toBe(status);
  });

  it('учитывает подтверждённые исключения и оставляет неизвестный статус без данных', () => {
    expect(catalogSatelliteStatus(5, { 5: '?' })).toBe('inactive');
    expect(catalogSatelliteStatus(340, {})).toBe('inactive');
    expect(catalogSatelliteStatus(340, { 340: 'D' })).toBe('deorbited');
    expect(catalogSatelliteStatus(25544, {})).toBe('unknown');
  });

  it('снимок покрывает все земные аппараты из быстрого выбора', () => {
    const earthCatalog = POPULAR_SATELLITES.filter((p) => p.noradId > 0 && p.noradId !== MOON_NAIF_ID);
    for (const { noradId, title } of earthCatalog) {
      expect(catalog[noradId], title).toBeDefined();
    }
  });
});
