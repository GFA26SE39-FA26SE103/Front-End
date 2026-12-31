import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveSession } from '../../auth/session';
import type { ManagerDashboard } from '../../api/dashboard';
import Dashboard from './Dashboard';

const snapshot = (): ManagerDashboard => ({
  asOf: '2026-12-11T03:00:00Z', timeZone: 'Asia/Ho_Chi_Minh',
  summary: { activeEvents: 12, criticalEvents: 3, openIncidents: 4, activeTasks: 205, awaitingAcceptance: 8,
    awaitingVerification: 2, overdueTasks: 7, tasksNeedingAttention: 15 },
  cameraSummary: { active: 5, online: 2, offline: 1, degraded: 1, unavailable: 1, inactive: 1 },
  attentionTasks: [{ taskId: 'task-1', title: 'Old unfinished work', zoneName: 'Checkout', status: 'OFFERED', assigneeName: null,
    createdAt: '2026-11-20T03:00:00Z', responseOverdue: true, resolutionOverdue: true }],
  openIssues: [{ id: 'event-1', kind: 'EVENT', title: 'Long queue', zoneName: 'Checkout', status: 'ACTIVE', alertLevel: 'CRITICAL', since: '2026-12-09T03:00:00Z' },
    { id: 'incident-1', kind: 'INCIDENT', title: 'Liquid spill', zoneName: 'Floor', status: 'DETECTED', alertLevel: null, since: '2026-12-10T03:00:00Z' }],
  cameraAttention: [{ cameraId: 'camera-1', code: 'CAM-1', name: 'Aisle camera', floorId: 'floor-1', floorName: 'Ground floor', healthStatus: 'UNAVAILABLE', lastSeenAt: null, isPlaced: false }],
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let current: ManagerDashboard;
let failed: boolean;
let requests: { path: string; init?: RequestInit }[];

beforeEach(() => {
  current = snapshot(); failed = false; requests = [];
  saveSession({ accessToken: 'manager-token', expiresAt: '2099-01-01T00:00:00Z', user: {
    userId: 'manager-1', roleId: 'manager-role', role: 'MANAGER', fullName: 'Manager', email: 'manager@test.local', status: 'ACTIVE',
  } }, false);
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    requests.push({ path, init });
    if (path.endsWith('/heatmap')) return json({zones:Array.from({length:6},(_,i)=>({zoneId:String(i),name:'Area '+i})), cells:[]});
    if (path === '/api/swap-requests') return json([{ status: 'PENDING_MANAGER', canDecide: true }, { status: 'PENDING_MANAGER', canDecide: false }]);
    return path === '/api/manager/dashboard' ? failed ? json({ detail: 'Internal detail' }, 503) : json(current) : json([]);
  }));
});
afterEach(() => vi.unstubAllGlobals());
const show = () => render(<MemoryRouter initialEntries={['/manager/dashboard']}><Dashboard /></MemoryRouter>);

it('keeps the dashboard scroll position when expanding and collapsing recent issues', async () => {
  show();
  const toggle = await screen.findByRole('button', { name: /Recent open issues/ });
  expect(await screen.findByText('Area 4')).toBeInTheDocument();
  expect(screen.queryByText('Area 5')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Area 0 · 08:00–09:00 · 0 issues')).toBeDisabled();
  expect(screen.getByText(/View heatmap/)).toHaveAttribute('href','/manager/heatmap');
  const main = screen.getByRole('main');
  main.scrollTop = 540;
  fireEvent.scroll(main);
  fireEvent.click(toggle);
  expect(main.scrollTop).toBe(540);
  fireEvent.click(toggle);
  expect(main.scrollTop).toBe(540);
});

it('shows authoritative totals rather than list lengths, including older open work, and only opens read views', async () => {
  show();
  const tasks = await screen.findByRole('link', { name: /^Active tasks/ });
  expect(await screen.findByRole('link', { name: 'Shift requests 1' })).toHaveAttribute('href', '/manager/swaps');
  for (const name of ['Active events 12', 'Open incidents 4', 'Active tasks 205', 'Overdue tasks 7', 'Shift requests 1']) {
    expect(screen.getByRole('link', { name })).toBeVisible();
  }
  expect(tasks).toHaveAttribute('href', '/manager/tasks');
  expect(within(tasks).getByText('205')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /^Active events/ })).toHaveAttribute('href', '/manager/events?status=ACTIVE');
  expect(screen.getByRole('link', { name: 'Old unfinished work' })).toHaveAttribute('href', '/manager/tasks/task-1');
  const toggle = screen.getByRole('button', { name: /Recent open issues/ });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('table', { name: 'Recent open issues' })).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('link', { name: 'Liquid spill' })).toHaveAttribute('href', '/manager/incidents/incident-1');
  expect(screen.getByText('Showing 1 of 15')).toBeInTheDocument();
  const attention = within(screen.getByRole('table', { name: 'Tasks needing attention' }));
  expect(attention.getByRole('columnheader', { name: 'SLA' })).toBeVisible();
  expect(attention.getByRole('cell', { name: 'Awaiting acceptance' })).toBeVisible();
  expect(attention.getByRole('cell', { name: 'Response & resolution overdue' })).toBeVisible();
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const health = screen.getByLabelText('Camera health');
  expect(within(health).getAllByRole('definition')).toHaveLength(3);
  expect(screen.queryByText('Degraded')).not.toBeInTheDocument();
  for (const label of ['Online', 'Offline', 'Unavailable']) {
    expect(within(health).getByText(label).nextElementSibling).toHaveTextContent(label === 'Offline' ? '1' : '2');
  }
  expect(screen.getByText('Last seen: Not available')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Aisle camera' })).toHaveAttribute('href', '/manager/floor-map?floor=floor-1&camera=camera-1');
  expect(screen.getByText('Not placed on floor plan')).toBeInTheDocument();
  expect(screen.queryByText('Open work from all dates.')).not.toBeInTheDocument();
  expect(screen.queryByText(/Asia\/Ho_Chi_Minh/)).not.toBeInTheDocument();
  expect(within(screen.getByRole('banner')).getByText('Updated 11 Dec 2026, 10:00')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/manager/dashboard');
  expect(screen.getByRole('link', { name: 'Analytics' })).toHaveAttribute('href', '/manager/analytics');
  expect(screen.queryByRole('button', { name: /assign|verify task|reject|dismiss|start task|refresh/i })).not.toBeInTheDocument();
  expect(requests.filter(row => row.path === '/api/manager/dashboard')).toHaveLength(1);
  expect(new Headers(requests.find(row => row.path === '/api/manager/dashboard')!.init?.headers).get('Authorization')).toBe('Bearer manager-token');
  expect(requests.every(row => !row.init?.method || row.init.method === 'GET')).toBe(true);
});

it('updates on returning to the tab, hides stale figures on failure, and recovers through Retry', async () => {
  show(); await screen.findByText('Old unfinished work');
  failed = true; fireEvent(document, new Event('visibilitychange'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Dashboard unavailable');
  expect(screen.queryByText('Old unfinished work')).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /^Active tasks/ })).not.toBeInTheDocument();
  expect(screen.queryByText('Internal detail')).not.toBeInTheDocument();
  failed = false; current.summary.activeTasks = 204;
  fireEvent.click(screen.getByRole('button', { name: 'Retry dashboard' }));
  expect(within(await screen.findByRole('link', { name: /^Active tasks/ })).getByText('204')).toBeInTheDocument();
});

it('distinguishes a successful empty store from unavailable data', async () => {
  current = { ...current,
    summary: { activeEvents: 0, criticalEvents: 0, openIncidents: 0, activeTasks: 0, awaitingAcceptance: 0, awaitingVerification: 0, overdueTasks: 0, tasksNeedingAttention: 0 },
    cameraSummary: { active: 0, online: 0, offline: 0, degraded: 0, unavailable: 0, inactive: 0 }, attentionTasks: [], openIssues: [], cameraAttention: [] };
  show();
  expect(await screen.findByText('No tasks need attention right now.')).toBeInTheDocument();
  expect(screen.getByText('No active cameras configured.')).toBeInTheDocument();
  expect(screen.getByText('No active events or open incidents.')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('never adds an Incident severity from an Event alert level', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: /Recent open issues/ }));
  const issues = await screen.findByRole('table', { name: 'Recent open issues' });
  expect(within(issues).getAllByText('Critical')).toHaveLength(1);
  expect(within(screen.getByRole('row', { name: /Liquid spill/ })).queryByText('Critical')).not.toBeInTheDocument();
});

it('shows registered online and inactive cameras by their saved names, including the recording source', async () => {
  const first = current.cameraAttention[0];
  current.cameras = [first,
    { ...first, cameraId: 'recording', name: 'Recorded video', code: 'cam record', healthStatus: 'ONLINE', status: 'ACTIVE' },
    { ...first, cameraId: 'inactive', name: 'Archive camera', code: 'ARCHIVE', healthStatus: 'ONLINE', status: 'INACTIVE' }];
  show();
  expect(await screen.findByRole('link', { name: 'Recorded video' })).toHaveAttribute('href', '/manager/floor-map?floor=floor-1&camera=recording');
  expect(within(screen.getByRole('link', { name: 'Recorded video' }).closest('li')!).getByText('Online')).toBeInTheDocument();
  expect(screen.getByText('Inactive')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Archive camera' })).toBeInTheDocument();
  expect(screen.queryByText('Backup video')).not.toBeInTheDocument();
  expect(screen.getByText('Showing 3 of 6 cameras.')).toBeInTheDocument();
});

it('aborts pending dashboard reads when leaving the page', async () => {
  vi.mocked(fetch).mockImplementation((input, init) => {
    const path = new URL(String(input)).pathname;
    requests.push({ path, init });
    if (path !== '/api/manager/dashboard') return Promise.resolve(json([]));
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
  });
  const view = show();
  await waitFor(() => expect(requests.some(row => row.path === '/api/manager/dashboard')).toBe(true));
  view.unmount();
  expect(requests.find(row => row.path === '/api/manager/dashboard')!.init?.signal?.aborted).toBe(true);
});
