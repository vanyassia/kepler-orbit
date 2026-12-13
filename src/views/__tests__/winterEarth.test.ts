import { describe, expect, it } from 'vitest';
import { surfaceTextures, TEXTURES } from '../assets';
import { globeTexturePlan } from '../globe3d/textures';

describe('Зимняя Земля', () => {
  it('карта и глобус выбирают одну мозаику и запрашивают только нужный сезон', () => {
    for (const winter of [true, false]) {
      const expected = winter ? [TEXTURES.winter2k, TEXTURES.winter8k] : [TEXTURES.day2k, TEXTURES.day8k];
      expect(surfaceTextures('earth', winter, false)).toEqual(expected);
      expect(globeTexturePlan('earth', 'standard', true, false, false, winter).day).toEqual(expected);
      expect(surfaceTextures('earth', winter, true)).toEqual([expected[0]]);
      expect(globeTexturePlan('earth', 'ultra', true, true, false, winter).day).toEqual([expected[0]]);
    }
  });

  it('январский снимок 16K нужен только в «Ультра» при поддержке видеокарты', () => {
    const standard = surfaceTextures('earth', true, false);
    expect(globeTexturePlan('earth', 'ultra', false, false, false, true).day).toEqual(standard);
    expect(globeTexturePlan('earth', 'ultra', true, false, false, true).day).toEqual([...standard, TEXTURES.winter16k]);
  });

  it('остальные тела и облака Венеры не зависят от оформления', () => {
    for (const body of ['moon', 'mars', 'saturn', 'mercury', 'venus'] as const) {
      expect(surfaceTextures(body, true)).toEqual(surfaceTextures(body, false));
      expect(globeTexturePlan(body, 'ultra', true, false, true, true))
        .toEqual(globeTexturePlan(body, 'ultra', true, false, true, false));
    }
  });
});
