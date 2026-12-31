import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { mockNativeDialogs } from '../../test/dialog';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import ManagerIncidents, { ManagerIncidentDetail } from './ManagerIncidents';
import { apiFetch } from '../../api/client';
import { getIncident, getIncidentEvidence, type IncidentRow } from '../../api/incidents';

mockNativeDialogs();
const mocks = vi.hoisted(() => ({ rows: [] as IncidentRow[], error: '', refresh: vi.fn() }));
vi.mock('../../components/ManagerLayout', () => ({ ManagerLayout: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock('../../api/client', async importOriginal => ({ ...await importOriginal<typeof import('../../api/client')>(), apiFetch: vi.fn() }));
vi.mock('../../api/incidents', () => ({ listIncidents: vi.fn(), getIncident: vi.fn(), getIncidentEvidence: vi.fn() }));
vi.mock('../operator/useTaskPolling', () => ({ useTaskPolling: () => ({ data: mocks.rows, error: mocks.error, refresh: mocks.refresh }) }));

function show(path = '/manager/incidents') {
  render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/manager/incidents" element={<ManagerIncidents />} />
    <Route path="/manager/incidents/:incidentId" element={<ManagerIncidentDetail />} />
  </Routes></MemoryRouter>);
}

beforeEach(() => {
  mocks.error = ''; mocks.refresh.mockClear();
  mocks.rows = [{ incidentId: 'incident-1', title: 'Spill', zoneId: 'zone-1', zoneName: 'Aisle', status: 'DETECTED', createdAt: '2026-01-01T00:00:00Z', closedAt: null, incidentTypeName: 'Spill', tasks: [], mandatoryTasks: 0, verifiedMandatoryTasks: 0, staffReportId: 'report-1' } as unknown as IncidentRow,
    { incidentId: 'incident-2', title: 'Equipment fault', zoneId: 'zone-2', zoneName: 'Checkout', status: 'CLOSED', createdAt: '2026-01-03T00:00:00Z', closedAt: '2026-01-03T01:00:00Z', tasks: [], mandatoryTasks: 0, verifiedMandatoryTasks: 0 } as unknown as IncidentRow];
  vi.mocked(getIncident).mockResolvedValue(mocks.rows[0]);
  vi.mocked(apiFetch).mockResolvedValue({ title: 'Spill report', description: 'Wet floor', locationDescription: 'Shelf A', photos: [] });
});

it('keeps only the incident title and separates status from SLA without Operator actions', () => {
  mocks.rows[0] = { ...mocks.rows[0], incidentTypeName: 'Spill / Broken Equipment', slaPriorityCode: 'HIGH' };
  show();
  expect(screen.queryByRole('heading', { name: 'Incident history' })).not.toBeInTheDocument();
  expect(screen.queryByText(/loaded matches/)).not.toBeInTheDocument();
  expect(screen.getByRole('columnheader', { name: 'Status' })).toBeVisible();
  expect(screen.getByRole('columnheader', { name: 'SLA' })).toBeVisible();
  expect(screen.getByRole('rowheader', { name: 'Spill' })).toBeVisible();
  expect(screen.getByRole('cell', { name: 'HIGH' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /dismiss/i })).not.toBeInTheDocument();
});

it('filters loaded incidents by zone and date, and can clear the filters', () => {
  show();
  expect(screen.getByRole('table', { name: 'Incident history' })).toHaveTextContent('Equipment fault');
  fireEvent.change(screen.getByLabelText('Zone'), { target: { value: 'zone-1' } });
  expect(screen.getByRole('table')).not.toHaveTextContent('Equipment fault');
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-02' } });
  expect(screen.getByText('No incidents match these filters.')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-01-01' } });
  expect(screen.getByRole('alert')).toHaveTextContent('From date must not be later than To date.');
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByRole('table')).toHaveTextContent('Equipment fault');
});

it('opens a separate read-only detail page with report data', async () => {
  show();
  fireEvent.click(screen.getByRole('link', { name: 'View details for Spill' }));
  const panel = await screen.findByRole('region', { name: 'Incident details' });
  expect(await within(panel).findByText('Spill report')).toBeInTheDocument();
  expect(within(panel).getByText('No evidence attached.')).toBeInTheDocument();
  expect(within(panel).getByText('Shelf A')).toBeInTheDocument();
  expect(getIncident).toHaveBeenCalledWith('incident-1', expect.any(AbortSignal));
  expect(screen.queryByRole('button', { name: /dismiss|assign|verify/i })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: /Back to incidents/ }));
  expect(await screen.findByRole('table', { name: 'Incident history' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'View details for Spill' })).toBeInTheDocument();
});

it('hides stale records on load failure and offers retry', () => {
  mocks.error = 'Incident access denied (403).';
  show();
  expect(screen.getByRole('alert')).toHaveTextContent('Incident access denied (403).');
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry incidents' }));
  expect(mocks.refresh).toHaveBeenCalledOnce();
});

it('keeps cancelled linked tasks visible on a dismissed incident', async () => {
  mocks.rows[0] = { ...mocks.rows[0], status: 'DISMISSED', closedAt: '2026-01-01T01:00:00Z',
    tasks: [{ taskId: 'cancelled-task', title: 'Cancelled cleanup', status: 'CANCELLED', isMandatory: true,
      verificationMode: 'MANUAL', assigneeName: null, verifiedAt: null }] };
  vi.mocked(getIncident).mockResolvedValue(mocks.rows[0]);
  show();
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'ended' } });
  fireEvent.click(screen.getByRole('link', { name: 'View details for Spill' }));
  const panel = await screen.findByRole('region', { name: 'Incident details' });
  expect(await within(panel).findByText('Dismissed')).toBeInTheDocument();
  expect(within(panel).getByText('Cancelled')).toBeInTheDocument();
  expect(within(panel).getByRole('link', { name: /Cancelled cleanup/ })).toHaveAttribute('href', '/manager/tasks/cancelled-task');
});

it('opens the specific incident linked from recommendation evidence and can close it', async () => {
  show('/manager/incidents?incidentId=incident-1');
  const panel = await screen.findByRole('region', { name: 'Incident details' });
  expect(await within(panel).findByText('Spill report')).toBeInTheDocument();
  expect(getIncident).toHaveBeenCalledWith('incident-1', expect.any(AbortSignal));
  fireEvent.click(screen.getByRole('link', { name: /Back to incidents/ }));
  expect(await screen.findByRole('table', { name: 'Incident history' })).toBeInTheDocument();
});

it('restores the applied filters and second page after viewing an incident', async () => {
  mocks.rows = Array.from({ length: 24 }, (_, i) => ({ ...mocks.rows[0], incidentId: String(i), title: 'Spill ' + i })).concat({ ...mocks.rows[1], incidentId: 'other' });
  show();
  fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'Spill' } });
  await waitFor(() => expect(screen.getByText('24 matching incidents')).toBeInTheDocument());
  fireEvent.click(screen.getByText('Next'));
  fireEvent.click(screen.getByRole('link', { name: 'View details for Spill 20' }));
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole('link', { name: /Back to incidents/ }));
  expect(screen.getByLabelText('Search')).toHaveValue('Spill');
  expect(screen.getByText(/Page 2 of 2/)).toBeInTheDocument();
});

it('opens an attached photo and provides voice playback for staff reports', async () => {
  vi.mocked(apiFetch).mockResolvedValueOnce({ title: 'Spill', photos: [{ mediaId: 'p1', imageUrl: '/photos/p1' }],
    voiceNote: { imageUrl: '/audio/a1' } }).mockResolvedValue(new Blob());
  show('/manager/incidents/incident-1');
  fireEvent.click(await screen.findByRole('button', { name: /Enlarge Staff report photo/ }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  expect(screen.getByLabelText('Voice note')).toHaveAttribute('controls');
});

it('loads a fall detection frame without a staff report', async () => {
  vi.mocked(getIncident).mockResolvedValue({ ...mocks.rows[0], staffReportId: null, sourceType: 'AI_DETECTION',
    detection: { cameraId: 'c', cameraName: 'D435', detectedAt: mocks.rows[0].createdAt,
      lastObservedAt: mocks.rows[0].createdAt, endedAt: null, confidence: 0.9, method: 'POSE', hasEvidence: true } });
  vi.mocked(getIncidentEvidence).mockResolvedValue(new Blob());
  show('/manager/incidents/incident-1');
  expect(await screen.findByAltText('Fall detection frame')).toBeInTheDocument();
  expect(getIncidentEvidence).toHaveBeenCalledWith('incident-1', expect.any(AbortSignal));
});
