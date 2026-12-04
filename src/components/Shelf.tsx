import { useEffect, useRef, useState, type ReactNode } from "react";
import Icon from "./Icon";

/**
 * A row of covers that scrolls sideways. It shows arrow buttons and a faded edge on any side
 * with more to see, and a scrollbar you can actually spot and grab.
 */
export default function Shelf({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () =>
      setMore({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    // Covers arriving later change the width too.
    const mo = new MutationObserver(check);
    mo.observe(el, { childList: true });
    return () => {
      el.removeEventListener("scroll", check);
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

  const page = (dir: 1 | -1) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * Math.max(200, el.clientWidth * 0.8), behavior: "smooth" });
  };

  return (
    <div className={`shelf-wrap ${more.left ? "more-left" : ""} ${more.right ? "more-right" : ""}`}>
      <div ref={ref} className="shelf">
        {children}
      </div>
      {more.left && (
        <button className="shelf-arrow left" onClick={() => page(-1)} aria-label="Scroll left" tabIndex={-1}>
          <Icon name="back" size={18} />
        </button>
      )}
      {more.right && (
        <button className="shelf-arrow right" onClick={() => page(1)} aria-label="Scroll right" tabIndex={-1}>
          <Icon name="forward" size={18} />
        </button>
      )}
    </div>
  );
}
