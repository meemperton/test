import { useEffect, useState } from "react";
import { initServerUrl, waitForServer, type Source } from "./api";
import Extensions from "./screens/Extensions";
import Browse from "./screens/Browse";
import SourceView from "./screens/SourceView";
import MangaView from "./screens/MangaView";
import Reader from "./screens/Reader";

/** Every screen the app can show. The app keeps a stack so Back always works. */
export type Route =
  | { name: "browse" }
  | { name: "extensions" }
  | { name: "source"; source: Source }
  | { name: "manga"; mangaId: number }
  | { name: "reader"; mangaId: number; chapterId: number };

export interface Nav {
  push: (r: Route) => void;
  replace: (r: Route) => void;
  back: () => void;
}

type Boot = { state: "starting"; secs: number } | { state: "ready" } | { state: "failed"; message: string };

export default function App() {
  const [boot, setBoot] = useState<Boot>({ state: "starting", secs: 0 });
  const [stack, setStack] = useState<Route[]>([{ name: "browse" }]);
  const route = stack[stack.length - 1];

  const start = () => {
    setBoot({ state: "starting", secs: 0 });
    initServerUrl()
      .then(() => waitForServer(180_000, (secs) => setBoot({ state: "starting", secs })))
      .then(() => setBoot({ state: "ready" }))
      .catch((e: Error) => setBoot({ state: "failed", message: e.message }));
  };
  useEffect(start, []);

  const nav: Nav = {
    push: (r) => setStack((s) => [...s, r]),
    replace: (r) => setStack((s) => [...s.slice(0, -1), r]),
    back: () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)),
  };
  const goTab = (r: Route) => setStack([r]);

  if (boot.state !== "ready") {
    return (
      <div className="boot">
        <div className="boot-logo">MangaDesk</div>
        {boot.state === "starting" ? (
          <>
            <div className="spinner" />
            <p>Starting the manga engine…{boot.secs > 5 && ` (${boot.secs}s)`}</p>
            {boot.secs > 20 && <p className="muted">The first start can take a minute while it sets itself up.</p>}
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

  const tab = stack[0].name;
  return (
    <div className="shell">
      <nav className="sidebar">
        <div className="brand">MangaDesk</div>
        <button className={`tab ${tab === "browse" ? "active" : ""}`} onClick={() => goTab({ name: "browse" })}>
          <span className="tab-icon">🧭</span> Browse
        </button>
        <button
          className={`tab ${tab === "extensions" ? "active" : ""}`}
          onClick={() => goTab({ name: "extensions" })}
        >
          <span className="tab-icon">🧩</span> Extensions
        </button>
      </nav>
      <main className="content">
        {route.name === "browse" && <Browse nav={nav} />}
        {route.name === "extensions" && <Extensions />}
        {route.name === "source" && <SourceView key={route.source.id} source={route.source} nav={nav} />}
        {route.name === "manga" && <MangaView key={route.mangaId} mangaId={route.mangaId} nav={nav} />}
      </main>
    </div>
  );
}
