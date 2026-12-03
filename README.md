# Shiori

A Windows manga reader in the style of Eclipse (iOS). It uses the same extensions as Mihon/Tachiyomi,
such as the ones in the Keiyoushi repository.

## Install it

1. Open the repository's **Releases** page on GitHub and choose **Latest build**.
2. Download the file that ends in `-setup.exe` and run it.
3. Windows may say "Windows protected your PC" because the app isn't signed yet. Click **More info**, then **Run anyway**.

## Use it

The sidebar has five tabs:

- **Home**: continue where you left off, recently read, your reading streak, and Discover (popular and latest from your main source).
- **Search**: searches your main source, and falls back to your backup source if it fails or finds nothing.
  The filter button shows the source's own tags and sort options. Ctrl+K opens it from anywhere.
- **Library**: series you've added (the heart on a series page), with unread counts and categories.
- **History**: everything you've read, by day, with streak stats.
- **Settings**: sources and extensions, the default reading mode, and backups.

### Coming from Eclipse

Settings → Backup & restore → **Import from Eclipse**, then pick your `.eclipsebk` file. Shiori adds your
extension repository, installs your sources, and restores your library, categories, read chapters, page
positions, reading history, streak and main source.

### Reading

Pick a mode at the top of the reader (or set the default in Settings):

- **Continuous scroll**: one endless strip. The next chapter joins on as you near the end.
- **Vertical pages**: one page at a time, sliding up like Eclipse. Keep scrolling past the last page to
  move on to the next chapter.
- **Pages, left to right / right to left**: classic page turning.

Arrow keys, Space and Page Up/Down move through pages, and Esc leaves the reader. Menus fade while you read
and come back when you move the mouse.

### More

- **Incognito**: the button at the bottom of the sidebar. While it's on, nothing you read is saved to history,
  progress or your streak.
- **Updates**: Shiori checks your sources for updates when it starts and shows a badge on Settings
  (Settings → Sources → Update all). The refresh button on Library checks your series for new chapters.
- **Storage & memory**: Settings → Storage shows the cache size (with a Clear button) and lets you cap the
  manga engine's memory (default 768 MB; the whole app uses roughly that plus ~300 MB).
- **Reader options**: Settings → Reader has a separate mode for webtoons, two-page spreads, background colour,
  double-click and Ctrl+scroll zoom, click-to-turn, keep screen on, extra dim, chapter sort, and skipping
  duplicate or already-read chapters.

## How it works

Shiori has three parts:

- **The window** is [Tauri](https://tauri.app), written in **Rust**. It's small and fast, starts the engine,
  and stops it when you close the app.
- **The interface** is **React + TypeScript** (`src/`), with [Motion](https://motion.dev) for animation.
- **The manga engine** is Suwayomi-Server, written in **Kotlin** (runs on Java).
- Extensions are Android plug-ins, so they can't run directly on Windows. The app bundles
  [Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server) (MPL-2.0), which runs them on a PC,
  along with its own Java runtime. It starts in the background when the app opens and stops when it closes.
- Its data (installed extensions, reading progress) lives in `%APPDATA%\com.meemperton.shiori\suwayomi`.
  `server-output.log` there helps with troubleshooting.

## Building

Every push builds a new installer automatically (`.github/workflows/build-windows.yml`). Before building,
it starts the real Suwayomi server and checks every request the app makes (`scripts/smoke-test.ts`).

To work on it locally: run a Suwayomi server on port 4567, then `npm install` and `npx tauri dev`.
