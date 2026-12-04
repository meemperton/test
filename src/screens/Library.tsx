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
import ContextMenu, { type MenuItem } from "../components/ContextMenu";
import MigrateDialog from "../components/MigrateDialog";
import { confirmDialog } from "../components/Confirm";
import { setInLibrary } from "../api";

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
  const [source, setSource] = useState<string>("all");
  const [menu, setMenu] = useState<{ x: number; y: number; manga: LibraryManga } | null>(null);
  const [migrating, setMigrating] = useState<LibraryManga[] | null>(null);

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
      .filter((m) => source === "all" || m.sourceId === source)
      .filter((m) => !q || m.title.toLowerCase().includes(q));
    const by: Record<Sort, (a: LibraryManga, b: LibraryManga) => number> = {
      recent: (a, b) => b.lastReadAt - a.lastReadAt,
      title: (a, b) => a.title.localeCompare(b.title),
      unread: (a, b) => b.unreadCount - a.unreadCount,
    };
    return list.sort(by[sort]);
  }, [items, category, sort, filter, source]);

  // The sources your library reads from, with how many series each (for the source filter).
  const sources = useMemo(() => {
    const by = new Map<string, { id: string; name: string; count: number }>();
    for (const m of items ?? []) {
      const id = m.sourceId ?? "";
      const e = by.get(id) ?? { id, name: m.sourceName, count: 0 };
      e.count++;
      by.set(id, e);
    }
    return [...by.values()].sort((a, b) => b.count - a.count);
  }, [items]);

  const openMenu = (e: React.MouseEvent, manga: LibraryManga) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, manga });
  };
  const menuItems = (m: LibraryManga): MenuItem[] => [
    { label: "Open", icon: "forward", onSelect: () => nav.push({ name: "manga", mangaId: m.id }) },
    { label: "Switch source…", icon: "swap", onSelect: () => setMigrating([m]) },
    {
      label: "Remove from library",
      icon: "trash",
      danger: true,
      onSelect: async () => {
        if (!(await confirmDialog(`Remove “${m.title}” from your library? Your progress is kept.`, { confirmLabel: "Remove", danger: true })))
          return;
        await setInLibrary(m.id, false).catch((e: Error) => setError(e.message));
        load();
      },
    },
  ];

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
        {sources.length > 1 && (
          <Select
            value={source}
            onChange={setSource}
            ariaLabel="Source"
            options={[{ value: "all", label: "All sources" }, ...sources.map((s) => ({ value: s.id, label: s.name, hint: String(s.count) }))]}
          />
        )}
        <button
          className="icon-btn"
          onClick={() => setMigrating(visible)}
          disabled={!visible.length}
          title="Switch the series shown here to another source"
          aria-label="Switch source"
        >
          <Icon name="swap" size={17} />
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

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.manga)} onClose={() => setMenu(null)} />}
      {migrating && (
        <MigrateDialog
          items={migrating.map((m) => ({ id: m.id, title: m.title, sourceId: m.sourceId ?? "", sourceName: m.sourceName, thumbnailUrl: m.thumbnailUrl }))}
          onClose={() => setMigrating(null)}
          onDone={() => load()}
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
            subtitle={m.sourceName}
            onContextMenu={(e) => openMenu(e, m)}
            onClick={() => nav.push({ name: "manga", mangaId: m.id })}
          />
        ))}
      </div>
    </div>
  );
}
