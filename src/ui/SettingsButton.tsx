import { BookOpen, Settings, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { DISPLAY_ZONES, VIEW_MODES, type DisplayZone, type ViewMode } from '../state/displayPreferences';
import { useAppStore } from '../state/store';
import styles from './SettingsButton.module.css';
import dialogStyles from './TleDialog.module.css';

const viewLabels: Record<ViewMode, string> = { '2d': 'Карта', '3d': 'Глобус', split: 'Оба вида' };
const zoneLabels: Record<DisplayZone, string> = { MSK: 'МСК', UTC: 'UTC', local: 'Местное' };

export function SettingsButton({ className }: { className: string }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const startupView = useAppStore((s) => s.startupView);
  const zone = useAppStore((s) => s.displayZone);
  const winterTheme = useAppStore((s) => s.winterTheme);
  const { setStartupView, setDisplayZone, setWinterTheme, resetDisplayPreferences } = useAppStore.getState();
  const [restored, setRestored] = useState(false);

  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        aria-label="Настройки"
        aria-haspopup="dialog"
        title="Настройки"
        onClick={() => {
          setRestored(false);
          dialog.current?.showModal();
        }}
      >
        <Settings size={17} aria-hidden="true" />
      </button>
      <dialog
        ref={dialog}
        className={`${dialogStyles.dialog} ${styles.dialog}`}
        aria-labelledby={`${id}-title`}
        onClose={() => button.current?.focus()}
      >
        <div className={styles.content}>
          <div className={dialogStyles.head}>
            <h2 id={`${id}-title`}>Настройки</h2>
            <button type="button" className={`${dialogStyles.close} ${styles.close}`} aria-label="Закрыть" onClick={() => dialog.current?.close()}>
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <fieldset className={styles.field} aria-describedby={`${id}-view-help`}>
            <legend>Вид при открытии</legend>
            <div className={styles.options}>
              {VIEW_MODES.map((view) => (
                <label key={view} className={styles.option}>
                  <input
                    type="radio"
                    name={`${id}-view`}
                    checked={startupView === view}
                    onChange={() => {
                      setStartupView(view);
                      setRestored(false);
                    }}
                  />
                  <span>{viewLabels[view]}</span>
                </label>
              ))}
            </div>
            <p id={`${id}-view-help`} className={styles.hint}>При следующем открытии. Если вид задан в ссылке, откроется он.</p>
          </fieldset>

          <fieldset className={styles.field} aria-describedby={`${id}-zone-help`}>
            <legend>Часовой пояс</legend>
            <div className={styles.options}>
              {DISPLAY_ZONES.map((value) => (
                <label key={value} className={styles.option}>
                  <input
                    type="radio"
                    name={`${id}-zone`}
                    checked={zone === value}
                    onChange={() => {
                      setDisplayZone(value);
                      setRestored(false);
                    }}
                  />
                  <span>{zoneLabels[value]}</span>
                </label>
              ))}
            </div>
            <p id={`${id}-zone-help`} className={styles.hint}>Для шкалы времени и пролётов. Местное время берётся с устройства.</p>
          </fieldset>

          <div>
            <label className={styles.winter}>
              Новогоднее оформление
              <input
                type="checkbox"
                role="switch"
                aria-describedby={`${id}-winter-help`}
                checked={winterTheme}
                onChange={(e) => {
                  setWinterTheme(e.currentTarget.checked);
                  setRestored(false);
                }}
              />
            </label>
            <p id={`${id}-winter-help`} className={styles.hint}>
              На карте и глобусе — зимняя Земля по снимкам NASA за январь 2004 года.
            </p>
          </div>

          <button
            type="button"
            className={styles.tour}
            onClick={() => {
              dialog.current?.close();
              useAppStore.getState().setTourOpen(true);
            }}
          >
            <BookOpen size={16} aria-hidden="true" /> Пройти обучение
          </button>

          <div className={styles.footer}>
            <button
              type="button"
              className={`${dialogStyles.secondary} ${styles.reset}`}
              onClick={() => {
                resetDisplayPreferences();
                setRestored(true);
              }}
            >
              Вернуть по умолчанию
            </button>
            <p className={styles.hint} role="status">
              {restored ? 'Настройки восстановлены. Свои спутники сохранены.' : 'Сбросит также слои, камеру, длину трассы и детализацию. Свои спутники сохранятся.'}
            </p>
          </div>
        </div>
      </dialog>
    </>
  );
}
