import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../../api/client';
import type { IncidentRow } from '../../api/incidents';
import { IncidentSections } from '../manager/ManagerIncidents';

vi.mock('../../api/client', async original => ({ ...await original<typeof import('../../api/client')>(), apiFetch: vi.fn() }));
const incident: IncidentRow = {
  incidentId: 'inc-1', title: 'Incident summary', description: null, sourceType: 'STAFF_REPORT', incidentTypeCode: 'SPILL', incidentTypeName: 'Spill',
  zoneId: 'zone-1', zoneName: 'Entrance', status: 'IN_PROGRESS', statusReason: null, createdAt: '2026-12-01T03:00:00Z', updatedAt: '2026-12-01T03:00:00Z',
  closedAt: null, mitigatedAt: null, resolutionDeadlineAt: null, slaPriorityCode: 'HIGH', isOpen: true,
  mandatoryTasks: 0, verifiedMandatoryTasks: 0, tasks: [], staffReportId: 'report-1',
};
const report = { title: 'Original report title', description: 'Original staff description', locationDescription: 'Near the entrance door',
  photos: [{ mediaId: 'photo-1', imageUrl: '/photo-1' }], voiceNote: { imageUrl: '/voice-1' } };
function show(workspace: 'operator' | 'manager' = 'operator') {
  return render(<MemoryRouter><IncidentSections incident={incident} workspace={workspace} /></MemoryRouter>);
}
beforeEach(() => {
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn().mockReturnValueOnce('blob:first').mockReturnValue('blob:retry');
  URL.revokeObjectURL = vi.fn();
});
describe('Operator staff report evidence', () => {
  it('prioritises location and media, with original wording collapsed only for Operator', async () => {
    vi.mocked(apiFetch).mockImplementation(async path => path.includes('staff-reports') ? report : new Blob(['media']));
    const user = userEvent.setup(); const view = show();
    expect(await screen.findByText(report.locationDescription)).toBeVisible();
    expect(screen.getByText(report.title)).not.toBeVisible();
    expect(screen.getByText(report.description)).not.toBeVisible();
    await user.click(screen.getByText('Report details'));
    expect(screen.getByText(report.description)).toBeVisible();
    view.unmount();
    show('manager');
    expect(await screen.findByText(report.title)).toBeVisible();
    expect(screen.getByText(report.description)).toBeVisible();
    expect(screen.queryByText('Report details')).not.toBeInTheDocument();
  });
  it('retries a failed photo independently without refetching the report or voice', async () => {
    let photoAttempts = 0;
    vi.mocked(apiFetch).mockImplementation(async path => {
      if (path.includes('staff-reports')) return report;
      if (path === '/photo-1' && photoAttempts++ === 0) throw new Error('Offline');
      return new Blob(['media']);
    });
    const user = userEvent.setup(); const view = show();
    await user.click(await screen.findByRole('button', { name: 'Retry staff report photo 1' }));
    expect(await screen.findByRole('img', { name: 'Staff report photo 1' })).toBeVisible();
    expect(screen.getByText(report.locationDescription)).toBeVisible();
    expect(vi.mocked(apiFetch).mock.calls.filter(([path]) => path.includes('staff-reports'))).toHaveLength(1);
    expect(vi.mocked(apiFetch).mock.calls.filter(([path]) => path === '/voice-1')).toHaveLength(1);
    view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });
  it('retries audio network and playback failures while retaining report content', async () => {
    let voiceAttempts = 0;
    vi.mocked(apiFetch).mockImplementation(async path => {
      if (path.includes('staff-reports')) return { ...report, photos: [] };
      if (voiceAttempts++ === 0) throw new Error('Offline');
      return new Blob(['audio']);
    });
    const user = userEvent.setup(); show();
    await user.click(await screen.findByRole('button', { name: 'Retry voice note' }));
    const audio = await screen.findByLabelText('Voice note');
    fireEvent.error(audio);
    await user.click(await screen.findByRole('button', { name: 'Retry voice note' }));
    expect(await screen.findByLabelText('Voice note')).toBeVisible();
    expect(screen.getByText(report.locationDescription)).toBeVisible();
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:first'));
    expect(voiceAttempts).toBe(3);
  });
});
