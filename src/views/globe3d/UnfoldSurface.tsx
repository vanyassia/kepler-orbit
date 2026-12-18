import { useFrame } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import {
  CanvasTexture, Euler, type Group, Matrix3, Matrix4, Mesh, PlaneGeometry, Quaternion, Scene,
  ShaderMaterial, Vector2, Vector3,
} from 'three';
import { useAppStore } from '../../state/store';
import { UNFOLD_MS, unfoldFrame, type Unfold } from '../unfold';

// У исходной сферы нулевой меридиан смотрит вдоль X, у плоской сетки — вдоль Z.
const meridian = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);

const vertexShader = /* glsl */ `
  uniform float curvature, perspective, scalePx, polarRatio;
  uniform mat3 rotation;
  uniform vec2 center, pixel;
  varying vec2 coord;
  varying float facing;
  void main() {
    coord = uv;
    vec2 angle = (uv - 0.5) * vec2(6.283185307, 3.141592654);
    // Распрямляем дуги обеих координат, сохраняя длину экватора и центрального
    // меридиана. При нулевой кривизне предел sin(k·a)/k равен a.
    float k = max(curvature, 0.0001);
    vec2 a = angle * k;
    vec3 n = vec3(cos(a.y) * sin(a.x), sin(a.y), cos(a.y) * cos(a.x));
    vec3 point = vec3(n.xy / k, curvature + (n.z - 1.0) / k);
    point.y *= mix(1.0, polarRatio, curvature);
    point = rotation * point;
    facing = dot(rotation * n, normalize(vec3(0., 0., 1.) - perspective * point));
    float w = 1.0 - perspective * point.z;
    gl_Position = vec4(pixel * (center * w + point.xy * scalePx), 0., w);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D surface;
  uniform float alpha, curvature;
  varying vec2 coord;
  varying float facing;
  void main() {
    vec3 c = texture2D(surface, coord).rgb;
    float rim = 1.0 - clamp(facing, 0.0, 1.0);
    c *= 1.0 - 0.38 * rim;
    c += vec3(0.20, 0.42, 0.72) * pow(rim, 3.0) * curvature;
    gl_FragColor = vec4(c, alpha);
  }
`;

/** Временная сцена в том же контексте WebGL. Снимок карты загружаем один раз за переход. */
function makeSheet(canvas: HTMLCanvasElement, polarRatio: number) {
  const texture = new CanvasTexture(canvas);
  const scene = new Scene();
  const background = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
    uniforms: { alpha: { value: 0 } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: 'uniform float alpha; void main() { gl_FragColor = vec4(vec3(4., 11., 24.) / 255., alpha); }',
    depthTest: false, transparent: true,
  }));
  const uniforms = {
    surface: { value: texture }, polarRatio: { value: polarRatio },
    curvature: { value: 1 }, perspective: { value: 0 }, scalePx: { value: 1 }, alpha: { value: 0 },
    rotation: { value: new Matrix3() }, pixel: { value: new Vector2() }, center: { value: new Vector2() },
  };
  const sheet = new Mesh(new PlaneGeometry(1, 1, 256, 128), new ShaderMaterial({
    uniforms, vertexShader, fragmentShader, depthTest: false, transparent: true,
  }));
  background.frustumCulled = sheet.frustumCulled = false;
  sheet.renderOrder = 1;
  scene.add(background, sheet);
  return {
    scene, uniforms, background,
    dispose() {
      texture.dispose();
      canvas.width = 0;
      for (const mesh of [sheet, background]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}

interface Props {
  transition: Unfold;
  planet: RefObject<Group>;
  polarRatio: number;
  ready: boolean;
}

export function UnfoldSurface({ transition, planet, polarRatio, ready }: Props) {
  const layer = useRef<ReturnType<typeof makeSheet> | null>(null);
  const progress = useRef(transition.fromMap ? 1 : 0);
  const last = useRef(0);
  const tmp = useMemo(() => ({ matrix: new Matrix4(), q: new Quaternion(), target: new Quaternion(), angles: new Euler() }), []);
  useLayoutEffect(() => {
    const pane = transition.pane.current;
    return () => {
      layer.current?.dispose();
      layer.current = null;
      pane?.style.removeProperty('--fold-opacity');
      pane?.style.removeProperty('--globe-ui');
    };
  }, [transition]);

  // Приоритет 1 — после обновления камеры и вращения планеты. Пока поверхность
  // закрывает экран, не рисуем под ней вторую, невидимую сцену со спутником.
  useFrame(({ gl, scene, camera, size, invalidate }) => {
    const map = transition.map.current;
    const pane = transition.pane.current;
    const toMap = useAppStore.getState().view === '2d';
    if (!map || !pane || !ready) {
      // Пока ждём карту, на холсте остаётся предыдущий кадр глобуса.
      if (transition.fromMap === toMap) transition.finish();
      else invalidate();
      return;
    }
    layer.current ??= makeSheet(map.surface(), polarRatio);
    const { scene: sheet, uniforms: u, background } = layer.current;
    const now = performance.now();
    const dt = last.current ? Math.min(100, now - last.current) : 0;
    last.current = now;
    const t = progress.current = Math.max(0, Math.min(1, progress.current + (toMap ? dt : -dt) / UNFOLD_MS));
    const projection = camera.projectionMatrix.elements;
    const frame = unfoldFrame(t, map.view, camera.position.length(), size.height * projection[5] / 2);
    const { q, target, angles } = tmp;
    q.copy(camera.quaternion).invert().multiply(planet.current.quaternion).multiply(meridian);
    target.setFromEuler(angles.set(-0.2 * frame.tilt, -0.24 * frame.tilt, 0.035 * frame.tilt));
    q.slerp(target, frame.align);
    u.rotation.value.setFromMatrix4(tmp.matrix.makeRotationFromQuaternion(q));
    u.pixel.value.set(2 / size.width, 2 / size.height);
    u.center.value.set(frame.x, frame.y - projection[9] * size.height / 2 * (1 - frame.align));
    u.curvature.value = 1 - frame.open;
    u.perspective.value = frame.perspective;
    u.scalePx.value = frame.scale;
    u.alpha.value = frame.surface;
    background.material.uniforms.alpha.value = frame.backdrop;
    pane.style.setProperty('--fold-opacity', String(1 - frame.map));
    pane.style.setProperty('--globe-ui', String(1 - frame.surface));

    const blend = frame.backdrop < 1;
    if (blend) gl.render(scene, camera);
    const clear = gl.autoClear;
    try {
      gl.autoClear = !blend;
      gl.render(sheet, camera);
    } finally {
      gl.autoClear = clear;
    }
    if (t === (toMap ? 1 : 0)) transition.finish();
    else invalidate();
  }, 1);
  return null;
}
