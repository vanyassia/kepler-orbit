/**
 * Следующий индекс по клавишам стрелок, Home и End для групп переключателей и выпадающих меню.
 * Возвращает null для остальных клавиш или пустого списка.
 */
export function nextRovingIndex(key: string, current: number, count: number): { index: number; direction: 1 | -1 } | null {
  if (count <= 0) return null;
  const i = ((current % count) + count) % count;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return { index: (i + 1) % count, direction: 1 };
    case 'ArrowLeft':
    case 'ArrowUp':
      return { index: (i - 1 + count) % count, direction: -1 };
    case 'Home':
      return { index: 0, direction: 1 };
    case 'End':
      return { index: count - 1, direction: -1 };
    default:
      return null;
  }
}

/**
 * Клавиатура для групп переключателей (role="radiogroup" и role="tablist") по образцу WAI-ARIA:
 * стрелки ←/→/↑/↓ выбирают соседний вариант по кругу, Home и End — крайние; фокус идёт за выбором.
 * В последовательность Tab попадает только выбранный вариант (tabIndex 0, остальные −1).
 *
 * Событие помечается preventDefault — так глобальные сочетания (←/→ — шаг времени) его пропускают.
 */
export function rovingKeyDown<T>(e: React.KeyboardEvent<HTMLElement>, options: readonly T[], current: T, select: (value: T) => void): void {
  const n = options.length;
  const i = Math.max(0, options.indexOf(current));
  const step = nextRovingIndex(e.key, i, n);
  if (!step) return;
  const controls = e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"], [role="tab"]');
  let { index: next } = step;
  const { direction } = step;
  e.preventDefault();
  for (let skipped = 0; controls[next]?.disabled; skipped++) {
    if (skipped === n - 1) return;
    next = (next + direction + n) % n;
  }
  select(options[next]);
  controls[next]?.focus();
}

/** tabIndex варианта в группе: только выбранный доступен по Tab. */
export const rovingTabIndex = (selected: boolean) => (selected ? 0 : -1);
