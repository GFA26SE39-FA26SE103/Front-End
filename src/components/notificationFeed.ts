import { compactNotification } from './notificationText';
import { useSyncExternalStore } from 'react';
import { listNotifications, type NotificationItem } from '../api/notifications';
import { loadSession } from '../auth/session';
import { isRealtimeConnected, REALTIME_RECONCILE_MS, subscribeRealtime } from '../realtime/operations';

export type NotificationToast = { id: string; title: string; message: string };
export type NotificationFeedSnapshot = { unread: number; toasts: NotificationToast[]; items: NotificationItem[]; loading: boolean; error: string };

export const NOTIFICATION_POLL_MS = 5_000;
export const NOTIFICATION_TOAST_MS = 3_000;
const MAX_TOASTS = 3;

/**
 * One shared poll of the caller's in-app notifications for every Admin/Operator/Manager page.
 * The first load is history (no toasts); notifications that appear after it pop a toast for 3 seconds.
 */
export function createNotificationFeed(
  fetchItems: (signal?: AbortSignal) => Promise<NotificationItem[]> = listNotifications,
  currentUser: () => string | null = () => loadSession()?.user.userId ?? null,
) {
  const empty: NotificationFeedSnapshot = { unread: 0, toasts: [], items: [], loading: true, error: '' };
  let snapshot = empty;
  let generation = 0;
  let controller: AbortController | undefined;
  const acknowledged = new Map<string, string>();
  let seen: Set<string> | null = null;
  let owner: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pushTimer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribeRealtime: (() => void) | undefined;
  let subscribers = 0;
  let loading = false;
  let queued = false;
  const listeners = new Set<() => void>();

  const emit = (next: NotificationFeedSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };
  const dismiss = (id: string) => {
    if (snapshot.toasts.some((toast) => toast.id === id))
      emit({ ...snapshot, toasts: snapshot.toasts.filter((toast) => toast.id !== id) });
  };
  const refresh = async () => {
    const user = currentUser();
    if (!user) { owner = null; seen = null; acknowledged.clear(); emit(empty); return; }
    if (user !== owner) {
      owner = user;
      seen = null;
      acknowledged.clear();
      emit(empty);
    }
    if (loading) { queued = true; return; }
    loading = true;
    const version = generation;
    controller = new AbortController();
    emit({ ...snapshot, error: '' });
    try {
      const value = await fetchItems(controller.signal);
      if (version !== generation) return;
      const items = value.map(item => ({ ...item, readAt: item.readAt ?? acknowledged.get(item.notificationId) ?? null }));
      for (const id of acknowledged.keys()) {
        if (!value.some(item => item.notificationId === id && !item.readAt)) acknowledged.delete(id);
      }
      if (owner !== user || currentUser() !== user) return;
      const known = seen;
      const fresh = known ? items.filter((item) => !item.readAt && !known.has(item.notificationId)).slice(0, MAX_TOASTS) : [];
      seen = new Set(items.map((item) => item.notificationId));
      const added = fresh.map(compactNotification).map((item) => ({ id: item.notificationId, title: item.title, message: item.message }));
      emit({ items, loading: false, error: '', unread: items.filter((item) => !item.readAt).length, toasts: [...added, ...snapshot.toasts].slice(0, MAX_TOASTS) });
      added.forEach((toast) => setTimeout(() => {
        if (version === generation && owner === user) dismiss(toast.id);
      }, NOTIFICATION_TOAST_MS));
    } catch (reason) {
      if (version === generation && owner === user && currentUser() === user)
        emit({ ...snapshot, loading: false, error: reason instanceof Error ? reason.message : 'Notifications could not be loaded.' });
    } finally {
      if (version !== generation) return;
      loading = false;
      if (queued) { queued = false; void refresh(); }
      else if (subscribers > 0) {
        clearTimeout(timer);
        timer = setTimeout(() => void refresh(), isRealtimeConnected() ? REALTIME_RECONCILE_MS : NOTIFICATION_POLL_MS);
      }
    }
  };
  const acknowledge = (ids: Iterable<string>, at: string) => {
    if (owner !== currentUser()) return;
    for (const id of ids) if (snapshot.items.some(item => item.notificationId === id)) acknowledged.set(id, at);
    const items = snapshot.items.map(item => ({ ...item, readAt: item.readAt ?? acknowledged.get(item.notificationId) ?? null }));
    emit({ ...snapshot, items, unread: items.filter(item => !item.readAt).length });
  };
  const visible = () => { if (document.visibilityState !== 'hidden') void refresh(); };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    subscribers += 1;
    if (subscribers === 1) {
      void refresh();
      document.addEventListener('visibilitychange', visible);
      unsubscribeRealtime = subscribeRealtime(event => {
        if (event !== 'notifications' && event !== 'resync' && event !== 'connection') return;
        if (pushTimer !== undefined) return;
        pushTimer = setTimeout(() => { pushTimer = undefined; void refresh(); }, 100);
      });
    }
    return () => {
      listeners.delete(listener);
      subscribers -= 1;
      if (subscribers === 0) {
        clearTimeout(timer); clearTimeout(pushTimer); pushTimer = undefined; unsubscribeRealtime?.();
        document.removeEventListener('visibilitychange', visible);
        generation += 1; controller?.abort(); loading = false; queued = false;
        owner = null; seen = null; acknowledged.clear(); snapshot = empty;
      }
    };
  };
  return { subscribe, getSnapshot: () => currentUser() === owner ? snapshot : empty, refresh, dismiss, acknowledge };
}

const feed = createNotificationFeed();
const idle = () => () => {};

/** Unread count and live toasts. Disabled under Vitest so page tests keep their own API mocks. */
export function useNotificationFeed(enabled = import.meta.env.MODE !== 'test') {
  return useSyncExternalStore(enabled ? feed.subscribe : idle, feed.getSnapshot);
}
export const refreshNotificationFeed = () => feed.refresh();
export const dismissNotificationToast = (id: string) => feed.dismiss(id);

export const acknowledgeNotificationFeed = (ids: Iterable<string>, at: string) => feed.acknowledge(ids, at);
