// New chapters for the Updates screen, like Eclipse's Updates tab: checks the library for new
// chapters on a schedule, works out which chapters count as "new", and keeps the sidebar badge.
import { useEffect, useState } from "react";
import { getChapterUpdates, getLibrary, getLibraryUpdateProgress, startLibraryUpdate, type ChapterUpdate } from "./api";
import { getSettings, updateSettings } from "./settings";

export interface CheckState {
  running: boolean;
  total: number;
  finished: number;
  error: string | null;
}

let check: CheckState = { running: false, total: 0, finished: 0, error: null };
let badge = 0;
const stateListeners = new Set<() => void>();
const doneListeners = new Set<() => void>();
const emit = () => stateListeners.forEach((fn) => fn());

const nowSec = () => Math.floor(Date.now() / 1000);
/** How far back the Updates screen looks. */
const KEEP_DAYS = 60;

/**
 * Keeps only real new chapters. Left out:
 * - chapters the engine already knew when the series was added to the library;
 * - a series' first full chapter list (e.g. the first refresh after an Eclipse import, which only
 *   stored a few chapters): a batch found at the same moment that holds most of the series' chapters.
 */
export function filterUpdates(raw: ChapterUpdate[]): ChapterUpdate[] {
  const batch = new Map<string, number>();
  const key = (u: ChapterUpdate) => `${u.manga.id}|${u.chapter.fetchedAt}`;
  for (const u of raw) batch.set(key(u), (batch.get(key(u)) ?? 0) + 1);
  return raw.filter((u) => {
    if (Number(u.chapter.fetchedAt) <= Number(u.manga.inLibraryAt)) return false;
    const n = batch.get(key(u)) ?? 0;
    return !(n > 5 && n >= u.manga.chapters.totalCount * 0.5);
  });
}

/** The new chapters to show, newest first. */
export async function loadUpdates(): Promise<ChapterUpdate[]> {
  const since = Math.max(getSettings().updatesSince, nowSec() - KEEP_DAYS * 86400);
  return filterUpdates(await getChapterUpdates(since));
}

/** Counts unread new chapters found since you last opened Updates, for the sidebar badge. */
export async function refreshBadge(): Promise<void> {
  try {
    const seen = getSettings().updatesSeenAt;
    const list = await loadUpdates();
    badge = list.filter((u) => !u.chapter.isRead && Number(u.chapter.fetchedAt) > seen).length;
    emit();
  } catch {
    /* engine busy or offline: keep the last count */
  }
}

/** Called when the Updates screen is opened: everything there now counts as seen. */
export function markUpdatesSeen(): void {
  updateSettings({ updatesSeenAt: nowSec() });
  badge = 0;
  emit();
}

let polling = false;
async function poll() {
  if (polling) return;
  polling = true;
  try {
    for (;;) {
      await new Promise((r) => setTimeout(r, 1500));
      const p = await getLibraryUpdateProgress().catch(() => null);
      if (!p) continue;
      check = { running: p.running, total: p.total, finished: p.finished, error: null };
      emit();
      if (!p.running) break;
    }
  } finally {
    polling = false;
  }
  updateSettings({ chaptersCheckedAt: nowSec() });
  await refreshBadge();
  doneListeners.forEach((fn) => fn());
}

/** Asks every library series' source for new chapters. Progress shows through useChapterCheck. */
export async function checkNow(): Promise<void> {
  if (check.running) return;
  check = { running: true, total: 0, finished: 0, error: null };
  emit();
  try {
    await startLibraryUpdate();
  } catch (e) {
    check = { running: false, total: 0, finished: 0, error: (e as Error).message };
    emit();
    return;
  }
  poll();
}

let scheduled = false;
/** Starts the background checks. Call once, after the engine is ready. */
export function startChapterSchedule(): void {
  if (scheduled) return;
  scheduled = true;
  // New chapters only count from the day this feature arrived, so older imports don't flood it.
  if (!getSettings().updatesSince) updateSettings({ updatesSince: nowSec() });
  refreshBadge();
  // A check may already be running (started before a reload).
  getLibraryUpdateProgress()
    .then((p) => {
      if (!p.running) return;
      check = { running: true, total: p.total, finished: p.finished, error: null };
      emit();
      poll();
    })
    .catch(() => {});

  let checkedThisLaunch = false;
  const tick = async () => {
    const { chapterCheckHours: hours, chaptersCheckedAt: last } = getSettings();
    if (hours === 0 || check.running) return;
    const due = hours < 0 ? !checkedThisLaunch : nowSec() - last >= hours * 3600;
    if (!due) return;
    checkedThisLaunch = true;
    // Nothing to check in an empty library.
    const lib = await getLibrary().catch(() => []);
    if (lib.length) checkNow();
  };
  // Wait a little after start-up so the sources are ready, then look every 10 minutes.
  setTimeout(tick, 20_000);
  setInterval(tick, 10 * 60_000);
}

/** Runs `fn` each time a check for new chapters finishes. Returns an unsubscribe function. */
export function onCheckDone(fn: () => void): () => void {
  doneListeners.add(fn);
  return () => {
    doneListeners.delete(fn);
  };
}

/** React hook: progress of the current check and the badge count. */
export function useChapterCheck(): { check: CheckState; badge: number } {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((t) => t + 1);
    stateListeners.add(fn);
    return () => {
      stateListeners.delete(fn);
    };
  }, []);
  return { check, badge };
}

/** "5 minutes ago", "3 hours ago", "2 days ago". */
export function timeAgo(sec: number): string {
  const d = nowSec() - sec;
  if (d < 60) return "just now";
  const units: [number, string][] = [
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ];
  for (const [size, name] of units) {
    if (d >= size) {
      const n = Math.floor(d / size);
      return `${n} ${name}${n === 1 ? "" : "s"} ago`;
    }
  }
  return "just now";
}
