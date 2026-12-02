import { useEffect, useMemo, useState } from "react";
import { getHistory, type HistoryItem } from "../api";
import { computeStats, loadActivity } from "../activity";
import type { Nav } from "../App";
import Cover from "../components/Cover";
import Icon from "../components/Icon";

function dayLabel(d: Date): string {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
}

export default function History({ nav }: { nav: Nav }) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [stats, setStats] = useState<ReturnType<typeof computeStats> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    getHistory(400)
      .then(setItems)
      .catch((e: Error) => setError(e.message));
    loadActivity().then((a) => setStats(computeStats(a)));
  }, []);

  // One entry per series per day, newest first, grouped by day.
  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const out: { label: string; items: HistoryItem[] }[] = [];
    const seen = new Set<string>();
    for (const it of items ?? []) {
      if (q && !it.manga.title.toLowerCase().includes(q)) continue;
      const when = new Date(Number(it.chapter.lastReadAt) * 1000);
      const label = dayLabel(when);
      const key = `${label}|${it.manga.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let g = out[out.length - 1];
      if (!g || g.label !== label) {
        g = { label, items: [] };
        out.push(g);
      }
      g.items.push(it);
    }
    return out;
  }, [items, filter]);

  return (
    <div className="page">
      <header className="page-header">
        <h1>History</h1>
        <div className="mini-search">
          <Icon name="search" size={15} />
          <input placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
      </header>

      {stats && (
        <div className="stat-tiles">
          <div className="card stat">
            <div className="big-number">{stats.currentStreak}</div>
            <div className="muted small">day streak</div>
          </div>
          <div className="card stat">
            <div className="big-number">{stats.bestStreak}</div>
            <div className="muted small">best streak</div>
          </div>
          <div className="card stat">
            <div className="big-number">{stats.totalChapters}</div>
            <div className="muted small">chapters read</div>
          </div>
          <div className="card stat">
            <div className="big-number">{Math.round(stats.totalMinutes / 60)}h</div>
            <div className="muted small">reading time</div>
          </div>
        </div>
      )}

      {error && <div className="error-box">{error}</div>}
      {items === null && !error && (
        <div className="center">
          <div className="spinner" />
        </div>
      )}
      {items?.length === 0 && <div className="empty">Nothing read yet.</div>}

      {groups.map((g) => (
        <section key={g.label}>
          <h2>{g.label}</h2>
          {g.items.map((it) => (
            <div className="history-row" key={`${g.label}-${it.manga.id}`}>
              <button className="history-main" onClick={() => nav.push({ name: "manga", mangaId: it.manga.id })}>
                <Cover src={it.manga.thumbnailUrl} title={it.manga.title} className="thumb" />
                <div className="grow">
                  <div className="row-title">{it.manga.title}</div>
                  <div className="muted small">
                    {it.chapter.name}
                    {!it.chapter.isRead && it.chapter.pageCount > 0 && ` · Page ${it.chapter.lastPageRead + 1} / ${it.chapter.pageCount}`}
                    {" · "}
                    {new Date(Number(it.chapter.lastReadAt) * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                  </div>
                </div>
              </button>
              <button
                className="icon-btn"
                title="Resume"
                onClick={() => nav.push({ name: "reader", mangaId: it.manga.id, chapterId: it.chapter.id })}
              >
                <Icon name="play" size={16} fill />
              </button>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
