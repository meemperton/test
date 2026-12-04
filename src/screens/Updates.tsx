import { useEffect, useMemo, useRef, useState } from "react";
import { setChaptersRead, type ChapterUpdate } from "../api";
import type { Nav } from "../App";
import Cover from "../components/Cover";
import Icon from "../components/Icon";
import { RowsSkeleton } from "../components/Skeleton";
import { confirmDialog } from "../components/Confirm";
import { getSettings, useSettings } from "../settings";
import { checkNow, loadUpdates, markUpdatesSeen, onCheckDone, timeAgo, useChapterCheck } from "../newChapters";

function dayLabel(d: Date): string {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
}

/** One row: a series and the chapters it got on one day (oldest first). */
interface Row {
  key: string;
  manga: ChapterUpdate["manga"];
  chapters: ChapterUpdate["chapter"][];
}

/** "Chapter 104", or for several "3 chapters · Ch. 102–104". */
function chapterText(chapters: Row["chapters"]): string {
  if (chapters.length === 1) return chapters[0].name;
  const first = chapters[0].chapterNumber;
  const last = chapters[chapters.length - 1].chapterNumber;
  const range = first >= 0 && last >= 0 ? ` · Ch. ${fmt(first)}–${fmt(last)}` : "";
  return `${chapters.length} chapters${range}`;
}
const fmt = (n: number) => String(Math.round(n * 10) / 10);

export default function Updates({ nav }: { nav: Nav }) {
  const settings = useSettings();
  const { check } = useChapterCheck();
  const [items, setItems] = useState<ChapterUpdate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Chapters newer than your last visit get a dot. Remember the old time before marking all seen.
  const seenBefore = useRef(getSettings().updatesSeenAt);

  const load = () =>
    loadUpdates()
      .then((list) => {
        setItems(list);
        setError(null);
      })
      .catch((e: Error) => setError(e.message));

  useEffect(() => {
    load().then(markUpdatesSeen);
    return onCheckDone(() => load().then(markUpdatesSeen));
  }, []);

  const groups = useMemo(() => {
    const out: { label: string; rows: Row[] }[] = [];
    const rows = new Map<string, Row>();
    for (const u of items ?? []) {
      const label = dayLabel(new Date(Number(u.chapter.fetchedAt) * 1000));
      let g = out[out.length - 1];
      if (!g || g.label !== label) {
        g = { label, rows: [] };
        out.push(g);
      }
      const key = `${label}|${u.manga.id}`;
      let row = rows.get(key);
      if (!row) {
        row = { key, manga: u.manga, chapters: [] };
        rows.set(key, row);
        g.rows.push(row);
      }
      row.chapters.push(u.chapter);
    }
    for (const r of rows.values()) r.chapters.sort((a, b) => a.sourceOrder - b.sourceOrder);
    return out;
  }, [items]);

  const unread = (items ?? []).filter((u) => !u.chapter.isRead);

  // Mark a row's chapters read (or unread again if they're all read already).
  const toggleRead = async (row: Row) => {
    const isRead = !row.chapters.every((c) => c.isRead);
    const ids = new Set(row.chapters.map((c) => c.id));
    const apply = (v: boolean) =>
      setItems((list) => list?.map((u) => (ids.has(u.chapter.id) ? { ...u, chapter: { ...u.chapter, isRead: v } } : u)) ?? null);
    apply(isRead);
    try {
      await setChaptersRead([...ids], isRead);
    } catch (e) {
      apply(!isRead);
      setError((e as Error).message);
    }
  };

  const markAllRead = async () => {
    if (!(await confirmDialog(`Mark all ${unread.length} new chapters as read?`, { confirmLabel: "Mark read" }))) return;
    try {
      await setChaptersRead(
        unread.map((u) => u.chapter.id),
        true,
      );
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const hours = settings.chapterCheckHours;
  const schedule =
    hours === 0 ? "Automatic checks are off" : hours < 0 ? "Checks each time Shiori starts" : `Checks every ${hours === 24 ? "day" : `${hours} hours`}`;

  return (
    <div className="page">
      <header className="page-header">
        <h1>Updates</h1>
        {unread.length > 0 && (
          <button className="icon-btn" onClick={markAllRead} title="Mark all as read" aria-label="Mark all as read">
            <Icon name="check" size={17} />
          </button>
        )}
        <button className="icon-btn" onClick={checkNow} disabled={check.running} title="Check for new chapters" aria-label="Check for new chapters">
          <span className={check.running ? "spin" : ""}>
            <Icon name="refresh" size={17} />
          </span>
        </button>
      </header>

      <p className="muted summary-line">
        {settings.chaptersCheckedAt ? `Last checked ${timeAgo(settings.chaptersCheckedAt)}` : "Not checked yet"} · {schedule}
      </p>

      {check.running && (
        <div className="update-bar">
          <span>Checking for new chapters{check.total ? ` · ${check.finished} of ${check.total}` : "…"}</span>
          <div className="update-track">
            <div className="update-fill" style={{ width: `${check.total ? (check.finished / check.total) * 100 : 5}%` }} />
          </div>
        </div>
      )}
      {(error || check.error) && <div className="error-box">{error ?? check.error}</div>}
      {items === null && !error && <RowsSkeleton count={6} />}
      {items?.length === 0 && (
        <div className="empty card">
          <p>No new chapters yet.</p>
          <p className="muted">When series in your library get new chapters, they show up here.</p>
          {!check.running && (
            <button className="btn" onClick={checkNow}>
              Check now
            </button>
          )}
        </div>
      )}

      {groups.map((g) => (
        <section key={g.label}>
          <h2>{g.label}</h2>
          {g.rows.map((row) => {
            const allRead = row.chapters.every((c) => c.isRead);
            const isNew = row.chapters.some((c) => !c.isRead && Number(c.fetchedAt) > seenBefore.current);
            const next = row.chapters.find((c) => !c.isRead) ?? row.chapters[0];
            return (
              <div className={`history-row ${allRead ? "read" : ""}`} key={row.key}>
                <button className="history-main" onClick={() => nav.push({ name: "manga", mangaId: row.manga.id })}>
                  <Cover src={row.manga.thumbnailUrl} title={row.manga.title} mangaId={row.manga.id} className="thumb" />
                  <div className="grow">
                    <div className="row-title">
                      {isNew && <span className="new-dot" title="New since your last visit" />}
                      {row.manga.title}
                    </div>
                    <div className="muted small">{chapterText(row.chapters)}</div>
                  </div>
                </button>
                <button className="icon-btn" title={allRead ? "Mark unread" : "Mark read"} aria-label={allRead ? "Mark unread" : "Mark read"} onClick={() => toggleRead(row)}>
                  <Icon name="check" size={16} />
                </button>
                <button
                  className="icon-btn"
                  title={`Read ${next.name}`}
                  aria-label="Read"
                  onClick={() => nav.push({ name: "reader", mangaId: row.manga.id, chapterId: next.id })}
                >
                  <Icon name="play" size={16} fill />
                </button>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
