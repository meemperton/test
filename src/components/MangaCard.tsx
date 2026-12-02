import { useState } from "react";
import { serverAsset, type Manga } from "../api";

export default function MangaCard({ manga, onClick }: { manga: Manga; onClick: () => void }) {
  const [broken, setBroken] = useState(false);
  const src = serverAsset(manga.thumbnailUrl);
  return (
    <button className="manga-card" onClick={onClick} title={manga.title}>
      <div className="cover">
        {src && !broken ? (
          <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} />
        ) : (
          <div className="cover-placeholder">{manga.title.slice(0, 1)}</div>
        )}
      </div>
      <div className="manga-title">{manga.title}</div>
    </button>
  );
}
