import { useEffect, useMemo, useState } from "react";
import { getCategories, getLibrary, type Category, type LibraryManga } from "../api";
import type { Nav } from "../App";
import MangaCard from "../components/MangaCard";
import Icon from "../components/Icon";
import { GridSkeleton } from "../components/Skeleton";

type Sort = "recent" | "title" | "unread";

export default function Library({ nav }: { nav: Nav }) {
  const [items, setItems] = useState<LibraryManga[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [category, setCategory] = useState<number | "all">("all");
  const [sort, setSort] = useState<Sort>("recent");
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([getLibrary(), getCategories()])
      .then(([lib, cats]) => {
        setItems(lib);
        setCategories(cats);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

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
        <select className="input" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="recent">Recently read</option>
          <option value="title">Title</option>
          <option value="unread">Most unread</option>
        </select>
      </header>

      {categories.length > 0 && (
        <div className="chips tabs-row">
          <button className={`chip ${category === "all" ? "include" : ""}`} onClick={() => setCategory("all")}>
            All <span className="muted small">{items?.length ?? 0}</span>
          </button>
          {categories.map((c) => (
            <button key={c.id} className={`chip ${category === c.id ? "include" : ""}`} onClick={() => setCategory(c.id)}>
              {c.name} <span className="muted small">{items?.filter((m) => m.categoryIds.includes(c.id)).length ?? 0}</span>
            </button>
          ))}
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
