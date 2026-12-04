// Talks to the bundled Suwayomi server, which runs Mihon/Tachiyomi extensions on the PC.
import { invoke } from "@tauri-apps/api/core";

export interface ExtensionStore {
  name: string;
  indexUrl: string;
}

export interface Extension {
  pkgName: string;
  name: string;
  lang: string;
  versionName: string;
  iconUrl: string;
  isNsfw: boolean;
  isInstalled: boolean;
  hasUpdate: boolean;
  isObsolete: boolean;
}

export interface Source {
  id: string;
  name: string;
  displayName: string;
  lang: string;
  iconUrl: string;
  supportsLatest: boolean;
  isNsfw: boolean;
}

export interface Manga {
  id: number;
  title: string;
  thumbnailUrl: string | null;
  inLibrary?: boolean;
  unreadCount?: number;
  /** Seconds since chapters were last fetched from the source (null if never). */
  chaptersAge?: string | null;
  author?: string | null;
  artist?: string | null;
  description?: string | null;
  genre?: string[];
  status?: string;
  sourceId?: string;
  source?: { name: string } | null;
  realUrl?: string | null;
}

export interface Chapter {
  id: number;
  name: string;
  chapterNumber: number;
  scanlator: string | null;
  uploadDate: string;
  sourceOrder: number;
  isRead: boolean;
  lastPageRead: number;
  pageCount: number;
  lastReadAt?: string; // seconds, as a string
}

let baseUrl = "http://127.0.0.1:4567";

/** Asks the desktop shell which address the bundled server listens on. */
export async function initServerUrl(): Promise<void> {
  try {
    baseUrl = await invoke<string>("server_url");
  } catch {
    // Running in a normal browser during development: keep the default address.
  }
}

/** Turns a server-relative path such as /api/v1/manga/1/thumbnail into a full address. */
export function serverAsset(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  if (/^https?:\/\//.test(path)) return path;
  return baseUrl + path;
}

export class ApiError extends Error {
  /** "engine": the engine is unreachable · "timeout": we gave up waiting · "source": the source or request failed. */
  constructor(
    message: string,
    readonly kind: "engine" | "timeout" | "source" = "source",
  ) {
    super(message);
  }
}

/* ---------- Is the engine reachable? (for the "reconnecting" banner) ---------- */

let engineUp = true;
const engineListeners = new Set<(up: boolean) => void>();

export function isEngineUp(): boolean {
  return engineUp;
}

export function onEngineStatus(fn: (up: boolean) => void): () => void {
  engineListeners.add(fn);
  return () => engineListeners.delete(fn);
}

function setEngineUp(up: boolean) {
  if (up === engineUp) return;
  engineUp = up;
  engineListeners.forEach((fn) => fn(up));
  if (up) flushPendingProgress();
}

/* ---------- Requests ---------- */

/** Requests that go out to a source's website can be slow; others are answered by the engine itself. */
const SLOW_REQUEST = /fetch[A-Z]|updateExtension|updateLibrary|addExtensionStore|createBackup|restoreBackup/;
const SOURCE_TIMEOUT_MS = 45_000;
const ENGINE_TIMEOUT_MS = 20_000;
const MALFORMED = /validation error|FieldUndefined|WrongType|UnknownType|UnknownArgument|MissingFieldArgument|SubselectionRequired/i;

/** Turns engine and website errors into something a person can act on. */
export function humanizeError(raw: string): string {
  if (MALFORMED.test(raw)) return raw; // a bug in the app: keep the details
  const msg = raw.replace(/Exception while fetching data \([^)]*\) : /g, "").trim();
  if (/timeout|timed out/i.test(msg)) return "The source took too long to respond. Try again in a moment.";
  if (/UnknownHost|No such host|Unable to resolve|ConnectException|failed to connect|Network is unreachable/i.test(msg))
    return "Couldn't reach the source's website. Check your internet connection.";
  if (/\b403\b|cloudflare|cf_clearance|challenge/i.test(msg))
    return "The source's website blocked the request (Cloudflare protection). Try again later.";
  if (/HTTP error 404|\b404 Not Found|status(?: code)?:? 404\b/i.test(msg)) return "The source couldn't find this. It may have moved; refreshing the series can help.";
  if (/HTTP error 5\d\d|\b5\d\d (?:Internal|Bad Gateway|Service Unavailable|Gateway)|status(?: code)?:? 5\d\d\b/i.test(msg)) return "The source's website is having problems right now. Try again later.";
  if (/Collection is empty|declared as a non null type|Source not found|No source/i.test(msg))
    return "This isn't available. The source may not be installed, or may need an update.";
  return msg || "Something went wrong.";
}

export async function gql<T>(query: string, variables: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
  const ms = timeoutMs ?? (SLOW_REQUEST.test(query) ? SOURCE_TIMEOUT_MS : ENGINE_TIMEOUT_MS);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/api/graphql`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
      signal: ctrl.signal,
    });
  } catch {
    if (ctrl.signal.aborted) throw new ApiError("This is taking too long. The source may be slow or down; try again.", "timeout");
    setEngineUp(false);
    throw new ApiError("Can't reach the manga engine.", "engine");
  } finally {
    clearTimeout(timer);
  }
  setEngineUp(true);
  const body = await res.json().catch(() => null);
  if (!res.ok && !body) throw new ApiError(`The manga engine answered with an error (${res.status}).`);
  if (body?.errors?.length) {
    throw new ApiError(humanizeError(body.errors.map((e: { message: string }) => e.message).join("\n")));
  }
  return body.data as T;
}

/** Resolves once the server answers, or throws after the timeout. */
export async function waitForServer(timeoutMs = 120_000, onTick?: (secs: number) => void): Promise<void> {
  const start = Date.now();
  for (;;) {
    try {
      await gql<{ aboutServer: { version: string } }>("query { aboutServer { version } }");
      return;
    } catch (e) {
      const elapsed = Date.now() - start;
      if (elapsed > timeoutMs) {
        throw new ApiError(`The manga engine didn't start in time. Last answer: ${(e as Error).message}`);
      }
      onTick?.(Math.round(elapsed / 1000));
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

/* ---------- Extension repositories ---------- */

export async function listStores(): Promise<ExtensionStore[]> {
  const d = await gql<{ extensionStores: { nodes: ExtensionStore[] } }>(
    "query { extensionStores { nodes { name indexUrl } } }",
  );
  return d.extensionStores.nodes;
}

export async function addStore(indexUrl: string): Promise<void> {
  await gql(
    `mutation($url: String!) { addExtensionStore(input: { indexUrl: $url }) { extensionStore { indexUrl } } }`,
    { url: indexUrl.trim() },
  );
}

export async function removeStore(indexUrl: string): Promise<void> {
  await gql(
    `mutation($url: String!) { removeExtensionStore(input: { indexUrl: $url }) { clientMutationId } }`,
    { url: indexUrl },
  );
}

/* ---------- Extensions ---------- */

const EXT_FIELDS = "pkgName name lang versionName iconUrl isNsfw isInstalled hasUpdate isObsolete";

/** Refreshes the list from every repository and returns all known extensions. */
export async function fetchExtensions(): Promise<Extension[]> {
  const d = await gql<{ fetchExtensions: { extensions: Extension[] } }>(
    `mutation { fetchExtensions(input: {}) { extensions { ${EXT_FIELDS} } } }`,
  );
  return d.fetchExtensions.extensions;
}

export async function changeExtension(
  pkgName: string,
  action: "install" | "update" | "uninstall",
): Promise<Extension | null> {
  const d = await gql<{ updateExtension: { extension: Extension | null } }>(
    `mutation($id: String!, $patch: UpdateExtensionPatchInput!) {
       updateExtension(input: { id: $id, patch: $patch }) { extension { ${EXT_FIELDS} } }
     }`,
    { id: pkgName, patch: { [action]: true } },
  );
  return d.updateExtension.extension;
}

/* ---------- Sources ---------- */

export async function listSources(): Promise<Source[]> {
  const d = await gql<{ sources: { nodes: Source[] } }>(
    "query { sources { nodes { id name displayName lang iconUrl supportsLatest isNsfw } } }",
  );
  // "Local source" (id 0) is for files on disk; it comes in a later stage.
  return d.sources.nodes.filter((s) => s.id !== "0");
}

export type BrowseMode = "POPULAR" | "LATEST" | "SEARCH";

export async function browseSource(
  sourceId: string,
  mode: BrowseMode,
  page: number,
  query?: string,
): Promise<{ mangas: Manga[]; hasNextPage: boolean }> {
  const d = await gql<{ fetchSourceManga: { mangas: Manga[]; hasNextPage: boolean } }>(
    `mutation($source: LongString!, $type: FetchSourceMangaType!, $page: Int!, $query: String) {
       fetchSourceManga(input: { source: $source, type: $type, page: $page, query: $query }) {
         hasNextPage
         mangas { id title thumbnailUrl }
       }
     }`,
    { source: sourceId, type: mode, page, query: query || null },
  );
  return d.fetchSourceManga;
}

/* ---------- Manga and chapters ---------- */

const MANGA_FIELDS = "id title thumbnailUrl author artist description genre status sourceId source { name } realUrl inLibrary chaptersAge";
const CHAPTER_FIELDS = "id name chapterNumber scanlator uploadDate sourceOrder isRead lastPageRead pageCount lastReadAt";

/** Gets fresh details and chapters from the source. */
export async function fetchMangaAndChapters(id: number): Promise<{ manga: Manga; chapters: Chapter[] }> {
  const d = await gql<{ fetchMangaAndChapters: { manga: Manga; chapters: Chapter[] } }>(
    `mutation($id: Int!) {
       fetchMangaAndChapters(input: { id: $id, fetchManga: true, fetchChapters: true }) {
         manga { ${MANGA_FIELDS} }
         chapters { ${CHAPTER_FIELDS} }
       }
     }`,
    { id },
  );
  return d.fetchMangaAndChapters;
}

/** Gets what's already stored, without asking the source again. */
export async function getMangaAndChapters(id: number): Promise<{ manga: Manga; chapters: Chapter[] }> {
  const d = await gql<{ manga: Manga & { chapters: { nodes: Chapter[] } } }>(
    `query($id: Int!) { manga(id: $id) { ${MANGA_FIELDS} chapters { nodes { ${CHAPTER_FIELDS} } } } }`,
    { id },
  );
  const { chapters, ...manga } = d.manga;
  return { manga, chapters: chapters.nodes };
}

export async function fetchChapterPages(chapterId: number): Promise<string[]> {
  const d = await gql<{ fetchChapterPages: { pages: string[] } }>(
    `mutation($id: Int!) { fetchChapterPages(input: { chapterId: $id }) { pages } }`,
    { id: chapterId },
  );
  return d.fetchChapterPages.pages;
}

function sendProgress(chapterId: number, lastPageRead: number, isRead: boolean) {
  return gql(
    `mutation($id: Int!, $patch: UpdateChapterPatchInput!) {
       updateChapter(input: { id: $id, patch: $patch }) { chapter { id } }
     }`,
    { id: chapterId, patch: isRead ? { lastPageRead, isRead: true } : { lastPageRead } },
  );
}

/* Reading progress that couldn't be saved (engine unreachable) waits here and is sent later. */
const PENDING_KEY = "shiori.pendingProgress";
type PendingProgress = Record<string, { lastPageRead: number; isRead: boolean }>;

function readPending(): PendingProgress {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY) ?? "{}");
  } catch {
    return {};
  }
}
function writePending(p: PendingProgress) {
  try {
    if (Object.keys(p).length) localStorage.setItem(PENDING_KEY, JSON.stringify(p));
    else localStorage.removeItem(PENDING_KEY);
  } catch {
    /* storage unavailable */
  }
}

export async function saveProgress(chapterId: number, lastPageRead: number, isRead: boolean): Promise<void> {
  try {
    await sendProgress(chapterId, lastPageRead, isRead);
    const p = readPending();
    if (p[chapterId]) {
      delete p[chapterId];
      writePending(p);
    }
  } catch (e) {
    if (e instanceof ApiError && e.kind !== "source") {
      const p = readPending();
      p[chapterId] = { lastPageRead, isRead: isRead || !!p[chapterId]?.isRead };
      writePending(p);
    }
    throw e;
  }
}

/** Sends any progress saved while the engine was unreachable. */
export async function flushPendingProgress(): Promise<void> {
  const p = readPending();
  for (const [id, v] of Object.entries(p)) {
    try {
      await sendProgress(Number(id), v.lastPageRead, v.isRead);
      delete p[id];
    } catch (e) {
      if (!(e instanceof ApiError) || e.kind !== "source") break; // still unreachable: try again later
      delete p[id]; // the chapter no longer exists
    }
  }
  writePending(p);
}

/* ---------- Library ---------- */

export async function setInLibrary(mangaId: number, inLibrary: boolean): Promise<void> {
  await gql(
    `mutation($id: Int!, $v: Boolean!) { updateManga(input: { id: $id, patch: { inLibrary: $v } }) { manga { id } } }`,
    { id: mangaId, v: inLibrary },
  );
}

export interface LibraryManga extends Manga {
  unreadCount: number;
  lastReadAt: number; // seconds, 0 if never read
  categoryIds: number[];
  sourceName: string;
}

export async function getLibrary(): Promise<LibraryManga[]> {
  const d = await gql<{
    mangas: {
      nodes: (Manga & {
        unreadCount: number;
        latestReadChapter: { lastReadAt: string } | null;
        categories: { nodes: { id: number }[] };
        source: { name: string } | null;
      })[];
    };
  }>(
    `query { mangas(condition: { inLibrary: true }) { nodes {
        id title thumbnailUrl unreadCount genre sourceId
        source { name }
        latestReadChapter { lastReadAt }
        categories { nodes { id } }
    } } }`,
  );
  return d.mangas.nodes.map((m) => ({
    ...m,
    lastReadAt: Number(m.latestReadChapter?.lastReadAt ?? 0),
    categoryIds: m.categories.nodes.map((c) => c.id),
    // A source that's no longer installed has no name: show that instead of nothing.
    sourceName: m.source?.name ?? "Source not installed",
  }));
}

export interface Category {
  id: number;
  name: string;
  order: number;
}

export async function getCategories(): Promise<Category[]> {
  const d = await gql<{ categories: { nodes: Category[] } }>("query { categories { nodes { id name order } } }");
  return d.categories.nodes.filter((c) => c.id !== 0).sort((a, b) => a.order - b.order);
}

/* ---------- History ---------- */

export interface HistoryItem {
  chapter: Chapter & { lastReadAt: string };
  manga: Manga;
}

/** Recently read chapters, newest first. */
export async function getHistory(limit = 200): Promise<HistoryItem[]> {
  const d = await gql<{ chapters: { nodes: (Chapter & { lastReadAt: string; manga: Manga })[] } }>(
    `query($first: Int!) {
       chapters(filter: { lastReadAt: { greaterThan: "0" } }, order: [{ by: LAST_READ_AT, byType: DESC }], first: $first) {
         nodes { ${CHAPTER_FIELDS} manga { id title thumbnailUrl inLibrary } }
       }
     }`,
    { first: limit },
  );
  return d.chapters.nodes.map(({ manga, ...chapter }) => ({ chapter, manga }));
}

/* ---------- Search filters ---------- */

export type Filter =
  | { type: "HeaderFilter"; name: string }
  | { type: "SeparatorFilter"; name: string }
  | { type: "SelectFilter"; name: string; values: string[]; default: number }
  | { type: "TextFilter"; name: string; default: string }
  | { type: "CheckBoxFilter"; name: string; default: boolean }
  | { type: "TriStateFilter"; name: string; default: TriState }
  | { type: "SortFilter"; name: string; values: string[]; default: { index: number; ascending: boolean } | null }
  | { type: "GroupFilter"; name: string; filters: Filter[] };
export type TriState = "IGNORE" | "INCLUDE" | "EXCLUDE";

export interface FilterChange {
  position: number;
  selectState?: number;
  textState?: string;
  checkBoxState?: boolean;
  triState?: TriState;
  sortState?: { index: number; ascending: boolean };
  groupChange?: FilterChange;
}

const LEAF_FILTER_FIELDS = `
  type: __typename
  ... on HeaderFilter { name }
  ... on SeparatorFilter { name }
  ... on SelectFilter { name values selectDefault: default }
  ... on TextFilter { name textDefault: default }
  ... on CheckBoxFilter { name checkDefault: default }
  ... on TriStateFilter { name triDefault: default }
  ... on SortFilter { name values sortDefault: default { index ascending } }`;

type RawFilter = Record<string, unknown> & { type: Filter["type"]; name: string; filters?: RawFilter[] };

function normalizeFilter(f: RawFilter): Filter {
  switch (f.type) {
    case "SelectFilter":
      return { type: f.type, name: f.name, values: f.values as string[], default: f.selectDefault as number };
    case "TextFilter":
      return { type: f.type, name: f.name, default: (f.textDefault as string) ?? "" };
    case "CheckBoxFilter":
      return { type: f.type, name: f.name, default: Boolean(f.checkDefault) };
    case "TriStateFilter":
      return { type: f.type, name: f.name, default: (f.triDefault as TriState) ?? "IGNORE" };
    case "SortFilter":
      return { type: f.type, name: f.name, values: f.values as string[], default: (f.sortDefault as never) ?? null };
    case "GroupFilter":
      return { type: f.type, name: f.name, filters: (f.filters ?? []).map(normalizeFilter) };
    default:
      return { type: f.type as "HeaderFilter", name: f.name };
  }
}

/** The search options (genres, sort order…) a source offers. */
export async function getSourceFilters(sourceId: string): Promise<Filter[]> {
  const d = await gql<{ source: { filters: RawFilter[] } }>(
    `query($id: LongString!) { source(id: $id) { filters {
        ${LEAF_FILTER_FIELDS}
        ... on GroupFilter { name filters { ${LEAF_FILTER_FIELDS} } }
    } } }`,
    { id: sourceId },
  );
  return d.source.filters.map(normalizeFilter);
}

/** Search a source by text and/or filters. */
export async function searchSource(
  sourceId: string,
  page: number,
  query: string,
  filters: FilterChange[],
): Promise<{ mangas: Manga[]; hasNextPage: boolean }> {
  const d = await gql<{ fetchSourceManga: { mangas: Manga[]; hasNextPage: boolean } }>(
    `mutation($source: LongString!, $page: Int!, $query: String, $filters: [FilterChangeInput!]) {
       fetchSourceManga(input: { source: $source, type: SEARCH, page: $page, query: $query, filters: $filters }) {
         hasNextPage
         mangas { id title thumbnailUrl inLibrary }
       }
     }`,
    { source: sourceId, page, query: query || null, filters: filters.length ? filters : null },
  );
  return d.fetchSourceManga;
}

/* ---------- App data stored on the engine (settings, reading activity) ---------- */

export async function getMeta(key: string): Promise<string | null> {
  const d = await gql<{ metas: { nodes: { value: string }[] } }>(
    `query($key: String!) { metas(condition: { key: $key }) { nodes { value } } }`,
    { key },
  );
  return d.metas.nodes[0]?.value ?? null;
}

export async function setMeta(key: string, value: string): Promise<void> {
  await gql(
    `mutation($key: String!, $value: String!) { setGlobalMeta(input: { meta: { key: $key, value: $value } }) { meta { key } } }`,
    { key, value },
  );
}

/*
 * The engine stores at most 4096 characters per value, and reading activity outgrows that after a
 * few weeks. Long values are split into parts: the main key then holds "shiori-parts:<count>" and
 * the text lives in "<key>#0", "<key>#1", …. Short values are stored as they are.
 */
const PART_SIZE = 4000;
const PARTS_PREFIX = "shiori-parts:";

export async function getLargeMeta(key: string): Promise<string | null> {
  const head = await getMeta(key);
  if (!head?.startsWith(PARTS_PREFIX)) return head;
  const count = Number(head.slice(PARTS_PREFIX.length));
  const d = await gql<{ metas: { nodes: { key: string; value: string }[] } }>(
    `query($keys: [String!]) { metas(filter: { key: { in: $keys } }) { nodes { key value } } }`,
    { keys: Array.from({ length: count }, (_, i) => `${key}#${i}`) },
  );
  const byKey = new Map(d.metas.nodes.map((n) => [n.key, n.value]));
  let text = "";
  for (let i = 0; i < count; i++) {
    const part = byKey.get(`${key}#${i}`);
    if (part === undefined) throw new ApiError("Some saved app data is incomplete.");
    text += part;
  }
  return text;
}

export async function setLargeMeta(key: string, value: string): Promise<void> {
  const metas =
    value.length <= PART_SIZE
      ? [{ key, value }]
      : (() => {
          const parts: { key: string; value: string }[] = [];
          for (let i = 0; i * PART_SIZE < value.length; i++) {
            parts.push({ key: `${key}#${i}`, value: value.slice(i * PART_SIZE, (i + 1) * PART_SIZE) });
          }
          return [...parts, { key, value: PARTS_PREFIX + parts.length }];
        })();
  // One request, so the engine saves the parts and the header together.
  await gql(
    `mutation($metas: [MetaInput!]!) { setGlobalMetas(input: { metas: $metas }) { metas { key } } }`,
    { metas },
  );
}

/** Asks the source for a series' details again (e.g. to replace a cover address that doesn't work). */
export async function refreshMangaDetails(id: number): Promise<void> {
  await gql(`mutation($id: Int!) { fetchManga(input: { id: $id }) { manga { id } } }`, { id });
}

/* ---------- Backups ---------- */

export interface RestoreStatus {
  state: string;
  totalManga: number;
  mangaProgress: number;
}

/** Sends a Mihon/Tachiyomi-format backup (.tachibk) to the engine and returns the restore job id. */
export async function restoreBackup(file: Blob, filename = "backup.tachibk"): Promise<string> {
  const form = new FormData();
  form.append(
    "operations",
    JSON.stringify({
      query: `mutation($backup: Upload!) { restoreBackup(input: { backup: $backup }) { id status { state totalManga mangaProgress } } }`,
      variables: { backup: null },
    }),
  );
  form.append("map", JSON.stringify({ "0": ["variables.backup"] }));
  form.append("0", file, filename);
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/api/graphql`, { method: "POST", body: form });
  } catch {
    throw new ApiError("Can't reach the manga engine.");
  }
  const body = await res.json().catch(() => null);
  if (body?.errors?.length) throw new ApiError(body.errors.map((e: { message: string }) => e.message).join("\n"));
  if (!body?.data?.restoreBackup?.id) throw new ApiError(`Restore didn't start (${res.status}).`);
  return body.data.restoreBackup.id;
}

export async function getRestoreStatus(id: string): Promise<RestoreStatus | null> {
  const d = await gql<{ restoreStatus: RestoreStatus | null }>(
    `query($id: String!) { restoreStatus(id: $id) { state totalManga mangaProgress } }`,
    { id },
  );
  return d.restoreStatus;
}

/** Creates a full backup and returns a download address for it. */
export async function createBackup(): Promise<string> {
  const d = await gql<{ createBackup: { url: string } }>("mutation { createBackup(input: {}) { url } }");
  return serverAsset(d.createBackup.url)!;
}

export async function markChapterUnread(chapterId: number): Promise<void> {
  await gql(
    `mutation($id: Int!) { updateChapter(input: { id: $id, patch: { isRead: false, lastPageRead: 0 } }) { chapter { id } } }`,
    { id: chapterId },
  );
}

/* ---------- Updates ---------- */

/** Updates every extension that has a newer version. Returns how many were updated. */
export async function updateAllExtensions(): Promise<number> {
  const exts = await fetchExtensions();
  const ids = exts.filter((e) => e.isInstalled && e.hasUpdate).map((e) => e.pkgName);
  if (!ids.length) return 0;
  await gql(
    `mutation($ids: [String!]!) { updateExtensions(input: { ids: $ids, patch: { update: true } }) { extensions { pkgName } } }`,
    { ids },
  );
  return ids.length;
}

export interface LibraryUpdateProgress {
  running: boolean;
  total: number;
  finished: number;
}

/** Starts checking every library series for new chapters. */
export async function startLibraryUpdate(): Promise<void> {
  await gql(`mutation { updateLibrary(input: { categories: null }) { updateStatus { jobsInfo { isRunning } } } }`);
}

export async function getLibraryUpdateProgress(): Promise<LibraryUpdateProgress> {
  const d = await gql<{ libraryUpdateStatus: { jobsInfo: { isRunning: boolean; totalJobs: number; finishedJobs: number } } }>(
    `query { libraryUpdateStatus { jobsInfo { isRunning totalJobs finishedJobs } } }`,
  );
  const j = d.libraryUpdateStatus.jobsInfo;
  return { running: j.isRunning, total: j.totalJobs, finished: j.finishedJobs };
}

/* ---------- New chapters (the Updates screen) ---------- */

export interface ChapterUpdate {
  chapter: Chapter & { fetchedAt: string };
  manga: { id: number; title: string; thumbnailUrl: string | null; inLibraryAt: string; chapters: { totalCount: number } };
}

/** Library chapters the engine first saw after `since` (seconds), newest first. */
export async function getChapterUpdates(since: number, limit = 400): Promise<ChapterUpdate[]> {
  const d = await gql<{ chapters: { nodes: (Chapter & { fetchedAt: string; manga: ChapterUpdate["manga"] })[] } }>(
    `query($since: LongString!, $first: Int!) {
       chapters(
         filter: { inLibrary: { equalTo: true }, fetchedAt: { greaterThan: $since } }
         order: [{ by: FETCHED_AT, byType: DESC }]
         first: $first
       ) {
         nodes { ${CHAPTER_FIELDS} fetchedAt manga { id title thumbnailUrl inLibraryAt chapters { totalCount } } }
       }
     }`,
    { since: String(Math.floor(since)), first: limit },
  );
  return d.chapters.nodes.map(({ manga, ...chapter }) => ({ chapter, manga }));
}

/** Marks several chapters read or unread at once. */
export async function setChaptersRead(ids: number[], isRead: boolean): Promise<void> {
  if (!ids.length) return;
  await gql(
    `mutation($ids: [Int!]!, $read: Boolean!) { updateChapters(input: { ids: $ids, patch: { isRead: $read } }) { chapters { id } } }`,
    { ids, read: isRead },
  );
}

/* ---------- Storage ---------- */

export interface StorageInfo {
  cacheBytes: number;
  dataBytes: number;
  engineRamBytes: number;
  memoryLimitMb: number;
  memoryChoices: number[];
  dataDir: string;
}

/** Disk and memory use, from the desktop shell (null when running in a browser). */
export async function getStorageInfo(): Promise<StorageInfo | null> {
  try {
    return await invoke<StorageInfo>("storage_info");
  } catch {
    return null;
  }
}

export async function setMemoryLimit(mb: number): Promise<void> {
  await invoke("set_memory_limit", { mb });
}

/** Deletes cached pages and covers (they're downloaded again when needed). */
export async function clearImageCache(): Promise<void> {
  await gql(
    `mutation { clearCachedImages(input: { cachedPages: true, cachedThumbnails: true }) { cachedPages cachedThumbnails } }`,
  );
}

/* ---------- Categories ---------- */

export async function createCategory(name: string): Promise<void> {
  await gql(`mutation($name: String!) { createCategory(input: { name: $name }) { category { id } } }`, { name: name.trim() });
}

export async function renameCategory(id: number, name: string): Promise<void> {
  await gql(`mutation($id: Int!, $name: String!) { updateCategory(input: { id: $id, patch: { name: $name } }) { category { id } } }`, {
    id,
    name: name.trim(),
  });
}

export async function deleteCategory(id: number): Promise<void> {
  await gql(`mutation($id: Int!) { deleteCategory(input: { categoryId: $id }) { category { id } } }`, { id });
}

/** Moves a category to a new position (1 = first). */
export async function moveCategory(id: number, position: number): Promise<void> {
  await gql(`mutation($id: Int!, $pos: Int!) { updateCategoryOrder(input: { id: $id, position: $pos }) { categories { id } } }`, {
    id,
    pos: position,
  });
}

export async function getMangaCategoryIds(mangaId: number): Promise<number[]> {
  const d = await gql<{ manga: { categories: { nodes: { id: number }[] } } }>(
    `query($id: Int!) { manga(id: $id) { categories { nodes { id } } } }`,
    { id: mangaId },
  );
  return d.manga.categories.nodes.map((c) => c.id).filter((id) => id !== 0);
}

/** Puts a series in exactly these categories. */
export async function setMangaCategories(mangaId: number, categoryIds: number[]): Promise<void> {
  await gql(
    `mutation($id: Int!, $ids: [Int!]) {
       updateMangaCategories(input: { id: $id, patch: { clearCategories: true, addToCategories: $ids } }) { manga { id } }
     }`,
    { id: mangaId, ids: categoryIds },
  );
}

/* ---------- Position within a page (for tall webtoon pages) ---------- */

const OFFSET_KEY = "shiori.pageOffset";

/** How far down the saved page you were, from 0 (top) to 1 (bottom). */
export async function getPageOffset(chapterId: number): Promise<number> {
  const d = await gql<{ chapter: { meta: { key: string; value: string }[] } }>(
    `query($id: Int!) { chapter(id: $id) { meta { key value } } }`,
    { id: chapterId },
  );
  const v = Number(d.chapter.meta.find((m) => m.key === OFFSET_KEY)?.value);
  return v >= 0 && v <= 1 ? v : 0;
}

export async function setPageOffset(chapterId: number, offset: number): Promise<void> {
  await gql(
    `mutation($id: Int!, $key: String!, $value: String!) {
       setChapterMeta(input: { meta: { chapterId: $id, key: $key, value: $value } }) { meta { key } }
     }`,
    { id: chapterId, key: OFFSET_KEY, value: offset.toFixed(3) },
  );
}

/* ---------- Engine health ---------- */

export interface EngineStatus {
  managed: boolean;
  running: boolean;
  exitCode: number | null;
}

/** Whether the engine process is still running (null when not in the desktop app). */
export async function getEngineStatus(): Promise<EngineStatus | null> {
  try {
    return await invoke<EngineStatus>("engine_status");
  } catch {
    return null;
  }
}

/** Restarts the engine and waits until it answers again. */
export async function restartEngine(): Promise<void> {
  baseUrl = await invoke<string>("restart_engine");
  await waitForServer(180_000);
}

/** A cheap request to check the engine is answering. */
export async function pingEngine(): Promise<boolean> {
  try {
    await gql("query { aboutServer { version } }", {}, 5_000);
    return true;
  } catch {
    return false;
  }
}
