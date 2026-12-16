import { useEffect, useState } from 'react';
import { isRealtimeConnected, REALTIME_RECONCILE_MS, subscribeRealtime } from '../../realtime/operations';

export function useTaskPolling<T>(load: (signal: AbortSignal) => Promise<T>, paused = false, realtimeTasks: boolean | 'events' | 'incidents' | 'manager' = false) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ load: typeof load; data?: T; error: string; checkedAt?: Date }>({ load, error: '' });
  useEffect(() => {
    if (paused) return;
    let disposed = false;
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pushTimer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let loading = false;
    let queued = false;
    async function poll() {
      if (disposed || document.visibilityState === 'hidden') return;
      if (loading) { queued = true; return; }
      clearTimeout(timer);
      loading = true;
      controller = new AbortController();
      const request = controller;
      try {
        const data = await load(request.signal);
        if (disposed || request.signal.aborted) return;
        failures = 0;
        setState({ load, data, error: '', checkedAt: new Date() });
      } catch (reason) {
        if (disposed || request.signal.aborted) return;
        failures++;
        const error = reason instanceof Error ? reason.message : 'Could not load tasks. Try again.';
        setState(previous => ({ ...(previous.load === load ? previous : { load }), error }));
      } finally {
        loading = false;
        if (!disposed) {
          const delay = queued ? 100 : realtimeTasks && isRealtimeConnected() && failures === 0
            ? REALTIME_RECONCILE_MS : Math.min(4000 * 2 ** failures, 30000);
          queued = false;
          timer = setTimeout(() => void poll(), delay);
        }
      }
    }
    function visibilityChanged() {
      clearTimeout(timer);
      controller?.abort();
      if (document.visibilityState !== 'hidden') void poll();
    }
    document.addEventListener('visibilitychange', visibilityChanged);
    const unsubscribe = realtimeTasks ? subscribeRealtime(event => {
      if (event !== 'tasks' && event !== realtimeTasks && event !== 'resync' && event !== 'connection') return;
      if (loading) { queued = true; return; }
      if (pushTimer !== undefined) return;
      pushTimer = setTimeout(() => { pushTimer = undefined; void poll(); }, 100);
    }) : () => {};
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
      clearTimeout(pushTimer);
      controller?.abort();
      unsubscribe();
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, [load, paused, attempt, realtimeTasks]);
  const value = state.load === load ? state : { data: undefined, error: '', checkedAt: undefined };
  return { ...value, refresh: () => setAttempt(n => n + 1) };
}
