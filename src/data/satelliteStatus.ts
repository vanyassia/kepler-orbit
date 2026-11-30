import type { SatelliteRecord } from './celestrak';
import { archiveWindow, naturalSatellite, ORBITERS } from './orbiters';

const SATCAT_STATUS = {
  '+': 'active',
  X: 'active',
  P: 'partial',
  B: 'standby',
  S: 'standby',
  '-': 'inactive',
  D: 'deorbited',
  '?': 'unknown',
} as const;

type SatcatCode = keyof typeof SATCAT_STATUS;
export type SatelliteStatusCatalog = Partial<Record<number, SatcatCode>>;
export type SatelliteStatus = (typeof SATCAT_STATUS)[SatcatCode] | 'ended' | 'historic' | 'natural' | 'custom';

/** null — статус аппарата следует искать по номеру NORAD. */
export function localSatelliteStatus({ elements, source }: SatelliteRecord): SatelliteStatus | null {
  if (source === 'custom') return 'custom';
  if (source === 'historic') return 'historic';

  if (source === 'horizons') {
    if (archiveWindow(elements.body, elements.noradId)) return 'historic';
    if (naturalSatellite(elements)) return 'natural';
    const orbiter = ORBITERS.find((o) => o.body === elements.body && o.naifId === elements.noradId);
    return orbiter?.missionStatus ?? 'unknown';
  }

  return (elements.body ?? 'earth') === 'earth' && elements.noradId > 0 ? null : 'unknown';
}

export function catalogSatelliteStatus(id: number, catalog: SatelliteStatusCatalog): SatelliteStatus {
  const code = catalog[id];
  if (code && code !== '?') return SATCAT_STATUS[code] ?? 'unknown';
  // В SATCAT поле пустое, но работу этих аппаратов завершили в 1964 и 1963 годах.
  // https://www.nasa.gov/history/nasa-goddards-beginnings-in-project-vanguard/
  // https://www.nasa.gov/history/telstar-opened-era-of-global-satellite-television/
  return id === 5 || id === 340 ? 'inactive' : 'unknown';
}

let snapshot: Promise<SatelliteStatusCatalog> | null = null;

export function loadSatelliteStatuses(): Promise<SatelliteStatusCatalog> {
  snapshot ??= fetch(`${import.meta.env.BASE_URL}data/satellite-statuses.json`, {
    cache: 'no-cache',
    signal: AbortSignal.timeout(10_000),
  }).then((res) => {
    if (!res.ok) throw new Error(`Каталог статусов CelesTrak недоступен (${res.status})`);
    return res.json() as Promise<SatelliteStatusCatalog>;
  }).catch((error) => {
    snapshot = null;
    throw error;
  });
  return snapshot;
}
