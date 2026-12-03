import { useEffect, useState } from "react";
import { getEngineStatus, isEngineUp, onEngineStatus, pingEngine, restartEngine } from "../api";
import Icon from "./Icon";

/**
 * Appears when the manga engine stops answering. It keeps checking in the background, and if the
 * engine has actually stopped (e.g. it ran out of memory) offers to restart it.
 */
export default function EngineBanner({ onRecovered }: { onRecovered: () => void }) {
  const [up, setUp] = useState(isEngineUp());
  const [stopped, setStopped] = useState<{ exitCode: number | null } | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => onEngineStatus(setUp), []);

  // While it's unreachable, check every few seconds whether it's back or has stopped.
  useEffect(() => {
    if (up) {
      setStopped(null);
      return;
    }
    let cancelled = false;
    const check = async () => {
      if (await pingEngine()) return; // reachable again: the banner hides itself
      const status = await getEngineStatus();
      if (!cancelled && status?.managed && !status.running) setStopped({ exitCode: status.exitCode });
    };
    check();
    const t = setInterval(check, 4000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [up]);

  if (up) return null;

  const restart = async () => {
    setRestarting(true);
    setError(null);
    try {
      await restartEngine();
      onRecovered();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRestarting(false);
    }
  };

  // Exit code 3 is what Java uses when it runs out of memory.
  const outOfMemory = stopped?.exitCode === 3;
  return (
    <div className="engine-banner" role="alert">
      {restarting ? (
        <>
          <div className="spinner small" /> Restarting the manga engine…
        </>
      ) : stopped ? (
        <>
          <Icon name="close" size={16} />
          <span className="grow">
            The manga engine stopped
            {outOfMemory ? " because it ran out of memory. Raising the limit in Settings → Storage can help." : "."}
            {error && <span className="muted"> {error}</span>}
          </span>
          <button className="btn primary" onClick={restart}>
            Restart
          </button>
        </>
      ) : (
        <>
          <div className="spinner small" /> Reconnecting to the manga engine…
        </>
      )}
    </div>
  );
}
