import { useState } from "react";
import { serverAsset } from "../api";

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
}: {
  src: string;
  index: number;
  className: string;
  eager?: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");

  const base = serverAsset(src) ?? src;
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
        onLoad={() => setState("loaded")}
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
