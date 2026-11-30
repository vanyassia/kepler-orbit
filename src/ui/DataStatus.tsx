import { useEffect, useId, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { useWallClock } from '../hooks/useSimClock';
import { archiveWindow, ORBITERS } from '../data/orbiters';
import { useAppStore } from '../state/store';
import styles from './DataStatus.module.css';
import { fmtAge, fmtDateTime } from './format';

export const SOURCE_LABELS = {
  online: 'CelesTrak, онлайн',
  cache: 'CelesTrak, из кэша',
  fallback: 'Встроенный снимок',
  manual: 'TLE введён вручную',
  horizons: 'JPL Horizons',
  custom: 'Своя орбита',
  historic: 'Историческая орбита',
} as const;

/** Откуда взяты элементы и насколько они свежие. */
export function DataStatus() {
  const record = useAppStore((s) => s.record);
  const loading = useAppStore((s) => s.loading);
  const now = useWallClock();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  if (!record) {
    return (
      <div className={styles.status} data-kind={loading ? 'loading' : 'none'}>
        <span className={styles.dot} />
        <span className={styles.text} role="status">{loading ? 'Загрузка элементов…' : 'Нет данных'}</span>
      </div>
    );
  }

  const epochAgeDays = (now - record.elements.epochMs) / 86_400_000;
  const archive = archiveWindow(record.elements.body, record.elements.noradId);
  const historic = record.source === 'historic' || !!archive;
  const ended = record.source === 'horizons'
    && ORBITERS.some((o) => o.body === record.elements.body && o.naifId === record.elements.noradId && o.missionStatus === 'ended');
  const stale = !historic && !ended && record.source !== 'custom' && Math.abs(epochAgeDays) > 3;
  const detail = archive ? `архив, ${archive.label}` : ended ? 'завершённая миссия' :
    record.source === 'manual' || record.source === 'custom' || historic
      ? null
      : record.source === 'fallback' || record.source === 'horizons'
        ? 'снимок сделан ' + fmtAge(now - record.fetchedAt)
        : 'получено ' + fmtAge(now - record.fetchedAt);

  return (
    <div className={styles.root} ref={root} onBlur={(e) => {
      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    }} onKeyDown={(e) => {
      if (!open || e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    }}>
      <button
        type="button"
        ref={button}
        className={styles.status}
        data-kind={loading ? 'loading' : record.source}
        aria-label={`Источник данных. ${SOURCE_LABELS[record.source]}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setOpen((value) => !value);
        }}
        title="Источник и эпоха элементов"
      >
        <span className={styles.dot} aria-hidden="true" />
        <span className={styles.text}>
          {loading ? 'Загрузка…' : <SourceLabel label={SOURCE_LABELS[record.source]} />}
        </span>
        {stale && <span className={styles.warn}>Данные устарели</span>}
        <Info size={15} className={styles.info} aria-hidden="true" />
      </button>
      {open && (
        <div className={styles.details} id={id} role="status">
          <strong>{SOURCE_LABELS[record.source]}</strong>
          {detail && <span>{detail}</span>}
          <span>Эпоха элементов <time dateTime={new Date(record.elements.epochMs).toISOString()}>{fmtDateTime(record.elements.epochMs)} UTC</time></span>
          {stale && <span className={styles.stale}>Элементы устарели. Точность расчёта снижена.</span>}
        </div>
      )}
    </div>
  );
}

/** «CelesTrak, онлайн» → название источника ярче, состояние — цветом состояния. */
function SourceLabel({ label }: { label: string }) {
  const comma = label.indexOf(', ');
  if (comma < 0) return <>{label}</>;
  return (
    <>
      <span className={styles.source} translate="no">
        {label.slice(0, comma)}
      </span>
      {', '}
      <span className={styles.state}>{label.slice(comma + 2)}</span>
    </>
  );
}
