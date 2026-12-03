import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { addStore, listSources, listStores, type Source } from "../api";
import { READER_MODES, updateSettings, useSettings, type ReaderMode } from "../settings";
import Extensions from "./Extensions";
import { BackupSection, Choice, Toggle } from "./Settings";
import Icon from "../components/Icon";

/** Well-known Mihon-compatible extension repositories, offered as one-click suggestions. */
const SUGGESTED_REPOS = [{ name: "Keiyoushi", url: "https://raw.githubusercontent.com/keiyoushi/extensions/repo/repo.json" }];

const STEPS = ["Welcome", "Your library", "Sources", "Main source", "Reading", "General"] as const;

/** First-run setup: sources, an optional backup import, and the main reading preferences. */
export default function Setup({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const last = step === STEPS.length - 1;

  const finish = async () => {
    await updateSettings({ setupDone: true });
    onDone();
  };

  return (
    <div className="setup">
      <div className="setup-card">
        <div className="setup-progress" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
          {STEPS.map((s, i) => (
            <span key={s} className={`setup-dot ${i === step ? "current" : ""} ${i < step ? "done" : ""}`} title={s} />
          ))}
          <span className="grow" />
          {step > 0 && (
            <button className="link" onClick={finish}>
              Skip setup
            </button>
          )}
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={step}
            className="setup-body"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16, transition: { duration: 0.12 } }}
            transition={{ duration: 0.2 }}
          >
            {step === 0 && <WelcomeStep />}
            {step === 1 && <LibraryStep />}
            {step === 2 && <SourcesStep />}
            {step === 3 && <MainSourceStep />}
            {step === 4 && <ReadingStep />}
            {step === 5 && <GeneralStep />}
          </motion.div>
        </AnimatePresence>

        <div className="setup-nav">
          {step > 0 ? (
            <button className="btn ghost" onClick={() => setStep(step - 1)}>
              <Icon name="back" size={15} /> Back
            </button>
          ) : (
            <span />
          )}
          <button className="btn primary" onClick={() => (last ? finish() : setStep(step + 1))}>
            {step === 0 ? "Get started" : last ? "Start reading" : "Continue"}
            {!last && <Icon name="forward" size={15} />}
          </button>
        </div>
      </div>
    </div>
  );
}

function StepHead({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="setup-head">
      <h1>{title}</h1>
      <p className="muted">{desc}</p>
    </div>
  );
}

function WelcomeStep() {
  return (
    <div className="setup-welcome">
      <img src="/icon.png" alt="" className="setup-icon" />
      <h1>Welcome to Shiori</h1>
      <p className="muted">
        A manga reader for your PC that works with Mihon and Tachiyomi extensions. Let's get you set up; it takes about a
        minute, and you can change everything later in Settings.
      </p>
    </div>
  );
}

function LibraryStep() {
  return (
    <>
      <StepHead
        title="Bring your library"
        desc="Coming from Eclipse or Mihon? Import your backup to bring over your library, progress, history and sources. Otherwise, skip this step."
      />
      <BackupSection showExport={false} />
    </>
  );
}

function SourcesStep() {
  const [stores, setStores] = useState<string[]>([]);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadStores = () =>
    listStores()
      .then((s) => setStores(s.map((x) => x.indexUrl)))
      .catch(() => {});
  useEffect(() => {
    loadStores();
  }, []);

  const quickAdd = async (url: string) => {
    setAdding(url);
    setError(null);
    try {
      await addStore(url);
      await loadStores();
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAdding(null);
    }
  };

  return (
    <>
      <StepHead
        title="Add your sources"
        desc="Sources come from extension repositories, the same ones Mihon and Eclipse use. Add a repository, then install the sources you read from."
      />
      <div className="setup-suggest">
        {SUGGESTED_REPOS.map((r) => {
          const added = stores.includes(r.url);
          return (
            <button key={r.url} className={`chip ${added ? "include" : ""}`} disabled={added || adding !== null} onClick={() => quickAdd(r.url)}>
              {added ? <Icon name="check" size={14} /> : <Icon name="puzzle" size={14} />}
              {adding === r.url ? "Adding…" : added ? `${r.name} added` : `Add ${r.name}`}
            </button>
          );
        })}
        <span className="muted small">or paste any Mihon-compatible repository below.</span>
      </div>
      {error && <div className="error-box">{error}</div>}
      <div className="card setup-ext">
        <Extensions key={refreshKey} showIntro={false} />
      </div>
    </>
  );
}

function MainSourceStep() {
  const settings = useSettings();
  const [sources, setSources] = useState<Source[] | null>(null);
  useEffect(() => {
    listSources()
      .then((list) => {
        setSources(list);
        // Suggest the first installed source as the main one.
        if (!settings.mainSourceId && list[0]) updateSettings({ mainSourceId: list[0].id });
      })
      .catch(() => setSources([]));
  }, []);

  const options = (none: string) => [{ id: "", name: none }, ...(sources ?? []).map((s) => ({ id: s.id, name: `${s.name} (${s.lang})` }))];

  return (
    <>
      <StepHead
        title="Choose your main source"
        desc="Search and Home look here first. If it's down or doesn't have something, Shiori tries your backup source automatically."
      />
      {sources?.length === 0 ? (
        <div className="empty-state">
          <p>No sources installed yet. Go back a step to install some, or set this later in Settings.</p>
        </div>
      ) : (
        <div className="card">
          <Choice
            label="Main source"
            value={settings.mainSourceId ?? ""}
            options={options("Choose a source")}
            onChange={(v) => updateSettings({ mainSourceId: v || null })}
          />
          <Choice
            label="Backup source"
            desc="Optional."
            value={settings.backupSourceId ?? ""}
            options={options("None")}
            onChange={(v) => updateSettings({ backupSourceId: v || null })}
          />
        </div>
      )}
    </>
  );
}

function ReadingStep() {
  const settings = useSettings();
  return (
    <>
      <StepHead title="How do you like to read?" desc="Pick a default; you can switch any time from inside the reader." />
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
      <div className="card">
        <Choice
          label="Reader controls"
          desc="Bars beside the page, or hidden until you move the mouse to the top or bottom edge."
          value={settings.readerControls}
          options={[
            { id: "bars", name: "Bars outside the page" },
            { id: "hidden", name: "Hidden until needed" },
          ]}
          onChange={(v) => updateSettings({ readerControls: v })}
        />
        <Toggle
          label="Separate mode for webtoons"
          desc="Manhwa, webtoons and long strips open in their own mode."
          value={settings.webtoonSeparate}
          onChange={(v) => updateSettings({ webtoonSeparate: v })}
        />
        {settings.webtoonSeparate && (
          <Choice<ReaderMode>
            label="Mode for webtoons"
            value={settings.webtoonMode}
            options={READER_MODES.map((m) => ({ id: m.id, name: m.name }))}
            onChange={(v) => updateSettings({ webtoonMode: v })}
          />
        )}
      </div>
    </>
  );
}

function GeneralStep() {
  const settings = useSettings();
  return (
    <>
      <StepHead title="A few last things" desc="That's it after this. Everything here is also in Settings." />
      <div className="card">
        <Toggle
          label="Compact sidebar"
          desc="Show the sidebar as icons only. Ctrl+S switches."
          value={settings.sidebarAutoHide}
          onChange={(v) => updateSettings({ sidebarAutoHide: v })}
        />
        <Toggle
          label="Check for source updates on launch"
          value={settings.checkUpdatesOnLaunch}
          onChange={(v) => updateSettings({ checkUpdatesOnLaunch: v })}
        />
        <Toggle label="Show 18+ sources" value={settings.showNsfw} onChange={(v) => updateSettings({ showNsfw: v })} />
        <Toggle
          label="Keep screen on while reading"
          value={settings.keepAwake}
          onChange={(v) => updateSettings({ keepAwake: v })}
        />
      </div>
    </>
  );
}
