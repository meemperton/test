# Shiori — project notes for Claude

Read this first. It is the hand-over from the session that built the app, so a new session can carry on
without losing context. Keep it up to date when you make significant changes.

## The owner

- **Not a programmer.** Explain things in plain language, avoid jargon, and say what they need to do
  (e.g. "download the installer from Releases"). Ask before big design decisions; offer a recommendation.
- Uses **Windows**, often with the app snapped to **one third of a 1920×1080 monitor (FancyZones)**, next
  to games, so it must stay light (target ≈1 GB RAM total) and work in narrow windows.
- Came from **Eclipse** (an iOS manga reader) and wants a PC equivalent. Reads mostly from **Keiyoushi**
  extensions (WeebCentral was their main source in Eclipse).
- Does **not** use AniList (removed on request). Wants **functional + aesthetic**, not flashy.
- Tests by downloading the installer from GitHub Releases (later versions update themselves); usually away from the PC, so verification is done
  through CI and screenshots (see "How to verify").

## What Shiori is

A Windows desktop manga reader (Eclipse-style) that uses **Mihon/Tachiyomi extensions**.

- **Name**: Shiori (栞, "bookmark"). Identifier `com.meemperton.shiori`.
- **Icon**: a cartoon of the owner's dog (a ruby Cavalier King Charles spaniel), hand-drawn as SVG in
  `design/icon.svg`, rendered to PNG and turned into icons with `npx tauri icon`. `public/icon.png` (256 px)
  is used inside the app.

### Three layers

1. **Desktop shell** — Tauri 2 in **Rust** (`src-tauri/`). Starts the bundled engine on a free localhost port,
   ties it to the app with a Windows Job Object (it dies with the app), kills it on exit, and exposes commands:
   `server_url`, `engine_status`, `restart_engine`, `stop_engine`, `set_memory_limit`, `storage_info`.
   Single-instance plugin. Fullscreen permission in `capabilities/default.json`.
2. **Interface** — **React 18 + TypeScript + Vite** (`src/`), animations with **Motion** (`motion/react`).
3. **Manga engine** — **Suwayomi-Server** (Kotlin/JVM, MPL-2.0), bundled with a **Temurin 25 JRE**. It runs the
   Mihon extensions. The interface talks to it via GraphQL at `http://127.0.0.1:<port>/api/graphql`.

### Engine launch details (lib.rs `spawn_engine`)

- Layout inside the installer: `server/runtime/` (Java) and `server/bin/Suwayomi-Server.jar`.
  **Do not put the jar next to a folder named `jre`**: the engine's schema scanner then treats the jar as part
  of Java and crashes with "packages do not contain any valid classes". **Java 25** is required (Suwayomi
  ships 25; 21 also fails).
- Data: `%APPDATA%\com.meemperton.shiori\suwayomi\` (database, extensions, `temp/` page+cover cache,
  `server-output.log`, `server-output.previous.log`, `shiori.json` = memory limit).
- JVM flags for low memory: `-Xmx<limit>` (default 768 MB; 512/768/1024/1536 selectable in Settings → Storage,
  applies on restart), SerialGC, heap shrinking, `MaxMetaspaceSize=256m`, `ReservedCodeCacheSize=96m`,
  `TieredStopAtLevel=1`, `-XX:+ExitOnOutOfMemoryError` (exit code 3 → banner suggests raising the limit),
  `java.io.tmpdir` inside the data folder. Config flags disable the web UI, browser opening and tray.
- WebView2 JS heap capped (`--js-flags=--max-old-space-size=384`) in `tauri.conf.json`.
- The engine downloads a ~270 MB Chromium (KCEF) on first launch in the background (for Cloudflare-protected
  sources). Not disabled; the owner declined slimming the install. Installer ≈194 MB.

## Features (all built)

- **First-run setup** (`screens/Setup.tsx`): welcome → optional Eclipse/Mihon import → repositories (one-click
  Keiyoushi or any Mihon repo) + install extensions → main/backup source → reading prefs → general.
  `setupDone` setting; "Run setup again" in Settings.
- **Sidebar**: Home, Search, Library, Updates, History, Settings, Incognito toggle. Full width or a compact **icon rail**
  (Ctrl+S or the button). Narrow windows (≤820 px) always use the rail. The sidebar **never overlaps** the page.
- **Home**: rows of covers use `components/Shelf.tsx` (arrow buttons when there's more to the side, thick
  visible scrollbar); compact "Continue reading" card + **streak card** (12-week heatmap), "Recently read" row,
  **Discover** (Popular + Latest from the main source, 15-min cache, falls back to the backup source, error with
  Retry).
- **Search**: one source dropdown (main/backup marked), title search, the source's own filters (tri-state
  genre chips etc.), Popular/Latest, automatic fallback to the backup source for searches, 10-min result cache,
  infinite scroll, Ctrl+K.
- **Library**: grid with unread badges and the **source name under each title**, categories (chips),
  sort/filter, **source filter** (only when the library uses more than one source), **check for new chapters**
  (engine library update with progress bar), **category manager** (create, rename, reorder, delete),
  right-click menu (`components/ContextMenu.tsx`: Open / Switch source / Remove).
- **Switch source (migrate)** (`migrate.ts`, `components/MigrateDialog.tsx`): from the Library's swap button
  (all series shown), the right-click menu, or the series page. Pick a source (main suggested), each series
  is looked up 2 at a time, matches can be changed or searched again; "unsure" warns when no name matches.
  Matching copes with different names per source: other names are read from descriptions
  (`parseAltTitles`: "Associated Name(s):", "Alternative Titles:", …), searched if the main title isn't a sure
  match, then the top 3 candidates' own other names are compared; titles compared by shared words
  (`similarity`). The move builds a small Mihon backup for the new copy (read = same chapter number read or
  below the furthest read; page position; history times; categories), restores it, swaps library membership
  (old copy keeps its progress) and remaps Shiori's reading activity to the new id.
- **Updates** (`screens/Updates.tsx`, `newChapters.ts`), like Eclipse's Updates tab: new library chapters
  grouped by day and series ("3 chapters · Ch. 78–80"), coral dot = new since your last visit, read rows dimmed,
  per-row Mark read / Read buttons, Mark all read, Check now with progress. Sidebar badge = unread new chapters
  found since Updates was last opened (`updatesSeenAt`); hidden while on Updates.
  - Checks run the engine's library update: `chapterCheckHours` setting (Settings → General: when Shiori starts /
    6 / 12 (default) / 24 h / only when asked), looked at 20 s after start and every 10 min. The Library's refresh
    button shares the same check (`checkNow`, `useChapterCheck`, `onCheckDone`).
  - What counts as new (`filterUpdates`): chapter `fetchedAt` > series `inLibraryAt` (the engine's own rule),
    after `updatesSince` (set when this feature first ran, so old imports don't flood it), last 60 days, and
    not a series' first full chapter list (a batch with the same `fetchedAt` holding > 5 chapters and ≥ half the
    series' chapters, e.g. the first refresh after an Eclipse import or a series added without opening it).
  - No Windows pop-up notifications yet (could use the Tauri notification plugin).
- **History**: by day, one summary line (streak, chapters, hours), resume buttons.
- **Series page**: details, "Reading from <source>", Switch source button, Continue (resumes last chapter or next unread), library heart, categories picker,
  chapter list (newest/oldest, mark read/unread, batches of 150), loads from cache and only refreshes from the
  source if older than 30 min.
- **Reader** (`screens/Reader.tsx`):
  - Modes: **Continuous scroll** (appends next chapters, keeps max 3 in memory), **Vertical pages**
    (Eclipse-style snap, pull past the end to auto-advance), **Pages LTR/RTL** (optional two-page spreads).
  - **One wheel notch = one page** in page modes (accumulator + lock, momentum absorbed).
  - Controls: **"Bars outside the page"** (default, solid strips, never cover the page) or **"Hidden until needed"**
    (hairline progress; bars appear at the top/bottom edge). Chosen in Settings or the reader's quick panel.
  - **Page width** for continuous scroll (`stripWidth` setting, 40–150 %, saved): slider in the quick panel;
    in that mode + / − and Ctrl+wheel change it instead of zooming.
  - Quick panel closes on any click outside it (that click is swallowed). Mouse back button = Esc
    (closes panel → resets zoom → leaves); app-wide the mouse back button goes back (`shiori:back` event in
    App.tsx, cancelable so screens can handle it first).
  - Night mode, fullscreen (F), quick-settings panel, zoom (double-click / Ctrl+wheel / +−, drag to pan),
    dim slider, backgrounds, click zones, keep screen on, skip duplicate/read chapters, separate webtoon mode,
    N/P keys, chapter dropdown, labelled Prev/Next.
  - **Progress**: page saved ~0.6 s after stopping, last page marks read; in continuous mode also the position
    within a tall page (chapter meta `shiori.pageOffset`). Incognito saves nothing.
  - **Smooth scrolling**: the next 10 pages (across chapters) and 2 behind are preloaded 3 at a time
    (`preloadPages` in `PageImage.tsx`); pages still loading in continuous mode get a placeholder with the
    chapter's page shape (`--page-ratio`) so the scrollbar doesn't jump; wider, easy-to-grab scrollbar.
  - Pages: spinner, 2 automatic retries, then a Retry button (`components/PageImage.tsx`). Empty chapters
    explained.
- **Settings**: one grouped page (General, Reading, Sources, Data) + sub-pages Extensions, Storage (cache size,
  Clear cache, memory limit, live engine RAM), Backup & restore. Source update badge + "Update all".
- **Backups**: **Eclipse import** (`backup/eclipse.ts`, `backup/importEclipse.ts`): unzips `.eclipsebk`
  (manifest/snapshot/activity-archive JSON), adds repos, installs needed extensions, converts to a gzipped
  Mihon protobuf backup (`backup/proto.ts`) and restores it via the engine, then imports reading activity
  (idempotent) and settings. Option "mark chapters before where I'm up to as read" (default on — Eclipse often
  only stored a few completed chapters). Mihon `.tachibk` restore and export too.
- **Resilience**: 45 s timeout for source requests / 20 s for engine requests, plain-English errors
  (`humanizeError` in `api.ts`), "Still waiting for <source>…" after 8 s (`useSlow.ts`), engine banner
  (reconnects, Restart if stopped, screens reload on reconnect), unsaved progress queued in localStorage and
  flushed later, error boundary ("Something went wrong · Go back").

### Where data lives

- Library, chapters, progress, categories, extensions: the **engine's database**.
- App settings (`shiori.settings`) and reading activity/streak (`shiori.activity`): engine **global meta**
  (so they're included in engine backups). Settings saves are debounced (400 ms).
  The engine caps a meta value at 4096 characters, so these go through `getLargeMeta`/`setLargeMeta` (api.ts),
  which split long values into `<key>#0`, `<key>#1`, … with `shiori-parts:<n>` in the main key.
- Eclipse backups can hold internal cover addresses (`eclipse-jvm-cover://`); they're dropped on import, and
  `Cover.tsx` refreshes a series' details once when its cover fails to load.
- Theme/visual state: none (single dark theme).

## Design (current)

No native browser/Windows UI: dropdowns are `components/Select.tsx` (never `<select>`), yes/no questions are
`confirmDialog` from `components/Confirm.tsx` (never `confirm()`), checkboxes and sliders are restyled in CSS,
and `main.tsx` blocks the browser right-click menu (except in text fields) and browser shortcuts (F5, Ctrl+R/F/P…).

Flat **dark** UI, **one accent colour: coral `#ff8a6b`** (from the icon), everything else grey; covers carry
the colour. No gradients, glass or blur (an earlier Arc-style gradient/glass version was rejected as
superficial). Tokens at the top of `src/styles.css`. Owner preferences: minimal, no redundant elements,
functional. Light theme not built (easy to add: all colours are CSS variables).

## How to build, test and verify

- **CI** (`.github/workflows/build-windows.yml`, runs on every push to `main`/`claude/**`):
  downloads the latest Suwayomi jar + Temurin 25 JRE, starts the real engine on Windows, runs
  `npx tsx scripts/smoke-test.ts`, builds the NSIS installer with `--config src-tauri/tauri.release.conf.json`,
  uploads it, and republishes the **`latest-build`** pre-release (the owner downloads from there).
  A new push cancels the running build (concurrency group).
- **Automatic updates** (`src/updater.ts`, `components/UpdateBanner.tsx`, Settings → About): Tauri updater
  plugin reads `releases/download/latest-build/latest.json` (the repo is **public** for this). CI sets the
  version to `0.1.<run number>`, signs with the `TAURI_SIGNING_PRIVATE_KEY` repo secret (no password; public key
  in `tauri.conf.json` → `plugins.updater.pubkey`) and uploads the `.exe`, `.sig` and `latest.json`. Without the
  secret the build still works, just without update files. Before installing, `stop_engine` frees the engine's
  files; the NSIS installer runs passively and reopens Shiori. If the key is ever lost: make a new pair
  (`npx tauri signer generate`), replace the pubkey and secret; installed copies then need one manual reinstall.
- **Smoke test** checks every GraphQL request for malformed queries, imports a synthetic Eclipse backup end to
  end (library, categories, read state, page position, history), categories, page offsets, export, error
  messages, and **live Keiyoushi sources** (adds the repo, installs MangaDex, browses, searches, opens a
  series, loads pages, downloads an image). Live checks are warnings, not failures.
- **Locally in the cloud session**: `npx tsc --noEmit`, `npm run build`,
  `cargo check --target x86_64-pc-windows-msvc` (in `src-tauri/`). The real engine can't run in the sandbox
  (release downloads are blocked and building Suwayomi was denied), so UI checks use a **mock GraphQL server**
  + `npx vite` + Playwright screenshots (the mock lived in the session scratchpad — recreate if needed:
  answer queries by keyword with sample data, serve SVG covers/pages).
- Commit messages describe the change in plain words; push to the session's `claude/...` branch.

## Known gaps / ideas not built

- Downloads / offline reading, Windows pop-up notifications for new chapters (the Updates tab exists), AniList (removed on purpose), cloud sync,
  light theme, slimmer Java runtime, disabling the KCEF download.
- The Restart-engine button and fullscreen were compiled but only testable on a real Windows PC.
- The owner has installed and tested it on their PC; keep expecting real-world bugs. Logs: `server-output.log` in the data
  folder.

## Reference material used

- Suwayomi-Server source (GraphQL schema, backup models) — clone `github.com/Suwayomi/Suwayomi-Server`.
- Design references downloaded for inspiration: UI UX Pro Max, shadcn/ui, Motion, Magic UI (not dependencies;
  only `motion` is used).
