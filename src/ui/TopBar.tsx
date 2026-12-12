import { Columns2, Download, Globe2, Map, PanelLeft, Presentation } from 'lucide-react';
import { useWallClock } from '../hooks/useSimClock';
import { rovingKeyDown, rovingTabIndex } from './roving';
import { type ViewMode, useAppStore } from '../state/store';
import { BodySwitcher } from './BodySwitcher';
import { DataStatus } from './DataStatus';
import { ExportDialog } from './ExportDialog';
import { startPresentation } from './Presentation';
import { SatelliteSearch } from './SatelliteSearch';
import { SettingsButton } from './SettingsButton';
import styles from './TopBar.module.css';
import { fmtTime } from './format';

export function TopBar() {
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const hasOrbit = useAppStore((s) => !!s.orbit);
  const exportOpen = useAppStore((s) => s.exportOpen);
  const setExportOpen = useAppStore((s) => s.setExportOpen);

  return (
    <header className={styles.bar} data-chrome="">
      <div className={styles.brand}>
        <Logo />
        <span className={styles.name} translate="no">
          Кеплер
        </span>
      </div>
      <button
        type="button"
        className={`${styles.iconBtn} ${styles.panelToggle}`}
        onClick={() => setSidebarOpen(!sidebarOpen)}
        aria-label="Параметры спутника"
        title={sidebarOpen ? 'Свернуть панель' : 'Параметры спутника'}
        aria-expanded={sidebarOpen}
        aria-controls="sidebar"
      >
        <PanelLeft size={18} />
      </button>
      <BodySwitcher />
      <SatelliteSearch />
      <ViewSwitcher />
      <div className={styles.right}>
        <DataStatus />
        <button
          type="button"
          className={`${styles.iconBtn} ${styles.exportBtn}`}
          onClick={startPresentation}
          disabled={!hasOrbit}
          aria-label="Показ"
          title="Режим показа: только карта или глобус на весь экран. Выход — Esc"
        >
          <Presentation size={16} aria-hidden="true" />
          <span className={styles.btnLabel}>Показ</span>
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${styles.exportBtn}`}
          onClick={() => setExportOpen(true)}
          disabled={!hasOrbit}
          aria-label="Выгрузка данных"
          title="Выгрузка данных: таблица трассы, элементы орбиты, картинка, видео"
        >
          <Download size={16} aria-hidden="true" />
          <span className={styles.btnLabel}>Выгрузка</span>
        </button>
        <SettingsButton className={styles.iconBtn} />
        <WallClocks />
      </div>
      <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} />
    </header>
  );
}

function WallClocks() {
  const now = useWallClock();
  return (
    <div className={styles.clocks} role="group" aria-label="Текущее время">
      <span>
        <span className={styles.zone}>UTC</span> <span className="num">{fmtTime(now)}</span>
      </span>
      <span>
        <span className={styles.zone}>МСК</span> <span className="num">{fmtTime(now, 'MSK')}</span>
      </span>
    </div>
  );
}

function Logo() {
  return <img className={styles.logo} src={`${import.meta.env.BASE_URL}kepler.svg`} width={44} height={41} alt="" />;
}

const VIEWS: { id: ViewMode; label: string; icon: typeof Map }[] = [
  { id: 'split', label: 'Оба вида', icon: Columns2 },
  { id: '3d', label: 'Глобус', icon: Globe2 },
  { id: '2d', label: 'Карта', icon: Map },
];
const VIEW_IDS = VIEWS.map((v) => v.id);

function ViewSwitcher() {
  const view = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);
  return (
    <div
      className={styles.switcher}
      data-chrome=""
      role="tablist"
      aria-label="Вид"
      style={{ viewTransitionName: 'view-switcher' }}
      onKeyDown={(e) => rovingKeyDown(e, VIEW_IDS, view, setView)}
    >
      {VIEWS.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-label={label}
          title={label}
          aria-selected={view === id}
          tabIndex={rovingTabIndex(view === id)}
          className={styles.tab}
          onClick={() => setView(id)}
        >
          <Icon size={16} />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}
