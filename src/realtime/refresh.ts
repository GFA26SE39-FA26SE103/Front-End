import { isRealtimeConnected, REALTIME_RECONCILE_MS, subscribeRealtime, type RealtimeEvent } from './operations';

/** Observe invalidations with bounded refresh cadence and an authoritative REST fallback. */
export function observeRealtimeRefresh(refresh: () => Promise<void>, topics: readonly RealtimeEvent[], fallbackMs: number) {
  let disposed = false, loading = false, queued = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pushTimer: ReturnType<typeof setTimeout> | undefined;
  const fallback = Math.min(60000, Math.max(1000, fallbackMs));
  const hidden = () => document.hidden || document.visibilityState === 'hidden';
  async function run() {
    if (disposed || hidden()) return;
    if (loading) { queued = true; return; }
    clearTimeout(timer); loading = true;
    try { await refresh(); }
    catch { /* The owning loader reports errors; keep reconciliation alive. */ }
    finally {
      loading = false;
      if (!disposed && !hidden()) {
        timer = setTimeout(() => void run(), queued ? 100 : isRealtimeConnected() ? REALTIME_RECONCILE_MS : fallback);
        queued = false;
      }
    }
  }
  const unsubscribe = subscribeRealtime(event => {
    if (disposed || hidden()) return;
    if (event !== 'resync' && event !== 'connection' && !topics.includes(event)) return;
    if (loading) { queued = true; return; }
    if (pushTimer !== undefined) return;
    pushTimer = setTimeout(() => { pushTimer = undefined; void run(); }, 100);
  });
  function visibilityChanged() {
    clearTimeout(timer); clearTimeout(pushTimer); pushTimer = undefined;
    if (!hidden()) void run();
  }
  document.addEventListener('visibilitychange', visibilityChanged);
  void run();
  return () => {
    disposed = true; clearTimeout(timer); clearTimeout(pushTimer); unsubscribe();
    document.removeEventListener('visibilitychange', visibilityChanged);
  };
}
