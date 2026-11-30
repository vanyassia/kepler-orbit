import { Pause, Play, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useThrottledSimTime, useWallClock } from '../hooks/useSimClock';
import { historicFlight } from '../data/historicOrbiters';
import { archiveWindow } from '../data/orbiters';
import { ascendingNodeTimes } from '../physics/propagate';
import { SPEEDS, useAppStore } from '../state/store';
import styles from './Timeline.module.css';
import { fmtDateTime, fmtOffset, fmtTime, ZONE_LABELS } from './format';
import { rovingKeyDown, rovingTabIndex } from './roving';

const HALF_WINDOW_MS = 24 * 3_600_000;

/** Управление временем: пауза, скорость, ползунок ±24 ч с засечками витков, возврат к «сейчас». */
export function Timeline() {
  const t = useThrottledSimTime(80);
  const now = useWallClock();
  const playing = useAppStore((s) => s.playing);
  const speed = useAppStore((s) => s.speed);
  const orbit = useAppStore((s) => s.orbit);
  const zone = useAppStore((s) => s.displayZone);
  const referenceZone = zone === 'UTC' ? 'MSK' : 'UTC';
  const clock = fmtDateTime(t, zone);
  const { setPlaying, setSpeed, setSimTime, resetToNow } = useAppStore.getState();

  // Окно шкалы — 48 ч; если время симуляции вышло за край, окно перецентрируется
  const [center, setCenter] = useState(() => Date.now());
  useEffect(() => {
    if (Math.abs(t - center) > HALF_WINDOW_MS) setCenter(t);
  }, [t, center]);
  const historical = archiveWindow(orbit?.elements.body, orbit?.elements.noradId);
  const flight = historicFlight(orbit?.elements.noradId ?? 0);
  const start = historical?.startMs ?? Math.max(flight?.startMs ?? -Infinity, center - HALF_WINDOW_MS);
  const end = historical?.endMs ?? Math.max(center, start) + HALF_WINDOW_MS;
  const span = end - start;
  const sliderStep = 30_000;
  const sliderMax = Math.ceil(span / sliderStep);
  const sliderValue = t >= end ? sliderMax : Math.floor(Math.max(0, t - start) / sliderStep);

  const nodes = useMemo(() => (orbit ? ascendingNodeTimes(orbit, start, start + span) : []), [orbit, start, span]);
  // При очень коротком периоде засечек слишком много — прореживаем
  const shown = useMemo(() => {
    const step = Math.max(1, Math.ceil(nodes.length / 40));
    return nodes.filter((_, k) => k % step === 0);
  }, [nodes]);
  // Засечки на пройденной (янтарной) части шкалы — янтарные, впереди — голубые
  const marks = shown.map((n) => (
    <span key={n} className={styles.node} data-passed={n <= t || undefined} style={{ left: `${((n - start) / span) * 100}%` }} />
  ));

  // Пока бегунок тянут, он показан стеклянной линзой
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!dragging) return;
    const stop = () => setDragging(false);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, [dragging]);

  const live = !historical && !flight && playing && speed === 1 && Math.abs(t - now) < 3000;
  const offsetH = (t - now) / 3_600_000;

  return (
    <footer className={styles.bar} data-chrome="">
      <button
        type="button"
        className={styles.play}
        onClick={() => setPlaying(!playing)}
        aria-label={playing ? 'Пауза' : 'Пуск'}
        title={playing ? 'Пауза (пробел)' : 'Пуск (пробел)'}
      >
        {playing ? <Pause size={18} /> : <Play size={18} />}
      </button>

      <div className={styles.speeds} role="radiogroup" aria-label="Скорость симуляции" onKeyDown={(e) => rovingKeyDown(e, SPEEDS, speed as (typeof SPEEDS)[number], setSpeed)}>
        {SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={speed === s}
            tabIndex={rovingTabIndex(speed === s)}
            className={styles.speed}
            onClick={() => setSpeed(s)}
          >
            ×{s}
          </button>
        ))}
      </div>

      <div className={styles.scrub}>
        <div className={styles.track} style={{ '--p': Math.min(1, Math.max(0, (t - start) / span)) } as React.CSSProperties}>
          <span className={styles.fill} aria-hidden="true" />
          {marks}
          {now >= start && now <= start + span && (
            <span className={styles.nowMark} style={{ left: `${((now - start) / span) * 100}%` }} title="Сейчас" />
          )}
          <input
            type="range"
            className={styles.range}
            min={0}
            max={sliderMax}
            step={1}
            value={sliderValue}
            onChange={(e) => setSimTime(Math.min(end, start + Number(e.target.value) * sliderStep))}
            aria-label="Время симуляции"
            aria-valuetext={`${clock} ${zone === 'local' ? 'местное время' : ZONE_LABELS[zone]}`}
            onPointerDown={() => setDragging(true)}
          />
          <span className={styles.thumb} data-active={dragging || undefined} aria-hidden="true" />
        </div>
        <div className={styles.scale}>
          <span className="num">{fmtDateTime(start, zone, false)}</span>
          <span className={styles.legend}>
            <i className={styles.legendNode} /> начало витка
          </span>
          <span className="num">{fmtDateTime(start + span, zone, false)}</span>
        </div>
      </div>

      <div className={styles.readout}>
        <div className={styles.time}>
          {clock} <span className={styles.clockZone} title={zone === 'local' ? 'Местное время' : undefined}>{ZONE_LABELS[zone]}</span>
        </div>
        <div className={styles.sub}>
          <span className="num">{ZONE_LABELS[referenceZone]} {fmtTime(t, referenceZone)}</span>
          {!historical && !flight && !live && Math.abs(offsetH) >= 0.01 && (
            <span className={styles.offset}>
              {' '}
              {offsetH > 0 ? '+' : '−'}
              {fmtOffset(offsetH)}
            </span>
          )}
        </div>
      </div>

      <button
        type="button"
        className={styles.nowBtn}
        onClick={resetToNow}
        data-live={live || undefined}
        aria-label={historical ? 'Вернуться к началу витка' : flight ? 'Вернуться к началу полёта' : live ? 'В реальном времени' : 'Вернуться к текущему времени'}
      >
        <RotateCcw size={15} aria-hidden="true" />
        {/* Обе надписи занимают место всегда: ширина кнопки не меняется, и ползунок не растягивается при нажатии */}
        <span className={styles.nowLabel}>
          <span hidden={!live || undefined}>В реальном времени</span>
          <span hidden={live || undefined}>{historical ? 'К началу витка' : flight ? 'К началу полёта' : 'Сейчас'}</span>
        </span>
      </button>
      <KeyboardShortcuts />
    </footer>
  );
}

/**
 * Клавиши: пробел — пауза/пуск; ← → — шаг времени на минуту, с Shift — на час
 * (если фокус не в поле ввода и не на ползунке, у которого стрелки свои).
 */
function KeyboardShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const tag = el.tagName;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || el.isContentEditable;
      // Стрелки уже обработаны группой переключателей, глобусом или картой — не сдвигаем время
      if (typing || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const s = useAppStore.getState();
      if (s.presenting || document.querySelector('dialog[open]')) return;
      if (e.code === 'Space' && tag !== 'BUTTON') {
        e.preventDefault();
        s.setPlaying(!s.playing);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const step = e.shiftKey ? 3_600_000 : 60_000;
        s.stepTime(e.key === 'ArrowLeft' ? -step : step);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return null;
}
