import { useEffect, useMemo, useState } from "react";
import { fetchMangaAndChapters, getMangaAndChapters, serverAsset, type Chapter, type Manga } from "../api";
import type { Nav } from "../App";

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
  if (!n) return "";
  return new Date(n).toLocaleDateString();
}

export default function MangaView({ mangaId, nav }: { mangaId: number; nav: Nav }) {
  const [manga, setManga] = useState<Manga | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [refreshing, setRefreshing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newestFirst, setNewestFirst] = useState(true);
  const [expanded, setExpanded] = useState(false);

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

  // Higher sourceOrder means a newer chapter.
  const sorted = useMemo(
    () => [...chapters].sort((a, b) => (newestFirst ? b.sourceOrder - a.sourceOrder : a.sourceOrder - b.sourceOrder)),
    [chapters, newestFirst],
  );

  // "Continue" picks the oldest unread chapter, or the first chapter if none are read.
  const continueChapter = useMemo(() => {
    const oldestFirst = [...chapters].sort((a, b) => a.sourceOrder - b.sourceOrder);
    return oldestFirst.find((c) => !c.isRead) ?? oldestFirst[0];
  }, [chapters]);
  const anyRead = chapters.some((c) => c.isRead || c.lastPageRead > 0);

  const open = (c: Chapter) => nav.push({ name: "reader", mangaId, chapterId: c.id });

  return (
    <div className="page">
      <header className="page-header">
        <button className="btn ghost" onClick={nav.back}>
          ‹ Back
        </button>
        <span className="grow" />
        <button className="btn" onClick={refresh} disabled={refreshing}>
          {refreshing ? "Refreshing…" : "↻ Refresh"}
        </button>
      </header>

      {!manga && !error && (
        <div className="center">
          <div className="spinner" />
        </div>
      )}

      {manga && (
        <div className="manga-hero">
          <div className="hero-cover">
            {manga.thumbnailUrl ? <img src={serverAsset(manga.thumbnailUrl)} alt="" /> : <div className="cover-placeholder" />}
          </div>
          <div className="hero-info">
            <h1>{manga.title}</h1>
            {(manga.author || manga.artist) && (
              <p className="muted">{[...new Set([manga.author, manga.artist].filter(Boolean))].join(" · ")}</p>
            )}
            {manga.status && STATUS[manga.status] && <p className="muted small">{STATUS[manga.status]}</p>}
            {continueChapter && (
              <button className="btn primary big" onClick={() => open(continueChapter)}>
                {anyRead ? "Continue" : "Start reading"} · {continueChapter.name}
              </button>
            )}
            {manga.genre && manga.genre.length > 0 && (
              <div className="tags">
                {manga.genre.map((g) => (
                  <span className="tag" key={g}>
                    {g}
                  </span>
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
        <section>
          <div className="row between">
            <h2>{chapters.length} chapters</h2>
            <button className="btn ghost" onClick={() => setNewestFirst((x) => !x)}>
              {newestFirst ? "Newest first ↓" : "Oldest first ↑"}
            </button>
          </div>
          {sorted.map((c) => (
            <button className={`chapter-row ${c.isRead ? "read" : ""}`} key={c.id} onClick={() => open(c)}>
              <div className="grow">
                <div>{c.name}</div>
                <div className="muted small">
                  {[formatDate(c.uploadDate), c.scanlator].filter(Boolean).join(" · ")}
                  {!c.isRead && c.lastPageRead > 0 && ` · Page ${c.lastPageRead + 1}`}
                </div>
              </div>
              {c.isRead && <span className="muted small">Read</span>}
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
