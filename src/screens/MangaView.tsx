import { useEffect, useMemo, useRef, useState } from "react";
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
import { continueTarget } from "../chapters";
import { useSettings } from "../settings";
import Icon from "../components/Icon";
import { Skeleton } from "../components/Skeleton";
import { CategoryPicker } from "../components/Categories";
import MigrateDialog from "../components/MigrateDialog";
import { useSlow } from "../useSlow";

const STATUS: Record<string, string> = {
  ONGOING: "Ongoing",
  COMPLETED: "Completed",
  LICENSED: "Licensed",
  PUBLISHING_FINISHED: "Publishing finished",
  CANCELLED: "Cancelled",
  ON_HIATUS: "On hiatus",
};

/** Series older than this are refreshed from the source when opened. */
const STALE_AFTER_SECONDS = 30 * 60;
const CHAPTER_BATCH = 150;

function formatDate(ms: string): string {
  const n = Number(ms);
  return n ? new Date(n).toLocaleDateString() : "";
}

export default function MangaView({ mangaId, nav }: { mangaId: number; nav: Nav }) {
  const [manga, setManga] = useState<Manga | null>(null);
  const [migrating, setMigrating] = useState(false);
  const movedTo = useRef<number | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [refreshing, setRefreshing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const settings = useSettings();
  const [newestFirst, setNewestFirst] = useState(settings.chapterSort === "desc");
  const [expanded, setExpanded] = useState(false);
  const [libBusy, setLibBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  // Long series (1000+ chapters) are shown in batches so the page stays quick.
  const [shown, setShown] = useState(CHAPTER_BATCH);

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
    // Show what's stored straight away; only ask the source again if it's been a while.
    let cancelled = false;
    getMangaAndChapters(mangaId)
      .then((stored) => {
        if (cancelled) return;
        setManga(stored.manga);
        setChapters(stored.chapters);
        const age = stored.manga.chaptersAge == null ? Infinity : Number(stored.manga.chaptersAge);
        if (stored.chapters.length === 0 || !stored.manga.description || age > STALE_AFTER_SECONDS) refresh();
        else setRefreshing(false);
      })
      .catch(() => {
        if (!cancelled) refresh();
      });
    return () => {
      cancelled = true;
    };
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
  const slow = useSlow(refreshing && chapters.length === 0);

  return (
    <div className="manga-page">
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
            <div className="hero-cover">
              {cover ? <img src={cover} alt="" /> : <div className="cover-placeholder">{manga.title.slice(0, 1)}</div>}
            </div>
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
                  <button className="btn primary" onClick={() => open(target.chapter)}>
                    <Icon name="play" size={15} fill /> {target.resumed ? "Continue" : "Start reading"} ·{" "}
                    {target.chapter.name}
                  </button>
                )}
                <button
                  className={`btn heart ${manga.inLibrary ? "on" : ""}`}
                  onClick={toggleLibrary}
                  disabled={libBusy}
                  aria-pressed={!!manga.inLibrary}
                >
                  <Icon name="heart" size={16} fill={!!manga.inLibrary} /> {manga.inLibrary ? "In library" : "Add to library"}
                </button>
                <button className="icon-btn bordered" onClick={() => setPicking(true)} title="Categories" aria-label="Categories">
                  <Icon name="folder" size={16} />
                </button>
                <button
                  className="icon-btn bordered"
                  onClick={() => setMigrating(true)}
                  title={`Switch source${manga.source?.name ? ` (now ${manga.source.name})` : ""}`}
                  aria-label="Switch source"
                >
                  <Icon name="swap" size={16} />
                </button>
              </div>
              {manga.source?.name && <p className="muted small source-line">Reading from {manga.source.name}</p>}
              {migrating && (
                <MigrateDialog
                  items={[{ id: manga.id, title: manga.title, sourceId: manga.sourceId ?? "", sourceName: manga.source?.name ?? "", thumbnailUrl: manga.thumbnailUrl }]}
                  onDone={(moved) => {
                    movedTo.current = moved[0]?.to ?? null;
                  }}
                  onClose={() => {
                    setMigrating(false);
                    // Switched: show the series on its new source.
                    if (movedTo.current !== null) nav.replace({ name: "manga", mangaId: movedTo.current });
                  }}
                />
              )}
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

        {slow && <p className="muted small notice">Still waiting for the source… it may be slow right now.</p>}
        {error && (
          <div className="error-box">
            <span>{error}</span>
            <button className="btn" onClick={refresh}>
              Retry
            </button>
          </div>
        )}

        {picking && manga && (
          <CategoryPicker
            mangaId={manga.id}
            inLibrary={!!manga.inLibrary}
            onClose={() => setPicking(false)}
            onLibraryChange={(v) => setManga({ ...manga, inLibrary: v })}
          />
        )}

        {manga && (
          <section className="card chapters-card">
            <div className="row between">
              <h3>{chapters.length} chapters</h3>
              <button className="btn ghost" onClick={() => setNewestFirst((x) => !x)}>
                {newestFirst ? "Newest first" : "Oldest first"} <Icon name={newestFirst ? "down" : "up"} size={14} />
              </button>
            </div>
            {sorted.slice(0, shown).map((c) => (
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
            {sorted.length > shown && (
              <button className="btn ghost show-more" onClick={() => setShown((n) => n + CHAPTER_BATCH * 2)}>
                Show more ({sorted.length - shown} left)
              </button>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
