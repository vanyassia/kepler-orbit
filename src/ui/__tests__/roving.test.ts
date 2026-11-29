import { describe, expect, it } from 'vitest';
import { nextRovingIndex } from '../roving';

describe('nextRovingIndex — навигация стрелками по кругу', () => {
  it('переходит к следующему и предыдущему пункту с переходом через край', () => {
    expect(nextRovingIndex('ArrowDown', 0, 6)).toEqual({ index: 1, direction: 1 });
    expect(nextRovingIndex('ArrowRight', 5, 6)).toEqual({ index: 0, direction: 1 });
    expect(nextRovingIndex('ArrowUp', 0, 6)).toEqual({ index: 5, direction: -1 });
    expect(nextRovingIndex('ArrowLeft', 2, 6)).toEqual({ index: 1, direction: -1 });
  });

  it('Home и End ведут к крайним пунктам', () => {
    expect(nextRovingIndex('Home', 4, 6)).toEqual({ index: 0, direction: 1 });
    expect(nextRovingIndex('End', 1, 6)).toEqual({ index: 5, direction: -1 });
  });

  it('игнорирует посторонние клавиши и пустой список', () => {
    expect(nextRovingIndex('Enter', 0, 6)).toBeNull();
    expect(nextRovingIndex('Escape', 0, 6)).toBeNull();
    expect(nextRovingIndex('ArrowDown', 0, 0)).toBeNull();
  });
});
