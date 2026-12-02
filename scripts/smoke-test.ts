// Starts nothing itself: run it while a Suwayomi server listens on 127.0.0.1:4567.
// It calls every request the app makes and fails if the server rejects one as malformed,
// so a Suwayomi update that renames something is caught before an installer is published.
//
//   node --experimental-strip-types scripts/smoke-test.ts
import * as api from "../src/api.ts";

const MALFORMED = /validation error|FieldUndefined|WrongType|UnknownType|UnknownArgument|MissingFieldArgument|SubselectionRequired|Unknown type|is undefined/i;
let failures = 0;

async function check(name: string, fn: () => Promise<unknown>, mustSucceed: boolean) {
  try {
    const out = await fn();
    const summary = Array.isArray(out) ? `${out.length} items` : "ok";
    console.log(`PASS  ${name} (${summary})`);
  } catch (e) {
    const msg = (e as Error).message;
    if (MALFORMED.test(msg) || mustSucceed) {
      failures++;
      console.log(`FAIL  ${name}: ${msg}`);
    } else {
      // A "not found" style answer means the request itself was well formed.
      console.log(`PASS  ${name} (well formed; server said: ${msg.split("\n")[0].slice(0, 100)})`);
    }
  }
}

console.log("Waiting for the server…");
await api.waitForServer(300_000);

await check("list repositories", api.listStores, true);
await check("refresh extensions", api.fetchExtensions, true);
await check("list sources", api.listSources, true);

const missing = 999_999;
await check("add repository", () => api.addStore("https://invalid.invalid/repo.json"), false);
await check("remove repository", () => api.removeStore("https://invalid.invalid/repo.json"), false);
await check("install extension", () => api.changeExtension("does.not.exist", "install"), false);
await check("browse source", () => api.browseSource(String(missing), "POPULAR", 1), false);
await check("search source", () => api.browseSource(String(missing), "SEARCH", 1, "test"), false);
await check("manga details (refresh)", () => api.fetchMangaAndChapters(missing), false);
await check("manga details (stored)", () => api.getMangaAndChapters(missing), false);
await check("chapter pages", () => api.fetchChapterPages(missing), false);
await check("save progress", () => api.saveProgress(missing, 0, false), false);

if (failures) {
  console.log(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll checks passed.");
