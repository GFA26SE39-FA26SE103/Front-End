import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { listSwapRequests, SHIFT_CHANGES_UPDATED } from '../api/planning';
import { loadSession } from '../auth/session';
import s from './NotificationToasts.module.css';

/** Pending Manager decisions, independent of whether their notifications were read. */
export function ShiftChangesBadge({ enabled = import.meta.env.MODE !== 'test' }: { enabled?: boolean }) {
  const [count, setCount] = useState(0);
  const { pathname } = useLocation();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let loading = false;
    let queued = false;
    const refresh = async () => {
      if (document.visibilityState === 'hidden' || controller.signal.aborted) return;
      if (loading) { queued = true; return; }
      const owner = loadSession();
      if (owner?.user.role !== 'MANAGER') { setCount(0); return; }
      loading = true;
      try {
        const requests = await listSwapRequests('PENDING_MANAGER', controller.signal);
        if (!controller.signal.aborted && loadSession()?.user.userId === owner.user.userId)
          setCount(requests.filter((request) => request.status === 'PENDING_MANAGER' && request.canDecide).length);
      } catch {
        // Retain the last count while a transient request fails. The next poll retries.
      } finally {
        loading = false;
        if (queued) { queued = false; void refresh(); }
      }
    };
    const onRefresh = () => { void refresh(); };
    onRefresh();
    const timer = setInterval(onRefresh, 10_000);
    window.addEventListener(SHIFT_CHANGES_UPDATED, onRefresh);
    window.addEventListener('focus', onRefresh);
    document.addEventListener('visibilitychange', onRefresh);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener(SHIFT_CHANGES_UPDATED, onRefresh);
      window.removeEventListener('focus', onRefresh);
      document.removeEventListener('visibilitychange', onRefresh);
    };
  }, [enabled, pathname]);
  return count > 0 ? <span className={s.badge} aria-label={`${count} shift ${count === 1 ? 'change' : 'changes'} awaiting your decision`}>{count > 99 ? '99+' : count}</span> : null;
}
