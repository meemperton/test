import { useEffect, useState } from "react";
import { AnimatePresence, LayoutGroup, MotionConfig, motion } from "motion/react";
import { initServerUrl, waitForServer } from "./api";
import { getSettings, loadSettings, updateSettings, useSettings } from "./settings";
import { checkUpdates, useUpdateCount } from "./updates";
import { applyTheme, themeById } from "./theme";
import Backdrop from "./components/Backdrop";
import { loadActivity } from "./activity";
import Icon from "./components/Icon";
import Home from "./screens/Home";
import Search from "./screens/Search";
import Library from "./screens/Library";
import History from "./screens/History";
import Settings from "./screens/Settings";
import MangaView from "./screens/MangaView";
import Reader from "./screens/Reader";

type Tab = "home" | "search" | "library" | "history" | "settings";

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
  { id: "history", label: "History", icon: "history" },
  { id: "settings", label: "Settings", icon: "settings" },
];

type Boot = { state: "starting"; secs: number } | { state: "ready" } | { state: "failed"; message: string };

// Show the last theme straight away, before the engine (which stores settings) is up.
const CACHED_THEME = "shiori.theme";
try {
  applyTheme(themeById(localStorage.getItem(CACHED_THEME) ?? undefined));
} catch {
  applyTheme(themeById(undefined));
}

/** Gentle spring used across the app. */
export const spring = { type: "spring", stiffness: 380, damping: 32 } as const;

export default function App() {
  const [boot, setBoot] = useState<Boot>({ state: "starting", secs: 0 });
  const [stack, setStack] = useState<Route[]>([{ name: "home" }]);
  const route = stack[stack.length - 1];
  const settings = useSettings();
  const updateCount = useUpdateCount();

  // Sidebar: full, or collapsed to a slim icon rail that expands over the page when you click
  // its button. Narrow windows (e.g. a third of the screen) always use the rail.
  const narrow = useNarrow();
  const collapsed = settings.sidebarAutoHide || narrow;
  const [expanded, setExpanded] = useState(false);
  const showLabels = !collapsed || expanded;

  // Esc closes the expanded sidebar.
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setExpanded(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  useEffect(() => {
    applyTheme(themeById(settings.theme));
    try {
      localStorage.setItem(CACHED_THEME, settings.theme);
    } catch {
      /* fine: the theme just won't show before the engine starts */
    }
  }, [settings.theme]);

  const start = () => {
    setBoot({ state: "starting", secs: 0 });
    initServerUrl()
      .then(() => waitForServer(180_000, (secs) => setBoot({ state: "starting", secs })))
      .then(() => Promise.all([loadSettings(), loadActivity()]))
      .then(() => {
        setBoot({ state: "ready" });
        // Look for source updates in the background, like Eclipse does on launch.
        if (getSettings().checkUpdatesOnLaunch) checkUpdates();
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
        // In narrow windows the rail is always used, so Ctrl+S just opens/closes the full sidebar.
        if (window.matchMedia(NARROW_QUERY).matches) setExpanded((x) => !x);
        else {
          updateSettings({ sidebarAutoHide: !getSettings().sidebarAutoHide });
          setExpanded(false);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (boot.state !== "ready") {
    return (
      <>
      <Backdrop />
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
      </>
    );
  }

  if (route.name === "reader") {
    return <Reader key={route.chapterId} mangaId={route.mangaId} chapterId={route.chapterId} nav={nav} />;
  }

  const tab = stack[0].name as Tab;
  return (
    <MotionConfig reducedMotion="user" transition={spring}>
      <Backdrop />
      <div className={`shell ${collapsed ? "has-rail" : ""}`}>
        {collapsed && expanded && <div className="scrim" onClick={() => setExpanded(false)} aria-hidden="true" />}
        <motion.nav
          className={`sidebar ${collapsed ? "rail" : ""} ${showLabels ? "labels" : ""} ${collapsed && expanded ? "expanded" : ""}`}
          aria-label="Main"
          initial={false}
          animate={{ width: showLabels ? 216 : 60 }}
          transition={{ type: "spring", stiffness: 420, damping: 40 }}
        >
          <div className="brand">
            {showLabels ? (
              <>
                <img src="/icon.png" alt="" />
                <span>Shiori</span>
                <button
                  className="icon-btn pin-btn"
                  onClick={() => {
                    if (collapsed) setExpanded(false);
                    else updateSettings({ sidebarAutoHide: true });
                  }}
                  title="Collapse sidebar (Ctrl+S)"
                  aria-label="Collapse sidebar"
                >
                  <Icon name="sidebar" size={16} />
                </button>
              </>
            ) : (
              <button className="icon-btn rail-expand" onClick={() => setExpanded(true)} title="Expand sidebar (Ctrl+S)" aria-label="Expand sidebar">
                <Icon name="sidebar" size={18} />
              </button>
            )}
          </div>
          <LayoutGroup id="sidebar">
            {TABS.map((t) => (
              <button
                key={t.id}
                className={`tab ${tab === t.id ? "active" : ""}`}
                onClick={() => {
                  nav.tab(t.id);
                  setExpanded(false);
                }}
                aria-current={tab === t.id ? "page" : undefined}
                aria-label={t.label}
                title={showLabels ? undefined : t.label}
              >
                {tab === t.id && <motion.span layoutId="tab-highlight" className="tab-highlight" />}
                <Icon name={t.icon} />
                <span className="tab-label">{t.label}</span>
                {t.id === "search" && <kbd>Ctrl K</kbd>}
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
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              className="panel-scroll"
              key={`${stack.length}-${route.name}-${"mangaId" in route ? route.mangaId : ""}`}
              initial={{ opacity: 0, y: 10, filter: "blur(4px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -6, filter: "blur(4px)", transition: { duration: 0.12 } }}
              transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            >
              {route.name === "home" && <Home nav={nav} />}
              {route.name === "search" && <Search nav={nav} initialQuery={route.query} />}
              {route.name === "library" && <Library nav={nav} />}
              {route.name === "history" && <History nav={nav} />}
              {route.name === "settings" && <Settings />}
              {route.name === "manga" && <MangaView mangaId={route.mangaId} nav={nav} />}
            </motion.div>
          </AnimatePresence>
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
