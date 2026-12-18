import { ChevronDown, Pause, Play, RotateCcw, StepBack, StepForward } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useThrottledSimTime, useWallClock } from '../hooks/useSimClock';
import { historicFlight } from '../data/historicOrbiters';
import { archiveWindow } from '../data/orbiters';
import { propagate } from '../physics/propagate';
import { SPEEDS, useAppStore } from '../state/store';
import styles from './Timeline.module.css';
import { fmt, fmtDateTime, fmtOffset, fmtTime, ZONE_LABELS } from './format';
import { rovingKeyDown, rovingTabIndex } from './roving';
import { satelliteTitle } from './satelliteTitle';
import { SheetHandle } from './SheetHandle';
import { HOUR, orbitMarks, timeScales, timeTicks, timeWindow } from './timelineScale';

const labels = { node: 'Начало витка', peri: 'Перицентр', apo: 'Апоцентр' };

export function Timeline() {
  const t = useThrottledSimTime(80);
  const now = useWallClock();
  const playing = useAppStore((s) => s.playing);
  const speed = useAppStore((s) => s.speed);
  const orbit = useAppStore((s) => s.orbit);
  const zone = useAppStore((s) => s.displayZone);
  const referenceZone = zone === 'UTC' ? 'MSK' : 'UTC';
  const clock = fmtDateTime(t, zone);
  const { setPlaying, setSpeed, setSimTime, stepTime, resetToNow } = useAppStore.getState();

  const historical = archiveWindow(orbit?.elements.body, orbit?.elements.noradId);
  const flight = historicFlight(orbit?.elements.noradId ?? 0);
  const scales = useMemo(() => timeScales(orbit?.T), [orbit?.T]);
  const [zoom, setZoom] = useState<string | null>(null);
  const scale = scales.options.find((item) => item.id === (zoom ?? scales.initial)) ?? scales.options[0];
  const [center, setCenter] = useState(t);
  // При смене аппарата возвращаем обзор. Уточнение элементов той же орбиты сохраняет выбор.
  useEffect(() => {
    setZoom(null);
    setCenter(useAppStore.getState().simTime);
  }, [orbit?.body.id, orbit?.elements.noradId]);
  const { start, end } = historical
    ? { start: historical.startMs, end: historical.endMs }
    : timeWindow(center, scale.span, flight?.startMs);
  const span = end - start;
  useEffect(() => {
    if (t < start || t > end) setCenter(t);
  }, [t, start, end]);

  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = track.current!;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    // Вне шкалы прокрутка не меняет момент. Масштаб страницы остаётся у браузера.
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || !el.clientWidth) return;
      e.preventDefault();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1;
      stepTime(delta * unit * span / el.clientWidth);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', wheel);
      observer.disconnect();
    };
  }, [stepTime, span]);

  const ticks = useMemo(() => timeTicks(start, end, width).map((ms) => ({
    ms,
    text: (span > 24 * HOUR ? fmtDateTime(ms, zone, false).slice(0, 5) + ' ' : '') + fmtTime(ms, zone).slice(0, 5),
  })), [start, end, span, width, zone]);
  const marks = useMemo(() => orbit ? orbitMarks(orbit, start, end, width) : [], [orbit, start, end, width]);
  const position = Math.max(start, Math.min(end, t));
  const left = (ms: number) => `${100 * (ms - start) / span}%`;
  // Между соседними подписями пять равных делений, начало совпадает с первой засечкой.
  const division = ticks.length > 1 ? (ticks[1].ms - ticks[0].ms) / 5 : 0;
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
  const offsetH = (t - now) / HOUR;
  const hoveredMs = hover === null ? null : start + hover * span;
  const near = hoveredMs === null ? null : marks.find((m) => Math.abs(m.time - hoveredMs) * width / span < 5);
  const forecast = hoveredMs !== null && orbit ? propagate(orbit, hoveredMs) : null;
  const mobile = useMobileSummary();
  const state = mobile && orbit ? propagate(orbit, t) : null;
  const resetLabel = historical || flight ? 'В начало' : 'Сейчас';

  return (
    <footer className={styles.bar} data-chrome="" data-aurora="time" data-tour="time">
      {mobile && (
        <SheetHandle expanded={false} className={styles.summary}>
          <strong translate="no">{orbit ? satelliteTitle(orbit.elements).title : 'Спутник'}</strong>
          {state && <><span>{fmt(state.h, 1)} км</span><span>{fmt(state.V, 3)} км/с</span></>}
        </SheetHandle>
      )}
      <div className={styles.playback}>
        <button type="button" className={styles.step} aria-label="На минуту назад" title="На минуту назад" onClick={() => stepTime(-60000)}><StepBack size={16} /></button>
        <button type="button" className={styles.play} data-frost="round" onClick={() => setPlaying(!playing)}
          aria-label={playing ? 'Пауза' : 'Пуск'} title={playing ? 'Пауза (пробел)' : 'Пуск (пробел)'}>
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <button type="button" className={styles.step} aria-label="На минуту вперёд" title="На минуту вперёд" onClick={() => stepTime(60000)}><StepForward size={16} /></button>
      </div>
      <div className={styles.speeds} role="radiogroup" aria-label="Скорость симуляции" onKeyDown={(e) => rovingKeyDown(e, SPEEDS, speed as (typeof SPEEDS)[number], setSpeed)}>
        {SPEEDS.map((s) => (
          <button key={s} type="button" role="radio" aria-checked={speed === s}
            tabIndex={rovingTabIndex(speed === s)} onClick={() => setSpeed(s)}>×{s}</button>
        ))}
      </div>
      <label className={styles.mobileSpeed}>
        <select value={speed} aria-label="Скорость симуляции" onChange={(e) => setSpeed(Number(e.target.value))}>
          {SPEEDS.map((s) => <option key={s} value={s}>×{s}</option>)}
        </select>
        <ChevronDown size={13} />
      </label>
      <div className={styles.scrub}>
        <div ref={track} className={styles.track} data-dense={orbit && span > orbit.T * 1000 * 8 ? true : undefined}
          onPointerMove={(e) => {
            if (e.pointerType === 'touch') return;
            const rect = e.currentTarget.getBoundingClientRect();
            setHover(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
          }}
          onPointerLeave={() => setHover(null)}
          onPointerCancel={() => setHover(null)}>
          <div className={styles.fill} style={{ width: left(position) }} />
          {division > 0 && (
            <span className={styles.graduations} aria-hidden="true"
              style={{ backgroundSize: `${width * division / span}px 100%`, backgroundPositionX: (ticks[0].ms - start) * width / span }} />
          )}
          {ticks.map(({ ms, text }) => (
            <span key={ms} className={styles.tick} style={{ left: left(ms) }} aria-hidden="true">
              {text}
            </span>
          ))}
          {marks.map((m) => (
            <span key={m.kind + m.time} className={styles[m.kind]} style={{ left: left(m.time) }} aria-hidden="true" />
          ))}
          {now >= start && now <= end && <span className={styles.nowMark} style={{ left: left(now) }} />}
          <input type="range" className={styles.range} min={0} max={span} step={1}
            value={Math.round(position - start)}
            onPointerDown={() => setDragging(true)}
            onChange={(e) => setSimTime(start + Number(e.target.value))}
            onKeyDown={(e) => {
              if (['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'].includes(e.key)) {
                e.preventDefault();
                stepTime((e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 1) * (e.shiftKey ? HOUR : 60000));
              }
            }}
            aria-label="Время симуляции"
            aria-valuetext={`${clock} ${zone === 'local' ? 'местное время' : ZONE_LABELS[zone]}`} />
          <span className={styles.thumb} data-active={dragging || undefined} style={{ left: left(position) }} aria-hidden="true" />
          {hoveredMs !== null && (
            <div className={styles.tip} style={{ '--position': left(hoveredMs) } as React.CSSProperties}>
              {near && <span>{labels[near.kind]} · {fmtTime(near.time, zone)}</span>}
              {fmtDateTime(hoveredMs, zone)} {ZONE_LABELS[zone]}
              {forecast && <b>{fmt(forecast.h, 1)} км</b>}
            </div>
          )}
        </div>
      </div>
      {!historical && (
        <label className={styles.zoom} title={`Длина шкалы времени: ${scale.description}`}>
          <span aria-hidden="true">{scale.label}</span>
          <select aria-label="Длина шкалы времени" value={scale.id} onChange={(e) => {
            setZoom(e.target.value);
            setCenter(t);
          }}>
            {scales.options.map((item) => <option key={item.id} value={item.id}>{item.description}</option>)}
          </select>
          <ChevronDown size={13} />
        </label>
      )}
      <div className={styles.legend}>
        {(['node', 'peri', 'apo'] as const).map((kind) =>
          marks.some((m) => m.kind === kind) && <span key={kind}><i className={styles[kind]} />{labels[kind]}</span>)}
      </div>
      <div className={styles.readout}>
        <div className={styles.time}>{clock} <span>{ZONE_LABELS[zone]}</span></div>
        <div className={styles.sub}>
          {ZONE_LABELS[referenceZone]} {fmtTime(t, referenceZone)}
          {!historical && !flight && !live && Math.abs(offsetH) >= 0.01 && (
            <span> {offsetH > 0 ? '+' : '−'}{fmtOffset(offsetH)}</span>
          )}
        </div>
      </div>
      <button type="button" className={styles.nowBtn} data-frost="" data-live={live || undefined}
        onClick={() => { resetToNow(); setCenter(useAppStore.getState().simTime); }}
        aria-label={historical ? 'Вернуться к началу витка' : flight ? 'Вернуться к началу полёта' : live ? 'В реальном времени' : 'Вернуться к текущему времени'}>
        <RotateCcw size={15} aria-hidden="true" />
        <span>{resetLabel}</span>
      </button>
      <KeyboardShortcuts />
    </footer>
  );
}

function useMobileSummary() {
  const query = '(max-width: 720px) and (min-height: 480px)';
  const [mobile, setMobile] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const update = () => setMobile(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return mobile;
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
      if (e.code === 'Space' && tag !== 'BUTTON' && tag !== 'SUMMARY') {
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
