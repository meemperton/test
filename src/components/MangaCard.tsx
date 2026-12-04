import { useEffect, useState } from "react";
import { motion } from "motion/react";
import type { Manga } from "../api";
import Cover from "./Cover";

/**
 * Series whose card has already faded in this session. Coming back to a page shows those cards
 * straight away instead of fading the whole grid in again.
 */
const shown = new Set<number>();

export default function MangaCard({
  manga,
  onClick,
  badge,
  showLibrary = true,
  index = 0,
  subtitle,
  onContextMenu,
}: {
  manga: Manga;
  onClick: () => void;
  badge?: string | number;
  showLibrary?: boolean;
  /** Position in the grid, for the staggered fade-in. */
  index?: number;
  /** A small grey line under the title (e.g. which source the series is read from). */
  subtitle?: string;
  onContextMenu?: (e: React.MouseEvent) => void;
}) {
  const [fadeIn] = useState(() => !shown.has(manga.id));
  useEffect(() => {
    shown.add(manga.id);
  }, [manga.id]);
  return (
    <motion.button
      className={`manga-card ${fadeIn ? "appear" : ""}`}
      style={{ "--i": Math.min(index, 24) } as React.CSSProperties}
      onClick={onClick}
      onContextMenu={onContextMenu}
      title={manga.title}
      whileHover={{ y: -4 }}
      whileTap={{ scale: 0.97 }}
    >
      <div className="cover-wrap">
        <Cover src={manga.thumbnailUrl} title={manga.title} mangaId={manga.id} />
        {badge ? <span className="badge-count">{badge}</span> : null}
        {showLibrary && manga.inLibrary && !badge ? <span className="in-lib">♥</span> : null}
      </div>
      <div className="manga-title">{manga.title}</div>
      {subtitle && <div className="manga-subtitle">{subtitle}</div>}
    </motion.button>
  );
}
