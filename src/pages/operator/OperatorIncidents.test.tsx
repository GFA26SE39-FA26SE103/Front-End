import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissIncident, getIncident, getIncidentEvidence, listIncidents, type IncidentRow } from '../../api/incidents';
import { saveSession } from '../../auth/session';
import { mockNativeDialogs } from '../../test/dialog';
import OperatorIncidents, { OperatorIncidentDetail } from './OperatorIncidents';
vi.mock('../../api/incidents', () => ({ listIncidents: vi.fn(), getIncident: vi.fn(), dismissIncident: vi.fn(), getIncidentEvidence: vi.fn(), AI_DETECTION: 'AI_DETECTION' }));
mockNativeDialogs();

const open: IncidentRow = {
  incidentId: 'inc-1', title: 'Spill at entrance', description: null, sourceType: 'STAFF_REPORTED', incidentTypeCode: 'SPILL', incidentTypeName: 'Spill',
  zoneId: 'zone-1', zoneName: 'Entrance', status: 'IN_PROGRESS', statusReason: null, createdAt: '2026-11-11T03:00:00Z', updatedAt: '2026-11-11T03:00:00Z',
  closedAt: null, mitigatedAt: '2026-11-11T03:05:00Z', resolutionDeadlineAt: '2026-11-11T04:00:00Z', slaPriorityCode: 'HIGH', isOpen: true,
  mandatoryTasks: 2, verifiedMandatoryTasks: 1, tasks: [{ taskId: 'task-1', title: 'Clean spill', status: 'VERIFIED', isMandatory: true, verificationMode: 'MANUAL', assigneeName: 'Linh', verifiedAt: null, taskTypeCode: 'TT-12', isMitigation: true }],
};
const closed: IncidentRow = { ...open, incidentId: 'inc-2', title: 'Old spill', status: 'CLOSED', statusReason: 'ALL_MANDATORY_TASKS_VERIFIED', closedAt: '2026-11-11T02:00:00Z', isOpen: false, verifiedMandatoryTasks: 2, mitigatedAt: null, tasks: [] };

const fallen: IncidentRow = {
  ...open, incidentId: 'inc-3', title: 'Fallen person — Beverage Aisle', sourceType: 'AI_DETECTION', incidentTypeCode: 'FALLEN_PERSON', incidentTypeName: 'Fallen Person',
  zoneName: 'Beverage Aisle', mitigatedAt: null, mandatoryTasks: 1, verifiedMandatoryTasks: 0,
  tasks: [{ taskId: 'task-16', title: 'Respond to Fallen Person', status: 'OFFERED', isMandatory: true, verificationMode: 'MANUAL', assigneeName: null, verifiedAt: null, taskTypeCode: 'TT-16', isMitigation: true }],
  detection: { cameraId: 'cam-7', cameraName: 'Aisle Cam', detectedAt: '2026-12-03T02:00:00Z', lastObservedAt: '2026-12-03T02:01:00Z', endedAt: null, confidence: 0.87, method: 'POSE', hasEvidence: true },
};

describe('Operator incident board', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getIncident).mockResolvedValue(open);
    saveSession({ accessToken: 't', expiresAt: new Date(Date.now() + 3600000).toISOString(), user: { userId: 'op', email: 'op@test', fullName: 'Op', roleId: 'r', role: 'OPERATOR', status: 'ACTIVE' } }, false);
    vi.mocked(listIncidents).mockImplementation(async state => state === 'open' ? [open] : [closed]);
  });

  it('flags an open incident without tasks for intervention without inventing a failure cause', async () => {
    vi.mocked(getIncident).mockResolvedValue({ ...open, tasks: [], mandatoryTasks: 0, verifiedMandatoryTasks: 0 });
    render(<MemoryRouter initialEntries={['/operator/incidents/inc-1']}><Routes><Route path="/operator/incidents/:incidentId" element={<OperatorIncidentDetail />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('Needs attention · No linked tasks')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open tasks' })).toHaveAttribute('href', '/operator/tasks');
    expect(screen.queryByText('0/0 verified')).not.toBeInTheDocument();
    expect(screen.queryByText('Missing SLA')).not.toBeInTheDocument();
  });

  it('keeps the source camera filter from Surveillance and lets the Operator clear it', async () => {
    vi.mocked(listIncidents).mockResolvedValue([fallen, open]);
    render(<MemoryRouter initialEntries={['/operator/incidents?state=open&camera=cam-7']}><OperatorIncidents /></MemoryRouter>);
    expect(await screen.findByRole('link', { name: `View details for ${fallen.title}` })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: `View details for ${open.title}` })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all cameras' }));
    expect(await screen.findByRole('link', { name: `View details for ${open.title}` })).toBeInTheDocument();
  });

  it('keeps task and mitigation details off the incident list', async () => {
    vi.mocked(listIncidents).mockResolvedValueOnce([{ ...open, tasks: [
      ...open.tasks, { ...open.tasks[0], taskId: 'task-2', status: 'IN_PROGRESS' },
    ] }]);
    const user = userEvent.setup();
    render(<MemoryRouter><OperatorIncidents /></MemoryRouter>);
    const row = await screen.findByRole('row', { name: /Spill at entrance/ });
    expect(screen.queryByText(/^(Incident history|Updated )/)).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeVisible();
    expect(screen.getByRole('columnheader', { name: 'Priority' })).toBeVisible();
    const cells = within(row).getAllByRole('cell');
    expect(cells[0].textContent).toBe(open.title);
    expect(cells[2]).toHaveTextContent(/^In progress$/i);
    expect(cells[3]).toHaveTextContent(/^HIGH$/);
    expect(screen.queryByRole('columnheader', { name: 'Tasks' })).not.toBeInTheDocument();
    expect(within(row).queryByText(/Linked tasks/)).not.toBeInTheDocument();
    expect(within(row).queryByRole('link', { name: 'Clean spill' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Mitigated|10:05|Mandatory tasks/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Status'), 'ended');
    expect(listIncidents).toHaveBeenLastCalledWith('open', expect.any(AbortSignal));
    expect(row).toBeVisible();
    const to = screen.getByLabelText('To');
    fireEvent.change(to, { target: { value: '2031-01-01' } });
    expect(to).toBeInvalid();
    await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(listIncidents).toHaveBeenLastCalledWith('open', expect.any(AbortSignal));
    fireEvent.change(to, { target: { value: '2030-12-31' } });
    expect(to).toBeValid();
    await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(await screen.findByText('Old spill')).toBeInTheDocument();
    expect(screen.queryByText('Closed automatically: every mandatory task was verified')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
    expect(listIncidents).toHaveBeenLastCalledWith('ended', expect.any(AbortSignal));
  });

  it('opens detection evidence and returns to the filtered second page', async () => {
    const user = userEvent.setup();
    vi.mocked(listIncidents).mockResolvedValue([...Array.from({ length: 20 }, (_, i) => ({ ...fallen, incidentId: String(i) })), fallen]);
    vi.mocked(getIncident).mockResolvedValue(fallen);
    vi.mocked(getIncidentEvidence).mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
    URL.createObjectURL = vi.fn(() => 'blob:evidence');
    URL.revokeObjectURL = vi.fn();
    render(<MemoryRouter initialEntries={['/operator/incidents?zone=zone-1&page=2']}>
      <Routes>
        <Route path="/operator/incidents" element={<OperatorIncidents />} />
        <Route path="/operator/incidents/:incidentId" element={<OperatorIncidentDetail />} />
      </Routes>
    </MemoryRouter>);
    await user.click(await screen.findByRole('link', { name: /View details for Fallen/ }));
    expect(await screen.findByRole('img', { name: 'Fall detection frame' })).toHaveAttribute('src', 'blob:evidence');
    expect(screen.getByRole('link', { name: 'Open camera · Aisle Cam' })).toHaveAttribute('href', '/operator/cameras/cam-7');
    expect(screen.getByRole('link', { name: /Respond to Fallen Person.*Unassigned/ })).toHaveAttribute('href', '/operator/tasks/task-16');
    expect(screen.getByText('0/1 verified')).toBeVisible();
    expect(screen.queryByText('Closed at')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Enlarge Fall detection frame' }));
    expect(within(screen.getByRole('dialog')).getByRole('img')).toHaveAttribute('src', 'blob:evidence');
    expect(getIncidentEvidence).toHaveBeenCalledWith('inc-3', expect.any(AbortSignal));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close dialog' }));
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Open camera · Aisle Cam' })).toHaveAttribute('href', '/operator/cameras/cam-7');
    await user.click(screen.getByRole('link', { name: /Back to incidents/ }));
    expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.getByLabelText('Zone')).toHaveDisplayValue('Beverage Aisle');
  });

  it.each(['SPILL', 'OBSTRUCTION'])('uses a generic evidence label for %s without changing fall evidence', async method => {
    vi.mocked(getIncident).mockResolvedValue({ ...fallen, detection: { ...fallen.detection!, method } });
    vi.mocked(getIncidentEvidence).mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
    URL.createObjectURL = vi.fn(() => 'blob:hazard-evidence'); URL.revokeObjectURL = vi.fn();
    render(<MemoryRouter initialEntries={['/operator/incidents/inc-3']}><Routes><Route path="/operator/incidents/:incidentId" element={<OperatorIncidentDetail />} /></Routes></MemoryRouter>);
    expect(await screen.findByRole('img', { name: 'Detection frame' })).toHaveAttribute('src', 'blob:hazard-evidence');
    expect(screen.queryByRole('img', { name: 'Fall detection frame' })).not.toBeInTheDocument();
  });

  it('names the camera and skips the evidence card when an AI incident has no picture', async () => {
    vi.mocked(getIncident).mockResolvedValue({ ...fallen, description: 'Aisle Cam detected a fall.', detection: { ...fallen.detection!, hasEvidence: false } });
    render(<MemoryRouter initialEntries={['/operator/incidents/inc-3']}><Routes><Route path="/operator/incidents/:incidentId" element={<OperatorIncidentDetail />} /></Routes></MemoryRouter>);
    expect(await screen.findByRole('link', { name: 'Open camera · Aisle Cam' })).toHaveAttribute('href', '/operator/cameras/cam-7');
    expect(screen.queryByRole('heading', { name: 'Detection evidence' })).not.toBeInTheDocument();
    expect(screen.queryByText('Aisle Cam detected a fall.')).not.toBeInTheDocument();
  });

  it('requires a reason before dismissing an open incident', async () => {
    const user = userEvent.setup();
    vi.mocked(dismissIncident).mockResolvedValue({ incidentId: 'inc-1', status: 'DISMISSED', reason: 'Duplicate', closedAt: 'now', updatedAt: 'now' });
    render(<MemoryRouter initialEntries={['/operator/incidents/inc-1']}><Routes><Route path="/operator/incidents/:incidentId" element={<OperatorIncidentDetail />} /></Routes></MemoryRouter>);
    await user.click(await screen.findByRole('button', { name: 'Dismiss' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/Unfinished linked tasks will be cancelled/)).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Dismiss incident' }));
    expect(dialog.getByRole('alert')).toHaveTextContent('A reason is required');
    await user.type(dialog.getByLabelText('Reason (required)'), 'Duplicate report');
    await user.click(dialog.getByRole('button', { name: 'Dismiss incident' }));
    await waitFor(() => expect(dismissIncident).toHaveBeenCalledWith('inc-1', 'Duplicate report'));
    expect(await screen.findByText(/dismissed. The reason is recorded/)).toBeInTheDocument();
  });

  it('keeps dismissal off the list', async () => {
    render(<MemoryRouter><OperatorIncidents /></MemoryRouter>);
    await screen.findByRole('link', { name: /View details for Spill/ });
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
  });
  it('explains automatic closure without exposing a Close action', async () => {
    vi.mocked(getIncident).mockResolvedValue(closed);
    render(<MemoryRouter initialEntries={['/operator/incidents/inc-2']}><Routes><Route path="/operator/incidents/:incidentId" element={<OperatorIncidentDetail />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('Closed automatically after all required tasks were verified.')).toBeVisible();
    expect(screen.queryByText('ALL_MANDATORY_TASKS_VERIFIED')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Close|Dismiss/ })).not.toBeInTheDocument();
  });
  it('blocks dismissal if the incident changed since it was reviewed', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/operator/incidents/inc-1']}><Routes><Route path="/operator/incidents/:incidentId" element={<OperatorIncidentDetail />} /></Routes></MemoryRouter>);
    await user.click(await screen.findByRole('button', { name: 'Dismiss' }));
    await user.type(screen.getByLabelText('Reason (required)'), 'False alarm');
    vi.mocked(getIncident).mockResolvedValue({ ...open, updatedAt: '2026-11-11T04:00:00Z' });
    await user.click(screen.getByRole('button', { name: 'Dismiss incident' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Incident changed');
    expect(screen.getByRole('button', { name: 'Dismiss incident' })).toBeDisabled();
    expect(dismissIncident).not.toHaveBeenCalled();
  });
  it('retains incident details but disables dismissal after a background refresh error', async () => {
    vi.useFakeTimers();
    try {
      render(<MemoryRouter initialEntries={['/operator/incidents/inc-1']}><Routes><Route path="/operator/incidents/:incidentId" element={<OperatorIncidentDetail />} /></Routes></MemoryRouter>);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      vi.mocked(getIncident).mockRejectedValue(new Error('Offline'));
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(screen.getByRole('alert')).toHaveTextContent('Showing the last successful result');
      expect(screen.getByRole('heading', { name: open.title })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Dismiss' })).toBeDisabled();
      expect(screen.getByRole('link', { name: /Clean spill/ })).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });
  it('reserves detection metadata and evidence for details', async () => {
    vi.mocked(listIncidents).mockResolvedValue([fallen]);
    render(<MemoryRouter><OperatorIncidents /></MemoryRouter>);
    const row = await screen.findByRole('row', { name: /Fallen person/ });
    expect(within(row).queryByText(/AI detection|Aisle Cam|detected /i)).not.toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'View evidence' })).not.toBeInTheDocument();
    expect(getIncidentEvidence).not.toHaveBeenCalled();
  });
});
