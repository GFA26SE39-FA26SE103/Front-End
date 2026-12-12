import { useEffect } from 'react';
import { renewSession } from '../api/auth';
import { applyRenewal, loadSession } from './session';

const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'input', 'wheel', 'touchmove'] as const;
const RENEW_INTERVAL_MS = 30_000;

export function useSessionActivity() {
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let pending = false;
    let lastActivity = 0;
    let nextRequest = 0;

    async function renew() {
      timer = undefined;
      const session = loadSession();
      if (!session || controller.signal.aborted) return;
      const started = Date.now();
      const activity = lastActivity;
      pending = true;
      nextRequest = started + RENEW_INTERVAL_MS;
      try {
        const renewed = await renewSession(controller.signal);
        if (!controller.signal.aborted) applyRenewal(session.accessToken, renewed, started - activity);
      } catch {
        // apiFetch handles revocation. Retry transient failures while this interaction is still renewable.
        if (!controller.signal.aborted && loadSession()?.accessToken === session.accessToken) {
          const remaining = Date.parse(session.expiresAt) - Date.now();
          if (remaining > 1_000) timer = window.setTimeout(renew, Math.min(5_000, remaining / 2));
        }
      } finally {
        pending = false;
        if (lastActivity > activity && !controller.signal.aborted) schedule();
      }
    }

    function schedule() {
      if (pending || timer !== undefined) return;
      const delay = Math.max(0, nextRequest - Date.now());
      if (delay) timer = window.setTimeout(renew, delay);
      else void renew();
    }

    function onActivity() {
      if (document.hidden) return;
      lastActivity = Date.now();
      schedule();
    }

    for (const event of ACTIVITY_EVENTS) window.addEventListener(event, onActivity, { capture: true, passive: true });
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, onActivity, true);
    };
  }, []);
}
