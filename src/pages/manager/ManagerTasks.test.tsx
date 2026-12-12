import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { saveSession } from '../../auth/session';
import type { ManagerTaskPage, OperationalTask } from '../../api/tasks';
import ManagerTasks from './ManagerTasks';

const task: OperationalTask = { taskId: 'task-1', title: 'Clear checkout queue', origin: 'OPERATIONAL_EVENT', sourceCode: 'EVT-01',
  eventTypeCode: 'LONG_QUEUE', instructions: null, priority: 'HIGH', raisedFrom: null, zoneId: 'zone-1', zoneName: 'Checkout 1',
  cameraCode: null, status: 'IN_PROGRESS', assignmentType: 'OFFER', assigneeUserId: 'staff-1', assigneeName: 'Floor Staff',
  createdAt: '2026-12-10T11:00:00Z', assignedAt: null, acceptedAt: null, plannedStartAt: null, startedAt: null, submittedAt: null,
  eventClearedAt: null, needsAssignment: false, updatedAt: '2026-12-10T12:10:00Z', resolutionDeadlineAt: '2026-12-10T12:05:00Z' };
const result = (page = 1): ManagerTaskPage => ({ items: [{ task, verifiedAt: null }], total: 30, page, pageSize: 25,
  asOf: '2026-12-10T12:10:00Z', zones: [{ zoneId: 'zone-1', name: 'Checkout 1' }] });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let denied = false;
let calls: URL[];
beforeEach(() => {
  denied = false; calls = [];
  saveSession({ accessToken: 'test', expiresAt: '2099-01-01T00:00:00Z', user: { userId: 'manager', fullName: 'Manager',
    email: 'manager@test', roleId: 'role', role: 'MANAGER', status: 'ACTIVE' } }, false);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const url = new URL(String(input)); calls.push(url);
    return url.pathname === '/api/manager/tasks' ? denied ? json({ detail: 'Denied' }, 403) : json(result(Number(url.searchParams.get('page') || 1))) : json([]);
  });
});
function Detail() {
  const { state } = useLocation();
  return <Link to={state.detailOrigin}>Back to filtered tasks</Link>;
}
function show(path = '/manager/tasks') {
  return render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/manager/tasks" element={<ManagerTasks />} />
    <Route path="/manager/tasks/:taskId" element={<Detail />} /></Routes></MemoryRouter>);
}
it('has a dedicated sidebar page and read-only rows with assignee and no SLA column', async () => {
  const fetch = vi.mocked(globalThis.fetch);
  show();
  expect(await screen.findByRole('link', { name: 'View details for Clear checkout queue' })).toHaveAttribute('href', '/manager/tasks/task-1');
  expect(screen.getByRole('link', { name: 'Tasks' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByText('Floor Staff')).toBeVisible();
  expect(screen.queryByText(/^(Task history|Updated |Planned start|Needs assignment only|Source event cleared)/)).not.toBeInTheDocument();
  expect(screen.getByRole('columnheader', { name: 'Created' })).toBeVisible();
  expect(screen.getByText(/10 Dec 2026.*18:00/)).toBeVisible();
  expect(screen.getByText('Operational event')).toBeVisible();
  expect(screen.getByRole('cell', { name: 'Checkout 1' })).toBeVisible();
  expect(screen.queryByText(/read.only/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/Resolution SLA|Overdue by|Due 10 Dec/)).not.toBeInTheDocument();
  expect(screen.queryByText(/EVT-01/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Assign|Verify|Create task/i })).not.toBeInTheDocument();
  expect(calls.some(url => url.pathname.includes('operator') || url.pathname.includes('assignable-staff'))).toBe(false);
  expect(fetch.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
});
it('applies filters before paging and preserves them when returning from task detail', async () => {
  show();
  await screen.findByText('Floor Staff');
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'ALL');
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Zone' }), 'zone-1');
  await userEvent.type(screen.getByRole('searchbox', { name: 'Search tasks' }), 'Clear');
  await userEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  await waitFor(() => expect(calls.some(url => url.pathname === '/api/manager/tasks' && url.searchParams.get('status') === 'ALL'
    && url.searchParams.get('zoneId') === 'zone-1' && url.searchParams.get('search') === 'Clear')).toBe(true));
  await userEvent.click(await screen.findByRole('button', { name: 'Next' }));
  await screen.findByText('Page 2 of 2');
  await userEvent.click(screen.getByRole('link', { name: 'View details for Clear checkout queue' }));
  const back = screen.getByRole('link', { name: 'Back to filtered tasks' });
  expect(back).toHaveAttribute('href', '/manager/tasks?status=ALL&zoneId=zone-1&search=Clear&page=2');
  await userEvent.click(back);
  await screen.findByText('Page 2 of 2');
  expect(screen.getByRole('searchbox', { name: 'Search tasks' })).toHaveValue('Clear');
});
it('hides cached rows after access is lost on returning to the tab and retry can recover', async () => {
  show(); await screen.findByText('Floor Staff');
  denied = true; fireEvent(document, new Event('visibilitychange'));
  expect(await screen.findByRole('alert')).toHaveTextContent('You do not have access to tasks.');
  expect(screen.queryByText('Floor Staff')).not.toBeInTheDocument();
  denied = false; await userEvent.click(screen.getByRole('button', { name: 'Retry tasks' }));
  expect(await screen.findByText('Floor Staff')).toBeVisible();
});
it('shows an empty result without manufacturing task or SLA counts', async () => {
  vi.mocked(globalThis.fetch).mockImplementation(async input => new URL(String(input)).pathname === '/api/manager/tasks'
    ? json({ ...result(), items: [], total: 0 }) : json([]));
  show();
  expect(await screen.findByText('No tasks match these filters.')).toBeVisible();
  expect(screen.queryByRole('table', { name: 'Tasks' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
});
