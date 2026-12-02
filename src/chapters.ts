// Chapter helpers shared by the series page, Home and the reader.
import type { Chapter } from "./api";

/** Oldest chapter first. Engines number chapters so a higher sourceOrder means newer. */
export function oldestFirst(chapters: Chapter[]): Chapter[] {
  return [...chapters].sort((a, b) => a.sourceOrder - b.sourceOrder);
}

/**
 * One chapter per chapter number, for sources that list several scanlations of the same chapter.
 * Prefers the scanlator you're already reading, then the newest upload.
 */
export function dedupeChapters(chapters: Chapter[], preferScanlator?: string | null): Chapter[] {
  const byNumber = new Map<string, Chapter>();
  const unnumbered: Chapter[] = [];
  for (const c of chapters) {
    if (!(c.chapterNumber >= 0)) {
      unnumbered.push(c);
      continue;
    }
    const key = c.chapterNumber.toFixed(2);
    const have = byNumber.get(key);
    const better =
      !have ||
      (preferScanlator && c.scanlator === preferScanlator && have.scanlator !== preferScanlator) ||
      (!(preferScanlator && have.scanlator === preferScanlator) && Number(c.uploadDate) > Number(have.uploadDate));
    if (better) byNumber.set(key, c);
  }
  return oldestFirst([...byNumber.values(), ...unnumbered]);
}

/** Where "Continue" should go: the chapter you last opened, or the next one if you finished it. */
export function continueTarget(chapters: Chapter[]): { chapter: Chapter; resumed: boolean } | null {
  if (!chapters.length) return null;
  const ordered = oldestFirst(chapters);
  const last = ordered.reduce<Chapter | null>(
    (best, c) => (Number(c.lastReadAt ?? 0) > Number(best?.lastReadAt ?? 0) ? c : best),
    null,
  );
  if (last && Number(last.lastReadAt ?? 0) > 0) {
    if (!last.isRead) return { chapter: last, resumed: true };
    const after = ordered.slice(ordered.indexOf(last) + 1).find((c) => !c.isRead);
    return { chapter: after ?? last, resumed: true };
  }
  const firstUnread = ordered.find((c) => !c.isRead);
  return { chapter: firstUnread ?? ordered[0], resumed: ordered.some((c) => c.isRead) };
}
