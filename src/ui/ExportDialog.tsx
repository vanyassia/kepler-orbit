import { Check, Copy, Download, Share, Video, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { isCustomId } from '../data/custom';
import type { ColumnGroup, ExportFormat, ExportMeta } from '../data/exportData';
import {
  buildTrackTable,
  COLUMN_GROUPS,
  defaultStep,
  elementsToText,
  exportFileName,
  fileType,
  forwardExportRange,
  fromInputValue,
  MAX_ROWS,
  rowCount,
  STEP_OPTIONS,
  tableToText,
  toInputValue,
} from '../data/exportData';
import { archiveWindow, orbitTimeBounds } from '../data/orbiters';
import { BODIES } from '../physics/bodies';
import type { PreparedOrbit } from '../physics/propagate';
import { useAppStore } from '../state/store';
import { surfaceCredit } from '../views/assets';
import type { SnapshotKind } from '../views/snapshot';
import { canRecordVideo, startRecording, useRecorder } from '../views/recorder';
import { canSnapshot, canvasToPng, captureView, subscribeSnapshots } from '../views/snapshot';
import { trackSpan } from '../views/trackCache';
import { SOURCE_LABELS } from './DataStatus';
import { canShareFile, copyText, downloadBlob, shareFile } from './download';
import styles from './ExportDialog.module.css';
import { fmt, fmtDateTime, fmtDuration, shownRangeNote } from './format';
import { rovingKeyDown, rovingTabIndex } from './roving';
import base from './TleDialog.module.css';
import { satelliteTitle } from './satelliteTitle';

type Tab = 'track' | 'elements' | 'image' | 'video';
type RangePreset = 'shown' | 'rev' | 'day' | 'custom';

const TABS: { id: Tab; label: string; short?: string }[] = [
  { id: 'track', label: 'Трасса' },
  { id: 'elements', label: 'Элементы орбиты', short: 'Элементы' },
  { id: 'image', label: 'Картинка' },
  { id: 'video', label: 'Видео' },
];

/** Длительность записи, с, и ускорение времени на время записи. */
const VIDEO_SECONDS = ['5', '10', '20', '30'] as const;
const VIDEO_SPEEDS = ['10', '60', '300', '1000', '5000'] as const;
const TAB_IDS = TABS.map((t) => t.id);

const FORMATS: { id: Exclude<ExportFormat, 'tsv'>; label: string; hint: string }[] = [
  { id: 'excel', label: 'Excel', hint: 'CSV для Excel и Numbers: «;» и десятичная запятая' },
  { id: 'csv', label: 'CSV', hint: 'Обычный CSV: «,» и десятичная точка (Python, MATLAB, Google Таблицы)' },
  { id: 'json', label: 'JSON', hint: 'Для программ: описание столбцов, единицы и строки' },
];
const FORMAT_IDS = FORMATS.map((f) => f.id);

const RANGES: { id: RangePreset; label: string }[] = [
  { id: 'shown', label: 'Как на экране' },
  { id: 'rev', label: '1 виток' },
  { id: 'day', label: 'Сутки' },
  { id: 'custom', label: 'Свой' },
];
const RANGE_IDS = RANGES.map((r) => r.id);

/** Выбор запоминается в этом браузере (если хранилище доступно). */
interface Prefs {
  tab: Tab;
  format: Exclude<ExportFormat, 'tsv'>;
  range: RangePreset;
  groups: ColumnGroup[];
  msk: boolean;
  image: SnapshotKind;
  videoSec: (typeof VIDEO_SECONDS)[number];
  videoSpeed: (typeof VIDEO_SPEEDS)[number];
}
const PREFS_KEY = 'kepler:export';
const PREFS_VERSION = 1;
const DEFAULT_PREFS: Prefs = { tab: 'track', format: 'excel', range: 'shown', groups: ['motion'], msk: true, image: 'map', videoSec: '10', videoSpeed: '300' };

function readPrefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    if (saved?.version !== PREFS_VERSION) return DEFAULT_PREFS;
    const p: Prefs = { ...DEFAULT_PREFS, ...saved };
    // Сохранённое значение, которого больше нет среди вариантов, — по умолчанию
    if (!TAB_IDS.includes(p.tab)) p.tab = DEFAULT_PREFS.tab;
    if (!VIDEO_SECONDS.includes(p.videoSec)) p.videoSec = DEFAULT_PREFS.videoSec;
    if (!VIDEO_SPEEDS.includes(p.videoSpeed)) p.videoSpeed = DEFAULT_PREFS.videoSpeed;
    if (!FORMAT_IDS.includes(p.format)) p.format = DEFAULT_PREFS.format;
    if (!RANGE_IDS.includes(p.range)) p.range = DEFAULT_PREFS.range;
    if (p.image !== 'map' && p.image !== 'globe') p.image = DEFAULT_PREFS.image;
    if (typeof p.msk !== 'boolean') p.msk = DEFAULT_PREFS.msk;
    const groupIds = COLUMN_GROUPS.map((g) => g.id);
    p.groups = Array.isArray(p.groups) ? p.groups.filter((g) => groupIds.includes(g)) : DEFAULT_PREFS.groups;
    return p;
  } catch {
    return DEFAULT_PREFS;
  }
}
function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...p, version: PREFS_VERSION }));
  } catch {
    /* частный режим — просто не запоминаем */
  }
}

const stepLabel = (s: number) => (s < 60 ? `${s} с` : s < 3600 ? `${s / 60} мин` : `${s / 3600} ч`);

/** Окно «Выгрузка данных». Монтируется заново при каждом открытии: время берётся на момент открытия. */
export function ExportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const orbit = useAppStore((s) => s.orbit);
  return open && orbit ? <ExportForm orbit={orbit} onClose={onClose} /> : null;
}

function ExportForm({ orbit, onClose }: { orbit: PreparedOrbit; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const idBase = useId();
  const record = useAppStore((s) => s.record)!;
  const revsBack = useAppStore((s) => s.revsBack);
  const revsForward = useAppStore((s) => s.revsForward);
  const view = useAppStore((s) => s.view);
  // Момент, от которого считается интервал, — время симуляции при открытии окна
  const [now] = useState(() => useAppStore.getState().simTime);
  const [prefs, setPrefs] = useState(readPrefs);
  const update = (p: Partial<Prefs>) =>
    setPrefs((old) => {
      const next = { ...old, ...p };
      savePrefs(next);
      return next;
    });
  const [step, setStep] = useState(() => defaultStep(orbit.T));
  const [customFrom, setCustomFrom] = useState(() => toInputValue(now));
  const [customTo, setCustomTo] = useState(() => toInputValue(now + 86_400_000));
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preparedShare, setPreparedShare] = useState<{ blob: Blob; name: string } | null>(null);
  useEffect(() => { setPreparedShare(null); }, [orbit, prefs.tab, prefs.image, prefs.format, prefs.range, prefs.groups, prefs.msk, step, customFrom, customTo]);
  const shareable = useMemo(canShareFile, []);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const el = orbit.elements;
  const meta: ExportMeta = {
    satellite: satelliteTitle(el).title,
    body: BODIES[el.body ?? 'earth'].name,
    source: SOURCE_LABELS[record.source],
    idLabel: isCustomId(el.noradId) || record.source === 'historic' || record.source === 'custom' ? null : record.source === 'horizons' ? 'Номер NAIF' : 'Номер NORAD',
  };
  const tle = record.tle;

  // Интервал таблицы
  const historical = archiveWindow(el.body, el.noradId);
  const { startMs, endMs } = orbitTimeBounds(el);
  const shownSpan = useMemo(() => trackSpan(orbit, revsBack, revsForward), [orbit, revsBack, revsForward]);
  const requestedRange = useMemo(() => {
    switch (prefs.range) {
      case 'shown': {
        if (historical) return { from: historical.startMs, to: historical.endMs };
        // Края — на целых секундах, как строки таблицы
        return { from: now - Math.round(shownSpan.back * orbit.T) * 1000, to: now + Math.round(shownSpan.forward * orbit.T) * 1000 };
      }
      case 'rev':
        return forwardExportRange(now, Math.round(orbit.T) * 1000, startMs, endMs);
      case 'day':
        return forwardExportRange(now, 86_400_000, startMs, endMs);
      case 'custom':
        return { from: fromInputValue(customFrom), to: fromInputValue(customTo) };
    }
  }, [prefs.range, orbit, now, shownSpan, customFrom, customTo, historical, startMs, endMs]);
  const range = { from: Math.max(startMs, requestedRange.from), to: Math.min(endMs, requestedRange.to) };
  const rangeError = !Number.isFinite(range.from) || !Number.isFinite(range.to)
    ? 'Заполните начало и конец интервала'
    : requestedRange.to <= requestedRange.from
      ? 'Конец интервала должен быть позже начала'
      : range.to <= range.from
        ? 'Выберите время в пределах полёта'
        : null;
  const rows = rangeError ? 0 : rowCount(range.from, range.to, step);
  const tooMany = rows > MAX_ROWS;

  // Образец: первые строки таблицы в выбранном формате
  const trackOpts = { fromMs: range.from, toMs: range.to, stepSec: step, groups: prefs.groups, msk: prefs.msk };
  const preview = useMemo(() => {
    if (rangeError) return null;
    const head = buildTrackTable(orbit, { ...trackOpts, toMs: Math.min(range.to, range.from + step * 1000 * 3) });
    return head;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orbit, range.from, range.to, step, prefs.groups, prefs.msk, rangeError]);
  // Размер файла: байты строк образца без заголовка, умноженные на число строк
  const bytesPerRow = useMemo(() => {
    if (!preview) return 0;
    const size = (text: string) => new Blob([text]).size;
    const all = tableToText(preview, prefs.format, meta);
    const one = tableToText({ ...preview, times: preview.times.slice(0, 1), rows: preview.rows.slice(0, 1) }, prefs.format, meta);
    return (size(all) - size(one)) / Math.max(1, preview.times.length - 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, prefs.format]);

  const flash = (text: string) => {
    setNotice(text);
    setTimeout(() => setNotice((n) => (n === text ? null : n)), 2500);
  };

  // Текст файла собирается только по нажатию: таблица может быть на десятки тысяч строк
  const makeFile = async (format: ExportFormat): Promise<{ blob: Blob; name: string } | null> => {
    const { ext, mime } = fileType(format);
    if (prefs.tab === 'track') {
      if (rangeError || tooMany) return null;
      const text = tableToText(buildTrackTable(orbit, trackOpts), format, meta);
      return { blob: new Blob([text], { type: `${mime};charset=utf-8` }), name: exportFileName(meta.satellite, 'трасса', range.from, ext) };
    }
    if (prefs.tab === 'elements') {
      const text = elementsToText(orbit, format, meta, tle);
      return { blob: new Blob([text], { type: `${mime};charset=utf-8` }), name: exportFileName(meta.satellite, 'элементы', el.epochMs, ext) };
    }
    const time = useAppStore.getState().simTime;
    const shot = captureView(prefs.image, snapshotCaption());
    const blob = shot && (await canvasToPng(shot));
    if (!blob) return null;
    return { blob, name: exportFileName(meta.satellite, prefs.image === 'map' ? 'карта' : 'глобус', time, 'png') };
  };

  const snapshotCaption = () => {
    const { simTime, layers } = useAppStore.getState();
    return {
      title: `${meta.satellite} · ${fmtDateTime(simTime)} UTC`,
      credit: `Кеплер · ${surfaceCredit(el.body ?? 'earth', layers.venusClouds && layers.imagery)}`,
    };
  };

  const run = async (action: 'download' | 'share' | 'copy') => {
    setBusy(true);
    try {
      if (action === 'copy') {
        // Для вставки в ячейки таблицы — столбцы через табуляцию
        const text = prefs.tab === 'track' ? tableToText(buildTrackTable(orbit, trackOpts), prefs.format === 'json' ? 'json' : 'tsv', meta) : elementsToText(orbit, prefs.format === 'json' ? 'json' : 'tsv', meta, tle);
        flash((await copyText(text)) ? (prefs.format === 'json' ? 'JSON скопирован' : 'Скопировано. Вставьте в таблицу') : 'Браузер не дал доступ к буферу обмена');
        return;
      }
      if (action === 'download') await new Promise((resolve) => setTimeout(resolve, 16));
      const file = action === 'share' && preparedShare ? preparedShare : await makeFile(prefs.format);
      if (!file) {
        flash(prefs.tab === 'image' ? 'Вид ещё не готов — откройте его и повторите' : 'Проверьте интервал и шаг');
        return;
      }
      if (action === 'share') {
        const result = await shareFile(file.blob, file.name);
        if (result === 'shared') {
          setPreparedShare(null);
          flash('Готово');
        } else if (result === 'blocked') {
          setPreparedShare(file);
          flash('Файл готов. Нажмите «Поделиться» ещё раз');
        } else if (result === 'failed') {
          flash('Браузер не смог передать файл. Попробуйте скачать его');
        }
      } else {
        downloadBlob(file.blob, file.name);
        flash(`Сохранено: ${file.name}`);
      }
    } catch (e) {
      // Например, на телефоне не хватило памяти на большой файл: говорим об этом, а не молчим
      console.warn('Выгрузка не удалась:', e);
      flash('Не получилось собрать файл — сократите интервал или увеличьте шаг');
    } finally {
      setBusy(false);
    }
  };

  // Картинка: какие виды сейчас на экране
  const mapReady = useSyncExternalStore(subscribeSnapshots, () => canSnapshot('map'));
  const globeReady = useSyncExternalStore(subscribeSnapshots, () => canSnapshot('globe'));
  const mapShown = view !== '3d' && mapReady;
  const globeShown = view !== '2d' && globeReady;
  const imageKind: SnapshotKind | null = prefs.image === 'globe' ? (globeShown ? 'globe' : mapShown ? 'map' : null) : mapShown ? 'map' : globeShown ? 'globe' : null;
  useEffect(() => {
    if (imageKind && imageKind !== prefs.image) update({ image: imageKind });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageKind]);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  useEffect(() => {
    if ((prefs.tab !== 'image' && prefs.tab !== 'video') || !imageKind) return setImageUrl(null);
    const shot = captureView(imageKind, snapshotCaption());
    if (!shot) return setImageUrl(null);
    let url: string | null = null;
    let alive = true;
    void canvasToPng(shot).then((b) => {
      if (!alive || !b) return;
      url = URL.createObjectURL(b);
      setImageUrl(url);
    });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.tab, imageKind]);

  const isText = prefs.tab === 'track' || prefs.tab === 'elements';
  const ext = isText ? fileType(prefs.format).ext.toUpperCase() : 'PNG';
  const disabled = busy || (prefs.tab === 'track' && (!!rangeError || tooMany)) || (prefs.tab === 'image' && !imageKind);

  // Видео: запись идёт над видом, окно закрывается, чтобы было видно полёт
  const videoOk = useMemo(canRecordVideo, []);
  const recording = useRecorder((s) => s.state.status === 'recording');
  const videoSec = Number(prefs.videoSec);
  const videoSpeed = Number(prefs.videoSpeed);
  const simSec = videoSec * videoSpeed;
  const startVideo = () => {
    if (!imageKind) return;
    const kind = imageKind;
    const currentTime = useAppStore.getState().simTime;
    const start = historical && currentTime >= historical.endMs ? historical.startMs : currentTime;
    const problem = startRecording({
      kind,
      durationSec: videoSec,
      speed: videoSpeed,
      caption: () => {
        const s = useAppStore.getState();
        return { ...snapshotCaption(), title: `${meta.satellite} · ${fmtDateTime(s.simTime)} UTC · ×${fmt(s.speed)}` };
      },
      fileName: (videoExt) => exportFileName(meta.satellite, kind === 'map' ? 'карта-видео' : 'глобус-видео', start, videoExt),
    });
    if (problem) flash(problem);
    else onClose();
  };

  return (
    <dialog ref={ref} className={`${base.dialog} ${styles.dialog}`} onClose={onClose} aria-labelledby={`${idBase}-title`}>
      <div className={base.form}>
        <div className={base.head}>
          <h2 id={`${idBase}-title`}>Выгрузка данных</h2>
          <button type="button" className={base.close} onClick={onClose} aria-label="Закрыть">
            <X size={18} />
          </button>
        </div>
        <p className={base.hint}>
          <span translate="no">{meta.satellite}</span> · {meta.body} · {meta.source}
        </p>

        <div className={styles.tabs} role="tablist" aria-label="Что выгрузить" onKeyDown={(e) => rovingKeyDown(e, TAB_IDS, prefs.tab, (tab) => update({ tab }))}>
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={prefs.tab === t.id} tabIndex={rovingTabIndex(prefs.tab === t.id)} onClick={() => update({ tab: t.id })} aria-label={t.short ? t.label : undefined}>
              {t.short ? (
                <>
                  <span className={styles.tabFull}>{t.label}</span>
                  <span className={styles.tabShort} aria-hidden="true">
                    {t.short}
                  </span>
                </>
              ) : (
                t.label
              )}
            </button>
          ))}
        </div>

        {prefs.tab === 'track' && (
          <>
            <Field label="Интервал">
              <Segmented ids={RANGE_IDS} items={RANGES} value={prefs.range} onChange={(range) => update({ range })} label="Интервал" />
              {prefs.range === 'custom' ? (
                <div className={styles.dates}>
                  <label>
                    <span>Начало, UTC</span>
                    <input type="datetime-local" step={1} value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className={styles.input} />
                  </label>
                  <label>
                    <span>Конец, UTC</span>
                    <input type="datetime-local" step={1} value={customTo} onChange={(e) => setCustomTo(e.target.value)} className={styles.input} />
                  </label>
                </div>
              ) : (
                <p className={styles.note}>
                  {prefs.range === 'shown' && shownRangeNote(revsBack, revsForward, shownSpan, el.repeatRevs, historical?.label)}
                  {!rangeError && (
                    <span className="num">
                      {fmtDateTime(range.from)} — {fmtDateTime(range.to)} UTC
                    </span>
                  )}
                </p>
              )}
            </Field>

            <div className={styles.row2}>
              <Field label="Шаг" htmlFor={`${idBase}-step`}>
                <select id={`${idBase}-step`} className={styles.input} value={step} onChange={(e) => setStep(Number(e.target.value))}>
                  {STEP_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {stepLabel(s)}
                      {s === defaultStep(orbit.T) ? ' — как на карте' : ''}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Строк">
                <p className={styles.count} data-warn={tooMany || undefined} aria-live="polite">
                  {rangeError ?? (
                    <>
                      <span className="num">{fmt(rows)}</span>
                      {!tooMany && <span className={styles.size}> · ≈ {fmtSize(rows * bytesPerRow)}</span>}
                      {!rangeError && <span className={styles.size}> · {fmtDuration((range.to - range.from) / 1000)}</span>}
                    </>
                  )}
                </p>
              </Field>
            </div>
            {tooMany && (
              <p className={base.error} role="alert">
                Больше {fmt(MAX_ROWS)} строк: увеличьте шаг или сократите интервал.
              </p>
            )}

            <Field label="Столбцы">
              <p className={styles.note}>Всегда: время UTC, t − t₀, широта φ, долгота λ, высота h.</p>
              <div className={styles.checks}>
                {COLUMN_GROUPS.map((g) => (
                  <Check2
                    key={g.id}
                    checked={prefs.groups.includes(g.id)}
                    onChange={(on) => update({ groups: on ? [...prefs.groups, g.id] : prefs.groups.filter((x) => x !== g.id) })}
                    label={g.label}
                    hint={g.hint}
                  />
                ))}
                <Check2 checked={prefs.msk} onChange={(msk) => update({ msk })} label="Московское время" hint="ещё один столбец" />
              </div>
            </Field>
          </>
        )}

        {prefs.tab === 'elements' && (
          <p className={styles.note}>
            Шесть элементов на эпоху {fmtDateTime(el.epochMs)} UTC, постоянные тела (μ, R) и производные величины: период, большая полуось, высоты перицентра и апоцентра
            {tle ? ', строки TLE' : ''}.
          </p>
        )}

        {isText && (
          <Field label="Формат">
            <Segmented ids={FORMAT_IDS} items={FORMATS} value={prefs.format} onChange={(format) => update({ format })} label="Формат" />
            <p className={styles.note}>{FORMATS.find((f) => f.id === prefs.format)!.hint}</p>
          </Field>
        )}

        {isText && (
          <div className={styles.preview} role="region" tabIndex={0} aria-label="Образец выгрузки"
            onKeyDown={(e) => {
              if (e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
              const preview = e.currentTarget;
              if (preview.scrollWidth <= preview.clientWidth) return;
              e.preventDefault();
              preview.scrollLeft += e.key === 'ArrowRight' ? 48 : -48;
            }}
          >
            <pre>{previewText(prefs.tab === 'track' ? (preview ? tableToText(preview, prefs.format === 'excel' ? 'tsv' : prefs.format, meta) : '') : elementsToText(orbit, prefs.format === 'excel' ? 'tsv' : prefs.format, meta, tle), prefs.format)}</pre>
          </div>
        )}

        {prefs.tab === 'video' && (
          <>
            <Field label="Длительность">
              <Segmented ids={[...VIDEO_SECONDS]} items={VIDEO_SECONDS.map((s) => ({ id: s, label: `${s} с` }))} value={prefs.videoSec} onChange={(videoSec) => update({ videoSec })} label="Длительность" />
            </Field>
            <Field label="Ускорение времени">
              <Segmented ids={[...VIDEO_SPEEDS]} items={VIDEO_SPEEDS.map((s) => ({ id: s, label: `×${fmt(Number(s))}` }))} value={prefs.videoSpeed} onChange={(videoSpeed) => update({ videoSpeed })} label="Ускорение времени" />
              <p className={styles.note}>
                За {videoSec} с записи пройдёт {fmtDuration(simSec)} модельного времени, витков: {fmt(simSec / orbit.T, simSec / orbit.T < 10 ? 2 : 1)}. После записи вернётся прежнее
                ускорение.
              </p>
            </Field>
            {!videoOk && (
              <p className={base.error} role="alert">
                Этот браузер не умеет записывать видео. Подойдут Safari, Chrome, Firefox и Edge последних версий.
              </p>
            )}
          </>
        )}

        {(prefs.tab === 'image' || prefs.tab === 'video') && (
          <>
            <Field label="Вид">
              <Segmented
                ids={['map', 'globe'] as SnapshotKind[]}
                items={[
                  { id: 'map', label: 'Карта', disabled: !mapShown },
                  { id: 'globe', label: 'Глобус', disabled: !globeShown },
                ]}
                value={imageKind ?? prefs.image}
                onChange={(image) => update({ image })}
                label="Вид"
              />
              <p className={styles.note}>
                {prefs.tab === 'image'
                  ? 'Как сейчас на экране, в полном разрешении, с названием спутника и временем.'
                  : 'Как на экране, 30 кадров в секунду, до Full HD; в кадре — спутник, время и ускорение. Двигать и приближать вид можно прямо во время записи.'}{' '}
                {!mapShown || !globeShown ? 'Второй вид можно выбрать, если открыть его или «Оба вида».' : ''}
              </p>
            </Field>
            <div className={styles.imageBox}>{imageUrl ? <img src={imageUrl} alt="Образец картинки" /> : <span className={styles.note}>{imageKind ? 'Готовим образец…' : 'Откройте карту или глобус'}</span>}</div>
          </>
        )}

        <div className={`${base.actions} ${styles.actions}`}>
          <span className={styles.notice} role="status" aria-live="polite">
            {busy ? 'Готовим файл…' : notice}
          </span>
          {isText && (
            <button type="button" className={`${base.secondary} ${styles.btn}`} onClick={() => void run('copy')} disabled={disabled} title={prefs.format === 'json' ? undefined : 'Столбцы через табуляцию — вставляются прямо в ячейки Excel, Numbers, Google Таблиц'}>
              {(notice?.startsWith('Скопировано') || notice === 'JSON скопирован') ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />} {prefs.format === 'json' ? 'Скопировать JSON' : 'Скопировать'}
            </button>
          )}
          {prefs.tab === 'video' ? (
            <button type="button" className={`${base.primary} ${styles.btn}`} onClick={startVideo} disabled={!videoOk || recording || !imageKind}>
              <Video size={15} aria-hidden="true" /> {recording ? 'Запись уже идёт' : `Записать ${videoSec} с`}
            </button>
          ) : (
            <>
              {shareable && (
                <button type="button" className={`${base.secondary} ${styles.btn}`} onClick={() => void run('share')} disabled={disabled}>
                  <Share size={15} aria-hidden="true" /> Отправить
                </button>
              )}
              <button type="button" className={`${base.primary} ${styles.btn}`} onClick={() => void run('download')} disabled={disabled}>
                <Download size={15} aria-hidden="true" /> Скачать {ext}
              </button>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}

/** Образец: первые строки, у JSON — начало текста. */
function previewText(text: string, format: ExportFormat): string {
  const clean = text.replace(/^﻿/, '');
  if (format === 'json') {
    const lines = clean.split('\n');
    return lines.length > 14 ? lines.slice(0, 14).join('\n') + '\n…' : clean;
  }
  if (format === 'csv') {
    const lines = clean.trimEnd().split('\n');
    return lines.slice(0, 22).join('\n') + (lines.length > 22 ? '\n…' : '');
  }
  // Таблица: выровнять столбцы пробелами, чтобы образец читался
  const rows = clean.trimEnd().split('\n').map((l) => l.split('\t'));
  const widths = rows[0].map((_, j) => Math.max(...rows.map((r) => (r[j] ?? '').length)));
  const shown = rows.slice(0, 22).map((r) => r.map((c, j) => c.padEnd(widths[j])).join('  '));
  return shown.join('\n') + (rows.length > 22 ? '\n…' : '');
}

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${Math.round(bytes)} Б`;
  if (bytes < 1024 * 1024) return `${fmt(bytes / 1024, 0)} КБ`;
  return `${fmt(bytes / 1024 / 1024, 1)} МБ`;
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className={styles.field}>
      {htmlFor ? (
        <label htmlFor={htmlFor} className={styles.label}>
          {label}
        </label>
      ) : (
        <span className={styles.label}>{label}</span>
      )}
      {children}
    </div>
  );
}

function Segmented<T extends string>({
  ids,
  items,
  value,
  onChange,
  label,
}: {
  ids: T[];
  items: { id: T; label: string; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  const enabled = items.filter((i) => !i.disabled).map((i) => i.id);
  return (
    <div className={styles.segmented} role="radiogroup" aria-label={label} onKeyDown={(e) => rovingKeyDown(e, enabled.length ? enabled : ids, value, onChange)}>
      {items.map((i) => (
        <button key={i.id} type="button" role="radio" aria-checked={value === i.id} tabIndex={rovingTabIndex(value === i.id)} disabled={i.disabled} onClick={() => onChange(i.id)}>
          {i.label}
        </button>
      ))}
    </div>
  );
}

function Check2({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className={styles.check}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className={styles.box} aria-hidden="true" />
      <span>
        {label} <span className={styles.hint}>{hint}</span>
      </span>
    </label>
  );
}
