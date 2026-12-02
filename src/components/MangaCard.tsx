import type { Manga } from "../api";
import Cover from "./Cover";

export default function MangaCard({
  manga,
  onClick,
  badge,
  showLibrary = true,
}: {
  manga: Manga;
  onClick: () => void;
  badge?: string | number;
  showLibrary?: boolean;
}) {
  return (
    <button className="manga-card" onClick={onClick} title={manga.title}>
      <div className="cover-wrap">
        <Cover src={manga.thumbnailUrl} title={manga.title} />
        {badge ? <span className="badge-count">{badge}</span> : null}
        {showLibrary && manga.inLibrary && !badge ? <span className="in-lib">In library</span> : null}
      </div>
      <div className="manga-title">{manga.title}</div>
    </button>
  );
}
