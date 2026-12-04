import { useEffect, useMemo, useRef, useState } from "react";
import { listSources, type Manga, type Source } from "../api";
import { findMatches, migrateSeries, type MigrationSource } from "../migrate";
import { useSettings } from "../settings";
import { Dialog } from "./Categories";
import Cover from "./Cover";
import Icon from "./Icon";
import Select from "./Select";

type Row = {
  item: MigrationSource;
  state: "waiting" | "searching" | "found" | "none" | "error" | "same" | "moving" | "done" | "failed";
  matches: Manga[];
  pick: number | null;
  include: boolean;
  /** The match may not be the same series (titles differ): worth a look. */
  unsure: boolean;
  message?: string;
};

/**
 * Switch one or more series to another source: pick the source, check the matches it finds
 * (change any that look wrong), then move them over with their progress.
 */
export default function MigrateDialog({
  items,
  onClose,
  onDone,
}: {
  items: MigrationSource[];
  onClose: () => void;
  /** Called once switching has finished, with each series' old and new id. */
  onDone: (moved: { from: number; to: number }[]) => void;
}) {
  const settings = useSettings();
  const [sources, setSources] = useState<Source[] | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [phase, setPhase] = useState<"pick" | "moving" | "finished">("pick");
  const [retryFor, setRetryFor] = useState<number | null>(null);
  const [retryQuery, setRetryQuery] = useState("");
  const [total, setTotal] = useState(0);
  const searchRun = useRef(0);

  useEffect(() => {
    listSources()
      .then((all) => {
        setSources(all);
        // Suggest the main source (else the backup one, else any) unless everything is already on it.
        const allOn = (id: string) => items.every((i) => i.sourceId === id);
        const ids = [settings.mainSourceId, settings.backupSourceId, ...all.map((s) => s.id)];
        const suggestion = ids.find((id) => id && !allOn(id) && all.some((s) => s.id === id));
        setTarget(suggestion ?? null);
      })
      .catch(() => setSources([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patch = (id: number, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.item.id === id ? { ...r, ...p } : r)));

  const search = async (row: MigrationSource, query: string | undefined, sourceId: string, run: number) => {
    patch(row.id, { state: "searching", message: undefined });
    try {
      const { matches, confident } = await findMatches(row, sourceId, query);
      if (run !== searchRun.current) return;
      patch(row.id, {
        state: matches.length ? "found" : "none",
        matches,
        pick: matches.length ? matches[0].id : null,
        include: matches.length > 0,
        unsure: !confident,
      });
    } catch (e) {
      if (run !== searchRun.current) return;
      patch(row.id, { state: "error", matches: [], pick: null, include: false, message: (e as Error).message });
    }
  };

  // Look each series up on the chosen source, two at a time so the source isn't flooded.
  useEffect(() => {
    if (!target) return;
    const run = ++searchRun.current;
    const fresh: Row[] = items.map((item) => ({
      item,
      state: item.sourceId === target ? "same" : "waiting",
      matches: [],
      pick: null,
      include: false,
      unsure: false,
    }));
    setRows(fresh);
    const queue = fresh.filter((r) => r.state === "waiting").map((r) => r.item);
    const next = async () => {
      while (queue.length && run === searchRun.current) {
        const item = queue.shift()!;
        await search(item, undefined, target, run);
      }
    };
    next();
    next();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const chosen = rows.filter((r) => r.include && r.pick !== null && r.state === "found");
  const targetName = sources?.find((s) => s.id === target)?.name ?? "the new source";

  const start = async () => {
    setPhase("moving");
    setTotal(chosen.length);
    const moved: { from: number; to: number }[] = [];
    for (const r of chosen) {
      patch(r.item.id, { state: "moving" });
      try {
        await migrateSeries(r.item.id, r.pick!);
        moved.push({ from: r.item.id, to: r.pick! });
        patch(r.item.id, { state: "done" });
      } catch (e) {
        patch(r.item.id, { state: "failed", message: (e as Error).message });
      }
    }
    setPhase("finished");
    onDone(moved);
  };

  const sourceOptions = useMemo(
    () =>
      (sources ?? []).map((s) => ({
        value: s.id,
        label: s.name,
        hint: s.id === settings.mainSourceId ? "main" : s.id === settings.backupSourceId ? "backup" : s.lang,
      })),
    [sources, settings.mainSourceId, settings.backupSourceId],
  );

  const done = rows.filter((r) => r.state === "done").length;
  const failed = rows.filter((r) => r.state === "failed").length;
  const stillSearching = rows.some((r) => r.state === "searching" || r.state === "waiting");

  return (
    <Dialog title={items.length === 1 ? "Switch source" : `Switch source · ${items.length} series`} onClose={phase === "moving" ? () => {} : onClose} wide>
      <div className="migrate-target">
        <span className="muted">Move to</span>
        <Select value={target} options={sourceOptions} onChange={setTarget} ariaLabel="New source" placeholder="Choose a source" />
      </div>
      <p className="muted small migrate-note">
        Read chapters, where you're up to, reading history and categories come along. The old copy leaves your library;
        its progress is kept if you ever switch back.
      </p>

      <div className="migrate-rows">
        {rows.map((r) => {
          const match = r.matches.find((m) => m.id === r.pick);
          const editable = phase === "pick" && (r.state === "found" || r.state === "none" || r.state === "error");
          return (
            <div key={r.item.id} className={`migrate-row ${r.include ? "" : "off"}`}>
              <input
                type="checkbox"
                checked={r.include}
                disabled={phase !== "pick" || r.state !== "found"}
                onChange={(e) => patch(r.item.id, { include: e.target.checked })}
                aria-label={`Switch ${r.item.title}`}
              />
              <div className="migrate-side">
                <Cover src={r.item.thumbnailUrl} title={r.item.title} mangaId={r.item.id} className="migrate-cover" />
                <div className="migrate-text">
                  <div className="migrate-title">{r.item.title}</div>
                  <div className="muted small">{r.item.sourceName}</div>
                </div>
              </div>
              <Icon name="forward" size={16} />
              <div className="migrate-side">
                {match ? (
                  <Cover src={match.thumbnailUrl} title={match.title} className="migrate-cover" />
                ) : (
                  <div className="cover migrate-cover">
                    <div className="cover-placeholder">?</div>
                  </div>
                )}
                <div className="migrate-text">
                  {r.state === "same" && <div className="muted small">Already on {targetName}</div>}
                  {(r.state === "waiting" || r.state === "searching") && <div className="muted small">Looking on {targetName}…</div>}
                  {r.state === "none" && <div className="muted small">Not found on {targetName}</div>}
                  {r.state === "error" && <div className="error small">{r.message}</div>}
                  {(r.state === "found" || r.state === "moving" || r.state === "done" || r.state === "failed") && (
                    <>
                      {editable && r.matches.length > 1 ? (
                        <Select
                          value={r.pick}
                          options={r.matches.map((m) => ({ value: m.id, label: m.title }))}
                          onChange={(id) => patch(r.item.id, { pick: id, include: true, unsure: false })}
                          ariaLabel="Match"
                          className="migrate-pick"
                        />
                      ) : (
                        <div className="migrate-title">{match?.title}</div>
                      )}
                      {r.state === "found" && r.unsure && <div className="small warn-text">Names differ, check it's the same series</div>}
                      {r.state === "moving" && <div className="muted small">Moving…</div>}
                      {r.state === "done" && <div className="small ok-text">Switched</div>}
                      {r.state === "failed" && <div className="error small">{r.message}</div>}
                    </>
                  )}
                  {editable &&
                    (retryFor === r.item.id ? (
                      <form
                        className="row migrate-retry"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!retryQuery.trim() || !target) return;
                          setRetryFor(null);
                          search(r.item, retryQuery.trim(), target, searchRun.current);
                        }}
                      >
                        <input className="input" autoFocus value={retryQuery} onChange={(e) => setRetryQuery(e.target.value)} placeholder="Other title" />
                        <button className="btn" type="submit">
                          Search
                        </button>
                      </form>
                    ) : (
                      <button
                        className="link-btn small"
                        onClick={() => {
                          setRetryFor(r.item.id);
                          setRetryQuery(r.item.title);
                        }}
                      >
                        Search another title
                      </button>
                    ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="row migrate-actions">
        {phase === "finished" ? (
          <>
            <span className="grow muted small">
              {done} switched{failed ? ` · ${failed} couldn't be switched` : ""}
            </span>
            <button className="btn primary" onClick={onClose}>
              Done
            </button>
          </>
        ) : (
          <>
            <span className="grow muted small">{phase === "moving" ? `Switching ${Math.min(total, done + failed + 1)} of ${total}…` : stillSearching ? "Finding matches…" : ""}</span>
            <button className="btn ghost" onClick={onClose} disabled={phase === "moving"}>
              Cancel
            </button>
            <button className="btn primary" onClick={start} disabled={phase === "moving" || !chosen.length}>
              {phase === "moving" ? "Switching…" : `Switch ${chosen.length || ""}`.trim()}
            </button>
          </>
        )}
      </div>
    </Dialog>
  );
}
