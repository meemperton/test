// App settings, stored on the engine so they survive reinstalls and are included in backups.
import { useEffect, useState } from "react";
import { getMeta, setMeta } from "./api";

export type ReaderMode = "continuous" | "eclipse" | "ltr" | "rtl";

export interface Settings {
  mainSourceId: string | null;
  backupSourceId: string | null;
  readerMode: ReaderMode;
  showNsfw: boolean;
  theme: string;
}

const DEFAULTS: Settings = {
  mainSourceId: null,
  backupSourceId: null,
  readerMode: "eclipse",
  showNsfw: false,
  theme: "sunset",
};

const KEY = "shiori.settings";
let current: Settings = { ...DEFAULTS };
let loaded = false;
const listeners = new Set<(s: Settings) => void>();

export async function loadSettings(): Promise<Settings> {
  if (loaded) return current;
  try {
    const raw = await getMeta(KEY);
    if (raw) current = { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    /* keep defaults */
  }
  loaded = true;
  return current;
}

export function getSettings(): Settings {
  return current;
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  current = { ...current, ...patch };
  listeners.forEach((fn) => fn(current));
  await setMeta(KEY, JSON.stringify(current));
}

/** React hook: the current settings, re-rendering when they change. */
export function useSettings(): Settings {
  const [s, setS] = useState(current);
  useEffect(() => {
    listeners.add(setS);
    return () => {
      listeners.delete(setS);
    };
  }, []);
  return s;
}
