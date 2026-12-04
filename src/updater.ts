// App updates: checks the public "Latest build" release for a newer version and installs it.
// The download is verified with the public key in tauri.conf.json, so only builds signed by the
// project's own build pipeline can be installed.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";

export type UpdateState =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "none" }
  | { state: "available"; version: string }
  | { state: "downloading"; percent: number | null }
  | { state: "installing" }
  | { state: "error"; message: string };

let current: UpdateState = { state: "idle" };
let pending: Update | null = null;
let checkedAt = 0;
const listeners = new Set<(s: UpdateState) => void>();

function set(s: UpdateState) {
  current = s;
  listeners.forEach((fn) => fn(s));
}

/** Looks for a newer version. Quiet: a failed background check doesn't show an error. */
export async function checkForUpdate(quiet = false): Promise<void> {
  if (current.state === "checking" || current.state === "downloading" || current.state === "installing") return;
  set({ state: "checking" });
  try {
    const update = await check({ timeout: 30_000 });
    checkedAt = Date.now();
    pending = update;
    set(update ? { state: "available", version: update.version } : { state: "none" });
  } catch (e) {
    // Not running as the installed app (development), offline, or the release is being replaced.
    set(quiet ? { state: "idle" } : { state: "error", message: friendly(e) });
  }
}

function friendly(e: unknown): string {
  const msg = String((e as Error)?.message ?? e);
  if (/not allowed|plugin.*not found|invoke|__TAURI/i.test(msg)) return "Updates only work in the installed app.";
  if (/signature/i.test(msg)) return "The update couldn't be verified, so it wasn't installed.";
  if (/network|connect|dns|timed out|timeout|404|request/i.test(msg))
    return "Couldn't check for updates. Check your internet connection, or try again in a few minutes.";
  return msg;
}

/** Downloads the update, stops the manga engine, and runs the installer. Shiori restarts by itself. */
export async function installUpdate(): Promise<void> {
  if (!pending) return;
  try {
    let total = 0;
    let done = 0;
    set({ state: "downloading", percent: null });
    await pending.download((ev) => {
      if (ev.event === "Started") total = ev.data.contentLength ?? 0;
      if (ev.event === "Progress") {
        done += ev.data.chunkLength;
        set({ state: "downloading", percent: total ? Math.min(100, Math.round((done / total) * 100)) : null });
      }
    });
    set({ state: "installing" });
    // Give queued saves (settings, progress) a moment, then free the engine's files for the installer.
    await new Promise((r) => setTimeout(r, 800));
    await invoke("stop_engine").catch(() => {});
    await pending.install(); // On Windows the app closes here and the installer reopens it.
  } catch (e) {
    set({ state: "error", message: friendly(e) });
  }
}

export function useUpdateState(): UpdateState {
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

/** Checks shortly after start and then every 6 hours while the app is open. */
export function useBackgroundUpdateCheck() {
  useEffect(() => {
    const first = setTimeout(() => checkForUpdate(true), 10_000);
    const again = setInterval(() => {
      if (Date.now() - checkedAt > 6 * 3600_000 && current.state !== "available") checkForUpdate(true);
    }, 15 * 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, []);
}

let versionCache: string | null = null;
export function useAppVersion(): string | null {
  const [v, setV] = useState(versionCache);
  useEffect(() => {
    if (versionCache) return;
    getVersion()
      .then((x) => setV((versionCache = x)))
      .catch(() => {});
  }, []);
  return v;
}
