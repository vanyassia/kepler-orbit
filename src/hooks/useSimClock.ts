import { useEffect, useState } from 'react';
import { useAppStore } from '../state/store';

/**
 * Единый цикл времени симуляции. Время считается от опорной точки
 * (t_sim = t_опорн + Δt_реальное · скорость), а не накоплением шагов кадра,
 * поэтому при пропуске кадров оно не отстаёт от реального.
 */
export function useSimClock(): void {
  useEffect(() => {
    let raf = 0;
    const update = () => {
      if (document.hidden || !useAppStore.getState().playing) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else if (!raf) {
        raf = requestAnimationFrame((now) => {
          raf = 0;
          useAppStore.getState().tick(now);
          update();
        });
      }
    };
    const unsubscribe = useAppStore.subscribe((s, prev) => {
      if (s.playing !== prev.playing) update();
    });
    update();
    document.addEventListener('visibilitychange', update);
    return () => {
      unsubscribe();
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
}

/** Время симуляции с ограниченной частотой обновления — для текстовых панелей. */
export function useThrottledSimTime(intervalMs = 100): number {
  const [t, setT] = useState(() => useAppStore.getState().simTime);
  useEffect(() => {
    let lastSet = 0;
    return useAppStore.subscribe((s, prev) => {
      // При паузе синхронизируем все приборы с последним кадром, даже между обновлениями текста.
      if (s.simTime === prev.simTime && s.playing === prev.playing) return;
      const now = performance.now();
      // Скачок времени (ползунок, «Сейчас») показываем сразу
      const jump = Math.abs(s.simTime - prev.simTime) > 60_000 * Math.max(1, s.speed / 60);
      if (!s.playing || s.anchorSim !== prev.anchorSim || jump || now - lastSet >= intervalMs) {
        lastSet = now;
        setT(s.simTime);
      }
    });
  }, [intervalMs]);
  return t;
}

/** Реальное текущее время, обновляется раз в секунду. */
export function useWallClock(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}
