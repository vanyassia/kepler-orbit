/**
 * Отрисовка 2D-карты на Canvas. Порядок слоёв (снизу вверх):
 * снимок (или схема) → ночь и огни городов → сетка → границы →
 * трасса → подсолнечная точка → города → начала витков → спутник.
 */
import { cityShown, type City } from '../../data/cities';
import type { NaturalSatellite, OwnLook } from '../../data/orbiters';
import type { Region } from '../../data/regions';
import { REGION_COLOR } from '../../data/regions';
import type { TrackPoint } from '../../physics/groundTrack';
import { splitAtAntimeridian } from '../../physics/groundTrack';
import type { Layers } from '../../state/store';
import type { BorderPaths } from './geo';
import { roundedRect } from '../canvasPath';
import { WORLD_H, WORLD_W } from './geo';
import type { NightMasks } from './nightMask';
import type { Revolutions, TrackWindow } from '../trackCache';
import { ORBIT_COLOR, revolutionColor, SAT_COLOR } from '../trackCache';
import { fmtDuration } from '../../ui/format';
import { chooseSpot, type SpotMemory } from './labelSpot';

export const COLORS = {
  bg: '#040b18',
  ocean: '#0b1d33',
  land: '#16304d',
  orbit: ORBIT_COLOR,
  sat: SAT_COLOR,
  ruCity: '#ff5d5d',
  sun: '#ffd27a',
  text: '#e6eef8',
  textDim: '#9fb2ca',
  halo: 'rgba(5, 12, 24, 0.85)',
};

/** Преобразование мировых координат в экранные (CSS-пиксели). */
export interface View {
  /** Масштаб: CSS-пикселей на градус. */
  s: number;
  /** Сдвиг начала мировых координат, CSS-пиксели. */
  ox: number;
  oy: number;
  /** Размер холста, CSS-пиксели. */
  w: number;
  h: number;
  dpr: number;
  /** Масштаб d3-zoom (1 — вся карта). */
  k: number;
}

export const toScreen = (v: View, lon: number, lat: number): [number, number] => [v.ox + v.s * (lon + 180), v.oy + v.s * (90 - lat)];
export const toWorldLonLat = (v: View, sx: number, sy: number): [number, number] => [(sx - v.ox) / v.s - 180, 90 - (sy - v.oy) / v.s];

function setWorld(ctx: CanvasRenderingContext2D, v: View) {
  ctx.setTransform(v.dpr * v.s, 0, 0, v.dpr * v.s, v.dpr * v.ox, v.dpr * v.oy);
}
function setScreen(ctx: CanvasRenderingContext2D, v: View) {
  ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
}

/** То, что меняется только при смене вида или слоёв: рисуется один раз в отдельные холсты. */
export interface StaticScene {
  view: View;
  layers: Layers;
  /** Копия снимка, подобранная под ширину карты на экране. */
  day: ImageBitmap | HTMLImageElement | null;
  borders: BorderPaths | null;
}

export interface MapScene {
  view: View;
  layers: Layers;
  /** Готовые слои: снимок или схема (под ночью) и сетка с границами (над ней). Размер — как у холста. */
  base: HTMLCanvasElement;
  lines: HTMLCanvasElement;
  masks: NightMasks;
  /** Слой огней городов, заранее совмещённый с маской (размер холста). */
  lightsLayer: HTMLCanvasElement | null;
  /** Подсолнечная точка, градусы. */
  subsolar: { lat: number; lon: number };
  track: TrackWindow | null;
  /** Длина показанной трассы назад и вперёд, с: подписи у её концов («−1 ч 33 мин», «+3 ч 6 мин»). */
  trackSpanSec: { back: number; forward: number } | null;
  satLabel: string;
  /** Естественный спутник: вместо значка аппарата — его тело. */
  satNatural: NaturalSatellite | null;
  /** Свой значок аппарата (МКС, «Восток», Спутник-1, «Кассини»); null — общий значок. */
  satLook: OwnLook | null;
  /** Витки нашей модели: цвет трассы и подписи начала витков. */
  revs: Revolutions | null;
  /** Начала витков на показанной трассе (точные подспутниковые точки в моменты узлов); offset ≤ 0 — прошедшие. */
  nodePoints: { offset: number; point: TrackPoint }[];
  cities: City[];
  hoverCity: City | null;
  /** Регионы тела (пусто у Земли или при выключенном слое) и радиус тела, км. */
  regions: Region[];
  bodyRadius: number;
  /** Фон подписи спутника — цвет панелей текущей темы (Земля, Луна, Марс). */
  labelBg: string;
  /** Высота, занятая снизу легендой и строкой источников, px: подписи долгот ставятся выше. */
  bottomInset: number;
  /** Место поиска пролётов: отметка и круг заданного радиуса (точки [широта, долгота], °). */
  passZone: PassZone | null;
}

export interface PassZone {
  lat: number;
  lon: number;
  /** Своя точка (не город): подписывается «Точка». */
  custom: boolean;
  circle: [number, number][];
  radiusLabel: string;
}

/** Обрезка по прямоугольнику карты, дальше — мировые координаты. */
function clipToMap(ctx: CanvasRenderingContext2D, v: View) {
  setWorld(ctx, v);
  ctx.beginPath();
  ctx.rect(0, 0, WORLD_W, WORLD_H);
  ctx.clip();
}

/** Лёгкой текстуре достаточно простого сглаживания, а полный снимок часто приходится сильно уменьшать. */
export const smoothingFor = (img: ImageBitmap | HTMLImageElement | null): ImageSmoothingQuality =>
  img && img.width > 4096 ? 'medium' : 'low';

/** Подложка: спутниковый снимок или схема. */
export function renderBase(ctx: CanvasRenderingContext2D, sc: StaticScene, cloudShift: number | null): void {
  const { view: v, layers } = sc;
  setScreen(ctx, v);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, v.w, v.h);
  ctx.save();
  clipToMap(ctx, v);
  ctx.imageSmoothingQuality = smoothingFor(sc.day);
  if (layers.imagery && sc.day) {
    if (cloudShift === null) {
      ctx.drawImage(sc.day, 0, 0, WORLD_W, WORLD_H);
    } else {
      // Один повторяющийся рисунок по всей ширине: на стыке нет зазора даже при дробном сдвиге.
      const pattern = ctx.createPattern(sc.day, 'repeat-x');
      if (pattern) {
        pattern.setTransform({ a: WORLD_W / sc.day.width, d: WORLD_H / sc.day.height, e: -cloudShift * WORLD_W });
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, WORLD_W, WORLD_H);
      }
    }
  } else {
    ctx.fillStyle = COLORS.ocean;
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);
    if (sc.borders) {
      ctx.fillStyle = COLORS.land;
      ctx.fill(sc.borders.land);
    }
  }
  ctx.restore();
}

/** Сетка 15° и границы государств с береговой линией (прозрачный слой над ночной стороной). */
export function renderLines(ctx: CanvasRenderingContext2D, sc: StaticScene): void {
  const { view: v, layers } = sc;
  ctx.save();
  clipToMap(ctx, v);
  const px = 1 / v.s; // один CSS-пиксель в мировых единицах

  if (layers.grid) {
    ctx.beginPath();
    for (let lon = 15; lon < 360; lon += 15) {
      ctx.moveTo(lon, 0);
      ctx.lineTo(lon, WORLD_H);
    }
    for (let lat = 15; lat < 180; lat += 15) {
      ctx.moveTo(0, lat);
      ctx.lineTo(WORLD_W, lat);
    }
    ctx.strokeStyle = 'rgba(200, 225, 255, 0.11)';
    ctx.lineWidth = px;
    ctx.stroke();
    // Экватор и нулевой меридиан
    ctx.beginPath();
    ctx.moveTo(0, 90);
    ctx.lineTo(WORLD_W, 90);
    ctx.moveTo(180, 0);
    ctx.lineTo(180, WORLD_H);
    ctx.strokeStyle = 'rgba(200, 225, 255, 0.22)';
    ctx.stroke();
  }

  if (layers.borders && sc.borders) {
    ctx.lineJoin = 'round';
    ctx.strokeStyle = layers.imagery ? 'rgba(235, 242, 255, 0.38)' : 'rgba(150, 190, 235, 0.45)';
    ctx.lineWidth = 0.7 * px;
    ctx.stroke(sc.borders.borders);
    if (!layers.imagery) {
      ctx.strokeStyle = 'rgba(150, 190, 235, 0.6)';
      ctx.stroke(sc.borders.coast);
    }
  }
  ctx.restore();
}

function drawTracks(ctx: CanvasRenderingContext2D, sc: MapScene, px: number) {
  // Трасса (граница дня и ночи видна по затенению — отдельной линией не рисуется) с цветом по виткам — во всю яркость по всему окну
  if (sc.track) {
    const color = (tau: number) => revolutionColor(sc.revs ? sc.revs.offsetAt(tau) : 0);
    drawTrack(ctx, sc.track.past, px, false, color);
    drawTrack(ctx, sc.track.future, px, true, color);
  }
}

/** Текстура всей планеты для одного перехода, даже если на экране лишь часть карты.
 * Подписи и значки оставляем плоскому виду, чтобы их не изгибало у полюсов. */
export function unfoldSurface(sc: MapScene, scene: StaticScene, night: StaticScene['day'], shift: number | null) {
  const width = 2048;
  const w = Math.max(900, Math.min(1400, sc.view.s * WORLD_W));
  const view = { w, h: w / 2, s: w / WORLD_W, ox: 0, oy: 0, k: 1, dpr: width / w };
  const makeCanvas = () => Object.assign(document.createElement('canvas'), { width, height: width / 2 });
  const canvas = makeCanvas();
  const ctx = canvas.getContext('2d')!;
  const world = { ...scene, view };
  renderBase(ctx, world, shift);
  setWorld(ctx, view);
  if (sc.layers.night) {
    ctx.drawImage(sc.masks.dark, 0, 0, WORLD_W, WORLD_H);
    if (night && sc.layers.imagery) {
      const lights = makeCanvas();
      const lctx = lights.getContext('2d')!;
      lctx.drawImage(night, 0, 0, lights.width, lights.height);
      lctx.globalCompositeOperation = 'destination-in';
      lctx.drawImage(sc.masks.lights, 0, 0, lights.width, lights.height);
      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(lights, 0, 0, WORLD_W, WORLD_H);
      ctx.globalCompositeOperation = 'source-over';
      lights.width = 0;
    }
  }
  renderLines(ctx, world);
  drawTracks(ctx, sc, 1 / view.s);
  return canvas;
}

/** Кадр карты: готовые слои, ночь и всё, что движется вместе со временем. */
export function renderMap(ctx: CanvasRenderingContext2D, sc: MapScene): void {
  const { view: v, layers } = sc;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(sc.base, 0, 0);

  ctx.save();
  clipToMap(ctx, v);
  // Ночная сторона
  if (layers.night) {
    ctx.imageSmoothingQuality = 'low'; // плавный градиент: дорогое сглаживание здесь не заметно
    ctx.drawImage(sc.masks.dark, 0, 0, WORLD_W, WORLD_H);
    if (sc.lightsLayer && layers.imagery) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(sc.lightsLayer, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(sc.lines, 0, 0);
  setWorld(ctx, v);

  const px = 1 / v.s; // один CSS-пиксель в мировых единицах

  // Круг поиска пролётов — под трассой: трасса главнее
  if (sc.passZone) drawPassCircle(ctx, sc.passZone.circle, px);

  drawTracks(ctx, sc, px);
  ctx.restore();

  // Далее — в экранных координатах (чёткие значки и подписи)
  setScreen(ctx, v);
  if (layers.grid) drawGridLabels(ctx, v, sc.bottomInset);
  drawSun(ctx, v, sc.subsolar);
  // Подписи без наложений: место под меткой спутника занимается первым, остальные его обходят
  const placed: Rect[] = [];
  const satBox = sc.track ? satelliteLabelBox(ctx, v, sc.track.current, sc.satLabel) : null;
  if (satBox) placed.push([satBox.x - 18, satBox.y - 18, satBox.x + 18, satBox.y + 18], [satBox.lx - 3, satBox.ly - 3, satBox.lx + satBox.w + 3, satBox.ly + 25]);
  if (sc.passZone) drawPassTarget(ctx, v, sc.passZone, placed);
  if (layers.cities) drawCities(ctx, v, sc.cities, sc.hoverCity, placed);
  if (sc.regions.length) drawRegionLabels(ctx, v, sc.regions, sc.bodyRadius, placed);
  if (sc.track) drawNodeLabels(ctx, v, sc.nodePoints, placed);
  if (sc.track && sc.trackSpanSec) drawTrackEnds(ctx, v, sc.track, sc.trackSpanSec, placed);
  if (satBox && sc.track) drawSatellite(ctx, satBox, sc.satLabel, sc.labelBg, sc.satNatural ?? trackHeading(sc.track), sc.satLook);
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Трасса: прошлое — сплошной линией, будущее — пунктиром. Участок рисуется кусками
 * одного цвета (виток); пунктир непрерывен между кусками благодаря смещению штрихов.
 */
function drawTrack(
  ctx: CanvasRenderingContext2D,
  pts: TrackPoint[],
  px: number,
  future: boolean,
  colorAt: (tau: number) => string,
  widthPx = future ? 1.6 : 1.8,
  dash: [number, number] = [7, 5],
) {
  if (pts.length < 2) return;
  let dashOffset = 0;
  let pieceStart = 0;
  const key = (i: number) => {
    const mid = (pts[i].timeMs + pts[Math.min(i + 1, pts.length - 1)].timeMs) / 2;
    return colorAt(mid);
  };
  let current = key(0);
  for (let i = 1; i <= pts.length - 1; i++) {
    const next = i < pts.length - 1 ? key(i) : null;
    if (next !== current) {
      dashOffset += strokePiece(ctx, pts.slice(pieceStart, i + 1), px, future, current, dashOffset, widthPx, dash);
      pieceStart = i;
      current = next ?? current;
    }
  }
}

/** Обводка куска трассы; возвращает его длину (для непрерывного пунктира). */
function strokePiece(
  ctx: CanvasRenderingContext2D,
  pts: TrackPoint[],
  px: number,
  future: boolean,
  color: string,
  dashOffset: number,
  widthPx: number,
  dash: [number, number],
): number {
  let length = 0;
  ctx.beginPath();
  for (const seg of splitAtAntimeridian(pts)) {
    seg.forEach((p, i) => {
      const x = p.lon + 180;
      const y = 90 - p.lat;
      if (i === 0) ctx.moveTo(x, y);
      else {
        length += Math.hypot(x - (seg[i - 1].lon + 180), y - (90 - seg[i - 1].lat));
        ctx.lineTo(x, y);
      }
    });
  }
  const [r, g, b] = hexToRgb(color);
  ctx.lineJoin = 'round';
  ctx.lineCap = future ? 'butt' : 'round';
  // Подсветка под линией
  ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.16)`;
  ctx.lineWidth = 5 * px;
  ctx.stroke();
  ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.95)`;
  ctx.lineWidth = widthPx * px;
  if (future) {
    ctx.setLineDash([dash[0] * px, dash[1] * px]);
    ctx.lineDashOffset = dashOffset;
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;
  return length;
}

/**
 * Начала витков (восходящие узлы на экваторе). Следующие — точка с подписью «+1», «+2»…
 * Прошедшие (начало текущего витка и более ранних) — маленькая тихая бусина цвета того витка,
 * который там начался, в тёмной обводке: видна на линии трассы, но не спорит с ней и с подписями.
 */
function drawNodeLabels(ctx: CanvasRenderingContext2D, v: View, nodes: { offset: number; point: TrackPoint }[], placed: Rect[]) {
  ctx.font = '600 11px "IBM Plex Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  for (const { offset, point } of nodes) {
    const [x, y] = toScreen(v, point.lon, point.lat);
    if (x < -40 || x > v.w + 40 || y < -20 || y > v.h + 20) continue;
    if (offset <= 0) {
      ctx.beginPath();
      ctx.arc(x, y, 2.25, 0, Math.PI * 2);
      ctx.strokeStyle = COLORS.halo;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.globalAlpha = 0.8;
      ctx.fillStyle = revolutionColor(offset);
      ctx.fill();
      ctx.globalAlpha = 1;
      continue;
    }
    const color = revolutionColor(offset);
    ctx.beginPath();
    ctx.arc(x, y, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.strokeStyle = COLORS.halo;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fill();
    const text = `+${offset}`;
    const rect: Rect = [x + 5, y - 16, x + 7 + ctx.measureText(text).width, y - 2];
    if (overlaps(placed, rect)) continue; // точка остаётся, подпись — нет
    placed.push(rect);
    ctx.fillStyle = color;
    textWithHalo(ctx, text, x + 6, y - 9);
  }
}

/** Где стояли подписи концов трассы в прошлом кадре: [начало, конец]. */
const endSpots: (SpotMemory | undefined)[] = [undefined, undefined];

/**
 * Концы окна трассы: сколько времени назад начинается и через сколько кончается показанная трасса.
 * Текст — по длине окна, а не по крайней точке: точки стоят на сетке шага, и время до крайней
 * меняется в пределах шага — подпись мигала бы «32 мин» / «33 мин».
 */
function drawTrackEnds(ctx: CanvasRenderingContext2D, v: View, track: TrackWindow, span: { back: number; forward: number }, placed: Rect[]) {
  const first = track.past[0];
  const last = track.future[track.future.length - 1];
  // Исторический полёт: трасса начинается со старта, а не за span.back до текущего момента
  const cutAtLaunch = first && track.current.timeMs - first.timeMs < span.back * 1000 * 0.98;
  const ends: [TrackPoint | undefined, string][] = [
    [track.past.length > 2 ? first : undefined, cutAtLaunch ? 'старт' : `−${fmtDuration(span.back)}`],
    [track.future.length > 2 ? last : undefined, `+${fmtDuration(span.forward)}`],
  ];
  ctx.font = '500 11px "IBM Plex Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ends.forEach(([p, text], i) => {
    if (!p) return;
    const [x, y] = toScreen(v, p.lon, p.lat);
    if (x < -40 || y < -20 || x > v.w + 40 || y > v.h + 20) return;
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(200, 220, 245, 0.7)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // Справа, слева, сверху, снизу. Конец витка может лежать по ту сторону от спутника, куда смотрит
    // подпись: при отдалении она налезала бы на его метку. Место выбирается «липко» (chooseSpot):
    // иначе при быстром времени подпись прыгает между местами каждый кадр и на глаз двоится
    const tw = ctx.measureText(text).width;
    const spots = (
      [
        [x + 7, y],
        [x - 7 - tw, y],
        [x - tw / 2, y - 13],
        [x - tw / 2, y + 13],
      ] as const
    ).map(([lx, ly]) => ({ lx, ly, r: [lx - 1, ly - 8, lx + tw + 2, ly + 8] as Rect }));
    const { spot, mem } = chooseSpot(endSpots[i], spots.map((s) => !overlaps(placed, s.r)));
    endSpots[i] = mem;
    if (spot < 0) return;
    const s = spots[spot];
    placed.push(s.r);
    ctx.fillStyle = 'rgba(200, 220, 245, 0.85)';
    textWithHalo(ctx, text, s.lx, s.ly);
  });
}

/** Угловой радиус региона, градусы: половина диаметра, делённая на радиус тела. */
const regionRadiusDeg = (r: Region, R: number) => ((r.diameterKm / 2 / R) * 180) / Math.PI;

/**
 * Подписи регионов: крупнее — для больших; подпись появляется, когда регион на экране
 * шире 64 пикселей (при обзоре — только крупные, мелкие появляются при приближении)
 * и не ставится поверх уже занятого места (города, места посадок).
 */
function drawRegionLabels(ctx: CanvasRenderingContext2D, v: View, regions: Region[], R: number, placed: Rect[]) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const r of regions) {
    const sizePx = 2 * regionRadiusDeg(r, R) * v.s;
    if (sizePx < 64) continue;
    const [x, y] = toScreen(v, r.lon, r.lat);
    if (x < -100 || y < -20 || x > v.w + 100 || y > v.h + 20) continue;
    const fs = Math.round(Math.min(15, Math.max(10, 8 + sizePx / 60)));
    ctx.font = `500 ${fs}px Tektur, "IBM Plex Mono", sans-serif`;
    const tw = ctx.measureText(r.title).width;
    // Место занято (город, место посадки) — пробуем чуть ниже и чуть выше центра региона
    const shift = Math.min(sizePx / 4, fs * 1.6);
    const ly = [y, y + shift, y - shift].find((yy) => !overlaps(placed, [x - tw / 2 - 2, yy - fs / 2 - 1, x + tw / 2 + 2, yy + fs / 2 + 1]));
    if (ly === undefined) continue;
    placed.push([x - tw / 2 - 2, ly - fs / 2 - 1, x + tw / 2 + 2, ly + fs / 2 + 1]);
    ctx.fillStyle = REGION_COLOR[r.kind];
    ctx.globalAlpha = r.kind === 'crater' || r.kind === 'mons' ? 0.8 : 0.92;
    textWithHalo(ctx, r.title, x, ly);
    ctx.globalAlpha = 1;
  }
}

function textWithHalo(ctx: CanvasRenderingContext2D, text: string, x: number, y: number) {
  ctx.lineWidth = 3;
  ctx.strokeStyle = COLORS.halo;
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
}

function drawGridLabels(ctx: CanvasRenderingContext2D, v: View, bottomInset: number) {
  ctx.font = '400 11px "IBM Plex Mono", monospace';
  ctx.fillStyle = 'rgba(200, 220, 245, 0.75)';
  const left = Math.max(v.ox, 0);
  // Над легендой и строкой источников, если снимок доходит до низа панели
  const bottom = Math.min(v.oy + v.s * WORLD_H, v.h - bottomInset);
  // Шаг подписей: не теснее ~60 пикселей
  const step = v.s * 15 >= 60 ? 15 : v.s * 30 >= 60 ? 30 : 60;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  for (let lat = -90 + step; lat < 90; lat += step) {
    const [, y] = toScreen(v, 0, lat);
    if (y < 14 || y > v.h - 14) continue;
    textWithHalo(ctx, `${Math.abs(lat)}°${lat > 0 ? 'с' : lat < 0 ? 'ю' : ''}`, left + 4, y);
  }
  // Строка долгот лежит на льду Антарктиды: под ней тёмная полоса с мягкими краями,
  // иначе светлые цифры на белом снимке не читаются
  const mapL = left;
  const mapR = Math.min(v.ox + v.s * WORLD_W, v.w);
  const bandTop = bottom - 26;
  const bandBottom = Math.min(bottom + 10, v.oy + v.s * WORLD_H);
  if (mapR > mapL && bandBottom > bandTop) {
    const g = ctx.createLinearGradient(0, bandTop, 0, bottom + 10);
    g.addColorStop(0, 'rgba(5, 12, 24, 0)');
    g.addColorStop(0.4, 'rgba(5, 12, 24, 0.55)');
    g.addColorStop(0.75, 'rgba(5, 12, 24, 0.55)');
    g.addColorStop(1, 'rgba(5, 12, 24, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(mapL, bandTop, mapR - mapL, bandBottom - bandTop);
  }
  ctx.fillStyle = 'rgb(214, 228, 245)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  for (let lon = -180 + step; lon < 180; lon += step) {
    const [x] = toScreen(v, lon, 0);
    if (x < 30 || x > v.w - 30) continue;
    textWithHalo(ctx, `${Math.abs(lon)}°${lon > 0 ? 'в' : lon < 0 ? 'з' : ''}`, x, bottom - 3);
  }
}

function drawSun(ctx: CanvasRenderingContext2D, v: View, sub: { lat: number; lon: number }) {
  const [x, y] = toScreen(v, sub.lon, sub.lat);
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = COLORS.sun;
  ctx.fillStyle = COLORS.sun;
  ctx.lineWidth = 1.5;
  ctx.shadowColor = 'rgba(255, 210, 122, 0.9)';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    ctx.moveTo(Math.cos(a) * 7.5, Math.sin(a) * 7.5);
    ctx.lineTo(Math.cos(a) * 10.5, Math.sin(a) * 10.5);
  }
  ctx.stroke();
  ctx.restore();
}

type Rect = [number, number, number, number];
const overlaps = (placed: Rect[], r: Rect) => placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);

/** Круг поиска пролётов: пунктир по поверхности; через линию перемены дат линия разрывается. */
function drawPassCircle(ctx: CanvasRenderingContext2D, circle: [number, number][], px: number) {
  ctx.beginPath();
  for (let k = 0; k < circle.length; k++) {
    const [lat, lon] = circle[k];
    const x = lon + 180;
    const y = 90 - lat;
    if (k === 0 || Math.abs(lon - circle[k - 1][1]) > 180) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.setLineDash([4 * px, 4 * px]);
  ctx.lineWidth = 3 * px;
  ctx.strokeStyle = COLORS.halo;
  ctx.stroke();
  ctx.lineWidth = 1.3 * px;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.stroke();
  ctx.setLineDash([]);
}

/** Отметка места поиска пролётов: кольцо с перекрестьем; у своей точки — подпись. Радиус круга — подписью у верхнего края. */
function drawPassTarget(ctx: CanvasRenderingContext2D, v: View, z: PassZone, placed: Rect[]) {
  const [x, y] = toScreen(v, z.lon, z.lat);
  ctx.lineCap = 'round';
  for (const [w, color] of [
    [3.5, COLORS.halo],
    [1.5, '#ffffff'],
  ] as const) {
    ctx.lineWidth = w;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      ctx.moveTo(x + dx * 6, y + dy * 6);
      ctx.lineTo(x + dx * 13, y + dy * 13);
    }
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
  // У города отметка не занимает место подписи: подпись города остаётся на своём месте
  if (z.custom) placed.push([x - 13, y - 13, x + 13, y + 13]);
  ctx.font = '500 11px "IBM Plex Mono", monospace';
  ctx.fillStyle = COLORS.text;
  ctx.textBaseline = 'middle';
  if (z.custom) {
    ctx.textAlign = 'left';
    const tw = ctx.measureText('Точка').width;
    placed.push([x + 16, y - 7, x + 16 + tw, y + 7]);
    textWithHalo(ctx, 'Точка', x + 16, y);
  }
  // Подпись радиуса — у самой северной точки круга (если круг не накрыл полюс)
  const top = z.circle.reduce((a, b) => (b[0] > a[0] ? b : a));
  if (top[0] < 89) {
    const [tx, ty] = toScreen(v, top[1], top[0]);
    const tw = ctx.measureText(z.radiusLabel).width;
    const rect: Rect = [tx - tw / 2 - 2, ty - 16, tx + tw / 2 + 2, ty - 2];
    if (!overlaps(placed, rect)) {
      ctx.textAlign = 'center';
      ctx.fillStyle = COLORS.textDim;
      textWithHalo(ctx, z.radiusLabel, tx, ty - 9);
      placed.push(rect);
    }
  }
}

function drawCities(ctx: CanvasRenderingContext2D, v: View, cities: City[], hover: City | null, placed: Rect[]) {
  const showCapitalLabels = v.k >= 1.8;
  const visible = cities.filter((c) => {
    if (!cityShown(c, v.s)) return false;
    const [x, y] = toScreen(v, c.lon, c.lat);
    return !(x < -20 || y < -20 || x > v.w + 20 || y > v.h + 20);
  });
  // Сначала решаем, у каких городов будет подпись и где (без наложений: выделенные места — первыми,
  // затем остальные по порядку списка); от этого зависит вид точки
  const labels = new Map<City, { lx: number; y: number }>();
  for (const c of visible) {
    const ru = !!c.highlight;
    if (!(ru || showCapitalLabels || hover === c)) continue;
    const [x, y] = toScreen(v, c.lon, c.lat);
    ctx.font = cityFont(ru);
    const tw = ctx.measureText(c.name).width;
    const gap = ru ? 10 : 6;
    const at = (onLeft: boolean) => {
      const lx = x + (onLeft ? -gap : gap);
      return { lx, rect: [onLeft ? lx - tw : lx, y - 7, onLeft ? lx : lx + tw, y + 7] as Rect };
    };
    // Подпись, которая вышла бы за край карты, переходит на другую сторону точки
    const fits = (r: Rect) => r[0] >= 4 && r[2] <= v.w - 4;
    let left = c.labelSide === 'left';
    if (!fits(at(left).rect) && fits(at(!left).rect)) left = !left;
    let pos = at(left);
    // Выделенные места при наложении пробуют другую сторону; если и там занято — без подписи
    if (overlaps(placed, pos.rect) && hover !== c) {
      if (!ru) continue;
      pos = at(!left);
      if (overlaps(placed, pos.rect) || !fits(pos.rect)) continue;
    }
    placed.push(pos.rect);
    labels.set(c, { lx: pos.lx, y });
  }
  // Потом все точки, затем подписи — иначе точки соседних городов ложатся поверх текста.
  // Город без подписи — маленькая тусклая точка, чтобы не выглядеть случайным мусором на карте
  for (const c of visible) {
    const [x, y] = toScreen(v, c.lon, c.lat);
    const ru = !!c.highlight;
    const quiet = !ru && !labels.has(c);
    ctx.beginPath();
    ctx.arc(x, y, ru ? 4 : quiet ? 1.5 : 2.4, 0, Math.PI * 2);
    ctx.fillStyle = ru ? COLORS.ruCity : quiet ? 'rgba(255, 255, 255, 0.5)' : '#ffffff';
    ctx.lineWidth = ru ? 2 : quiet ? 1 : 1.4;
    ctx.strokeStyle = quiet ? 'rgba(5, 12, 24, 0.5)' : COLORS.halo;
    ctx.stroke();
    ctx.fill();
    if (ru) {
      ctx.beginPath();
      ctx.arc(x, y, 7.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 93, 93, 0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  for (const c of visible) {
    const label = labels.get(c);
    if (!label) continue;
    const ru = !!c.highlight;
    const [x] = toScreen(v, c.lon, c.lat);
    ctx.font = cityFont(ru);
    ctx.fillStyle = ru ? '#ffd9d6' : COLORS.text;
    ctx.textBaseline = 'middle';
    ctx.textAlign = label.lx < x ? 'right' : 'left';
    textWithHalo(ctx, c.name, label.lx, label.y);
  }
}

const cityFont = (ru: boolean) => (ru ? '600 12px "IBM Plex Mono", monospace' : '500 11px "IBM Plex Mono", monospace');

/** Место метки спутника: значок в точке (x, y) и подпись справа сверху, не выходя за край. */
function satelliteLabelBox(ctx: CanvasRenderingContext2D, v: View, p: TrackPoint, label: string) {
  const [x, y] = toScreen(v, p.lon, p.lat);
  ctx.font = '600 12px "IBM Plex Mono", monospace';
  const w = ctx.measureText(label).width + 16;
  return { x, y, w, lx: Math.min(Math.max(x + 14, 4), v.w - w - 4), ly: Math.max(y - 34, 4) };
}

/** Направление полёта на экране, рад: от текущей точки к следующей точке трассы (через линию перемены дат — коротким путём). */
export function trackHeading(track: TrackWindow): number {
  const cur = track.current;
  const next = track.future.find((p) => p.timeMs > cur.timeMs);
  // В конце окна трассы направление берётся по предыдущей точке
  const [a, b] = next ? [cur, next] : [track.past.findLast((p) => p.timeMs < cur.timeMs), cur];
  if (!a) return 0;
  const dLon = ((b.lon - a.lon + 540) % 360) - 180;
  return Math.atan2(-(b.lat - a.lat), dLon);
}

/** Солнечная панель вдоль оси y от y0 до y1: синие ячейки в алюминиевой рамке. */
/**
 * Значок МКС (вид сверху): модули вдоль хода полёта, поперёк — длинная ферма, на её концах
 * по две золотистые солнечные батареи с каждой стороны (у каждой крыло вперёд и назад),
 * у середины — белые радиаторы. Значок повёрнут по направлению движения по трассе.
 */
export function drawIss(ctx: CanvasRenderingContext2D, x: number, y: number, heading: number) {
  ctx.save();
  // Ореол
  const g = ctx.createRadialGradient(x, y, 0, x, y, 24);
  g.addColorStop(0, 'rgba(255, 181, 71, 0.4)');
  g.addColorStop(1, 'rgba(255, 181, 71, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, 24, 0, Math.PI * 2);
  ctx.fill();

  ctx.translate(x, y);
  ctx.rotate(heading);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1.5;

  const trussX = 1.5;
  // Солнечные батареи: на каждом конце фермы по две, крылья вперёд и назад от фермы
  for (const yc of [-15.3, -9.6, 9.6, 15.3]) {
    for (const dir of [-1, 1]) issWing(ctx, trussX + dir * 1.3, trussX + dir * 10.5, yc);
  }
  ctx.shadowColor = 'transparent';

  // Модули по ходу полёта: сзади российский сегмент, впереди американский
  const hull = (x0: number, x1: number, h: number, color: string) => {
    ctx.beginPath();
    roundedRect(ctx, x0, -h / 2, x1 - x0, h, h / 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#3d4654';
    ctx.lineWidth = 0.6;
    ctx.stroke();
  };
  // Синие панели «Звезды»
  ctx.fillStyle = '#2c5fa8';
  ctx.fillRect(-9.6, -6.5, 2.2, 4.5);
  ctx.fillRect(-9.6, 2, 2.2, 4.5);
  hull(-11, -5, 3.4, '#d5dae2'); // Звезда
  hull(-5.5, -1, 3.2, '#d5dae2'); // Заря
  hull(-1.2, 6.2, 3.4, '#f1f4f8'); // Юнити и Дестини
  hull(5.8, 8.6, 3, '#f1f4f8'); // Гармония
  // «Коламбус» и «Кибо» поперёк у «Гармонии»
  ctx.beginPath();
  roundedRect(ctx, 5.9, -4.6, 2.6, 3.2, 1.2);
  roundedRect(ctx, 5.7, 1.4, 3, 4.6, 1.3);
  ctx.fillStyle = '#f1f4f8';
  ctx.fill();
  ctx.strokeStyle = '#3d4654';
  ctx.lineWidth = 0.6;
  ctx.stroke();

  // Ферма поперёк хода
  ctx.beginPath();
  ctx.moveTo(trussX, -17.5);
  ctx.lineTo(trussX, 17.5);
  ctx.strokeStyle = '#3d4654';
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.strokeStyle = '#c9d4e2';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  // Радиаторы у середины фермы
  ctx.fillStyle = '#f7f8fa';
  ctx.strokeStyle = '#7f8ea3';
  ctx.lineWidth = 0.5;
  for (const yr of [-7.2, 5.2]) {
    ctx.fillRect(trussX - 4.5, yr, 4, 2);
    ctx.strokeRect(trussX - 4.5, yr, 4, 2);
  }
  ctx.restore();
}

/** Ореол под значком аппарата. */
function halo(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, 'rgba(255, 181, 71, 0.4)');
  g.addColorStop(1, 'rgba(255, 181, 71, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** Металлический шар с бликом (свет сверху слева): радиус r, цвета от блика к тени. */
function metalBall(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, light: string, mid: string, dark: string) {
  const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
  g.addColorStop(0, light);
  g.addColorStop(0.55, mid);
  g.addColorStop(1, dark);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = '#2b323d';
  ctx.lineWidth = 0.8;
  ctx.stroke();
}

/**
 * Значок «Востока» (вид сбоку, нос — по ходу полёта): впереди шар спускаемого аппарата с иллюминатором
 * и двумя штыревыми антеннами, за ним приборный отсек из двух конусов, на их стыке — кольцо шаровых
 * баллонов, сзади — сопло тормозного двигателя.
 */
export function drawVostok(ctx: CanvasRenderingContext2D, x: number, y: number, heading: number) {
  ctx.save();
  halo(ctx, x, y, 24);
  ctx.translate(x, y);
  ctx.rotate(heading);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1.5;

  // Сопло тормозного двигателя
  ctx.beginPath();
  ctx.moveTo(-12.5, -1.6);
  ctx.lineTo(-15.5, -2.6);
  ctx.lineTo(-15.5, 2.6);
  ctx.lineTo(-12.5, 1.6);
  ctx.closePath();
  ctx.fillStyle = '#5b6370';
  ctx.fill();
  ctx.strokeStyle = '#232830';
  ctx.lineWidth = 0.7;
  ctx.stroke();

  // Приборный отсек: два конуса основаниями друг к другу
  const body = ctx.createLinearGradient(0, -6.5, 0, 6.5);
  body.addColorStop(0, '#eef1f5');
  body.addColorStop(0.5, '#b9c1cc');
  body.addColorStop(1, '#6f7886');
  ctx.beginPath();
  ctx.moveTo(-0.5, -2.8);
  ctx.lineTo(-6.5, -6.4);
  ctx.lineTo(-12.8, -3);
  ctx.lineTo(-12.8, 3);
  ctx.lineTo(-6.5, 6.4);
  ctx.lineTo(-0.5, 2.8);
  ctx.closePath();
  ctx.fillStyle = body;
  ctx.fill();
  ctx.strokeStyle = '#2b323d';
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.shadowColor = 'transparent';
  // Жалюзи системы терморегулирования на заднем конусе
  ctx.strokeStyle = 'rgba(43, 50, 61, 0.55)';
  ctx.lineWidth = 0.6;
  for (const xs of [-8.6, -10.4]) {
    ctx.beginPath();
    ctx.moveTo(xs, -4.9 + (xs + 6.5) * -0.3);
    ctx.lineTo(xs, 4.9 - (xs + 6.5) * -0.3);
    ctx.stroke();
  }
  // Кольцо шаровых баллонов на стыке конусов
  for (const yb of [-5.6, -3.4, -1.1, 1.1, 3.4, 5.6]) metalBall(ctx, -6.5, yb, 1.25, '#ffffff', '#c7ced8', '#7d8693');

  // Спускаемый аппарат: шар в тёмной теплозащите со светлым бликом
  metalBall(ctx, 5, 0, 6.2, '#e6e9ee', '#9aa2ad', '#4a515c');
  // Иллюминатор и люк
  ctx.beginPath();
  ctx.arc(6.8, -2.6, 1.2, 0, Math.PI * 2);
  ctx.fillStyle = '#1d3554';
  ctx.fill();
  ctx.strokeStyle = '#dfe6ef';
  ctx.lineWidth = 0.6;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(3.6, 1.8, 1.9, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(35, 40, 48, 0.6)';
  ctx.stroke();
  // Штыревые антенны вперёд
  ctx.strokeStyle = '#dfe6ef';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(9.5, -3.4);
  ctx.lineTo(15.5, -5.6);
  ctx.moveTo(9.5, 3.4);
  ctx.lineTo(15.5, 5.6);
  ctx.stroke();
  ctx.restore();
}

/**
 * Значок Спутника-1 (вид сверху): полированный шар и четыре штыревые антенны, отведённые назад
 * от хода полёта (две длиннее, две короче — как у настоящего: 2,9 и 2,4 м).
 */
export function drawSputnik(ctx: CanvasRenderingContext2D, x: number, y: number, heading: number) {
  ctx.save();
  halo(ctx, x, y, 22);
  ctx.translate(x, y);
  ctx.rotate(heading);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1.5;
  // Антенны: тёмная обводка, поверх светлый металл
  const antennas: [number, number, number, number][] = [
    [2.5, -3.6, -17.5, -10],
    [2.5, 3.6, -17.5, 10],
    [3.6, -1.6, -14.5, -4.6],
    [3.6, 1.6, -14.5, 4.6],
  ];
  for (const [w, color] of [
    [2, '#2b323d'],
    [1, '#e3e8ef'],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of antennas) {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    }
    ctx.stroke();
    ctx.shadowColor = 'transparent';
  }
  // Полированный шар
  metalBall(ctx, 3, 0, 5.4, '#ffffff', '#c9d0d9', '#5d6672');
  ctx.restore();
}

/** «Кассини» сбоку: широкая тарелка впереди, приборный отсек и штанга магнитометра. */
function drawCassini(ctx: CanvasRenderingContext2D, x: number, y: number, heading: number) {
  ctx.save();
  halo(ctx, x, y, 23);
  ctx.translate(x, y);
  ctx.rotate(heading);

  // Штанга и штыревые антенны за корпусом; тёмный контур держит их на светлой карте.
  ctx.beginPath();
  ctx.moveTo(-1, 4);
  ctx.lineTo(-6.5, 16);
  ctx.moveTo(0, -4);
  ctx.lineTo(7.5, -14);
  ctx.moveTo(3.5, 4);
  ctx.lineTo(10.5, 12.5);
  ctx.lineCap = 'round';
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = '#30353d';
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#d3dbe4';
  ctx.stroke();
  ctx.fillStyle = '#f3c675';
  ctx.fillRect(-7.5, 15, 2, 2);

  // Два сопла и золотистый генератор у задней части.
  ctx.fillStyle = '#596370';
  ctx.fillRect(-12, -3.5, 4, 2.6);
  ctx.fillRect(-12, 1, 4, 2.6);
  ctx.fillStyle = '#9e6c39';
  ctx.fillRect(-8.6, 3.2, 4.6, 3.1);

  const hull = ctx.createLinearGradient(0, -5, 0, 5);
  hull.addColorStop(0, '#e3e8ec');
  hull.addColorStop(0.5, '#b9c3ce');
  hull.addColorStop(1, '#707b89');
  ctx.beginPath();
  roundedRect(ctx, -9, -5, 15, 10, 2);
  ctx.fillStyle = hull;
  ctx.fill();
  ctx.strokeStyle = '#313945';
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.fillStyle = '#405062';
  ctx.fillRect(-6.4, -3.8, 3, 7.6);
  ctx.fillRect(0, -2.6, 2.6, 3.3);
  ctx.fillStyle = '#e4b355';
  ctx.fillRect(-2, 1.5, 4.5, 2.8);

  // Профиль параболы, светлый обод и облучатель.
  ctx.beginPath();
  ctx.moveTo(10, -10);
  ctx.quadraticCurveTo(-1, 0, 10, 10);
  ctx.quadraticCurveTo(13.5, 0, 10, -10);
  ctx.fillStyle = '#dce2e7';
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(10, -10);
  ctx.quadraticCurveTo(13.5, 0, 10, 10);
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(8, -4.5);
  ctx.lineTo(15.5, 0);
  ctx.lineTo(8, 4.5);
  ctx.strokeStyle = '#7c8794';
  ctx.stroke();
  ctx.fillStyle = '#e4b355';
  ctx.fillRect(14.5, -1, 2.4, 2);
  ctx.restore();
}

/** Крыло солнечной батареи МКС: золотистое полотно с ячейками от x0 до x1, по центру — yc. */
function issWing(ctx: CanvasRenderingContext2D, x0: number, x1: number, yc: number) {
  const h = 3.2;
  const left = Math.min(x0, x1);
  const w = Math.abs(x1 - x0);
  const g = ctx.createLinearGradient(left, yc - h / 2, left + w, yc + h / 2);
  g.addColorStop(0, '#f0bd62');
  g.addColorStop(0.5, '#b07628');
  g.addColorStop(1, '#dca24a');
  ctx.fillStyle = g;
  ctx.fillRect(left, yc - h / 2, w, h);
  ctx.beginPath();
  const cells = 4;
  for (let k = 1; k < cells; k++) {
    const cx = left + (w * k) / cells;
    ctx.moveTo(cx, yc - h / 2);
    ctx.lineTo(cx, yc + h / 2);
  }
  ctx.moveTo(left, yc);
  ctx.lineTo(left + w, yc);
  ctx.strokeStyle = 'rgba(70, 40, 8, 0.6)';
  ctx.lineWidth = 0.6;
  ctx.stroke();
  ctx.strokeStyle = '#5c3b0e';
  ctx.lineWidth = 0.8;
  ctx.strokeRect(left, yc - h / 2, w, h);
}

function solarPanel(ctx: CanvasRenderingContext2D, y0: number, y1: number) {
  const w = 8;
  const g = ctx.createLinearGradient(-w / 2, y0, w / 2, y1);
  g.addColorStop(0, '#2c6fbe');
  g.addColorStop(0.5, '#173f78');
  g.addColorStop(1, '#25609f');
  ctx.fillStyle = g;
  ctx.fillRect(-w / 2, Math.min(y0, y1), w, Math.abs(y1 - y0));
  ctx.beginPath();
  const cells = 4;
  for (let k = 1; k < cells; k++) {
    const y = y0 + ((y1 - y0) * k) / cells;
    ctx.moveTo(-w / 2, y);
    ctx.lineTo(w / 2, y);
  }
  ctx.moveTo(0, y0);
  ctx.lineTo(0, y1);
  ctx.strokeStyle = 'rgba(150, 205, 255, 0.55)';
  ctx.lineWidth = 0.6;
  ctx.stroke();
  ctx.strokeStyle = '#c9d4e2';
  ctx.lineWidth = 0.9;
  ctx.strokeRect(-w / 2, Math.min(y0, y1), w, Math.abs(y1 - y0));
}

/** Моря видимой стороны Луны: центр (доли радиуса, x — на восток, y — вниз) и полуоси. */
const MOON_MARIA: [number, number, number, number][] = [
  [-0.38, -0.3, 0.3, 0.22], // Море Дождей
  [0.12, -0.32, 0.2, 0.17], // Море Ясности
  [0.42, -0.08, 0.17, 0.2], // Море Кризисов
  [0.2, 0.08, 0.22, 0.15], // Море Спокойствия
  [-0.55, 0.12, 0.28, 0.38], // Океан Бурь
  [0.3, 0.42, 0.18, 0.14], // Море Нектара
  [-0.18, 0.42, 0.18, 0.13], // Море Облаков
];

/** Диск Луны вместо значка аппарата: серый шар с тёмными морями, не поворачивается. */
function drawMoonDisc(ctx: CanvasRenderingContext2D, x: number, y: number) {
  const r = 9;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1.5;
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
  g.addColorStop(0, '#f1eee6');
  g.addColorStop(0.7, '#c9c4b8');
  g.addColorStop(1, '#8f8a80');
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.clip();
  ctx.fillStyle = 'rgba(92, 90, 86, 0.55)';
  for (const [mx, my, ax, ay] of MOON_MARIA) {
    ctx.beginPath();
    ctx.ellipse(x + mx * r, y + my * r, ax * r, ay * r, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(30, 28, 24, 0.8)';
  ctx.lineWidth = 0.9;
  ctx.stroke();
}

/**
 * Фобос и Деймос: неровный контур (радиус по углу — несколько гармоник), кратеры.
 * Значок не поворачивается: спутник повёрнут к Марсу, а не по ходу трассы.
 */
function drawMarsMoon(ctx: CanvasRenderingContext2D, x: number, y: number, kind: 'phobos' | 'deimos') {
  const r = kind === 'phobos' ? 8 : 6.5;
  const phase = kind === 'phobos' ? 0 : 2.1;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1.5;
  ctx.beginPath();
  for (let k = 0; k <= 48; k++) {
    const a = (k / 48) * Math.PI * 2;
    // Вытянут по горизонтали, как Фобос (26 × 18 км)
    const rr = r * (1 + 0.1 * Math.sin(3 * a + phase) + 0.06 * Math.sin(5 * a + 2 * phase));
    const px = x + rr * 1.18 * Math.cos(a);
    const py = y + rr * 0.85 * Math.sin(a);
    if (k === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  const g = ctx.createRadialGradient(x - r * 0.4, y - r * 0.35, r * 0.1, x, y, r * 1.2);
  g.addColorStop(0, kind === 'phobos' ? '#bdb1a3' : '#c9bdaf');
  g.addColorStop(1, kind === 'phobos' ? '#5f554c' : '#6c6157');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(25, 20, 16, 0.85)';
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.clip();
  // Кратеры; у Фобоса крупный — Стикни
  const craters: [number, number, number][] =
    kind === 'phobos'
      ? [
          [-0.45, 0.05, 0.38],
          [0.45, -0.3, 0.17],
          [0.25, 0.4, 0.14],
        ]
      : [
          [0.2, -0.15, 0.25],
          [-0.4, 0.3, 0.15],
        ];
  for (const [cx, cy, cr] of craters) {
    ctx.beginPath();
    ctx.arc(x + cx * r, y + cy * r, cr * r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(40, 34, 28, 0.45)';
    ctx.fill();
  }
  ctx.restore();
}

/** Значок спутника с подписью: аппарат, повёрнутый по ходу (look — угол курса), или тело естественного спутника. */
function drawSatellite(ctx: CanvasRenderingContext2D, box: ReturnType<typeof satelliteLabelBox>, label: string, labelBg: string, look: number | NaturalSatellite, own: OwnLook | null = null) {
  const { x, y, w, lx, ly } = box;
  if (look === 'moon') drawMoonDisc(ctx, x, y);
  else if (look === 'phobos' || look === 'deimos') drawMarsMoon(ctx, x, y, look);
  else if (look === 'enceladus' || look === 'titan') {
    const titan = look === 'titan';
    const r = titan ? 10 : 7;
    const g = ctx.createRadialGradient(x - 3, y - 3, 0, x, y, r);
    g.addColorStop(0, titan ? '#ffe0ad' : '#f6fbff');
    g.addColorStop(1, titan ? '#a56536' : '#8da6b7');
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
  } else if (own === 'iss') drawIss(ctx, x, y, look);
  else if (own === 'vostok') drawVostok(ctx, x, y, look);
  else if (own === 'sputnik') drawSputnik(ctx, x, y, look);
  else if (own === 'cassini') drawCassini(ctx, x, y, look);
  else drawSpacecraft(ctx, x, y, look);

  // Подпись
  ctx.font = '600 12px "IBM Plex Mono", monospace';
  ctx.fillStyle = labelBg;
  ctx.strokeStyle = 'rgba(255, 181, 71, 0.6)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  roundedRect(ctx, lx, ly, w, 22, 6);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = COLORS.sat;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, lx + 8, ly + 11.5);
}

/**
 * Значок аппарата: корпус в золотистой теплоизоляции, две солнечные панели на штангах и антенна
 * по ходу полёта. Значок повёрнут по направлению движения по трассе.
 */
function drawSpacecraft(ctx: CanvasRenderingContext2D, x: number, y: number, heading: number) {
  ctx.save();
  // Ореол
  const g = ctx.createRadialGradient(x, y, 0, x, y, 22);
  g.addColorStop(0, 'rgba(255, 181, 71, 0.4)');
  g.addColorStop(1, 'rgba(255, 181, 71, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, 22, 0, Math.PI * 2);
  ctx.fill();

  ctx.translate(x, y);
  ctx.rotate(heading);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1.5;
  // Штанги панелей
  ctx.strokeStyle = '#c9d4e2';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, -4);
  ctx.lineTo(0, -6.5);
  ctx.moveTo(0, 4);
  ctx.lineTo(0, 6.5);
  ctx.stroke();
  solarPanel(ctx, -6.5, -17);
  solarPanel(ctx, 6.5, 17);
  ctx.shadowColor = 'transparent';

  // Антенна: штырь и тарелка впереди по ходу полёта
  ctx.strokeStyle = '#dfe6ef';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(5.5, 0);
  ctx.lineTo(8.5, 0);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(9.2, 0, 1.4, 3.2, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#f3f6fa';
  ctx.fill();
  ctx.strokeStyle = '#7f8ea3';
  ctx.lineWidth = 0.7;
  ctx.stroke();

  // Корпус в теплоизоляции: золотистая фольга со светлым бликом
  const foil = ctx.createLinearGradient(0, -4.5, 0, 4.5);
  foil.addColorStop(0, '#ffe3a3');
  foil.addColorStop(0.45, '#f2b34c');
  foil.addColorStop(1, '#a8661a');
  ctx.beginPath();
  roundedRect(ctx, -6, -4.5, 12, 9, 2);
  ctx.fillStyle = foil;
  ctx.fill();
  ctx.strokeStyle = '#2a1a05';
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-4.5, -2.6);
  ctx.lineTo(4.5, -2.6);
  ctx.strokeStyle = 'rgba(255, 250, 235, 0.75)';
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.restore();
}
