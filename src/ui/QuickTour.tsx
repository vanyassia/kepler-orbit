import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { markTourShown } from '../state/displayPreferences';
import { useAppStore } from '../state/store';
import styles from './QuickTour.module.css';

const steps = [
  {
    target: 'search',
    title: 'Выбор спутника',
    text: 'Здесь можно выбрать спутник из списка или найти его по названию. Слева от поиска — выбор планеты или Луны.',
  },
  {
    target: 'view',
    title: 'Глобус и карта',
    text: 'Глобус показывает орбиту, карта — путь спутника над поверхностью. Левая кнопка открывает оба вида сразу.',
  },
  {
    target: 'time',
    title: 'Время полёта',
    text: 'Бегунок позволяет выбрать момент на шкале времени. На скорости ×60 за секунду проходит минута полёта.',
  },
];

export function QuickTour() {
  const dialog = useRef<HTMLDialogElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [index, setIndex] = useState(0);
  const { target, title, text } = steps[index];
  const last = index === steps.length - 1;
  const close = () => dialog.current?.close();

  useLayoutEffect(() => {
    const node = dialog.current!;
    if (!node.open) {
      node.showModal();
      markTourShown();
    }
    next.current?.focus({ preventScroll: true });

    // Размеры поля поиска и переключателя меняются при загрузке шрифта и повороте экрана.
    const element = document.querySelector<HTMLElement>(`[data-tour="${target}"]`)!;
    const position = () => {
      const rect = element.getBoundingClientRect();
      node.style.setProperty('--x', `${rect.left}px`);
      node.style.setProperty('--y', `${rect.top}px`);
      node.style.setProperty('--w', `${rect.width}px`);
      node.style.setProperty('--h', `${rect.height}px`);
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(node);
    observer.observe(element);
    document.fonts.addEventListener('loadingdone', position);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', position);
    };
  }, [target]);

  return (
    <dialog
      ref={dialog}
      className={styles.tour}
      data-step={target}
      aria-label="Краткое обучение"
      aria-describedby="tour-content"
      onClose={() => useAppStore.getState().setTourOpen(false)}
    >
      <div className={styles.highlight} aria-hidden="true" />
      <div className={styles.panel}>
        <div id="tour-content" aria-live="polite" aria-atomic="true">
          <div className={styles.progress}>Шаг {index + 1} из {steps.length}</div>
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.skip} onClick={close}>Пропустить</button>
          {index > 0 && (
            <button type="button" aria-label="Назад" title="Назад" onClick={() => setIndex(index - 1)}>
              <ArrowLeft size={17} aria-hidden="true" />
            </button>
          )}
          <button ref={next} type="button" className={styles.next} onClick={last ? close : () => setIndex(index + 1)}>
            {last ? <>Готово <Check size={16} aria-hidden="true" /></> : <>Далее <ArrowRight size={16} aria-hidden="true" /></>}
          </button>
        </div>
      </div>
    </dialog>
  );
}
