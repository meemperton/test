// Switching a series to another source (like Mihon's "migrate"): find the same series on the new
// source, bring over what you've read, where you're up to, when you read it and its categories,
// then swap it into your library in place of the old copy.
//
// The engine only lets a backup restore set reading positions and "last read" times, so the move
// is done by building a small Mihon backup for the new copy and restoring it.
import { gzipSync } from "fflate";
import {
  fetchMangaAndChapters,
  getCategories,
  getRestoreStatus,
  gql,
  restoreBackup,
  refreshMangaDetails,
  searchSource,
  setInLibrary,
  type Manga,
} from "./api";
import { remapActivity } from "./activity";
import { ProtoWriter } from "./backup/proto";

export interface MigrationSource {
  id: number;
  title: string;
  sourceId: string;
  sourceName: string;
  thumbnailUrl: string | null;
}

export interface MatchResult {
  matches: Manga[];
  /** The first match is almost certainly the same series (one of its names matches exactly). */
  confident: boolean;
}

/**
 * Finds the series on another source, best match first. Sources often name a series differently
 * (one uses the Japanese title in English letters, another the English title), so besides the main
 * title this also tries the series' other names, which most sources list in the description, and
 * compares against the other names the candidates list.
 */
export async function findMatches(item: { id: number; title: string }, targetSourceId: string, query?: string): Promise<MatchResult> {
  const own = await gql<{ manga: { title: string; description: string | null } }>(
    `query($id: Int!) { manga(id: $id) { title description } }`,
    { id: item.id },
  ).catch(() => null);
  const names = uniqueNames([query ?? "", item.title, own?.manga.title ?? "", ...parseAltTitles(own?.manga.description)]);

  const found = new Map<number, { m: Manga; order: number; names: string[] }>();
  let order = 0;
  const searchFor = async (q: string) => {
    const { mangas } = await searchSource(targetSourceId, 1, q, []);
    for (const m of mangas) if (!found.has(m.id)) found.set(m.id, { m, order: order++, names: [m.title] });
  };
  const ranked = () =>
    [...found.values()]
      .map((f) => ({ ...f, score: bestSimilarity(names, f.names) }))
      .sort((a, b) => b.score - a.score || a.order - b.order);
  const sure = () => (ranked()[0]?.score ?? 0) >= 1;

  // 1. The title you searched for (or the series' own title).
  await searchFor(names[0]);
  // 2. Its other names: English-letter ones first, since most sources search those best.
  if (!sure()) {
    const others = names.slice(1).sort((a, b) => Number(isLatin(b)) - Number(isLatin(a))).slice(0, 3);
    for (const q of others) {
      await searchFor(q).catch(() => {});
      if (sure()) break;
    }
  }
  // 3. Still unsure: look at the other names the top few results list for themselves.
  if (!sure()) {
    for (const f of ranked().slice(0, 3)) {
      try {
        await refreshMangaDetails(f.m.id);
        const d = await gql<{ manga: { title: string; description: string | null } }>(
          `query($id: Int!) { manga(id: $id) { title description } }`,
          { id: f.m.id },
        );
        found.get(f.m.id)!.names = uniqueNames([d.manga.title, f.m.title, ...parseAltTitles(d.manga.description)]);
        if (sure()) break;
      } catch {
        /* this candidate's details couldn't be loaded; keep its title */
      }
    }
  }

  const list = ranked();
  return { matches: list.map((f) => f.m).slice(0, 12), confident: (list[0]?.score ?? 0) >= 1 };
}

/**
 * Pulls a series' other names out of its description. Sources write them in different ways, e.g.
 * "Alternative Titles:" / "Associated Name(s):" / "Other names:" followed by one per line or
 * separated by commas, slashes or semicolons.
 */
export function parseAltTitles(description: string | null | undefined): string[] {
  if (!description) return [];
  const lines = description.split(/\r?\n/);
  const heading = /^\s*(?:\*\*)?\s*(alt(?:ernative|ernate)?\.?\s*(?:titles?|names?)|associated\s+names?(?:\s*\(s\))?|other\s+(?:titles?|names?)|also\s+known\s+as|synonyms?|aka)\s*(?:\*\*)?\s*[:：]\s*(.*)$/i;
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(heading);
    if (!m) continue;
    const split = (t: string) => t.split(/\s*(?:[,;、]|\s\/\s|\s\|\s)\s*/);
    if (m[2].trim()) out.push(...split(m[2]));
    for (let j = i + 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (!t || /^[^:：]{1,30}[:：]\s*\S*/.test(t) && !/^[•\-*·]/.test(t)) break; // next section
      out.push(...split(t.replace(/^[•\-*·]\s*/, "")));
    }
  }
  return out.map((t) => t.trim()).filter((t) => t.length > 1 && t.length < 150);
}

function uniqueNames(list: string[]): string[] {
  const seen = new Set<string>();
  return list.filter((n) => {
    const k = normalize(n);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const isLatin = (s: string) => /^[\p{Script=Latin}\p{N}\p{P}\p{Zs}\p{S}]+$/u.test(s);

/** How alike two sets of names are: 1 when any pair matches exactly, else the best partial score. */
function bestSimilarity(a: string[], b: string[]): number {
  let best = 0;
  for (const x of a) for (const y of b) best = Math.max(best, similarity(x, y));
  return best;
}

/** 1 = same title; otherwise 0–0.95 by shared words (and one title containing the other). */
export function similarity(a: string, b: string): number {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  // Ignore extras such as "(Official)", "[Colored]" or a subtitle after a colon.
  const core = (s: string) => normalize(s.replace(/[([{【].*?[)\]}】]/g, "").split(/[:：]| - /)[0]);
  if (core(a) && core(a) === core(b)) return 0.95;
  const wa = words(a);
  const wb = words(b);
  const shared = [...wa].filter((w) => wb.has(w)).length;
  const dice = wa.size + wb.size ? (2 * shared) / (wa.size + wb.size) : 0;
  const contains = na.includes(nb) || nb.includes(na) ? 0.7 : 0;
  return Math.min(0.9, Math.max(dice * 0.9, contains));
}

function words(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w && !STOP.has(w)),
  );
}
const STOP = new Set(["the", "a", "an", "of", "no", "wa", "ga", "to", "wo", "ni", "de", "and"]);

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

const STATUS: Record<string, number> = {
  ONGOING: 1,
  COMPLETED: 2,
  LICENSED: 3,
  PUBLISHING_FINISHED: 4,
  CANCELLED: 5,
  ON_HIATUS: 6,
};

interface OldState {
  categoryIds: number[];
  chapters: { chapterNumber: number; isRead: boolean; lastPageRead: number; lastReadAt: string }[];
}

interface NewState {
  manga: {
    id: number;
    title: string;
    url: string;
    sourceId: string;
    author: string | null;
    artist: string | null;
    description: string | null;
    genre: string[];
    status: string;
  };
  chapters: { url: string; name: string; chapterNumber: number; sourceOrder: number; scanlator: string | null; uploadDate: string }[];
}

/**
 * Moves one series to `targetMangaId` (a series on the new source). Throws with a readable message
 * if something fails; the old copy stays in your library in that case.
 */
export async function migrateSeries(oldId: number, targetMangaId: number): Promise<void> {
  const old = await gql<{
    manga: { categories: { nodes: { id: number }[] }; chapters: { nodes: OldState["chapters"] } };
  }>(
    `query($id: Int!) { manga(id: $id) {
        categories { nodes { id } }
        chapters { nodes { chapterNumber isRead lastPageRead lastReadAt } }
    } }`,
    { id: oldId },
  );
  const oldState: OldState = {
    categoryIds: old.manga.categories.nodes.map((c) => c.id),
    chapters: old.manga.chapters.nodes,
  };

  // Ask the new source for the series' details and chapter list.
  await fetchMangaAndChapters(targetMangaId);
  const fresh = await gql<{ manga: NewState["manga"] & { chapters: { nodes: NewState["chapters"] } } }>(
    `query($id: Int!) { manga(id: $id) {
        id title url sourceId author artist description genre status
        chapters { nodes { url name chapterNumber sourceOrder scanlator uploadDate } }
    } }`,
    { id: targetMangaId },
  );
  const { chapters, ...manga } = fresh.manga;
  if (!chapters.nodes.length) throw new Error("The new source has no chapters for this series.");

  const categories = await getCategories();
  const backup = buildBackup({ manga, chapters: chapters.nodes }, oldState, categories);

  const job = await restoreBackup(new Blob([backup as BlobPart]), "shiori-switch-source.tachibk");
  let state = "";
  for (let i = 0; i < 120 && state !== "SUCCESS" && state !== "FAILURE"; i++) {
    await new Promise((r) => setTimeout(r, 500));
    state = (await getRestoreStatus(job).catch(() => null))?.state ?? "";
  }
  if (state !== "SUCCESS") throw new Error("The engine couldn't move your progress over.");

  // Swap: the new copy is in the library now; the old one leaves it (its progress is kept,
  // so switching back later finds it as you left it).
  await setInLibrary(targetMangaId, true);
  if (oldId !== targetMangaId) await setInLibrary(oldId, false);
  await remapActivity(oldId, targetMangaId).catch(() => {});
}

function buildBackup(next: NewState, old: OldState, categories: { id: number; name: string; order: number }[]): Uint8Array {
  // Read state by chapter number: everything up to the furthest chapter you finished counts as read.
  const numbered = old.chapters.filter((c) => c.chapterNumber >= 0);
  const readNumbers = new Set(numbered.filter((c) => c.isRead).map((c) => c.chapterNumber));
  const furthestRead = Math.max(-1, ...numbered.filter((c) => c.isRead).map((c) => c.chapterNumber));
  const byNumber = new Map<number, OldState["chapters"][number]>();
  for (const c of numbered) {
    const seen = byNumber.get(c.chapterNumber);
    // Several uploads of the same chapter: keep the one read most recently.
    if (!seen || Number(c.lastReadAt) > Number(seen.lastReadAt)) byNumber.set(c.chapterNumber, c);
  }

  const order = new Map(categories.map((c, i) => [c.id, i]));
  const w = new ProtoWriter();
  w.message(1, (m) => {
    m.intAlways(1, BigInt(next.manga.sourceId));
    m.string(2, next.manga.url, true);
    m.string(3, next.manga.title);
    m.string(4, next.manga.artist);
    m.string(5, next.manga.author);
    m.string(6, next.manga.description);
    for (const g of next.manga.genre ?? []) m.string(7, g);
    m.int(8, STATUS[next.manga.status] ?? 0);
    m.int(13, Date.now());
    for (const c of next.chapters) {
      const was = c.chapterNumber >= 0 ? byNumber.get(c.chapterNumber) : undefined;
      const read = c.chapterNumber >= 0 && (readNumbers.has(c.chapterNumber) || c.chapterNumber < furthestRead);
      m.message(16, (ch) => {
        ch.string(1, c.url, true);
        ch.string(2, c.name, true);
        ch.string(3, c.scanlator);
        ch.int(4, read);
        ch.int(6, !read && was ? was.lastPageRead : 0);
        ch.int(8, Number(c.uploadDate) || 0);
        ch.float(9, c.chapterNumber);
        ch.int(10, c.sourceOrder);
      });
    }
    for (const id of old.categoryIds) {
      const o = order.get(id);
      if (o !== undefined) m.intAlways(17, o);
    }
    m.intAlways(100, 1); // in library
    // When you last read each chapter, so History and "Continue reading" stay as they were.
    for (const c of next.chapters) {
      const was = c.chapterNumber >= 0 ? byNumber.get(c.chapterNumber) : undefined;
      const when = Number(was?.lastReadAt ?? 0);
      if (when > 0) m.message(104, (h) => h.string(1, c.url, true).intAlways(2, when * 1000));
    }
  });
  categories.forEach((c, i) => w.message(2, (cat) => cat.string(1, c.name, true).int(2, i)));
  return gzipSync(w.finish());
}
