import { useState } from "react";
import { installUpdate, useBackgroundUpdateCheck, useUpdateState } from "../updater";
import Icon from "./Icon";

/** A small notice when a new version of Shiori is ready. "Later" hides it until the next start. */
export default function UpdateBanner() {
  useBackgroundUpdateCheck();
  const s = useUpdateState();
  const [later, setLater] = useState(false);

  if (s.state === "downloading" || s.state === "installing") {
    return (
      <div className="engine-banner update-banner" role="status">
        <div className="spinner small" />
        <span className="grow">
          {s.state === "installing"
            ? "Installing the update. Shiori will close and reopen…"
            : `Downloading the update${s.percent !== null ? ` · ${s.percent}%` : "…"}`}
        </span>
      </div>
    );
  }
  if (s.state !== "available" || later) return null;
  return (
    <div className="engine-banner update-banner" role="status">
      <Icon name="download" size={16} />
      <span className="grow">A new version of Shiori is ready.</span>
      <button className="btn ghost" onClick={() => setLater(true)}>
        Later
      </button>
      <button className="btn primary" onClick={installUpdate}>
        Update now
      </button>
    </div>
  );
}
