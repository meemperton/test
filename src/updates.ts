// Tracks how many installed sources (extensions) have updates, for the badge on Settings.
import { useEffect, useState } from "react";
import { fetchExtensions } from "./api";

let count = 0;
const listeners = new Set<(n: number) => void>();

/** Refreshes extension lists from the repositories and returns how many updates are waiting. */
export async function checkUpdates(): Promise<number> {
  try {
    const exts = await fetchExtensions();
    count = exts.filter((e) => e.isInstalled && e.hasUpdate).length;
  } catch {
    /* offline: keep the last count */
  }
  listeners.forEach((fn) => fn(count));
  return count;
}

export function useUpdateCount(): number {
  const [n, setN] = useState(count);
  useEffect(() => {
    listeners.add(setN);
    setN(count);
    return () => {
      listeners.delete(setN);
    };
  }, []);
  return n;
}
