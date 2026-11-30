import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useAppStore } from '../state/store';
import styles from './PassFinder.module.css';
import dialog from './TleDialog.module.css';

const coordinate = (value: string) => value.trim() ? Number(value.trim().replace(',', '.').replace('−', '-')) : NaN;

export function PassPointDialog({ center, onClose }: { center: { lat: number; lon: number }; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const errorId = useId();
  const [lat, setLat] = useState(String(center.lat).replace('.', ','));
  const [lon, setLon] = useState(String(center.lon).replace('.', ','));
  const [submitted, setSubmitted] = useState(false);
  const latitude = coordinate(lat);
  const longitude = coordinate(lon);
  const invalidLat = !(latitude >= -90 && latitude <= 90);
  const invalidLon = !(longitude >= -180 && longitude <= 180);

  useEffect(() => {
    const node = ref.current;
    if (node && !node.open) node.showModal();
  }, []);

  return (
    <dialog ref={ref} className={`${dialog.dialog} ${styles.pointDialog}`} aria-labelledby={title} onClose={onClose}>
      <form className={dialog.form} onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        if (invalidLat || invalidLon) return;
        useAppStore.getState().setPassTarget({ name: null, lat: latitude, lon: longitude });
        ref.current?.close();
      }}>
        <div className={dialog.head}>
          <h2 id={title}>Выбрать точку</h2>
          <button type="button" className={dialog.close} aria-label="Закрыть" onClick={() => ref.current?.close()}><X size={18} aria-hidden="true" /></button>
        </div>
        <p className={dialog.hint}>Введите координаты в градусах. В полях указан центр карты.</p>
        <div className={styles.coordinates}>
          <label>
            Широта
            <input value={lat} inputMode="decimal" onChange={(e) => setLat(e.target.value)}
              aria-invalid={submitted && invalidLat} aria-describedby={submitted && invalidLat ? errorId : undefined} />
          </label>
          <label>
            Долгота
            <input value={lon} inputMode="decimal" onChange={(e) => setLon(e.target.value)}
              aria-invalid={submitted && invalidLon} aria-describedby={submitted && invalidLon ? errorId : undefined} />
          </label>
        </div>
        {submitted && (invalidLat || invalidLon) && (
          <p className={dialog.error} role="alert" id={errorId}>
            {invalidLat && 'Введите широту от −90° до 90°. '}{invalidLon && 'Введите долготу от −180° до 180°.'}
          </p>
        )}
        <div className={dialog.actions}>
          <button type="submit" className={dialog.primary}>Найти пролёты</button>
        </div>
      </form>
    </dialog>
  );
}
