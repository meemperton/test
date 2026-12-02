import { useEffect, useMemo, useState } from "react";
import { listSources, serverAsset, type Source } from "../api";
import type { Nav } from "../App";
import { langName } from "../lang";

export default function Browse({ nav }: { nav: Nav }) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listSources()
      .then(setSources)
      .catch((e: Error) => setError(e.message));
  }, []);

  const byLang = useMemo(() => {
    const groups = new Map<string, Source[]>();
    for (const s of sources ?? []) {
      if (!groups.has(s.lang)) groups.set(s.lang, []);
      groups.get(s.lang)!.push(s);
    }
    return [...groups.entries()].sort(([a], [b]) => langName(a).localeCompare(langName(b)));
  }, [sources]);

  return (
    <div className="page">
      <header className="page-header">
        <h1>Browse</h1>
      </header>
      {error && <div className="error-box">{error}</div>}
      {sources === null && !error ? (
        <div className="center">
          <div className="spinner" />
        </div>
      ) : sources?.length === 0 ? (
        <div className="empty">
          No sources installed yet. Open <b>Extensions</b>, add a repository and install a source.
        </div>
      ) : (
        byLang.map(([lang, list]) => (
          <section key={lang}>
            <h2>{langName(lang)}</h2>
            {list
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((s) => (
                <button className="source-row" key={s.id} onClick={() => nav.push({ name: "source", source: s })}>
                  <img className="ext-icon" src={serverAsset(s.iconUrl)} alt="" loading="lazy" />
                  <span className="grow">{s.name}</span>
                  {s.isNsfw && <span className="badge red">18+</span>}
                  <span className="muted">›</span>
                </button>
              ))}
          </section>
        ))
      )}
    </div>
  );
}
