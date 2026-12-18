import { FileText, LoaderCircle, Orbit, Search } from 'lucide-react';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import type { SatelliteRecord } from '../data/celestrak';
import { searchSatellites } from '../data/celestrak';
import { ORBITERS } from '../data/orbiters';
import { POPULAR_GROUPS } from '../data/popular';
import { BODIES } from '../physics/bodies';
import { useAppStore } from '../state/store';
import notFoundArt from './illustrations/not-found.webp';
import styles from './SatelliteSearch.module.css';
import { CustomOrbitDialog } from './CustomOrbitDialog';
import { TleDialog } from './TleDialog';

const EXAMPLES = {
  earth: 'МКС, Метеор, HST, 25544…',
  moon: 'LRO, Danuri…',
  mars: 'MRO, TGO, Hope…',
  venus: 'Venus Express, Акацуки…',
  saturn: 'Энцелад, Титан…',
  mercury: 'MESSENGER…',
};

type Popular = { kind: 'popular'; noradId: number; title: string; note: string; group?: string };
type Item = Popular | { kind: 'result'; record: SatelliteRecord };

/** Поиск спутника: по своему списку (в том числе по-русски), каталогу CelesTrak (латиницей) и номеру NORAD. */
export function SatelliteSearch({ className }: { className?: string }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState<{ query: string; items: SatelliteRecord[]; notice?: string }>();
  const [active, setActive] = useState(0);
  const [tleOpen, setTleOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const loadNorad = useAppStore((s) => s.loadNorad);
  const setRecord = useAppStore((s) => s.setRecord);
  const body = useAppStore((s) => s.body);
  const earth = body === 'earth';
  const custom = useAppStore((s) => s.customSats);
  const favorites = useAppStore((s) => s.favorites);

  const needle = query.trim().toLowerCase();
  const remoteQuery = open && earth && !/[а-яё]/i.test(needle) && (needle.length >= 2 || /^\d+$/.test(needle)) ? needle : '';
  const currentSearch = remoteQuery && search?.query === remoteQuery ? search : undefined;
  const busy = Boolean(remoteQuery && !currentSearch);
  const notice = currentSearch?.notice;

  useEffect(() => {
    if (!remoteQuery) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await searchSatellites(remoteQuery, { signal: ctrl.signal });
        if (!ctrl.signal.aborted) setSearch({ query: remoteQuery, ...res });
      } catch {
        if (!ctrl.signal.aborted) setSearch({ query: remoteQuery, items: [], notice: 'Не удалось выполнить поиск в CelesTrak' });
      }
    }, 300);
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [remoteQuery]);

  // Закрытие по клику вне
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);

  const catalog: Popular[] = earth
    ? POPULAR_GROUPS.flatMap((g) => g.satellites.map((s) => ({ kind: 'popular' as const, ...s, group: g.label })))
    : ORBITERS.filter((o) => o.body === body).map((o) => ({ kind: 'popular', noradId: o.naifId, title: o.title, note: o.note }));
  const starred: Popular[] = favorites.filter((f) => f.body === body).map((f) => ({
    kind: 'popular', noradId: f.id, title: f.title, group: 'Избранное',
    note: catalog.find((p) => p.noradId === f.id)?.note ?? 'Сохранённый спутник',
  }));
  const mine: Popular[] = custom.filter((c) => c.body === body).map((c) => ({
    kind: 'popular', noradId: c.id, title: c.name, group: 'Свои спутники', note: 'Своя орбита',
  }));
  const ordered = [...starred, ...mine, ...catalog.filter((p) => !starred.some((f) => f.noradId === p.noradId))];
  const matches = (p: Popular) => `${p.title} ${p.note} ${p.group ?? ''} ${p.noradId}`.toLowerCase().includes(needle);
  const local = needle ? ordered.filter(matches) : ordered;
  // Сначала свой список с русскими названиями, затем остальное из каталога CelesTrak
  const known = new Set(local.map((p) => p.noradId));
  const remote: Item[] = (currentSearch?.items ?? []).filter((r) => !known.has(r.elements.noradId)).map((record) => ({ kind: 'result', record }));
  const items: Item[] = [...local, ...remote];

  useEffect(() => {
    setActive(0);
    setQuery('');
    setOpen(false);
  }, [body]);

  const choose = (item: Item) => {
    if (item.kind === 'popular') void loadNorad(item.noradId, body);
    else setRecord(item.record);
    setQuery('');
    inputRef.current?.focus();
    setOpen(false);
  };

  // Список длиннее окна: выбранная клавишами строка должна оставаться видимой
  const moveActive = (next: number) => {
    setActive(next);
    document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault();
      setOpen(true);
      moveActive(Math.min(active + 1, items.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveActive(Math.max(active - 1, 0));
    } else if (e.key === 'Enter' && open && items[active]) {
      e.preventDefault();
      choose(items[active]);
    }
  };

  return (
    <div className={className ? `${styles.root} ${className}` : styles.root} ref={rootRef}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (!open || e.key !== 'Escape' || (e.target as HTMLElement).closest('dialog')) return;
        e.preventDefault();
        e.stopPropagation();
        inputRef.current?.focus();
        setOpen(false);
      }}
    >
      <label className={styles.field} data-snow="" data-tour="search">
        {busy ? <LoaderCircle className={styles.spin} size={16} /> : <Search size={16} />}
        <span className="visually-hidden">Поиск спутника</span>
        <input
          ref={inputRef}
          type="search"
          name="satellite"
          enterKeyHint="search"
          value={query}
          placeholder={EXAMPLES[body]}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-keyshortcuts={'Alt+/ \\'}
          aria-activedescendant={open && items[active] ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
        />
        {!query && <span className={styles.hint} aria-hidden="true">Поиск</span>}
        <kbd className={styles.kbd} aria-hidden="true">Alt+/</kbd>
      </label>

      {open && (
        <div className={styles.dropdown}>
          {!needle && earth && <div className={`${styles.heading} ${styles.examples}`}>Название или номер NORAD · 25544</div>}
          {(needle || !earth) && (
            <div className={styles.heading}>{needle ? `Найдено: ${items.length}` : `Спутники: ${BODIES[body].name}, данные JPL Horizons`}</div>
          )}
          {notice && <div className={styles.notice}>{notice}</div>}
          {needle && items.length === 0 && !busy && (
            <div className={styles.empty}>
              <img className={styles.emptyArt} src={notFoundArt} alt="" width={72} height={72} />
              <span>{earth ? 'Ничего не найдено. Названия в CelesTrak — латиницей, например ISS или HST.' : 'Ничего не найдено. Попробуйте название или номер NAIF.'}</span>
            </div>
          )}
          <ul id={listId} role="listbox" className={styles.list}>
            {items.map((item, idx) => {
              const key = item.kind === 'popular' ? `p${item.noradId}` : `r${item.record.elements.noradId}`;
              const title = item.kind === 'popular' ? item.title : item.record.elements.name;
              const id = item.kind === 'popular' ? item.noradId : item.record.elements.noradId;
              const note = item.kind === 'popular' ? item.note : item.record.elements.cosparId;
              const prev = items[idx - 1];
              const group = !needle && item.kind === 'popular' ? item.group : undefined;
              const newGroup = group && (prev?.kind !== 'popular' || prev.group !== group);
              return (
                <Fragment key={key}>
                  {newGroup && (
                    <li role="presentation" className={styles.groupLabel}>
                      {group}
                    </li>
                  )}
                  <li
                    id={`${listId}-${idx}`}
                    role="option"
                    aria-selected={idx === active}
                    className={styles.option}
                    onPointerEnter={() => setActive(idx)}
                    onClick={() => choose(item)}
                  >
                    <span className={styles.optTitle} title={title}>
                      {title}
                    </span>
                    <span className={styles.optNote}>{note}</span>
                    <span className={`${styles.optId} num`}>{id}</span>
                  </li>
                </Fragment>
              );
            })}
          </ul>
          {earth && <button
            type="button"
            className={styles.tleButton}
            onClick={() => {
              setTleOpen(true);
              setOpen(false);
            }}
          >
            <FileText size={14} /> Ввести TLE вручную
          </button>}
          <button
            type="button"
            className={styles.tleButton}
            onClick={() => {
              setCustomOpen(true);
              setOpen(false);
            }}
          >
            <Orbit size={14} /> Свой спутник: задать орбиту
          </button>
        </div>
      )}
      {/* Объявление результатов поиска для экранных читалок */}
      <div className="visually-hidden" role="status" aria-live="polite">
        {busy
          ? ''
          : notice ??
            (!needle ? '' : items.length === 0 ? 'Ничего не найдено' : `Найдено: ${items.length}`)}
      </div>
      <TleDialog open={tleOpen} onClose={() => setTleOpen(false)} />
      <CustomOrbitDialog open={customOpen} onClose={() => setCustomOpen(false)} />
      <SlashShortcut onTrigger={() => inputRef.current?.focus()} />
    </div>
  );
}

/** Фокус в поиск по Alt+/ или обратной косой черте. */
function SlashShortcut({ onTrigger }: { onTrigger: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useAppStore.getState().presenting || document.querySelector('dialog[open]')) return;
      const t = e.target as HTMLElement;
      const shortcut = e.altKey ? e.code === 'Slash' : e.key === '\\';
      if (shortcut && !e.ctrlKey && !e.metaKey && !e.shiftKey && !t.closest('input, textarea, select, [contenteditable]')) {
        e.preventDefault();
        onTrigger();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onTrigger]);
  return null;
}
