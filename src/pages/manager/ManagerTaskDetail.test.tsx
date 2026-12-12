import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { saveSession } from '../../auth/session';
import type { ManagerTaskView } from '../../api/tasks';
import ManagerTaskDetail from './ManagerTaskDetail';
import { taskSlaLabel } from './taskSla';

const now = '2026-12-10T12:10:00Z';
const detail: ManagerTaskView = { eventId: 'event-1', incidentId: null, verifiedAt: null, asOf: now, assignmentHistory: [],
  task: { taskId: 'task-1', title: 'Clear queue', origin: 'OPERATIONAL_EVENT', sourceCode: 'EVT-01', eventTypeCode: 'LONG_QUEUE',
    instructions: 'Check the checkout area.', priority: 'HIGH', raisedFrom: null, zoneId: 'zone-1', zoneName: 'Checkout 1', cameraCode: 'D435',
    status: 'SUBMITTED', assignmentType: 'OFFER', assigneeUserId: 'staff-1', assigneeName: 'Floor Staff', createdAt: '2026-12-10T11:00:00Z',
    assignedAt: '2026-12-10T11:01:00Z', acceptedAt: '2026-12-10T11:02:00Z', plannedStartAt: null,
    startedAt: '2026-12-10T11:03:00Z', submittedAt: '2026-12-10T12:01:00Z', eventClearedAt: null, needsAssignment: false,
    updatedAt: now, responseDeadlineAt: '2026-12-10T11:05:00Z', resolutionDeadlineAt: '2026-12-10T12:05:00Z', verificationMode: 'MANUAL' } };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  saveSession({ accessToken: 'test', expiresAt: '2099-01-01T00:00:00Z', user: { userId: 'manager', fullName: 'Manager',
    email: 'manager@test', roleId: 'role', role: 'MANAGER', status: 'ACTIVE' } }, false);
});
function show() { return render(<MemoryRouter initialEntries={['/manager/tasks/task-1']}><Routes>
  <Route path="/manager/tasks/:taskId" element={<ManagerTaskDetail />} /></Routes></MemoryRouter>); }

it('shows current status, separate SLA clocks and source links using only readable endpoints', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const path = new URL(String(input)).pathname;
    if (path === '/api/manager/tasks/task-1') return json(detail);
    if (path.endsWith('/evidence')) return json({ submissions: [] });
    return json([]);
  });
  show();
  const title = await screen.findByRole('heading', { name: 'Clear queue' });
  expect(title.parentElement?.textContent).toBe('Clear queue');
  expect(screen.queryByRole('heading', { name: /SLA/i })).not.toBeInTheDocument();
  expect(screen.getByText('Respond by')).toBeVisible();
  expect(screen.getByText('Resolve by')).toBeVisible();
  expect(screen.getByText('Floor Staff')).toBeVisible();
  expect(screen.queryByText(/read.only/i)).not.toBeInTheDocument();
  expect(screen.getByText('Met')).toBeVisible();
  expect(screen.getByText('Overdue by 5 min')).toBeVisible();
  expect(screen.queryByText('Planned start')).not.toBeInTheDocument();
  expect(screen.getByText('Started', { selector: 'dt' })).toBeVisible();
  expect(screen.queryByText('Verified', { selector: 'dt' })).not.toBeInTheDocument();
  expect(screen.getByText('Waiting for Operator verification.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'View source event' })).toHaveAttribute('href', '/manager/events/event-1');
  expect(await screen.findByText('No completion submission yet.')).toBeVisible();
  expect(screen.queryByRole('button', { name: /assign|verify task|reject|start task/i })).not.toBeInTheDocument();
  expect(fetch.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  expect(fetch.mock.calls.some(([url]) => /task-offers|assignable-staff/.test(String(url)))).toBe(false);
});

it('shows assignment history and submitted evidence without review controls', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const path = new URL(String(input)).pathname;
    if (path === '/api/manager/tasks/task-1') return json({ ...detail, incidentId: 'incident-1', assignmentHistory: [{
      assignmentId: 'a-1', staffName: 'Previous Staff', assignmentType: 'OFFER', status: 'REJECTED', assignedAt: now,
      respondedAt: now, endedAt: now, reason: 'REJECTED_TWICE' }] });
    if (path.endsWith('/evidence')) return json({ submissions: [{ submissionId: 'sub-1', submittedByUserId: 'staff-1', submittedByName: 'Floor Staff',
      note: 'Area cleared.', submittedAt: now, reviewStatus: 'PENDING', rejectReason: null, photos: [] }] });
    return json([]);
  });
  show();
  expect(await screen.findByText('Previous Staff')).toBeVisible();
  expect(await screen.findByText('Area cleared.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'View source incident' })).toHaveAttribute('href', '/manager/incidents/incident-1');
  expect(screen.queryByRole('button', { name: 'Verify task' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
});

it('hides old details when access is lost and can retry', async () => {
  let denied = false;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const path = new URL(String(input)).pathname;
    if (path === '/api/manager/tasks/task-1') return denied ? json({ detail: 'private detail' }, 403) : json(detail);
    if (path.endsWith('/evidence')) return json({ submissions: [] });
    return json([]);
  });
  show();
  await screen.findByRole('heading', { name: 'Clear queue' }); denied = true;
  fireEvent(document, new Event('visibilitychange'));
  expect(await screen.findByRole('alert')).toHaveTextContent('You do not have access to this task.');
  expect(screen.queryByRole('heading', { name: 'Clear queue' })).not.toBeInTheDocument();
  denied = false; await userEvent.click(screen.getByRole('button', { name: 'Retry task' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Clear queue' })).toBeVisible());
});

it.each([
  [null, null, 'IN_PROGRESS', 'Not available'],
  ['2026-12-10T12:05:00Z', '2026-12-10T12:05:00Z', 'VERIFIED', 'Met'],
  ['2026-12-10T12:05:00Z', '2026-12-10T12:06:00Z', 'VERIFIED', 'Completed late'],
  ['2026-12-10T12:05:00Z', null, 'CANCELLED', 'Cancelled'],
  ['2026-12-10T12:05:00Z', null, 'VERIFIED', 'Completion time unavailable'],
  [now, null, 'OFFERED', 'Overdue now'],
] as const)('labels SLA without treating missing or stopped clocks as active breaches', (deadline, completed, status, expected) => {
  expect(taskSlaLabel(deadline, completed, now, status)).toBe(expected);
});
