import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { hintFor } from "../lib/keymap.js";

export interface MenuItem {
  label: string;
  hint?: string;
  /** The keymap command this item is (its key shows as the hint; right-click it to change the key). */
  cmd?: string;
  run?(): void;
  disabled?: boolean;
  /** Opens to the side on hover or click (e.g. "Move to"). */
  submenu?: (MenuItem | "-")[];
}

export type MenuEntry = MenuItem | "-";

interface Props {
  x: number;
  y: number;
  items: MenuEntry[];
  onClose(): void;
  /** Right-click on an item that is a command: give it a key. */
  onAssign?(cmd: string): void;
}

const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

/** Keep a menu on screen: flip left/up when it would run off the edge. */
function useFit(ref: React.RefObject<HTMLDivElement | null>, x: number, y: number, flipFrom?: number) {
  const [pos, setPos] = useState({ left: x, top: y });
  const [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    // Scroll only when the list can't fit: an always-on scroll layer can blank the canvas under it.
    setScrolls(r.height > window.innerHeight - 16);
    let left = x;
    if (left + r.width > window.innerWidth - 8) left = flipFrom !== undefined ? flipFrom - r.width : window.innerWidth - r.width - 8;
    const top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8));
    setPos({ left: Math.max(8, left), top });
  }, [ref, x, y, flipFrom]);
  return { pos, scrolls };
}

function Panel({ x, y, items, onClose, onAssign, flipFrom, nested }: Props & { flipFrom?: number; nested?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const { pos, scrolls } = useFit(ref, x, y, flipFrom);
  const [open, setOpen] = useState<{ index: number; x: number; y: number; flip: number } | null>(null);
  const openSub = (i: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setOpen({ index: i, x: r.right + 2, y: r.top - 5, flip: r.left - 2 });
  };
  const sub = open && items[open.index];
  return (
    <>
      <div className={(nested ? "menu submenu" : "menu") + (scrolls ? " scrolls" : "")} ref={ref} style={pos} role="menu">
        {items.map((m, i) =>
          m === "-" ? (
            <div key={i} className="menu-sep" />
          ) : (
            <button
              key={i}
              role="menuitem"
              className="menu-item"
              disabled={m.disabled}
              aria-haspopup={m.submenu ? "menu" : undefined}
              aria-expanded={m.submenu ? open?.index === i : undefined}
              onPointerEnter={(e) => (m.submenu && !m.disabled ? openSub(i, e.currentTarget) : setOpen(null))}
              onClick={(e) => {
                if (m.submenu) return openSub(i, e.currentTarget);
                onClose();
                m.run?.();
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                if (!m.cmd || !onAssign) return;
                onClose();
                onAssign(m.cmd);
              }}
              title={m.cmd && onAssign ? "Right-click to change its shortcut" : undefined}
            >
              <span>{m.label}</span>
              {(() => {
                const hint = (m.cmd && hintFor(m.cmd, isMac)) || m.hint;
                return (
                  <span className="menu-end">
                    {hint && <kbd>{hint}</kbd>}
                    {m.submenu && <span className="menu-arrow" aria-hidden="true">›</span>}
                  </span>
                );
              })()}
            </button>
          )
        )}
      </div>
      {sub && sub !== "-" && sub.submenu && (
        <Panel x={open.x} y={open.y} flipFrom={open.flip} items={sub.submenu} onClose={onClose} onAssign={onAssign} nested />
      )}
    </>
  );
}

export function ContextMenu({ x, y, items, onClose, onAssign }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", key);
    };
  }, [onClose]);
  return (
    <div ref={ref} className="menu-layer">
      <Panel x={x} y={y} items={items} onClose={onClose} onAssign={onAssign} />
    </div>
  );
}
