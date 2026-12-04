import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Icon from "./Icon";

export interface MenuItem {
  label: string;
  icon?: string;
  danger?: boolean;
  onSelect: () => void;
}

/** A small right-click menu in the app's style, opened at the mouse. */
export default function ContextMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const [active, setActive] = useState(-1);

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
    el.focus();
  }, [x, y]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onBack = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    window.addEventListener("shiori:back", onBack);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("shiori:back", onBack);
    };
  }, [onClose]);

  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") setActive((a) => (a + 1) % items.length);
    else if (e.key === "ArrowUp") setActive((a) => (a <= 0 ? items.length - 1 : a - 1));
    else if (e.key === "Enter" && items[active]) {
      onClose();
      items[active].onSelect();
    } else return;
    e.preventDefault();
  };

  return createPortal(
    <div ref={ref} className="select-list context-menu" role="menu" tabIndex={-1} style={pos} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) => (
        <div
          key={it.label}
          role="menuitem"
          className={`select-option ${i === active ? "active" : ""} ${it.danger ? "danger" : ""}`}
          onPointerEnter={() => setActive(i)}
          onClick={() => {
            onClose();
            it.onSelect();
          }}
        >
          {it.icon && <Icon name={it.icon} size={15} />}
          <span className="grow">{it.label}</span>
        </div>
      ))}
    </div>,
    document.body,
  );
}
