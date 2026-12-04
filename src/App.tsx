import { useEffect, useState } from "react";
import { LayoutGroup, MotionConfig, motion } from "motion/react";
import { flushPendingProgress, initServerUrl, onEngineStatus, waitForServer } from "./api";
import { getSettings, loadSettings, updateSettings, useSettings } from "./settings";
import { checkUpdates, useUpdateCount } from "./updates";
import { refreshBadge, startChapterSchedule, useChapterCheck } from "./newChapters";
import ErrorBoundary from "./components/ErrorBoundary";
import EngineBanner from "./components/EngineBanner";
import UpdateBanner from "./components/UpdateBanner";
import { loadActivity } from "./activity";
import Icon from "./components/Icon";
import Home from "./screens/Home";
import Search from "./screens/Search";
import Library from "./screens/Library";
import History from "./screens/History";
import Updates from "./screens/Updates";
import Settings from "./screens/Settings";
import MangaView from "./screens/MangaView";
import Reader from "./screens/Reader";
import Setup from "./screens/Setup";

type Tab = "home" | "search" | "library" | "updates" | "history" | "settings";

/** Every screen the app can show. Each tab keeps its own stack so Back always works. */
export type Route =
  | { name: Tab; query?: string }
  | { name: "manga"; mangaId: number }
  | { name: "reader"; mangaId: number; chapterId: number };

export interface Nav {
  push: (r: Route) => void;
  replace: (r: Route) => void;
  back: () => void;
  tab: (t: Tab, query?: string) => void;
}

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "home", label: "Home", icon: "home" },
  { id: "search", label: "Search", icon: "search" },
  { id: "library", label: "Library", icon: "library" },
  { id: "updates", label: "Updates", icon: "bell" },
  { id: "history", label: "History", icon: "history" },
  { id: "settings", label: "Settings", icon: "settings" },
];

type Boot = { state: "starting"; secs: number } | { state: "ready" } | { state: "failed"; message: string };

/** Gentle spring used across the app. */
export const spring = { type: "spring", stiffness: 380, damping: 32 } as const;

export default function App() {
  const [boot, setBoot] = useState<Boot>({ state: "starting", secs: 0 });
  const [stack, setStack] = useState<Route[]>([{ name: "home" }]);
  const route = stack[stack.length - 1];
  const settings = useSettings();
  const updateCount = useUpdateCount();
  const { badge: newChapters } = useChapterCheck();

  // When the engine comes back after being unreachable, reload the current screen so it doesn't
  // keep showing the old error.
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(
    () =>
      onEngineStatus((up) => {
        if (up) setReloadKey((k) => k + 1);
      }),
    [],
  );

  // Sidebar: full, or a slim icon rail. It never covers the page: the full sidebar always takes
  // its own space, so narrow windows (e.g. a third of the screen) only get the rail.
  const narrow = useNarrow();
  const collapsed = settings.sidebarAutoHide || narrow;


  const start = () => {
    setBoot({ state: "starting", secs: 0 });
    initServerUrl()
      .then(() => waitForServer(180_000, (secs) => setBoot({ state: "starting", secs })))
      .then(() => Promise.all([loadSettings(), loadActivity()]))
      .then(() => {
        setBoot({ state: "ready" });
        // Send any reading progress that couldn't be saved last time.
        flushPendingProgress();
        // Look for source updates in the background, like Eclipse does on launch.
        if (getSettings().checkUpdatesOnLaunch) checkUpdates();
        // Check the library for new chapters now and then (Updates tab).
        startChapterSchedule();
      })
      .catch((e: Error) => setBoot({ state: "failed", message: e.message }));
  };
  useEffect(start, []);

  const nav: Nav = {
    push: (r) => setStack((s) => [...s, r]),
    replace: (r) => setStack((s) => [...s.slice(0, -1), r]),
    back: () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)),
    tab: (t, query) => setStack([{ name: t, query }]),
  };

  // After reading, chapters you finished drop out of the Updates badge.
  const routeName = route.name;
  useEffect(() => {
    if (boot.state === "ready" && routeName !== "reader") refreshBadge();
  }, [routeName === "reader"]);

  // Ctrl+K jumps to search from anywhere, like a command bar; Ctrl+S hides/pins the sidebar, like Arc.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        setStack([{ name: "search" }]);
      } else if (key === "s") {
        e.preventDefault();
        // Narrow windows have no room for the full sidebar, so Ctrl+S only applies when wide.
        if (!window.matchMedia(NARROW_QUERY).matches) updateSettings({ sidebarAutoHide: !getSettings().sidebarAutoHide });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The mouse's back button goes back. Screens with something open (like the reader's settings
  // panel) can handle it first by cancelling the "shiori:back" event.
  useEffect(() => {
    const isBack = (e: MouseEvent) => e.button === 3;
    const onDown = (e: MouseEvent) => {
      if (isBack(e)) e.preventDefault(); // stop the web view's own history navigation
    };
    const onUp = (e: MouseEvent) => {
      if (!isBack(e)) return;
      e.preventDefault();
      const ev = new Event("shiori:back", { cancelable: true });
      if (window.dispatchEvent(ev)) setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  if (boot.state !== "ready") {
    return (
      <div className="boot">
        <img className="boot-icon" src="/icon.png" alt="" />
        <div className="boot-name">Shiori</div>
        {boot.state === "starting" ? (
          <>
            <div className="spinner" />
            <p className="muted">Getting things ready…{boot.secs > 5 && ` ${boot.secs}s`}</p>
            {boot.secs > 20 && <p className="muted small">The very first start takes a minute or two.</p>}
          </>
        ) : (
          <>
            <p className="error">{boot.message}</p>
            <button className="btn primary" onClick={start}>
              Try again
            </button>
          </>
        )}
      </div>
    );
  }

  // First launch: walk through setup before showing the app.
  if (!settings.setupDone) {
    return <Setup onDone={() => setStack([{ name: "home" }])} />;
  }

  if (route.name === "reader") {
    return (
      <ErrorBoundary onReset={nav.back} resetKey={`reader-${route.chapterId}`}>
        <Reader key={route.chapterId} mangaId={route.mangaId} chapterId={route.chapterId} nav={nav} />
      </ErrorBoundary>
    );
  }

  const tab = stack[0].name as Tab;
  return (
    <MotionConfig reducedMotion="user" transition={spring}>
      <div className="shell">
        <motion.nav
          className={`sidebar ${collapsed ? "" : "labels"}`}
          aria-label="Main"
          initial={false}
          animate={{ width: collapsed ? 60 : 216 }}
          transition={{ type: "spring", stiffness: 420, damping: 40 }}
        >
          <div className="brand">
            {!collapsed ? (
              <>
                <img src="/icon.png" alt="" />
                <span>Shiori</span>
                <button
                  className="icon-btn pin-btn"
                  onClick={() => updateSettings({ sidebarAutoHide: true })}
                  title="Compact sidebar (Ctrl+S)"
                  aria-label="Compact sidebar"
                >
                  <Icon name="sidebar" size={16} />
                </button>
              </>
            ) : narrow ? (
              <img src="/icon.png" alt="Shiori" className="rail-logo" />
            ) : (
              <button
                className="icon-btn rail-expand"
                onClick={() => updateSettings({ sidebarAutoHide: false })}
                title="Full sidebar (Ctrl+S)"
                aria-label="Full sidebar"
              >
                <Icon name="sidebar" size={18} />
              </button>
            )}
          </div>
          <LayoutGroup id="sidebar">
            {TABS.map((t) => (
              <button
                key={t.id}
                className={`tab ${tab === t.id ? "active" : ""}`}
                onClick={() => nav.tab(t.id)}
                aria-current={tab === t.id ? "page" : undefined}
                aria-label={t.label}
                title={collapsed ? t.label : undefined}
              >
                {tab === t.id && <motion.span layoutId="tab-highlight" className="tab-highlight" />}
                <Icon name={t.icon} />
                <span className="tab-label">{t.label}</span>
                {t.id === "updates" && newChapters > 0 && tab !== "updates" && (
                  <span className="tab-badge" title={`${newChapters} new chapters`}>
                    {newChapters > 99 ? "99+" : newChapters}
                  </span>
                )}
                {t.id === "settings" && updateCount > 0 && (
                  <span className="tab-badge" title={`${updateCount} source updates`}>
                    {updateCount}
                  </span>
                )}
              </button>
            ))}
          </LayoutGroup>
          <span className="grow" />
          <button
            className={`incognito-toggle ${settings.incognito ? "on" : ""}`}
            onClick={() => updateSettings({ incognito: !settings.incognito })}
            aria-pressed={settings.incognito}
            aria-label="Incognito"
            title="Incognito: read without saving history, progress or streak"
          >
            <Icon name="incognito" size={17} />
            <span className="tab-label">{settings.incognito ? "Incognito on" : "Incognito"}</span>
          </button>
        </motion.nav>
        <main className="panel">
          <EngineBanner onRecovered={() => setStack((s) => [...s])} />
          <UpdateBanner />
          <motion.div
            className="panel-scroll"
            key={`${stack.length}-${route.name}-${"mangaId" in route ? route.mangaId : ""}-${reloadKey}`}
            // The old page goes away at once and the new one fades in quickly, so two pages are
            // never on screen together (that showed as a ghosted overlap).
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.14, ease: "easeOut" }}
          >
            <ErrorBoundary onReset={() => nav.tab("home")} resetKey={`${stack.length}-${route.name}`}>
            {route.name === "home" && <Home nav={nav} />}
            {route.name === "search" && <Search nav={nav} initialQuery={route.query} />}
            {route.name === "library" && <Library nav={nav} />}
            {route.name === "updates" && <Updates nav={nav} />}
            {route.name === "history" && <History nav={nav} />}
            {route.name === "settings" && <Settings />}
            {route.name === "manga" && <MangaView mangaId={route.mangaId} nav={nav} />}
            </ErrorBoundary>
          </motion.div>
        </main>
      </div>
    </MotionConfig>
  );
}

const NARROW_QUERY = "(max-width: 820px)";

/** True when the window is narrow (e.g. snapped to a third of the screen). */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW_QUERY).matches);
  useEffect(() => {
    const m = window.matchMedia(NARROW_QUERY);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}
