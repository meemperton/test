import { motion } from "motion/react";
import type { Manga } from "../api";
import Cover from "./Cover";

export default function MangaCard({
  manga,
  onClick,
  badge,
  showLibrary = true,
  index = 0,
}: {
  manga: Manga;
  onClick: () => void;
  badge?: string | number;
  showLibrary?: boolean;
  /** Position in the grid, for the staggered fade-in. */
  index?: number;
}) {
  return (
    <motion.button
      className="manga-card appear"
      style={{ "--i": Math.min(index, 24) } as React.CSSProperties}
      onClick={onClick}
      title={manga.title}
      whileHover={{ y: -4 }}
      whileTap={{ scale: 0.97 }}
    >
      <motion.div className="cover-wrap" layoutId={`cover-${manga.id}`}>
        <Cover src={manga.thumbnailUrl} title={manga.title} mangaId={manga.id} />
        {badge ? <span className="badge-count">{badge}</span> : null}
        {showLibrary && manga.inLibrary && !badge ? <span className="in-lib">♥</span> : null}
      </motion.div>
      <div className="manga-title">{manga.title}</div>
    </motion.button>
  );
}
