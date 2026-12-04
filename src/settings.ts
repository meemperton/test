// App settings, stored on the engine so they survive reinstalls and are included in backups.
import { useEffect, useState } from "react";
import { getLargeMeta, setLargeMeta } from "./api";

export type ReaderMode = "continuous" | "eclipse" | "ltr" | "rtl";

export const READER_MODES: { id: ReaderMode; name: string; desc: string }[] = [
  { id: "continuous", name: "Continuous scroll", desc: "One endless strip. The next chapter joins on as you reach the end." },
  { id: "eclipse", name: "Vertical pages", desc: "One page at a time, sliding up like Eclipse. Keep scrolling at the end for the next chapter." },
  { id: "ltr", name: "Pages, left to right", desc: "Classic book-style page turning." },
  { id: "rtl", name: "Pages, right to left", desc: "For Japanese manga read right to left." },
];

export interface Settings {
  mainSourceId: string | null;
  backupSourceId: string | null;
  showNsfw: boolean;
  incognito: boolean;
  checkUpdatesOnLaunch: boolean;
  /** Check the library for new chapters: every N hours, -1 = each time Shiori starts, 0 = never. */
  chapterCheckHours: number;
  /** When the last check for new chapters finished (seconds). */
  chaptersCheckedAt: number;
  /** New chapters only count from this moment (seconds): when the Updates screen arrived. */
  updatesSince: number;
  /** When the Updates screen was last opened (seconds): newer chapters count towards the badge. */
  updatesSeenAt: number;
  /** Shrink the sidebar to icons. */
  sidebarAutoHide: boolean;
  /** First-run setup has been completed (or skipped). */
  setupDone: boolean;

  // Reader
  readerMode: ReaderMode;
  /** Open titles tagged Manhwa, Webtoon or Long Strip in webtoonMode instead. */
  webtoonSeparate: boolean;
  webtoonMode: ReaderMode;
  /** Two pages side by side in the left/right page modes. */
  pageLayout: "single" | "double";
  readerBackground: "black" | "gray" | "white";
  /** Zoom level for double-click. */
  zoomLevel: number;
  /** Page width in continuous scroll, in % of the normal width (40–150). Saved, unlike zoom. */
  stripWidth: number;
  /** Click the left/right of the page to turn it. */
  clickZones: boolean;
  keepAwake: boolean;
  extraDim: boolean;
  dimLevel: number; // 0–80 (%)
  /** Dim and warm the pages for reading at night. */
  nightMode: boolean;
  /** Reader controls: solid strips above and below the page, or hidden until you reach an edge. */
  readerControls: "bars" | "hidden";

  // Chapters
  chapterSort: "desc" | "asc";
  skipDuplicates: boolean;
  skipRead: boolean;
}

const DEFAULTS: Settings = {
  mainSourceId: null,
  backupSourceId: null,
  showNsfw: false,
  incognito: false,
  checkUpdatesOnLaunch: true,
  chapterCheckHours: 12,
  chaptersCheckedAt: 0,
  updatesSince: 0,
  updatesSeenAt: 0,
  sidebarAutoHide: false,
  setupDone: false,
  readerMode: "eclipse",
  webtoonSeparate: true,
  webtoonMode: "continuous",
  pageLayout: "single",
  readerBackground: "black",
  zoomLevel: 2,
  stripWidth: 100,
  clickZones: true,
  keepAwake: true,
  extraDim: false,
  dimLevel: 20,
  nightMode: false,
  readerControls: "bars",
  chapterSort: "desc",
  skipDuplicates: false,
  skipRead: false,
};

const KEY = "shiori.settings";
let current: Settings = { ...DEFAULTS };
let loaded = false;
const listeners = new Set<(s: Settings) => void>();

export async function loadSettings(): Promise<Settings> {
  if (loaded) return current;
  try {
    const raw = await getLargeMeta(KEY);
    if (raw) current = { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    /* keep defaults */
  }
  loaded = true;
  listeners.forEach((fn) => fn(current));
  return current;
}

export function getSettings(): Settings {
  return current;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let waiting: (() => void)[] = [];

/** Applies a change straight away and saves it shortly after (so sliders don't flood the engine). */
export function updateSettings(patch: Partial<Settings>): Promise<void> {
  current = { ...current, ...patch };
  listeners.forEach((fn) => fn(current));
  if (saveTimer) clearTimeout(saveTimer);
  return new Promise((resolve) => {
    waiting.push(resolve);
    saveTimer = setTimeout(() => {
      const done = waiting;
      waiting = [];
      setLargeMeta(KEY, JSON.stringify(current))
        .catch(() => {})
        .finally(() => done.forEach((r) => r()));
    }, 400);
  });
}

/** React hook: the current settings, re-rendering when they change. */
export function useSettings(): Settings {
  const [s, setS] = useState(current);
  useEffect(() => {
    listeners.add(setS);
    setS(current);
    return () => {
      listeners.delete(setS);
    };
  }, []);
  return s;
}

/** Titles the reader should treat as webtoons (long vertical strips). */
export function isWebtoon(genres: string[] | undefined): boolean {
  return (genres ?? []).some((g) => /manhwa|manhua|webtoon|long ?strip|full ?color/i.test(g));
}
