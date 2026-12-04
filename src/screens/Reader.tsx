import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  fetchChapterPages,
  getMangaAndChapters,
  getPageOffset,
  saveProgress,
  serverAsset,
  setPageOffset,
  type Chapter,
} from "../api";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AnimatePresence, motion } from "motion/react";
import type { Nav } from "../App";
import { recordActivity } from "../activity";
import { dedupeChapters, oldestFirst } from "../chapters";
import { getSettings, isWebtoon, READER_MODES, updateSettings, useSettings, type ReaderMode } from "../settings";
import Icon from "../components/Icon";
import PageImage, { preloadPages } from "../components/PageImage";
import { useSlow } from "../useSlow";
import Select from "../components/Select";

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
/** Continuous scroll keeps at most this many chapters loaded, to limit memory. */
const MAX_SEGMENTS = 3;
const ZOOM_MIN = 1;
const ZOOM_MAX = 4;
/** How many pages to load ahead of the one you're reading. */
const PRELOAD_AHEAD = 10;
/** Page width in continuous scroll, in % of the normal width. */
const STRIP_MIN = 40;
const STRIP_MAX = 150;
const STRIP_STEP = 10;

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
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const [panelOpen, setPanelOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelButton = useRef<HTMLButtonElement>(null);
  /** Briefly shows the page width after changing it with the keyboard or wheel. */
  const [widthHint, setWidthHint] = useState<number | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  /** How far down the saved page to restore (continuous scroll, for tall pages). */
  const pendingOffset = useRef(0);

  const scroller = useRef<HTMLDivElement>(null);
  const pageCache = useRef(new Map<number, Promise<string[]>>());
  const pendingScroll = useRef<Pos | null>(null);
  const markedRead = useRef(new Set<number>());
  const seenPages = useRef(new Set<string>());
  const lastInteraction = useRef(Date.now());
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Incognito: read without saving progress, history or streak.
  const incognito = settings.incognito;
  const paged = mode === "ltr" || mode === "rtl";
  const double = paged && settings.pageLayout === "double";

  const loadPages = useCallback((id: number) => {
    let p = pageCache.current.get(id);
    if (!p) {
      p = fetchChapterPages(id);
      pageCache.current.set(id, p);
      p.catch(() => pageCache.current.delete(id));
    }
    return p;
  }, []);

  /** Shape (width ÷ height) of each chapter's pages, from the first page that loaded. */
  const [pageRatio, setPageRatio] = useState<Record<number, number>>({});
  const notePageRatio = useCallback((chapterId: number, ratio: number) => {
    setPageRatio((r) => (r[chapterId] ? r : { ...r, [chapterId]: ratio }));
  }, []);

  /* ---------- Loading ---------- */

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { manga, chapters: list } = await getMangaAndChapters(mangaId);
        if (cancelled) return;
        const s = getSettings();
        // Webtoons can open in their own mode (e.g. continuous scroll).
        if (s.webtoonSeparate && isWebtoon(manga.genre)) setMode(s.webtoonMode);
        setTitle(manga.title);
        const ordered = oldestFirst(list);
        setChapters(ordered);
        const start = ordered.find((c) => c.id === chapterId);
        if (!start) throw new Error("Chapter not found.");
        const resuming = !start.isRead && start.lastPageRead >= 0;
        const [pages, offset] = await Promise.all([
          loadPages(start.id),
          resuming ? getPageOffset(start.id).catch(() => 0) : Promise.resolve(0),
        ]);
        if (cancelled) return;
        const page = !start.isRead && start.lastPageRead > 0 ? Math.min(start.lastPageRead, pages.length - 1) : 0;
        pendingOffset.current = offset;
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

  const current = chapters.find((c) => c.id === pos.chapterId);

  // The chapters "next" and "previous" move between, honouring skip-duplicates and skip-read.
  const navList = useMemo(
    () => (settings.skipDuplicates ? dedupeChapters(chapters, current?.scanlator) : chapters),
    [chapters, settings.skipDuplicates, current?.scanlator],
  );
  const nextAfter = useCallback(
    (c: Chapter | undefined) =>
      c && navList.find((x) => x.sourceOrder > c.sourceOrder && !(settings.skipRead && x.isRead)),
    [navList, settings.skipRead],
  );
  const prevBefore = useCallback(
    (c: Chapter | undefined) => c && [...navList].reverse().find((x) => x.sourceOrder < c.sourceOrder),
    [navList],
  );
  const nextChapter = nextAfter(current);
  const prevChapter = prevBefore(current);
  const segment = segments.find((s) => s.chapter.id === pos.chapterId);

  // Load the next pages ahead of where you are (and a couple behind), across into the next
  // chapter when it's already loaded, so scrolling doesn't wait for each page.
  useEffect(() => {
    const at = segments.findIndex((s) => s.chapter.id === pos.chapterId);
    if (at < 0) return;
    const ahead: string[] = [];
    const cur = segments[at].pages;
    for (let i = pos.page; i < cur.length && ahead.length < PRELOAD_AHEAD; i++) ahead.push(cur[i]);
    for (let si = at + 1; si < segments.length && ahead.length < PRELOAD_AHEAD; si++) {
      for (const p of segments[si].pages) {
        if (ahead.length >= PRELOAD_AHEAD) break;
        ahead.push(p);
      }
    }
    for (let i = Math.max(0, pos.page - 2); i < pos.page; i++) ahead.push(cur[i]);
    preloadPages(ahead);
  }, [pos, segments]);
  const total = segment?.pages.length ?? 0;

  /** Jump to a chapter (replacing what's on screen). */
  const goToChapter = useCallback(
    async (c: Chapter | undefined, page: number | "last" = 0) => {
      if (!c) return;
      setAdvancing(false);
      setLoadingNext(true);
      setZoom(1);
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
      if (markedRead.current.has(c.id) || getSettings().incognito) return;
      markedRead.current.add(c.id);
      saveProgress(c.id, Math.max(pageCount - 1, 0), true).catch(() => {});
      if (!c.isRead) recordActivity(mangaId, { chapters: 1 });
      setChapters((list) => list.map((x) => (x.id === c.id ? { ...x, isRead: true } : x)));
    },
    [mangaId],
  );

  useEffect(() => {
    if (!segment || !current || incognito) return;
    lastInteraction.current = Date.now();
    const key = `${pos.chapterId}:${pos.page}`;
    if (!seenPages.current.has(key)) {
      seenPages.current.add(key);
      recordActivity(mangaId, { pages: 1 });
    }
    const lastVisible = double ? pos.page + 1 : pos.page;
    if (lastVisible >= total - 1) {
      markRead(current, total);
      return;
    }
    const t = setTimeout(() => saveProgress(pos.chapterId, pos.page, false).catch(() => {}), 600);
    return () => clearTimeout(t);
  }, [pos, segment, current, total, mangaId, markRead, incognito, double]);

  // Count reading minutes while you're actively reading.
  useEffect(() => {
    if (incognito) return;
    const t = setInterval(() => {
      if (Date.now() - lastInteraction.current < 120_000 && !document.hidden) recordActivity(mangaId, { minutes: 1 });
    }, 60_000);
    return () => clearInterval(t);
  }, [mangaId, incognito]);

  // Preload the next chapter's page list when you're near the end.
  useEffect(() => {
    if (nextChapter && total && pos.page >= total - 3) loadPages(nextChapter.id).catch(() => {});
  }, [pos.page, total, nextChapter, loadPages]);

  // Keep the screen awake while reading.
  useEffect(() => {
    if (!settings.keepAwake || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const request = () =>
      navigator.wakeLock
        .request("screen")
        .then((l) => (lock = l))
        .catch(() => {});
    request();
    const onVisible = () => document.visibilityState === "visible" && request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      lock?.release().catch(() => {});
    };
  }, [settings.keepAwake]);

  /* ---------- Scroll modes: restoring position and tracking the visible page ---------- */

  useLayoutEffect(() => {
    const target = pendingScroll.current;
    const root = scroller.current;
    if (!target || !root || paged) return;
    const el = root.querySelector<HTMLElement>(`[data-ch="${target.chapterId}"][data-page="${target.page}"]`);
    if (el) {
      root.scrollTo({ top: el.offsetTop, behavior: "instant" as ScrollBehavior });
      pendingScroll.current = null;
      // Continuous scroll: also return to how far down a tall page you were, once it has its height.
      const offset = pendingOffset.current;
      pendingOffset.current = 0;
      const img = el.querySelector("img");
      if (mode === "continuous" && offset > 0 && img) {
        const expected = el.offsetTop;
        const apply = () => {
          if (Math.abs(root.scrollTop - expected) < 4) root.scrollTo({ top: el.offsetTop + offset * el.offsetHeight, behavior: "instant" as ScrollBehavior });
        };
        if (img.complete && img.naturalHeight) apply();
        else img.addEventListener("load", apply, { once: true });
      }
    }
  }, [segments, mode, paged]);

  // Continuous scroll: remember how far down the current page you are (tall webtoon pages).
  useEffect(() => {
    const root = scroller.current;
    if (mode !== "continuous" || !root || incognito) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onScroll = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const p = prevPos.current;
        const el = root.querySelector<HTMLElement>(`[data-ch="${p.chapterId}"][data-page="${p.page}"]`);
        if (!el || !el.offsetHeight) return;
        const offset = Math.min(1, Math.max(0, (root.scrollTop - el.offsetTop) / el.offsetHeight));
        setPageOffset(p.chapterId, offset).catch(() => {});
      }, 1000);
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      root.removeEventListener("scroll", onScroll);
      if (timer) clearTimeout(timer);
    };
  }, [mode, segments, incognito]);

  useEffect(() => {
    const root = scroller.current;
    if (!root || paged) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (pendingScroll.current) return; // still jumping to the saved page
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const el = e.target as HTMLElement;
          setPos({ chapterId: Number(el.dataset.ch), page: Number(el.dataset.page) });
        }
      },
      mode === "continuous" ? { root, rootMargin: "-45% 0px -45% 0px" } : { root, threshold: 0.55 },
    );
    root.querySelectorAll("[data-page]").forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [mode, segments, paged]);

  // Continuous: when a later chapter scrolls into view, the earlier one counts as read.
  const prevPos = useRef(pos);
  useEffect(() => {
    const before = prevPos.current;
    prevPos.current = pos;
    if (mode !== "continuous" || before.chapterId === pos.chapterId) return;
    const was = chapters.find((c) => c.id === before.chapterId);
    if (was && current && was.sourceOrder < current.sourceOrder) {
      const seg = segments.find((s) => s.chapter.id === was.id);
      markRead(was, seg?.pages.length ?? 1);
    }
  }, [pos, mode, chapters, current, segments, markRead]);

  // Continuous: append the next chapter as you approach the end (and drop old ones to save memory).
  const endSentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = scroller.current;
    const el = endSentinel.current;
    if (mode !== "continuous" || !root || !el) return;
    const obs = new IntersectionObserver(
      async (entries) => {
        if (!entries[0].isIntersecting || loadingNext) return;
        const following = nextAfter(segments[segments.length - 1]?.chapter);
        if (!following) return;
        setLoadingNext(true);
        try {
          const pages = await loadPages(following.id);
          setSegments((s) => {
            if (s.some((x) => x.chapter.id === following.id)) return s;
            const next = [...s, { chapter: following, pages }];
            // Scroll anchoring keeps your place when chapters above are removed.
            return next.length > MAX_SEGMENTS ? next.slice(next.length - MAX_SEGMENTS) : next;
          });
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
  }, [mode, segments, loadingNext, loadPages, nextAfter]);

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
      const target = pos.page + dir * (double ? 2 : 1);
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
      setZoom(1);
      if (mode === "eclipse") scrollToPage({ chapterId: pos.chapterId, page: target });
      else setPos({ chapterId: pos.chapterId, page: target });
    },
    [mode, pos, total, double, nextChapter, prevChapter, goToChapter, scrollToPage],
  );

  const jumpTo = (page: number) => {
    const p = { chapterId: pos.chapterId, page };
    if (paged) setPos(p);
    else {
      scrollToPage(p, false);
      setPos(p);
    }
  };

  // Clicking anywhere outside the settings panel closes it. That click only closes the panel:
  // it doesn't also turn the page or toggle the bars.
  useEffect(() => {
    if (!panelOpen) return;
    const swallow = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || panelButton.current?.contains(t)) return;
      if (e.button !== 0) return; // the mouse's back button is handled below
      setPanelOpen(false);
      window.addEventListener("click", swallow, { capture: true, once: true });
      // If no click follows (e.g. a drag), stop waiting for it.
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 600);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [panelOpen]);

  // The mouse's back button works like Esc: close the panel, then reset zoom, then leave.
  useEffect(() => {
    const onBack = (e: Event) => {
      if (panelOpen) {
        e.preventDefault();
        setPanelOpen(false);
      } else if (zoom > 1) {
        e.preventDefault();
        setZoom(1);
      }
    };
    window.addEventListener("shiori:back", onBack);
    return () => window.removeEventListener("shiori:back", onBack);
  }, [panelOpen, zoom]);

  // Page width in continuous scroll. Keeps your place by holding the same share of the chapter in view.
  const stripWidth = settings.stripWidth ?? 100;
  const changeStripWidth = useCallback((next: number, hint = true) => {
    const w = Math.min(STRIP_MAX, Math.max(STRIP_MIN, Math.round(next)));
    const el = scroller.current;
    const ratio = el && el.scrollHeight ? el.scrollTop / el.scrollHeight : 0;
    updateSettings({ stripWidth: w });
    requestAnimationFrame(() => {
      const el2 = scroller.current;
      if (el2) el2.scrollTop = ratio * el2.scrollHeight;
    });
    if (hint) setWidthHint(w);
  }, []);
  useEffect(() => {
    if (widthHint === null) return;
    const t = setTimeout(() => setWidthHint(null), 1200);
    return () => clearTimeout(t);
  }, [widthHint]);

  // Keyboard: arrows, space and page keys; +/- to zoom; Esc to leave.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "SELECT" || (e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === "Escape") {
        if (panelOpen) return setPanelOpen(false);
        return zoom > 1 ? setZoom(1) : nav.back();
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "n") return goToChapter(nextChapter);
      if (k === "p") return goToChapter(prevChapter);
      if (k === "f" || e.key === "F11") {
        e.preventDefault();
        return toggleFullscreen();
      }
      // Continuous scroll: + / − change the (saved) page width; other modes zoom in and out.
      if (mode === "continuous" && zoom <= 1 && (e.key === "+" || e.key === "=" || e.key === "-")) {
        return changeStripWidth(getSettings().stripWidth + (e.key === "-" ? -STRIP_STEP : STRIP_STEP));
      }
      if (e.key === "+" || e.key === "=") return setZoom((z) => Math.min(ZOOM_MAX, +(z + 0.25).toFixed(2)));
      if (e.key === "-") return setZoom((z) => Math.max(ZOOM_MIN, +(z - 0.25).toFixed(2)));
      if (zoom > 1 && e.key.startsWith("Arrow")) return; // arrows pan while zoomed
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
  }, [mode, step, nav, zoom, panelOpen, nextChapter, prevChapter, goToChapter, changeStripWidth]);

  // Ctrl + mouse wheel zooms.
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (mode === "continuous" && zoomRef.current <= 1) {
        changeStripWidth(getSettings().stripWidth - Math.sign(e.deltaY) * STRIP_STEP);
        return;
      }
      setZoom((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, +(z - Math.sign(e.deltaY) * 0.2).toFixed(2))));
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, [mode, changeStripWidth]);

  // Page modes: one wheel notch (or a short trackpad swipe) turns exactly one page, with the
  // slide animation. Extra wheel events while a page is turning (fast spins, trackpad momentum)
  // are absorbed instead of skipping pages.
  const wheelAcc = useRef(0);
  const wheelLock = useRef(0);
  useEffect(() => {
    if (mode === "continuous") return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || zoom > 1) return; // zooming, or panning a zoomed page
      if ((e.target as HTMLElement).closest(".reader-top, .reader-bottom, .reader-panel")) return;
      e.preventDefault();
      const now = Date.now();
      if (now < wheelLock.current) {
        wheelLock.current = Math.max(wheelLock.current, now + 120);
        wheelAcc.current = 0;
        return;
      }
      wheelAcc.current += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
      if (Math.abs(wheelAcc.current) >= 40) {
        const dir = wheelAcc.current > 0 ? 1 : -1;
        wheelAcc.current = 0;
        wheelLock.current = now + 350;
        step(dir);
      }
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, [mode, zoom, step]);

  // Double-click toggles zoom, centred where you clicked.
  const zoomTarget = useRef<{ el: HTMLElement; fx: number; fy: number } | null>(null);
  const onDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
    const box = (e.target as HTMLElement).closest<HTMLElement>(".zoom-box");
    if (box) {
      const r = box.getBoundingClientRect();
      zoomTarget.current = { el: box, fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height };
    }
    setZoom((z) => (z > 1 ? 1 : settings.zoomLevel));
  };
  useLayoutEffect(() => {
    const t = zoomTarget.current;
    if (!t || zoom <= 1) return;
    zoomTarget.current = null;
    t.el.scrollLeft = t.fx * t.el.scrollWidth - t.el.clientWidth / 2;
    t.el.scrollTop = t.fy * t.el.scrollHeight - t.el.clientHeight / 2;
  }, [zoom]);

  // Drag to pan while zoomed.
  const drag = useRef<{ el: HTMLElement; x: number; y: number; left: number; top: number } | null>(null);
  const onMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (zoom <= 1 || e.button !== 0) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>(".zoom-box") ?? scroller.current;
    if (el) drag.current = { el, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
  };
  const onMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    poke(e.clientY);
    const d = drag.current;
    if (!d) return;
    d.el.scrollLeft = d.left - (e.clientX - d.x);
    d.el.scrollTop = d.top - (e.clientY - d.y);
  };
  const endDrag = () => (drag.current = null);

  // "Hidden until needed": controls appear when the mouse reaches the top or bottom edge.
  // ("Bars outside the page" keeps them visible all the time, beside the page.)
  const EDGE = 72;
  const poke = (y?: number) => {
    lastInteraction.current = Date.now();
    if (getSettings().readerControls !== "hidden" || y === undefined) return;
    const nearEdge = y < EDGE || y > window.innerHeight - EDGE;
    if (nearEdge) {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      setShowUi(true);
    } else if (!hideTimer.current) {
      hideTimer.current = setTimeout(() => {
        hideTimer.current = null;
        setShowUi(false);
      }, 900);
    }
  };
  useEffect(() => {
    setShowUi(false);
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  const changeMode = (m: ReaderMode) => {
    pendingScroll.current = pos;
    setSegments((s) => s.filter((x) => x.chapter.id === pos.chapterId));
    setZoom(1);
    setMode(m);
  };

  const onPagedClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (zoom > 1 || e.detail > 1) return; // zoomed: clicks are for panning; ignore the double-click
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    if (!settings.clickZones || (x > 0.33 && x < 0.67)) return setShowUi((s) => !s);
    const left = x <= 0.33;
    step(mode === "rtl" ? (left ? 1 : -1) : left ? -1 : 1);
  };

  const chapterOptions = useMemo(() => [...chapters].reverse(), [chapters]);
  async function toggleFullscreen() {
    try {
      const w = getCurrentWindow();
      const next = !(await w.isFullscreen());
      await w.setFullscreen(next);
      setFullscreen(next);
    } catch {
      // Running in a browser during development.
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      else await document.documentElement.requestFullscreen().catch(() => {});
      setFullscreen(!!document.fullscreenElement);
    }
  }
  // Leave fullscreen when closing the reader.
  useEffect(
    () => () => {
      try {
        getCurrentWindow()
          .setFullscreen(false)
          .catch(() => {});
      } catch {
        // Not running in the desktop app.
      }
    },
    [],
  );

  const slowLoading = useSlow(!segment && !error);
  const zoomed = zoom > 1;
  const pageStyle = zoomed ? ({ "--zoom": zoom } as React.CSSProperties) : undefined;

  return (
    <div
      className={`reader mode-${mode} controls-${settings.readerControls} bg-${settings.readerBackground} ${
        settings.readerControls === "bars" || showUi || panelOpen ? "ui-on" : "ui-off"
      } ${zoomed ? "zoomed" : ""} ${settings.nightMode ? "night" : ""}`}
      onMouseMove={onMouseMove}
      onMouseDown={onMouseDown}
      onMouseUp={endDrag}
      onMouseLeave={endDrag}
    >
      <div className="reader-top">
        <button className="icon-btn" onClick={nav.back} title="Back (Esc)" aria-label="Back">
          <Icon name="back" />
        </button>
        <div className="reader-title">
          <div className="title-line">
            {title}
            {incognito && <span className="incognito-pill">Incognito</span>}
          </div>
          <Select
            variant="plain"
            className="chapter-select"
            value={pos.chapterId}
            ariaLabel="Chapter"
            options={chapterOptions.map((c) => ({ value: c.id, label: c.name }))}
            onChange={(id) => goToChapter(chapters.find((c) => c.id === id))}
          />
        </div>
        <span className="grow" />
        {widthHint !== null && !zoomed && <span className="width-hint">Page width {widthHint}%</span>}
        {zoomed && (
          <button className="btn ghost" onClick={() => setZoom(1)} title="Reset zoom (Esc)">
            {Math.round(zoom * 100)}%
          </button>
        )}
        <button
          className={`icon-btn ${settings.nightMode ? "on" : ""}`}
          onClick={() => updateSettings({ nightMode: !settings.nightMode })}
          title="Night mode"
          aria-label="Night mode"
          aria-pressed={settings.nightMode}
        >
          <Icon name="moon" size={17} fill={settings.nightMode} />
        </button>
        <button className="icon-btn" onClick={toggleFullscreen} title="Fullscreen (F)" aria-label="Fullscreen" aria-pressed={fullscreen}>
          <Icon name={fullscreen ? "shrink" : "expand"} size={17} />
        </button>
        <button
          ref={panelButton}
          className={`icon-btn ${panelOpen ? "on" : ""}`}
          onClick={() => setPanelOpen((x) => !x)}
          title="Reader settings"
          aria-label="Reader settings"
          aria-expanded={panelOpen}
        >
          <Icon name="sliders" size={17} />
        </button>
      </div>

      <AnimatePresence>
        {panelOpen && (
          <motion.div
            ref={panelRef}
            className="reader-panel"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8, transition: { duration: 0.12 } }}
          >
            <div className="panel-label">Reading mode</div>
            <div className="panel-modes">
              {READER_MODES.map((m) => (
                <button key={m.id} className={`panel-mode ${mode === m.id ? "active" : ""}`} onClick={() => changeMode(m.id)}>
                  {m.name}
                </button>
              ))}
            </div>
            {paged && (
              <>
                <div className="panel-label">Page layout</div>
                <div className="segmented">
                  {(["single", "double"] as const).map((l) => (
                    <button key={l} className={settings.pageLayout === l ? "active" : ""} onClick={() => updateSettings({ pageLayout: l })}>
                      {l === "single" ? "Single" : "Two pages"}
                    </button>
                  ))}
                </div>
              </>
            )}
            {mode === "continuous" && (
              <>
                <div className="panel-label">
                  Page width <span className="muted">{stripWidth}%</span>
                </div>
                <div className="panel-width">
                  <button className="icon-btn" onClick={() => changeStripWidth(stripWidth - STRIP_STEP, false)} aria-label="Narrower pages" disabled={stripWidth <= STRIP_MIN}>
                    −
                  </button>
                  <input
                    type="range"
                    min={STRIP_MIN}
                    max={STRIP_MAX}
                    step={5}
                    value={stripWidth}
                    aria-label="Page width"
                    onChange={(e) => changeStripWidth(Number(e.target.value), false)}
                  />
                  <button className="icon-btn" onClick={() => changeStripWidth(stripWidth + STRIP_STEP, false)} aria-label="Wider pages" disabled={stripWidth >= STRIP_MAX}>
                    +
                  </button>
                </div>
              </>
            )}
            <div className="panel-label">Background</div>
            <div className="segmented">
              {(["black", "gray", "white"] as const).map((b) => (
                <button key={b} className={settings.readerBackground === b ? "active" : ""} onClick={() => updateSettings({ readerBackground: b })}>
                  {b[0].toUpperCase() + b.slice(1)}
                </button>
              ))}
            </div>
            <div className="panel-label">Dim</div>
            <input
              type="range"
              min={0}
              max={80}
              value={settings.extraDim ? settings.dimLevel : 0}
              aria-label="Dim"
              onChange={(e) => updateSettings({ extraDim: true, dimLevel: Number(e.target.value) })}
            />
            <div className="panel-label">Controls</div>
            <div className="segmented">
              <button className={settings.readerControls === "bars" ? "active" : ""} onClick={() => updateSettings({ readerControls: "bars" })}>
                Bars
              </button>
              <button className={settings.readerControls === "hidden" ? "active" : ""} onClick={() => updateSettings({ readerControls: "hidden" })}>
                Hidden
              </button>
            </div>
            <label className="panel-check">
              <input type="checkbox" checked={settings.clickZones} onChange={(e) => updateSettings({ clickZones: e.target.checked })} />
              Click left/right to turn pages
            </label>
            <div className="muted small panel-keys">
              Keys: ← → turn · N / P chapter · F fullscreen · + / − {mode === "continuous" ? "page width" : "zoom"} · Esc or mouse back button to
              go back
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="reader-stage">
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
          {slowLoading && <p className="muted small">Still waiting for the source… it may be slow right now.</p>}
        </div>
      )}
      {segment && total === 0 && (
        <div className="reader-center">
          <p>This chapter has no pages to show.</p>
          <p className="muted small">Some sources only link to the official site for certain chapters.</p>
          <div className="row">
            <button className="btn" onClick={nav.back}>
              Go back
            </button>
            {nextChapter && (
              <button className="btn primary" onClick={() => goToChapter(nextChapter)}>
                Next chapter
              </button>
            )}
          </div>
        </div>
      )}

      {segment && mode === "continuous" && (
        <div
          className="strip"
          ref={scroller}
          style={{ ...pageStyle, "--strip": stripWidth / 100 } as React.CSSProperties}
          onClick={(e) => e.detail === 1 && !zoomed && setShowUi((s) => !s)}
          onDoubleClick={onDoubleClick}
        >
          {segments.map((s, si) => (
            <section
              key={s.chapter.id}
              className="strip-chapter"
              // Pages still loading take this shape, so the strip doesn't jump as they arrive.
              style={pageRatio[s.chapter.id] ? ({ "--page-ratio": pageRatio[s.chapter.id] } as React.CSSProperties) : undefined}
            >
              {si > 0 && (
                <div className="chapter-divider">
                  <span>{s.chapter.name}</span>
                </div>
              )}
              {s.pages.map((p, i) => (
                <div key={p} className="strip-frame" data-ch={s.chapter.id} data-page={i}>
                  <PageImage
                    src={p}
                    index={i}
                    className="strip-page"
                    eager={s.chapter.id === pos.chapterId && i >= pos.page - 1 && i <= pos.page + 3}
                    onSize={(r) => notePageRatio(s.chapter.id, r)}
                  />
                </div>
              ))}
            </section>
          ))}
          <div ref={endSentinel} className="strip-end">
            {loadingNext ? (
              <div className="spinner" />
            ) : !nextAfter(segments[segments.length - 1]?.chapter) ? (
              <p className="muted">You're all caught up.</p>
            ) : null}
          </div>
        </div>
      )}

      {segment && mode === "eclipse" && (
        <div className={`snap ${zoomed ? "no-snap" : ""}`} ref={scroller} onDoubleClick={onDoubleClick}>
          {segment.pages.map((p, i) => (
            <div key={p} className="snap-page zoom-box" data-ch={segment.chapter.id} data-page={i} style={pageStyle}>
              <PageImage src={p} index={i} className="snap-img" eager={Math.abs(i - pos.page) < 4} />
            </div>
          ))}
          <div ref={endPanel} className="snap-end">
            {nextChapter ? (
              <div className={`next-card ${advancing ? "advancing" : ""}`}>
                <div className="muted small">Finished {current?.name}</div>
                <div className="next-name">Up next · {nextChapter.name}</div>
                <div className="next-bar">
                  <div className="next-bar-fill" style={{ transitionDuration: `${AUTO_ADVANCE_MS}ms` }} />
                </div>
                <div className="muted small">Keep scrolling to continue</div>
              </div>
            ) : (
              <div className="next-card">
                <div className="next-name">You're all caught up</div>
                <div className="muted small">This is the latest chapter.</div>
              </div>
            )}
          </div>
        </div>
      )}

      {segment && paged && total > 0 && (
        <div className="paged zoom-box" onClick={onPagedClick} onDoubleClick={onDoubleClick} style={pageStyle}>
          <div className={`spread ${mode === "rtl" ? "rtl" : ""} ${double ? "double" : ""}`}>
            {[pos.page, ...(double && pos.page + 1 < total ? [pos.page + 1] : [])].map((i) => (
              <div key={segment.pages[i]} className="paged-frame" data-ch={segment.chapter.id} data-page={i}>
                <PageImage src={segment.pages[i]} index={i} className="paged-page" eager />
              </div>
            ))}
          </div>
          {[1, 2, 3].map(
            (d) => segment.pages[pos.page + d] && <link key={d} rel="prefetch" href={serverAsset(segment.pages[pos.page + d])} />,
          )}
        </div>
      )}

      {settings.extraDim && settings.dimLevel > 0 && (
        <div className="dim-overlay" style={{ opacity: settings.dimLevel / 100 }} aria-hidden="true" />
      )}
      </div>

      {settings.readerControls === "hidden" && total > 0 && (
        <div className="hairline" aria-hidden="true">
          <div className="hairline-fill" style={{ width: `${((pos.page + 1) / total) * 100}%` }} />
        </div>
      )}

      {segment && (
        <div className="reader-bottom">
          <button
            className="chapter-btn"
            disabled={!prevChapter}
            onClick={() => goToChapter(prevChapter)}
            title={prevChapter ? `Previous: ${prevChapter.name} (P)` : "No previous chapter"}
          >
            <Icon name="skipBack" size={16} />
            <span>Prev</span>
          </button>
          <span className="page-count">
            {Math.min(pos.page + 1, total)}
            {double && pos.page + 1 < total && `–${pos.page + 2}`}
            <span className="muted"> / {total}</span>
          </span>
          {total > 1 && (
            <input
              type="range"
              className="page-slider"
              min={0}
              max={total - 1}
              value={pos.page}
              aria-label="Page"
              style={mode === "rtl" ? { direction: "rtl" } : undefined}
              onChange={(e) => jumpTo(Number(e.target.value))}
            />
          )}
          <button
            className="chapter-btn next"
            disabled={!nextChapter}
            onClick={() => goToChapter(nextChapter)}
            title={nextChapter ? `Next: ${nextChapter.name} (N)` : "This is the latest chapter"}
          >
            <span>Next</span>
            <Icon name="skipForward" size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
