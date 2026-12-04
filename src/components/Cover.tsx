import { useEffect, useState } from "react";
import { refreshMangaDetails, serverAsset } from "../api";

/**
 * Series whose cover has already been refreshed this session (or is being refreshed), so a broken
 * cover shown in several places asks the source only once.
 */
const refreshing = new Map<number, Promise<boolean>>();

function refreshOnce(mangaId: number): Promise<boolean> {
  let p = refreshing.get(mangaId);
  if (!p) {
    p = refreshMangaDetails(mangaId).then(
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
export default function Cover({ src, title, className = "" }: { src?: string | null; title: string; className?: string }) {
  const [broken, setBroken] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setBroken(false);
    setRetry(0);
  }, [src]);

  const base = serverAsset(src);
  const url = base && retry ? `${base}${base.includes("?") ? "&" : "?"}retry=${retry}` : base;

  const onError = () => {
    const id = mangaIdOf(src);
    if (id === null || retry) {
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
        <img key={url} src={url} alt="" loading="lazy" onError={onError} />
      ) : (
        <div className="cover-placeholder">{title.slice(0, 1)}</div>
      )}
    </div>
  );
}
