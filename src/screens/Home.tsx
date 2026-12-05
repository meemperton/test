import { useEffect, useMemo, useState } from "react";
import { browseSource, getHistory, getMangaAndChapters, listSources, type HistoryItem, type Manga, type Source } from "../api";
import { useSettings } from "../settings";
import { useSlow } from "../useSlow";
import { computeStats, loadActivity, onActivityChange, today, type ActivityEntry } from "../activity";
import { continueTarget } from "../chapters";
import type { Nav } from "../App";
import Icon from "../components/Icon";
import Cover from "../components/Cover";
import Shelf from "../components/Shelf";
import { Skeleton } from "../components/Skeleton";

/** One entry per series, most recently read first. */
function distinctByManga(items: HistoryItem[]): HistoryItem[] {
  const seen = new Set<number>();
  return items.filter((i) => !seen.has(i.manga.id) && seen.add(i.manga.id));
}

function progressPct(h: HistoryItem): number {
  if (h.chapter.isRead) return 100;
  return h.chapter.pageCount > 0 ? Math.round(((h.chapter.lastPageRead + 1) / h.chapter.pageCount) * 100) : 0;
}

export default function Home({ nav }: { nav: Nav }) {
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const settings = useSettings();
  const discover = useDiscover(settings.mainSourceId, settings.backupSourceId);
  const discoverSlow = useSlow(!!discover.source && discover.popular === null);

  useEffect(() => {
    getHistory(120)
      .then(setHistory)
      .catch(() => setHistory([]));
    const refresh = () => loadActivity().then((a) => setActivity([...a]));
    refresh();
    const off = onActivityChange(refresh);

    return () => {
      off();
    };
  }, []);

  const recent = useMemo(() => distinctByManga(history ?? []), [history]);
  const current = recent[0];
  const stats = useMemo(() => computeStats(activity), [activity]);

  // Open the right chapter: where you stopped, or the next one if you finished it.
  const resume = async (h: HistoryItem) => {
    let chapterId = h.chapter.id;
    if (h.chapter.isRead) {
      const target = await getMangaAndChapters(h.manga.id)
        .then(({ chapters }) => continueTarget(chapters))
        .catch(() => null);
      if (target) chapterId = target.chapter.id;
    }
    nav.push({ name: "reader", mangaId: h.manga.id, chapterId });
  };

  return (
    <div className="page">
      <header className="page-header">
        <h1>Home</h1>
      </header>

      <div className="home-top">
      {history === null ? (
        <div className="continue-card" aria-busy="true">
          <Skeleton className="continue-cover" />
          <div className="grow">
            <Skeleton className="sk-line" style={{ width: "30%" }} />
            <Skeleton className="sk-line big" style={{ width: "50%" }} />
          </div>
        </div>
      ) : current ? (
        <div className="continue-card">
          <button className="continue-cover-btn" onClick={() => nav.push({ name: "manga", mangaId: current.manga.id })} aria-label={current.manga.title}>
            <Cover src={current.manga.thumbnailUrl} title={current.manga.title} mangaId={current.manga.id} className="continue-cover" />
          </button>
          <div className="grow continue-info">
            <div className="eyebrow">Continue reading</div>
            <button className="continue-title" onClick={() => nav.push({ name: "manga", mangaId: current.manga.id })}>
              {current.manga.title}
            </button>
            <div className="muted">
              {current.manga.source?.name && `${current.manga.source.name} · `}
              {current.chapter.name}
              {!current.chapter.isRead && current.chapter.pageCount > 0 && ` · page ${current.chapter.lastPageRead + 1} of ${current.chapter.pageCount}`}
            </div>
            <div className="progress">
              <div className="progress-fill" style={{ width: `${progressPct(current)}%` }} />
            </div>
          </div>
          <button className="btn primary" onClick={() => resume(current)}>
            <Icon name="play" size={14} fill /> Resume
          </button>
        </div>
      ) : (
        <div className="empty-state">
          <p>Nothing read yet.</p>
          <div className="row">
            <button className="btn primary" onClick={() => nav.tab("search")}>
              Find something to read
            </button>
            <button className="btn" onClick={() => nav.tab("settings")}>
              Import from Eclipse
            </button>
          </div>
        </div>
      )}

      <StreakCard stats={stats} />
      </div>

      {recent.length > 1 && (
        <section>
          <div className="section-head">
            <h2>Recently read</h2>
            <button className="link" onClick={() => nav.tab("history")}>
              History
            </button>
          </div>
          <Shelf>
            {recent.slice(1, 15).map((h) => (
              <button key={h.manga.id} className="shelf-item" onClick={() => resume(h)} title={`Resume ${h.manga.title}`}>
                <Cover src={h.manga.thumbnailUrl} title={h.manga.title} mangaId={h.manga.id} />
                <div className="shelf-title">{h.manga.title}</div>
                <div className="shelf-sub muted">{h.manga.source?.name ?? h.chapter.name}</div>
                {h.manga.source?.name && <div className="shelf-sub muted">{h.chapter.name}</div>}
              </button>
            ))}
          </Shelf>
        </section>
      )}

      {discover.source && (
        <>
          <div className="group-heading">
            <h2>Discover</h2>
            <button className="link" onClick={() => nav.tab("search")}>
              Browse {discover.source.name}
            </button>
          </div>
          {discover.fellBackFrom && (
            <p className="muted small notice">
              {discover.fellBackFrom} isn't responding, so this is from {discover.source.name} (your backup source).
            </p>
          )}
          {discoverSlow && <p className="muted small notice">Still waiting for {discover.source.name}… it may be slow right now.</p>}
          {discover.error ? (
            <div className="error-box">
              <span>
                Couldn't load from {discover.source.name}. {discover.error}
              </span>
              <button className="btn" onClick={discover.retry}>
                Retry
              </button>
            </div>
          ) : (
            <>
              <DiscoverRow title="Popular" items={discover.popular} nav={nav} />
              {discover.source.supportsLatest && <DiscoverRow title="Latest updates" items={discover.latest} nav={nav} />}
            </>
          )}
        </>
      )}
      {!discover.source && !settings.mainSourceId && history !== null && (
        <div className="empty-state">
          <p>Pick a main source to see what's popular here.</p>
          <div className="row">
            <button className="btn" onClick={() => nav.tab("settings")}>
              Choose a source
            </button>
          </div>
        </div>
      )}

    </div>
  );
}

/** Your streak, with the last 12 weeks as a small grid. Sits beside the continue card. */
function StreakCard({ stats }: { stats: ReturnType<typeof computeStats> }) {
  const weeks = 12;
  const { cells, thisWeek } = useMemo(() => {
    const end = new Date();
    const first = new Date(end);
    first.setDate(end.getDate() - ((end.getDay() + 6) % 7) - (weeks - 1) * 7);
    const out: { date: string; level: number; future: boolean }[] = [];
    let week = 0;
    for (let i = 0; i < weeks * 7; i++) {
      const d = new Date(first);
      d.setDate(first.getDate() + i);
      const key = today(d);
      const day = stats.byDay.get(key);
      const amount = day ? day.chapters * 3 + day.pages / 10 + day.minutes / 5 : 0;
      if (i >= (weeks - 1) * 7) week += day?.chapters ?? 0;
      out.push({ date: key, level: amount <= 0 ? 0 : amount < 3 ? 1 : amount < 8 ? 2 : 3, future: d > end });
    }
    return { cells: out, thisWeek: week };
  }, [stats]);

  return (
    <div className="streak-card">
      <div className="eyebrow">Streak</div>
      <div className="streak-main">
        <Icon name="flame" size={20} fill />
        <span className="streak-num">{stats.currentStreak}</span>
        <span className="muted">{stats.currentStreak === 1 ? "day" : "days"}</span>
      </div>
      <div className="muted small">
        Best {stats.bestStreak} · {thisWeek} chapter{thisWeek === 1 ? "" : "s"} this week
      </div>
      <div className="heatmap" aria-label={`Reading over the last ${weeks} weeks`}>
        {cells.map((c) => (
          <div key={c.date} className={`heat l${c.level} ${c.future ? "future" : ""}`} title={c.date} />
        ))}
      </div>
    </div>
  );
}

/** Popular and latest titles from your main source, kept for 15 minutes so Home opens instantly. */
const discoverCache = new Map<string, { at: number; source: Source; popular: Manga[]; latest: Manga[] }>();

interface DiscoverState {
  source: Source | null;
  popular: Manga[] | null;
  latest: Manga[] | null;
  /** Set when the main source failed and the backup source was used instead. */
  fellBackFrom: string | null;
  error: string | null;
}

function useDiscover(mainId: string | null, backupId: string | null) {
  const [state, setState] = useState<DiscoverState>({ source: null, popular: null, latest: null, fellBackFrom: null, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!mainId) return;
    const cached = discoverCache.get(mainId);
    if (cached && attempt === 0 && Date.now() - cached.at < 15 * 60 * 1000) {
      setState({ ...cached, fellBackFrom: null, error: null });
      return;
    }
    let cancelled = false;
    (async () => {
      const sources = await listSources().catch(() => [] as Source[]);
      const main = sources.find((s) => s.id === mainId);
      const backup = sources.find((s) => s.id === backupId && s.id !== mainId);
      if (!main || cancelled) return;
      setState({ source: main, popular: null, latest: null, fellBackFrom: null, error: null });

      const load = async (src: Source) => {
        const [popular, latest] = await Promise.all([
          browseSource(src.id, "POPULAR", 1).then((r) => r.mangas),
          src.supportsLatest ? browseSource(src.id, "LATEST", 1).then((r) => r.mangas).catch(() => []) : Promise.resolve([]),
        ]);
        return { popular, latest };
      };

      try {
        const r = await load(main);
        if (cancelled) return;
        discoverCache.set(mainId, { at: Date.now(), source: main, ...r });
        setState({ source: main, ...r, fellBackFrom: null, error: null });
      } catch (e) {
        // The main source failed: try the backup source before giving up.
        if (backup) {
          try {
            const r = await load(backup);
            if (!cancelled) setState({ source: backup, ...r, fellBackFrom: main.name, error: null });
            return;
          } catch {
            /* fall through to the error */
          }
        }
        if (!cancelled) setState({ source: main, popular: [], latest: [], fellBackFrom: null, error: (e as Error).message });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mainId, backupId, attempt]);

  return { ...state, retry: () => setAttempt((a) => a + 1) };
}

function DiscoverRow({ title, items, nav }: { title: string; items: Manga[] | null; nav: Nav }) {
  if (items && items.length === 0) return null;
  return (
    <section>
      <div className="section-head">
        <h3 className="row-heading">{title}</h3>
      </div>
      <Shelf>
        {items === null
          ? Array.from({ length: 8 }, (_, i) => (
              <div key={i}>
                <Skeleton className="sk-cover" />
                <Skeleton className="sk-line" style={{ width: "70%" }} />
              </div>
            ))
          : items
              .filter((m, i, all) => all.findIndex((x) => x.id === m.id) === i)
              .slice(0, 18)
              .map((m) => (
              <button key={m.id} className="shelf-item" onClick={() => nav.push({ name: "manga", mangaId: m.id })} title={m.title}>
                <Cover src={m.thumbnailUrl} title={m.title} mangaId={m.id} />
                <div className="shelf-title">{m.title}</div>
              </button>
            ))}
      </Shelf>
    </section>
  );
}
