import { useState } from "react";
import { serverAsset } from "../api";

/** The address a page image is loaded from (also used to load pages ahead of time). */
export function pageUrl(src: string): string {
  return serverAsset(src) ?? src;
}

/*
 * Loads upcoming pages in the background (a few at a time) so they're ready before you scroll
 * to them. The browser keeps them, so the page shows straight away when it comes into view.
 */
const preloaded = new Set<string>();
const waiting: string[] = [];
let running = 0;
const PRELOAD_AT_ONCE = 3;

function pump() {
  while (running < PRELOAD_AT_ONCE && waiting.length) {
    const url = waiting.shift()!;
    running++;
    const img = new Image();
    img.decoding = "async";
    const done = () => {
      running--;
      pump();
    };
    img.onload = done;
    img.onerror = () => {
      preloaded.delete(url); // let the page itself retry later
      done();
    };
    img.src = url;
  }
}

/** Queues pages to load ahead, nearest first. Pages already loaded or queued are skipped. */
export function preloadPages(srcs: string[]) {
  // Newest request wins: drop what's still waiting from an earlier position.
  for (const u of waiting.splice(0)) preloaded.delete(u);
  for (const src of srcs) {
    const url = pageUrl(src);
    if (preloaded.has(url)) continue;
    preloaded.add(url);
    waiting.push(url);
  }
  pump();
}

const AUTO_RETRIES = 2;

/**
 * One manga page. Shows a spinner while it loads, quietly retries a couple of times if the
 * source fails, and then offers a Retry button instead of leaving a blank gap.
 * The parent element must be positioned (position: relative) for the overlays.
 */
export default function PageImage({
  src,
  index,
  className,
  eager = false,
  onSize,
}: {
  src: string;
  index: number;
  className: string;
  eager?: boolean;
  /** Reports the page's width ÷ height once it has loaded (used to size pages not loaded yet). */
  onSize?: (ratio: number) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");

  const base = pageUrl(src);
  const url = attempt === 0 ? base : `${base}${base.includes("?") ? "&" : "?"}retry=${attempt}`;

  const onError = () => {
    if (attempt < AUTO_RETRIES) {
      setTimeout(() => setAttempt((a) => a + 1), 1000 * (attempt + 1));
    } else {
      setState("failed");
    }
  };

  const retry = (e: React.MouseEvent) => {
    e.stopPropagation();
    setState("loading");
    setAttempt((a) => a + 1);
  };

  return (
    <>
      <img
        key={attempt}
        src={url}
        alt={`Page ${index + 1}`}
        className={`${className} ${state === "failed" ? "is-failed" : ""} ${state === "loading" ? "is-loading" : ""}`}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        draggable={false}
        onLoad={(e) => {
          setState("loaded");
          const img = e.currentTarget;
          if (onSize && img.naturalWidth && img.naturalHeight) onSize(img.naturalWidth / img.naturalHeight);
        }}
        onError={onError}
      />
      {state === "loading" && (
        <div className="page-overlay" aria-hidden="true">
          <div className="spinner" />
        </div>
      )}
      {state === "failed" && (
        <div className="page-overlay failed" role="alert">
          <p>Couldn't load page {index + 1}</p>
          <button className="btn" onClick={retry} onDoubleClick={(e) => e.stopPropagation()}>
            Retry
          </button>
        </div>
      )}
    </>
  );
}
