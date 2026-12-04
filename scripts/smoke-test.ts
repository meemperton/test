// Run while a Suwayomi server listens on 127.0.0.1:4567:   npx tsx scripts/smoke-test.ts
//
// 1. Calls every request the app makes and fails if the server rejects one as malformed, so a
//    Suwayomi update that renames something is caught before an installer is published.
// 2. Imports a small Eclipse-format backup end to end and checks the library, read state, page
//    position, history and categories arrived.
import { strToU8, zipSync } from "fflate";
import * as api from "../src/api";
import { planImport, readEclipseBackup, toMihonBackup } from "../src/backup/eclipse";
import { findMatches, parseAltTitles, similarity } from "../src/migrate";
import { filterUpdates } from "../src/newChapters";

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

/* ---------- Plain-English errors ---------- */

const h = api.humanizeError;
expect("error: no internet", /internet connection/.test(h("Exception while fetching data (/x) : java.net.UnknownHostException: site.com")));
expect("error: cloudflare", /Cloudflare/.test(h("HTTP error 403")));
expect("error: timeout", /too long/.test(h("java.net.SocketTimeoutException: timeout")));
expect("error: site down", /having problems/.test(h("HTTP error 503")));
expect("error: app bugs keep details", /Validation error/.test(h("Validation error (FieldUndefined@[x])")));
expect("error: real 404", /couldn't find/.test(h("HTTP error 404")));
expect("error: 404 inside data isn't a missing page", !/couldn't find/.test(h('Value can\'t be stored ... {"pages":404,"minutes":500} (6438 > 4096)')));

/* ---------- Switching source: matching series that are named differently ---------- */

expect(
  "other names: WeebCentral style",
  JSON.stringify(parseAltTitles("Story.\n\nAssociated Name(s):\n- Frieren: Beyond Journey's End\n- 葬送のフリーレン")) ===
    JSON.stringify(["Frieren: Beyond Journey's End", "葬送のフリーレン"]),
);
expect("other names: MangaDex style", parseAltTitles("x\n\nAlternative Titles:\n• Kimetsu no Yaiba\n• 鬼滅の刃").includes("Kimetsu no Yaiba"));
expect("other names: comma list", parseAltTitles("Alternative Names: Oshi no Ko, My Star\nStatus: x").length === 2);
expect("other names: none in plain text", parseAltTitles("Akame ga Kill is a story about...").length === 0);
expect("titles: extras ignored", similarity("Kimetsu no Yaiba", "Kimetsu no Yaiba (Official)") > 0.9);
expect("titles: different series score low", similarity("One Piece", "One Punch-Man") < 0.6);

// Which chapters the Updates screen counts as new.
{
  const u = (manga: number, fetchedAt: number, inLibraryAt: number, total: number, id: number) =>
    ({
      chapter: { id, fetchedAt: String(fetchedAt) },
      manga: { id: manga, inLibraryAt: String(inLibraryAt), chapters: { totalCount: total } },
    }) as unknown as api.ChapterUpdate;
  const one = filterUpdates([u(1, 500, 100, 40, 1)]);
  expect("updates: new chapter after adding counts", one.length === 1);
  expect("updates: chapters known before adding don't count", filterUpdates([u(1, 90, 100, 40, 1)]).length === 0);
  const firstLoad = Array.from({ length: 30 }, (_, i) => u(2, 500, 100, 33, i));
  expect("updates: a series' first full chapter list doesn't count", filterUpdates(firstLoad).length === 0);
  const burst = Array.from({ length: 6 }, (_, i) => u(3, 500, 100, 300, i));
  expect("updates: several new chapters of a long series count", filterUpdates(burst).length === 6);
}

/* ---------- Every request the app makes ---------- */

await check("list repositories", api.listStores, true);
await check("refresh extensions", api.fetchExtensions, true);
await check("list sources", api.listSources, true);
await check("library", api.getLibrary, true);
await check("categories", api.getCategories, true);
await check("history", () => api.getHistory(10), true);
await check("new chapters (Updates)", () => api.getChapterUpdates(0, 20), true);
await check("mark chapters read (none)", () => api.setChaptersRead([], true), true);
await check("save app data", () => api.setMeta("shiori.smoke", "1"), true);
expect("read app data back", (await api.getMeta("shiori.smoke")) === "1");
expect("missing app data is empty", (await api.getMeta("shiori.does-not-exist")) === null);
// Values over the engine's 4096-character limit (reading activity grows past it) are split in parts.
const big = JSON.stringify(Array.from({ length: 400 }, (_, i) => ({ date: "2026-01-01", mangaId: i, pages: 404, chapters: 1, minutes: 5 })));
await check("save long app data", () => api.setLargeMeta("shiori.smoke-big", big), true);
expect("read long app data back", (await api.getLargeMeta("shiori.smoke-big")) === big, `length ${big.length}`);
await check("save short app data after long", () => api.setLargeMeta("shiori.smoke-big", "short"), true);
expect("read short app data back", (await api.getLargeMeta("shiori.smoke-big")) === "short");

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
{
  const withInternalCover = readEclipseBackup(zip);
  withInternalCover.snapshot.titles[0].coverUrl = "eclipse-jvm-cover://abc";
  const bytes = toMihonBackup(withInternalCover);
  const { gunzipSync, strFromU8 } = await import("fflate");
  expect("eclipse internal cover addresses left out", !strFromU8(gunzipSync(bytes), true).includes("eclipse-jvm-cover"));
}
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

    // Categories: create, rename, reorder, assign, delete.
    await check("create category", () => api.createCategory("Smoke new"), true);
    let cats2 = await api.getCategories();
    const created = cats2.find((c) => c.name === "Smoke new");
    expect("category created", !!created, cats2.map((c) => c.name).join(", "));
    if (created) {
      await check("rename category", () => api.renameCategory(created.id, "Smoke renamed"), true);
      await check("move category", () => api.moveCategory(created.id, 1), true);
      cats2 = await api.getCategories();
      expect("category renamed and moved first", cats2[0]?.name === "Smoke renamed", cats2.map((c) => c.name).join(", "));
      await check("assign categories", () => api.setMangaCategories(series.id, [created.id]), true);
      expect("series in new category only", JSON.stringify(await api.getMangaCategoryIds(series.id)) === JSON.stringify([created.id]));
      await check("delete category", () => api.deleteCategory(created.id), true);
    }

    // Position within a tall page.
    await check("save page offset", () => api.setPageOffset(byName["Chapter 3"].id, 0.42), true);
    expect("page offset restored", Math.abs((await api.getPageOffset(byName["Chapter 3"].id)) - 0.42) < 0.001);

    // Library toggling and read state round-trip.
    await check("remove from library", () => api.setInLibrary(series.id, false), true);
    await check("add to library", () => api.setInLibrary(series.id, true), true);
    await check("mark unread", () => api.markChapterUnread(byName["Chapter 1"].id), true);
    await check("mark read", () => api.saveProgress(byName["Chapter 1"].id, 0, true), true);
    await check("mark several unread", () => api.setChaptersRead([byName["Chapter 1"].id, byName["Chapter 2"].id], false), true);
    await check("mark several read", () => api.setChaptersRead([byName["Chapter 1"].id, byName["Chapter 2"].id], true), true);
    const after = (await api.getMangaAndChapters(series.id)).chapters;
    expect("several chapters marked read", after.filter((c) => c.isRead).length >= 2, JSON.stringify(after.map((c) => [c.name, c.isRead])));
    const ups = await check("new chapters after import", () => api.getChapterUpdates(0, 50), true);
    expect("imported chapters aren't listed as new", Array.isArray(ups) && filterUpdates(ups as api.ChapterUpdate[]).every((x) => x.manga.id !== series.id), JSON.stringify(ups).slice(0, 300));
  }
} catch (e) {
  fail("eclipse import", (e as Error).message);
}

/* ---------- New requests: updates and cache ---------- */

await check("update all extensions", api.updateAllExtensions, true);
await check("library update progress", api.getLibraryUpdateProgress, true);
await check("start library update", api.startLibraryUpdate, true);
await check("clear image cache", api.clearImageCache, true);

/* ---------- Real sources from the Keiyoushi repository ---------- */
// These depend on outside websites, so problems there are warnings; a malformed request still fails.

let warnings = 0;
async function live<T>(name: string, fn: () => Promise<T>, ok: (v: T) => boolean, detail: (v: T) => string): Promise<T | undefined> {
  try {
    const v = await fn();
    if (ok(v)) console.log(`PASS  live: ${name} (${detail(v)})`);
    else {
      warnings++;
      console.log(`WARN  live: ${name} (${detail(v)})`);
    }
    return v;
  } catch (e) {
    const msg = (e as Error).message;
    if (MALFORMED.test(msg)) fail(`live: ${name}`, msg);
    else {
      warnings++;
      console.log(`WARN  live: ${name}: ${msg.split("\n")[0].slice(0, 160)}`);
    }
  }
}

const KEIYOUSHI = "https://raw.githubusercontent.com/keiyoushi/extensions/repo/repo.json";
await live("add Keiyoushi repository", () => api.addStore(KEIYOUSHI), () => true, () => "added");
const exts = await live("list extensions", api.fetchExtensions, (l) => l.length > 100, (l) => `${l.length} extensions`);
const mangadex = exts?.find((e) => e.pkgName.endsWith(".all.mangadex"));
if (mangadex) {
  await live("install MangaDex", () => api.changeExtension(mangadex.pkgName, "install"), (e) => !!e?.isInstalled, (e) => `installed: ${e?.isInstalled}`);
  const sources = await live("list sources", api.listSources, (l) => l.some((x) => x.name === "MangaDex"), (l) => `${l.length} sources`);
  const src = sources?.find((x) => x.name === "MangaDex" && x.lang === "en") ?? sources?.find((x) => x.name === "MangaDex");
  if (src) {
    await live("source filters", () => api.getSourceFilters(src.id), (f) => f.length > 0, (f) => `${f.length} filters`);
    const popular = await live("browse popular", () => api.browseSource(src.id, "POPULAR", 1), (r) => r.mangas.length > 0, (r) => `${r.mangas.length} titles`);
    await live("search", () => api.searchSource(src.id, 1, "frieren", []), (r) => r.mangas.length > 0, (r) => `${r.mangas.length} results`);

    // Open titles until one has a chapter with readable pages (some only link to official sites).
    let pagesOk = false;
    for (const m of popular?.mangas.slice(0, 5) ?? []) {
      const details = await live(`open “${m.title}”`, () => api.fetchMangaAndChapters(m.id), (d) => d.chapters.length > 0, (d) => `${d.chapters.length} chapters`);
      if (m === popular?.mangas[0]) await live(
        "switch source: finds the same series",
        () => findMatches({ id: m.id, title: m.title }, src.id),
        (r) => r.matches[0]?.id === m.id && r.confident,
        (r) => `best match “${r.matches[0]?.title ?? "none"}”, sure: ${r.confident}`,
      );
      for (const c of details?.chapters.slice(0, 3) ?? []) {
        const pages = await live(`pages of ${c.name}`, () => api.fetchChapterPages(c.id), (p) => p.length > 0, (p) => `${p.length} pages`);
        if (pages?.length) {
          const res = await fetch(`http://127.0.0.1:4567${pages[0]}`);
          const bytes = (await res.arrayBuffer()).byteLength;
          expect("live: page image downloads", res.ok && bytes > 1000, `${res.status}, ${bytes} bytes`);
          const again = Date.now();
          await (await fetch(`http://127.0.0.1:4567${pages[0]}`)).arrayBuffer();
          console.log(`INFO  cached page reload took ${Date.now() - again} ms`);
          pagesOk = true;
          break;
        }
      }
      if (pagesOk) break;
    }
    if (!pagesOk) {
      warnings++;
      console.log("WARN  live: couldn't find a chapter with readable pages");
    }
  }
} else {
  warnings++;
  console.log("WARN  live: MangaDex extension not found in the repository");
}
console.log(`\n${warnings} live warning(s).`);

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
