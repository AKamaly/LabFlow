import { useEffect, useRef } from 'react';
import type { MenuItem } from './context';

export interface MenuState { x: number; y: number; items: MenuItem[] }

/** A small context menu drawn by us, closed by a click anywhere or Escape. */
export function ContextMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }): JSX.Element {
  // Minor 1: listen on the menu's own window (a Classic window is not the opener's `window`).
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const window = ref.current?.ownerDocument.defaultView ?? globalThis.window;
    const close = () => onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', close);
    };
  }, [onClose]);
  return (
    <div ref={ref} className="lf-menu" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()} role="menu">
      {menu.items.map((it, i) =>
        it.separator ? <div key={i} className="lf-menu-sep" /> : (
          <button key={i} role="menuitem" className="lf-menu-item" disabled={it.disabled}
            onClick={() => {
              onClose();
              it.onClick?.();
            }}>
            <span className="lf-menu-check">{it.checked ? '✓' : ''}</span>
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}
