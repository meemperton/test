import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fetchChapterPages, getMangaAndChapters, saveProgress, serverAsset, type Chapter } from "../api";
import type { Nav } from "../App";
import { recordActivity } from "../activity";
import { useSettings, type ReaderMode } from "../settings";
import { READER_MODES } from "./Settings";
import Icon from "../components/Icon";

interface Segment {
  chapter: Chapter;
  pages: string[];
}

interface Pos {
  chapterId: number;
  page: number;
}

/** How long the end-of-chapter panel must stay in view before Vertical pages moves on. */
const AUTO_ADVANCE_MS = 700;

export default function Reader({ mangaId, chapterId, nav }: { mangaId: number; chapterId: number; nav: Nav }) {
  const settings = useSettings();
  const [mode, setMode] = useState<ReaderMode>(settings.readerMode);
  const [title, setTitle] = useState("");
  const [chapters, setChapters] = useState<Chapter[]>([]); // oldest first
  const [segments, setSegments] = useState<Segment[]>([]);
  const [pos, setPos] = useState<Pos>({ chapterId, page: 0 });
  const [error, setError] = useState<string | null>(null);
  const [loadingNext, setLoadingNext] = useState(false);
  const [showUi, setShowUi] = useState(true);
  const [advancing, setAdvancing] = useState(false);

  const scroller = useRef<HTMLDivElement>(null);
  const pageCache = useRef(new Map<number, Promise<string[]>>());
  const pendingScroll = useRef<Pos | null>(null);
  const markedRead = useRef(new Set<number>());
  const seenPages = useRef(new Set<string>());
  const lastInteraction = useRef(Date.now());
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadPages = useCallback((id: number) => {
    let p = pageCache.current.get(id);
    if (!p) {
      p = fetchChapterPages(id);
      pageCache.current.set(id, p);
      p.catch(() => pageCache.current.delete(id));
    }
    return p;
  }, []);

  /* ---------- Loading ---------- */

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { manga, chapters: list } = await getMangaAndChapters(mangaId);
        if (cancelled) return;
        const ordered = [...list].sort((a, b) => a.sourceOrder - b.sourceOrder);
        setTitle(manga.title);
        setChapters(ordered);
        const start = ordered.find((c) => c.id === chapterId);
        if (!start) throw new Error("Chapter not found.");
        const pages = await loadPages(start.id);
        if (cancelled) return;
        const page = !start.isRead && start.lastPageRead > 0 ? Math.min(start.lastPageRead, pages.length - 1) : 0;
        pendingScroll.current = { chapterId: start.id, page };
        setSegments([{ chapter: start, pages }]);
        setPos({ chapterId: start.id, page });
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mangaId, chapterId, loadPages]);

  const idx = chapters.findIndex((c) => c.id === pos.chapterId);
  const current = chapters[idx];
  const prevChapter = idx > 0 ? chapters[idx - 1] : undefined;
  const nextChapter = idx >= 0 && idx < chapters.length - 1 ? chapters[idx + 1] : undefined;
  const segment = segments.find((s) => s.chapter.id === pos.chapterId);
  const total = segment?.pages.length ?? 0;

  /** Jump to a chapter (replacing what's on screen). */
  const goToChapter = useCallback(
    async (c: Chapter | undefined, page: number | "last" = 0) => {
      if (!c) return;
      setAdvancing(false);
      setLoadingNext(true);
      try {
        const pages = await loadPages(c.id);
        const p = page === "last" ? pages.length - 1 : Math.min(page, pages.length - 1);
        pendingScroll.current = { chapterId: c.id, page: p };
        setSegments([{ chapter: c, pages }]);
        setPos({ chapterId: c.id, page: p });
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoadingNext(false);
      }
    },
    [loadPages],
  );

  /* ---------- Progress, read state and streak ---------- */

  const markRead = useCallback(
    (c: Chapter, pageCount: number) => {
      if (markedRead.current.has(c.id)) return;
      markedRead.current.add(c.id);
      saveProgress(c.id, Math.max(pageCount - 1, 0), true).catch(() => {});
      if (!c.isRead) recordActivity(mangaId, { chapters: 1 });
      setChapters((list) => list.map((x) => (x.id === c.id ? { ...x, isRead: true } : x)));
    },
    [mangaId],
  );

  useEffect(() => {
    if (!segment || !current) return;
    lastInteraction.current = Date.now();
    const key = `${pos.chapterId}:${pos.page}`;
    if (!seenPages.current.has(key)) {
      seenPages.current.add(key);
      recordActivity(mangaId, { pages: 1 });
    }
    const isLast = pos.page >= total - 1;
    if (isLast) {
      markRead(current, total);
      return;
    }
    const t = setTimeout(() => saveProgress(pos.chapterId, pos.page, false).catch(() => {}), 600);
    return () => clearTimeout(t);
  }, [pos, segment, current, total, mangaId, markRead]);

  // Count reading minutes while you're actively reading.
  useEffect(() => {
    const t = setInterval(() => {
      if (Date.now() - lastInteraction.current < 120_000 && !document.hidden) recordActivity(mangaId, { minutes: 1 });
    }, 60_000);
    return () => clearInterval(t);
  }, [mangaId]);

  // Preload the next chapter when you're near the end.
  useEffect(() => {
    if (nextChapter && total && pos.page >= total - 3) loadPages(nextChapter.id).catch(() => {});
  }, [pos.page, total, nextChapter, loadPages]);

  /* ---------- Scroll modes: restoring position and tracking the visible page ---------- */

  useLayoutEffect(() => {
    const target = pendingScroll.current;
    const root = scroller.current;
    if (!target || !root || mode === "ltr" || mode === "rtl") return;
    const el = root.querySelector<HTMLElement>(`[data-ch="${target.chapterId}"][data-page="${target.page}"]`);
    if (el) {
      root.scrollTo({ top: el.offsetTop, behavior: "instant" as ScrollBehavior });
      pendingScroll.current = null;
    }
  }, [segments, mode]);

  useEffect(() => {
    const root = scroller.current;
    if (!root || mode === "ltr" || mode === "rtl") return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const el = e.target as HTMLElement;
          if (pendingScroll.current) return; // still jumping to the saved page
          setPos({ chapterId: Number(el.dataset.ch), page: Number(el.dataset.page) });
        }
      },
      mode === "continuous" ? { root, rootMargin: "-45% 0px -45% 0px" } : { root, threshold: 0.55 },
    );
    root.querySelectorAll("[data-page]").forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [mode, segments]);

  // Continuous: when a later chapter scrolls into view, the earlier one counts as read.
  const prevPos = useRef(pos);
  useEffect(() => {
    const before = prevPos.current;
    prevPos.current = pos;
    if (mode !== "continuous" || before.chapterId === pos.chapterId) return;
    const beforeIdx = chapters.findIndex((c) => c.id === before.chapterId);
    if (beforeIdx >= 0 && beforeIdx < idx) {
      const seg = segments.find((s) => s.chapter.id === before.chapterId);
      markRead(chapters[beforeIdx], seg?.pages.length ?? 1);
    }
  }, [pos, mode, chapters, idx, segments, markRead]);

  // Continuous: append the next chapter as you approach the end.
  const endSentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = scroller.current;
    const el = endSentinel.current;
    if (mode !== "continuous" || !root || !el) return;
    const obs = new IntersectionObserver(
      async (entries) => {
        if (!entries[0].isIntersecting || loadingNext) return;
        const last = segments[segments.length - 1];
        const lastIdx = chapters.findIndex((c) => c.id === last?.chapter.id);
        const following = lastIdx >= 0 ? chapters[lastIdx + 1] : undefined;
        if (!following) return;
        setLoadingNext(true);
        try {
          const pages = await loadPages(following.id);
          setSegments((s) => (s.some((x) => x.chapter.id === following.id) ? s : [...s, { chapter: following, pages }]));
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setLoadingNext(false);
        }
      },
      { root, rootMargin: "0px 0px 2500px 0px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [mode, segments, chapters, loadingNext, loadPages]);

  // Vertical pages: pulling past the last page into the end panel moves on to the next chapter.
  const endPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = scroller.current;
    const el = endPanel.current;
    if (mode !== "eclipse" || !root || !el || !nextChapter) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries[0].intersectionRatio >= 0.85;
        setAdvancing(visible);
        if (timer) clearTimeout(timer);
        if (visible) timer = setTimeout(() => goToChapter(nextChapter), AUTO_ADVANCE_MS);
      },
      { root, threshold: [0, 0.85, 1] },
    );
    obs.observe(el);
    return () => {
      obs.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [mode, segments, nextChapter, goToChapter]);

  /* ---------- Moving between pages ---------- */

  const scrollToPage = useCallback((p: Pos, smooth = true) => {
    const root = scroller.current;
    const el = root?.querySelector<HTMLElement>(`[data-ch="${p.chapterId}"][data-page="${p.page}"]`);
    if (root && el) root.scrollTo({ top: el.offsetTop, behavior: smooth ? "smooth" : ("instant" as ScrollBehavior) });
  }, []);

  const step = useCallback(
    (dir: 1 | -1) => {
      lastInteraction.current = Date.now();
      if (mode === "continuous") {
        const root = scroller.current;
        root?.scrollBy({ top: dir * root.clientHeight * 0.85, behavior: "smooth" });
        return;
      }
      const target = pos.page + dir;
      if (target >= total) {
        if (mode === "eclipse" && endPanel.current) {
          scroller.current?.scrollTo({ top: endPanel.current.offsetTop, behavior: "smooth" });
        } else goToChapter(nextChapter);
        return;
      }
      if (target < 0) {
        goToChapter(prevChapter, "last");
        return;
      }
      if (mode === "eclipse") scrollToPage({ chapterId: pos.chapterId, page: target });
      else setPos({ chapterId: pos.chapterId, page: target });
    },
    [mode, pos, total, nextChapter, prevChapter, goToChapter, scrollToPage],
  );

  const jumpTo = (page: number) => {
    const p = { chapterId: pos.chapterId, page };
    if (mode === "ltr" || mode === "rtl") setPos(p);
    else {
      scrollToPage(p, false);
      setPos(p);
    }
  };

  // Keyboard: arrows, space and page keys; Esc to leave.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "SELECT") return;
      if (e.key === "Escape") return nav.back();
      const forward = mode === "rtl" ? ["ArrowLeft"] : ["ArrowRight"];
      const backward = mode === "rtl" ? ["ArrowRight"] : ["ArrowLeft"];
      if ([...forward, "ArrowDown", " ", "PageDown"].includes(e.key)) {
        if (mode === "continuous" && e.key === "ArrowDown") return; // let arrows scroll smoothly
        e.preventDefault();
        step(1);
      } else if ([...backward, "ArrowUp", "PageUp"].includes(e.key)) {
        if (mode === "continuous" && e.key === "ArrowUp") return;
        e.preventDefault();
        step(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, step, nav]);

  // Menus appear when you move the mouse and fade away while you read.
  const poke = () => {
    lastInteraction.current = Date.now();
    setShowUi(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setShowUi(false), 2500);
  };
  useEffect(() => {
    poke();
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  const changeMode = (m: ReaderMode) => {
    pendingScroll.current = pos;
    setSegments((s) => s.filter((x) => x.chapter.id === pos.chapterId));
    setMode(m);
  };

  const onPagedClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    if (x > 0.33 && x < 0.67) return setShowUi((s) => !s);
    const left = x <= 0.33;
    step(mode === "rtl" ? (left ? 1 : -1) : left ? -1 : 1);
  };

  const pageImg = (p: string, i: number, ch: number, className: string) => (
    <img key={p} data-ch={ch} data-page={i} src={serverAsset(p)} alt={`Page ${i + 1}`} className={className} draggable={false} />
  );

  const chapterOptions = useMemo(() => [...chapters].reverse(), [chapters]);

  return (
    <div className={`reader mode-${mode} ${showUi ? "ui-on" : "ui-off"}`} onMouseMove={poke}>
      <div className="reader-top glass-dark">
        <button className="icon-btn" onClick={nav.back} title="Back (Esc)">
          <Icon name="back" />
        </button>
        <div className="reader-title">
          <div className="title-line">{title}</div>
          <select
            className="chapter-select"
            value={pos.chapterId}
            onChange={(e) => goToChapter(chapters.find((c) => c.id === Number(e.target.value)))}
          >
            {chapterOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <span className="grow" />
        <select className="input" value={mode} onChange={(e) => changeMode(e.target.value as ReaderMode)}>
          {READER_MODES.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="reader-center">
          <div className="error-box">{error}</div>
          <button className="btn" onClick={nav.back}>
            Go back
          </button>
        </div>
      )}
      {!segment && !error && (
        <div className="reader-center">
          <div className="spinner" />
        </div>
      )}

      {segment && mode === "continuous" && (
        <div className="strip" ref={scroller} onClick={() => setShowUi((s) => !s)}>
          {segments.map((s, si) => (
            <section key={s.chapter.id} className="strip-chapter">
              {si > 0 && (
                <div className="chapter-divider">
                  <span>{s.chapter.name}</span>
                </div>
              )}
              {s.pages.map((p, i) => pageImg(p, i, s.chapter.id, "strip-page"))}
            </section>
          ))}
          <div ref={endSentinel} className="strip-end">
            {loadingNext ? (
              <div className="spinner" />
            ) : chapters.findIndex((c) => c.id === segments[segments.length - 1]?.chapter.id) === chapters.length - 1 ? (
              <p className="muted">You're all caught up.</p>
            ) : null}
          </div>
        </div>
      )}

      {segment && mode === "eclipse" && (
        <div className="snap" ref={scroller}>
          {segment.pages.map((p, i) => (
            <div key={p} className="snap-page" data-ch={segment.chapter.id} data-page={i}>
              <img src={serverAsset(p)} alt={`Page ${i + 1}`} draggable={false} loading={Math.abs(i - pos.page) < 4 ? "eager" : "lazy"} />
            </div>
          ))}
          <div ref={endPanel} className="snap-end">
            {nextChapter ? (
              <div className={`next-card glass-dark ${advancing ? "advancing" : ""}`}>
                <div className="muted small">Finished {current?.name}</div>
                <div className="next-name">Up next · {nextChapter.name}</div>
                <div className="next-bar">
                  <div className="next-bar-fill" style={{ transitionDuration: `${AUTO_ADVANCE_MS}ms` }} />
                </div>
                <div className="muted small">Keep scrolling to continue</div>
              </div>
            ) : (
              <div className="next-card glass-dark">
                <div className="next-name">You're all caught up</div>
                <div className="muted small">This is the latest chapter.</div>
              </div>
            )}
          </div>
        </div>
      )}

      {segment && (mode === "ltr" || mode === "rtl") && total > 0 && (
        <div className="paged" onClick={onPagedClick}>
          {pageImg(segment.pages[pos.page], pos.page, segment.chapter.id, "paged-page")}
          {[1, 2].map((d) => segment.pages[pos.page + d] && <link key={d} rel="prefetch" href={serverAsset(segment.pages[pos.page + d])} />)}
        </div>
      )}

      {segment && (
        <div className="reader-bottom glass-dark">
          <button className="icon-btn" disabled={!prevChapter} onClick={() => goToChapter(prevChapter)} title="Previous chapter">
            <Icon name="skipBack" />
          </button>
          <span className="page-count">
            {Math.min(pos.page + 1, total)}
            <span className="muted"> / {total}</span>
          </span>
          {total > 1 && (
            <input
              type="range"
              className="page-slider"
              min={0}
              max={total - 1}
              value={pos.page}
              style={mode === "rtl" ? { direction: "rtl" } : undefined}
              onChange={(e) => jumpTo(Number(e.target.value))}
            />
          )}
          <button className="icon-btn" onClick={() => step(-1)} title="Previous page">
            <Icon name="up" />
          </button>
          <button className="icon-btn" onClick={() => step(1)} title="Next page">
            <Icon name="down" />
          </button>
          <button className="icon-btn" disabled={!nextChapter} onClick={() => goToChapter(nextChapter)} title="Next chapter">
            <Icon name="skipForward" />
          </button>
        </div>
      )}
    </div>
  );
}
