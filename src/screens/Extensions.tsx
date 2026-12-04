import { useEffect, useMemo, useState } from "react";
import {
  addStore,
  changeExtension,
  fetchExtensions,
  listStores,
  removeStore,
  serverAsset,
  type Extension,
  type ExtensionStore,
} from "../api";
import { langName } from "../lang";
import { updateSettings, useSettings } from "../settings";
import Select from "../components/Select";
import { confirmDialog } from "../components/Confirm";

export default function Extensions({ showIntro = true }: { showIntro?: boolean }) {
  const [stores, setStores] = useState<ExtensionStore[]>([]);
  const [exts, setExts] = useState<Extension[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [repoUrl, setRepoUrl] = useState("");
  const [addingRepo, setAddingRepo] = useState(false);
  const [search, setSearch] = useState("");
  const [lang, setLang] = useState("all");
  const showNsfw = useSettings().showNsfw;
  const setShowNsfw = (v: boolean) => updateSettings({ showNsfw: v });

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const [s, e] = await Promise.all([listStores(), fetchExtensions()]);
      setStores(s);
      setExts(e);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    refresh();
  }, []);

  const onAddRepo = async () => {
    if (!repoUrl.trim()) return;
    setAddingRepo(true);
    setError(null);
    try {
      await addStore(repoUrl);
      setRepoUrl("");
      await refresh();
    } catch (err) {
      setError(`Couldn't add that repository: ${(err as Error).message}`);
    } finally {
      setAddingRepo(false);
    }
  };

  const onRemoveRepo = async (url: string) => {
    const ok = await confirmDialog("Remove this repository? Extensions you already installed stay installed.", {
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;
    try {
      await removeStore(url);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const onChange = async (ext: Extension, action: "install" | "update" | "uninstall") => {
    setBusy((b) => ({ ...b, [ext.pkgName]: true }));
    setError(null);
    try {
      const updated = await changeExtension(ext.pkgName, action);
      if (updated) setExts((list) => list.map((e) => (e.pkgName === ext.pkgName ? updated : e)));
      else await refresh();
    } catch (err) {
      setError(`${ext.name}: ${(err as Error).message}`);
    } finally {
      setBusy((b) => ({ ...b, [ext.pkgName]: false }));
    }
  };

  const langs = useMemo(() => [...new Set(exts.map((e) => e.lang))].sort(), [exts]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return exts
      .filter((e) => showNsfw || !e.isNsfw)
      .filter((e) => lang === "all" || e.lang === lang)
      .filter((e) => !q || e.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [exts, search, lang, showNsfw]);

  const installed = visible.filter((e) => e.isInstalled);
  const available = visible.filter((e) => !e.isInstalled);

  const row = (e: Extension) => (
    <div className="ext-row" key={e.pkgName}>
      <img className="ext-icon" src={serverAsset(e.iconUrl)} alt="" loading="lazy" />
      <div className="ext-info">
        <div className="ext-name">
          {e.name}
          {e.isNsfw && <span className="badge red">18+</span>}
          {e.isObsolete && <span className="badge">Obsolete</span>}
        </div>
        <div className="muted small">
          {langName(e.lang)} · v{e.versionName}
        </div>
      </div>
      <div className="ext-actions">
        {busy[e.pkgName] ? (
          <div className="spinner small" />
        ) : e.isInstalled ? (
          <>
            {e.hasUpdate && (
              <button className="btn primary" onClick={() => onChange(e, "update")}>
                Update
              </button>
            )}
            <button className="btn" onClick={() => onChange(e, "uninstall")}>
              Uninstall
            </button>
          </>
        ) : (
          <button className="btn primary" onClick={() => onChange(e, "install")}>
            Install
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div>
      <div className="row between">
        <p className="muted small">{showIntro && "Sources come from extension repositories, the same ones Mihon and Eclipse use."}</p>
        <button className="btn" onClick={refresh} disabled={loading}>
          ↻ Refresh
        </button>
      </div>

      <section className="subcard">
        <h3>Repositories</h3>
        <p className="muted small">
          Paste the link to a Mihon/Tachiyomi extension repository (it usually ends in <code>repo.json</code> or{" "}
          <code>index.min.json</code>).
        </p>
        <div className="row">
          <input
            className="input grow"
            placeholder="https://…/repo.json"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && onAddRepo()}
          />
          <button className="btn primary" onClick={onAddRepo} disabled={addingRepo || !repoUrl.trim()}>
            {addingRepo ? "Adding…" : "Add"}
          </button>
        </div>
        {stores.map((s) => (
          <div className="repo-row" key={s.indexUrl}>
            <div>
              <div>{s.name}</div>
              <div className="muted small break">{s.indexUrl}</div>
            </div>
            <button className="btn danger" onClick={() => onRemoveRepo(s.indexUrl)}>
              Remove
            </button>
          </div>
        ))}
      </section>

      {error && <div className="error-box">{error}</div>}

      <div className="row filters">
        <input
          className="input grow"
          placeholder="Search extensions"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Select
          value={lang}
          onChange={setLang}
          ariaLabel="Language"
          options={[{ value: "all", label: "All languages" }, ...langs.map((l) => ({ value: l, label: langName(l) }))]}
        />
        <label className="check">
          <input type="checkbox" checked={showNsfw} onChange={(e) => setShowNsfw(e.target.checked)} /> Show 18+
        </label>
      </div>

      {loading ? (
        <div className="center">
          <div className="spinner" />
        </div>
      ) : exts.length === 0 ? (
        <div className="empty">
          No extensions yet. Add a repository above, then install the sources you want.
        </div>
      ) : (
        <>
          {installed.length > 0 && (
            <section>
              <h2>Installed ({installed.length})</h2>
              {installed.map(row)}
            </section>
          )}
          <section>
            <h2>Available ({available.length})</h2>
            {available.map(row)}
          </section>
        </>
      )}
    </div>
  );
}
