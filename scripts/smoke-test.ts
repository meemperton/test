// Run while a Suwayomi server listens on 127.0.0.1:4567:   npx tsx scripts/smoke-test.ts
//
// 1. Calls every request the app makes and fails if the server rejects one as malformed, so a
//    Suwayomi update that renames something is caught before an installer is published.
// 2. Imports a small Eclipse-format backup end to end and checks the library, read state, page
//    position, history and categories arrived.
import { strToU8, zipSync } from "fflate";
import * as api from "../src/api";
import { planImport, readEclipseBackup, toMihonBackup } from "../src/backup/eclipse";

const MALFORMED =
  /validation error|FieldUndefined|WrongType|UnknownType|UnknownArgument|MissingFieldArgument|SubselectionRequired|Unknown type|is undefined/i;
let failures = 0;

function fail(name: string, msg: string) {
  failures++;
  console.log(`FAIL  ${name}: ${msg}`);
}

async function check(name: string, fn: () => Promise<unknown>, mustSucceed: boolean) {
  try {
    const out = await fn();
    console.log(`PASS  ${name}${Array.isArray(out) ? ` (${out.length} items)` : ""}`);
    return out;
  } catch (e) {
    const msg = (e as Error).message;
    if (MALFORMED.test(msg) || mustSucceed) fail(name, msg);
    else console.log(`PASS  ${name} (well formed; server said: ${msg.split("\n")[0].slice(0, 90)})`);
  }
}

function expect(name: string, ok: boolean, detail = "") {
  if (ok) console.log(`PASS  ${name}`);
  else fail(name, detail || "not as expected");
}

console.log("Waiting for the server…");
await api.waitForServer(300_000);

/* ---------- Every request the app makes ---------- */

await check("list repositories", api.listStores, true);
await check("refresh extensions", api.fetchExtensions, true);
await check("list sources", api.listSources, true);
await check("library", api.getLibrary, true);
await check("categories", api.getCategories, true);
await check("history", () => api.getHistory(10), true);
await check("save app data", () => api.setMeta("shiori.smoke", "1"), true);
expect("read app data back", (await api.getMeta("shiori.smoke")) === "1");
expect("missing app data is empty", (await api.getMeta("shiori.does-not-exist")) === null);

const missing = 999_999;
await check("add repository", () => api.addStore("https://invalid.invalid/repo.json"), false);
await check("remove repository", () => api.removeStore("https://invalid.invalid/repo.json"), false);
await check("install extension", () => api.changeExtension("does.not.exist", "install"), false);
await check("browse source", () => api.browseSource(String(missing), "POPULAR", 1), false);
await check("search source", () => api.searchSource(String(missing), 1, "test", [{ position: 0, triState: "INCLUDE" }]), false);
await check("source filters", () => api.getSourceFilters(String(missing)), false);
await check("manga details (refresh)", () => api.fetchMangaAndChapters(missing), false);
await check("manga details (stored)", () => api.getMangaAndChapters(missing), false);
await check("chapter pages", () => api.fetchChapterPages(missing), false);
await check("save progress", () => api.saveProgress(missing, 0, false), false);
await check("mark unread", () => api.markChapterUnread(missing), false);
await check("library toggle", () => api.setInLibrary(missing, true), false);
await check("restore status", () => api.getRestoreStatus("missing"), false);

/* ---------- Eclipse import, end to end ---------- */

const SOURCE = "eu-kanade-tachiyomi-extension-en-smoketest-1234567890123456789";
const titleId = "title-1";
const chap = (n: number) => `dex-chapter-${SOURCE}-c${n}`;
const snapshot = {
  version: 3,
  titles: [
    {
      id: titleId,
      remoteId: "/series/smoke-test",
      title: "Shiori Test Series",
      author: "Tester",
      summary: "Made by the smoke test.",
      genres: ["Romance", "Comedy"],
      publishStatus: "ongoing",
      coverUrl: "https://example.invalid/cover.jpg",
      sourceId: `repo-x-${SOURCE}`,
    },
  ],
  chapters: [1, 2, 3].map((n) => ({
    id: chap(n),
    titleId,
    remoteId: `/chapters/${n}`,
    number: n,
    title: `Chapter ${n}`,
    scanlator: "Official",
    publishedAt: "2026-01-01T00:00:00.000Z",
    sourceOrder: 3 - n, // newest first, like Mihon
  })),
  categories: [{ id: "fav", name: "Smoke favourites" }],
  libraryEntries: [{ titleId, categoryIds: ["fav"], addedAt: "2026-01-02T00:00:00.000Z" }],
  progress: [
    {
      titleId,
      chapterId: chap(3),
      currentPage: 4,
      lastReadAt: "2026-02-01T10:00:00.000Z",
      chapterProgress: {
        [chap(3)]: { chapterId: chap(3), currentPage: 4, completed: false },
      },
    },
  ],
  activity: [{ id: "a1", titleId, date: "2026-02-01", pagesRead: 5, chaptersCompleted: 1, chapterId: chap(2) }],
  sourceRepos: [],
  mainSourceId: `repo-x-${SOURCE}`,
  settings: { readingMode: "vertical", webtoonReadingMode: "webtoon" },
};
const zip = zipSync({
  "manifest.json": strToU8(JSON.stringify({ format: "eclipse", version: 1 })),
  "snapshot.json": strToU8(JSON.stringify(snapshot)),
  "activity-archive.json": strToU8("[]"),
});

const backup = readEclipseBackup(zip);
const plan = planImport(backup);
expect("eclipse plan: library", plan.libraryCount === 1, JSON.stringify(plan));
expect("eclipse plan: main source", plan.mainSourceId === "1234567890123456789", String(plan.mainSourceId));
expect("eclipse plan: extension", plan.pkgSlugs[0] === "eu-kanade-tachiyomi-extension-en-smoketest", plan.pkgSlugs.join());

try {
  const job = await api.restoreBackup(new Blob([toMihonBackup(backup, { markEarlierRead: true }) as BlobPart]), "smoke.tachibk");
  let status: api.RestoreStatus | null = null;
  for (let i = 0; i < 120; i++) {
    status = await api.getRestoreStatus(job).catch(() => null);
    if (status?.state === "SUCCESS" || status?.state === "FAILURE") break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  expect("eclipse restore finished", status?.state === "SUCCESS", JSON.stringify(status));

  const lib = await api.getLibrary();
  const series = lib.find((m) => m.title === "Shiori Test Series");
  expect("series is in the library", !!series, lib.map((m) => m.title).join(", "));
  const cats = await api.getCategories();
  const cat = cats.find((c) => c.name === "Smoke favourites");
  expect("category restored", !!cat && !!series?.categoryIds.includes(cat.id), JSON.stringify({ cats, series }));

  if (series) {
    const { chapters } = await api.getMangaAndChapters(series.id);
    const byName = Object.fromEntries(chapters.map((c) => [c.name, c]));
    expect("3 chapters restored", chapters.length === 3, String(chapters.length));
    expect("earlier chapters marked read", !!byName["Chapter 1"]?.isRead && !!byName["Chapter 2"]?.isRead, JSON.stringify(byName));
    expect("current chapter unread", byName["Chapter 3"] && !byName["Chapter 3"].isRead, JSON.stringify(byName["Chapter 3"]));
    expect("page position restored", byName["Chapter 3"]?.lastPageRead === 4, JSON.stringify(byName["Chapter 3"]));
    expect("oldest chapter first by order", byName["Chapter 1"].sourceOrder < byName["Chapter 3"].sourceOrder, JSON.stringify(chapters.map((c) => [c.name, c.sourceOrder])));
    const history = await api.getHistory(50);
    expect("history restored", history.some((h) => h.manga.id === series.id), `${history.length} history items`);

    // Library toggling and read state round-trip.
    await check("remove from library", () => api.setInLibrary(series.id, false), true);
    await check("add to library", () => api.setInLibrary(series.id, true), true);
    await check("mark unread", () => api.markChapterUnread(byName["Chapter 1"].id), true);
    await check("mark read", () => api.saveProgress(byName["Chapter 1"].id, 0, true), true);
  }
} catch (e) {
  fail("eclipse import", (e as Error).message);
}

/* ---------- Export ---------- */

try {
  const url = await api.createBackup();
  const res = await fetch(url);
  const size = (await res.arrayBuffer()).byteLength;
  expect("export backup", res.ok && size > 50, `${res.status}, ${size} bytes`);
} catch (e) {
  fail("export backup", (e as Error).message);
}

if (failures) {
  console.log(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll checks passed.");
