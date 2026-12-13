/**
 * Текстуры Земли и их загрузка. Одно и то же изображение используется
 * и 2D-картой, и 3D-глобусом — файл скачивается один раз.
 */
import { useEffect, useState } from 'react';
import type { BodyId } from '../physics/bodies';
import { askWorker, newImageId, OFF_THREAD } from './imageClient';

const base = import.meta.env.BASE_URL;

export const TEXTURES = {
  day2k: `${base}textures/earth_day_2k.webp`,
  day8k: `${base}textures/earth_day_8k.webp`,
  day16k: `${base}textures/earth_day_16k.jpg`, // WebP не вмещает 16384 пикселя по ширине
  winter2k: `${base}textures/earth_day_winter_2k.webp`,
  winter8k: `${base}textures/earth_day_winter_8k.webp`,
  winter16k: `${base}textures/earth_day_winter_16k.jpg`,
  winterThumb: `${base}textures/thumb_earth_winter.webp`,
  night2k: `${base}textures/earth_night_2k.webp`,
  night8k: `${base}textures/earth_night_8k.webp`,
  clouds: `${base}textures/earth_clouds_4k.webp`,
  normal: `${base}textures/earth_normal_4k.webp`,
  specular: `${base}textures/earth_specular_2k.webp`,
  stars: `${base}textures/stars_4k.webp`,
  moon2k: `${base}textures/moon_2k.webp`,
  moon6k: `${base}textures/moon_6k.webp`,
  mars2k: `${base}textures/mars_2k.webp`,
  mars8k: `${base}textures/mars_8k.jpg`, // зернистый снимок: в WebP того же качества почти не становится легче
  venus2k: `${base}textures/venus_2k.webp`,
  venus8k: `${base}textures/venus_8k.webp`,
  venusClouds2k: `${base}textures/venus_clouds_2k.webp`,
  venusClouds4k: `${base}textures/venus_clouds_4k.webp`,
  saturn2k: `${base}textures/saturn_2k.webp`,
  saturn4k: `${base}textures/saturn_4k.webp`,
  mercury2k: `${base}textures/mercury_2k.webp?v=2`,
  mercury4k: `${base}textures/mercury_4k.webp?v=2`,
} as const;

/** Значки тел в переключателе: 160×80 пикселей, а не полные снимки. */
export const BODY_THUMB: Record<BodyId, string> = {
  earth: `${base}textures/thumb_earth.webp`,
  moon: `${base}textures/thumb_moon.webp`,
  mars: `${base}textures/thumb_mars.webp`,
  venus: `${base}textures/thumb_venus.webp`,
  saturn: `${base}textures/thumb_saturn.webp`,
  mercury: `${base}textures/thumb_mercury.webp?v=2`,
};

/**
 * Лёгкий режим: устройство с сенсорным экраном или с памятью ≤ 4 ГБ. Там грузятся только версии 2K:
 * текстура 8K весит 7–8 МБ и занимает в видеопамяти около 170 МБ — на телефоне это лишний трафик
 * и риск потери WebGL-контекста.
 */
export const LIGHT_DEVICE =
  typeof window !== 'undefined' &&
  (window.matchMedia('(any-pointer: coarse)').matches || navigator.maxTouchPoints > 1
    || ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4);

/** Снимок поверхности тела: сначала лёгкий, затем подробный. */
export const SURFACE: Record<BodyId, readonly string[]> = {
  earth: [TEXTURES.day2k, TEXTURES.day8k],
  moon: [TEXTURES.moon2k, TEXTURES.moon6k],
  mars: [TEXTURES.mars2k, TEXTURES.mars8k],
  venus: [TEXTURES.venus2k, TEXTURES.venus8k],
  saturn: [TEXTURES.saturn2k, TEXTURES.saturn4k],
  mercury: [TEXTURES.mercury2k, TEXTURES.mercury4k],
};
const WINTER_EARTH = [TEXTURES.winter2k, TEXTURES.winter8k];

/** У карты и глобуса одна и та же мозаика Blue Marble: январь или июль 2004 года. */
export function surfaceTextures(body: BodyId, winterTheme: boolean, lightDevice = LIGHT_DEVICE): readonly string[] {
  const urls = body === 'earth' && winterTheme ? WINTER_EARTH : SURFACE[body];
  return lightDevice ? [urls[0]] : urls;
}

/** Ночные огни Земли. */
export const NIGHT_LIGHTS: readonly string[] = LIGHT_DEVICE ? [TEXTURES.night2k] : [TEXTURES.night2k, TEXTURES.night8k];

/** Плотный облачный слой Венеры (2K → 4K). */
export const VENUS_CLOUDS: readonly string[] = LIGHT_DEVICE
  ? [TEXTURES.venusClouds2k]
  : [TEXTURES.venusClouds2k, TEXTURES.venusClouds4k];

/** Подпись об источниках снимков. */
export const SURFACE_CREDIT: Record<BodyId, string> = {
  earth: 'NASA Blue Marble, Black Marble; Natural Earth',
  moon: 'Solar System Scope (CC BY 4.0) по данным NASA LRO',
  mars: 'Solar System Scope (CC BY 4.0) по данным NASA',
  venus: 'Solar System Scope (CC BY 4.0) по данным NASA Magellan',
  saturn: 'Облачный слой: Solar System Scope (CC BY 4.0)',
  mercury: 'Мозаика MESSENGER: NASA / JHU APL / USGS',
};

/** Подпись об источнике облачного слоя Венеры. */
export const VENUS_CLOUDS_CREDIT = 'Облачный слой: Solar System Scope (CC BY 4.0)';

/** Подпись об источнике активного снимка тела. */
export function surfaceCredit(body: BodyId, venusClouds = false): string {
  return body === 'venus' && venusClouds ? VENUS_CLOUDS_CREDIT : SURFACE_CREDIT[body];
}

const loadingImages = new Map<string, Promise<HTMLImageElement>>();

/** Браузер загружает снимок и декодирует его асинхронно. */
export function loadImage(url: string, priority: 'high' | 'low' = 'high', timeoutMs = 0): Promise<HTMLImageElement> {
  let p = loadingImages.get(url);
  if (!p) {
    p = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      const timeout = timeoutMs ? setTimeout(() => {
        img.onload = null;
        img.onerror = null;
        img.removeAttribute('src');
        reject(new Error(`Истекло время загрузки ${url}`));
      }, timeoutMs) : undefined;
      const ready = () => {
        clearTimeout(timeout);
        resolve(img);
      };
      img.decoding = 'async';
      img.fetchPriority = priority;
      img.onload = () => { void img.decode().then(ready, ready); };
      img.onerror = () => {
        clearTimeout(timeout);
        reject(new Error(`Не удалось загрузить ${url}`));
      };
      img.src = url;
    });
    void p.then(() => loadingImages.delete(url), () => loadingImages.delete(url));
    loadingImages.set(url, p);
  }
  return p;
}

/** Снимок для карты и его уровни детализации по возрастанию ширины. */
export interface MapImage {
  levels: (ImageBitmap | HTMLImageElement)[];
  fullUrl: string | null;
  closed?: boolean;
}

const PREVIEW_TIMEOUT_MS = 8000;

/** Если лёгкий файл недоступен, фоновый поток готовит копии из подробного. */
function loadMapFallback(url: string): Promise<MapImage> {
  const plain = () => loadImage(url).then((img) => ({ levels: [img], fullUrl: null }));
  if (!OFF_THREAD) return plain();
  return askWorker<{ id: number; levels: ImageBitmap[]; complete: boolean }>({ type: 'levels', id: newImageId(), url }).then(
    ({ levels, complete }) => ({ levels, fullUrl: complete ? null : url }),
    (e) => {
      console.warn('Запасной снимок карты загружается обычным способом:', url, e);
      return plain();
    },
  );
}

async function loadMapPreview(url: string, fullUrl: string | undefined, isCurrent: () => boolean): Promise<MapImage | null> {
  const preview = async (address: string): Promise<MapImage> => ({
    levels: [await loadImage(address, 'high', PREVIEW_TIMEOUT_MS)],
    fullUrl: fullUrl ?? null,
  });
  // Готовый снимок 2K можно сразу отдать браузеру. Фоновая подготовка нужна подробным файлам.
  try {
    return await preview(url);
  } catch (e) {
    if (!isCurrent()) return null;
    console.warn('Повторная загрузка снимка карты без кэша:', url, e);
  }

  const retry = new URL(url, document.baseURI);
  retry.searchParams.set('texture-retry', String(Date.now()));
  try {
    return await preview(retry.href);
  } catch (e) {
    if (!isCurrent()) return null;
    if (!fullUrl) throw e;
    console.warn('Лёгкий снимок недоступен, загружается подробный:', url, e);
    return loadMapFallback(fullUrl);
  }
}

/** Подробный снимок нужен, когда экран заметно шире имеющейся копии. */
export function ensureFullImage(img: MapImage, px: number, onReady: () => void) {
  const url = img.fullUrl;
  if (!url || img.closed || px <= img.levels[img.levels.length - 1].width * 1.25) return;
  img.fullUrl = null;
  const plain = () => loadImage(url, 'low');
  const full = OFF_THREAD
    ? askWorker<{ id: number; levels: ImageBitmap[]; complete: boolean }>({ type: 'full', id: newImageId(), url })
      .then(({ levels: [bitmap] }) => bitmap)
      .catch((e) => {
        console.warn('Подробный снимок карты загружается обычным способом:', url, e);
        return plain();
      })
    : plain();
  void full.then(
    (source) => {
      if (img.closed) {
        if ('close' in source) source.close();
        return;
      }
      img.levels.push(source);
      onReady();
    },
    (e) => console.warn('Полный снимок карты недоступен:', url, e),
  );
}

/** Загружает лёгкий снимок, оставляя подробный для приближения. */
export function useProgressiveImage(urls: readonly string[], body?: BodyId): MapImage | null {
  const [url, fullUrl] = urls;
  // При смене сезона держим старую поверхность до готовности новой, при смене тела — нет.
  const key = url && (body ?? url);
  const [image, setImage] = useState<{ key: string; img: MapImage } | null>(null);
  useEffect(() => {
    setImage((previous) => previous?.key === key ? previous : null);
    if (!url) return;
    let alive = true;
    void loadMapPreview(url, fullUrl, () => alive).then(
      (loaded) => {
        if (!loaded) return;
        if (alive) setImage({ key, img: loaded });
        else closeMapImage(loaded);
      },
      (e) => {
        if (alive) console.warn('Снимок карты недоступен:', url, e);
      },
    );
    return () => { alive = false; };
  }, [url, fullUrl, key]);
  useEffect(() => () => {
    if (image) closeMapImage(image.img);
  }, [image]);
  return image && image.key === key && !image.img.closed ? image.img : null;
}

function closeMapImage(img: MapImage) {
  img.closed = true;
  for (const level of img.levels) if ('close' in level) level.close();
  img.levels = [];
}
