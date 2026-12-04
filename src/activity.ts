// Reading activity: pages, chapters and minutes per day, used for the streak and stats.
// Stored on the engine (as app data) so it survives reinstalls and is included in backups.
import { getLargeMeta, setLargeMeta } from "./api";

export interface ActivityEntry {
  date: string; // YYYY-MM-DD, local time
  mangaId: number;
  pages: number;
  chapters: number;
  minutes: number;
}

const KEY = "shiori.activity";
let cache: ActivityEntry[] | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

export function today(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export async function loadActivity(): Promise<ActivityEntry[]> {
  if (cache) return cache;
  try {
    const raw = await getLargeMeta(KEY);
    cache = raw ? (JSON.parse(raw) as ActivityEntry[]) : [];
  } catch {
    cache = [];
  }
  return cache;
}

export function onActivityChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (cache) setLargeMeta(KEY, JSON.stringify(cache)).catch(() => {});
  }, 1500);
  listeners.forEach((fn) => fn());
}

/** Adds reading to today's total for a series. */
export async function recordActivity(mangaId: number, add: { pages?: number; chapters?: number; minutes?: number }) {
  const list = await loadActivity();
  const date = today();
  let e = list.find((a) => a.date === date && a.mangaId === mangaId);
  if (!e) {
    e = { date, mangaId, pages: 0, chapters: 0, minutes: 0 };
    list.push(e);
  }
  e.pages += add.pages ?? 0;
  e.chapters += add.chapters ?? 0;
  e.minutes += add.minutes ?? 0;
  scheduleSave();
}

/**
 * Merges imported activity (e.g. from Eclipse). Safe to repeat: importing the same backup twice
 * keeps the larger value for each day instead of adding it again.
 */
export async function importActivity(entries: ActivityEntry[]) {
  const list = await loadActivity();
  // Several imported entries can share a day and series; total those first.
  const incoming = new Map<string, ActivityEntry>();
  for (const n of entries) {
    const key = `${n.date}|${n.mangaId}`;
    const t = incoming.get(key);
    if (t) {
      t.pages += n.pages;
      t.chapters += n.chapters;
      t.minutes += n.minutes;
    } else incoming.set(key, { ...n });
  }
  for (const n of incoming.values()) {
    const e = list.find((a) => a.date === n.date && a.mangaId === n.mangaId);
    if (e) {
      e.pages = Math.max(e.pages, n.pages);
      e.chapters = Math.max(e.chapters, n.chapters);
      e.minutes = Math.max(e.minutes, n.minutes);
    } else list.push(n);
  }
  await setLargeMeta(KEY, JSON.stringify(list));
  listeners.forEach((fn) => fn());
}

/** After switching a series to another source, its reading days follow it to the new copy. */
export async function remapActivity(fromMangaId: number, toMangaId: number) {
  if (fromMangaId === toMangaId) return;
  const list = await loadActivity();
  let changed = false;
  for (const e of list) {
    if (e.mangaId === fromMangaId) {
      e.mangaId = toMangaId;
      changed = true;
    }
  }
  if (!changed) return;
  // Merge days that now have two entries for the same series.
  const merged = new Map<string, ActivityEntry>();
  for (const e of list) {
    const key = `${e.date}|${e.mangaId}`;
    const m = merged.get(key);
    if (m) {
      m.pages += e.pages;
      m.chapters += e.chapters;
      m.minutes += e.minutes;
    } else merged.set(key, e);
  }
  list.splice(0, list.length, ...merged.values());
  await setLargeMeta(KEY, JSON.stringify(list));
  listeners.forEach((fn) => fn());
}

export interface Stats {
  currentStreak: number;
  bestStreak: number;
  /** Total per day, for the heatmap. */
  byDay: Map<string, { pages: number; chapters: number; minutes: number }>;
  totalChapters: number;
  totalMinutes: number;
}

export function computeStats(list: ActivityEntry[]): Stats {
  const byDay = new Map<string, { pages: number; chapters: number; minutes: number }>();
  let totalChapters = 0;
  let totalMinutes = 0;
  for (const a of list) {
    const d = byDay.get(a.date) ?? { pages: 0, chapters: 0, minutes: 0 };
    d.pages += a.pages;
    d.chapters += a.chapters;
    d.minutes += a.minutes;
    byDay.set(a.date, d);
    totalChapters += a.chapters;
    totalMinutes += a.minutes;
  }
  const active = (date: string) => {
    const d = byDay.get(date);
    return !!d && (d.pages > 0 || d.chapters > 0 || d.minutes > 0);
  };

  // Current streak: consecutive days up to today (or yesterday, so it isn't lost before you read today).
  const cursor = new Date();
  if (!active(today(cursor))) cursor.setDate(cursor.getDate() - 1);
  let currentStreak = 0;
  while (active(today(cursor))) {
    currentStreak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  const days = [...byDay.keys()].filter(active).sort();
  let bestStreak = 0;
  let run = 0;
  let prev: Date | null = null;
  for (const day of days) {
    const d = new Date(`${day}T12:00:00`);
    run = prev && Math.round((d.getTime() - prev.getTime()) / 86_400_000) === 1 ? run + 1 : 1;
    bestStreak = Math.max(bestStreak, run);
    prev = d;
  }
  return { currentStreak, bestStreak, byDay, totalChapters, totalMinutes };
}
