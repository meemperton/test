import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import Icon from "./Icon";

export interface SelectOption<V extends string | number> {
  value: V;
  label: string;
  /** Shown greyed after the label, e.g. "main" or a language. */
  hint?: string;
}

/**
 * A dropdown in the app's own style (Windows' built-in one looks out of place). Opens a list below
 * the button, or above it when there's no room; arrows, Enter, Esc and typing a letter work.
 */
export default function Select<V extends string | number>({
  value,
  options,
  onChange,
  className = "",
  variant = "input",
  ariaLabel,
  placeholder,
}: {
  value: V | null | undefined;
  options: SelectOption<V>[];
  onChange: (v: V) => void;
  className?: string;
  /** "input": a bordered field. "plain": just text and an arrow (e.g. the reader's chapter picker). */
  variant?: "input" | "plain";
  ariaLabel?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<CSSProperties>({});
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });

  const selectedIndex = options.findIndex((o) => String(o.value) === String(value));
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;

  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);

  const choose = (i: number) => {
    const o = options[i];
    if (!o) return;
    close();
    if (String(o.value) !== String(value)) onChange(o.value);
  };

  // Place the list under the button (or above it if the window has no room below).
  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const r = trigger.current.getBoundingClientRect();
    const margin = 8;
    const below = window.innerHeight - r.bottom - margin;
    const above = r.top - margin;
    const wanted = Math.min(320, options.length * 34 + 10);
    const up = below < Math.min(wanted, 200) && above > below;
    const maxHeight = Math.max(120, Math.min(320, up ? above : below) - 4);
    const minWidth = Math.max(r.width, 160);
    const left = Math.min(r.left, window.innerWidth - minWidth - margin);
    setPos({
      left: Math.max(margin, left),
      minWidth,
      maxWidth: Math.max(minWidth, window.innerWidth - 2 * margin),
      maxHeight,
      ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
    });
  }, [open, options.length]);

  // Start on the chosen item, scrolled into view, with keyboard focus in the list.
  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, selectedIndex));
    requestAnimationFrame(() => {
      list.current?.focus();
      list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "center" });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  // Close on a click elsewhere, on scrolling the page behind, on resizing, and on the mouse back button.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (list.current?.contains(t) || trigger.current?.contains(t)) return;
      close(false);
    };
    const onScroll = (e: Event) => {
      if (list.current && e.target instanceof Node && list.current.contains(e.target)) return;
      close(false);
    };
    const onResize = () => close(false);
    const onBack = (e: Event) => {
      e.preventDefault();
      close();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("shiori:back", onBack);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("shiori:back", onBack);
    };
  }, [open, close]);

  const onListKey = (e: React.KeyboardEvent) => {
    // Keep the reader and other screens from also acting on these keys.
    e.stopPropagation();
    const last = options.length - 1;
    if (e.key === "ArrowDown") setActive((a) => Math.min(last, a + 1));
    else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(last);
    else if (e.key === "PageDown") setActive((a) => Math.min(last, a + 8));
    else if (e.key === "PageUp") setActive((a) => Math.max(0, a - 8));
    else if (e.key === "Enter" || e.key === " ") choose(active);
    else if (e.key === "Escape" || e.key === "Tab") close();
    else if (e.key.length === 1) {
      // Typing jumps to the first item starting with those letters.
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + e.key.toLowerCase(), at: now };
      const i = options.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text));
      if (i >= 0) setActive(i);
      return;
    } else return;
    e.preventDefault();
  };

  const onTriggerKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(true);
    }
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`select select-${variant} ${open ? "open" : ""} ${className}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKey}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
      >
        <span className="select-value">
          {selected ? selected.label : <span className="muted">{placeholder ?? "Choose…"}</span>}
          {selected?.hint && <span className="select-hint"> {selected.hint}</span>}
        </span>
        <Icon name="down" size={14} />
      </button>
      {open &&
        createPortal(
          <div
            ref={list}
            className="select-list"
            role="listbox"
            tabIndex={-1}
            aria-label={ariaLabel}
            style={pos}
            onKeyDown={onListKey}
          >
            {options.map((o, i) => (
              <div
                key={String(o.value)}
                data-i={i}
                role="option"
                aria-selected={i === selectedIndex}
                className={`select-option ${i === active ? "active" : ""} ${i === selectedIndex ? "chosen" : ""}`}
                onPointerEnter={() => setActive(i)}
                onClick={() => choose(i)}
              >
                <span className="grow">
                  {o.label}
                  {o.hint && <span className="select-hint"> {o.hint}</span>}
                </span>
                {i === selectedIndex && <Icon name="check" size={14} />}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
