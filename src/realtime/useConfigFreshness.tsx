import { useEffect, useRef, useState } from 'react';
import { observeRealtimeRefresh } from './refresh';

export function useConfigFreshness(scope: string, baseline: unknown, read: (signal: AbortSignal) => Promise<unknown>, busy = false,
  topic: 'config' | 'recommendations' = 'config') {
  const key = JSON.stringify(baseline);
  const [result, setResult] = useState<{ scope: string; key: string; changed: boolean }>();
  const reader = useRef(read);
  useEffect(() => { reader.current = read; });
  useEffect(() => {
    if (key === undefined || busy) return;
    const controller = new AbortController();
    const stop = observeRealtimeRefresh(async () => {
      const current = await reader.current(controller.signal);
      if (!controller.signal.aborted) setResult({ scope, key, changed: JSON.stringify(current) !== key });
    }, [topic], 30000);
    return () => { stop(); controller.abort(); };
  }, [scope, key, busy, topic]);
  return result?.scope === scope && result.key === key ? result.changed : false;
}

