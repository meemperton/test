import { useState } from "react";
import { serverAsset } from "../api";

/** A cover image with a soft placeholder while loading or if it fails. */
export default function Cover({ src, title, className = "" }: { src?: string | null; title: string; className?: string }) {
  const [broken, setBroken] = useState(false);
  const url = serverAsset(src);
  return (
    <div className={`cover ${className}`}>
      {url && !broken ? (
        <img src={url} alt="" loading="lazy" onError={() => setBroken(true)} />
      ) : (
        <div className="cover-placeholder">{title.slice(0, 1)}</div>
      )}
    </div>
  );
}
