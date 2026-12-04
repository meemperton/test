import { useEffect, useRef, useState } from "react";
import {
  clearImageCache,
  createBackup,
  getRestoreStatus,
  getStorageInfo,
  listSources,
  restoreBackup,
  setMemoryLimit,
  updateAllExtensions,
  type Source,
  type StorageInfo,
} from "../api";
import { READER_MODES, updateSettings, useSettings, type ReaderMode, type Settings as AppSettings } from "../settings";
import { previewEclipseBackup, runEclipseImport, type ImportProgress, type ImportResult } from "../backup/importEclipse";
import type { ImportPlan } from "../backup/eclipse";
import Extensions from "./Extensions";
import { checkUpdates, useUpdateCount } from "../updates";
import Icon from "../components/Icon";
import { checkForUpdate, installUpdate, useAppVersion, useUpdateState } from "../updater";
import Select from "../components/Select";

type SubPage = "extensions" | "storage" | "backup";

const SUB_TITLES: Record<SubPage, string> = {
  extensions: "Extensions",
  storage: "Storage",
  backup: "Backup & restore",
};

/** One scrolling page of grouped settings, like Eclipse. Bigger areas open as their own page. */
export default function Settings() {
  const [sub, setSub] = useState<SubPage | null>(null);

  if (sub) {
    return (
      <div className="page settings">
        <header className="page-header">
          <button className="icon-btn" onClick={() => setSub(null)} aria-label="Back to settings">
            <Icon name="back" />
          </button>
          <h1>{SUB_TITLES[sub]}</h1>
        </header>
        {sub === "extensions" && (
          <section className="card">
            <Extensions />
          </section>
        )}
        {sub === "storage" && <StorageSection />}
        {sub === "backup" && <BackupSection />}
      </div>
    );
  }

  return (
    <div className="page settings">
      <header className="page-header">
        <h1>Settings</h1>
      </header>
      <GroupLabel>General</GroupLabel>
      <GeneralSection />
      <GroupLabel>Reading</GroupLabel>
      <ReaderSection />
      <GroupLabel>Sources</GroupLabel>
      <SourcesSection onOpen={setSub} />
      <GroupLabel>Data</GroupLabel>
      <DataLinks onOpen={setSub} />
      <AboutSection />
    </div>
  );
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return <div className="group-label">{children}</div>;
}

/** A row that opens a sub-page. */
function NavRow({ icon, label, detail, onClick }: { icon: string; label: string; detail?: string; onClick: () => void }) {
  return (
    <button className="nav-row" onClick={onClick}>
      <Icon name={icon} size={18} />
      <span className="grow">{label}</span>
      {detail && <span className="muted small">{detail}</span>}
      <Icon name="forward" size={16} />
    </button>
  );
}

function DataLinks({ onOpen }: { onOpen: (p: SubPage) => void }) {
  const [size, setSize] = useState<string | undefined>();
  useEffect(() => {
    getStorageInfo().then((i) => i && setSize(formatBytes(i.cacheBytes + i.dataBytes)));
  }, []);
  return (
    <section className="card list-card">
      <NavRow icon="library" label="Storage" detail={size} onClick={() => onOpen("storage")} />
      <NavRow icon="download" label="Backup & restore" detail="Eclipse, Mihon" onClick={() => onOpen("backup")} />
      <NavRow icon="sparkle" label="Run setup again" onClick={() => updateSettings({ setupDone: false })} />
    </section>
  );
}

/** A labelled on/off switch row. */
export function Toggle({ label, desc, value, onChange }: { label: string; desc?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="setting-row toggle-row">
      <div>
        <div>{label}</div>
        {desc && <div className="muted small">{desc}</div>}
      </div>
      <input type="checkbox" role="switch" className="switch" checked={value} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** A labelled dropdown row. */
export function Choice<T extends string>({
  label,
  desc,
  value,
  options,
  onChange,
}: {
  label: string;
  desc?: string;
  value: T;
  options: { id: T; name: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="setting-row">
      <div>
        <div>{label}</div>
        {desc && <div className="muted small">{desc}</div>}
      </div>
      <Select<T> value={value} onChange={onChange} ariaLabel={label} options={options.map((o) => ({ value: o.id, label: o.name }))} />
    </div>
  );
}

const set = (patch: Partial<AppSettings>) => updateSettings(patch);

function GeneralSection() {
  const settings = useSettings();
  return (
    <>
    <section className="card">
      <h3>Behaviour</h3>
      <Toggle
        label="Incognito mode"
        desc="Read without saving history, progress or your streak. Also in the sidebar."
        value={settings.incognito}
        onChange={(v) => set({ incognito: v })}
      />
      <Toggle
        label="Compact sidebar"
        desc="Shrink the sidebar to icons. Ctrl+S switches. Narrow windows always use icons."
        value={settings.sidebarAutoHide}
        onChange={(v) => set({ sidebarAutoHide: v })}
      />
      <Toggle
        label="Check for source updates on launch"
        desc="Shows a badge on Settings when extensions have updates."
        value={settings.checkUpdatesOnLaunch}
        onChange={(v) => set({ checkUpdatesOnLaunch: v })}
      />
      <Choice
        label="Check for new chapters"
        desc="Looks through your library and lists new chapters in Updates."
        value={String(settings.chapterCheckHours)}
        options={[
          { id: "-1", name: "When Shiori starts" },
          { id: "6", name: "Every 6 hours" },
          { id: "12", name: "Every 12 hours" },
          { id: "24", name: "Once a day" },
          { id: "0", name: "Only when I ask" },
        ]}
        onChange={(v) => set({ chapterCheckHours: Number(v) })}
      />
      <Toggle label="Show 18+ sources"value={settings.showNsfw} onChange={(v) => set({ showNsfw: v })} />
    </section>
    </>
  );
}

function SourcesSection({ onOpen }: { onOpen: (p: SubPage) => void }) {
  const settings = useSettings();
  const [sources, setSources] = useState<Source[]>([]);
  useEffect(() => {
    listSources().then(setSources).catch(() => {});
  }, []);

  const picker = (value: string | null, onChange: (v: string | null) => void, none: string) => (
    <Select
      value={value ?? ""}
      onChange={(v) => onChange(v || null)}
      options={[{ value: "", label: none }, ...sources.map((s) => ({ value: s.id, label: s.name, hint: s.lang }))]}
    />
  );

  return (
    <>
      <section className="card">
        <h3>Search sources</h3>
        <div className="setting-row">
          <div>
            <div>Main source</div>
            <div className="muted small">Where Search and recommendations look first.</div>
          </div>
          {picker(settings.mainSourceId, (v) => updateSettings({ mainSourceId: v }), "Choose a source")}
        </div>
        <div className="setting-row">
          <div>
            <div>Backup source</div>
            <div className="muted small">Used automatically when the main source fails or finds nothing.</div>
          </div>
          {picker(settings.backupSourceId, (v) => updateSettings({ backupSourceId: v }), "None")}
        </div>
        {sources.length === 0 && <p className="muted small">Install a source from Extensions first.</p>}
      </section>
      <UpdatesCard />
      <section className="card list-card">
        <NavRow
          icon="puzzle"
          label="Extensions"
          detail={`${sources.length} source${sources.length === 1 ? "" : "s"} installed`}
          onClick={() => onOpen("extensions")}
        />
      </section>
    </>
  );
}

const MODE_OPTIONS = READER_MODES.map((m) => ({ id: m.id, name: m.name }));

function UpdatesCard() {
  const updates = useUpdateCount();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  return (
    <section className="card">
      <div className="row between">
        <div>
          <h3>Updates</h3>
          <div className="muted small">
            {done ?? (updates > 0 ? `${updates} source update${updates === 1 ? "" : "s"} available.` : "All your sources are up to date.")}
          </div>
        </div>
        <button
          className={`btn ${updates > 0 ? "primary" : ""}`}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const n = updates > 0 ? await updateAllExtensions() : 0;
              const left = await checkUpdates();
              setDone(n ? `Updated ${n} source${n === 1 ? "" : "s"}.` : left ? null : "All your sources are up to date.");
            } catch (e) {
              setDone((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Icon name="refresh" size={15} /> {busy ? "Working…" : updates > 0 ? "Update all" : "Check now"}
        </button>
      </div>
    </section>
  );
}

function ReaderSection() {
  const settings = useSettings();
  return (
    <>
      <section className="card">
        <h3>Reading mode</h3>
        <div className="mode-list">
          {READER_MODES.map((m) => (
            <button
              key={m.id}
              className={`mode-option ${settings.readerMode === m.id ? "active" : ""}`}
              onClick={() => set({ readerMode: m.id })}
            >
              <div className="mode-name">
                {settings.readerMode === m.id && <Icon name="check" size={16} />} {m.name}
              </div>
              <div className="muted small">{m.desc}</div>
            </button>
          ))}
        </div>
      </section>

      <section className="card">
        <h3>Display</h3>
        <Choice
          label="Reader controls"
          desc="Strips above and below the page, or hidden until you move the mouse to the top or bottom edge."
          value={settings.readerControls}
          options={[
            { id: "bars", name: "Bars outside the page" },
            { id: "hidden", name: "Hidden until needed" },
          ]}
          onChange={(v) => set({ readerControls: v })}
        />
        <Toggle
          label="Separate mode for webtoons"
          desc="Titles tagged Manhwa, Webtoon or Long Strip open in their own mode."
          value={settings.webtoonSeparate}
          onChange={(v) => set({ webtoonSeparate: v })}
        />
        {settings.webtoonSeparate && (
          <Choice<ReaderMode>
            label="Mode for webtoons"
            value={settings.webtoonMode}
            options={MODE_OPTIONS}
            onChange={(v) => set({ webtoonMode: v })}
          />
        )}
        <Choice
          label="Page layout"
          desc="For the left/right page modes."
          value={settings.pageLayout}
          options={[
            { id: "single", name: "Single pages" },
            { id: "double", name: "Two pages side by side" },
          ]}
          onChange={(v) => set({ pageLayout: v })}
        />
        <Choice
          label="Background"
          value={settings.readerBackground}
          options={[
            { id: "black", name: "Black" },
            { id: "gray", name: "Gray" },
            { id: "white", name: "White" },
          ]}
          onChange={(v) => set({ readerBackground: v })}
        />
        <div className="setting-row">
          <div>
            <div>Double-click zoom</div>
            <div className="muted small">Ctrl + scroll and the + / − keys zoom too.</div>
          </div>
          <div className="row">
            <input
              type="range"
              min={1.5}
              max={4}
              step={0.1}
              value={settings.zoomLevel}
              aria-label="Double-click zoom"
              onChange={(e) => set({ zoomLevel: Number(e.target.value) })}
            />
            <span className="value-pill">{settings.zoomLevel.toFixed(1)}×</span>
          </div>
        </div>
        <Toggle
          label="Click to turn pages"
          desc="Click the left or right of the page to turn it; the middle shows the menus."
          value={settings.clickZones}
          onChange={(v) => set({ clickZones: v })}
        />
        <Toggle
          label="Keep screen on"
          desc="Stop the PC going to sleep while you read."
          value={settings.keepAwake}
          onChange={(v) => set({ keepAwake: v })}
        />
        <Toggle
          label="Extra dim"
          desc="Adds a slider in the reader that dims pages, for reading at night."
          value={settings.extraDim}
          onChange={(v) => set({ extraDim: v })}
        />
      </section>

      <section className="card">
        <h3>Chapters</h3>
        <Choice
          label="Chapter sort"
          value={settings.chapterSort}
          options={[
            { id: "desc", name: "Newest first" },
            { id: "asc", name: "Oldest first" },
          ]}
          onChange={(v) => set({ chapterSort: v })}
        />
        <Toggle
          label="Skip duplicate chapters"
          desc="When a source lists the same chapter from several groups, read just one."
          value={settings.skipDuplicates}
          onChange={(v) => set({ skipDuplicates: v })}
        />
        <Toggle
          label="Skip read chapters"
          desc="Jump past chapters you've already read in the reader."
          value={settings.skipRead}
          onChange={(v) => set({ skipRead: v })}
        />
      </section>
    </>
  );
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

function StorageSection() {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [clearing, setClearing] = useState(false);
  const [saved, setSaved] = useState(false);
  const refresh = () => getStorageInfo().then(setInfo);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 15000);
    return () => clearInterval(t);
  }, []);

  if (!info) {
    return (
      <section className="card">
        <p className="muted">Storage details are available in the desktop app.</p>
      </section>
    );
  }
  const total = info.cacheBytes + info.dataBytes;
  const pct = (n: number) => `${total ? Math.max(2, (n / total) * 100) : 0}%`;
  return (
    <>
      <section className="card storage-card">
        <div className="big-number">{formatBytes(total)}</div>
        <div className="muted small">used by Shiori's library and cache</div>
        <div className="storage-bar">
          <span className="seg cache" style={{ width: pct(info.cacheBytes) }} />
          <span className="seg data" style={{ width: pct(info.dataBytes) }} />
        </div>
        <div className="storage-legend">
          <div>
            <span className="dot cache" /> Cache <span className="grow" /> {formatBytes(info.cacheBytes)}
          </div>
          <div>
            <span className="dot data" /> Library & extensions <span className="grow" /> {formatBytes(info.dataBytes)}
          </div>
        </div>
        <div className="setting-row">
          <div>
            <div>Clear cache</div>
            <div className="muted small">Cached pages and covers make reading faster. They're downloaded again when needed.</div>
          </div>
          <button
            className="btn"
            disabled={clearing}
            onClick={async () => {
              setClearing(true);
              await clearImageCache().catch(() => {});
              await refresh();
              setClearing(false);
            }}
          >
            {clearing ? "Clearing…" : "Clear"}
          </button>
        </div>
      </section>

      <section className="card">
        <h3>Memory</h3>
        <div className="setting-row">
          <div>
            <div>Manga engine memory limit</div>
            <div className="muted small">
              Lower keeps more RAM free for games. The whole app uses roughly this plus ~300 MB. Applies after restarting
              Shiori.
            </div>
          </div>
          <Select
            value={info.memoryLimitMb}
            ariaLabel="Memory limit"
            onChange={async (mb) => {
              await setMemoryLimit(mb);
              setSaved(true);
              refresh();
            }}
            options={info.memoryChoices.map((mb) => ({
              value: mb,
              label: mb >= 1024 ? `${(mb / 1024).toFixed(mb % 1024 ? 1 : 0)} GB` : `${mb} MB`,
            }))}
          />
        </div>
        {info.engineRamBytes > 0 && (
          <p className="muted small">The engine is using {formatBytes(info.engineRamBytes)} right now.</p>
        )}
        {saved && <p className="small">Saved. Restart Shiori to apply.</p>}
      </section>
    </>
  );
}

export function BackupSection({ showExport = true }: { showExport?: boolean }) {
  const eclipseInput = useRef<HTMLInputElement>(null);
  const mihonInput = useRef<HTMLInputElement>(null);
  const [eclipse, setEclipse] = useState<{ bytes: Uint8Array; name: string; plan: ImportPlan } | null>(null);
  const [markEarlier, setMarkEarlier] = useState(true);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mihonState, setMihonState] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const pickEclipse = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setResult(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      setEclipse({ bytes, name: file.name, plan: previewEclipseBackup(bytes) });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const doEclipseImport = async () => {
    if (!eclipse) return;
    setBusy(true);
    setError(null);
    try {
      const r = await runEclipseImport(eclipse.bytes, setProgress, { markEarlierRead: markEarlier });
      setResult(r);
      setEclipse(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const doMihonImport = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setMihonState("Uploading…");
    try {
      const id = await restoreBackup(file, file.name);
      for (;;) {
        const s = await getRestoreStatus(id).catch(() => null);
        if (s) setMihonState(s.totalManga ? `Restoring ${s.mangaProgress} of ${s.totalManga}…` : "Restoring…");
        if (s?.state === "SUCCESS") {
          setMihonState("Done! Your library has been restored.");
          break;
        }
        if (s?.state === "FAILURE") throw new Error("The backup couldn't be restored.");
        await new Promise((r) => setTimeout(r, 1000));
      }
    } catch (e) {
      setMihonState(null);
      setError((e as Error).message);
    }
  };

  const doExport = async () => {
    setExporting(true);
    setError(null);
    try {
      const url = await createBackup();
      const blob = await (await fetch(url)).blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `shiori-backup-${new Date().toISOString().slice(0, 10)}.tachibk`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <section className="card">
        <h3>Import from Eclipse</h3>
        <p className="muted small">
          Brings over your library, read chapters and page positions, reading history and streak, sources and main
          source. In Eclipse: Settings → Backup → export, then pick the <code>.eclipsebk</code> file here.
        </p>
        <input
          ref={eclipseInput}
          type="file"
          accept=".eclipsebk,.zip"
          hidden
          onChange={(e) => {
            pickEclipse(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {!eclipse && !busy && (
          <button className="btn primary" onClick={() => eclipseInput.current?.click()}>
            <Icon name="upload" size={16} /> Choose Eclipse backup
          </button>
        )}

        {eclipse && !busy && (
          <div className="import-preview">
            <div className="muted small">{eclipse.name}</div>
            <ul className="import-list">
              <li>
                <b>{eclipse.plan.libraryCount}</b> series in your library ({eclipse.plan.titleCount} with progress)
              </li>
              <li>
                <b>{eclipse.plan.chaptersRead}</b> chapters marked read
              </li>
              <li>
                <b>{eclipse.plan.activityDays}</b> days of reading activity for your streak
              </li>
              <li>
                <b>{eclipse.plan.pkgSlugs.length}</b> sources to install from {eclipse.plan.repos.map((r) => r.name).join(", ") || "your repositories"}
              </li>
              {eclipse.plan.skipped.length > 0 && (
                <li className="muted">Skipped (not from an extension): {eclipse.plan.skipped.join(", ")}</li>
              )}
            </ul>
            <label className="check">
              <input type="checkbox" checked={markEarlier} onChange={(e) => setMarkEarlier(e.target.checked)} />
              Mark chapters before where I'm up to as read
            </label>
            <p className="muted small">
              Eclipse sometimes only remembers the chapters you finished in the app. This marks everything before your
              current chapter as read, so “Continue” picks up where you left off.
            </p>
            <div className="row">
              <button className="btn primary" onClick={doEclipseImport}>
                Import
              </button>
              <button className="btn ghost" onClick={() => setEclipse(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {busy && progress && (
          <div className="import-progress">
            <div className="spinner small" />
            <div>
              <div>{progress.step}…</div>
              {progress.detail && <div className="muted small">{progress.detail}</div>}
              <div className="muted small">Keep Shiori open until this finishes.</div>
            </div>
          </div>
        )}

        {result && (
          <div className="success-box">
            <b>Import finished.</b> Your library, progress and streak are in Shiori now.
            {result.missingExtensions.length > 0 && (
              <div className="small">Couldn't find these sources: {result.missingExtensions.join(", ")}</div>
            )}
            {result.warnings.map((w) => (
              <div key={w} className="small">
                {w}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h3>Mihon / Tachiyomi backup</h3>
        <p className="muted small">Restore a backup from Mihon, Tachiyomi, Suwayomi or Shiori itself.</p>
        <input
          ref={mihonInput}
          type="file"
          accept=".tachibk,.proto.gz,.gz"
          hidden
          onChange={(e) => {
            doMihonImport(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <div className="row">
          <button className="btn" onClick={() => mihonInput.current?.click()}>
            <Icon name="upload" size={16} /> Restore backup
          </button>
          {showExport && (
            <button className="btn" onClick={doExport} disabled={exporting}>
              <Icon name="download" size={16} /> {exporting ? "Creating…" : "Export backup"}
            </button>
          )}
        </div>
        {mihonState && <p className="muted small">{mihonState}</p>}
        {showExport && <p className="muted small">Exports include your library, progress, history, streak and settings.</p>}
      </section>

      {error && <div className="error-box">{error}</div>}
    </>
  );
}

function AboutSection() {
  const version = useAppVersion();
  const update = useUpdateState();
  const busy = update.state === "checking" || update.state === "downloading" || update.state === "installing";
  return (
    <section className="card about">
      <img src="/icon.png" alt="" className="about-icon" />
      <h3>Shiori</h3>
      <p className="muted">栞 · “bookmark”{version && ` · version ${version}`}</p>
      <div className="about-update">
        {update.state === "available" ? (
          <button className="btn primary" onClick={installUpdate}>
            Install update
          </button>
        ) : (
          <button className="btn" onClick={() => checkForUpdate()} disabled={busy}>
            {update.state === "checking" ? "Checking…" : "Check for updates"}
          </button>
        )}
        <p className="muted small" role="status">
          {update.state === "none" && "You have the latest version."}
          {update.state === "available" && "A new version is ready. Shiori will close and reopen to install it."}
          {update.state === "downloading" && `Downloading${update.percent !== null ? ` · ${update.percent}%` : "…"}`}
          {update.state === "installing" && "Installing…"}
          {update.state === "error" && update.message}
        </p>
      </div>
      <p className="muted small">
        Uses Mihon/Tachiyomi extensions through Suwayomi-Server (MPL-2.0), bundled with its own Java runtime.
      </p>
    </section>
  );
}
