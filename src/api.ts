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
  author?: string | null;
  artist?: string | null;
  description?: string | null;
  genre?: string[];
  status?: string;
  sourceId?: string;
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

export class ApiError extends Error {}

async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/api/graphql`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
  } catch {
    throw new ApiError("Can't reach the manga engine. It may still be starting.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok && !body) throw new ApiError(`The manga engine answered with an error (${res.status}).`);
  if (body?.errors?.length) throw new ApiError(body.errors.map((e: { message: string }) => e.message).join("\n"));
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

const MANGA_FIELDS = "id title thumbnailUrl author artist description genre status sourceId realUrl";
const CHAPTER_FIELDS = "id name chapterNumber scanlator uploadDate sourceOrder isRead lastPageRead pageCount";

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

export async function saveProgress(chapterId: number, lastPageRead: number, isRead: boolean): Promise<void> {
  await gql(
    `mutation($id: Int!, $patch: UpdateChapterPatchInput!) {
       updateChapter(input: { id: $id, patch: $patch }) { chapter { id } }
     }`,
    { id: chapterId, patch: isRead ? { lastPageRead, isRead: true } : { lastPageRead } },
  );
}
