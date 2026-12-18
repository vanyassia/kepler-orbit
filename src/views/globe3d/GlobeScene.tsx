/**
 * Сцена 3D-вида.
 *  - Корень сцены — АГЭСК: орбита (неподвижный эллипс задачи двух тел), спутник, Солнце, звёзды.
 *  - Группа «Земля» повёрнута на звёздное время S: внутри неё ГСК — текстура, трасса, города.
 */
import { Line, OrbitControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type { DirectionalLight, Group, Mesh, PerspectiveCamera, Sprite } from 'three';
import {
  AdditiveBlending,
  BackSide,
  Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh as ThreeMesh,
  MeshStandardMaterial,
  Quaternion,
  RGBAFormat,
  ShaderMaterial,
  Spherical,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { placesFor } from '../../data/landmarks';
import { naturalSatellite, ownLook } from '../../data/orbiters';
import { REGIONS } from '../../data/regions';
import type { BodyId, CentralBody } from '../../physics/bodies';
import { BODIES } from '../../physics/bodies';
import { orbitEllipse, positionAtTrueAnomaly, propagate } from '../../physics/propagate';
import { useAppStore } from '../../state/store';
import { fmt } from '../../ui/format';
import { labelTitle } from '../../ui/satelliteTitle';
import type { TrackWindow } from '../trackCache';
import { boardDashScale, boardFov, boardHalfAngle, clampZoom } from '../boardView';
import { frameDue, pixelsPerUnit, simMsPerShift } from '../frameRate';
import { glowPixels, type Rgba } from '../glowPixels';
import { MAX_WINDOW_POINTS, ORBIT_COLOR, orbitSource, Revolutions, revolutionColor, SAT_COLOR, TrackCache, trackSpan } from '../trackCache';
import { axisToScene, geoToLocal, radialScale, toScene } from './coords';
import { DynamicLine } from './DynamicLine';
import type { LabelSpec } from './LabelLayer';
import { LabelLayer, OFFSET } from './LabelLayer';
import { venusCloudShift } from '../venusClouds';
import { atmosphereShader, cloudsShader, earthShader } from './shaders';
import type { Unfold } from '../unfold';
import { UnfoldSurface } from './UnfoldSurface';
import { useEarthTextures } from './textures';
import { createNaturalModels, loadMoonSurface, placeNatural } from './naturalModel';
import { createSputnikModel, createVostokModel, SPUTNIK_SPAN, VOSTOK_SPAN } from './historicModels';
import { createIssModel, ISS_SPAN } from './issModel';
import { createSatelliteModel, SATELLITE_SPAN } from './satelliteModel';
import { cassiniModelRadius, createCassiniModel, disposeCassiniModel } from './cassiniModel';
import { cassiniFrame, cassiniOverviewDistance } from './cassiniOverview';
import { SATURN_POLAR_RATIO, SATURN_RING_INNER, SATURN_RING_OUTER, saturnGlobeGeometry, saturnRingMaterial } from './saturn';

const TRACK_R = 1.0025;
/** Угол обзора камеры по вертикали, градусы. */
export const CAMERA_FOV = 38;
/** Предел отдаления камеры, радиусов тела: вмещает самую большую орбиту списка (Спектр-Р, ~53 радиуса). */
const MAX_CAMERA_DISTANCE = 220;
const WORLD_UP = new Vector3(0, 1, 0);
const NO_ROTATION = new Quaternion();
/** Радиус шара атмосферы, радиусов тела: камера «с борта» ниже него — шар не рисуется (иначе дымка закрывает весь кадр). */
const ATMOSPHERE_R = 1.035;
/** Длительность перелёта камеры на борт, мс. */
const BOARD_FLIGHT_MS = 1400;

/**
 * Обзорное место камеры для спутника: сбоку от него, чуть выше плоскости экватора, чтобы
 * в кадре были и тело, и вся орбита. Очень вытянутая орбита (Марс-3, e ≈ 0,96) уходит от тела
 * почти в одну сторону: нужен запас, чтобы апоцентр попал в кадр.
 */
function overviewPosition(
  orbit: NonNullable<ReturnType<typeof useAppStore.getState>['orbit']>, t: number, { width, height }: { width: number; height: number },
  cassini?: { ellipse: Vector3[]; radius: number },
): Vector3 {
  const out = new Vector3();
  const extent = orbit.rApogee / orbit.body.radius;
  if (orbit.body.id === 'saturn') {
    // Обзор с освещённой стороны и выше колец. При узком экране учитываем также ширину кадра.
    axisToScene(orbit.body.sunDirection(t), out);
    out.y = 0;
    out.normalize().applyAxisAngle(WORLD_UP, 0.54);
    out.y = 0.48;
    out.normalize();
    const fit = cassini && width > 0 && height > 0
      ? cassiniOverviewDistance(cassini.ellipse, out, WORLD_UP, width, height, CAMERA_FOV, cassini.radius)
      : Math.hypot(extent, extent * 2.85 / Math.max(0.15, Math.min(1, width / Math.max(1, height))));
    return out.multiplyScalar(Math.min(MAX_CAMERA_DISTANCE, Math.max(7.8, fit)));
  }
  const margin = orbit.e > 0.9 ? 3 : 2.3;
  const dist = Math.min(MAX_CAMERA_DISTANCE, Math.max(3.4, extent * margin + 0.8));
  return toScene(propagate(orbit, t).eci, out, orbit.body.radius).normalize().add(new Vector3(0, 0.35, 0)).normalize().multiplyScalar(dist);
}

/** Позиции подписей (см. LabelLayer): спутник — над точкой, при наложении — в другие углы */
const SAT_OFFSETS = [
  [0, -1.3, 14, 0],
  [-1, -1.3, -14, 0],
  [0, 0.3, 14, 0],
  [-1, 0.3, -14, 0],
] as const;
const CASSINI_OFFSETS = [
  [0, -1.4, 37, -18],
  [-1, -1.4, -37, -18],
  [0, 0.2, 37, 18],
  [-1, 0.2, -37, 18],
  [-0.5, 0, 0, 58],
  [-0.5, -1, 0, -58],
] as const;
const NODE_OFFSETS = [
  [0, -1.1, 8, 0],
  [-1, -1.1, -8, 0],
  [0, 0.1, 8, 0],
] as const;
const REGION_OFFSETS = [OFFSET.center, OFFSET.above, OFFSET.below] as const;

/** Текстура 1×1 заданного цвета — заглушка до загрузки изображений. */
function solid(r: number, g: number, b: number) {
  const t = new DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, RGBAFormat);
  t.needsUpdate = true;
  return t;
}

/** Мягкое круглое пятно для спрайтов (спутник, Солнце): пиксели считаются сами, без градиента canvas. */
function glowTexture(inner: Rgba, outer: Rgba) {
  const size = 256;
  const t = new DataTexture(glowPixels(size, inner, outer), size, size, RGBAFormat);
  t.colorSpace = SRGBColorSpace;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Внешний вид тела на глобусе: дымка у края, сумерки, свечение атмосферы. */
const LOOK: Record<BodyId, { haze: [number, number, number]; hazeStrength: number; dusk: number; nightAmbient: number; atmo: [number, number, number] | null }> = {
  earth: { haze: [0.42, 0.66, 1.0], hazeStrength: 0.65, dusk: 1, nightAmbient: 0, atmo: [0.3, 0.58, 1.0] },
  moon: { haze: [0, 0, 0], hazeStrength: 0, dusk: 0, nightAmbient: 0.07, atmo: null },
  mars: { haze: [0.95, 0.62, 0.42], hazeStrength: 0.28, dusk: 0.5, nightAmbient: 0.06, atmo: [0.62, 0.36, 0.22] },
  venus: { haze: [0.98, 0.82, 0.48], hazeStrength: 0.55, dusk: 0.7, nightAmbient: 0.06, atmo: [0.92, 0.72, 0.34] },
  saturn: { haze: [0.79, 0.67, 0.48], hazeStrength: 0.24, dusk: 0.35, nightAmbient: 0.04, atmo: null },
  mercury: { haze: [0, 0, 0], hazeStrength: 0, dusk: 0, nightAmbient: 0.07, atmo: null },
};

const _m = new Matrix4();
const _ex = new Vector3();
const _ey = new Vector3();
const _ez = new Vector3();

/**
 * Ориентация шара тела в сцене: столбцы матрицы — оси вращающейся системы тела,
 * выраженные в инерциальной системе (поворот на S или W; у Марса — формула (20)). Для Земли и Луны это
 * поворот на S или W вокруг полюса, для Марса — ещё и поправка между полюсами IAU 2015/2009.
 */
function orientationOf(body: CentralBody, t: number, out: Quaternion): Quaternion {
  axisToScene(body.toInertial({ x: 1, y: 0, z: 0 }, t), _ex);
  axisToScene(body.toInertial({ x: 0, y: 0, z: 1 }, t), _ey);
  axisToScene(body.toInertial({ x: 0, y: -1, z: 0 }, t), _ez);
  return out.setFromRotationMatrix(_m.makeBasis(_ex, _ey, _ez));
}

function lineMaterial(color: string, width: number, opacity: number, dashed = false) {
  const m = new LineMaterial({ color: new Color(color).getHex(), linewidth: width, transparent: opacity < 1, opacity, dashed });
  // Без тональной коррекции сцены: она выбеливает цвета витков, а они должны совпадать с картой и легендой
  m.toneMapped = false;
  if (dashed) {
    m.dashSize = 0.022;
    m.gapSize = 0.016;
  }
  return m;
}

export function GlobeScene({ overlay, onReady, unfold }: { unfold: Unfold | null; overlay: React.RefObject<HTMLDivElement | null>; onReady?: () => void }) {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as OrbitControlsImpl | null;
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const camMode = useAppStore((s) => s.camera);
  const orbit = useAppStore((s) => s.orbit);
  const record = useAppStore((s) => s.record);
  const showCassini = !!record && ownLook(record.elements) === 'cassini';
  /** «Вид с борта»: камера на спутнике смотрит вниз, на подспутниковую точку. */
  const board = camMode === 'board';

  // Режим «по требованию»: новый кадр — при изменении состояния (слои, спутник, скорость), когда ход времени
  // заметно сдвинул картинку (frameRate.ts), после каждой перерисовки компонента (загрузились текстуры)
  // и когда догрузились шрифты подписей
  const drawn = useRef({ time: Number.NaN, at: 0, stepMs: 0 });

  // Узкая высокая панель (телефон): угол обзора задан по горизонтали, иначе тело не помещается по ширине
  // В виде с борта угол обзора задаёт цикл кадра (boardView.ts); после выхода — снова обычный
  useEffect(() => {
    const cam = camera as PerspectiveCamera;
    if (board || !showCassini) cam.clearViewOffset();
    if (board || size.width <= 0 || size.height <= 0) return;
    const aspect = size.width / size.height;
    const half = (CAMERA_FOV / 2) * (Math.PI / 180);
    cam.fov = aspect < 1 ? (2 * Math.atan(Math.tan(half) / aspect) * 180) / Math.PI : CAMERA_FOV;
    if (showCassini) {
      const { shiftY } = cassiniFrame(size.width, size.height);
      cam.setViewOffset(size.width, size.height, 0, -shiftY, size.width, size.height);
    }
    cam.updateProjectionMatrix();
    invalidate();
  }, [camera, size.width, size.height, invalidate, board, showCassini]);
  useEffect(
    () =>
      useAppStore.subscribe((s, p) => {
        const d = drawn.current;
        if (s.simTime === p.simTime || frameDue(s.speed, Math.abs(s.simTime - d.time), performance.now() - d.at, d.stepMs)) invalidate();
      }),
    [invalidate],
  );
  useEffect(() => {
    invalidate();
  });
  useEffect(() => {
    document.fonts?.ready.then(() => invalidate());
  }, [invalidate]);
  // Глобус снова показан: пока он был скрыт, кадры не рисовались
  const frameloop = useThree((s) => s.frameloop);
  useEffect(() => {
    if (frameloop !== 'never') invalidate();
  }, [frameloop, invalidate]);

  const layers = useAppStore((s) => s.layers);
  const quality = useAppStore((s) => s.quality);
  const revsBack = useAppStore((s) => s.revsBack);
  const revsForward = useAppStore((s) => s.revsForward);
  const bodyId = useAppStore((s) => s.body);
  const venusCloudsWanted = bodyId === 'venus' && layers.venusClouds && layers.imagery;
  const winterTheme = useAppStore((s) => s.winterTheme);
  const tex = useEarthTextures(quality, gl, bodyId, venusCloudsWanted, winterTheme);
  const polarRatio = bodyId === 'saturn' ? SATURN_POLAR_RATIO : 1;
  const saturnGeometry = useMemo(() => bodyId === 'saturn' ? saturnGlobeGeometry() : null, [bodyId]);
  useEffect(() => () => saturnGeometry?.dispose(), [saturnGeometry]);

  const earthGroup = useRef<Group>(null!);
  const satGroup = useRef<Group>(null!);
  /** Модель аппарата (satelliteModel.ts) и свет Солнца для неё; Земля и линии светом не освещаются. */
  const satModel = useMemo(() => createSatelliteModel(), []);
  /** Своя модель МКС (issModel.ts) — вместо общей модели аппарата. */
  const issModel = useMemo(() => createIssModel(), []);
  /** Свои модели первых аппаратов (historicModels.ts): «Восток» и Спутник-1. */
  const vostokModel = useMemo(() => createVostokModel(), []);
  const sputnikModel = useMemo(() => createSputnikModel(), []);
  const cassiniModel = useMemo(() => showCassini ? createCassiniModel() : null, [showCassini]);
  const cassiniRadius = useMemo(() => cassiniModel ? cassiniModelRadius(cassiniModel) : 0, [cassiniModel]);
  useEffect(() => () => {
    if (cassiniModel) disposeCassiniModel(cassiniModel);
  }, [cassiniModel]);
  /** Естественные спутники (Луна, Фобос, Деймос) — тела вместо модели аппарата (naturalModel.ts). */
  const naturalModels = useMemo(() => createNaturalModels(), []);
  useEffect(() => {
    const moon = naturalModels.moon;
    moon.userData.disposed = false;
    return () => {
      moon.userData.disposed = true;
      const geometries = new Set<ThreeMesh['geometry']>();
      const materials = new Set<Exclude<ThreeMesh['material'], unknown[]>>();
      for (const model of [satModel, issModel, vostokModel, sputnikModel, ...Object.values(naturalModels)]) {
        model.traverse((object) => {
          if (!(object instanceof ThreeMesh)) return;
          geometries.add(object.geometry);
          for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
        });
      }
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) {
        if (material instanceof MeshStandardMaterial) material.map?.dispose();
        material.dispose();
      }
    };
  }, [satModel, issModel, vostokModel, sputnikModel, naturalModels]);
  const satGlow = useRef<Sprite>(null!);
  const sunLight = useRef<DirectionalLight>(null!);
  const sunSprite = useRef<Sprite>(null!);
  const subMarker = useRef<Mesh>(null!);
  const atmosphere = useRef<Mesh>(null!);
  const startMarker = useRef<Mesh>(null!);
  const endMarker = useRef<Mesh>(null!);
  const labelLayer = useRef<LabelLayer | null>(null);

  // Материалы с шейдерами и динамические линии создаются один раз
  const blank = useMemo(() => ({ day: solid(14, 32, 60), black: solid(0, 0, 0), flat: solid(128, 128, 255) }), []);
  const mats = useMemo(() => {
    const sunDir = { value: new Vector3(1, 0, 0) };
    const cloudShift = { value: 0 };
    const cloudsMap = { value: blank.black };
    const nightOn = { value: 1 };
    return {
      earth: new ShaderMaterial({
        ...earthShader,
        uniforms: {
          dayMap: { value: blank.day },
          nightMap: { value: blank.black },
          normalMap: { value: blank.flat },
          specMap: { value: blank.black },
          cloudsMap,
          sunDir,
          cloudShift,
          dayShift: { value: 0 },
          cloudsOn: { value: 1 },
          nightOn,
          normalStrength: { value: 0.9 },
          hazeColor: { value: new Vector3(0.42, 0.66, 1.0) },
          hazeStrength: { value: 0.65 },
          duskStrength: { value: 1 },
          nightAmbient: { value: 0 },
        },
      }),
      clouds: new ShaderMaterial({ ...cloudsShader, uniforms: { cloudsMap, sunDir, cloudShift }, transparent: true, depthWrite: false }),
      rings: saturnRingMaterial(sunDir, nightOn),
      atmosphere: new ShaderMaterial({
        ...atmosphereShader,
        uniforms: { sunDir, atmoColor: { value: new Vector3(0.3, 0.58, 1.0) } },
        side: BackSide,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    };
  }, [blank]);

  const lines = useMemo(
    () => ({
      past: new DynamicLine(MAX_WINDOW_POINTS, lineMaterial(ORBIT_COLOR, 1.6, 0.95)),
      future: new DynamicLine(MAX_WINDOW_POINTS, lineMaterial(ORBIT_COLOR, 1.8, 0.95, true)),
      radius: new DynamicLine(2, lineMaterial(SAT_COLOR, 1, 0.45)),
    }),
    [],
  );
  const sprites = useMemo(
    () => ({
      sat: glowTexture([255, 236, 200, 1], [255, 181, 71, 0.45]),
      sun: glowTexture([255, 250, 235, 1], [255, 200, 110, 0.35]),
    }),
    [],
  );
  useEffect(() => () => {
    for (const material of Object.values(mats)) material.dispose();
    for (const texture of [...Object.values(blank), ...Object.values(sprites)]) texture.dispose();
    for (const line of Object.values(lines)) {
      line.geometry.dispose();
      (line.material as LineMaterial).dispose();
    }
  }, [mats, blank, sprites, lines]);
  const trackCache = useMemo(() => new TrackCache(), []);
  /** Начала следующих витков (в ГСК) — для подписей «+k»; null — узла нет в окне. */
  const nodeLocal = useRef<(Vector3 | null)[]>([]);

  // Подстановка загруженных текстур; огни городов, океаны, рельеф и облака Земли — только у Земли,
  // а у Венеры по переключателю подставляется плотный облачный покров
  const venusCloudsReady = useRef(false);
  useEffect(() => {
    const u = mats.earth.uniforms;
    const earth = bodyId === 'earth';
    const venusCloudsOn = bodyId === 'venus' && layers.venusClouds && layers.imagery && !!tex.venusClouds;
    venusCloudsReady.current = venusCloudsOn;
    const dayTex = venusCloudsOn ? tex.venusClouds : tex.day;
    u.dayMap.value = dayTex ?? blank.day;
    if (!venusCloudsOn) u.dayShift.value = 0;
    u.nightMap.value = earth && tex.night ? tex.night : blank.black;
    u.normalMap.value = earth && tex.normal ? tex.normal : blank.flat;
    u.specMap.value = earth && tex.specular ? tex.specular : blank.black;
    u.cloudsMap.value = tex.clouds ?? blank.black;
    const look = LOOK[bodyId];
    u.hazeColor.value.set(...look.haze);
    u.hazeStrength.value = look.hazeStrength;
    u.duskStrength.value = look.dusk;
    u.nightAmbient.value = look.nightAmbient;
    if (look.atmo) mats.atmosphere.uniforms.atmoColor.value.set(...look.atmo);
  }, [tex.day, tex.night, tex.normal, tex.specular, tex.clouds, tex.venusClouds, layers.venusClouds, layers.imagery, mats, bodyId, blank]);

  // Глобус готов, когда загружен хотя бы первый (лёгкий) снимок поверхности или облаков Венеры
  useEffect(() => {
    if (tex.day || tex.venusClouds) onReady?.();
  }, [tex.day, tex.venusClouds, onReady]);

  useEffect(() => {
    mats.earth.uniforms.cloudsOn.value = layers.clouds && bodyId === 'earth' ? 1 : 0;
    mats.earth.uniforms.nightOn.value = layers.night ? 1 : 0;
  }, [layers.clouds, layers.night, mats, bodyId]);

  // Статичные элементы орбиты (в АГЭСК эллипс неподвижен)
  const geometry = useMemo(() => {
    if (!orbit) return null;
    const R = orbit.body.radius;
    const pts = orbitEllipse(orbit, 360).map((p) => toScene(p, new Vector3(), R));
    const at = (theta: number) => toScene(positionAtTrueAnomaly(orbit, theta), new Vector3(), R);
    return {
      ellipse: pts,
      ascNode: at(-orbit.omega),
      descNode: at(Math.PI - orbit.omega),
      perigee: at(0),
      apogee: at(Math.PI),
      normal: new Vector3(Math.sin(orbit.raan) * Math.sin(orbit.i), Math.cos(orbit.i), Math.cos(orbit.raan) * Math.sin(orbit.i)).normalize(),
    };
  }, [orbit]);

  const equator = useMemo(() => Array.from({ length: 181 }, (_, k) => new Vector3(Math.cos((k * 2 * Math.PI) / 180) * 1.0015, 0, Math.sin((k * 2 * Math.PI) / 180) * 1.0015)), []);

  // Подписи: слой DOM поверх холста. Создаётся в цикле кадра, когда контейнер уже в документе
  // (дочерние элементы <Canvas> монтируются отдельным реконсилером, порядок эффектов не гарантирован).
  const labelSpecs = useRef<LabelSpec[]>([]);
  useEffect(
    () => () => {
      labelLayer.current?.dispose();
      labelLayer.current = null;
    },
    [],
  );

  // Регионы Луны и Марса — только подписи (контуры убраны)
  const regionsOn = layers.regions && bodyId !== 'earth';

  useEffect(() => {
    const specs: LabelSpec[] = [];
    const fixed = (v: Vector3) => (out: Vector3) => out.copy(v);
    const onEarth = (v: Vector3) => (out: Vector3) => earthGroup.current.localToWorld(out.copy(v));
    if (orbit) {
      specs.push({
        id: 'sat',
        text: record ? `${labelTitle(record.elements)}, ${fmt(propagate(orbit, useAppStore.getState().simTime).h, 0)} км` : '',
        className: 'globe-label sat',
        // В виде с борта камера стоит на самом спутнике: подпись — у подспутниковой точки, в центре кадра
        anchor: (out) =>
          useAppStore.getState().camera === 'board' ? earthGroup.current.localToWorld(out.copy(subMarker.current.position)) : out.copy(satGroup.current.position),
        priority: 0,
        always: true,
        offsets: showCassini && !board ? CASSINI_OFFSETS : SAT_OFFSETS,
      });
    }
    if (orbit) {
      // Длительность окна трассы подписана на карте; на глобусе концы отмечены только точками
      // Начала следующих витков
      const forward = Math.ceil(trackSpan(orbit, revsBack, revsForward).forward);
      for (let k = 1; k <= forward; k++) {
        specs.push({
          id: `node-${k}`,
          text: `+${k}`,
          className: 'globe-label node',
          color: revolutionColor(k),
          anchor: (out) => {
            const p = nodeLocal.current[k];
            return p ? earthGroup.current.localToWorld(out.copy(p)) : null;
          },
          priority: 2,
          offsets: NODE_OFFSETS,
        });
      }
    }
    if (layers.cities) {
      for (const c of placesFor(bodyId, record?.elements.noradId).filter((x) => x.highlight)) {
        specs.push({
          id: `city-${c.name}`,
          text: c.name,
          className: 'globe-label ru',
          anchor: onEarth(geoToLocal(c.lat, c.lon, 1.001)),
          priority: 3,
          offsets: c.labelSide === 'left' ? [OFFSET.left, OFFSET.right] : [OFFSET.right, OFFSET.left],
        });
      }
    }
    if (regionsOn) {
      const minKm = bodyId === 'moon' ? 400 : bodyId === 'venus' ? 2800 : bodyId === 'mercury' ? 700 : 1200;
      for (const r of REGIONS[bodyId].filter((x) => x.diameterKm >= minKm)) {
        specs.push({
          id: `region-${r.name}`,
          text: r.title,
          className: `globe-label region region-${r.kind}`,
          anchor: onEarth(geoToLocal(r.lat, r.lon, 1.002)),
          priority: 5,
          offsets: REGION_OFFSETS,
          minFacing: 0.3,
        });
      }
    }
    if (layers.helpers && geometry && orbit && !board) {
      const helper = (id: string, text: string, at: Vector3) => specs.push({ id, text, className: 'globe-label helper', anchor: fixed(at), priority: 4 });
      helper('aries', bodyId === 'earth' ? '♈ ось x' : 'ось x — узел экватора', new Vector3(1.95, 0, 0));
      helper('pole', 'ось z', new Vector3(0, 1.5, 0));
      helper('asc', '☊ восходящий узел', geometry.ascNode);
      helper('desc', '☋', geometry.descNode);
      if (orbit.e > 0.01) {
        helper('peri', bodyId === 'earth' ? 'перигей' : 'перицентр', geometry.perigee);
        helper('apo', bodyId === 'earth' ? 'апогей' : 'апоцентр', geometry.apogee);
      }
    }
    labelSpecs.current = specs;
    labelLayer.current?.setSpecs(specs);
  }, [orbit, record, geometry, layers.cities, layers.helpers, revsBack, revsForward, bodyId, regionsOn, board, showCassini]);

  // Приближение в виде с борта: множитель к углу обзора (колёсико, щипок, «+» и «−»)
  const boardZoom = useRef(1);
  const zoomBoard = useMemo(
    () => (factor: number) => {
      boardZoom.current = clampZoom(boardZoom.current * factor);
      invalidate();
    },
    [invalidate],
  );
  useEffect(() => {
    if (!board) return;
    const el = gl.domElement;
    let gestureZoom: number | null = null;
    let pinch: { dist: number; zoom: number } | null = null;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (pinch || gestureZoom !== null) return;
      // Щипок на трекпаде приходит колёсиком с ctrlKey — он чувствительнее, шаг крупнее
      zoomBoard(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    };
    // Щипок двумя пальцами на телефоне
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        gestureZoom = null;
        pinch = { dist: spread(e.touches), zoom: boardZoom.current };
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      boardZoom.current = clampZoom((pinch.zoom * pinch.dist) / Math.max(1, spread(e.touches)));
      invalidate();
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch = null;
    };
    // Safari на Mac: щипок на трекпаде — отдельные события gesture*
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      if (pinch) return;
      gestureZoom = boardZoom.current;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      if (pinch || gestureZoom === null) return;
      const scale = (e as Event & { scale?: number }).scale ?? 1;
      boardZoom.current = clampZoom(gestureZoom / Math.max(0.01, scale));
      invalidate();
    };
    const onGestureEnd = () => { gestureZoom = null; };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    el.addEventListener('gestureend', onGestureEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
    };
  }, [board, gl, invalidate, zoomBoard]);

  // Ручное управление прерывает перелёт и сохраняет выбранный масштаб при смене размера панели.
  const manualCassini = useRef<typeof orbit>(null);
  const camAnim = useRef<{ from: Vector3; to: Vector3; start: number } | null>(null);
  useEffect(() => {
    if (!controls || !showCassini) return;
    const onStart = () => {
      manualCassini.current = orbit;
      camAnim.current = null;
    };
    controls.addEventListener('start', onStart);
    return () => controls.removeEventListener('start', onStart);
  }, [controls, orbit, showCassini]);

  // Клавиатура (альтернатива перетаскиванию): стрелки вращают камеру вокруг тела, «+» и «−» приближают.
  // Работает, когда фокус на области глобуса (Tab до неё); событие помечается, чтобы стрелки не сдвигали время.
  useEffect(() => {
    const STEP = 0.12; // рад за нажатие
    // Обработчик — на самом контейнере глобуса: он срабатывает раньше глобальных сочетаний на window
    const host = gl.domElement.closest<HTMLElement>('[data-globe-keys]');
    if (!host) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (useAppStore.getState().camera === 'board') {
        // С борта камера не вращается: «+» и «−» меняют угол обзора, стрелки остаются времени
        if (e.key === '+' || e.key === '=') zoomBoard(0.8);
        else if (e.key === '-' || e.key === '−') zoomBoard(1 / 0.8);
        else return;
        e.preventDefault();
        return;
      }
      // Сферические координаты — относительно «верха» камеры: при слежении он повёрнут
      const toUp = new Quaternion().setFromUnitVectors(camera.up, WORLD_UP);
      const sph = new Spherical().setFromVector3(camera.position.clone().applyQuaternion(toUp));
      if (e.key === 'ArrowLeft') sph.theta -= STEP;
      else if (e.key === 'ArrowRight') sph.theta += STEP;
      else if (e.key === 'ArrowUp') sph.phi = Math.max(0.05, sph.phi - STEP);
      else if (e.key === 'ArrowDown') sph.phi = Math.min(Math.PI - 0.05, sph.phi + STEP);
      else if (e.key === '+' || e.key === '=') sph.radius = Math.max(1.15, sph.radius * 0.85);
      else if (e.key === '-' || e.key === '−') sph.radius = Math.min(MAX_CAMERA_DISTANCE, sph.radius / 0.85);
      else return;
      e.preventDefault();
      camAnim.current = null;
      if (showCassini) manualCassini.current = orbit;
      camera.position.setFromSpherical(sph).applyQuaternion(toUp.invert());
      camera.lookAt(0, 0, 0);
      controls?.update();
      invalidate();
    };
    host.addEventListener('keydown', onKey);
    return () => host.removeEventListener('keydown', onKey);
  }, [camera, controls, gl, invalidate, orbit, showCassini, zoomBoard]);

  // Плавная перестановка камеры при выборе нового спутника
  /** Перелёт камеры на борт: откуда начался; цель каждый кадр своя — спутник движется. */
  const boardAnim = useRef<{ pos: Vector3; quat: Quaternion; fov: number; start: number } | null>(null);
  const startBoardFlight = useMemo(
    () => () => {
      camAnim.current = null;
      boardAnim.current = matchMedia('(prefers-reduced-motion: reduce)').matches
        ? null
        : { pos: camera.position.clone(), quat: camera.quaternion.clone(), fov: (camera as PerspectiveCamera).fov, start: performance.now() };
      invalidate();
    },
    [camera, invalidate],
  );
  const fitWidth = bodyId === 'saturn' && frameloop !== 'never' ? size.width : 0;
  const fitHeight = bodyId === 'saturn' && frameloop !== 'never' ? size.height : 0;
  const previousOrbit = useRef<typeof orbit>(null);
  useEffect(() => {
    if (!orbit || !geometry) return;
    if (orbit.body.id === 'saturn' && (fitWidth <= 0 || fitHeight <= 0)) return;
    const newOrbit = previousOrbit.current !== orbit;
    previousOrbit.current = orbit;
    // С борта камера перелетает на новый спутник и остаётся на нём
    if (useAppStore.getState().camera === 'board') {
      if (newOrbit) startBoardFlight();
      return;
    }
    if ((!newOrbit && !showCassini) || (showCassini && manualCassini.current === orbit)) return;
    if (showCassini) camera.up.copy(WORLD_UP);
    const to = overviewPosition(orbit, useAppStore.getState().simTime, showCassini ? { width: fitWidth, height: fitHeight } : size,
      showCassini ? { ellipse: geometry.ellipse, radius: cassiniRadius } : undefined);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      camera.position.copy(to);
      camera.lookAt(0, 0, 0);
    } else {
      camAnim.current = { from: camera.position.clone(), to, start: performance.now() };
    }
    invalidate();
  }, [orbit, geometry, camera, startBoardFlight, showCassini, fitWidth, fitHeight, cassiniRadius, invalidate]);

  // Вход в вид с борта и выход из него
  const prevMode = useRef(camMode);
  useEffect(() => {
    const was = prevMode.current;
    prevMode.current = camMode;
    if (was === camMode) return;
    if (camMode === 'board') {
      boardZoom.current = 1;
      startBoardFlight();
      return;
    }
    if (was !== 'board') return;
    boardAnim.current = null;
    // «Верх» камеры — тот же, что был на экране (по ходу полёта): кадр не проворачивается рывком,
    // дальше он сам плавно встанет вдоль оси тела. Камера отлетает на обзорное место
    camera.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const o = useAppStore.getState().orbit;
    if (!o) return;
    const cassiniFit = showCassini && geometry ? { ellipse: geometry.ellipse, radius: cassiniRadius } : undefined;
    if (cassiniFit) {
      manualCassini.current = null;
      camera.up.copy(WORLD_UP);
    }
    const to = overviewPosition(o, useAppStore.getState().simTime, size, cassiniFit);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      camera.position.copy(to);
      camera.lookAt(0, 0, 0);
    } else {
      camAnim.current = { from: camera.position.clone(), to, start: performance.now() };
    }
    invalidate();
  }, [camMode, camera, startBoardFlight, invalidate]);

  const prevSatDir = useRef(new Vector3());
  const prevQ = useRef<Quaternion | null>(null);
  const lastLabelUpdate = useRef(0);
  /** Какой набор точек трассы сейчас в линиях. */
  const shownRevision = useRef(-1);
  const shownRevs = useRef<Revolutions | null>(null);
  const buf = useMemo(
    () => ({
      past: new Float32Array(MAX_WINDOW_POINTS * 3),
      future: new Float32Array(MAX_WINDOW_POINTS * 3),
      pastRgb: new Float32Array(MAX_WINDOW_POINTS * 3),
      futureRgb: new Float32Array(MAX_WINDOW_POINTS * 3),
      radius: new Float32Array(6),
    }),
    [],
  );
  /** Цвета витков в линейном пространстве (для цветов вершин линии). */
  const revColor = useMemo(() => {
    const cache = new Map<number, Color>();
    return (offset: number) => {
      const key = offset < 0 ? -1 : offset;
      let c = cache.get(key);
      if (!c) cache.set(key, (c = new Color(revolutionColor(key))));
      return c;
    };
  }, []);
  const tmp = useMemo(() => ({ v: new Vector3(), w: new Vector3(), f: new Vector3(), n: new Vector3(), m: new Matrix4(), q: new Quaternion(), q2: new Quaternion(), q3: new Quaternion() }), []);
  const bt = useMemo(() => ({ q: new Quaternion(), m: new Matrix4(), a: new Vector3(), b: new Vector3() }), []);

  useFrame(() => {
    const st = useAppStore.getState();
    const t = st.simTime;
    const b = BODIES[st.body];
    drawn.current.time = t;
    drawn.current.at = performance.now();
    // Шар тела повёрнут из инерциальной системы во вращающуюся (S или W, для Марса — с поправкой полюса)
    const orient = orientationOf(b, t, tmp.q2);
    earthGroup.current.quaternion.copy(orient);

    const sd = b.sunDirection(t);
    mats.earth.uniforms.sunDir.value.set(sd.x, sd.z, -sd.y);
    mats.earth.uniforms.cloudShift.value = -((t / 86_400_000) * 0.02) % 1;
    mats.earth.uniforms.dayShift.value = venusCloudsReady.current ? venusCloudShift(t) : 0;
    sunSprite.current.position.set(sd.x * 420, sd.z * 420, -sd.y * 420);
    sunLight.current.position.set(sd.x * 10, sd.z * 10, -sd.y * 10);

    // Анимация камеры к новому спутнику
    const anim = camAnim.current;
    if (anim) {
      const k = Math.min(1, (performance.now() - anim.start) / 1100);
      const e = 1 - Math.pow(1 - k, 3);
      const fromLen = anim.from.length();
      const toLen = anim.to.length();
      tmp.v.copy(anim.from).normalize().lerp(tmp.w.copy(anim.to).normalize(), e).normalize();
      camera.position.copy(tmp.v.multiplyScalar(fromLen + (toLen - fromLen) * e));
      camera.lookAt(0, 0, 0);
      if (k >= 1) camAnim.current = null;
      else invalidate(); // анимация идёт — нужен следующий кадр
    }

    const o = st.orbit;
    if (o) {
      const s = propagate(o, t);
      const satPos = toScene(s.eci, tmp.v, b.radius);
      satGroup.current.position.copy(satPos);
      const dir = tmp.w.copy(satPos).normalize();

      // Модель аппарата: вперёд — по скорости, верх — от центра тела, панели — вдоль нормали к орбите.
      // На экране она одного размера (около 44 пикселей) при любом приближении камеры
      const fwd = axisToScene(s.vEci, tmp.f);
      fwd.addScaledVector(dir, -fwd.dot(dir)).normalize();
      const side = tmp.n.crossVectors(fwd, dir);
      satModel.quaternion.setFromRotationMatrix(tmp.m.makeBasis(fwd, dir, side));
      issModel.quaternion.copy(satModel.quaternion);
      vostokModel.quaternion.copy(satModel.quaternion);
      sputnikModel.quaternion.copy(satModel.quaternion);
      const ppu = pixelsPerUnit(size.height, (camera as PerspectiveCamera).fov, Math.max(0.05, camera.position.distanceTo(satPos)));
      satModel.scale.setScalar(44 / SATELLITE_SPAN / ppu);
      // МКС чуть крупнее (около 52 пикселей вдоль фермы): у неё больше мелких частей
      issModel.scale.setScalar(52 / ISS_SPAN / ppu);
      vostokModel.scale.setScalar(52 / VOSTOK_SPAN / ppu);
      sputnikModel.scale.setScalar(48 / SPUTNIK_SPAN / ppu);
      // Естественный спутник: настоящий размер, но не меньше нескольких пикселей — иначе издали его не видно
      const natural = st.record ? naturalSatellite(st.record.elements) : null;
      // С борта камера стоит на самом аппарате: его модель, свечение и радиус-вектор не рисуются
      const onBoard = st.camera === 'board';
      const own = st.record ? ownLook(st.record.elements) : null;
      satModel.visible = !natural && (!own || (own === 'cassini' && !cassiniModel)) && !onBoard;
      issModel.visible = own === 'iss' && !onBoard;
      vostokModel.visible = own === 'vostok' && !onBoard;
      sputnikModel.visible = own === 'sputnik' && !onBoard;
      if (cassiniModel) {
        cassiniModel.visible = own === 'cassini' && !onBoard;
        // Ориентация условная, с небольшим разворотом тарелки для различимого силуэта.
        cassiniModel.quaternion.copy(satModel.quaternion);
        cassiniModel.rotateX(-1.17);
        cassiniModel.rotateY(2.65);
      }
      satGlow.current.visible = !natural && own !== 'cassini' && !onBoard;
      for (const [kind, mesh] of Object.entries(naturalModels)) mesh.visible = kind === natural && !onBoard;
      lines.radius.visible = !onBoard;
      // Пунктир будущей трассы: с борта штрихи короче — иначе первый штрих на полэкрана, а за ним «обрыв»
      const cameraDistance = camera.position.length();
      const surfaceRadius = radialScale(camera.position.y / Math.max(1e-6, cameraDistance), polarRatio);
      (lines.future.material as LineMaterial).dashScale = onBoard
        ? boardDashScale(cameraDistance - surfaceRadius, boardHalfAngle(cameraDistance / surfaceRadius, boardZoom.current))
        : 1;
      subMarker.current.visible = !onBoard;
      if (natural) {
        if (natural === 'moon') loadMoonSurface(naturalModels.moon, invalidate);
        placeNatural(naturalModels[natural], natural, dir, side, 1 / b.radius, ppu);
      }
      // Быстрее всего на экране движется спутник или поверхность под ним — считаем по ближнему из них
      const nearest = onBoard
        ? Math.max(0.002, cameraDistance - surfaceRadius)
        : Math.max(0.15, Math.min(camera.position.length() - 1, camera.position.distanceTo(satPos)));
      drawn.current.stepMs = simMsPerShift((s.V / b.radius) * pixelsPerUnit(size.height, (camera as PerspectiveCamera).fov, nearest));

      if (onBoard) {
        // Вид с борта: камера в точке спутника смотрит вниз (на подспутниковую точку),
        // верх кадра — по ходу полёта, так что поверхность проплывает сверху вниз
        const cam = camera as PerspectiveCamera;
        const goal = bt.q.setFromRotationMatrix(bt.m.makeBasis(side, fwd, dir));
        const goalFov = boardFov(satPos.length(), size.width / size.height, boardZoom.current);
        const fl = boardAnim.current;
        if (fl) {
          const k = Math.min(1, (performance.now() - fl.start) / BOARD_FLIGHT_MS);
          const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
          // Перелёт по дуге вокруг тела (направление и расстояние отдельно), а не напрямик сквозь него
          const fromLen = fl.pos.length();
          const toLen = satPos.length();
          bt.a.copy(fl.pos).normalize().lerp(bt.b.copy(satPos).normalize(), e).normalize();
          camera.position.copy(bt.a.multiplyScalar(fromLen + (toLen - fromLen) * e));
          camera.quaternion.slerpQuaternions(fl.quat, goal, e);
          cam.fov = Math.exp(Math.log(fl.fov) + (Math.log(goalFov) - Math.log(fl.fov)) * e);
          if (k >= 1) boardAnim.current = null;
          else invalidate();
        } else {
          camera.position.copy(satPos);
          camera.quaternion.copy(goal);
          cam.fov = goalFov;
        }
        cam.updateProjectionMatrix();
      } else if (!anim) {
        // Режимы камеры: за спутником / вместе с Землёй
        if (st.camera === 'follow' && prevSatDir.current.lengthSq() > 0) {
          // Камера поворачивается вместе со своим «верхом», как одно целое со спутником.
          // Если «верх» оставить вдоль оси тела, картинка резко проворачивается у полюсов.
          tmp.q.setFromUnitVectors(prevSatDir.current, dir);
          camera.position.applyQuaternion(tmp.q);
          camera.up.applyQuaternion(tmp.q);
        } else if (st.camera === 'earth' && prevQ.current) {
          // Поворот тела за кадр: q_тек · q_пред⁻¹
          tmp.q.copy(orient).multiply(tmp.q3.copy(prevQ.current).invert());
          camera.position.applyQuaternion(tmp.q);
        }
        // Слежение выключено — «верх» плавно возвращается к оси тела
        const uprighting = st.camera !== 'follow' && camera.up.y < 0.999999;
        const reducedMotion = uprighting && matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (uprighting) {
          camera.up.applyQuaternion(tmp.q.setFromUnitVectors(camera.up, WORLD_UP).slerp(NO_ROTATION, reducedMotion ? 0 : 0.88));
          if (camera.up.y >= 0.999999) camera.up.copy(WORLD_UP);
          invalidate();
        }
        if (st.camera !== 'free' || uprighting) controls?.update();
      }
      prevSatDir.current.copy(dir);
      prevQ.current = (prevQ.current ?? new Quaternion()).copy(orient);

      if (cassiniModel?.visible) {
        // Камера смотрит в центр тела. Масштаб считаем по глубине в кадре, включая позиции близко к краям.
        const distance = camera.position.length();
        const depth = Math.max(0.05, distance - camera.position.dot(satPos) / distance);
        const screenPpu = pixelsPerUnit(size.height, (camera as PerspectiveCamera).fov, depth);
        cassiniModel.scale.setScalar(cassiniFrame(size.width, size.height).modelPxPerUnit / screenPpu);
      }

      // Радиус-вектор r: от центра Земли к спутнику
      buf.radius[3] = satPos.x;
      buf.radius[4] = satPos.y;
      buf.radius[5] = satPos.z;
      lines.radius.setPoints(buf.radius, 2);

      // Трасса (в ГСК, внутри группы Земли), цвет — по номеру витка. Пересобирается, когда окно
      // сдвинулось на шаг сетки; в остальных кадрах меняется только точка под спутником
      const span = trackSpan(o, st.revsBack, st.revsForward);
      const source = orbitSource(o);
      const w = trackCache.get(source, t, span.back, span.forward);
      if (!w) {
        lines.past.setPoints([], 0);
        lines.future.setPoints([], 0);
        shownRevision.current = -1;
        shownRevs.current = null;
        nodeLocal.current = [];
        startMarker.current.visible = false;
        endMarker.current.visible = false;
        subMarker.current.visible = false;
      } else {
        endMarker.current.visible = true;
        if (w.revision === shownRevision.current && shownRevs.current?.offsetAt(t) === 0) {
          geoToLocal(w.current.lat, w.current.lon, TRACK_R, tmp.v, polarRatio);
          lines.past.moveLast(tmp.v.x, tmp.v.y, tmp.v.z);
          lines.future.moveFirst(tmp.v.x, tmp.v.y, tmp.v.z);
        } else {
          shownRevision.current = w.revision;
          const revs = new Revolutions(o, t, span.back, span.forward);
          shownRevs.current = revs;
          const fill = (pts: TrackWindow['past'], arr: Float32Array, rgb: Float32Array) => {
            const n = Math.min(pts.length, MAX_WINDOW_POINTS);
            for (let k = 0; k < n; k++) {
              geoToLocal(pts[k].lat, pts[k].lon, TRACK_R, tmp.v, polarRatio);
              arr[k * 3] = tmp.v.x;
              arr[k * 3 + 1] = tmp.v.y;
              arr[k * 3 + 2] = tmp.v.z;
              const c = revColor(revs.offsetAt(pts[k].timeMs));
              rgb[k * 3] = c.r;
              rgb[k * 3 + 1] = c.g;
              rgb[k * 3 + 2] = c.b;
            }
            return n;
          };
          lines.past.setPoints(buf.past, fill(w.past, buf.past, buf.pastRgb), buf.pastRgb);
          lines.future.setPoints(buf.future, fill(w.future, buf.future, buf.futureRgb), buf.futureRgb);
          const first = w.past[0];
          const last = w.future[w.future.length - 1];
          geoToLocal(first.lat, first.lon, TRACK_R, startMarker.current.position, polarRatio);
          geoToLocal(last.lat, last.lon, TRACK_R, endMarker.current.position, polarRatio);
          startMarker.current.visible = w.past.length > 1;

          // Начала следующих витков: точные подспутниковые точки в моменты восходящих узлов
          const windowEnd = t + span.forward * o.T * 1000;
          nodeLocal.current = [];
          for (const n of revs.nodes) {
            if (n <= t || n > windowEnd) continue;
            const p = source.at(n);
            if (p) nodeLocal.current[revs.offsetAt(n)] = geoToLocal(p.lat, p.lon, TRACK_R, undefined, polarRatio);
          }
        }

        // Подспутниковая точка
        subMarker.current.position.copy(geoToLocal(w.current.lat, w.current.lon, 1.003, tmp.w, polarRatio));
      }

      // Подпись спутника (10 раз в секунду)
      const now = performance.now();
      if (!st.playing || now - lastLabelUpdate.current > 100) {
        lastLabelUpdate.current = now;
        const title = st.record ? labelTitle(st.record.elements) : '';
        labelLayer.current?.setText('sat', `${title}, ${fmt(s.h, 0)} км`);
      }
    } else {
      drawn.current.stepMs = Infinity;
    }

    if (!labelLayer.current && overlay.current) {
      labelLayer.current = new LabelLayer(overlay.current);
      labelLayer.current.setSpecs(labelSpecs.current);
    }
    // Атмосфера — шар вокруг тела; камера с борта низкого спутника оказывается внутри него
    atmosphere.current.visible = !!LOOK[st.body].atmo && !(st.camera === 'board' && camera.position.length() < ATMOSPHERE_R);
    // Подписи — по положению камеры и тела в этом кадре, а не в прошлом: с борта камера летит вместе
    // со спутником, и при ускорении подпись иначе отстаёт от точки на десятки километров
    camera.updateMatrixWorld();
    earthGroup.current.updateMatrixWorld();
    const reserve = showCassini && !board ? {
      centerRadiusPx: SATURN_RING_OUTER * pixelsPerUnit(size.height, (camera as PerspectiveCamera).fov, camera.position.length()),
      top: cassiniFrame(size.width, size.height).top,
    } : undefined;
    labelLayer.current?.update(camera, size.width, size.height, polarRatio, reserve);
  });

  const places = placesFor(bodyId, record?.elements.noradId);
  const ruCities = places.filter((c) => c.highlight);
  const capitals = places.filter((c) => !c.highlight);

  return (
    <>
      {unfold && <UnfoldSurface transition={unfold} planet={earthGroup} polarRatio={polarRatio} ready={!!(tex.day || tex.venusClouds)} />}
      <OrbitControls makeDefault enabled={!board} enableDamping dampingFactor={0.08} enablePan={false} minDistance={1.15} maxDistance={MAX_CAMERA_DISTANCE} rotateSpeed={0.5} zoomSpeed={0.8} />

      {/* Звёздное небо — неподвижно в АГЭСК */}
      {tex.stars && (
        <mesh renderOrder={-10}>
          <sphereGeometry args={[1500, 64, 32]} />
          <meshBasicMaterial map={tex.stars} side={BackSide} depthWrite={false} toneMapped={false} color="#8f8f8f" />
        </mesh>
      )}

      <sprite ref={sunSprite} scale={[60, 60, 1]}>
        <spriteMaterial map={sprites.sun} blending={AdditiveBlending} depthWrite={false} toneMapped={false} />
      </sprite>

      {saturnGeometry && (
        <mesh material={mats.rings} rotation-x={-Math.PI / 2} renderOrder={1}>
          <ringGeometry args={[SATURN_RING_INNER, SATURN_RING_OUTER, 384]} />
        </mesh>
      )}

      {/* Земля: ГСК, повёрнута на звёздное время S */}
      <group ref={earthGroup}>
        <mesh material={mats.earth}>
          {saturnGeometry ? <primitive object={saturnGeometry} attach="geometry" /> : <sphereGeometry args={[1, 256, 256]} />}
        </mesh>
        {layers.clouds && bodyId === 'earth' && (
          <mesh material={mats.clouds} renderOrder={2}>
            <sphereGeometry args={[1.006, 192, 96]} />
          </mesh>
        )}
        <primitive object={lines.past} />
        <primitive object={lines.future} />
        <mesh ref={startMarker}>
          <sphereGeometry args={[0.005, 12, 8]} />
          <meshBasicMaterial color={ORBIT_COLOR} toneMapped={false} transparent opacity={0.6} />
        </mesh>
        <mesh ref={endMarker}>
          <sphereGeometry args={[0.005, 12, 8]} />
          <meshBasicMaterial color={ORBIT_COLOR} toneMapped={false} />
        </mesh>
        <mesh ref={subMarker}>
          <sphereGeometry args={[0.007, 16, 12]} />
          <meshBasicMaterial color={SAT_COLOR} toneMapped={false} />
        </mesh>

        {layers.cities &&
          capitals.map((c) => (
            // У столиц на глобусе подписей нет — точки маленькие и тусклые, чтобы не выглядеть мусором
            <mesh key={c.name} position={geoToLocal(c.lat, c.lon, 1.001)}>
              <sphereGeometry args={[0.003, 8, 6]} />
              <meshBasicMaterial color="#ffffff" toneMapped={false} transparent opacity={0.5} />
            </mesh>
          ))}
        {layers.cities &&
          ruCities.map((c) => {
            const p = geoToLocal(c.lat, c.lon, 1.001);
            return (
              <group key={c.name} position={p}>
                <mesh>
                  <sphereGeometry args={[0.008, 12, 8]} />
                  <meshBasicMaterial color="#ff5d5d" toneMapped={false} />
                </mesh>
              </group>
            );
          })}
      </group>

      {/* Атмосфера (в АГЭСК — сфера, поворот не важен) */}
      <mesh ref={atmosphere} material={mats.atmosphere}>
        <sphereGeometry args={[ATMOSPHERE_R, 96, 48]} />
      </mesh>

      {/* Орбита и вспомогательные построения; с борта они проходят через саму камеру и не рисуются */}
      {geometry && !board && (
        <>
          <Line points={geometry.ellipse} color={ORBIT_COLOR} lineWidth={1.5} transparent opacity={0.85} />
          {layers.helpers && (
            <>
              <Line points={equator} color="#c8dcff" lineWidth={1} transparent opacity={0.28} />
              <Line points={[new Vector3(0, -1.45, 0), new Vector3(0, 1.45, 0)]} color="#c8dcff" lineWidth={1} transparent opacity={0.35} />
              <Line points={[new Vector3(0, 0, 0), new Vector3(1.9, 0, 0)]} color="#ffd27a" lineWidth={1} transparent opacity={0.6} dashed dashSize={0.05} gapSize={0.04} />
              <Line points={[geometry.ascNode, geometry.descNode]} color={ORBIT_COLOR} lineWidth={1} transparent opacity={0.45} dashed dashSize={0.04} gapSize={0.04} />
              {orbit && orbit.e > 0.01 && (
                <Line points={[geometry.perigee, geometry.apogee]} color={SAT_COLOR} lineWidth={1} transparent opacity={0.4} dashed dashSize={0.04} gapSize={0.04} />
              )}
            </>
          )}
        </>
      )}

      {/* Свет для модели аппарата: Солнце и слабая подсветка ночной стороны */}
      <directionalLight ref={sunLight} intensity={2.6} />
      <ambientLight intensity={0.55} />

      {/* Спутник и радиус-вектор */}
      {orbit && (
        <>
          <primitive object={lines.radius} />
          <group ref={satGroup}>
            <primitive object={satModel} />
            <primitive object={issModel} />
            <primitive object={vostokModel} />
            <primitive object={sputnikModel} />
            {cassiniModel && <primitive object={cassiniModel} />}
            <primitive object={naturalModels.moon} />
            <primitive object={naturalModels.phobos} />
            <primitive object={naturalModels.deimos} />
            <primitive object={naturalModels.enceladus} />
            <primitive object={naturalModels.titan} />
            <sprite ref={satGlow} scale={[0.05, 0.05, 1]}>
              <spriteMaterial map={sprites.sat} blending={AdditiveBlending} depthWrite={false} sizeAttenuation={false} toneMapped={false} />
            </sprite>
          </group>
        </>
      )}
    </>
  );
}
