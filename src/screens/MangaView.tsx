import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  fetchMangaAndChapters,
  getMangaAndChapters,
  markChapterUnread,
  saveProgress,
  serverAsset,
  setInLibrary,
  type Chapter,
  type Manga,
} from "../api";
import type { Nav } from "../App";
import Icon from "../components/Icon";
import { Skeleton } from "../components/Skeleton";

const STATUS: Record<string, string> = {
  ONGOING: "Ongoing",
  COMPLETED: "Completed",
  LICENSED: "Licensed",
  PUBLISHING_FINISHED: "Publishing finished",
  CANCELLED: "Cancelled",
  ON_HIATUS: "On hiatus",
};

function formatDate(ms: string): string {
  const n = Number(ms);
  return n ? new Date(n).toLocaleDateString() : "";
}

/** Where "Continue" should go: the chapter you last opened, or the one after it if you finished it. */
export function continueTarget(chapters: Chapter[]): { chapter: Chapter; resumed: boolean } | null {
  if (!chapters.length) return null;
  const oldestFirst = [...chapters].sort((a, b) => a.sourceOrder - b.sourceOrder);
  const last = oldestFirst.reduce<Chapter | null>(
    (best, c) => (Number(c.lastReadAt ?? 0) > Number(best?.lastReadAt ?? 0) ? c : best),
    null,
  );
  if (last && Number(last.lastReadAt ?? 0) > 0) {
    if (!last.isRead) return { chapter: last, resumed: true };
    const after = oldestFirst.slice(oldestFirst.indexOf(last) + 1).find((c) => !c.isRead);
    return { chapter: after ?? last, resumed: true };
  }
  const firstUnread = oldestFirst.find((c) => !c.isRead);
  return { chapter: firstUnread ?? oldestFirst[0], resumed: oldestFirst.some((c) => c.isRead) };
}

export default function MangaView({ mangaId, nav }: { mangaId: number; nav: Nav }) {
  const [manga, setManga] = useState<Manga | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [refreshing, setRefreshing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newestFirst, setNewestFirst] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [libBusy, setLibBusy] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      const fresh = await fetchMangaAndChapters(mangaId);
      setManga(fresh.manga);
      setChapters(fresh.chapters);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    // Show what's stored straight away, then ask the source for the latest.
    getMangaAndChapters(mangaId)
      .then((stored) => {
        setManga((m) => m ?? stored.manga);
        setChapters((c) => (c.length ? c : stored.chapters));
      })
      .catch(() => {});
    refresh();
  }, [mangaId]);

  const sorted = useMemo(
    () => [...chapters].sort((a, b) => (newestFirst ? b.sourceOrder - a.sourceOrder : a.sourceOrder - b.sourceOrder)),
    [chapters, newestFirst],
  );
  const target = useMemo(() => continueTarget(chapters), [chapters]);
  const readCount = chapters.filter((c) => c.isRead).length;

  const open = (c: Chapter) => nav.push({ name: "reader", mangaId, chapterId: c.id });

  const toggleLibrary = async () => {
    if (!manga) return;
    setLibBusy(true);
    try {
      await setInLibrary(manga.id, !manga.inLibrary);
      setManga({ ...manga, inLibrary: !manga.inLibrary });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLibBusy(false);
    }
  };

  const toggleRead = async (c: Chapter) => {
    const isRead = !c.isRead;
    setChapters((list) => list.map((x) => (x.id === c.id ? { ...x, isRead } : x)));
    try {
      if (isRead) await saveProgress(c.id, Math.max(c.pageCount - 1, 0), true);
      else await markChapterUnread(c.id);
    } catch {
      setChapters((list) => list.map((x) => (x.id === c.id ? { ...x, isRead: !isRead } : x)));
    }
  };

  const cover = serverAsset(manga?.thumbnailUrl);

  return (
    <div className="manga-page">
      {cover && <div className="manga-backdrop" style={{ backgroundImage: `url("${cover}")` }} />}
      <div className="page">
        <header className="page-header">
          <button className="btn ghost" onClick={nav.back}>
            <Icon name="back" size={16} /> Back
          </button>
          <span className="grow" />
          <button className="icon-btn" onClick={refresh} disabled={refreshing} title="Refresh from source">
            <span className={refreshing ? "spin" : ""}>
              <Icon name="refresh" size={17} />
            </span>
          </button>
        </header>

        {!manga && !error && (
          <div className="manga-hero" aria-busy="true">
            <Skeleton className="hero-cover" />
            <div className="hero-info">
              <Skeleton className="sk-line big" style={{ width: "55%" }} />
              <Skeleton className="sk-line" style={{ width: "30%" }} />
              <Skeleton className="sk-pill" />
              <Skeleton className="sk-line" style={{ width: "80%" }} />
              <Skeleton className="sk-line" style={{ width: "70%" }} />
            </div>
          </div>
        )}

        {manga && (
          <div className="manga-hero">
            <motion.div className="hero-cover" layoutId={`cover-${manga.id}`}>
              {cover ? <img src={cover} alt="" /> : <div className="cover-placeholder">{manga.title.slice(0, 1)}</div>}
            </motion.div>
            <div className="hero-info">
              <h1>{manga.title}</h1>
              {(manga.author || manga.artist) && (
                <p className="muted">{[...new Set([manga.author, manga.artist].filter(Boolean))].join(" · ")}</p>
              )}
              <p className="muted small">
                {[manga.status && STATUS[manga.status], chapters.length ? `${readCount}/${chapters.length} read` : null]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <div className="row actions">
                {target && (
                  <button className="btn primary big" onClick={() => open(target.chapter)}>
                    <Icon name="play" size={15} fill /> {target.resumed ? "Continue" : "Start reading"} ·{" "}
                    {target.chapter.name}
                  </button>
                )}
                <button
                  className={`btn big heart ${manga.inLibrary ? "on" : ""}`}
                  onClick={toggleLibrary}
                  disabled={libBusy}
                  title={manga.inLibrary ? "Remove from library" : "Add to library"}
                >
                  <Icon name="heart" size={17} fill={!!manga.inLibrary} /> {manga.inLibrary ? "In library" : "Add to library"}
                </button>
              </div>
              {manga.genre && manga.genre.length > 0 && (
                <div className="tags">
                  {manga.genre.map((g) => (
                    <button className="tag" key={g} onClick={() => nav.tab("search", g)}>
                      {g}
                    </button>
                  ))}
                </div>
              )}
              {manga.description && (
                <p className={`description ${expanded ? "" : "clamped"}`} onClick={() => setExpanded((x) => !x)}>
                  {manga.description}
                </p>
              )}
            </div>
          </div>
        )}

        {error && <div className="error-box">{error}</div>}

        {manga && (
          <section className="card chapters-card">
            <div className="row between">
              <h3>{chapters.length} chapters</h3>
              <button className="btn ghost" onClick={() => setNewestFirst((x) => !x)}>
                {newestFirst ? "Newest first" : "Oldest first"} <Icon name={newestFirst ? "down" : "up"} size={14} />
              </button>
            </div>
            {sorted.map((c) => (
              <div className={`chapter-row ${c.isRead ? "read" : ""} ${target?.chapter.id === c.id ? "current" : ""}`} key={c.id}>
                <button className="chapter-main" onClick={() => open(c)}>
                  <div className="grow">
                    <div>{c.name}</div>
                    <div className="muted small">
                      {[formatDate(c.uploadDate), c.scanlator].filter(Boolean).join(" · ")}
                      {!c.isRead && c.lastPageRead > 0 && ` · Page ${c.lastPageRead + 1}`}
                    </div>
                  </div>
                </button>
                <button className="icon-btn" title={c.isRead ? "Mark unread" : "Mark read"} onClick={() => toggleRead(c)}>
                  <Icon name="check" size={16} />
                </button>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
