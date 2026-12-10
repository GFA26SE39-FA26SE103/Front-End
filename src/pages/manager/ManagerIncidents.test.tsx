import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import ManagerIncidents from './ManagerIncidents';
import { apiFetch } from '../../api/client';
import { getIncident, type IncidentRow } from '../../api/incidents';

const mocks = vi.hoisted(() => ({ rows: [] as IncidentRow[], error: '', refresh: vi.fn() }));
vi.mock('../../components/ManagerLayout', () => ({ ManagerLayout: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock('../../api/client', async importOriginal => ({ ...await importOriginal<typeof import('../../api/client')>(), apiFetch: vi.fn() }));
vi.mock('../../api/incidents', () => ({ listIncidents: vi.fn(), getIncident: vi.fn() }));
vi.mock('../operator/useTaskPolling', () => ({ useTaskPolling: () => ({ data: mocks.rows, error: mocks.error, refresh: mocks.refresh }) }));

beforeEach(() => {
  mocks.error = ''; mocks.refresh.mockClear();
  mocks.rows = [{ incidentId: 'incident-1', title: 'Spill', zoneId: 'zone-1', zoneName: 'Aisle', status: 'DETECTED', createdAt: '2026-01-01T00:00:00Z', closedAt: null, incidentTypeName: 'Spill', tasks: [], mandatoryTasks: 0, verifiedMandatoryTasks: 0, staffReportId: 'report-1' } as unknown as IncidentRow,
    { incidentId: 'incident-2', title: 'Equipment fault', zoneId: 'zone-2', zoneName: 'Checkout', status: 'CLOSED', createdAt: '2026-01-03T00:00:00Z', closedAt: '2026-01-03T01:00:00Z', tasks: [], mandatoryTasks: 0, verifiedMandatoryTasks: 0 } as unknown as IncidentRow];
  vi.mocked(getIncident).mockResolvedValue(mocks.rows[0]);
  vi.mocked(apiFetch).mockResolvedValue({ title: 'Spill report', description: 'Wet floor', locationDescription: 'Shelf A', photos: [] });
});

it('filters loaded incidents by zone and date, and can clear the filters', () => {
  render(<MemoryRouter><ManagerIncidents /></MemoryRouter>);
  expect(screen.getByRole('table', { name: 'Incident history' })).toHaveTextContent('Equipment fault');
  fireEvent.change(screen.getByLabelText('Zone'), { target: { value: 'zone-1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  expect(screen.getByRole('table')).not.toHaveTextContent('Equipment fault');
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-02' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  expect(screen.getByText('No incidents match these filters.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByRole('table')).toHaveTextContent('Equipment fault');
});

it('opens a closable read-only detail panel with report data', async () => {
  render(<MemoryRouter><ManagerIncidents /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'View Spill' }));
  const panel = screen.getByRole('complementary', { name: 'Incident details' });
  expect(await within(panel).findByText('Spill report')).toBeInTheDocument();
  expect(within(panel).getByText('Shelf A')).toBeInTheDocument();
  expect(getIncident).toHaveBeenCalledWith('incident-1', expect.any(AbortSignal));
  expect(screen.queryByRole('button', { name: /dismiss|assign|verify/i })).not.toBeInTheDocument();
  fireEvent.keyDown(panel, { key: 'Escape' });
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'View Spill' })).toHaveFocus();
});

it('hides stale records on load failure and offers retry', () => {
  mocks.error = 'Incident access denied (403).';
  render(<MemoryRouter><ManagerIncidents /></MemoryRouter>);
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
  render(<MemoryRouter><ManagerIncidents /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'ended' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  fireEvent.click(screen.getByRole('button', { name: 'View Spill' }));
  const panel = screen.getByRole('complementary', { name: 'Incident details' });
  expect(await within(panel).findByText('Dismissed')).toBeInTheDocument();
  expect(within(panel).getByText('Cancelled')).toBeInTheDocument();
  expect(within(panel).getByRole('link', { name: 'Cancelled cleanup' })).toHaveAttribute('href', '/manager/tasks/cancelled-task');
});

it('opens the specific incident linked from recommendation evidence and can close it', async () => {
  render(<MemoryRouter initialEntries={['/manager/incidents?incidentId=incident-1']}><ManagerIncidents /></MemoryRouter>);
  const panel = screen.getByRole('complementary', { name: 'Incident details' });
  expect(await within(panel).findByText('Spill report')).toBeInTheDocument();
  expect(getIncident).toHaveBeenCalledWith('incident-1', expect.any(AbortSignal));
  fireEvent.keyDown(panel, { key: 'Escape' });
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
});
