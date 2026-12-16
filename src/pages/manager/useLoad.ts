import { useEffect, useRef, useState } from 'react';
import { problem } from './dates';
import { observeRealtimeRefresh } from '../../realtime/refresh';

type LiveLoad = { topic: 'workforce'; paused?: boolean };

/**
 * Loads data for [key] and aborts the previous load when the key changes. While the key's
 * result is not in yet, `data` is null unless an unchanged retainKey keeps the previous
 * view mounted during a refresh (for example, after adding a schedule assignment).
 */
export function useLoad<T>(key: string, load: (signal: AbortSignal) => Promise<T>, retainKey?: string, live?: LiveLoad) {
  const [result, setResult] = useState<{ key: string; retainKey?: string; data: T | null; error: string } | null>(null);
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });
  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const data = await loader.current(controller.signal);
        if (!controller.signal.aborted) setResult({ key, retainKey, data, error: '' });
      } catch (reason) {
        if (!controller.signal.aborted) setResult(previous => ({ key, retainKey,
          data: previous?.key === key ? previous.data : null, error: problem(reason) }));
      }
    };
    let stop = () => {};
    if (live?.topic && !live.paused) stop = observeRealtimeRefresh(refresh, [live.topic], 30000);
    else void refresh();
    return () => { stop(); controller.abort(); };
  }, [key, retainKey, live?.topic, live?.paused]);
  const current = result?.key === key ? result : null;
  const retained = retainKey !== undefined && result?.retainKey === retainKey ? result : null;
  return { data: current?.data ?? retained?.data ?? null, error: current?.error ?? '', loading: current === null };
}
