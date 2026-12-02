import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { THEMES } from "../theme";
import { createBackup, getRestoreStatus, listSources, restoreBackup, type Source } from "../api";
import { updateSettings, useSettings, type ReaderMode } from "../settings";
import { previewEclipseBackup, runEclipseImport, type ImportProgress, type ImportResult } from "../backup/importEclipse";
import type { ImportPlan } from "../backup/eclipse";
import Extensions from "./Extensions";
import Icon from "../components/Icon";

type Section = "appearance" | "sources" | "reader" | "backup" | "about";

const SECTIONS: { id: Section; label: string; icon: string }[] = [
  { id: "appearance", label: "Appearance", icon: "sparkle" },
  { id: "sources", label: "Sources", icon: "puzzle" },
  { id: "reader", label: "Reader", icon: "list" },
  { id: "backup", label: "Backup & restore", icon: "download" },
  { id: "about", label: "About", icon: "heart" },
];

export const READER_MODES: { id: ReaderMode; name: string; desc: string }[] = [
  { id: "continuous", name: "Continuous scroll", desc: "One endless strip. The next chapter joins on as you reach the end." },
  { id: "eclipse", name: "Vertical pages", desc: "One page at a time, sliding up like Eclipse. Keep scrolling at the end for the next chapter." },
  { id: "ltr", name: "Pages, left to right", desc: "Classic book-style page turning." },
  { id: "rtl", name: "Pages, right to left", desc: "For Japanese manga read right to left." },
];

export default function Settings() {
  const [section, setSection] = useState<Section>("appearance");
  return (
    <div className="page settings">
      <header className="page-header">
        <h1>Settings</h1>
      </header>
      <div className="settings-layout">
        <nav className="settings-nav">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              className={`tab ${section === s.id ? "active" : ""}`}
              onClick={() => setSection(s.id)}
              aria-current={section === s.id ? "page" : undefined}
            >
              {section === s.id && <motion.span layoutId="settings-highlight" className="tab-highlight" />}
              <Icon name={s.icon} size={16} />
              <span>{s.label}</span>
            </button>
          ))}
        </nav>
        <div className="settings-body">
          {section === "appearance" && <AppearanceSection />}
          {section === "sources" && <SourcesSection />}
          {section === "reader" && <ReaderSection />}
          {section === "backup" && <BackupSection />}
          {section === "about" && <AboutSection />}
        </div>
      </div>
    </div>
  );
}

function AppearanceSection() {
  const settings = useSettings();
  return (
    <section className="card">
      <h3>Theme</h3>
      <div className="theme-grid" role="radiogroup" aria-label="Theme">
        {THEMES.map((t) => (
          <button
            key={t.id}
            role="radio"
            aria-checked={settings.theme === t.id}
            className={`theme-swatch ${settings.theme === t.id ? "active" : ""}`}
            onClick={() => updateSettings({ theme: t.id })}
          >
            <span
              className="swatch-art"
              style={{
                background: `radial-gradient(circle at 25% 30%, ${t.blobs[0]}, transparent 60%),
                  radial-gradient(circle at 80% 70%, ${t.blobs[1]}, transparent 55%),
                  radial-gradient(circle at 60% 10%, ${t.blobs[2]}, transparent 50%),
                  linear-gradient(135deg, ${t.base[0]}, ${t.base[1]})`,
              }}
            >
              <span className="swatch-dot" style={{ background: t.accent }} />
            </span>
            <span className="swatch-name">
              {settings.theme === t.id && <Icon name="check" size={14} />} {t.name}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function SourcesSection() {
  const settings = useSettings();
  const [sources, setSources] = useState<Source[]>([]);
  useEffect(() => {
    listSources().then(setSources).catch(() => {});
  }, []);

  const picker = (value: string | null, onChange: (v: string | null) => void, none: string) => (
    <select className="input" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{none}</option>
      {sources.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name} ({s.lang})
        </option>
      ))}
    </select>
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
        {sources.length === 0 && <p className="muted small">Install a source below first.</p>}
      </section>
      <section className="card">
        <h3>Extensions</h3>
        <Extensions />
      </section>
    </>
  );
}

function ReaderSection() {
  const settings = useSettings();
  return (
    <section className="card">
      <h3>Default reading mode</h3>
      <p className="muted small">You can also switch modes from inside the reader.</p>
      <div className="mode-list">
        {READER_MODES.map((m) => (
          <button
            key={m.id}
            className={`mode-option ${settings.readerMode === m.id ? "active" : ""}`}
            onClick={() => updateSettings({ readerMode: m.id })}
          >
            <div className="mode-name">
              {settings.readerMode === m.id && <Icon name="check" size={16} />} {m.name}
            </div>
            <div className="muted small">{m.desc}</div>
          </button>
        ))}
      </div>
    </section>
  );
}

function BackupSection() {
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
          <button className="btn" onClick={doExport} disabled={exporting}>
            <Icon name="download" size={16} /> {exporting ? "Creating…" : "Export backup"}
          </button>
        </div>
        {mihonState && <p className="muted small">{mihonState}</p>}
        <p className="muted small">Exports include your library, progress, history, streak and settings.</p>
      </section>

      {error && <div className="error-box">{error}</div>}
    </>
  );
}

function AboutSection() {
  return (
    <section className="card about">
      <img src="/icon.png" alt="" className="about-icon" />
      <h3>Shiori</h3>
      <p className="muted">栞 · “bookmark”</p>
      <p className="muted small">
        Uses Mihon/Tachiyomi extensions through Suwayomi-Server (MPL-2.0), bundled with its own Java runtime.
        Recommendations from AniList.
      </p>
    </section>
  );
}
