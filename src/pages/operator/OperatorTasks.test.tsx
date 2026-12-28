import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { assignTask, createManualTask, getManualTaskOptions, getTask, listAssignableStaff, listTaskOffers, listTasks, type OperationalTask, type TaskOffer } from '../../api/tasks';
import { saveSession } from '../../auth/session';
import { mockNativeDialogs } from '../../test/dialog';
import OperatorTasks, { OperatorTaskDetail } from './OperatorTasks';
vi.mock('../../api/tasks', () => ({ taskStatuses: ['OFFERED', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED', 'VERIFIED', 'CANCELLED'], assignTask: vi.fn(), getTask: vi.fn(), listAssignableStaff: vi.fn(), listTaskOffers: vi.fn(), listTasks: vi.fn(),
  createManualTask: vi.fn(), getManualTaskOptions: vi.fn(),
  getTaskEvidence: vi.fn(() => Promise.resolve({ taskId: 'task-1', taskStatus: 'OFFERED', requiresBeforePhoto: false, requiresAfterPhoto: false, rejectionCount: 0, drafts: [], submissions: [] })),
  getEvidenceImage: vi.fn(() => new Promise(() => {})), verifyTask: vi.fn(), rejectTask: vi.fn() }));
mockNativeDialogs();

const task: OperationalTask = {
  taskId: 'task-1', origin: 'OPERATIONAL_EVENT', sourceCode: 'EVT-12345678', eventTypeCode: 'CONGESTION',
  title: 'Support checkout queue', instructions: 'Check the area and help customers.', priority: 'WARNING', raisedFrom: null,
  zoneId: 'zone-1', zoneName: 'Checkout', cameraCode: 'CAM-03', status: 'OFFERED', assignmentType: 'OFFER',
  assigneeUserId: null, assigneeName: null, createdAt: '2026-10-25T04:00:00Z', assignedAt: null,
  acceptedAt: null, plannedStartAt: null, startedAt: null, submittedAt: null, eventClearedAt: null, needsAssignment: true, updatedAt: '2026-10-25T04:00:00Z',
};
const offer: TaskOffer = {
  offerId: 'offer-1', taskId: 'task-1', origin: 'OPERATIONAL_EVENT', sourceCode: 'EVT-12345678', eventTypeCode: 'CONGESTION',
  title: task.title, instructions: task.instructions, priority: 'WARNING', zoneId: 'zone-1', zoneName: 'Checkout', cameraCode: 'CAM-03', cameraName: 'Checkout camera',
  metricValue: 6, measurementMode: 'QUEUE_LENGTH', measurementUnit: 'PEOPLE', createdAt: '2026-10-25T04:01:00Z', recipients: 2, attempt: 1, maxAttempts: 3,
  nextAlertAt: null, status: 'PENDING', closedReason: null, eventClearedAt: null, staffUserId: 'staff-1', staffName: 'Linh', dispatchCycleId: 'cycle-1',
  waveNumber: 1, dispatchScope: 'SAME_ZONE', expiresAt: '2026-10-25T04:02:00Z', respondedAt: null,
};
function session(role = 'OPERATOR') {
  saveSession({ accessToken: 'test-only', expiresAt: new Date(Date.now() + 3600000).toISOString(), user: { userId: 'operator-1', email: 'operator@test.local', fullName: 'Operator', roleId: 'role-1', role, status: 'ACTIVE' } }, false);
}
function page(path = '/operator/tasks') {
  return render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/operator/tasks" element={<OperatorTasks />} /><Route path="/operator/tasks/:taskId" element={<OperatorTaskDetail />} />
  </Routes></MemoryRouter>);
}
describe('Operator Task Board', () => {
  beforeEach(() => {
    vi.clearAllMocks(); session();
    vi.mocked(listTasks).mockResolvedValue([task]); vi.mocked(getTask).mockResolvedValue(task);
    vi.mocked(listTaskOffers).mockResolvedValue([offer]);
    vi.mocked(listAssignableStaff).mockResolvedValue([
      { userId: 'staff-1', fullName: 'Linh', assignedToZone: true, activeTasks: 0, shiftEndsAt: '2026-10-25T09:00:00Z' },
      { userId: 'staff-2', fullName: 'Minh', assignedToZone: false, activeTasks: 1, shiftEndsAt: '2026-10-25T09:00:00Z' },
    ]);
  });
  it('does not call a loading task unavailable', () => {
    vi.mocked(getTask).mockImplementation(() => new Promise(() => {}));
    page('/operator/tasks/task-1');
    expect(screen.getByRole('status')).toHaveTextContent('Loading task…');
    expect(screen.queryByRole('heading', { name: 'Task unavailable' })).not.toBeInTheDocument();
  });
  it('uses shortcuts to focus assignment and submitted work', async () => {
    const user = userEvent.setup();
    page();
    await screen.findByRole('link', { name: `View details for ${task.title}` });
    await user.click(screen.getByRole('button', { name: 'Needs assignment' }));
    expect(screen.getByRole('button', { name: 'Needs assignment' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByRole('link', { name: `View details for ${task.title}` })).toHaveTextContent('Assign');
    expect(listTasks).toHaveBeenLastCalledWith({ status: '', needsAssignment: true }, expect.any(AbortSignal));
    await user.click(screen.getByRole('button', { name: 'Pending verification' }));
    await waitFor(() => expect(listTasks).toHaveBeenLastCalledWith({ status: 'SUBMITTED' }, expect.any(AbortSignal)));
  });
  it('previews SLA and retries a manual task with the same ID and no client-supplied SLA', async () => {
    vi.mocked(getManualTaskOptions).mockResolvedValue({
      zones: [{ zoneId: 'zone-1', name: 'Checkout', floorName: 'Ground floor' }],
      taskTypes: [{ code: 'TT-01', name: 'Open counter', priorityCode: 'HIGH', responseTargetSec: 180, resolutionTargetSec: 1800 }],
    });
    vi.mocked(createManualTask).mockRejectedValueOnce(new Error('Request timed out')).mockResolvedValue({ ...task, taskId: 'new-id', title: 'Help at checkout' });
    const user = userEvent.setup(); page();
    expect(getManualTaskOptions).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Create task' }));
    const form = within(await screen.findByRole('dialog'));
    const submit = form.getByRole('button', { name: 'Create task' });
    expect(submit).toBeDisabled();
    await user.type(form.getByLabelText('Title'), 'Help at checkout');
    await user.selectOptions(form.getByLabelText('Zone'), 'zone-1');
    await user.selectOptions(form.getByLabelText('Task type'), 'TT-01');
    expect(form.getByText('High')).toBeInTheDocument();
    expect(form.getByText(/3 min/)).toBeInTheDocument();
    expect(form.getByText(/30 min/)).toBeInTheDocument();
    await user.click(submit);
    expect(await form.findByRole('alert')).toHaveTextContent('Request timed out');
    await user.click(submit);
    const body = vi.mocked(createManualTask).mock.calls[0][0];
    expect(body).toEqual({ taskId: expect.stringMatching(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i),
      title: 'Help at checkout', zoneId: 'zone-1', taskTypeCode: 'TT-01', instructions: null });
    expect(createManualTask).toHaveBeenNthCalledWith(2, body);
    expect(await screen.findByRole('link', { name: 'View task' })).toHaveAttribute('href', '/operator/tasks/new-id');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('blocks creation without a configured task type', async () => {
    vi.mocked(getManualTaskOptions).mockResolvedValue({ zones: [{ zoneId: 'z', name: 'Checkout', floorName: 'Ground' }], taskTypes: [] });
    const user = userEvent.setup(); page();
    await user.click(screen.getByRole('button', { name: 'Create task' }));
    expect(await screen.findByText(/No task types/)).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Create task' })).toBeDisabled();
    expect(createManualTask).not.toHaveBeenCalled();
  });
  it('does not offer creation to a Manager', async () => {
    session('MANAGER'); page();
    await screen.findByRole('link', { name: `View details for ${task.title}` });
    expect(screen.queryByRole('button', { name: 'Create task' })).not.toBeInTheDocument();
  });
  it('loads real API data and applies filters on the server', async () => {
    const user = userEvent.setup(); page();
    expect(await screen.findByRole('link', { name: `View details for ${task.title}` })).toHaveAttribute('href', '/operator/tasks/task-1');
    expect(screen.getByText('Operational event')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Status'), 'ALL');
    expect(listTasks).toHaveBeenLastCalledWith({ status: '' }, expect.any(AbortSignal));
    await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => expect(listTasks).toHaveBeenLastCalledWith({ status: 'OFFERED,ACCEPTED,IN_PROGRESS,SUBMITTED,VERIFIED,CANCELLED' }, expect.any(AbortSignal)));
    await user.selectOptions(screen.getByLabelText('Status'), 'IN_PROGRESS');
    await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => expect(listTasks).toHaveBeenLastCalledWith({ status: 'IN_PROGRESS' }, expect.any(AbortSignal)));
    expect(screen.queryByLabelText('Needs assignment only')).not.toBeInTheDocument();
    expect(screen.queryByText(/^(Task history|Updated )/)).not.toBeInTheDocument();
  });
  it('shows the creation time and source type without identifiers or clearance notes', async () => {
    vi.mocked(listTasks).mockResolvedValue([
      { ...task, eventClearedAt: task.createdAt },
      { ...task, taskId: 'spill', title: 'Clean spill', origin: 'INCIDENT', sourceCode: 'INC-1234' },
    ]);
    page();
    const table = within(await screen.findByRole('table'));
    expect(table.getByRole('columnheader', { name: 'Task' })).toBeVisible();
    expect(table.getByRole('columnheader', { name: 'Created' })).toBeVisible();
    expect(table.getByText('Operational event')).toBeVisible();
    expect(table.getByText('Incident')).toBeVisible();
    expect(table.queryByText(/INC-|EVT-|Source event cleared/)).not.toBeInTheDocument();
    expect(table.getAllByText(/25 Oct 2026.*11:00/)).toHaveLength(2);
  });
  it('updates offered, accepted, in-progress and needs-assignment states when returning to the tab', async () => {
    const accepted = { ...task, taskId: 'task-2', title: 'Accepted task', status: 'ACCEPTED' as const, assigneeUserId: 'staff-1', assigneeName: 'Linh', needsAssignment: false };
    const inProgress = { ...task, taskId: 'task-3', title: 'In-progress task', status: 'IN_PROGRESS' as const, assigneeUserId: 'staff-2', assigneeName: 'Minh', needsAssignment: false };
    vi.mocked(listTasks).mockResolvedValueOnce([]).mockResolvedValue([task, accepted, inProgress]);
    page();
    expect(await screen.findByText('No tasks match these filters.')).toBeInTheDocument();

    fireEvent(document, new Event('visibilitychange'));
    const offeredRow = await screen.findByRole('row', { name: new RegExp(task.title) });
    expect(within(offeredRow).getAllByRole('cell')[1]).toHaveTextContent(/^Checkout$/);
    expect(screen.queryByText('Planned start')).not.toBeInTheDocument();
    const acceptedRow = screen.getByRole('row', { name: new RegExp(accepted.title) });
    const inProgressRow = screen.getByRole('row', { name: new RegExp(inProgress.title) });
    const cells = within(offeredRow).getAllByRole('cell');
    expect(cells[3]).toHaveTextContent(/^Offered$/);
    expect(cells[4]).toHaveTextContent(/^Needs assignment$/);
    expect(within(acceptedRow).getByText('Accepted')).toBeInTheDocument();
    expect(within(inProgressRow).getByText('In progress')).toBeInTheDocument();
  });
  it('keeps verification and rejection details off the board and distinguishes pending offers', async () => {
    vi.mocked(listTasks).mockResolvedValue([
      { ...task, needsAssignment: false, assigneeName: null },
      { ...task, taskId: 't2', title: 'Respond to fall', status: 'IN_PROGRESS', verificationMode: 'MANUAL',
        rejectionCount: 2, lastAssignmentEndReason: 'REJECTED_TWICE', needsAssignment: false, assigneeName: 'Minh' },
    ]);
    page();
    const row = within(await screen.findByRole('row', { name: /Respond to fall/ }));
    expect(row.getAllByRole('cell')[3]).toHaveTextContent(/^In progress$/);
    expect(row.getAllByRole('cell')[4]).toHaveTextContent(/^Minh$/);
    const offered = within(screen.getByRole('row', { name: new RegExp(task.title) }));
    expect(offered.getAllByRole('cell')[4]).toHaveTextContent(/^Unassigned$/);
  });
  it('uses a single status badge for a submitted task awaiting automatic verification', async () => {
    vi.mocked(listTasks).mockResolvedValue([{ ...task, status: 'SUBMITTED', verificationMode: 'AUTO', needsAssignment: false }]);
    page();

    const row = within(await screen.findByRole('row', { name: new RegExp(task.title) }));
    expect(row.getAllByRole('cell')[3]).toHaveTextContent(/^Pending verification$/);
    expect(row.queryByText('Awaiting auto verification')).not.toBeInTheDocument();
    expect(row.queryByText('AUTO verification')).not.toBeInTheDocument();
  });
  it('shows a backend failure without substituting mock tasks', async () => {
    vi.mocked(listTasks).mockRejectedValue(new ApiError(503, 'TASK_SCHEMA_NOT_READY', 'Task schema is not ready.'));
    page();
    expect(await screen.findByRole('alert')).toHaveTextContent('Task schema is not ready.');
    expect(screen.queryByRole('link', { name: `View details for ${task.title}` })).not.toBeInTheDocument();
  });
  it('allows Admin to inspect but never exposes Operator assignment actions', async () => {
    session('ADMIN'); page('/operator/tasks/task-1');
    expect(await screen.findByText('Assignment actions require an Operator account.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign task' })).not.toBeInTheDocument();
  });
  it('shows only this Task dispatch offers inside Task detail', async () => {
    page('/operator/tasks/task-1');
    expect(await screen.findByText('Dispatch offers')).toBeInTheDocument();
    expect(await screen.findByText('Linh')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();
    expect(screen.getByText('Wave 1 · same zone')).toBeInTheDocument();
    expect(listTaskOffers).toHaveBeenCalledWith({ taskId: 'task-1' }, expect.any(AbortSignal));
  });
  it('does not infer why assignment is needed from an incomplete offer history', async () => {
    vi.mocked(listTaskOffers).mockResolvedValue([]);
    page('/operator/tasks/task-1');
    expect(await screen.findByText('Manual assignment required.')).toBeInTheDocument();
    expect(screen.queryByText(/no eligible Staff member was checked in/)).not.toBeInTheDocument();
    expect(screen.queryByText(/every eligible Staff member/)).not.toBeInTheDocument();
  });
  it('keeps an event-cleared in-progress task active and prevents reassignment', async () => {
    vi.mocked(getTask).mockResolvedValue({ ...task, status: 'IN_PROGRESS', assigneeUserId: 'staff-1', assigneeName: 'Linh', eventClearedAt: '2026-10-25T04:10:00Z' });
    page('/operator/tasks/task-1');
    expect(await screen.findByText(/The source event cleared/)).not.toHaveTextContent('Work already accepted remains');
    expect(screen.getByText('In progress')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reassign task' })).not.toBeInTheDocument();
  });
  it('requires an outside-zone reason and sends the viewed Task version', async () => {
    const user = userEvent.setup();
    const saved = { ...task, status: 'ACCEPTED' as const, assigneeUserId: 'staff-2', assigneeName: 'Minh' };
    vi.mocked(assignTask).mockImplementation(async () => { vi.mocked(getTask).mockResolvedValue(saved); return saved; });
    page('/operator/tasks/task-1');
    await user.click(await screen.findByRole('button', { name: 'Assign task' }));
    const dialog = within(screen.getByRole('dialog'));
    await dialog.findByRole('option', { name: /Minh/ });
    await user.selectOptions(dialog.getByLabelText('Staff member'), 'staff-2');
    await user.click(dialog.getByRole('button', { name: 'Send assignment request' }));
    expect(dialog.getByRole('alert')).toHaveTextContent('A reason is required');
    expect(assignTask).not.toHaveBeenCalled();
    await user.type(dialog.getByLabelText('Reason (required)'), 'Support from nearby Zone');
    await user.click(dialog.getByRole('button', { name: 'Send assignment request' }));
    await waitFor(() => expect(assignTask).toHaveBeenCalledWith('task-1', { staffUserId: 'staff-2', reason: 'Support from nearby Zone', expectedUpdatedAt: task.updatedAt }));
    expect(await screen.findByText('Task assigned to Minh.')).toBeInTheDocument();
  });
  it('stops resubmitting a conflicted assignment until the latest Task is reviewed', async () => {
    const user = userEvent.setup();
    vi.mocked(assignTask).mockRejectedValue(new ApiError(409, 'TASK_CHANGED', 'This task changed. Reload.'));
    page('/operator/tasks/task-1');
    await user.click(await screen.findByRole('button', { name: 'Assign task' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByRole('option', { name: 'Linh · Assigned to this zone · No active tasks' })).toBeInTheDocument();
    await user.selectOptions(dialog.getByLabelText('Staff member'), 'staff-1');
    await user.click(dialog.getByRole('button', { name: 'Send assignment request' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('This task changed.');
    expect(dialog.getByRole('button', { name: 'Send assignment request' })).toBeDisabled();
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(getTask).toHaveBeenCalledTimes(2));
  });
  it('keeps a non-conflict assignment failure retryable without refreshing the viewed Task', async () => {
    const user = userEvent.setup();
    vi.mocked(assignTask).mockRejectedValue(new ApiError(503, 'SERVICE_UNAVAILABLE', 'Assignment service is unavailable.'));
    page('/operator/tasks/task-1');
    await user.click(await screen.findByRole('button', { name: 'Assign task' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.selectOptions(dialog.getByLabelText('Staff member'), 'staff-1');
    await user.click(dialog.getByRole('button', { name: 'Send assignment request' }));

    expect(await dialog.findByRole('alert')).toHaveTextContent('Assignment service is unavailable.');
    expect(dialog.getByRole('button', { name: 'Send assignment request' })).toBeEnabled();
    expect(dialog.getByRole('button', { name: 'Refresh candidates' })).toBeEnabled();
    expect(getTask).toHaveBeenCalledTimes(1);
  });
  it('keeps a non-version 409 assignment failure retryable', async () => {
    const user = userEvent.setup();
    vi.mocked(assignTask).mockRejectedValue(new ApiError(409, 'WORKLOAD_LIMIT', 'The Staff member reached the workload limit.'));
    page('/operator/tasks/task-1');
    await user.click(await screen.findByRole('button', { name: 'Assign task' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.selectOptions(dialog.getByLabelText('Staff member'), 'staff-1');
    await user.click(dialog.getByRole('button', { name: 'Send assignment request' }));

    expect(await dialog.findByRole('alert')).toHaveTextContent('workload limit');
    expect(dialog.getByRole('button', { name: 'Send assignment request' })).toBeEnabled();
    expect(getTask).toHaveBeenCalledTimes(1);
  });
  it('shows no eligible Staff without enabling confirmation', async () => {
    const user = userEvent.setup(); vi.mocked(listAssignableStaff).mockResolvedValue([]);
    page('/operator/tasks/task-1');
    await user.click(await screen.findByRole('button', { name: 'Assign task' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByText(/No eligible Staff available/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Send assignment request' })).toBeDisabled();
  });
  it('keeps the task heading clean and preserves verification and exception information', async () => {
    vi.mocked(getTask).mockResolvedValue({ ...task, verificationMode: 'MANUAL', verificationMethod: 'OPERATOR_EVIDENCE', rejectionCount: 3, lastAssignmentEndReason: 'REJECTED_AFTER_REASSIGNMENT' });
    page('/operator/tasks/task-1');
    const title = await screen.findByRole('heading', { name: task.title });
    expect(title.textContent).toBe(task.title);
    expect(screen.queryByText('SLA snapshot')).not.toBeInTheDocument();
    expect(screen.getByText('Operator review')).toBeVisible();
    expect(screen.getByText('Operator evidence')).toBeInTheDocument();
    expect(screen.getByText('Verification details').closest('details')).not.toHaveAttribute('open');
    expect(screen.queryByText(/MANUAL/)).not.toBeInTheDocument();
    expect(screen.getByText('Rejected 3×')).toBeInTheDocument();
    expect(screen.getByText('Replacement rejected · Operator must assign')).toBeInTheDocument();
    expect(screen.getByText(/Manual assignment required. The replacement Staff member/)).toBeInTheDocument();
  });
  it('waits for Staff acceptance after a manual assignment request', async () => {
    const user = userEvent.setup();
    const pending = { ...task, needsAssignment: false, pendingManualStaffUserId: 'staff-1', pendingManualStaffName: 'Linh' };
    vi.mocked(assignTask).mockImplementation(async () => { vi.mocked(getTask).mockResolvedValue(pending); return pending; });
    page('/operator/tasks/task-1');
    await user.click(await screen.findByRole('button', { name: 'Assign task' }));
    const dialog = within(screen.getByRole('dialog'));
    await dialog.findByRole('option', { name: /Linh/ });
    await user.selectOptions(dialog.getByLabelText('Staff member'), 'staff-1');
    await user.click(dialog.getByRole('button', { name: 'Send assignment request' }));
    expect(await screen.findByText('Assignment request sent to Linh. The task is assigned only after they accept.')).toBeInTheDocument();
    expect(await screen.findByText('Operator request sent · waiting for Linh to accept')).toBeInTheDocument();
  });
});
