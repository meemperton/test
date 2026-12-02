import { useCallback, useEffect, useRef, useState } from "react";
import { browseSource, type BrowseMode, type Manga, type Source } from "../api";
import type { Nav } from "../App";
import MangaCard from "../components/MangaCard";

export default function SourceView({ source, nav }: { source: Source; nav: Nav }) {
  const [mode, setMode] = useState<BrowseMode>("POPULAR");
  const [query, setQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [mangas, setMangas] = useState<Manga[]>([]);
  const [page, setPage] = useState(0);
  const [hasNext, setHasNext] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(
    async (nextPage: number, reset: boolean) => {
      const id = ++requestId.current;
      setLoading(true);
      setError(null);
      try {
        const res = await browseSource(source.id, mode, nextPage, activeQuery);
        if (id !== requestId.current) return; // a newer request replaced this one
        setMangas((old) => {
          const merged = reset ? res.mangas : [...old, ...res.mangas];
          const seen = new Set<number>();
          return merged.filter((m) => !seen.has(m.id) && seen.add(m.id));
        });
        setPage(nextPage);
        setHasNext(res.hasNextPage);
      } catch (e) {
        if (id === requestId.current) setError((e as Error).message);
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [source.id, mode, activeQuery],
  );

  useEffect(() => {
    setMangas([]);
    setHasNext(true);
    load(1, true);
  }, [load]);

  // Loads the next page when the bottom of the grid scrolls into view.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const obs = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && hasNext && !loading && !error && mangas.length > 0) load(page + 1, false);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasNext, loading, error, page, load, mangas.length]);

  const submitSearch = () => {
    const q = query.trim();
    if (q) {
      setActiveQuery(q);
      setMode("SEARCH");
    } else {
      setActiveQuery("");
      setMode("POPULAR");
    }
  };

  return (
    <div className="page">
      <header className="page-header">
        <button className="btn ghost" onClick={nav.back}>
          ‹ Back
        </button>
        <h1 className="grow">{source.name}</h1>
      </header>

      <div className="row filters">
        <div className="segmented">
          <button
            className={mode === "POPULAR" ? "active" : ""}
            onClick={() => {
              setActiveQuery("");
              setMode("POPULAR");
            }}
          >
            Popular
          </button>
          {source.supportsLatest && (
            <button
              className={mode === "LATEST" ? "active" : ""}
              onClick={() => {
                setActiveQuery("");
                setMode("LATEST");
              }}
            >
              Latest
            </button>
          )}
        </div>
        <input
          className="input grow"
          placeholder={`Search ${source.name}`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submitSearch()}
        />
        <button className="btn primary" onClick={submitSearch}>
          Search
        </button>
      </div>

      {mode === "SEARCH" && <p className="muted">Results for “{activeQuery}”</p>}

      <div className="grid">
        {mangas.map((m) => (
          <MangaCard key={m.id} manga={m} onClick={() => nav.push({ name: "manga", mangaId: m.id })} />
        ))}
      </div>

      {error && (
        <div className="error-box">
          {error}
          <button className="btn" onClick={() => load(mangas.length ? page + 1 : 1, mangas.length === 0)}>
            Retry
          </button>
        </div>
      )}
      {!loading && !error && mangas.length === 0 && <div className="empty">Nothing found.</div>}
      <div ref={sentinel} className="center">
        {loading && <div className="spinner" />}
      </div>
    </div>
  );
}
