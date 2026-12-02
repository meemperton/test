# MangaDesk

A Windows manga reader in the style of Eclipse (iOS). It uses the same extensions as Mihon/Tachiyomi,
such as the ones in the Keiyoushi repository.

## Install it

1. Open the repository's **Releases** page on GitHub and choose **Latest build**.
2. Download the file that ends in `-setup.exe` and run it.
3. Windows may say "Windows protected your PC" because the app isn't signed yet. Click **More info**, then **Run anyway**.

## Use it

1. Open **Extensions** and paste an extension repository link into the box (it ends in `repo.json`), then click **Add**.
2. Install the sources you want.
3. Open **Browse**, pick a source, find a manga and start reading.

In the reader, pick **Long strip** (webtoons) or **Pages** (left-to-right or right-to-left manga) at the top.
Arrow keys turn pages, and Esc goes back. Your place in each chapter is saved automatically.

## How it works

- The app window is built with [Tauri](https://tauri.app) (Rust) and React.
- Extensions are Android plug-ins, so they can't run directly on Windows. The app bundles
  [Suwayomi-Server](https://github.com/Suwayomi/Suwayomi-Server) (MPL-2.0), which runs them on a PC,
  along with its own Java runtime. It starts in the background when the app opens and stops when it closes.
- Its data (installed extensions, reading progress) lives in `%APPDATA%\com.meemperton.mangadesk\suwayomi`.
  `server-output.log` there helps with troubleshooting.

## Building

Every push builds a new installer automatically (`.github/workflows/build-windows.yml`). Before building,
it starts the real Suwayomi server and checks every request the app makes (`scripts/smoke-test.ts`).

To work on it locally: run a Suwayomi server on port 4567, then `npm install` and `npx tauri dev`.
