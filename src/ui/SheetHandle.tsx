import { useRef, type ReactNode } from 'react';
import { useAppStore } from '../state/store';

/** Короткое касание или движение за ручку. Остальную панель можно прокручивать как обычно. */
export function SheetHandle({ expanded, className, children }: { expanded: boolean; className: string; children?: ReactNode }) {
  const setOpen = useAppStore((s) => s.setSidebarOpen);
  const start = useRef<number | null>(null);
  const moved = useRef(false);
  return (
    <button
      type="button"
      className={className}
      aria-label={expanded ? 'Свернуть параметры' : 'Развернуть параметры'}
      aria-controls="sidebar"
      aria-expanded={expanded}
      onClick={(e) => { if (!moved.current || e.detail === 0) setOpen(!expanded); }}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        moved.current = false;
        start.current = e.clientY;
      }}
      onPointerCancel={() => { start.current = null; }}
      onPointerUp={(e) => {
        if (!e.isPrimary || start.current === null) return;
        const dy = e.clientY - start.current;
        start.current = null;
        // Касание открывает панель только по click, чтобы оно не попало в появившуюся подложку.
        moved.current = Math.abs(dy) >= 8;
        if (expanded ? dy > 24 : dy < -24) setOpen(!expanded);
      }}
    >
      {children}
    </button>
  );
}
