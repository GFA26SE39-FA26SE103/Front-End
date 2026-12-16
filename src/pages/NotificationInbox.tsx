import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { listNotifications, markAllNotificationsRead, markNotificationRead, type NotificationItem } from '../api/notifications';
import { ManagerLayout } from '../components/ManagerLayout';
import { OperatorLayout } from '../components/OperatorLayout';
import { AdminLayout } from '../components/AdminLayout';
import { Button } from '../components/ui';
import { Icon } from '../components/Icon';
import { refreshNotificationFeed } from '../components/notificationFeed';
import { isRealtimeConnected, REALTIME_RECONCILE_MS, subscribeRealtime } from '../realtime/operations';
import { compactNotification } from '../components/notificationText';
import { pageCount } from '../components/paging';
import list from './operator/OperationalEvents.module.css';
import s from './NotificationCenter.module.css';

const PAGE_SIZE = 10;

export function OperatorNotifications() {
  return <OperatorLayout title="Notifications"><div className={`${s.inboxPage} ${s.operatorPage}`}><Inbox role="operator" /></div></OperatorLayout>;
}

export function ManagerNotifications() {
  return <ManagerLayout title="Notifications"><div className={s.inboxPage}><Inbox role="manager" /></div></ManagerLayout>;
}

export function AdminNotifications() {
  return <AdminLayout title="Notifications"><div className={s.inboxPage}><Inbox role="admin" /></div></AdminLayout>;
}

type InboxRole = 'admin' | 'operator' | 'manager';
function category(item: NotificationItem) {
  if (item.type.startsWith('CAMERA_HEALTH_')) return 'System Health';
  if (/^(SWAP_|SHIFT_)/.test(item.type)) return 'Scheduling';
  if (item.type.startsWith('RECOMMENDATION_')) return 'Recommendations';
  if (item.type.startsWith('TASK_') || item.type.startsWith('SLA_')) return 'Tasks';
  if (item.type.startsWith('INCIDENT_')) return 'Incidents';
  if (/^(EVENT_|OPERATIONAL_)/.test(item.type)) return 'Events';
  return 'General';
}
function destination(item: NotificationItem, role: InboxRole) {
  if (role === 'admin') return '/admin/system-health';
  const recommendationId = item.type === 'RECOMMENDATION_ACCEPTED'
    ? /^Review recommendation ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):/i.exec(item.message)?.[1] : undefined;
  if (item.type.startsWith('RECOMMENDATION_'))
    return `/${role}/recommendations${recommendationId ? `/${encodeURIComponent(recommendationId)}?from=notifications` : ''}`;
  if (role === 'manager' && item.type.startsWith('SWAP_')) return '/manager/swaps';
  if (role === 'manager' && item.type.startsWith('SHIFT_')) return '/manager/schedule';
  if (role === 'manager' && item.type.startsWith('INCIDENT_') && item.incidentId)
    return `/manager/incidents?incidentId=${encodeURIComponent(item.incidentId)}`;
  if (role === 'manager' && item.taskId) return `/manager/tasks/${encodeURIComponent(item.taskId)}`;
  if (role === 'operator' && item.type.startsWith('INCIDENT_') && item.incidentId)
    return `/operator/incidents/${encodeURIComponent(item.incidentId)}`;
  if (role === 'operator' && item.taskId) return `/operator/tasks/${encodeURIComponent(item.taskId)}`;
  if (item.type.startsWith('INCIDENT_')) return `/${role}/incidents`;
  if (item.eventId) return `/${role}/events/${encodeURIComponent(item.eventId)}`;
  if (category(item) === 'Events') return `/${role}/events`;
  return role === 'manager' ? '/manager/dashboard' : '/operator/tasks';
}
function actionLabel(item: NotificationItem, role: InboxRole) {
  const target = destination(item, role);
  if (target === '/admin/system-health') return 'View system health';
  if (target.includes('/recommendations')) return 'View recommendation';
  if (target.includes('/swaps')) return 'Review requests';
  if (target.includes('/schedule')) return 'View schedule';
  if (target.includes('/dashboard')) return 'View dashboard';
  if (role !== 'admin' && item.incidentId && target.includes('/incidents')) return 'View incident';
  if (target.includes('/incidents')) return 'View incidents';
  if (target.includes('/events')) return item.eventId ? 'View event' : 'View events';
  return item.taskId ? 'View task' : 'View tasks';
}
function categoryIcon(item: NotificationItem) {
  switch (category(item)) {
    case 'System Health': return 'nav-activity';
    case 'Tasks': return 'nav-file';
    case 'Events': return 'nav-activity';
    case 'Incidents': return 'nav-incident';
    case 'Scheduling': return 'rule-clock';
    case 'Recommendations': return 'nav-recommendation';
    default: return 'nav-bell';
  }
}
const receivedFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short',
});
function timestamp(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Time unavailable' : receivedFormat.format(date);
}

function Inbox({ role }: { role: InboxRole }) {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const requestedId = search.get('notification');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState<'all' | 'unread'>(role !== 'admin' && search.get('filter') === 'unread' ? 'unread' : 'all');
  const [query, setQuery] = useState(role !== 'admin' ? search.get('query') ?? '' : '');
  function remember(key: 'filter' | 'query' | 'page', value: string) {
    const next = new URLSearchParams(search);
    next.delete('page');
    if (key === 'page' || role !== 'admin') {
      if (value) next.set(key, value); else next.delete(key);
    }
    setSearch(next, { replace: true });
  }
  const [reading, setReading] = useState<Set<string>>(new Set());
  const pending = useRef(new Map<string, Promise<boolean>>());
  const [retry, setRetry] = useState(0);
  const acknowledged = useRef(new Map<string, string>());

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
    let active = true;
    let loading = false;
    let queued = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    function refresh() {
      if (!active || document.visibilityState === 'hidden') return;
      if (loading) { queued = true; return; }
      if (timer !== undefined) return;
      timer = setTimeout(() => { timer = undefined; void load(); }, 100);
    }
    async function load() {
      loading = true;
      try {
      const value = await listNotifications(controller.signal);
      if (!active) return;
      setLoadError('');
      setItems(value.map((item) => ({ ...item, readAt: item.readAt ?? acknowledged.current.get(item.notificationId) ?? null })));
      const requested = value.find((item) => item.notificationId === requestedId);
      if (requested) void read(requested).then((saved) => {
        if (saved && active) navigate(destination(requested, role), role !== 'admin'
          ? { replace: true, state: { inboxReturn: true } } : undefined);
      });
      } catch (reason: unknown) {
        if (active) setLoadError(reason instanceof Error ? reason.message : 'Notifications could not be loaded.');
      } finally {
        loading = false;
        if (active) { setLoading(false); if (queued) { queued = false; refresh(); } }
      }
    }
    const unsubscribe = subscribeRealtime(event => { if (event === 'notifications' || event === 'resync') refresh(); });
    const fallback = setInterval(() => { if (!isRealtimeConnected()) refresh(); }, 5000);
    const safety = setInterval(refresh, REALTIME_RECONCILE_MS);
    document.addEventListener('visibilitychange', refresh);
    void load();
    return () => { active = false; controller.abort(); unsubscribe(); clearTimeout(timer); clearInterval(fallback); clearInterval(safety); document.removeEventListener('visibilitychange', refresh); };
  }, [read, requestedId, navigate, role, retry]);
  const open = async (event: MouseEvent<HTMLAnchorElement>, item: NotificationItem) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) { void read(item); return; }
    event.preventDefault();
    setError('');
    if (await read(item)) navigate(destination(item, role), role !== 'admin'
      ? { state: { detailOrigin: `/${role}/notifications${search.size ? '?' + search : ''}` } } : undefined);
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
  const visible = items.map(compactNotification).filter((item) => (filter === 'all' || !item.readAt) && (!term || `${item.title} ${item.message} ${category(item)}`.toLocaleLowerCase().includes(term)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const pages = pageCount(visible.length, PAGE_SIZE);
  const requestedPage = Number(search.get('page'));
  const page = Number.isSafeInteger(requestedPage) ? Math.min(pages, Math.max(1, requestedPage)) : 1;
  const rows = visible.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return <section className={s.inbox} aria-labelledby="notification-feed-title">
    <div className={s.inboxHeader}>
      <div><h2 id="notification-feed-title">Inbox</h2><p>{loading ? 'Loading your inbox…' : unread ? `${unread} unread ${unread === 1 ? 'notification' : 'notifications'}` : 'You are all caught up'}</p></div>
      <div className={s.inboxActions}>
        <Button variant="secondary" onClick={() => void readAll()} disabled={!unread || busy}>{busy ? 'Updating…' : 'Mark all as read'}</Button>
      </div>
    </div>
    <div className={s.inboxToolbar}>
      <div className={s.filters} aria-label="Notification filters">
        <button type="button" aria-pressed={filter === 'all'} onClick={() => { setFilter('all'); remember('filter', ''); }}>All <span>{items.length}</span></button>
        <button type="button" aria-pressed={filter === 'unread'} onClick={() => { setFilter('unread'); remember('filter', 'unread'); }}>Unread <span>{unread}</span></button>
      </div>
      <input type="search" aria-label="Search notifications" placeholder="Search notifications" value={query} onChange={(event) => { setQuery(event.target.value); remember('query', event.target.value); }} />
    </div>
    {(error || loadError) && <p className={s.error} role="alert">{error || loadError} {loadError && <Button variant="secondary" onClick={() => {
      setLoadError(''); setLoading(true); setRetry(value => value + 1);
    }}>Retry</Button>}</p>}
    <div className={s.inboxListPane} key={page}>
      <table className={s.notificationTable} aria-label="Notifications">
        <colgroup><col className={s.notificationColumn} /><col className={s.categoryColumn} /><col className={s.receivedColumn} /><col className={s.openColumn} /></colgroup>
        <thead><tr><th scope="col">Notification</th><th scope="col">Category</th><th scope="col">Received</th><th scope="col">Open</th></tr></thead>
        <tbody>{loading || !visible.length ? <tr><td colSpan={4}>
          <p className={s.state} role={loading ? 'status' : undefined}>{loading ? 'Loading notifications…' : term ? 'No notifications match your search.' : filter === 'unread' ? 'No unread notifications.' : 'No notifications yet.'}</p>
        </td></tr> : rows.map((item) => <tr key={item.notificationId} className={item.readAt ? '' : s.unread}>
          <td className={s.notificationCell}>
            <Link to={destination(item, role)} className={s.notificationLink} aria-label={`${item.title}: ${item.message}`} aria-busy={reading.has(item.notificationId)} onClick={(event) => void open(event, item)}>
              <span className={s.indicator} aria-label={item.readAt ? 'Read' : 'Unread'} />
              <span className={s.categoryIcon}><Icon name={categoryIcon(item)} size={20} /></span>
              <span className={s.notificationContent}><strong>{item.title}</strong><span className={s.message}>{item.message}</span></span>
            </Link>
          </td>
          <td className={s.categoryCell}>{category(item)}</td>
          <td className={s.receivedCell}><time dateTime={item.createdAt}>{timestamp(item.createdAt)}</time></td>
          <td><Link to={destination(item, role)} className={s.rowAction} aria-label={`${actionLabel(item, role)}: ${item.title}`} aria-busy={reading.has(item.notificationId)} onClick={(event) => void open(event, item)}>
            {reading.has(item.notificationId) ? 'Opening…' : actionLabel(item, role)}<Icon name="arrow-right-white" size={13} />
          </Link></td>
        </tr>)}</tbody>
      </table>
    </div>
    {!loading && visible.length > 0 && <nav className={`${list.pagination} ${s.inboxPager}`} aria-label="Notification pages">
      <span className={list.note} aria-live="polite">Page {page} of {pages}</span>
      <div>
        <Button variant="secondary" disabled={page <= 1} onClick={() => remember('page', page === 2 ? '' : String(page - 1))}>Previous</Button>
        <Button variant="secondary" disabled={page >= pages} onClick={() => remember('page', String(page + 1))}>Next</Button>
      </div>
    </nav>}
  </section>;
}
