// Reads an Eclipse (iOS) backup (.eclipsebk) and turns it into a Mihon/Tachiyomi backup the
// engine can restore, plus the reading activity Shiori keeps for the streak.
import { gzipSync, strFromU8, unzipSync } from "fflate";
import { ProtoWriter } from "./proto";
import type { ActivityEntry } from "../activity";

/* ---------- The parts of the Eclipse format we use ---------- */

interface EclipseTitle {
  id: string;
  remoteId: string;
  title: string;
  author?: string;
  artist?: string;
  summary?: string;
  genres?: string[];
  publishStatus?: string;
  coverUrl?: string;
  sourceId: string;
}

interface EclipseChapter {
  id: string;
  titleId: string;
  remoteId: string;
  number?: number;
  title?: string;
  scanlator?: string;
  publishedAt?: string;
  sourceOrder?: number;
}

interface EclipseProgress {
  titleId: string;
  chapterId?: string;
  currentPage?: number;
  lastReadAt?: string;
  totalReadingMinutes?: number;
  chapterProgress?: Record<string, { chapterId: string; currentPage?: number; completed?: boolean }>;
}

interface EclipseActivity {
  id: string;
  titleId: string;
  date: string; // YYYY-MM-DD
  pagesRead?: number;
  chaptersCompleted?: number;
  minutesRead?: number;
  chapterId?: string;
}

interface EclipseSnapshot {
  titles: EclipseTitle[];
  chapters: EclipseChapter[];
  categories: { id: string; name: string }[];
  libraryEntries: { titleId: string; categoryIds?: string[]; addedAt?: string }[];
  progress: EclipseProgress[];
  activity?: EclipseActivity[];
  sourceRepos?: { name: string; url: string }[];
  mainSourceId?: string;
  settings?: { readingMode?: string; webtoonReadingMode?: string };
}

export interface EclipseBackup {
  snapshot: EclipseSnapshot;
  archive: EclipseActivity[];
}

/* ---------- Reading the file ---------- */

export function readEclipseBackup(bytes: Uint8Array): EclipseBackup {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error("This doesn't look like an Eclipse backup (it isn't a zip file).");
  }
  const manifest = files["manifest.json"] && JSON.parse(strFromU8(files["manifest.json"]));
  if (!files["snapshot.json"] || (manifest && manifest.format !== "eclipse")) {
    throw new Error("This doesn't look like an Eclipse backup.");
  }
  const snapshot = JSON.parse(strFromU8(files["snapshot.json"])) as EclipseSnapshot;
  const archive = files["activity-archive.json"]
    ? (JSON.parse(strFromU8(files["activity-archive.json"])) as EclipseActivity[])
    : [];
  return { snapshot, archive };
}

/* ---------- Source ids ---------- */

/** Eclipse ids end in "<extension package, dashes for dots>-<Mihon source id>". */
export function parseSourceId(eclipseSourceId: string): { sourceId: string; pkgSlug: string } | null {
  const m = /(eu-kanade-tachiyomi-extension-[a-z0-9-]+)-(\d+)$/.exec(eclipseSourceId);
  if (!m) return null;
  return { pkgSlug: m[1], sourceId: m[2] };
}

/** "eu.kanade.tachiyomi.extension.en.weebcentral" → "eu-kanade-tachiyomi-extension-en-weebcentral". */
export function pkgToSlug(pkgName: string): string {
  return pkgName.replace(/[._]/g, "-").toLowerCase();
}

/* ---------- What will be imported ---------- */

export interface ImportPlan {
  libraryCount: number;
  titleCount: number;
  chaptersRead: number;
  activityDays: number;
  repos: { name: string; url: string }[];
  /** Extensions to install, by package slug (compare with pkgToSlug of an extension's pkgName). */
  pkgSlugs: string[];
  /** Mihon source id of Eclipse's main source, if it had one. */
  mainSourceId: string | null;
  readerMode: "continuous" | "eclipse" | null;
  /** Series that can't move over because their source isn't a Mihon extension (e.g. local files). */
  skipped: string[];
}

function includedTitles(s: EclipseSnapshot): EclipseTitle[] {
  const wanted = new Set([...s.libraryEntries.map((l) => l.titleId), ...s.progress.map((p) => p.titleId)]);
  return s.titles.filter((t) => wanted.has(t.id));
}

export function planImport(b: EclipseBackup): ImportPlan {
  const s = b.snapshot;
  const titles = includedTitles(s);
  const usable = titles.filter((t) => parseSourceId(t.sourceId));
  const pkgSlugs = [...new Set(usable.map((t) => parseSourceId(t.sourceId)!.pkgSlug))];
  const chaptersRead = s.progress.reduce(
    (n, p) => n + Object.values(p.chapterProgress ?? {}).filter((c) => c.completed).length,
    0,
  );
  const mode = s.settings?.readingMode;
  return {
    libraryCount: s.libraryEntries.filter((l) => usable.some((t) => t.id === l.titleId)).length,
    titleCount: usable.length,
    chaptersRead,
    activityDays: new Set(mergeActivity(b).map((a) => a.date)).size,
    repos: s.sourceRepos ?? [],
    pkgSlugs,
    mainSourceId: s.mainSourceId ? (parseSourceId(s.mainSourceId)?.sourceId ?? null) : null,
    readerMode: mode === "vertical" ? (s.settings?.webtoonReadingMode === "webtoon" ? "continuous" : "eclipse") : null,
    skipped: titles.filter((t) => !parseSourceId(t.sourceId)).map((t) => t.title),
  };
}

/* ---------- Mihon backup ---------- */

const STATUS: Record<string, number> = {
  ongoing: 1,
  completed: 2,
  licensed: 3,
  "publishing-finished": 4,
  finished: 4,
  cancelled: 5,
  hiatus: 6,
  "on-hiatus": 6,
};

const ms = (iso: string | undefined) => (iso ? Date.parse(iso) || 0 : 0);
const dayMs = (date: string) => Date.parse(`${date}T12:00:00Z`) || 0;

function mergeActivity(b: EclipseBackup): EclipseActivity[] {
  const seen = new Set<string>();
  return [...b.archive, ...(b.snapshot.activity ?? [])].filter((a) => !seen.has(a.id) && seen.add(a.id));
}

export interface ConvertOptions {
  /** Also mark every chapter before the one you're up to as read. */
  markEarlierRead?: boolean;
}

/** Builds a gzipped Mihon backup (.tachibk) holding the library, chapters, progress and history. */
export function toMihonBackup(b: EclipseBackup, opts: ConvertOptions = {}): Uint8Array {
  const s = b.snapshot;
  const titles = includedTitles(s).filter((t) => parseSourceId(t.sourceId));
  const library = new Map(s.libraryEntries.map((l) => [l.titleId, l]));
  const progressByTitle = new Map(s.progress.map((p) => [p.titleId, p]));
  const chaptersByTitle = new Map<string, EclipseChapter[]>();
  for (const c of s.chapters) {
    if (!chaptersByTitle.has(c.titleId)) chaptersByTitle.set(c.titleId, []);
    chaptersByTitle.get(c.titleId)!.push(c);
  }

  // When each chapter was last read, from activity and the "current chapter" of each series.
  const lastRead = new Map<string, number>();
  const bump = (chapterId: string | undefined, when: number) => {
    if (chapterId && when > (lastRead.get(chapterId) ?? 0)) lastRead.set(chapterId, when);
  };
  for (const a of mergeActivity(b)) bump(a.chapterId, dayMs(a.date));
  for (const p of s.progress) bump(p.chapterId, ms(p.lastReadAt));

  // Categories keep Eclipse's order; the backup refers to them by position.
  const categoryOrder = new Map(s.categories.map((c, i) => [c.id, i]));

  const w = new ProtoWriter();
  for (const t of titles) {
    const src = parseSourceId(t.sourceId)!;
    const entry = library.get(t.id);
    const progress = progressByTitle.get(t.id);
    const chapterState = new Map(
      Object.values(progress?.chapterProgress ?? {}).map((c) => [c.chapterId, c] as const),
    );
    const chapters = chaptersByTitle.get(t.id) ?? [];
    // sourceOrder counts from the newest chapter (0), so earlier chapters have higher numbers.
    const upTo = chapters.find((c) => c.id === progress?.chapterId)?.sourceOrder;
    const isEarlier = (c: EclipseChapter) =>
      !!opts.markEarlierRead && upTo !== undefined && (c.sourceOrder ?? -1) > upTo;

    w.message(1, (m) => {
      m.intAlways(1, BigInt(src.sourceId));
      m.string(2, t.remoteId, true);
      m.string(3, t.title);
      m.string(4, t.artist);
      m.string(5, t.author);
      m.string(6, t.summary);
      for (const g of t.genres ?? []) m.string(7, g);
      m.int(8, STATUS[(t.publishStatus ?? "").toLowerCase()] ?? 0);
      // Eclipse sometimes saves covers under its own internal addresses (eclipse-jvm-cover://…),
      // which nothing else can open. Leave those out; the engine gets the real cover from the source.
      if (t.coverUrl && /^https?:\/\//i.test(t.coverUrl)) m.string(9, t.coverUrl);
      m.int(13, ms(entry?.addedAt) || (entry ? Date.now() : 0));
      for (const c of chapters) {
        const state = chapterState.get(c.id);
        m.message(16, (ch) => {
          ch.string(1, c.remoteId, true);
          ch.string(2, c.title || `Chapter ${c.number ?? ""}`.trim(), true);
          ch.string(3, c.scanlator);
          const read = Boolean(state?.completed) || isEarlier(c);
          ch.int(4, read);
          ch.int(6, state && !read ? (state.currentPage ?? 0) : 0);
          ch.int(8, ms(c.publishedAt));
          ch.float(9, c.number ?? -1);
          ch.int(10, c.sourceOrder ?? 0);
        });
      }
      for (const id of entry?.categoryIds ?? []) {
        const order = categoryOrder.get(id);
        if (order !== undefined) m.intAlways(17, order);
      }
      m.intAlways(100, entry ? 1 : 0); // favorite = in library
      for (const c of chapters) {
        const when = lastRead.get(c.id);
        if (when) m.message(104, (h) => h.string(1, c.remoteId, true).intAlways(2, when));
      }
    });
  }
  s.categories.forEach((c, i) => w.message(2, (cat) => cat.string(1, c.name, true).int(2, i)));
  return gzipSync(w.finish());
}

/* ---------- Reading activity for the streak ---------- */

/**
 * Eclipse's activity, keyed to the series' Mihon source id + url so it can be matched to the
 * engine's series once the restore has finished.
 */
export function eclipseActivity(b: EclipseBackup): (Omit<ActivityEntry, "mangaId"> & { sourceId: string; url: string })[] {
  const titles = new Map(b.snapshot.titles.map((t) => [t.id, t]));
  const out: (Omit<ActivityEntry, "mangaId"> & { sourceId: string; url: string })[] = [];
  for (const a of mergeActivity(b)) {
    const t = titles.get(a.titleId);
    const src = t && parseSourceId(t.sourceId);
    if (!t || !src) continue;
    out.push({
      date: a.date,
      sourceId: src.sourceId,
      url: t.remoteId,
      pages: a.pagesRead ?? 0,
      chapters: a.chaptersCompleted ?? 0,
      minutes: a.minutesRead ?? 0,
    });
  }
  return out;
}
