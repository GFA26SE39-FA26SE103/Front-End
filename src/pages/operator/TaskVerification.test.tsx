import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { getEvidenceImage, getTaskEvidence, rejectTask, verifyTask, type OperationalTask, type TaskEvidence } from '../../api/tasks';
import { TaskVerification } from './TaskVerification';
vi.mock('../../api/tasks', () => ({ getTaskEvidence: vi.fn(), getEvidenceImage: vi.fn(), verifyTask: vi.fn(), rejectTask: vi.fn() }));

const task: OperationalTask = {
  taskId: 'task-1', origin: 'INCIDENT', sourceCode: 'INC-12345678', eventTypeCode: null,
  title: 'Clean spill at entrance', instructions: null, priority: 'WARNING', raisedFrom: null,
  zoneId: 'zone-1', zoneName: 'Entrance', cameraCode: null, status: 'SUBMITTED', assignmentType: 'OFFER',
  assigneeUserId: 'staff-1', assigneeName: 'Linh', createdAt: '2026-10-25T04:00:00Z', assignedAt: '2026-10-25T04:01:00Z',
  acceptedAt: '2026-10-25T04:01:00Z', plannedStartAt: null, startedAt: '2026-10-25T04:02:00Z', submittedAt: '2026-10-25T04:20:00Z',
  eventClearedAt: null, needsAssignment: false, updatedAt: '2026-10-25T04:20:00Z',
};
const photo = (id: string, type: 'BEFORE_PHOTO' | 'AFTER_PHOTO') => ({ evidenceId: id, evidenceType: type, imageUrl: `/api/tasks/task-1/evidence/${id}/image`, capturedAt: '2026-10-25T04:15:00Z' });
const evidence = (photos = [photo('ev-1', 'BEFORE_PHOTO'), photo('ev-2', 'AFTER_PHOTO')], earlier: TaskEvidence['submissions'] = []): TaskEvidence => ({
  taskId: 'task-1', taskStatus: 'SUBMITTED', requiresBeforePhoto: true, requiresAfterPhoto: true, rejectionCount: earlier.length, drafts: [],
  submissions: [{ submissionId: 'sub-2', submittedByUserId: 'staff-1', submittedByName: 'Linh', note: 'Mopped and dried the floor', submittedAt: '2026-10-25T04:20:00Z',
    reviewStatus: 'PENDING', rejectReason: null, photos }, ...earlier],
});
const result = (status: OperationalTask['status']) => ({ taskId: 'task-1', status, submittedAt: null, verifiedAt: null, rejectionCount: 1, assigneeUserId: null, updatedAt: 'later', evidence: evidence() });

describe('Operator evidence verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getEvidenceImage).mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }));
    URL.createObjectURL = vi.fn(() => 'blob:photo');
    URL.revokeObjectURL = vi.fn();
  });

  it('disables both decisions while the parent task is stale', async () => {
    const user = userEvent.setup();
    vi.mocked(getTaskEvidence).mockResolvedValue(evidence());
    const view = render(<TaskVerification task={task} canReview stale onDecided={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Verify task' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Verify task' }));
    expect(verifyTask).not.toHaveBeenCalled();
    view.rerender(<TaskVerification task={task} canReview stale={false} onDecided={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Verify task' })).toBeEnabled();
  });
  it('waits for evidence for the new task version before allowing review', async () => {
    vi.mocked(getTaskEvidence).mockResolvedValueOnce(evidence());
    const view = render(<TaskVerification task={task} canReview onDecided={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Verify task' })).toBeEnabled();
    let resolve!: (value: TaskEvidence) => void;
    vi.mocked(getTaskEvidence).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    view.rerender(<TaskVerification task={{ ...task, updatedAt: '2026-10-25T04:21:00Z' }} canReview onDecided={vi.fn()} />);
    expect(screen.getByText('Loading evidence…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Verify task' })).not.toBeInTheDocument();
    resolve(evidence());
    expect(await screen.findByRole('button', { name: 'Verify task' })).toBeEnabled();
  });
  it('retries a failed evidence request', async () => {
    const user = userEvent.setup();
    vi.mocked(getTaskEvidence).mockRejectedValueOnce(new Error('Evidence offline')).mockResolvedValueOnce(evidence());
    render(<TaskVerification task={task} canReview onDecided={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Evidence offline');
    await user.click(screen.getByRole('button', { name: 'Retry evidence' }));
    expect(await screen.findByRole('button', { name: 'Verify task' })).toBeEnabled();
    expect(getTaskEvidence).toHaveBeenCalledTimes(2);
  });
  it('shows the note and photos, then verifies with the version the Operator reviewed', async () => {
    const user = userEvent.setup(); const decided = vi.fn();
    vi.mocked(getTaskEvidence).mockResolvedValue(evidence());
    vi.mocked(verifyTask).mockResolvedValue(result('VERIFIED'));
    render(<TaskVerification task={task} canReview onDecided={decided} />);

    expect(await screen.findByText('Mopped and dried the floor')).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: 'Before photo' })).toHaveAttribute('src', 'blob:photo');
    expect(screen.getByRole('img', { name: 'After photo' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Verify task' }));
    expect(verifyTask).toHaveBeenCalledWith('task-1', task.updatedAt);
    expect(decided).toHaveBeenCalledWith('Task verified.');
  });

  it('shows submitted AUTO evidence as waiting for recovery without manual review actions', async () => {
    vi.mocked(getTaskEvidence).mockResolvedValue({ ...evidence(), verificationMode: 'AUTO' });
    render(<TaskVerification task={{ ...task, origin: 'OPERATIONAL_EVENT' }} canReview onDecided={vi.fn()} />);

    expect(await screen.findByText('Waiting for the source event to clear before automatic verification.')).toBeInTheDocument();
    expect(screen.getByText('Mopped and dried the floor')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Verify task' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
  });

  it('exposes review actions when the evidence reports a manual metric exception', async () => {
    vi.mocked(getTaskEvidence).mockResolvedValue({ ...evidence(), verificationMode: 'MANUAL', verificationMethod: 'OPERATOR_METRIC_EXCEPTION' });
    render(<TaskVerification task={{ ...task, origin: 'OPERATIONAL_EVENT', verificationMode: 'AUTO' }} canReview onDecided={vi.fn()} />);

    expect(await screen.findByText('Automatic verification failed. Operator review required.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verify task' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled();
  });

  it('requires a reason to reject and warns before the rejection that reassigns the task', async () => {
    const user = userEvent.setup(); const decided = vi.fn();
    const earlier = [{ submissionId: 'sub-1', submittedByUserId: 'staff-1', submittedByName: 'Linh', note: 'Mopped', submittedAt: '2026-10-25T04:10:00Z',
      reviewStatus: 'REJECTED' as const, rejectReason: 'Still wet', photos: [] }];
    vi.mocked(getTaskEvidence).mockResolvedValue(evidence(undefined, earlier));
    vi.mocked(rejectTask).mockResolvedValue(result('OFFERED'));
    render(<TaskVerification task={task} canReview onDecided={decided} />);

    expect(await screen.findByText(/rejected once before/)).toBeInTheDocument();
    expect(screen.getByText('Rejection reason: Still wet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    await user.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Write why the work is rejected');
    expect(rejectTask).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Rejection reason/), 'Floor is still wet');
    await user.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    expect(rejectTask).toHaveBeenCalledWith('task-1', 'Floor is still wet', task.updatedAt);
    expect(decided).toHaveBeenCalledWith(expect.stringContaining('different Staff member'));
  });

  it('blocks verification when a required photo is missing and shows server conflicts', async () => {
    const user = userEvent.setup();
    vi.mocked(getTaskEvidence).mockResolvedValue(evidence([photo('ev-2', 'AFTER_PHOTO')]));
    render(<TaskVerification task={task} canReview onDecided={vi.fn()} />);
    expect(await screen.findByText(/Missing before photo/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verify task' })).toBeDisabled();

    vi.mocked(rejectTask).mockRejectedValue(new ApiError(409, 'TASK_CHANGED', 'changed'));
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    await user.type(screen.getByLabelText(/Rejection reason/), 'Add the before photo');
    await user.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('This task changed while you were reviewing'));
    expect(screen.getByRole('button', { name: 'Confirm rejection' })).toBeDisabled();
  });

  it('lets a Manager read submissions without review controls', async () => {
    vi.mocked(getTaskEvidence).mockResolvedValue(evidence());
    render(<TaskVerification task={task} canReview={false} onDecided={vi.fn()} />);
    expect(await screen.findByText('Verification requires an Operator account.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Verify task' })).not.toBeInTheDocument();
  });
  it('warns that rejecting a replacement returns the task to the Operator', async () => {
    const user = userEvent.setup(); const decided = vi.fn();
    const earlier = [{ submissionId: 'sub-0', submittedByUserId: 'staff-9', submittedByName: 'An', note: 'First try', submittedAt: '2026-10-25T04:05:00Z',
      reviewStatus: 'REJECTED' as const, rejectReason: 'Not clean', missingPhotoReason: 'Camera broken', photos: [] }];
    vi.mocked(getTaskEvidence).mockResolvedValue({ ...evidence(undefined, earlier), verificationMode: 'MANUAL' });
    vi.mocked(rejectTask).mockResolvedValue(result('OFFERED'));
    render(<TaskVerification task={task} canReview onDecided={decided} />);
    expect(await screen.findByText(/replacement Staff member's work/)).toBeInTheDocument();
    expect(screen.queryByText('MANUAL verification')).not.toBeInTheDocument();
    expect(screen.queryByText(/After photo or completion note/)).not.toBeInTheDocument();
    expect(screen.getByText('No photo · reason: Camera broken')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    await user.type(screen.getByLabelText(/Rejection reason/), 'Still dirty');
    await user.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    expect(decided).toHaveBeenCalledWith(expect.stringContaining('Automatic dispatch stopped'));
  });
});
