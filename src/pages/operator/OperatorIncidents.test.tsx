import { render, screen, waitFor, within } from '@testing-library/react';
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
    saveSession({ accessToken: 't', expiresAt: new Date(Date.now() + 3600000).toISOString(), user: { userId: 'op', email: 'op@test', fullName: 'Op', roleId: 'r', role: 'OPERATOR', status: 'ACTIVE' } }, false);
    vi.mocked(listIncidents).mockImplementation(async state => state === 'open' ? [open] : [closed]);
  });

  it('shows mandatory task progress, mitigation and automatic closure', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><OperatorIncidents /></MemoryRouter>);
    const row = await screen.findByRole('row', { name: /Spill at entrance/ });
    expect(within(row).getByText('1/2 verified')).toBeInTheDocument();
    await user.click(within(row).getByText(/Linked tasks/));
    expect(within(row).getByRole('link', { name: 'Clean spill' })).toHaveAttribute('href', '/operator/tasks/task-1');
    expect(within(row).getByText(/mandatory · mitigation/)).toBeInTheDocument();
    expect(within(row).queryByText(/Not yet/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Status'), 'ended');
    expect(await screen.findByText('No mitigation task')).toBeInTheDocument();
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
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Aisle Cam' })).toHaveAttribute('href', '/operator/cameras/cam-7');
    await user.click(screen.getByRole('link', { name: /Back to incidents/ }));
    expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument();
    expect(screen.getByLabelText('Zone')).toHaveDisplayValue('Beverage Aisle');
  });

  it('requires a reason before dismissing an open incident', async () => {
    const user = userEvent.setup();
    vi.mocked(dismissIncident).mockResolvedValue({ incidentId: 'inc-1', status: 'DISMISSED', reason: 'Duplicate', closedAt: 'now', updatedAt: 'now' });
    render(<MemoryRouter><OperatorIncidents /></MemoryRouter>);
    await user.click(await screen.findByRole('button', { name: 'Dismiss' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Dismiss incident' }));
    expect(dialog.getByRole('alert')).toHaveTextContent('A reason is required');
    await user.type(dialog.getByLabelText('Reason (required)'), 'Duplicate report');
    await user.click(dialog.getByRole('button', { name: 'Dismiss incident' }));
    await waitFor(() => expect(dismissIncident).toHaveBeenCalledWith('inc-1', 'Duplicate report'));
    expect(await screen.findByText(/dismissed. The reason is recorded/)).toBeInTheDocument();
  });

  it('shows the camera source of an AI fall incident and opens its evidence frame', async () => {
    const user = userEvent.setup();
    vi.mocked(listIncidents).mockResolvedValue([fallen]);
    vi.mocked(getIncidentEvidence).mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
    URL.createObjectURL = vi.fn(() => 'blob:evidence');
    URL.revokeObjectURL = vi.fn();
    render(<MemoryRouter><OperatorIncidents /></MemoryRouter>);
    const row = await screen.findByRole('row', { name: /Fallen person/ });
    expect(within(row).getByText('AI detection')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'Aisle Cam' })).toHaveAttribute('href', '/operator/cameras/cam-7');
    expect(within(row).getByText(/mandatory · mitigation/)).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'View evidence' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByRole('img', { name: 'Fall detection frame' })).toHaveAttribute('src', 'blob:evidence');
    expect(getIncidentEvidence).toHaveBeenCalledWith('inc-3', expect.any(AbortSignal));
  });
});
