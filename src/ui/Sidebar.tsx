import { Activity, ChevronDown, Download, History, Orbit, PanelLeftClose, Plus, Satellite, Presentation, Star, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SatelliteRecord } from '../data/celestrak';
import { customToRecord } from '../data/custom';
import { historicById } from '../data/historicOrbiters';
import { archiveWindow, ORBITERS } from '../data/orbiters';
import { photoFor } from '../data/photos';
import { POPULAR_GROUPS, POPULAR_SATELLITES } from '../data/popular';
import { catalogSatelliteStatus, loadSatelliteStatuses, localSatelliteStatus, type SatelliteStatus, type SatelliteStatusCatalog } from '../data/satelliteStatus';
import { BODIES } from '../physics/bodies';
import { useThrottledSimTime } from '../hooks/useSimClock';
import { RAD } from '../physics/constants';
import { propagate } from '../physics/propagate';
import { DRAWER_QUERY } from '../state/displayPreferences';
import { useAppStore } from '../state/store';
import { CapsLabel } from './CapsLabel';
import { SheetHandle } from './SheetHandle';
import { CustomOrbitDialog } from './CustomOrbitDialog';
import { FormulaSteps } from './FormulaSteps';
import { OrbitCharts } from './OrbitCharts';
import { OrbitTuner } from './OrbitTuner';
import { PassFinder } from './PassFinder';
import { PhotoThumb } from './SatellitePhoto';
import { startPresentation } from './Presentation';
import styles from './Sidebar.module.css';
import { fmt, fmtDateTime, fmtLat, fmtLon } from './format';
import { satelliteTitle } from './satelliteTitle';

function useDrawerMode(): boolean {
  const [drawer, setDrawer] = useState(() => matchMedia(DRAWER_QUERY).matches);
  useEffect(() => {
    const mq = matchMedia(DRAWER_QUERY);
    const onChange = () => {
      setDrawer(mq.matches);
      useAppStore.getState().setSidebarOpen(!mq.matches);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return drawer;
}

export function Sidebar() {
  const open = useAppStore((s) => s.sidebarOpen);
  const setOpen = useAppStore((s) => s.setSidebarOpen);
  // Окно выгрузки живёт в шапке: пока оно открыто, шапку не выключаем — окно само держит фокус
  const exportOpen = useAppStore((s) => s.exportOpen);
  const drawer = useDrawerMode();
  const asideRef = useRef<HTMLElement>(null);
  const modal = open && drawer;

  // Переводим фокус между кнопками синхронно с их появлением.
  // Отложенный фокус мог перехватить ввод в поиске сразу после Alt+/.
  const wasOpen = useRef(open);
  useLayoutEffect(() => {
    const changed = wasOpen.current !== open;
    wasOpen.current = open;
    if (drawer || !changed) return;
    const previous = document.getElementById(open ? 'sidebar-toggle' : 'sidebar-close');
    if (document.activeElement === previous || document.activeElement === document.body) {
      document.getElementById(open ? 'sidebar-close' : 'sidebar-toggle')?.focus();
    }
  }, [drawer, open]);

  useEffect(() => {
    if (!modal) return;
    const onKey = (e: KeyboardEvent) => {
      // Esc в открытом окне (свой спутник, TLE, снимок) закрывает только окно, а не панель
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal, setOpen]);

  // Объявлено раньше эффекта фокуса: при закрытии страница включается до того, как фокус вернётся на кнопку
  useEffect(() => {
    const aside = asideRef.current;
    if (!modal || exportOpen || !aside?.parentElement) return;
    // Подложку не выключаем: касание мимо панели её закрывает
    const others = [...aside.parentElement.children].filter((el): el is HTMLElement => el !== aside && el instanceof HTMLElement && !el.inert && !('sidebarBackdrop' in el.dataset));
    others.forEach((el) => (el.inert = true));
    return () => others.forEach((el) => (el.inert = false));
  }, [modal, exportOpen]);

  // Выдвинутая панель закрывает вид, как окно: фокус переходит в неё, остальная страница
  // выключается (inert — Tab не уходит под панель), после закрытия фокус возвращается на кнопку
  useEffect(() => {
    const aside = asideRef.current;
    if (!modal || !aside) return;
    // Куда вернуть фокус. Обычно это кнопка панели, но к этому моменту она уже выключена (inert)
    // и фокус ушёл на body — тогда ниже берём саму кнопку
    const active = document.activeElement;
    const back = active instanceof HTMLElement && active !== document.body && !aside.contains(active) ? active : null;
    if (!aside.contains(document.activeElement)) aside.focus({ preventScroll: true });
    return () => {
      const toggle = document.getElementById('sidebar-toggle');
      // Фокус возвращаем, только если он остался в панели или потерялся (панель закрыли с клавиатуры)
      const lost = !document.activeElement || document.activeElement === document.body || aside.contains(document.activeElement);
      if (lost) (back?.isConnected ? back : toggle)?.focus({ preventScroll: true });
    };
  }, [modal]);

  return (
    <aside
      id="sidebar"
      ref={asideRef}
      className={styles.sidebar}
      data-open={open}
      aria-label="Параметры спутника"
      data-chrome=""
      role={modal ? 'dialog' : undefined}
      aria-modal={modal || undefined}
      tabIndex={modal ? -1 : undefined}
    >
      <SheetHandle expanded className={styles.handle} />
      <button
        id="sidebar-close"
        type="button"
        className={styles.close}
        onClick={() => setOpen(false)}
        aria-label={drawer ? 'Закрыть панель' : 'Параметры спутника'}
        aria-expanded={open}
        aria-controls="sidebar"
        title="Свернуть панель"
      >
        {drawer ? <X size={18} /> : <PanelLeftClose size={18} />}
      </button>
      <SatelliteCard />
      {/* У своего спутника ползунки — первым разделом: так нагляднее, как они меняют всё ниже */}
      <OrbitTuner />
      <Telemetry />
      <TelemetryDetails />
      <OrbitCharts />
      <QuickPicks />
      <OrbitElements />
      <PassFinder />
      <FormulaSteps />
    </aside>
  );
}

function SatelliteCard() {
  const record = useAppStore((s) => s.record);
  const setExportOpen = useAppStore((s) => s.setExportOpen);
  const loading = useAppStore((s) => s.loading);
  const favorites = useAppStore((s) => s.favorites);
  const toggleFavorite = useAppStore((s) => s.toggleFavorite);
  const tuned = useAppStore((s) => s.tuneBase !== null);

  if (!record) {
    return (
      <section className={styles.card}>
        <p className={styles.muted}>{loading ? 'Загрузка элементов орбиты…' : 'Выберите спутник'}</p>
      </section>
    );
  }
  const el = record.elements;
  const body = el.body ?? 'earth';
  const starred = favorites.some((item) => item.body === body && item.id === el.noradId);
  const archive = archiveWindow(el.body, el.noradId);
  const orbiterDetail = ORBITERS.find((entry) => entry.body === el.body && entry.naifId === el.noradId)?.detail;
  const { title, subtitle } = satelliteTitle(el);
  // У своего спутника снимка нет: номер у него условный
  const photo = record.source === 'custom' ? null : photoFor(el.body, el.noradId);
  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <div className={styles.cardTitle}>
          <div className={styles.nameLine}>
            <h1 className={styles.satName} translate="no">{title}</h1>
            {record.source !== 'custom' && record.source !== 'manual' && (
              <button type="button" className={styles.star} aria-pressed={starred}
                aria-label="Избранное" title={starred ? 'Убрать из избранного' : 'Добавить в избранное'}
                onClick={() => toggleFavorite({ body, id: el.noradId, title })}>
                <Star size={16} fill={starred ? 'currentColor' : 'none'} />
              </button>
            )}
          </div>
          <div className={styles.identity}>
            {subtitle && <div className={styles.satSub} translate="no">{subtitle}</div>}
            <SatelliteStatusLine record={record} />
          </div>
        </div>
        {photo && <PhotoThumb photo={photo} title={title} />}
      </div>
      <div className={styles.epoch}>
        Эпоха элементов <time dateTime={new Date(el.epochMs).toISOString()}>{fmtDateTime(el.epochMs)} UTC</time>
      </div>
      <div className={styles.cardActions}>
        <button type="button" className={styles.exportBtn} data-snow="" onClick={() => setExportOpen(true)}>
          <Download size={14} aria-hidden="true" /> Выгрузка данных
        </button>
        <button type="button" className={styles.exportBtn} data-snow="" onClick={startPresentation} title="Только карта или глобус на весь экран. Выход — Esc или кнопка в углу">
          <Presentation size={14} aria-hidden="true" /> Показ
        </button>
      </div>
      {tuned && <p className={styles.satNote}>Орбита изменена ползунками в разделе «Изменить орбиту».</p>}
      {record.source === 'historic' && <p className={styles.satNote}>{historicById(el.noradId)?.detail}</p>}
      {archive && <p className={styles.satNote}>{archive.note}</p>}
      {orbiterDetail && <p className={styles.satNote}>{orbiterDetail}</p>}
    </section>
  );
}

const STATUS_LABEL: Record<SatelliteStatus | 'loading', string> = {
  active: 'Активен',
  partial: 'Работает частично',
  standby: 'В резерве',
  inactive: 'Неактивен',
  deorbited: 'Сошёл с орбиты',
  ended: 'Миссия завершена',
  historic: 'Исторический аппарат',
  natural: 'Естественный спутник',
  custom: 'Своя орбита',
  unknown: 'Статус неизвестен',
  loading: 'Статус уточняется…',
};

function SatelliteStatusLine({ record }: { record: SatelliteRecord }) {
  const localStatus = localSatelliteStatus(record);
  const catalogId = localStatus === null ? record.elements.noradId : null;
  const [catalog, setCatalog] = useState<SatelliteStatusCatalog | null>();

  useEffect(() => {
    if (catalogId === null) return;
    let current = true;
    void loadSatelliteStatuses().then(
      (items) => { if (current) setCatalog(items); },
      () => { if (current) setCatalog(null); },
    );
    return () => { current = false; };
  }, [catalogId]);

  const status = localStatus ??
    (catalog === undefined ? 'loading' : catalogSatelliteStatus(record.elements.noradId, catalog ?? {}));

  return (
    <p className={styles.satStatus} data-status={status} aria-live="polite">
      <span className={styles.satStatusDot} aria-hidden="true" />
      <span>{STATUS_LABEL[status]}</span>
    </p>
  );
}

type QuickPick = { noradId: number; title: string; note: string };

function QuickPicks() {
  const current = useAppStore((s) => s.record?.elements.noradId);
  const pending = useAppStore((s) => s.pendingNorad);
  const loadNorad = useAppStore((s) => s.loadNorad);
  const body = useAppStore((s) => s.body);
  const customSats = useAppStore((s) => s.customSats);
  const favorites = useAppStore((s) => s.favorites);
  const saved = favorites.filter((f) => f.body === body);
  const setRecord = useAppStore((s) => s.setRecord);
  const removeCustom = useAppStore((s) => s.removeCustom);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const earth = body === 'earth';
  const mine = customSats.filter((c) => c.body === body);
  // У Земли показываем короткий список, у остальных тел — все аппараты из снимка JPL Horizons.
  // Выбранный спутник не из короткого списка остаётся виден среди кнопок.
  const picks: QuickPick[] = earth
    ? POPULAR_SATELLITES.filter((p) => p.featured || p.noradId === current)
    : ORBITERS.filter((o) => o.body === body).map((o) => ({ noradId: o.naifId, title: o.title, note: o.note }));
  const chip = (p: QuickPick) => (
    <button
      key={p.noradId}
      type="button"
      className={styles.chip}
      data-frost="chip"
      aria-pressed={current === p.noradId}
      data-pending={pending === p.noradId || undefined}
      title={p.note}
      onClick={() => void loadNorad(p.noradId, body)}
    >
      {p.title}
    </button>
  );
  const expanded = earth && showAll;
  return (
    <details className={styles.details} open>
      <summary><Satellite size={17} />Быстрый выбор<ChevronDown size={16} /></summary>
      {saved.length > 0 && (
        <>
          <h3 className={styles.pickGroupLabel}>Избранные спутники</h3>
          <div className={styles.chips}>
            {saved.map((f) => chip({ noradId: f.id, title: f.title, note: f.title }))}
          </div>
        </>
      )}
      <div className={styles.chips}>
        {!expanded && picks.filter((p) => !saved.some((f) => f.id === p.noradId)).map(chip)}
        {/* Свои спутники этого тела: выбор и удаление */}
        {mine.map((c) => (
          <span key={c.id} className={styles.customChip} data-current={current === c.id || undefined}>
            <button type="button" className={styles.chip} data-frost="chip" aria-pressed={current === c.id} title={`Свой спутник: ${c.name}`} onClick={() => setRecord(customToRecord(c))}>
              {c.name}
            </button>
            <button type="button" className={styles.chipRemove} aria-label={`Удалить спутник «${c.name}»`} title="Удалить" onClick={() => confirm(`Удалить спутник «${c.name}»? Вернуть его будет нельзя.`) && removeCustom(c.id)}>
              <X size={12} />
            </button>
          </span>
        ))}
        {earth && (
          <button type="button" className={`${styles.chip} ${styles.moreChip}`} aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Свернуть список' : `Все спутники: ${POPULAR_SATELLITES.length}`}
          </button>
        )}
        <button type="button" className={`${styles.chip} ${styles.addChip}`} data-snow="" onClick={() => setDialogOpen(true)}>
          <Plus size={13} aria-hidden="true" /> Создать свой спутник
        </button>
      </div>
      {/* Группы — под кнопками: «Свернуть список» остаётся рядом, а не в конце длинного списка */}
      {expanded &&
        POPULAR_GROUPS.map((g) => (
          <div key={g.label} className={styles.pickGroup}>
            <h3 className={styles.pickGroupLabel}>{g.label}</h3>
            <div className={styles.chips}>{g.satellites.map(chip)}</div>
          </div>
        ))}
      <CustomOrbitDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </details>
  );
}

function Telemetry() {
  const orbit = useAppStore((s) => s.orbit);
  const t = useThrottledSimTime(100);
  const s = useMemo(() => (orbit ? propagate(orbit, t) : null), [orbit, t]);
  if (!orbit || !s) return null;
  return (
    <section className={styles.section} data-aurora="sky">
      <h2 className="visually-hidden">Текущее положение</h2>
      <div className={styles.bigGrid} data-long={orbit.hApogee >= 99_999.95 || undefined}>
        <Big label="Высота h" value={fmt(s.h, 1)} unit="км" />
        <Big label="Скорость V" value={fmt(s.V, 3)} unit="км/с" />
        <Big label="Широта φ" value={fmtLat(s.lat * RAD, 2)} />
        <Big label="Долгота λ" value={fmtLon(s.lon * RAD, 2)} />
      </div>
      {orbit.body.id === 'saturn' && <p className={styles.satNote}>Высота отсчитывается от экваториального радиуса 60 268 км.</p>}
    </section>
  );
}

function TelemetryDetails() {
  const [expanded, setExpanded] = useState(true);
  const orbit = useAppStore((s) => s.orbit);
  if (!orbit) return null;
  return (
    <details className={styles.details} open={expanded} onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary><Activity size={17} />Параметры движения<ChevronDown size={16} /></summary>
      {expanded && <MotionRows />}
    </details>
  );
}

function MotionRows() {
  const orbit = useAppStore((s) => s.orbit);
  const t = useThrottledSimTime(100);
  if (!orbit) return null;
  const s = propagate(orbit, t);
  return (
    <dl className={styles.rows}>
      <Row label="Радиус-вектор r" value={fmt(s.r, 1)} unit="км" />
      <Row label="Истинная аномалия ν" value={fmt(s.theta * RAD, 2)} unit="°" />
      <Row label="Аргумент широты u" value={fmt(s.u * RAD, 2)} unit="°" />
      <Row label="Радиальная скорость Vr" value={fmt(s.Vr, 4)} unit="км/с" />
      <Row
        label="Виток от эпохи"
        value={String(s.revolution)}
        action={
          <button
            type="button"
            className={styles.rowAction}
            onClick={() => useAppStore.getState().setSimTime(orbit.epochMs)}
            title={`Перейти к эпохе элементов: ${fmtDateTime(orbit.epochMs)} UTC`}
          >
            <History size={12} aria-hidden="true" />к эпохе
          </button>
        }
      />
    </dl>
  );
}

function OrbitElements() {
  const orbit = useAppStore((s) => s.orbit);
  const record = useAppStore((s) => s.record);
  if (!orbit || !record) return null;
  const el = orbit.elements;
  const earth = orbit.body.id === 'earth';
  return (
    <details className={styles.details}>
      <summary><Orbit size={17} />Элементы орбиты<ChevronDown size={16} /></summary>
      <dl className={styles.rows}>
        <Row label="Большая полуось a" value={fmt(orbit.a, 1)} unit="км" />
        <Row label="Эксцентриситет e" value={fmt(orbit.e, 6)} />
        <Row label="Наклонение i" value={fmt(el.inclinationDeg, 4)} unit="°" />
        <Row label="Долгота восх. узла Ω" value={fmt(el.raanDeg, 4)} unit="°" />
        <Row label="Аргумент перицентра ω" value={fmt(el.argPerigeeDeg, 4)} unit="°" />
        <Row label="Средняя аномалия M₀" value={fmt(el.meanAnomalyDeg, 4)} unit="°" />
        <Row label="Среднее движение N" value={fmt(el.meanMotion, 5)} unit="об/сут" />
        <Row label="Период T" value={fmt(orbit.T / 60, 2)} unit="мин" />
        {/* Перигей и апогей — только у Земли (как в листке); у Луны и Марса — перицентр и апоцентр */}
        <Row label={earth ? 'Высота перигея' : 'Высота перицентра'} value={fmt(orbit.hPerigee, 1)} unit="км" />
        <Row label={earth ? 'Высота апогея' : 'Высота апоцентра'} value={fmt(orbit.hApogee, 1)} unit="км" />
      </dl>
      <dl className={styles.ids}>
        {record.source === 'custom' || record.source === 'historic' ? (
          <div>
            <dt>Орбита</dt>
            <dd>{record.source === 'custom' ? 'своя' : 'историческая'}</dd>
          </div>
        ) : (
          <div>
            <dt>{record.source === 'horizons' ? 'NAIF' : 'NORAD'}</dt>
            <dd className="num">{el.noradId}</dd>
          </div>
        )}
        {el.body && el.body !== 'earth' && (
          <div>
            <dt>Центральное тело</dt>
            <dd>{BODIES[el.body].name}</dd>
          </div>
        )}
        {el.cosparId && (
          <div>
            <dt>COSPAR</dt>
            <dd className="num">{el.cosparId}</dd>
          </div>
        )}
      </dl>
    </details>
  );
}

function Big({ label, value, unit: unitProp }: { label: string; value: string; unit?: string }) {
  // «23,95° с. ш.»: полушарие идёт мелким шрифтом, как единица (в Tektur «д» похожа на латинскую «g»)
  const hemi = unitProp ? null : /^(.*°)\s(.+)$/.exec(value);
  const num = hemi ? hemi[1] : value;
  const unit = hemi ? hemi[2] : unitProp;
  return (
    <div className={styles.big}>
      <div className={styles.bigLabel}><CapsLabel text={label} /></div>
      <div className={styles.bigValue}>
        <span className={styles.bigNum}>{num}</span>
        {unit && <span className={styles.bigUnit}>{'\u00a0' + unit}</span>}
      </div>
    </div>
  );
}

function Row({ label, value, unit, action }: { label: string; value: string; unit?: string; action?: React.ReactNode }) {
  return (
    <div className={styles.row}>
      <dt>{label}</dt>
      <dd>
        {action}
        <span className="num">{value}</span>
        {unit && <span className={styles.unit}>{unit === '°' ? unit : '\u00a0' + unit}</span>}
      </dd>
    </div>
  );
}
