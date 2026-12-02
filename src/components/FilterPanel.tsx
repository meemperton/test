import type { Filter, FilterChange, TriState } from "../api";

/** What the user changed, keyed "i" for top-level filters and "i.j" for filters inside a group. */
export type FilterValues = Record<string, unknown>;

const NEXT_TRI: Record<TriState, TriState> = { IGNORE: "INCLUDE", INCLUDE: "EXCLUDE", EXCLUDE: "IGNORE" };

function changeFor(f: Filter, position: number, v: unknown): FilterChange | null {
  switch (f.type) {
    case "SelectFilter":
      return v === undefined || v === f.default ? null : { position, selectState: v as number };
    case "TextFilter":
      return !v ? null : { position, textState: v as string };
    case "CheckBoxFilter":
      return v === undefined || v === f.default ? null : { position, checkBoxState: v as boolean };
    case "TriStateFilter":
      return v === undefined || v === f.default ? null : { position, triState: v as TriState };
    case "SortFilter":
      return v === undefined ? null : { position, sortState: v as { index: number; ascending: boolean } };
    default:
      return null;
  }
}

/** Turns the user's choices into the list of changes the engine expects. */
export function toFilterChanges(filters: Filter[], values: FilterValues): FilterChange[] {
  const out: FilterChange[] = [];
  filters.forEach((f, i) => {
    if (f.type === "GroupFilter") {
      f.filters.forEach((child, j) => {
        const c = changeFor(child, j, values[`${i}.${j}`]);
        if (c) out.push({ position: i, groupChange: c });
      });
    } else {
      const c = changeFor(f, i, values[String(i)]);
      if (c) out.push(c);
    }
  });
  return out;
}

export function countActive(filters: Filter[], values: FilterValues): number {
  return toFilterChanges(filters, values).length;
}

function Leaf({
  f,
  value,
  onChange,
}: {
  f: Filter;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  switch (f.type) {
    case "HeaderFilter":
      return <div className="filter-header muted small">{f.name}</div>;
    case "SeparatorFilter":
      return <hr className="filter-sep" />;
    case "TextFilter":
      return (
        <label className="filter-field">
          <span>{f.name}</span>
          <input className="input" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} />
        </label>
      );
    case "SelectFilter":
      return (
        <label className="filter-field">
          <span>{f.name}</span>
          <select className="input" value={(value as number) ?? f.default} onChange={(e) => onChange(Number(e.target.value))}>
            {f.values.map((v, i) => (
              <option key={i} value={i}>
                {v}
              </option>
            ))}
          </select>
        </label>
      );
    case "SortFilter": {
      const cur = (value as { index: number; ascending: boolean } | undefined) ?? f.default ?? { index: 0, ascending: false };
      return (
        <label className="filter-field">
          <span>{f.name}</span>
          <div className="row">
            <select
              className="input grow"
              value={cur.index}
              onChange={(e) => onChange({ index: Number(e.target.value), ascending: cur.ascending })}
            >
              {f.values.map((v, i) => (
                <option key={i} value={i}>
                  {v}
                </option>
              ))}
            </select>
            <button className="btn" onClick={() => onChange({ index: cur.index, ascending: !cur.ascending })}>
              {cur.ascending ? "↑ Asc" : "↓ Desc"}
            </button>
          </div>
        </label>
      );
    }
    case "CheckBoxFilter": {
      const on = (value as boolean | undefined) ?? f.default;
      return (
        <button className={`chip ${on ? "include" : ""}`} onClick={() => onChange(!on)}>
          {on && "✓ "}
          {f.name}
        </button>
      );
    }
    case "TriStateFilter": {
      const st = (value as TriState | undefined) ?? f.default;
      return (
        <button className={`chip ${st.toLowerCase()}`} onClick={() => onChange(NEXT_TRI[st])} title="Click: include → exclude → off">
          {st === "INCLUDE" ? "✓ " : st === "EXCLUDE" ? "✕ " : ""}
          {f.name}
        </button>
      );
    }
    default:
      return null;
  }
}

export default function FilterPanel({
  filters,
  values,
  onChange,
  onReset,
}: {
  filters: Filter[];
  values: FilterValues;
  onChange: (v: FilterValues) => void;
  onReset: () => void;
}) {
  const set = (key: string, v: unknown) => onChange({ ...values, [key]: v });
  return (
    <div className="filter-panel card">
      {filters.length === 0 && <p className="muted">This source has no filters.</p>}
      {filters.map((f, i) =>
        f.type === "GroupFilter" ? (
          <div className="filter-group" key={i}>
            <div className="filter-group-name">{f.name}</div>
            <div className="chips">
              {f.filters.map((child, j) => (
                <Leaf key={j} f={child} value={values[`${i}.${j}`]} onChange={(v) => set(`${i}.${j}`, v)} />
              ))}
            </div>
          </div>
        ) : (
          <Leaf key={i} f={f} value={values[String(i)]} onChange={(v) => set(String(i), v)} />
        ),
      )}
      {filters.length > 0 && (
        <div className="row filter-actions">
          <button className="btn ghost" onClick={onReset}>
            Reset
          </button>
        </div>
      )}
    </div>
  );
}
