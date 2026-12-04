import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";

/** An "Are you sure?" question in the app's own style (Windows' built-in one looks out of place). */
interface Ask {
  message: string;
  confirmLabel: string;
  danger: boolean;
  resolve: (ok: boolean) => void;
}

let show: ((a: Ask) => void) | null = null;

/** Asks a yes/no question; resolves true if the person confirms. */
export function confirmDialog(message: string, opts: { confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    if (!show) return resolve(window.confirm(message));
    show({ message, confirmLabel: opts.confirmLabel ?? "OK", danger: opts.danger ?? false, resolve });
  });
}

/** Mounted once next to the app; shows the questions asked with confirmDialog. */
export function ConfirmHost() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const okButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    show = setAsk;
    return () => {
      show = null;
    };
  }, []);

  const answer = (ok: boolean) => {
    ask?.resolve(ok);
    setAsk(null);
  };

  useEffect(() => {
    if (!ask) return;
    okButton.current?.focus();
    // Handle Esc/Enter here first, so a dialog underneath (or the reader) doesn't also react.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Enter") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      answer(e.key === "Enter");
    };
    const onBack = (e: Event) => {
      e.preventDefault();
      answer(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("shiori:back", onBack);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("shiori:back", onBack);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask]);

  if (!ask) return null;
  return (
    <div className="dialog-scrim confirm-scrim" onMouseDown={(e) => e.target === e.currentTarget && answer(false)}>
      <motion.div
        className="dialog confirm-dialog"
        role="alertdialog"
        aria-label={ask.message}
        initial={{ opacity: 0, y: 8, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.15 }}
      >
        <p>{ask.message}</p>
        <div className="row confirm-actions">
          <button className="btn ghost" onClick={() => answer(false)}>
            Cancel
          </button>
          <button ref={okButton} className={`btn ${ask.danger ? "danger" : "primary"}`} onClick={() => answer(true)}>
            {ask.confirmLabel}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
