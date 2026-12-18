import { describe, expect, it } from 'vitest';
import { unfoldFrame } from '../unfold';

describe('Развёртка глобуса', () => {
  const view = { w: 390, h: 700, ox: -750, oy: -120, s: 6, dpr: 2, k: 3 };
  it('начинается с перспективы и масштаба камеры', () => {
    const frame = unfoldFrame(0, view, 4, 800);
    expect(frame).toMatchObject({ scale: 200, perspective: 0.25, align: 0, open: 0, x: 0, surface: 0, map: 0 });
    expect(frame.y).toBeCloseTo(0);
  });

  it('совмещает углы листа с картой после сдвига и приближения', () => {
    const f = unfoldFrame(1, view, 4, 800);
    expect(f).toMatchObject({ align: 1, open: 1, perspective: 0, map: 1 });
    for (const sign of [-1, 1]) {
      expect(view.w / 2 + f.x + sign * Math.PI * f.scale).toBeCloseTo(view.ox + (1 + sign) * 180 * view.s);
      expect(view.h / 2 - f.y + sign * Math.PI / 2 * f.scale).toBeCloseTo(view.oy + (1 + sign) * 90 * view.s);
    }
  });
});
