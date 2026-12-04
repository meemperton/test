import { useEffect, useState } from "react";
import { refreshMangaDetails, serverAsset } from "../api";

/**
 * Series whose cover has already been refreshed this session (or is being refreshed), so a broken
 * cover shown in several places asks the source only once.
 */
const refreshing = new Map<number, Promise<boolean>>();

// At most a few refreshes at a time, so a library full of missing covers doesn't flood the source.
let active = 0;
const queue: (() => void)[] = [];
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= 3) await new Promise<void>((r) => queue.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    queue.shift()?.();
  }
}

function refreshOnce(mangaId: number): Promise<boolean> {
  let p = refreshing.get(mangaId);
  if (!p) {
    p = limited(() => refreshMangaDetails(mangaId)).then(
      () => true,
      () => false,
    );
    refreshing.set(mangaId, p);
  }
  return p;
}

/** The engine serves covers at /api/v1/manga/<id>/thumbnail; that tells us which series it is. */
function mangaIdOf(src: string | null | undefined): number | null {
  const m = src?.match(/\/manga\/(\d+)\/thumbnail/);
  return m ? Number(m[1]) : null;
}

/**
 * A cover image with a soft placeholder while loading or if it fails. If a cover can't be loaded
 * (e.g. an imported series saved with an address that no longer works), the series' details are
 * fetched from the source once and the cover is tried again.
 */
export default function Cover({
  src,
  title,
  className = "",
  mangaId,
}: {
  src?: string | null;
  title: string;
  className?: string;
  /** The series this cover belongs to, so a missing cover can be looked up again. */
  mangaId?: number;
}) {
  const [broken, setBroken] = useState(false);
  const [retry, setRetry] = useState(0);
  // Set when a series had no cover address and refreshing it found one.
  const [found, setFound] = useState<string | null>(null);
  useEffect(() => {
    setBroken(false);
    setRetry(0);
    setFound(null);
  }, [src]);

  // No cover address at all (e.g. imported without one): ask the source for the series' details.
  useEffect(() => {
    if (src || mangaId === undefined) return;
    let cancelled = false;
    refreshOnce(mangaId).then((ok) => {
      if (ok && !cancelled) setFound(`/api/v1/manga/${mangaId}/thumbnail`);
    });
    return () => {
      cancelled = true;
    };
  }, [src, mangaId]);

  const effective = src || found;
  const base = serverAsset(effective);
  const url = base && retry ? `${base}${base.includes("?") ? "&" : "?"}retry=${retry}` : base;

  const onError = () => {
    const id = mangaIdOf(effective) ?? mangaId ?? null;
    if (id === null || retry || found) {
      setBroken(true);
      return;
    }
    setBroken(true);
    refreshOnce(id).then((ok) => {
      if (!ok) return;
      setRetry(Date.now());
      setBroken(false);
    });
  };

  return (
    <div className={`cover ${className}`}>
      {url && !broken ? (
        <img
          key={url}
          src={url}
          alt=""
          loading="lazy"
          onError={onError}
          // Fade in when the picture arrives; one that's already loaded (e.g. coming back to a page)
          // shows at once.
          ref={(el) => {
            if (el && !el.complete) el.classList.add("fade-on-load");
          }}
          onLoad={(e) => e.currentTarget.classList.add("loaded")}
        />
      ) : (
        <div className="cover-placeholder">{title.slice(0, 1)}</div>
      )}
    </div>
  );
}
