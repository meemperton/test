import { useEffect, useMemo, useState } from "react";
import {
  getCategories,
  getLibrary,
  getLibraryUpdateProgress,
  startLibraryUpdate,
  type Category,
  type LibraryManga,
  type LibraryUpdateProgress,
} from "../api";
import type { Nav } from "../App";
import MangaCard from "../components/MangaCard";
import Icon from "../components/Icon";
import { GridSkeleton } from "../components/Skeleton";
import { CategoryManager } from "../components/Categories";
import Select from "../components/Select";

type Sort = "recent" | "title" | "unread";

export default function Library({ nav }: { nav: Nav }) {
  const [items, setItems] = useState<LibraryManga[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [category, setCategory] = useState<number | "all">("all");
  const [sort, setSort] = useState<Sort>("recent");
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [update, setUpdate] = useState<LibraryUpdateProgress | null>(null);
  const [managing, setManaging] = useState(false);

  const load = () =>
    Promise.all([getLibrary(), getCategories()])
      .then(([lib, cats]) => {
        setItems(lib);
        setCategories(cats);
      })
      .catch((e: Error) => setError(e.message));
  useEffect(() => {
    load();
    // Pick up an update that's already running (e.g. started before you switched tabs).
    getLibraryUpdateProgress()
      .then((p) => p.running && setUpdate(p))
      .catch(() => {});
  }, []);

  // While checking for new chapters, poll progress and refresh unread counts at the end.
  useEffect(() => {
    if (!update?.running) return;
    const t = setInterval(async () => {
      const p = await getLibraryUpdateProgress().catch(() => null);
      if (!p) return;
      setUpdate(p);
      if (!p.running) load();
    }, 1500);
    return () => clearInterval(t);
  }, [update?.running]);

  const checkForChapters = async () => {
    setError(null);
    try {
      await startLibraryUpdate();
      setUpdate({ running: true, total: 0, finished: 0 });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = (items ?? [])
      .filter((m) => category === "all" || m.categoryIds.includes(category))
      .filter((m) => !q || m.title.toLowerCase().includes(q));
    const by: Record<Sort, (a: LibraryManga, b: LibraryManga) => number> = {
      recent: (a, b) => b.lastReadAt - a.lastReadAt,
      title: (a, b) => a.title.localeCompare(b.title),
      unread: (a, b) => b.unreadCount - a.unreadCount,
    };
    return list.sort(by[sort]);
  }, [items, category, sort, filter]);

  return (
    <div className="page">
      <header className="page-header">
        <h1>Library</h1>
        <div className="mini-search">
          <Icon name="search" size={15} />
          <input placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <button className="icon-btn" onClick={checkForChapters} disabled={!!update?.running} title="Check for new chapters" aria-label="Check for new chapters">
          <span className={update?.running ? "spin" : ""}>
            <Icon name="refresh" size={17} />
          </span>
        </button>
        <Select<Sort>
          value={sort}
          onChange={setSort}
          ariaLabel="Sort by"
          options={[
            { value: "recent", label: "Recently read" },
            { value: "title", label: "Title" },
            { value: "unread", label: "Most unread" },
          ]}
        />
      </header>

      <div className="chips tabs-row">
        <button className={`chip ${category === "all" ? "include" : ""}`} onClick={() => setCategory("all")}>
          All <span className="muted small">{items?.length ?? 0}</span>
        </button>
        {categories.map((c) => (
          <button key={c.id} className={`chip ${category === c.id ? "include" : ""}`} onClick={() => setCategory(c.id)}>
            {c.name} <span className="muted small">{items?.filter((m) => m.categoryIds.includes(c.id)).length ?? 0}</span>
          </button>
        ))}
        <button className="chip edit-chip" onClick={() => setManaging(true)} title="Create, rename or delete categories">
          <Icon name="folder" size={14} /> {categories.length ? "Edit" : "Add category"}
        </button>
      </div>
      {managing && (
        <CategoryManager
          onClose={() => setManaging(false)}
          onChanged={() => {
            load();
            if (category !== "all") setCategory("all");
          }}
        />
      )}

      {update?.running && (
        <div className="update-bar">
          <span>Checking for new chapters{update.total ? ` · ${update.finished} of ${update.total}` : "…"}</span>
          <div className="update-track">
            <div className="update-fill" style={{ width: `${update.total ? (update.finished / update.total) * 100 : 5}%` }} />
          </div>
        </div>
      )}
      {error && <div className="error-box">{error}</div>}
      {items === null && !error && <GridSkeleton count={12} />}
      {items?.length === 0 && (
        <div className="empty card">
          <p>Your library is empty.</p>
          <p className="muted">Tap the heart on any series to add it, or import your Eclipse backup in Settings.</p>
        </div>
      )}

      <div className="grid">
        {visible.map((m, i) => (
          <MangaCard
            key={m.id}
            manga={m}
            badge={m.unreadCount || undefined}
            showLibrary={false}
            index={i}
            onClick={() => nav.push({ name: "manga", mangaId: m.id })}
          />
        ))}
      </div>
    </div>
  );
}
