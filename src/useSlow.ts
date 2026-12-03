import { useEffect, useState } from "react";

/** True once something has been loading for longer than `afterMs`, to show a "still waiting" note. */
export function useSlow(loading: boolean, afterMs = 8000): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading) {
      setSlow(false);
      return;
    }
    const t = setTimeout(() => setSlow(true), afterMs);
    return () => clearTimeout(t);
  }, [loading, afterMs]);
  return slow;
}
