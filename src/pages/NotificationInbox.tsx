import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { listNotifications, markAllNotificationsRead, markNotificationRead, type NotificationItem } from '../api/notifications';
import { ManagerLayout } from '../components/ManagerLayout';
import { OperatorLayout } from '../components/OperatorLayout';
import { Button } from '../components/ui';
import { refreshNotificationFeed } from '../components/notificationFeed';
import s from './NotificationCenter.module.css';

export function OperatorNotifications() {
  return <OperatorLayout title="Notifications"><Inbox role="operator" /></OperatorLayout>;
}

export function ManagerNotifications() {
  return <ManagerLayout title="Notifications"><Inbox role="manager" /></ManagerLayout>;
}

type InboxRole = 'operator' | 'manager';
function category(item: NotificationItem) {
  if (/^(SWAP_|SHIFT_)/.test(item.type)) return 'Scheduling';
  if (item.type.startsWith('RECOMMENDATION_')) return 'Recommendations';
  if (item.type.startsWith('TASK_')) return 'Tasks';
  if (item.type.startsWith('EVENT_')) return 'Events';
  return 'General';
}
function destination(item: NotificationItem, role: InboxRole) {
  const recommendationId = item.type === 'RECOMMENDATION_ACCEPTED'
    ? /^Review recommendation ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):/i.exec(item.message)?.[1] : undefined;
  if (role === 'operator') {
    if (item.type === 'RECOMMENDATION_ACCEPTED') return `/operator/recommendations${recommendationId ? `/${recommendationId}?from=notifications` : ''}`;
    return item.taskId ? `/operator/tasks/${item.taskId}` : '/operator/tasks';
  }
  return item.type.startsWith('SWAP_') ? '/manager/swaps' : '/manager/schedule';
}
function timestamp(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Time unavailable' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function Inbox({ role }: { role: InboxRole }) {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const requestedId = search.get('notification');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reading, setReading] = useState<Set<string>>(new Set());
  const pending = useRef(new Map<string, Promise<boolean>>());
  const loaded = useRef(0);
  const acknowledged = useRef(new Map<string, string>());

  const load = useCallback(async () => {
    const generation = ++loaded.current;
    setLoading(true); setError('');
    try {
      const value = await listNotifications();
      if (loaded.current === generation) setItems(value.map((item) => ({ ...item, readAt: item.readAt ?? acknowledged.current.get(item.notificationId) ?? null })));
    } catch (reason) {
      if (loaded.current === generation) setError(reason instanceof Error ? reason.message : 'Notifications could not be loaded.');
    } finally { if (loaded.current === generation) setLoading(false); }
  }, []);
  const read = useCallback((item: NotificationItem): Promise<boolean> => {
    if (item.readAt || acknowledged.current.has(item.notificationId)) return Promise.resolve(true);
    const existing = pending.current.get(item.notificationId);
    if (existing) return existing;
    setReading((current) => new Set(current).add(item.notificationId));
    const request = (async () => {
      try {
        await markNotificationRead(item.notificationId);
        const now = new Date().toISOString();
        acknowledged.current.set(item.notificationId, now);
        setItems((current) => current.map((row) => row.notificationId === item.notificationId ? { ...row, readAt: row.readAt ?? now } : row));
        void refreshNotificationFeed();
        return true;
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'This notification could not be marked read. Try again.');
        return false;
      } finally {
        pending.current.delete(item.notificationId);
        setReading((current) => { const next = new Set(current); next.delete(item.notificationId); return next; });
      }
    })();
    pending.current.set(item.notificationId, request);
    return request;
  }, []);
  useEffect(() => {
    const state = loaded;
    const generation = ++state.current;
    listNotifications().then((value) => {
      if (state.current !== generation) return;
      setItems(value.map((item) => ({ ...item, readAt: item.readAt ?? acknowledged.current.get(item.notificationId) ?? null })));
      const requested = value.find((item) => item.notificationId === requestedId);
      if (requested) { setSelectedId(requested.notificationId); void read(requested); }
    }).catch((reason: unknown) => {
      if (state.current === generation) setError(reason instanceof Error ? reason.message : 'Notifications could not be loaded.');
    }).finally(() => { if (state.current === generation) setLoading(false); });
    return () => { state.current++; };
  }, [read, requestedId]);
  const select = (item: NotificationItem) => {
    setSelectedId(item.notificationId); setError('');
    void read(item);
  };
  const open = async (event: MouseEvent<HTMLAnchorElement>, item: NotificationItem) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) { void read(item); return; }
    event.preventDefault();
    if (await read(item)) navigate(destination(item, role));
  };
  const readAll = async () => {
    setBusy(true); setError('');
    // Update only the loaded rows; the server owns read-all semantics for arriving notifications.
    const ids = new Set(items.filter((item) => !item.readAt).map((item) => item.notificationId));
    try {
      await markAllNotificationsRead();
      const now = new Date().toISOString();
      ids.forEach((id) => acknowledged.current.set(id, now));
      setItems((current) => current.map((item) => ids.has(item.notificationId) ? { ...item, readAt: item.readAt ?? now } : item));
      void refreshNotificationFeed();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Notifications could not be marked read.'); }
    finally { setBusy(false); }
  };
  const unread = items.filter((item) => !item.readAt).length;
  const term = query.trim().toLocaleLowerCase();
  const visible = items.filter((item) => (filter === 'all' || !item.readAt) && (!term || `${item.title} ${item.message} ${category(item)}`.toLocaleLowerCase().includes(term)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const selected = items.find((item) => item.notificationId === selectedId);

  return <section className={s.inbox} aria-labelledby="notification-feed-title">
    <div className={s.inboxHeader}>
      <div><h2 id="notification-feed-title">Inbox</h2><p>{loading ? 'Loading your inbox…' : unread ? `${unread} unread ${unread === 1 ? 'notification' : 'notifications'}` : 'You are all caught up'}</p></div>
      <div className={s.inboxActions}>
        <Button variant="secondary" onClick={() => void load()} disabled={loading || busy}>Refresh</Button>
        <Button variant="secondary" onClick={() => void readAll()} disabled={!unread || busy}>{busy ? 'Updating…' : 'Mark all as read'}</Button>
      </div>
    </div>
    <div className={s.inboxToolbar}>
      <div className={s.filters} aria-label="Notification filters">
        <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All <span>{items.length}</span></button>
        <button type="button" aria-pressed={filter === 'unread'} onClick={() => setFilter('unread')}>Unread <span>{unread}</span></button>
      </div>
      <input type="search" aria-label="Search notifications" placeholder="Search notifications" value={query} onChange={(event) => setQuery(event.target.value)} />
    </div>
    {error && <p className={s.error} role="alert">{error}</p>}
    <div className={s.inboxWorkspace}>
      <div className={s.inboxListPane}>
        <div className={s.listHeading}><span>Notification</span><span>{visible.length} shown</span></div>
        {loading ? <p className={s.state} role="status">Loading notifications…</p> : !visible.length ? <p className={s.state}>{term ? 'No notifications match your search.' : filter === 'unread' ? 'No unread notifications.' : 'No notifications yet.'}</p> : (
          <ul className={s.list}>{visible.map((item) => <li key={item.notificationId} className={`${s.notification} ${item.readAt ? '' : s.unread}`}>
            <button type="button" className={`${s.notificationRow} ${selectedId === item.notificationId ? s.selected : ''}`} aria-pressed={selectedId === item.notificationId} aria-label={`${item.title}: ${item.message}`} onClick={() => select(item)}>
              <span className={s.indicator} aria-label={item.readAt ? 'Read' : 'Unread'} />
              <span className={s.notificationContent}><span className={s.rowMeta}>{category(item)}<time dateTime={item.createdAt}>{timestamp(item.createdAt)}</time></span><strong>{item.title}</strong><span className={s.preview}>{item.message}</span></span>
              <span className={s.rowArrow} aria-hidden="true">›</span>
            </button>
          </li>)}</ul>
        )}
      </div>
      <article className={s.detail} aria-label="Notification details">
        {selected ? <>
          <div className={s.detailMeta}><span>{category(selected)}</span><span>{reading.has(selected.notificationId) ? 'Marking as read…' : selected.readAt ? 'Read' : 'Unread'}</span></div>
          <h3>{selected.title}</h3>
          <time dateTime={selected.createdAt}>{timestamp(selected.createdAt)}</time>
          {selected.severity && <span className={s.severity}>{selected.severity.replaceAll('_', ' ')}</span>}
          <p className={s.message}>{selected.message}</p>
          <div className={s.detailActions}>
            <Link to={destination(selected, role)} onClick={(event) => void open(event, selected)} className={s.destination}>Open related page <span aria-hidden="true">↗</span></Link>
            {!selected.readAt && <Button variant="secondary" disabled={reading.has(selected.notificationId)} onClick={() => void read(selected)}>Mark as read</Button>}
          </div>
        </> : <div className={s.detailEmpty}><span className={s.envelope} aria-hidden="true">✉</span><h3>Select a notification</h3><p>Read its full message and open the related page here.</p></div>}
      </article>
    </div>
  </section>;
}
