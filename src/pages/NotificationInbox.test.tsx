import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../auth/session';
import type { NotificationItem } from '../api/notifications';
import { AdminNotifications, ManagerNotifications, OperatorNotifications } from './NotificationInbox';
import { useNotificationFeed } from '../components/notificationFeed';

const transport = vi.hoisted(() => ({ listeners: new Set<(event: string) => void>() }));
vi.mock('../realtime/operations', () => ({
  isRealtimeConnected: () => false, REALTIME_RECONCILE_MS: 30000,
  subscribeRealtime: (listener: (event: string) => void) => {
    transport.listeners.add(listener); return () => transport.listeners.delete(listener);
  },
}));
function FeedProbe() {
  const { unread } = useNotificationFeed(true);
  return <output aria-label="Shared unread">{unread}</output>;
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const note = (id: string, title: string, type = 'TASK_NEEDS_ASSIGNMENT'): NotificationItem => ({ notificationId: id, type, title, message: `${title} message`, severity: 'WARNING', taskId: 'task-1', eventId: 'event-1', createdAt: '2026-10-28T08:00:00Z', readAt: null });
let items: NotificationItem[];
let posts: string[];
let failRead: boolean;

function show(role: 'MANAGER' | 'OPERATOR' | 'ADMIN', query = '', sharedFeed = false) {
  saveSession({ accessToken: 'test-token', expiresAt: '2099-01-01T00:00:00Z', user: { userId: role, email: `${role}@test`, fullName: role, roleId: role, role, status: 'ACTIVE' } }, false);
  const root = role.toLowerCase();
  render(<MemoryRouter initialEntries={[`/${root}/notifications${query}`]}><Routes>
    <Route path="/manager/notifications" element={<ManagerNotifications />} />
    <Route path="/operator/notifications" element={<OperatorNotifications />} />
    <Route path="/admin/notifications" element={<AdminNotifications />} />
    <Route path="/admin/system-health" element={<p>System health destination</p>} />
    <Route path="/manager/swaps" element={<p>Swap queue destination</p>} />
    <Route path="/manager/schedule" element={<p>Schedule destination</p>} />
    <Route path="/operator/tasks/:taskId" element={<p>Task detail destination</p>} />
    <Route path="/manager/tasks/:taskId" element={<p>Manager task destination</p>} />
    <Route path="/manager/incidents" element={<p>Manager incident destination</p>} />
    <Route path="/manager/dashboard" element={<p>Manager dashboard destination</p>} />
  </Routes>{sharedFeed && <FeedProbe />}</MemoryRouter>);
}

describe('desktop notification inbox', () => {
  it('shares one initial fetch and one refresh per hint with the layout feed', async () => {
    show('OPERATOR', '', true);
    await screen.findByText('Task needs assignment');
    expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledTimes(1);
    items = [note('n-3', 'New incoming task'), ...items];
    act(() => transport.listeners.forEach(listener => listener('notifications')));
    await screen.findByText('New incoming task');
    expect(vi.mocked(globalThis.fetch)).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Shared unread')).toHaveTextContent('3');
  });
  it('does not overlap or discard a slow request when fallback ticks', async () => {
    vi.useFakeTimers();
    let finish: (response: Response) => void = () => {};
    vi.mocked(globalThis.fetch).mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    const calls = vi.mocked(globalThis.fetch).mock.calls.length;
    show('OPERATOR');
    try {
      await act(() => vi.advanceTimersByTimeAsync(10000));
      expect(vi.mocked(globalThis.fetch).mock.calls.length - calls).toBe(1);
      await act(async () => { finish(json([])); await Promise.resolve(); });
      expect(screen.getByText('No notifications yet.')).toBeVisible();
    } finally { vi.useRealTimers(); }
  });
  beforeEach(() => {
    transport.listeners.clear();
    posts = []; failRead = false;
    items = [note('n-1', 'Task needs assignment'), note('n-2', 'Shift published', 'SHIFT_PUBLISHED')];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (init?.method === 'POST') {
        posts.push(path);
        if (failRead) return json({ detail: 'Could not save read status.' }, 503);
        items = items.map((item) => path.endsWith('/read-all') || path.endsWith(`/${item.notificationId}/read`) ? { ...item, readAt: '2026-12-01T00:00:00Z' } : item);
        return new Response(null, { status: 204 });
      }
      return json(items);
    });
  });

  it.each(['inbox', 'toast'])('opens the created task from the Operator %s, even with a source incident', async (source) => {
    items = [{ ...note('created-1', 'New task', 'TASK_CREATED'), incidentId: 'incident-1' }];
    show('OPERATOR', source === 'toast' ? '?notification=created-1' : '');
    if (source === 'inbox') {
      const link = await screen.findByRole('link', { name: 'View task: New task' });
      expect(link).toHaveAttribute('href', '/operator/tasks/task-1');
      await userEvent.click(link);
    }
    expect(await screen.findByText('Task detail destination')).toBeVisible();
    expect(posts).toEqual(['/api/me/notifications/created-1/read']);
  });

  it('offers a retry only when the inbox failed to load', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(json({ detail: 'Inbox unavailable' }, 503));
    show('OPERATOR');
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Task needs assignment')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('lets Admin open a health notification and marks only that item read', async () => {
    items = [{ ...note('health-1', 'Camera needs attention', 'CAMERA_HEALTH_OPENED'), taskId: null, eventId: null }];
    show('ADMIN');
    await userEvent.click(await screen.findByRole('link', { name: 'Camera needs attention: Camera needs attention message' }));
    expect(await screen.findByText('System health destination')).toBeVisible();
    expect(posts).toEqual(['/api/me/notifications/health-1/read']);
  });

  it.each(['MANAGER', 'OPERATOR'] as const)('marks only the opened notification read for %s and preserves other unread items', async (role) => {
    if (role === 'MANAGER') items[0] = { ...items[0], type: 'SWAP_PENDING_APPROVAL', taskId: null };
    show(role);
    await userEvent.click(await screen.findByRole('link', { name: 'Task needs assignment: Task needs assignment message' }));
    expect(await screen.findByText(role === 'MANAGER' ? 'Swap queue destination' : 'Task detail destination')).toBeVisible();
    expect(posts).toEqual(['/api/me/notifications/n-1/read']);
    expect(items[1].readAt).toBeNull();
    expect(posts).toHaveLength(1);
  });

  it.each(['OPERATOR', 'MANAGER', 'ADMIN'] as const)('paginates ten notifications at a time for %s', async role => {
    const user = userEvent.setup();
    items = Array.from({ length: 21 }, (_, i) => note(String(i), 'Alert ' + (i + 1)));
    items[0].readAt = items[0].createdAt;
    show(role);
    expect(await screen.findByText('Page 1 of 3')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(screen.getAllByRole('link', { name: /^Alert / })).toHaveLength(10);
    expect(screen.queryByText('Alert 11')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Alert 11')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getAllByRole('link', { name: /^Alert / })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Previous' }));
    expect(screen.getByText('Page 2 of 3')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Unread 20' }));
    expect(screen.getByText('Page 1 of 2')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(screen.getByRole('searchbox'), 'Alert 2');
    expect(screen.getByText('Page 1 of 1')).toBeVisible();
    expect(screen.getByText('Alert 2')).toBeVisible();
    expect(screen.getByText('Alert 21')).toBeVisible();
    await user.clear(screen.getByRole('searchbox'));
    expect(screen.getByText('Page 1 of 2')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(await screen.findByText('No unread notifications.')).toBeVisible();
    expect(screen.queryByRole('navigation', { name: 'Notification pages' })).not.toBeInTheDocument();
  });

  it('filters unread, searches messages and marks all loaded notifications read', async () => {
    items[0].readAt = '2026-12-01T00:00:00Z';
    show('OPERATOR');
    expect(await screen.findByText('1 unread notification')).toBeVisible();
    expect(screen.queryByRole('article', { name: 'Notification details' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Unread 1' }));
    expect(screen.queryByRole('link', { name: /Task needs assignment:/ })).not.toBeInTheDocument();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search notifications' }), 'nonexistent');
    expect(screen.getByText('No notifications match your search.')).toBeVisible();
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Search notifications' }));
    await userEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(await screen.findByText('No unread notifications.')).toBeVisible();
    expect(posts.at(-1)).toBe('/api/me/notifications/read-all');
  });

  it('opens and acknowledges the specific notification linked from a live toast', async () => {
    show('MANAGER', '?notification=n-2');
    expect(await screen.findByText('Schedule destination')).toBeVisible();
    expect(posts).toEqual(['/api/me/notifications/n-2/read']);
    expect(items[0].readAt).toBeNull();
  });

  it('keeps a failed read unread and retries before navigating', async () => {
    failRead = true;
    show('OPERATOR');
    await userEvent.click(await screen.findByRole('link', { name: /Task needs assignment:/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save read status.');
    expect(screen.getByText('2 unread notifications')).toBeVisible();
    failRead = false;
    await userEvent.click(screen.getByRole('link', { name: /Task needs assignment:/ }));
    expect(await screen.findByText('Task detail destination')).toBeVisible();
    expect(items[0].readAt).not.toBeNull();
    expect(items[1].readAt).toBeNull();
  });

  it('shows the chosen table with categories and no severity labels', async () => {
    items = [
      { ...note('n-1', 'Incident closed', 'INCIDENT_CLOSED'), severity: 'HIGH', taskId: null },
      { ...note('n-2', 'Operational warning', 'OPERATIONAL_WARNING'), severity: 'WARNING', taskId: null },
    ];
    show('OPERATOR');
    const table = await screen.findByRole('table', { name: 'Notifications' });
    expect(await within(table).findByRole('link', { name: /Incident closed:/ })).toBeVisible();
    expect(within(table).getAllByRole('columnheader').map((heading) => heading.textContent)).toEqual(['Notification', 'Category', 'Received', 'Open']);
    expect(within(table).getByRole('cell', { name: 'Incidents' })).toBeVisible();
    expect(within(table).getByRole('cell', { name: 'Events' })).toBeVisible();
    expect(within(table).queryByText('HIGH', { exact: true })).not.toBeInTheDocument();
    expect(within(table).queryByText('WARNING', { exact: true })).not.toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'View event: Operational warning' })).toHaveAttribute('href', '/operator/events/event-1');
    expect(within(table).getByRole('link', { name: 'View incidents: Incident closed' })).toHaveAttribute('href', '/operator/incidents');
  });

  it('shows concise SLA alerts with local deadlines and searches the displayed text', async () => {
    items = [
      { ...note('a', 'Task response SLA breached', 'SLA_RESPONSE_BREACH'),
        message: 'Clean Liquid Spill: the SLA deadline has passed — nobody has accepted it yet (deadline 2026-12-12T18:56:05.5170000Z).' },
      { ...note('b', 'Task resolution SLA breached', 'SLA_RESOLUTION_BREACH'),
        message: 'Clean aisle: A2: the SLA deadline has passed — the Task is still OFFERED (deadline 2026-12-12T17:03:24.7270000Z).' },
      { ...note('c', 'Incident resolution SLA warning', 'INCIDENT_SLA_WARNING'),
        message: 'Leaking tap: 80% of the SLA time has passed — the Incident is still open (deadline 2026-12-12T10:20:00Z).' },
    ];
    show('OPERATOR');
    expect(await screen.findByText('Clean Liquid Spill · Due 13 Dec, 01:56')).toBeVisible();
    expect(screen.getByText('Clean aisle: A2 · Due 13 Dec, 00:03')).toBeVisible();
    expect(screen.getByText('Incident resolution due soon')).toBeVisible();
    expect(screen.queryByText(/OFFERED|5170000Z/)).not.toBeInTheDocument();
    await userEvent.type(screen.getByPlaceholderText('Search notifications'), 'acceptance overdue');
    expect(screen.getByText('Task acceptance overdue')).toBeVisible();
    expect(screen.queryByText('Task resolution overdue')).not.toBeInTheDocument();
  });

  it('opens SLA task alerts in Manager read-only detail and categorizes them as Tasks', async () => {
    items = [note('sla-1', 'Task response SLA breached', 'SLA_RESPONSE_BREACH')];
    show('MANAGER');
    const link = await screen.findByRole('link', { name: 'View task: Task response SLA breached' });
    expect(link).toHaveAttribute('href', '/manager/tasks/task-1');
    expect(screen.getByRole('cell', { name: 'Tasks' })).toBeVisible();
    await userEvent.click(link);
    expect(await screen.findByText('Manager task destination')).toBeVisible();
    expect(posts).toEqual(['/api/me/notifications/sla-1/read']);
  });

  it('opens the exact Incident from its SLA alert, and an unlinked alert never falls back to Schedule', async () => {
    items = [{ ...note('sla-2', 'Incident overdue', 'INCIDENT_SLA_BREACH'), taskId: null, incidentId: 'incident-1' },
      { ...note('sla-3', 'Old task alert', 'SLA_RESOLUTION_BREACH'), taskId: null, eventId: null }];
    show('MANAGER');
    expect(await screen.findByRole('link', { name: 'View incident: Incident overdue' })).toHaveAttribute('href', '/manager/incidents?incidentId=incident-1');
    expect(screen.getByRole('link', { name: 'View dashboard: Old task alert' })).toHaveAttribute('href', '/manager/dashboard');
    expect(screen.queryByRole('link', { name: /View schedule:/ })).not.toBeInTheDocument();
  });
});
