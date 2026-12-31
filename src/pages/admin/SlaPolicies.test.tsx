import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getSlaEscalation, listOperationalEventSlaPolicies, listSlaPolicies, listTaskTypeSlaPolicies, saveOperationalEventSlaPolicy, saveSlaEscalation,
  saveTaskTypeSlaPolicy, type OperationalEventSlaPolicy, type SlaPolicySummary,
} from '../../api/slaPolicies';
import { listIncidentTypes } from '../../api/monitoring';
import { listStaffSpecialties } from '../../api/accounts';
import { listAuditLogs, type AuditLogEntry } from '../../api/auditLogs';
import { listTaskTypes, listTaskTypeSpecialtyRules, saveTaskTypeSpecialtyRule } from '../../api/taskTypes';
import { saveSession } from '../../auth/session';
import SlaPolicies from './SlaPolicies';

vi.mock('../../api/slaPolicies', () => ({
  slaPriorities: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], listOperationalEventSlaPolicies: vi.fn(), saveOperationalEventSlaPolicy: vi.fn(),
  listTaskTypeSlaPolicies: vi.fn(), saveTaskTypeSlaPolicy: vi.fn(), listSlaPolicies: vi.fn(), saveSlaPolicy: vi.fn(), getSlaEscalation: vi.fn(), saveSlaEscalation: vi.fn(),
}));
vi.mock('../../api/auditLogs', () => ({ listAuditLogs: vi.fn() }));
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
  it('keeps the saved SLA version after reload fails and retries the read without another write', async () => {
    const saved = { ...crowd, policy: { ...summary, version: 4 } };
    vi.mocked(saveOperationalEventSlaPolicy).mockResolvedValueOnce(saved);
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Overcrowding SLA policy' }));
    vi.mocked(listOperationalEventSlaPolicies).mockRejectedValueOnce(new Error('Refresh unavailable')).mockResolvedValue([queue, saved]);
    fireEvent.click(screen.getByRole('button', { name: 'Save SLA' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('SLA policy saved, but the list could not be refreshed');
    expect(screen.getByText('Policy v4')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save SLA' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry refresh' }));
    await waitFor(() => expect(screen.queryByText(/SLA policy saved, but the list/)).not.toBeInTheDocument());
    expect(saveOperationalEventSlaPolicy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Save SLA' })).toBeEnabled();
  });

  it('does not describe a successful escalation write as a save failure when list refresh fails', async () => {
    vi.mocked(saveSlaEscalation).mockResolvedValue({ policyId: 'policy-1', problemDomain: 'OPERATIONAL_EVENT', version: 4,
      warningRoles: ['MANAGER'], breachRoles: ['OPERATOR', 'MANAGER'], usesDefault: false });
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Overcrowding SLA policy' }));
    fireEvent.click(await screen.findByLabelText('Approaching deadline MANAGER'));
    fireEvent.click(screen.getByLabelText('Approaching deadline OPERATOR'));
    vi.mocked(listOperationalEventSlaPolicies).mockRejectedValueOnce(new Error('Refresh unavailable'));
    fireEvent.click(screen.getByRole('button', { name: 'Save escalation' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Escalation saved, but the list could not be refreshed');
    expect(screen.getByLabelText('Approaching deadline MANAGER')).toBeChecked();
    expect(screen.getByLabelText('Approaching deadline OPERATOR')).not.toBeChecked();
    expect(saveSlaEscalation).toHaveBeenCalledTimes(1);
  });

  it('opens the requested type after loading its catalogue', async () => {
    render(<MemoryRouter initialEntries={['/admin/sla-policies?scope=event&typeId=event-1']}><SlaPolicies /></MemoryRouter>);
    expect(await screen.findByLabelText('Priority')).toBeInTheDocument();
  });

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

  it('preserves escalation edits when saving deadlines would otherwise replace its editor', async () => {
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Overcrowding SLA policy' }));
    fireEvent.click(await screen.findByLabelText('Approaching deadline MANAGER'));
    expect(screen.getByRole('button', { name: 'Save SLA' })).toBeDisabled();
    expect(screen.getByLabelText('Approaching deadline MANAGER')).toBeChecked();
    expect(screen.getByRole('button', { name: 'Cancel escalation changes' })).toHaveTextContent(/^Cancel$/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel escalation changes' }));
    expect(screen.getByRole('button', { name: 'Save SLA' })).toBeEnabled();
  });
  it('confirms closing a policy with unsaved deadline changes', async () => {
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Overcrowding SLA policy' }));
    fireEvent.change(screen.getByLabelText('Resolution target (seconds)'), { target: { value: '2400' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(await screen.findByRole('button', { name: 'Keep editing' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Resolution target (seconds)')).toHaveValue(2400);
  });

  it('converts displayed duration units back to seconds without changing backend contracts', async () => {
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Overcrowding SLA policy' }));
    fireEvent.change(screen.getByLabelText('Resolution target unit'), { target: { value: '60' } });
    expect(screen.getByLabelText('Resolution target (minutes)')).toHaveValue(30);
    fireEvent.change(screen.getByLabelText('Resolution target (minutes)'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save SLA' }));
    await waitFor(() => expect(saveOperationalEventSlaPolicy).toHaveBeenCalledWith('event-2', expect.objectContaining({ resolutionTargetSec: 1200 })));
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

  it('filters policies by type, priority and status without saving anything', async () => {
    page();
    await screen.findByRole('table');
    fireEvent.change(screen.getByRole('textbox', { name: 'Search type' }), { target: { value: 'crowd' } });
    expect(screen.queryByRole('button', { name: 'Long Queue' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Overcrowding' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter by policy status'), { target: { value: 'MISSING' } });
    expect(screen.getByText('No policies match your search or filters.')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search type' }), { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Long Queue' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter by policy status'), { target: { value: 'ALL' } });
    fireEvent.change(screen.getByLabelText('Filter by priority'), { target: { value: 'HIGH' } });
    expect(screen.getByRole('button', { name: 'Overcrowding' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Long Queue' })).not.toBeInTheDocument();
    expect(saveOperationalEventSlaPolicy).not.toHaveBeenCalled();
  });

  it('shows ten policies per page and returns to the first page when filtering', async () => {
    vi.mocked(listOperationalEventSlaPolicies).mockResolvedValue(Array.from({ length: 12 }, (_, i) => ({ ...crowd, eventTypeId: `event-${i}`, name: `Type ${String(i + 1).padStart(2, '0')}` })));
    page();
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(11);
    expect(within(table).getAllByText('Active')).toHaveLength(10);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('11–12 of 12')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Type 12' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search type' }), { target: { value: 'Type 01' } });
    expect(screen.getByRole('button', { name: 'Type 01' })).toBeInTheDocument();
    expect(screen.getByText('1–1 of 1')).toBeInTheDocument();
  });

  it('turns a policy off with the switch and saves it as disabled', async () => {
    vi.mocked(saveOperationalEventSlaPolicy).mockResolvedValue({ ...crowd, policy: { ...summary, version: 4, isEnabled: false }, issues: ['POLICY_DISABLED'] });
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Overcrowding SLA policy' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Policy enabled' }));
    expect(screen.getByRole('switch', { name: 'Policy enabled' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Save SLA' }));
    await waitFor(() => expect(saveOperationalEventSlaPolicy).toHaveBeenCalledWith('event-2', expect.objectContaining({ expectedVersion: 3, isEnabled: false })));
  });

  it('lists saved versions newest first, including the values before the first recorded change', async () => {
    const values = { isEnabled: true, priorityCode: 'HIGH', responseTargetSec: 120, resolutionTargetSec: 1800, offerTimeoutSec: 60, warningPercent: 80 };
    const entry = (auditLogId: string, action: string, before: object, after: object): AuditLogEntry => ({ auditLogId, action, createdAt: '2026-12-12T03:00:00Z', userId: 'admin',
      userName: 'Store Admin', userEmail: null, userRole: 'ADMIN', entityType: 'SLAPolicy', entityId: 'policy-1', reason: null, resultStatus: 'SUCCESS', ipAddress: null,
      oldValuesJson: JSON.stringify(before), newValuesJson: JSON.stringify(after) });
    vi.mocked(listAuditLogs).mockResolvedValue({ totalCount: 2, page: 1, pageSize: 100, generatedAt: '', timeZone: '', items: [
      entry('b', 'UPDATE_SLA_ESCALATION', { ...values, version: 2 }, { ...values, version: 3, warningRoles: ['MANAGER'], breachRoles: ['OPERATOR', 'MANAGER'] }),
      entry('a', 'UPDATE_SLA_POLICY', { ...values, version: 1, responseTargetSec: 300 }, { ...values, version: 2 }),
    ] });
    page();
    expect(screen.queryByRole('button', { name: 'Version history of Long Queue SLA policy' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Version history of Overcrowding SLA policy' }));
    const table = await screen.findByRole('table', { name: 'Overcrowding version history' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map(row => within(row).getByText(/^v\d$/).textContent)).toEqual(['v3', 'v2', 'v1']);
    expect(rows[0]).toHaveTextContent('Current');
    expect(rows[0]).toHaveTextContent('Escalation: warning → Manager, breach → Operator + Manager');
    expect(within(rows[1]).getByTitle('Was 5 min')).toHaveTextContent('2 min');
    expect(rows[2]).toHaveTextContent('5 min');
    expect(listAuditLogs).toHaveBeenCalledWith(expect.objectContaining({ entityType: 'SLAPolicy', entityId: 'policy-1' }), expect.any(AbortSignal));
  });

  it('shows the current version when earlier ones were never recorded', async () => {
    vi.mocked(listAuditLogs).mockResolvedValue({ totalCount: 0, page: 1, pageSize: 100, generatedAt: '', timeZone: '', items: [] });
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Version history of Overcrowding SLA policy' }));
    expect(await screen.findByText('Current version. Earlier versions were not recorded.')).toBeInTheDocument();
    expect(screen.getByText('v3')).toBeInTheDocument();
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
    expect(screen.getByText('Create the policy first to configure approaching-deadline and overdue recipients.')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Priority')).getAllByRole('option').map(option => option.textContent)).toEqual(['Low', 'Medium', 'High', 'Critical']);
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
    expect(screen.getByRole('button', { name: 'Save SLA' })).toBeInTheDocument();
    fireEvent.click(await screen.findByLabelText('Approaching deadline OPERATOR'));
    expect(screen.queryByText(/Using the default/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save escalation' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose at least one role');
    fireEvent.click(screen.getByLabelText('Approaching deadline MANAGER'));
    fireEvent.click(screen.getByRole('button', { name: 'Save escalation' }));
    await waitFor(() => expect(saveSlaEscalation).toHaveBeenCalledWith('policy-1', { expectedVersion: 3, warningRoles: ['MANAGER'], breachRoles: ['OPERATOR', 'MANAGER'] }));
    expect(await screen.findByText('Escalation saved.')).toBeInTheDocument();
  });

  it('configures TaskType SLA for StaffReport and manual Tasks', async () => {
    vi.mocked(saveTaskTypeSlaPolicy).mockResolvedValue({ taskTypeId: 'task-type-1', code: 'TT-11', name: 'Clean Affected Area', sourceCategory: 'Cleanliness Problems', policy: summary, issues: [] });
    page();
    fireEvent.click(await screen.findByRole('tab', { name: 'Task types' }));
    expect(await screen.findByText('Eligible staff · Cleaner')).toBeInTheDocument();
    expect(screen.queryByText(/SPC-/)).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Clean Affected Area' }));
    expect(screen.getByLabelText('Specialty')).toHaveDisplayValue('Cleaner');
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
    fireEvent.change(within(section).getByRole('combobox'), { target: { value: 'floor' } });
    fireEvent.click(within(section).getByRole('button', { name: 'Save eligible staff' }));
    await waitFor(() => expect(saveTaskTypeSpecialtyRule).toHaveBeenCalledWith('task-type-1', { anySpecialty: false, specialtyIds: ['floor'] }));
    await waitFor(() => expect(within(section).getByRole('combobox')).toBeEnabled());
    fireEvent.change(within(section).getByRole('combobox'), { target: { value: '' } });
    fireEvent.click(within(section).getByRole('button', { name: 'Save eligible staff' }));
    await waitFor(() => expect(saveTaskTypeSpecialtyRule).toHaveBeenLastCalledWith('task-type-1', { anySpecialty: true, specialtyIds: [] }));
  });

  it('still shows the catalogue specialty and explains why editing is off when the backend lacks the rules API', async () => {
    vi.mocked(listTaskTypeSpecialtyRules).mockRejectedValue(new Error('Not Found'));
    vi.mocked(listTaskTypes).mockResolvedValue([{ taskTypeId: 'task-type-1', code: 'TT-11', name: 'Clean Affected Area', description: null, status: 'ACTIVE', requiredSpecialtyId: 'cleaning' }]);
    page();
    fireEvent.click(await screen.findByRole('tab', { name: 'Task types' }));
    expect(await screen.findByText('Eligible staff · Cleaner')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Clean Affected Area' }));
    expect(screen.getByText(/Staff eligibility settings are currently unavailable/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Eligible staff' })).not.toBeInTheDocument();
  });

  it('opens the Incident types tab from a catalogue link', async () => {
    render(<MemoryRouter initialEntries={['/admin/sla-policies?scope=incident']}><SlaPolicies /></MemoryRouter>);
    expect(screen.getByRole('tab', { name: 'Incident types', selected: true })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Incident types' })).toBeInTheDocument();
  });
});
