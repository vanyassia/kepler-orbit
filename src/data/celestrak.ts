/**
 * Получение элементов орбит из CelesTrak GP API с запасными вариантами:
 *
 *   Свежий кэш (< 2 ч), иначе параллельно CelesTrak и встроенный снимок. Выбираем запись с более поздней эпохой.
 *
 * API: https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=json
 *      https://celestrak.org/NORAD/elements/gp.php?NAME=ISS&FORMAT=json (поиск по подстроке)
 * Сервер отдаёт заголовок Access-Control-Allow-Origin: *, поэтому запросы идут прямо из браузера.
 */
import type { OrbitalElements } from '../physics/propagate';
import type { KeyValueStorage } from './cache';
import { defaultStorage, isFresh, readCache, writeCache } from './cache';
import type { OmmRecord } from './omm';
import { isOmmRecord, ommToElements } from './omm';

const GP_URL = 'https://celestrak.org/NORAD/elements/gp.php';
const FALLBACK_URL = `${import.meta.env?.BASE_URL ?? './'}data/fallback-gp.json`;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESULTS = 25;

/** Откуда получены данные. */
export type DataSource = 'online' | 'cache' | 'fallback' | 'manual' | 'horizons' | 'custom' | 'historic';

export interface SatelliteRecord {
  elements: OrbitalElements;
  source: DataSource;
  /** Когда данные были получены из CelesTrak (мс Unix). */
  fetchedAt: number;
  /** Исходная запись каталога OMM (для справки; в расчёте используются только шесть элементов и эпоха). */
  omm?: OmmRecord;
  /** Строки TLE, если элементы введены вручную. */
  tle?: [string, string];
}

export interface SearchResult {
  items: SatelliteRecord[];
  source: DataSource;
  /** Сообщение для пользователя, если пришлось перейти на запасной источник. */
  notice?: string;
}

export interface LoaderOptions {
  fetchImpl?: typeof fetch;
  storage?: KeyValueStorage | null;
  signal?: AbortSignal;
  now?: number;
}

/** Снимок, встроенный в приложение (public/data/fallback-gp.json). */
interface FallbackSnapshot {
  savedAt: string;
  items: OmmRecord[];
}

let fallbackRequests = new WeakMap<typeof fetch, Promise<FallbackSnapshot>>();

function loadFallback(fetchImpl: typeof fetch): Promise<FallbackSnapshot> {
  const existing = fallbackRequests.get(fetchImpl);
  if (existing) return existing;
  // HTTP-кэш может содержать снимок, в котором ещё нет нового спутника.
  const pending = fetchImpl(FALLBACK_URL, { cache: 'no-cache', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    .then((r) => {
      if (!r.ok) throw new Error(`Снимок данных недоступен (${r.status})`);
      return r.json() as Promise<FallbackSnapshot>;
    }).catch((e) => {
      fallbackRequests.delete(fetchImpl);
      throw e;
    });
  fallbackRequests.set(fetchImpl, pending);
  return pending;
}

/** Сброс кэша снимка (для тестов). */
export function resetFallbackCache(): void {
  fallbackRequests = new WeakMap();
}

/** Запрос к GP API. Возвращает массив OMM; пустой массив — «ничего не найдено». */
export async function fetchGp(
  params: { catnr?: number; name?: string },
  { fetchImpl = fetch, signal }: LoaderOptions = {},
): Promise<OmmRecord[]> {
  const url = new URL(GP_URL);
  if (params.catnr !== undefined) url.searchParams.set('CATNR', String(params.catnr));
  if (params.name !== undefined) url.searchParams.set('NAME', params.name);
  url.searchParams.set('FORMAT', 'json');

  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  let text: string;
  try {
    res = await fetchImpl(url.toString(), { signal: controller.signal });
    text = await res.text();
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
  // CelesTrak на пустой результат отвечает текстом «No GP data found»
  if (/no gp data found/i.test(text)) return [];
  if (!res.ok) throw new Error(`CelesTrak ответил ${res.status}: ${text.slice(0, 120)}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`CelesTrak: ${text.slice(0, 160) || 'пустой ответ'}`);
  }
  if (!Array.isArray(parsed)) throw new Error('CelesTrak вернул данные в неожиданном формате');
  return parsed.filter(isOmmRecord);
}

const toRecords = (items: OmmRecord[], source: DataSource, fetchedAt: number): SatelliteRecord[] =>
  items.flatMap((r) => {
    try {
      return [{ elements: ommToElements(r), source, fetchedAt, omm: r }];
    } catch {
      return []; // запись с некорректными элементами пропускаем
    }
  });

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

/** Сначала названия, начинающиеся с запроса («ISS (ZARYA)» раньше «UME (ISS)»), затем по номеру NORAD. */
function rankByQuery(records: SatelliteRecord[], q: string): SatelliteRecord[] {
  const needle = q.toUpperCase();
  const rank = (r: SatelliteRecord) => (r.elements.name.toUpperCase().startsWith(needle) ? 0 : 1);
  return [...records].sort((a, b) => rank(a) - rank(b) || a.elements.noradId - b.elements.noradId);
}

/** Одинаковые запросы к каталогу объединяются, если от них не требуется независимая отмена. */
const inflight = new Map<number, Promise<SatelliteRecord | undefined>>();

function loadNetwork(noradId: number, opts: LoaderOptions, now: number) {
  const request = async () => {
    const items = (await fetchGp({ catnr: noradId }, opts)).filter((r) => Number(r.NORAD_CAT_ID) === noradId);
    const [record] = toRecords(items, 'online', now);
    return record;
  };
  if (opts.fetchImpl || opts.storage !== undefined || opts.signal) return request();
  const existing = inflight.get(noradId);
  if (existing) return existing;
  const pending = request().finally(() => inflight.delete(noradId));
  inflight.set(noradId, pending);
  return pending;
}

/** Загрузка по номеру. Если каталог задержался, показываем сохранённые элементы до ответа сети. */
export async function loadByNorad(
  noradId: number,
  opts: LoaderOptions = {},
  onSaved?: (record: SatelliteRecord) => void,
): Promise<SatelliteRecord> {
  const { fetchImpl = fetch, storage = defaultStorage(), now = Date.now(), signal } = opts;
  signal?.throwIfAborted();
  const cached = readCache<OmmRecord[]>(storage, `catnr:${noradId}`);
  const cachedItems = Array.isArray(cached?.data) ? cached.data : [];
  const fromCache = toRecords(cachedItems, 'cache', cached?.savedAt ?? now).find((r) => r.elements.noradId === noradId);
  if (fromCache && cached && isFresh(cached, now)) return fromCache;

  let knownSaved = fromCache;
  let waited = false;
  let completed = false;
  const offerSaved = () => {
    if (knownSaved && waited && !completed && !signal?.aborted) onSaved?.(knownSaved);
  };
  const saved = loadFallback(fetchImpl).then((snap) => {
    const found = snap.items.find((r) => Number(r.NORAD_CAT_ID) === noradId);
    const fromSnapshot = found && toRecords([found], 'fallback', Date.parse(snap.savedAt))[0];
    if (fromSnapshot && (!knownSaved || fromSnapshot.elements.epochMs > knownSaved.elements.epochMs)) {
      knownSaved = fromSnapshot;
      offerSaved();
    }
    return knownSaved;
  }).catch(() => fromCache);

  let timer: ReturnType<typeof setTimeout> | undefined;
  if (onSaved) {
    timer = setTimeout(() => {
      waited = true;
      offerSaved();
    }, 350);
  }

  let online: SatelliteRecord | undefined;
  let unavailable = false;
  try {
    online = await loadNetwork(noradId, opts, now);
  } catch (e) {
    if (signal?.aborted) throw e;
    unavailable = true;
  } finally {
    completed = true;
    clearTimeout(timer);
  }
  if (online && !signal?.aborted && (!knownSaved || online.elements.epochMs >= knownSaved.elements.epochMs)) onSaved?.(online);
  const local = await saved;
  signal?.throwIfAborted();
  if (online && (!local || online.elements.epochMs >= local.elements.epochMs)) {
    if (online.omm) writeCache(storage, `catnr:${noradId}`, [online.omm], now);
    return online;
  }
  if (local) return local;
  throw new Error(unavailable
    ? 'CelesTrak недоступен, сохранённых элементов нет.'
    : `Спутник NORAD ${noradId} не найден в каталоге CelesTrak`);
}

/**
 * Поиск по названию или номеру NORAD. Только цифры → поиск по номеру,
 * иначе — по подстроке названия (латиницей, как в каталоге CelesTrak).
 */
export async function searchSatellites(query: string, opts: LoaderOptions = {}): Promise<SearchResult> {
  const { fetchImpl = fetch, storage = defaultStorage(), now = Date.now() } = opts;
  const q = query.trim();
  if (!q) return { items: [], source: 'online' };

  if (/^\d{1,9}$/.test(q)) {
    try {
      const rec = await loadByNorad(Number(q), opts);
      return { items: [rec], source: rec.source };
    } catch (e) {
      if (isAbort(e)) throw e;
      return { items: [], source: 'online', notice: e instanceof Error ? e.message : String(e) };
    }
  }

  const key = `name:${q.toUpperCase()}`;
  const cached = readCache<OmmRecord[]>(storage, key);
  if (cached && isFresh(cached, now)) {
    return { items: rankByQuery(toRecords(cached.data, 'cache', cached.savedAt), q).slice(0, MAX_RESULTS), source: 'cache' };
  }

  try {
    const items = await fetchGp({ name: q }, opts);
    writeCache(storage, key, items, now);
    return { items: rankByQuery(toRecords(items, 'online', now), q).slice(0, MAX_RESULTS), source: 'online' };
  } catch (e) {
    if (isAbort(e) && opts.signal?.aborted) throw e;
    const notice = 'CelesTrak недоступен — показаны сохранённые данные';
    if (cached) return { items: rankByQuery(toRecords(cached.data, 'cache', cached.savedAt), q).slice(0, MAX_RESULTS), source: 'cache', notice };
    try {
      const snap = await loadFallback(fetchImpl);
      const needle = q.toUpperCase();
      const found = snap.items.filter((r) => String(r.OBJECT_NAME).toUpperCase().includes(needle));
      return { items: toRecords(found, 'fallback', Date.parse(snap.savedAt)), source: 'fallback', notice };
    } catch {
      return { items: [], source: 'fallback', notice: 'Нет связи с CelesTrak и нет сохранённых данных' };
    }
  }
}
