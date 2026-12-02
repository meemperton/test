import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchChapterPages, getMangaAndChapters, saveProgress, serverAsset, type Chapter } from "../api";
import type { Nav } from "../App";

type Mode = "strip" | "ltr" | "rtl";
type Fit = "width" | "height";

const MODE_LABEL: Record<Mode, string> = {
  strip: "Long strip",
  ltr: "Pages (left to right)",
  rtl: "Pages (right to left)",
};

function loadSetting<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
function saveSetting(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* settings just won't be remembered */
  }
}

export default function Reader({ mangaId, chapterId, nav }: { mangaId: number; chapterId: number; nav: Nav }) {
  const [pages, setPages] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [title, setTitle] = useState("");
  const [page, setPage] = useState(0);
  const [mode, setModeState] = useState<Mode>(() => loadSetting("reader.mode", "strip", ["strip", "ltr", "rtl"]));
  const [fit, setFitState] = useState<Fit>(() => loadSetting("reader.fit", "width", ["width", "height"]));
  const [showUi, setShowUi] = useState(true);
  const startPage = useRef(0);
  const stripRef = useRef<HTMLDivElement>(null);

  const setMode = (m: Mode) => {
    setModeState(m);
    saveSetting("reader.mode", m);
  };
  const setFit = (f: Fit) => {
    setFitState(f);
    saveSetting("reader.fit", f);
  };

  // Load chapter list (for next/previous) and this chapter's pages.
  useEffect(() => {
    let cancelled = false;
    getMangaAndChapters(mangaId)
      .then(({ manga, chapters }) => {
        if (cancelled) return;
        setTitle(manga.title);
        setChapters(chapters);
        const current = chapters.find((c) => c.id === chapterId);
        if (current && !current.isRead && current.lastPageRead > 0) startPage.current = current.lastPageRead;
      })
      .catch(() => {})
      .finally(() =>
        fetchChapterPages(chapterId)
          .then((p) => {
            if (cancelled) return;
            const start = Math.min(startPage.current, Math.max(p.length - 1, 0));
            setPages(p);
            setPage(start);
          })
          .catch((e: Error) => !cancelled && setError(e.message)),
      );
    return () => {
      cancelled = true;
    };
  }, [mangaId, chapterId]);

  const ordered = useMemo(() => [...chapters].sort((a, b) => a.sourceOrder - b.sourceOrder), [chapters]);
  const idx = ordered.findIndex((c) => c.id === chapterId);
  const current = ordered[idx];
  const prevChapter = idx > 0 ? ordered[idx - 1] : undefined;
  const nextChapter = idx >= 0 && idx < ordered.length - 1 ? ordered[idx + 1] : undefined;

  // Save progress a moment after the page changes; mark read on the last page.
  useEffect(() => {
    if (!pages || pages.length === 0) return;
    const isLast = page >= pages.length - 1;
    const t = setTimeout(() => saveProgress(chapterId, page, isLast).catch(() => {}), isLast ? 0 : 800);
    return () => clearTimeout(t);
  }, [page, pages, chapterId]);

  const goChapter = useCallback(
    (c: Chapter | undefined) => {
      if (c) nav.replace({ name: "reader", mangaId, chapterId: c.id });
    },
    [nav, mangaId],
  );

  // In strip mode, scroll to the saved page once the pages appear.
  useEffect(() => {
    if (mode !== "strip" || !pages) return;
    const el = stripRef.current?.querySelector<HTMLElement>(`[data-page="${page}"]`);
    el?.scrollIntoView({ block: "start" });
    // Only when the pages first load or the mode changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, mode]);

  // In strip mode, track which page is on screen.
  useEffect(() => {
    if (mode !== "strip" || !pages || !stripRef.current) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setPage(Number((e.target as HTMLElement).dataset.page));
        }
      },
      { root: stripRef.current, rootMargin: "-45% 0px -45% 0px" },
    );
    stripRef.current.querySelectorAll("[data-page]").forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [mode, pages]);

  const next = useCallback(() => {
    if (!pages) return;
    if (page < pages.length - 1) setPage(page + 1);
    else goChapter(nextChapter);
  }, [page, pages, nextChapter, goChapter]);
  const prev = useCallback(() => {
    if (page > 0) setPage(page - 1);
    else goChapter(prevChapter);
  }, [page, prevChapter, goChapter]);

  // Keyboard controls.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return nav.back();
      if (mode === "strip") return; // the browser scrolls the strip itself
      const forwardKeys = mode === "rtl" ? ["ArrowLeft"] : ["ArrowRight"];
      const backKeys = mode === "rtl" ? ["ArrowRight"] : ["ArrowLeft"];
      if ([...forwardKeys, "ArrowDown", " ", "PageDown"].includes(e.key)) {
        e.preventDefault();
        next();
      } else if ([...backKeys, "ArrowUp", "PageUp"].includes(e.key)) {
        e.preventDefault();
        prev();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, next, prev, nav]);

  // Clicking the left/right third of the page turns it; the middle toggles the menus.
  const onPagedClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    if (x > 0.33 && x < 0.67) return setShowUi((s) => !s);
    const leftSide = x <= 0.33;
    if (mode === "rtl" ? leftSide : !leftSide) next();
    else prev();
  };

  const total = pages?.length ?? 0;

  return (
    <div className={`reader fit-${fit}`}>
      {showUi && (
        <div className="reader-top">
          <button className="btn ghost" onClick={nav.back}>
            ‹ Back
          </button>
          <div className="grow reader-title">
            <div>{title}</div>
            <div className="muted small">{current?.name}</div>
          </div>
          <select className="input" value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
            {(Object.keys(MODE_LABEL) as Mode[]).map((m) => (
              <option key={m} value={m}>
                {MODE_LABEL[m]}
              </option>
            ))}
          </select>
          {mode !== "strip" && (
            <select className="input" value={fit} onChange={(e) => setFit(e.target.value as Fit)}>
              <option value="height">Fit height</option>
              <option value="width">Fit width</option>
            </select>
          )}
        </div>
      )}

      {error && (
        <div className="center col">
          <div className="error-box">{error}</div>
          <button className="btn" onClick={nav.back}>
            Go back
          </button>
        </div>
      )}
      {!pages && !error && (
        <div className="center grow">
          <div className="spinner" />
        </div>
      )}

      {pages && mode === "strip" && (
        <div className="strip" ref={stripRef} onDoubleClick={() => setShowUi((s) => !s)}>
          {pages.map((p, i) => (
            <img key={p} data-page={i} src={serverAsset(p)} alt={`Page ${i + 1}`} loading="lazy" className="strip-page" />
          ))}
          <div className="chapter-end">
            <p>End of {current?.name}</p>
            {nextChapter ? (
              <button className="btn primary big" onClick={() => goChapter(nextChapter)}>
                Next: {nextChapter.name}
              </button>
            ) : (
              <p className="muted">This is the latest chapter.</p>
            )}
          </div>
        </div>
      )}

      {pages && mode !== "strip" && total > 0 && (
        <div className="paged" onClick={onPagedClick}>
          <img src={serverAsset(pages[page])} alt={`Page ${page + 1}`} className="paged-page" />
          {/* Preload the next two pages so turning feels instant. */}
          {[1, 2].map(
            (d) => pages[page + d] && <link key={d} rel="prefetch" href={serverAsset(pages[page + d])} />,
          )}
        </div>
      )}

      {showUi && pages && (
        <div className="reader-bottom">
          <button className="btn ghost" disabled={!prevChapter} onClick={() => goChapter(prevChapter)}>
            ‹ Prev chapter
          </button>
          <span className="grow center-text">
            Page {Math.min(page + 1, total)} / {total}
          </span>
          {mode !== "strip" && total > 1 && (
            <input
              type="range"
              className="page-slider"
              min={0}
              max={total - 1}
              value={page}
              style={mode === "rtl" ? { direction: "rtl" } : undefined}
              onChange={(e) => setPage(Number(e.target.value))}
            />
          )}
          <button className="btn ghost" disabled={!nextChapter} onClick={() => goChapter(nextChapter)}>
            Next chapter ›
          </button>
        </div>
      )}
    </div>
  );
}
