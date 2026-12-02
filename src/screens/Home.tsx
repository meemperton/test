import { useEffect, useMemo, useState } from "react";
import { getHistory, getLibrary, getMangaAndChapters, serverAsset, type HistoryItem } from "../api";
import { continueTarget } from "../chapters";
import { computeStats, loadActivity, onActivityChange, today, type ActivityEntry } from "../activity";
import { forYou, topGenres, trending, type Rec } from "../anilist";
import type { Nav } from "../App";
import Icon from "../components/Icon";
import Cover from "../components/Cover";
import { Skeleton } from "../components/Skeleton";

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return "Good night";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

/** One row per series, most recently read first. */
function distinctByManga(items: HistoryItem[]): HistoryItem[] {
  const seen = new Set<number>();
  return items.filter((i) => !seen.has(i.manga.id) && seen.add(i.manga.id));
}

export default function Home({ nav }: { nav: Nav }) {
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [recs, setRecs] = useState<{ title: string; items: Rec[] }[]>([]);
  const [recError, setRecError] = useState(false);

  useEffect(() => {
    getHistory(120)
      .then(setHistory)
      .catch(() => setHistory([]));
    const refresh = () => loadActivity().then((a) => setActivity([...a]));
    refresh();
    const off = onActivityChange(refresh);

    // Recommendations: one row tuned to your favourite genre, one of what's trending.
    (async () => {
      try {
        const lib = await getLibrary().catch(() => []);
        const [genre] = topGenres(lib.map((m) => m.genre ?? []), 1);
        const libTitles = new Set(lib.map((m) => m.title.toLowerCase()));
        const notOwned = (r: Rec) => !libTitles.has(r.title.toLowerCase());
        const rows: { title: string; items: Rec[] }[] = [];
        if (genre) rows.push({ title: `Because you read ${genre}`, items: (await forYou([genre])).filter(notOwned) });
        rows.push({ title: "Trending now", items: (await trending()).filter(notOwned) });
        setRecs(rows);
      } catch {
        setRecError(true);
      }
    })();
    return () => {
      off();
    };
  }, []);

  const recent = useMemo(() => distinctByManga(history ?? []), [history]);

  // Opens the right chapter: where you stopped, or the next one if you finished it.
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
  const hero = recent[0];
  const stats = useMemo(() => computeStats(activity), [activity]);

  return (
    <div className="home">
      {history === null ? (
        <section className="hero" aria-busy="true">
          <div className="hero-top">
            <div className="hero-greeting">{greeting()}</div>
          </div>
          <div className="hero-card glass">
            <div className="grow">
              <Skeleton className="sk-line" style={{ width: "30%" }} />
              <Skeleton className="sk-line big" style={{ width: "45%" }} />
            </div>
          </div>
        </section>
      ) : hero ? (
        <section className="hero" onClick={() => nav.push({ name: "manga", mangaId: hero.manga.id })}>
          <div className="hero-bg" style={{ backgroundImage: `url("${serverAsset(hero.manga.thumbnailUrl)}")` }} />
          <div className="hero-shade" />
          <div className="hero-top">
            <div className="hero-greeting">{greeting()}</div>
            <div className="hero-date">
              {new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}
            </div>
          </div>
          <div className="hero-card glass">
            <div className="grow">
              <div className="eyebrow">{hero.manga.title}</div>
              <div className="hero-chapter">{hero.chapter.name}</div>
              <div className="hero-progress">
                <div
                  className="hero-progress-fill"
                  style={{
                    width: `${
                      hero.chapter.isRead
                        ? 100
                        : hero.chapter.pageCount > 0
                          ? Math.round(((hero.chapter.lastPageRead + 1) / hero.chapter.pageCount) * 100)
                          : 3
                    }%`,
                  }}
                />
              </div>
            </div>
            <button
              className="play"
              title="Continue reading"
              onClick={(e) => {
                e.stopPropagation();
                resume(hero);
              }}
            >
              <Icon name="play" size={22} fill />
            </button>
          </div>
        </section>
      ) : (
        <section className="hero empty-hero">
          <div className="hero-top">
            <div className="hero-greeting">{greeting()}</div>
            <div className="hero-date">Welcome to Shiori</div>
          </div>
          <div className="hero-card glass">
            <div className="grow">
              <div className="hero-chapter">Nothing read yet</div>
              <div className="muted">Find something in Search, or import your Eclipse backup in Settings.</div>
            </div>
            <button className="btn primary" onClick={() => nav.tab("settings")}>
              Import backup
            </button>
          </div>
        </section>
      )}

      <div className="page">
        {recent.length > 1 && (
          <section>
            <div className="section-head">
              <h2>Continue reading</h2>
            </div>
            <div className="continue-list">
              {recent.slice(1, 5).map((h) => (
                <button
                  key={h.manga.id}
                  className="continue-row"
                  onClick={() => resume(h)}
                >
                  <Cover src={h.manga.thumbnailUrl} title={h.manga.title} className="thumb" />
                  <div className="grow">
                    <div className="row-title">{h.manga.title}</div>
                    <div className="muted small">
                      {h.chapter.name}
                      {h.chapter.pageCount > 0 &&
                        !h.chapter.isRead &&
                        ` · Page ${h.chapter.lastPageRead + 1} / ${h.chapter.pageCount}`}
                    </div>
                  </div>
                  <Icon name="forward" />
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="stats-row">
          <StreakCard stats={stats} />
          <div className="card streak-count">
            <Icon name="flame" size={26} fill />
            <div className="big-number">{stats.currentStreak}</div>
            <div className="muted small">day streak</div>
            <div className="muted small">Best {stats.bestStreak}</div>
          </div>
        </section>

        {recent.length > 0 && (
          <section>
            <div className="section-head">
              <h2>Recently viewed</h2>
              <button className="link" onClick={() => nav.tab("history")}>
                See all
              </button>
            </div>
            <div className="shelf">
              {recent.slice(0, 14).map((h) => (
                <button key={h.manga.id} className="shelf-item" onClick={() => nav.push({ name: "manga", mangaId: h.manga.id })}>
                  <Cover src={h.manga.thumbnailUrl} title={h.manga.title} />
                  <div className="shelf-title">{h.manga.title}</div>
                </button>
              ))}
            </div>
          </section>
        )}

        {recs.map((row) => (
          <section key={row.title}>
            <div className="section-head">
              <h2>{row.title}</h2>
              <span className="muted small">from AniList</span>
            </div>
            <div className="shelf">
              {row.items.slice(0, 16).map((r) => (
                <button key={r.id} className="shelf-item" onClick={() => nav.tab("search", r.title)} title={r.title}>
                  <div className="cover" style={{ background: r.color ?? undefined }}>
                    <img src={r.cover} alt="" loading="lazy" />
                    {r.score ? <span className="score">★ {(r.score / 10).toFixed(1)}</span> : null}
                  </div>
                  <div className="shelf-title">{r.title}</div>
                </button>
              ))}
            </div>
          </section>
        ))}
        {recError && <p className="muted small">Recommendations aren't available right now.</p>}
      </div>
    </div>
  );
}

/** A GitHub-style heatmap of the last 30 weeks, like Eclipse's streak grid. */
function StreakCard({ stats }: { stats: ReturnType<typeof computeStats> }) {
  const weeks = 30;
  const cells = useMemo(() => {
    const end = new Date();
    // Align so the last column ends today and rows are Monday → Sunday.
    const first = new Date(end);
    first.setDate(end.getDate() - ((end.getDay() + 6) % 7) - (weeks - 1) * 7);
    const out: { date: string; level: number; future: boolean }[] = [];
    for (let i = 0; i < weeks * 7; i++) {
      const d = new Date(first);
      d.setDate(first.getDate() + i);
      const key = today(d);
      const day = stats.byDay.get(key);
      const amount = day ? day.chapters * 3 + day.pages / 10 + day.minutes / 5 : 0;
      const level = amount <= 0 ? 0 : amount < 3 ? 1 : amount < 8 ? 2 : amount < 16 ? 3 : 4;
      out.push({ date: key, level, future: d > end });
    }
    return out;
  }, [stats]);

  return (
    <div className="card heatmap-card">
      <div className="heatmap-labels">
        <span>M</span>
        <span />
        <span>W</span>
        <span />
        <span>F</span>
        <span />
        <span />
      </div>
      <div className="heatmap">
        {cells.map((c) => (
          <div
            key={c.date}
            className={`heat l${c.level} ${c.future ? "future" : ""}`}
            title={`${c.date}${c.level ? "" : " · no reading"}`}
          />
        ))}
      </div>
      <div className="heatmap-foot muted small">
        {stats.totalChapters} chapters · {Math.round(stats.totalMinutes / 60)}h read
      </div>
    </div>
  );
}
