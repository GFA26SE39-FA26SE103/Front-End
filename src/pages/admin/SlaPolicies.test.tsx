import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getSlaEscalation, listOperationalEventSlaPolicies, listSlaPolicies, listTaskTypeSlaPolicies, saveOperationalEventSlaPolicy, saveSlaEscalation,
  saveTaskTypeSlaPolicy, type OperationalEventSlaPolicy, type SlaPolicySummary,
} from '../../api/slaPolicies';
import { listIncidentTypes } from '../../api/monitoring';
import { listStaffSpecialties } from '../../api/accounts';
import { listTaskTypes, listTaskTypeSpecialtyRules, saveTaskTypeSpecialtyRule } from '../../api/taskTypes';
import { saveSession } from '../../auth/session';
import SlaPolicies from './SlaPolicies';

vi.mock('../../api/slaPolicies', () => ({
  slaPriorities: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], listOperationalEventSlaPolicies: vi.fn(), saveOperationalEventSlaPolicy: vi.fn(),
  listTaskTypeSlaPolicies: vi.fn(), saveTaskTypeSlaPolicy: vi.fn(), listSlaPolicies: vi.fn(), saveSlaPolicy: vi.fn(), getSlaEscalation: vi.fn(), saveSlaEscalation: vi.fn(),
}));
vi.mock('../../api/monitoring', () => ({ listIncidentTypes: vi.fn() }));
vi.mock('../../api/accounts', () => ({ listStaffSpecialties: vi.fn() }));
vi.mock('../../api/taskTypes', () => ({ listTaskTypes: vi.fn(), listTaskTypeSpecialtyRules: vi.fn(), saveTaskTypeSpecialtyRule: vi.fn() }));

const summary: SlaPolicySummary = { policyId: 'policy-1', isEnabled: true, version: 3, priorityCode: 'HIGH', responseTargetSec: 120, resolutionTargetSec: 1800,
  offerTimeoutSec: 60, warningPercent: 80, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z' };
const queue: OperationalEventSlaPolicy = { eventTypeId: 'event-1', code: 'LONG_QUEUE', name: 'Long Queue', measurementType: 'QUEUE_LENGTH', status: 'ACTIVE', policy: null, issues: ['POLICY_MISSING'] };
const crowd: OperationalEventSlaPolicy = { eventTypeId: 'event-2', code: 'CONGESTION', name: 'Overcrowding', measurementType: 'CROWD_DENSITY', status: 'ACTIVE', policy: summary, issues: [] };

function page() { return render(<MemoryRouter><SlaPolicies /></MemoryRouter>); }

const stubbedMethods: string[] = [];
beforeAll(() => {
  for (const [method, open] of [['showModal', true], ['close', false]] as const) {
    if (HTMLDialogElement.prototype[method]) continue;
    Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, value(this: HTMLDialogElement) { this.open = open; } });
    stubbedMethods.push(method);
  }
});
afterAll(() => { for (const method of stubbedMethods) Reflect.deleteProperty(HTMLDialogElement.prototype, method); });

describe('SLA policy administration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveSession({ accessToken: 't', expiresAt: '2099-01-01T00:00:00Z', user: { userId: 'admin', email: 'a@test', fullName: 'Admin', roleId: 'r', role: 'ADMIN', status: 'ACTIVE' } }, false);
    vi.mocked(listOperationalEventSlaPolicies).mockResolvedValue([queue, crowd]);
    vi.mocked(listTaskTypeSlaPolicies).mockResolvedValue([{ taskTypeId: 'task-type-1', code: 'TT-11', name: 'Clean Affected Area', sourceCategory: 'Cleanliness Problems', policy: null, issues: ['POLICY_MISSING'] }]);
    vi.mocked(listIncidentTypes).mockResolvedValue([]);
    vi.mocked(listTaskTypeSpecialtyRules).mockResolvedValue([
      { taskTypeId: 'task-type-1', code: 'TT-11', name: 'Clean Affected Area', requiredSpecialtyId: 'cleaning', anySpecialty: false, specialtyIds: ['cleaning'], usesDefault: true, updatedAt: null },
    ]);
    vi.mocked(listStaffSpecialties).mockResolvedValue([
      { specialtyId: 'cleaning', code: 'SPC-03', name: 'Cleaner', description: null },
      { specialtyId: 'floor', code: 'SPC-02', name: 'Floor Staff', description: null },
    ]);
    vi.mocked(listSlaPolicies).mockResolvedValue([]);
    vi.mocked(getSlaEscalation).mockResolvedValue({ policyId: 'policy-1', problemDomain: 'OPERATIONAL_EVENT', version: 3, warningRoles: ['OPERATOR'], breachRoles: ['OPERATOR', 'MANAGER'], usesDefault: true });
  });

  it('shows a policy table with explicit actions and no empty editor', async () => {
    page();
    const table = await screen.findByRole('table', { name: 'Operational events SLA policies' });
    expect(within(table).getAllByRole('columnheader').map(header => header.textContent))
      .toEqual(['Type', 'Priority', 'Response time', 'Resolution time', 'Status', 'Actions']);
    expect(within(table).getByRole('button', { name: 'Configure Long Queue SLA policy' })).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Edit Overcrowding SLA policy' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('Select a type to create or edit its SLA policy.')).not.toBeInTheDocument();
  });

  it('filters policies by code, priority and status without saving anything', async () => {
    page();
    await screen.findByRole('table');
    fireEvent.change(screen.getByRole('textbox', { name: 'Search code or name' }), { target: { value: 'CONGESTION' } });
    expect(screen.queryByRole('button', { name: 'Long Queue' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Overcrowding' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter by policy status'), { target: { value: 'MISSING' } });
    expect(screen.getByText('No policies match your search or filters.')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search code or name' }), { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Long Queue' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter by policy status'), { target: { value: 'ALL' } });
    fireEvent.change(screen.getByLabelText('Filter by priority'), { target: { value: 'HIGH' } });
    expect(screen.getByRole('button', { name: 'Overcrowding' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Long Queue' })).not.toBeInTheDocument();
    expect(saveOperationalEventSlaPolicy).not.toHaveBeenCalled();
  });

  it('opens and dismisses the side-panel editor without saving and restores focus', async () => {
    page();
    const opener = await screen.findByRole('button', { name: 'Edit Overcrowding SLA policy' });
    opener.focus(); fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Edit SLA policy' });
    expect(within(dialog).getByLabelText('Priority')).toHaveFocus();
    fireEvent(dialog, new Event('cancel', { cancelable: true, bubbles: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Configure Long Queue SLA policy' }));
    expect(screen.getByRole('dialog', { name: 'Configure SLA policy' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(saveOperationalEventSlaPolicy).not.toHaveBeenCalled();
  });

  it('creates a missing OperationalEvent SLA policy with LOW–CRITICAL priority and validated timing', async () => {
    vi.mocked(saveOperationalEventSlaPolicy).mockResolvedValue({ ...queue, policy: { ...summary, version: 1 }, issues: [] });
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Long Queue' }));
    expect(screen.getByText('Create the policy first to configure who is notified at the warning milestone and at breach.')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Priority')).getAllByRole('option').map(option => option.textContent)).toEqual(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
    fireEvent.change(screen.getByLabelText('Resolution target (seconds)'), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create SLA policy' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Resolution target cannot be shorter');
    expect(saveOperationalEventSlaPolicy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Resolution target (seconds)'), { target: { value: '900' } });
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'CRITICAL' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create SLA policy' }));
    await waitFor(() => expect(saveOperationalEventSlaPolicy).toHaveBeenCalledWith('event-1', { expectedVersion: null, isEnabled: true, priorityCode: 'CRITICAL',
      responseTargetSec: 120, resolutionTargetSec: 900, offerTimeoutSec: 60, warningPercent: 80 }));
    expect(await screen.findByText('SLA policy created.')).toBeInTheDocument();
  });

  it('edits escalation roles of an existing policy with its version', async () => {
    vi.mocked(saveSlaEscalation).mockResolvedValue({ policyId: 'policy-1', problemDomain: 'OPERATIONAL_EVENT', version: 4, warningRoles: ['MANAGER'], breachRoles: ['OPERATOR', 'MANAGER'], usesDefault: false });
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Overcrowding' }));
    expect(screen.getByRole('button', { name: 'Save as v4' })).toBeInTheDocument();
    expect(await screen.findByText(/Using the default/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Warning milestone OPERATOR'));
    fireEvent.click(screen.getByRole('button', { name: 'Save escalation' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose at least one role');
    fireEvent.click(screen.getByLabelText('Warning milestone MANAGER'));
    fireEvent.click(screen.getByRole('button', { name: 'Save escalation' }));
    await waitFor(() => expect(saveSlaEscalation).toHaveBeenCalledWith('policy-1', { expectedVersion: 3, warningRoles: ['MANAGER'], breachRoles: ['OPERATOR', 'MANAGER'] }));
    expect(await screen.findByText('Escalation saved.')).toBeInTheDocument();
  });

  it('configures TaskType SLA for StaffReport and manual Tasks', async () => {
    vi.mocked(saveTaskTypeSlaPolicy).mockResolvedValue({ taskTypeId: 'task-type-1', code: 'TT-11', name: 'Clean Affected Area', sourceCategory: 'Cleanliness Problems', policy: summary, issues: [] });
    page();
    fireEvent.click(await screen.findByRole('tab', { name: 'Task types' }));
    expect(await screen.findByText('Eligible staff · Cleaner (SPC-03)')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Clean Affected Area' }));
    expect(screen.getByRole('checkbox', { name: 'Cleaner (SPC-03)' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Create SLA policy' }));
    await waitFor(() => expect(saveTaskTypeSlaPolicy).toHaveBeenCalledWith('task-type-1', expect.objectContaining({ expectedVersion: null, priorityCode: 'HIGH' })));
  });

  it('lets the Admin swap the specialty that takes a TaskType, or open it to any specialty', async () => {
    vi.mocked(saveTaskTypeSpecialtyRule).mockResolvedValue({ taskTypeId: 'task-type-1', code: 'TT-11', name: 'Clean Affected Area',
      requiredSpecialtyId: 'cleaning', anySpecialty: false, specialtyIds: ['floor'], usesDefault: false, updatedAt: '2026-12-09T11:00:00Z' });
    page();
    fireEvent.click(await screen.findByRole('tab', { name: 'Task types' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Clean Affected Area' }));
    const section = screen.getByRole('region', { name: 'Eligible staff' });
    fireEvent.click(within(section).getByRole('checkbox', { name: 'Cleaner (SPC-03)' }));
    fireEvent.click(within(section).getByRole('button', { name: 'Save eligible staff' }));
    expect(within(section).getByRole('alert')).toHaveTextContent('Choose at least one specialty, or allow any specialty.');
    fireEvent.click(within(section).getByRole('checkbox', { name: 'Floor Staff (SPC-02)' }));
    fireEvent.click(within(section).getByRole('button', { name: 'Save eligible staff' }));
    await waitFor(() => expect(saveTaskTypeSpecialtyRule).toHaveBeenCalledWith('task-type-1', { anySpecialty: false, specialtyIds: ['floor'] }));
    fireEvent.click(within(section).getByRole('checkbox', { name: 'Any specialty' }));
    expect(within(section).getByRole('checkbox', { name: 'Floor Staff (SPC-02)' })).toBeDisabled();
  });

  it('still shows the catalogue specialty and explains why editing is off when the backend lacks the rules API', async () => {
    vi.mocked(listTaskTypeSpecialtyRules).mockRejectedValue(new Error('Not Found'));
    vi.mocked(listTaskTypes).mockResolvedValue([{ taskTypeId: 'task-type-1', code: 'TT-11', name: 'Clean Affected Area', description: null, requiredSpecialtyId: 'cleaning' }]);
    page();
    fireEvent.click(await screen.findByRole('tab', { name: 'Task types' }));
    expect(await screen.findByText('Eligible staff · Cleaner (SPC-03)')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Clean Affected Area' }));
    expect(screen.getByText(/Restart or redeploy the backend/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Eligible staff' })).not.toBeInTheDocument();
  });

  it('opens the Incident types tab from a catalogue link', async () => {
    render(<MemoryRouter initialEntries={['/admin/sla-policies?scope=incident']}><SlaPolicies /></MemoryRouter>);
    expect(screen.getByRole('tab', { name: 'Incident types', selected: true })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Incident types' })).toBeInTheDocument();
  });
});
