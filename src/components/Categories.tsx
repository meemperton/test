import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  createCategory,
  deleteCategory,
  getCategories,
  getMangaCategoryIds,
  moveCategory,
  renameCategory,
  setInLibrary,
  setMangaCategories,
  type Category,
} from "../api";
import Icon from "./Icon";
import { confirmDialog } from "./Confirm";

/** A centred dialog over a dimmed background. Esc or clicking outside closes it. */
export function Dialog({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="dialog-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <motion.div
        className={`dialog ${wide ? "wide" : ""}`}
        role="dialog"
        aria-label={title}
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
      >
        <div className="dialog-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" size={16} />
          </button>
        </div>
        {children}
      </motion.div>
    </div>
  );
}

/** Create, rename, reorder and delete library categories. */
export function CategoryManager({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [cats, setCats] = useState<Category[] | null>(null);
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = () =>
    getCategories()
      .then(setCats)
      .catch((e: Error) => setError(e.message));
  useEffect(() => {
    reload();
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
      await reload();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const add = () => {
    const name = newName.trim();
    if (!name) return;
    if (cats?.some((c) => c.name.toLowerCase() === name.toLowerCase())) return setError(`“${name}” already exists.`);
    setNewName("");
    run(() => createCategory(name));
  };

  return (
    <Dialog title="Categories" onClose={onClose}>
      <div className="row">
        <input
          className="input grow"
          placeholder="New category"
          value={newName}
          autoFocus
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        <button className="btn primary" onClick={add} disabled={!newName.trim()}>
          Add
        </button>
      </div>
      {error && <div className="error-box">{error}</div>}
      <div className="cat-list">
        {cats?.length === 0 && <p className="muted small">No categories yet.</p>}
        <AnimatePresence initial={false}>
          {cats?.map((c, i) => (
            <motion.div key={c.id} layout className="cat-row" exit={{ opacity: 0, height: 0 }}>
              {editing?.id === c.id ? (
                <input
                  className="input grow"
                  value={editing.name}
                  autoFocus
                  onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && editing.name.trim()) {
                      setEditing(null);
                      run(() => renameCategory(c.id, editing.name));
                    }
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setEditing(null);
                    }
                  }}
                  onBlur={() => {
                    if (editing.name.trim() && editing.name.trim() !== c.name) run(() => renameCategory(c.id, editing.name));
                    setEditing(null);
                  }}
                />
              ) : (
                <button className="cat-name grow" onClick={() => setEditing({ id: c.id, name: c.name })} title="Rename">
                  {c.name}
                </button>
              )}
              <button className="icon-btn" disabled={i === 0} onClick={() => run(() => moveCategory(c.id, i))} aria-label={`Move ${c.name} up`}>
                <Icon name="up" size={15} />
              </button>
              <button
                className="icon-btn"
                disabled={i === cats.length - 1}
                onClick={() => run(() => moveCategory(c.id, i + 2))}
                aria-label={`Move ${c.name} down`}
              >
                <Icon name="down" size={15} />
              </button>
              <button
                className="icon-btn danger-icon"
                onClick={async () =>
                  (await confirmDialog(`Delete “${c.name}”? Series in it stay in your library.`, { confirmLabel: "Delete", danger: true })) &&
                  run(() => deleteCategory(c.id))
                }
                aria-label={`Delete ${c.name}`}
              >
                <Icon name="trash" size={15} />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      <p className="muted small">Click a name to rename it.</p>
    </Dialog>
  );
}

/** Choose which categories a series belongs to. Adding it to one also adds it to the library. */
export function CategoryPicker({
  mangaId,
  inLibrary,
  onClose,
  onLibraryChange,
}: {
  mangaId: number;
  inLibrary: boolean;
  onClose: () => void;
  onLibraryChange: (inLibrary: boolean) => void;
}) {
  const [cats, setCats] = useState<Category[] | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [showManager, setShowManager] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    Promise.all([getCategories(), getMangaCategoryIds(mangaId)])
      .then(([c, ids]) => {
        setCats(c);
        setSelected(new Set(ids));
      })
      .catch((e: Error) => setError(e.message));
  useEffect(() => {
    load();
  }, [mangaId]);

  const toggle = async (id: number) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
    try {
      if (!inLibrary && next.size > 0) {
        await setInLibrary(mangaId, true);
        onLibraryChange(true);
      }
      await setMangaCategories(mangaId, [...next]);
    } catch (e) {
      setError((e as Error).message);
      setSelected(selected);
    }
  };

  if (showManager) return <CategoryManager onClose={() => setShowManager(false)} onChanged={load} />;

  return (
    <Dialog title="Categories" onClose={onClose}>
      {error && <div className="error-box">{error}</div>}
      <div className="cat-list">
        {cats?.length === 0 && <p className="muted small">You don't have any categories yet.</p>}
        {cats?.map((c) => (
          <label key={c.id} className="cat-check">
            <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} />
            <span>{c.name}</span>
          </label>
        ))}
      </div>
      <button className="btn ghost" onClick={() => setShowManager(true)}>
        <Icon name="settings" size={15} /> Manage categories
      </button>
    </Dialog>
  );
}
