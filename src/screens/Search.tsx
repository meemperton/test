import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  browseSource,
  getSourceFilters,
  listSources,
  searchSource,
  type Filter,
  type Manga,
  type Source,
} from "../api";
import type { Nav } from "../App";
import { getSettings, updateSettings, useSettings } from "../settings";
import Icon from "../components/Icon";
import MangaCard from "../components/MangaCard";
import { GridSkeleton } from "../components/Skeleton";
import FilterPanel, { countActive, toFilterChanges, type FilterValues } from "../components/FilterPanel";

type Mode = "POPULAR" | "LATEST" | "SEARCH";

/** Recent results, so going back to a search is instant instead of asking the source again. */
interface CachedResults {
  results: Manga[];
  page: number;
  hasNext: boolean;
  fellBack: string | null;
  at: number;
}
const resultCache = new Map<string, CachedResults>();
const CACHE_MS = 10 * 60 * 1000;

export default function Search({ nav, initialQuery }: { nav: Nav; initialQuery?: string }) {
  const settings = useSettings();
  const [sources, setSources] = useState<Source[] | null>(null);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [query, setQuery] = useState(initialQuery ?? "");
  const [active, setActive] = useState<{ mode: Mode; query: string; filters: FilterValues }>({
    mode: initialQuery ? "SEARCH" : "POPULAR",
    query: initialQuery ?? "",
    filters: {},
  });
  const [filters, setFilters] = useState<Filter[] | null>(null);
  const [filterValues, setFilterValues] = useState<FilterValues>({});
  const [showFilters, setShowFilters] = useState(false);
  const [results, setResults] = useState<Manga[]>([]);
  const [page, setPage] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fellBack, setFellBack] = useState<string | null>(null);
  const reqId = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    listSources()
      .then((list) => setSources(getSettings().showNsfw ? list : list.filter((src) => !src.isNsfw)))
      .catch((e: Error) => setError(e.message));
  }, []);

  // Start on the main source (or the first installed one).
  useEffect(() => {
    if (!sources || sourceId) return;
    const main = sources.find((s) => s.id === settings.mainSourceId) ?? sources[0];
    if (main) setSourceId(main.id);
  }, [sources, settings.mainSourceId, sourceId]);

  const source = sources?.find((s) => s.id === sourceId);
  const mainSource = sources?.find((s) => s.id === settings.mainSourceId);
  const backupSource = sources?.find((s) => s.id === settings.backupSourceId && s.id !== sourceId);

  // Load the source's filters (genres, sort…) when the source changes.
  useEffect(() => {
    if (!sourceId) return;
    setFilters(null);
    setFilterValues({});
    getSourceFilters(sourceId)
      .then(setFilters)
      .catch(() => setFilters([]));
  }, [sourceId]);

  // Filters only matter for searches, so browsing doesn't reload when they arrive.
  const searchFilters = active.mode === "SEARCH" ? filters : null;

  const run = useCallback(
    async (nextPage: number, reset: boolean) => {
      if (!sourceId) return;
      const id = ++reqId.current;
      const cacheKey = `${sourceId}|${active.mode}|${active.query}|${JSON.stringify(active.filters)}`;
      const cached = resultCache.get(cacheKey);
      if (reset && cached && Date.now() - cached.at < CACHE_MS) {
        setResults(cached.results);
        setPage(cached.page);
        setHasNext(cached.hasNext);
        setFellBack(cached.fellBack);
        setError(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      if (reset) setFellBack(null);
      try {
        const changes = searchFilters ? toFilterChanges(searchFilters, active.filters) : [];
        const fetchFrom = (sid: string) =>
          active.mode === "SEARCH"
            ? searchSource(sid, nextPage, active.query, sid === sourceId ? changes : [])
            : browseSource(sid, active.mode, nextPage);

        let res: { mangas: Manga[]; hasNextPage: boolean };
        let usedBackup: string | null = null;
        try {
          res = await fetchFrom(sourceId);
          if (res.mangas.length === 0 && reset && active.mode === "SEARCH" && backupSource) throw new Error("empty");
        } catch (e) {
          // Main source failed or found nothing: try the backup source.
          if (!reset || active.mode !== "SEARCH" || !backupSource) throw e;
          res = await fetchFrom(backupSource.id);
          usedBackup = backupSource.name;
          if (id === reqId.current) setFellBack(backupSource.name);
        }
        if (id !== reqId.current) return;
        setResults((old) => {
          const merged = reset ? res.mangas : [...old, ...res.mangas];
          const seen = new Set<number>();
          const list = merged.filter((m) => !seen.has(m.id) && seen.add(m.id));
          resultCache.set(cacheKey, {
            results: list,
            page: nextPage,
            hasNext: res.hasNextPage,
            fellBack: reset ? usedBackup : (resultCache.get(cacheKey)?.fellBack ?? null),
            at: Date.now(),
          });
          return list;
        });
        setPage(nextPage);
        setHasNext(res.hasNextPage);
      } catch (e) {
        if (id === reqId.current) setError((e as Error).message);
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [sourceId, active, searchFilters, backupSource],
  );

  useEffect(() => {
    setResults([]);
    run(1, true);
  }, [run]);

  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const obs = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && hasNext && !loading && !error && !fellBack) run(page + 1, false);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasNext, loading, error, page, run, fellBack]);

  const submit = () => {
    const q = query.trim();
    const hasFilters = filters ? countActive(filters, filterValues) > 0 : false;
    setActive(q || hasFilters ? { mode: "SEARCH", query: q, filters: filterValues } : { mode: "POPULAR", query: "", filters: {} });
  };

  const activeFilterCount = useMemo(() => (filters ? countActive(filters, filterValues) : 0), [filters, filterValues]);

  if (sources && sources.length === 0) {
    return (
      <div className="page">
        <h1>Search</h1>
        <div className="empty card">
          <p>No sources installed yet.</p>
          <p className="muted">Go to Settings → Sources, add a repository and install a source, or import your Eclipse backup.</p>
          <button className="btn primary" onClick={() => nav.tab("settings")}>
            Open Settings
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="search-bar">
        <Icon name="search" size={20} />
        <input
          ref={inputRef}
          className="search-input"
          placeholder={source ? `Search ${source.name}` : "Search"}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
        />
        {query && (
          <button
            className="icon-btn"
            onClick={() => {
              setQuery("");
              setActive({ mode: "POPULAR", query: "", filters: {} });
            }}
          >
            <Icon name="close" size={16} />
          </button>
        )}
        <button className={`icon-btn ${showFilters ? "on" : ""}`} onClick={() => setShowFilters((x) => !x)} title="Filters">
          <Icon name="filter" size={18} />
          {activeFilterCount > 0 && <span className="dot-count">{activeFilterCount}</span>}
        </button>
      </div>

      <div className="row source-row-picker">
        <div className="chips">
          {mainSource && (
            <button className={`chip ${sourceId === mainSource.id ? "include" : ""}`} onClick={() => setSourceId(mainSource.id)}>
              {mainSource.name} <span className="muted small">main</span>
            </button>
          )}
          {settings.backupSourceId && sources?.find((s) => s.id === settings.backupSourceId) && (
            <button
              className={`chip ${sourceId === settings.backupSourceId ? "include" : ""}`}
              onClick={() => setSourceId(settings.backupSourceId)}
            >
              {sources.find((s) => s.id === settings.backupSourceId)!.name} <span className="muted small">backup</span>
            </button>
          )}
        </div>
        <span className="grow" />
        <select className="input" value={sourceId ?? ""} onChange={(e) => setSourceId(e.target.value)}>
          {sources?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.lang})
            </option>
          ))}
        </select>
        {source && source.id !== settings.mainSourceId && (
          <button className="btn ghost" onClick={() => updateSettings({ mainSourceId: source.id })}>
            Make main
          </button>
        )}
      </div>

      {showFilters && filters && (
        <>
          <FilterPanel filters={filters} values={filterValues} onChange={setFilterValues} onReset={() => setFilterValues({})} />
          <div className="row filter-apply">
            <button
              className="btn primary"
              onClick={() => {
                submit();
                setShowFilters(false);
              }}
            >
              Apply filters
            </button>
          </div>
        </>
      )}

      {active.mode !== "SEARCH" && (
        <div className="row">
          <div className="segmented">
            <button className={active.mode === "POPULAR" ? "active" : ""} onClick={() => setActive({ mode: "POPULAR", query: "", filters: {} })}>
              Popular
            </button>
            {source?.supportsLatest && (
              <button className={active.mode === "LATEST" ? "active" : ""} onClick={() => setActive({ mode: "LATEST", query: "", filters: {} })}>
                Latest
              </button>
            )}
          </div>
        </div>
      )}
      {active.mode === "SEARCH" && (
        <p className="muted">
          {active.query ? `Results for “${active.query}”` : "Filtered results"}
          {fellBack && ` · nothing on ${source?.name}, showing ${fellBack}`}
        </p>
      )}

      {loading && results.length === 0 && <GridSkeleton count={12} />}
      <div className="grid">
        {results.map((m, i) => (
          <MangaCard key={m.id} manga={m} index={i % 24} onClick={() => nav.push({ name: "manga", mangaId: m.id })} />
        ))}
      </div>

      {error && (
        <div className="error-box">
          {error}
          <button className="btn" onClick={() => run(results.length ? page + 1 : 1, results.length === 0)}>
            Retry
          </button>
        </div>
      )}
      {!loading && !error && results.length === 0 && sourceId && <div className="empty">Nothing found.</div>}
      <div ref={sentinel} className="center">
        {loading && results.length > 0 && <div className="spinner" />}
      </div>
    </div>
  );
}
