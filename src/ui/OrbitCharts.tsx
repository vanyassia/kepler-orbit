/**
 * «Графики за виток»: высота h, скорость V, широта φ и истинная аномалия ν
 * от перицентра до следующего перицентра или за архивный виток аппарата.
 * По краям — перицентр, посередине — апоцентр: на вытянутых орбитах («Молния», «Меридиан»)
 * хорошо видно, как аппарат быстро проносится у перицентра и долго висит у апоцентра.
 *
 * Наведение показывает значения в любой момент витка, щелчок (касание) переводит туда время.
 * С клавиатуры графики — ползунок: стрелки двигают время, Home/End ведут к краям графика.
 * Расчёт точек — src/physics/orbitProfile.ts.
 */
import { ChevronDown } from 'lucide-react';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { archiveWindow } from '../data/orbiters';
import { useThrottledSimTime } from '../hooks/useSimClock';
import { RAD } from '../physics/constants';
import type { OrbitProfile, ProfilePoint } from '../physics/orbitProfile';
import { archiveOrbitProfile, orbitProfile, perigeeBefore, profileAt } from '../physics/orbitProfile';
import { useAppStore } from '../state/store';
import { CapsLabel } from './CapsLabel';
import { fmt, fmtDateTime, fmtDuration, fmtLat } from './format';
import { apsisLabelLayout } from './orbitChartLayout';
import styles from './OrbitCharts.module.css';

/** Поле слева под подписи оси, высота одного графика, отступы сверху и снизу — px. */
const GUTTER = 70;
const PLOT_H = 60;
const PAD_Y = 6;
const archiveDate = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeZone: 'UTC' });

interface ChartDef {
  key: string;
  label: string;
  value: (p: ProfilePoint) => number;
  /** Подпись значения в заголовке графика. */
  show: (v: number) => string;
  /** Подпись на оси; span — разница между пределами оси. */
  tick: (v: number, span: number) => string;
  /** Постоянные пределы оси (для ν — от 0 до 360°). */
  fixed?: [number, number];
}

/** Знаков после запятой, чтобы разница между пределами оси была видна. */
const digitsFor = (span: number) => (span >= 10 ? 1 : span >= 1 ? 2 : 3);

const CHARTS: ChartDef[] = [
  {
    key: 'h',
    label: 'Высота h',
    value: (p) => p.h,
    show: (v) => `${fmt(v, 1)} км`,
    tick: (v, span) => fmt(v, span >= 10 ? 0 : 1),
  },
  {
    key: 'V',
    label: 'Скорость V',
    value: (p) => p.V,
    show: (v) => `${fmt(v, 3)} км/с`,
    tick: (v, span) => fmt(v, digitsFor(span)),
  },
  {
    key: 'lat',
    label: 'Широта φ',
    value: (p) => p.lat * RAD,
    show: (v) => fmtLat(v, 2),
    tick: (v, span) => `${fmt(v, span >= 10 ? 0 : 1)}°`,
  },
  {
    key: 'theta',
    label: 'Истинная аномалия ν',
    value: (p) => p.theta * RAD,
    show: (v) => `${fmt(v, 2)}°`,
    tick: (v) => `${fmt(v, 0)}°`,
    fixed: [0, 360],
  },
];

export function OrbitCharts() {
  const orbit = useAppStore((s) => s.orbit);
  const t = useThrottledSimTime(100);
  const archive = archiveWindow(orbit?.elements.body, orbit?.elements.noradId);
  const startMs = archive?.startMs ?? (orbit ? Math.round(perigeeBefore(orbit, t)) : 0);
  const profile = useMemo(() => {
    if (!orbit) return null;
    return archive ? archiveOrbitProfile(orbit, startMs, archive.endMs) : orbitProfile(orbit, startMs);
  }, [orbit, startMs, archive]);

  const [expanded, setExpanded] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hoverMs, setHoverMs] = useState<number | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [profile !== null]);

  // Новый виток или другой спутник — наведение сбрасываем
  useEffect(() => setHoverMs(null), [profile]);

  if (!orbit || !profile) return null;
  const plotW = Math.max(40, width - GUTTER);
  const span = profile.endMs - profile.startMs;
  const xOf = (ms: number) => GUTTER + ((ms - profile.startMs) / span) * plotW;
  const msAt = (clientX: number) => {
    const rect = boxRef.current!.getBoundingClientRect();
    const f = (clientX - rect.left - GUTTER) / plotW;
    return Math.round(profile.startMs + Math.max(0, Math.min(1, f)) * span);
  };

  const now = profileAt(profile, t);
  const hover = hoverMs === null ? null : profileAt(profile, hoverMs);
  const shown = hover ?? now;
  const sinceStart = (shown.timeMs - profile.startMs) / 1000;

  const go = (ms: number) => useAppStore.getState().setSimTime(ms);

  // Клавиатура: шаг — сотая витка, PageUp/PageDown — десятая, Home/End — начало и конец витка
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowRight: 0.01, ArrowUp: 0.01, ArrowLeft: -0.01, ArrowDown: -0.01, PageUp: 0.1, PageDown: -0.1 }[e.key];
    let target: number | null = null;
    if (step !== undefined) target = now.timeMs + step * span;
    else if (e.key === 'Home') target = profile.startMs;
    else if (e.key === 'End') target = profile.endMs;
    if (target === null) return;
    e.preventDefault();
    setHoverMs(null);
    go(target);
  };
  const nowSec = Math.round((now.timeMs - profile.startMs) / 1000);
  const apsisLayout = apsisLabelLayout(xOf(profile.apsisMs) - GUTTER, plotW, GUTTER);
  const moment = archive ? `${fmtDateTime(now.timeMs)} UTC` : `${fmtDuration(nowSec)} после перицентра`;
  const valueText = moment + ' · ' + CHARTS.map((c) => `${c.label.replace(/ \S+$/, '').toLowerCase()} ${c.show(c.value(now))}`).join(', ');

  return (
    <section className={styles.section} aria-labelledby="orbit-charts-h">
      <div className={styles.title}>
        <h2 id="orbit-charts-h" className={styles.h2}>Графики за виток</h2>
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Свернуть' : 'Все графики'} <ChevronDown size={14} />
        </button>
      </div>
      <div
        ref={boxRef}
        className={styles.charts}
        role="slider"
        tabIndex={0}
        aria-label="Момент на витке"
        aria-valuemin={0}
        aria-valuemax={Math.round(span / 1000)}
        aria-valuenow={nowSec}
        aria-valuetext={valueText}
        onKeyDown={onKey}
        onPointerMove={(e) => setHoverMs(msAt(e.clientX))}
        onPointerLeave={() => setHoverMs(null)}
        onLostPointerCapture={() => setHoverMs(null)}
        onPointerUp={(e) => {
          if (e.button !== 0) return;
          if (e.pointerType === 'mouse') e.currentTarget.focus({ preventScroll: true });
          go(msAt(e.clientX));
          // На сенсорном экране после касания остаётся только отметка текущего момента
          if (e.pointerType !== 'mouse') setHoverMs(null);
        }}
        onPointerCancel={() => setHoverMs(null)}
      >
        {width > 0 &&
          (expanded ? CHARTS : CHARTS.slice(0, 1)).map((c) => (
            <Chart key={c.key} def={c} profile={profile} width={width} xOf={xOf} now={now} hover={hover} shown={shown} />
          ))}
        {width > 0 && (
          <div className={styles.axis} style={{ paddingLeft: GUTTER }} data-stacked={apsisLayout.stacked || undefined}>
            <span>{archive ? archiveDate.format(profile.startMs) : 'перицентр'}</span>
            <span
              className={styles.axisMark}
              data-stacked={apsisLayout.stacked || undefined}
              style={{ left: apsisLayout.left }}
              title={archive ? `${fmtDateTime(profile.apsisMs)} UTC` : undefined}
            >
              {archive ? 'перицентр' : 'апоцентр'}
            </span>
            <span>{archive ? archiveDate.format(profile.endMs) : 'перицентр'}</span>
          </div>
        )}
      </div>
      <p className={`${styles.caption} num`} aria-live="off">
        {archive ? (
          <>{fmtDateTime(shown.timeMs)} UTC{hover && ' · Щелчок — перейти к этому моменту'}</>
        ) : hover ? (
          <>
            {fmtDateTime(shown.timeMs)} UTC · {fmtDuration(sinceStart)} после перицентра. Щелчок — перейти к этому моменту
          </>
        ) : (
          <>
            {fmtDuration(sinceStart)} из {fmtDuration(orbit.T)}
          </>
        )}
      </p>
    </section>
  );
}

function Chart({
  def,
  profile,
  width,
  xOf,
  now,
  hover,
  shown,
}: {
  def: ChartDef;
  profile: OrbitProfile;
  width: number;
  xOf: (ms: number) => number;
  now: ProfilePoint;
  hover: ProfilePoint | null;
  shown: ProfilePoint;
}) {
  const H = PLOT_H + 2 * PAD_Y;
  const { path, yOf, lo, hi } = useMemo(() => {
    const vals = profile.points.map(def.value);
    let lo = def.fixed ? def.fixed[0] : Math.min(...vals);
    let hi = def.fixed ? def.fixed[1] : Math.max(...vals);
    // Почти круговая орбита: высота и скорость почти постоянны — не раздуваем шум на всю высоту графика
    if (hi - lo < 1e-9) {
      lo -= 1;
      hi += 1;
    }
    const yOf = (v: number) => PAD_Y + (1 - (v - lo) / (hi - lo)) * PLOT_H;
    let d = '';
    profile.points.forEach((p, k) => {
      const sameTime = p.timeMs === profile.points[k - 1]?.timeMs;
      d += `${k && !(sameTime && def.key === 'theta') ? 'L' : 'M'}${xOf(p.timeMs).toFixed(1)} ${yOf(vals[k]).toFixed(1)}`;
    });
    return { path: d, yOf, lo, hi };
    // xOf зависит только от ширины и витка
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def, profile, width]);

  const xNow = xOf(now.timeMs);
  const xApsis = xOf(profile.apsisMs);
  const tick = (v: number) => def.tick(v, hi - lo);
  const mid = def.fixed ? (lo + hi) / 2 : null;

  return (
    <div className={styles.chart}>
      <div className={styles.head}>
        <span className={styles.label}>
          <CapsLabel text={def.label} />
        </span>
        <span className={`${styles.value} num`} data-hover={hover ? true : undefined}>
          {def.show(def.value(shown))}
        </span>
      </div>
      <svg
        width={width}
        height={H}
        viewBox={`0 0 ${width} ${H}`}
        className={styles.svg}
        role="img"
        aria-label={`${def.label} за виток: от ${tick(lo)} до ${tick(hi)}, сейчас ${def.show(def.value(now))}`}
      >
        {/* Сетка по восьмым долям витка. В архиве делим показанный интервал. */}
        <g className={styles.grid}>
          {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => {
            const x = GUTTER + (width - GUTTER) * i / 8;
            return <line key={i} x1={x} x2={x} y1={PAD_Y} y2={PAD_Y + PLOT_H} />;
          })}
          {[1, 2, 3].map((i) => (
            <line key={i} x1={GUTTER} x2={width} y1={PAD_Y + PLOT_H * i / 4} y2={PAD_Y + PLOT_H * i / 4} />
          ))}
        </g>
        <line x1={GUTTER} x2={width} y1={PAD_Y} y2={PAD_Y} className={styles.grid} />
        <line x1={GUTTER} x2={width} y1={PAD_Y + PLOT_H} y2={PAD_Y + PLOT_H} className={styles.grid} />
        <line x1={xApsis} x2={xApsis} y1={PAD_Y} y2={PAD_Y + PLOT_H} className={styles.apsis} />
        <text x={GUTTER - 6} y={PAD_Y} className={styles.tick} dominantBaseline="middle">
          {tick(hi)}
        </text>
        <text x={GUTTER - 6} y={PAD_Y + PLOT_H} className={styles.tick} dominantBaseline="middle">
          {tick(lo)}
        </text>
        {mid !== null && (
          <text x={GUTTER - 6} y={yOf(mid)} className={styles.tick} dominantBaseline="middle">
            {tick(mid)}
          </text>
        )}

        {def.key === 'h' && (
          <>
            <defs>
              <linearGradient id="height-fill" x2="0" y2="1">
                <stop stopColor="var(--orbit)" stopOpacity="0.22" />
                <stop offset="1" stopColor="var(--orbit)" stopOpacity="0.01" />
              </linearGradient>
            </defs>
            <path d={`${path} L${width} ${H} H${GUTTER} Z`} fill="url(#height-fill)" />
          </>
        )}
        <path d={path} className={styles.line} />

        {/* Текущий момент */}
        <line x1={xNow} x2={xNow} y1={PAD_Y - 2} y2={PAD_Y + PLOT_H + 2} className={styles.nowLine} />
        <circle cx={xNow} cy={yOf(def.value(now))} r={5} className={styles.nowDot} />

        {/* Наведение */}
        {hover && (
          <>
            <line x1={xOf(hover.timeMs)} x2={xOf(hover.timeMs)} y1={PAD_Y} y2={PAD_Y + PLOT_H} className={styles.hoverLine} />
            <circle cx={xOf(hover.timeMs)} cy={yOf(def.value(hover))} r={3.5} className={styles.hoverDot} />
          </>
        )}
      </svg>
    </div>
  );
}
