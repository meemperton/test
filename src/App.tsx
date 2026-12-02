import { useEffect, useState } from "react";
import { initServerUrl, waitForServer } from "./api";
import { loadSettings } from "./settings";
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

export default function App() {
  const [boot, setBoot] = useState<Boot>({ state: "starting", secs: 0 });
  const [stack, setStack] = useState<Route[]>([{ name: "home" }]);
  const route = stack[stack.length - 1];

  const start = () => {
    setBoot({ state: "starting", secs: 0 });
    initServerUrl()
      .then(() => waitForServer(180_000, (secs) => setBoot({ state: "starting", secs })))
      .then(() => Promise.all([loadSettings(), loadActivity()]))
      .then(() => setBoot({ state: "ready" }))
      .catch((e: Error) => setBoot({ state: "failed", message: e.message }));
  };
  useEffect(start, []);

  const nav: Nav = {
    push: (r) => setStack((s) => [...s, r]),
    replace: (r) => setStack((s) => [...s.slice(0, -1), r]),
    back: () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)),
    tab: (t, query) => setStack([{ name: t, query }]),
  };

  // Ctrl+K jumps to search from anywhere, like a command bar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setStack([{ name: "search" }]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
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

  if (route.name === "reader") {
    return <Reader key={route.chapterId} mangaId={route.mangaId} chapterId={route.chapterId} nav={nav} />;
  }

  const tab = stack[0].name as Tab;
  return (
    <div className="shell">
      <nav className="sidebar">
        <div className="brand">
          <img src="/icon.png" alt="" />
          <span>Shiori</span>
        </div>
        {TABS.map((t) => (
          <button key={t.id} className={`tab ${tab === t.id ? "active" : ""}`} onClick={() => nav.tab(t.id)}>
            <Icon name={t.icon} />
            <span>{t.label}</span>
            {t.id === "search" && <kbd>Ctrl K</kbd>}
          </button>
        ))}
      </nav>
      <main className="panel">
        <div className="panel-scroll" key={stack.length + route.name}>
          {route.name === "home" && <Home nav={nav} />}
          {route.name === "search" && <Search nav={nav} initialQuery={route.query} />}
          {route.name === "library" && <Library nav={nav} />}
          {route.name === "history" && <History nav={nav} />}
          {route.name === "settings" && <Settings />}
          {route.name === "manga" && <MangaView mangaId={route.mangaId} nav={nav} />}
        </div>
      </main>
    </div>
  );
}
