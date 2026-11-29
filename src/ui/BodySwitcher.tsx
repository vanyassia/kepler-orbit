import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { BODIES, BODY_IDS, type BodyId } from '../physics/bodies';
import { useAppStore } from '../state/store';
import { BODY_THUMB } from '../views/assets';
import styles from './BodySwitcher.module.css';
import { nextRovingIndex, rovingKeyDown, rovingTabIndex } from './roving';

/** Ширина, на которой ряд из шести кнопок сворачивается в одну кнопку с меню (согласовано с BodySwitcher.module.css). */
const COMPACT_QUERY = '(max-width: 1220px)';

/**
 * Выбор центрального тела. Диски — настоящие снимки поверхности (уменьшенные копии текстур глобуса),
 * у выбранного — кольцо орбиты. На широком экране показаны все шесть кнопок сразу, при нехватке места —
 * одна кнопка с выбранным телом и выпадающее меню со списком.
 */
export function BodySwitcher() {
  const body = useAppStore((s) => s.body);
  const selectBody = useAppStore((s) => s.selectBody);
  const presenting = useAppStore((s) => s.presenting);

  const [open, setOpen] = useState(false);
  const compactRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const pendingFocusRef = useRef<number | null>(null);
  const menuId = useId();

  // В режиме показа или при расширении окна меню закрывается само
  useEffect(() => {
    if (presenting) setOpen(false);
  }, [presenting]);

  useEffect(() => {
    if (!open) return;
    const mq = matchMedia(COMPACT_QUERY);
    const onResize = () => {
      if (!mq.matches) setOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      if (!compactRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onFocusIn = (e: FocusEvent) => {
      if (!compactRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setOpen(false);
      if (compactRef.current?.contains(document.activeElement)) triggerRef.current?.focus();
    };
    mq.addEventListener('change', onResize);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('keydown', onKey);
    return () => {
      mq.removeEventListener('change', onResize);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Когда меню открыто с клавиатуры, фокус сразу переходит на нужный пункт
  useEffect(() => {
    if (!open || pendingFocusRef.current === null) return;
    const idx = pendingFocusRef.current;
    pendingFocusRef.current = null;
    itemRefs.current[idx]?.focus();
  }, [open]);

  const openWithFocus = (index: number) => {
    pendingFocusRef.current = index;
    setOpen(true);
  };

  const choose = (id: BodyId, returnFocus: boolean) => {
    selectBody(id);
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };

  const onTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const activeIdx = Math.max(0, BODY_IDS.indexOf(body));
      openWithFocus(open ? (e.key === 'ArrowDown' ? 0 : BODY_IDS.length - 1) : activeIdx);
    }
  };

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    const focused = itemRefs.current.findIndex((el) => el === document.activeElement);
    const current = focused >= 0 ? focused : Math.max(0, BODY_IDS.indexOf(body));
    const step = nextRovingIndex(e.key, current, BODY_IDS.length);
    if (!step) return;
    e.preventDefault();
    itemRefs.current[step.index]?.focus();
  };

  return (
    <>
      <div
        className={styles.switcher}
        role="radiogroup"
        aria-label="Центральное тело"
        onKeyDown={(e) => rovingKeyDown(e, BODY_IDS, body, selectBody)}
      >
        {BODY_IDS.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={body === id}
            aria-label={BODIES[id].name}
            tabIndex={rovingTabIndex(body === id)}
            className={styles.item}
            data-body={id}
            onClick={() => selectBody(id)}
            title={`Спутники: ${BODIES[id].name}`}
          >
            <BodyDisc id={id} />
            <span className={styles.label}>{BODIES[id].name}</span>
          </button>
        ))}
      </div>

      <div className={styles.compact} ref={compactRef}>
        <button
          ref={triggerRef}
          type="button"
          className={styles.trigger}
          data-body={body}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={menuId}
          aria-label={`Центральное тело: ${BODIES[body].name}`}
          title="Выбрать планету или Луну"
          onClick={() => setOpen((was) => !was)}
          onKeyDown={onTriggerKeyDown}
        >
          <BodyDisc id={body} />
          <span className={styles.triggerLabel}>{BODIES[body].name}</span>
          <ChevronDown size={14} className={styles.chevron} aria-hidden="true" />
        </button>

        {open && (
          <div id={menuId} role="menu" aria-label="Центральное тело" className={styles.menu} onKeyDown={onMenuKeyDown}>
            {BODY_IDS.map((id, idx) => {
              const selected = body === id;
              return (
                <button
                  key={id}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  tabIndex={-1}
                  className={styles.menuItem}
                  data-body={id}
                  onClick={(e) => choose(id, e.detail === 0)}
                >
                  <BodyDisc id={id} />
                  <span className={styles.menuName}>{BODIES[id].name}</span>
                  {selected && <Check size={14} className={styles.check} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

function BodyDisc({ id }: { id: BodyId }) {
  return (
    <span className={styles.disc} data-body={id} style={{ backgroundImage: `url(${BODY_THUMB[id]})` }} aria-hidden="true">
      <span className={styles.ring} />
    </span>
  );
}
