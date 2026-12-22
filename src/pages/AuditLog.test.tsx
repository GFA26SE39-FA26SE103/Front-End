import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAuditLogFacets, listAuditLogs, type AuditLogEntry } from '../api/auditLogs';
import { saveSession } from '../auth/session';
import AuditLog from './AuditLog';

vi.mock('../api/auditLogs', () => ({ listAuditLogs: vi.fn(), getAuditLogFacets: vi.fn() }));

const dismissed: AuditLogEntry = {
  auditLogId: 'a1', createdAt: '2026-11-12T03:15:00Z', userId: 'u1', userName: 'Huy', userEmail: 'huy@test', userRole: 'OPERATOR',
  action: 'DISMISS_INCIDENT', entityType: 'Incident', entityId: 'b6f0c9a2-0000-0000-0000-000000000000', reason: 'Duplicate report', resultStatus: 'SUCCESS',
  ipAddress: null, oldValuesJson: '{"status":"IN_PROGRESS","closedAt":null}', newValuesJson: '{"status":"DISMISSED","closedAt":"2026-11-12T03:15:00Z"}',
};
const setting: AuditLogEntry = { ...dismissed, auditLogId: 'a2', userName: 'Admin', userRole: 'ADMIN', action: 'UPDATE_NOTIFICATION_SETTINGS', entityType: 'SystemSetting',
  entityId: null, reason: null, oldValuesJson: '{"push_enabled":false}', newValuesJson: '{"push_enabled":true}' };

describe('Audit log inspector', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveSession({ accessToken: 't', expiresAt: '2099-01-01T00:00:00Z', user: { userId: 'admin', email: 'a@test', fullName: 'Admin', roleId: 'r', role: 'ADMIN', status: 'ACTIVE' } }, false);
    vi.mocked(getAuditLogFacets).mockResolvedValue({ actions: ['DISMISS_INCIDENT', 'UPDATE_NOTIFICATION_SETTINGS'], entityTypes: ['Incident', 'SystemSetting'], results: ['SUCCESS'],
      actors: [{ userId: 'u1', fullName: 'Huy', role: 'OPERATOR' }] });
    vi.mocked(listAuditLogs).mockResolvedValue({ items: [dismissed, setting], totalCount: 2, page: 1, pageSize: 50, generatedAt: '2026-11-12T04:00:00Z', timeZone: 'Asia/Ho_Chi_Minh' });
  });

  it('keeps audit results usable when filter options fail and retries facets separately', async () => {
    vi.mocked(getAuditLogFacets).mockRejectedValueOnce(new Error('Unavailable'));
    render(<MemoryRouter><AuditLog /></MemoryRouter>);
    expect(await screen.findByLabelText('Event details')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Retry filters' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry filters' }));
    await waitFor(() => expect(getAuditLogFacets).toHaveBeenCalledTimes(2));
    expect(listAuditLogs).toHaveBeenCalledTimes(1);
  });
  it('applies typed search only when Search is pressed', async () => {
    render(<MemoryRouter><AuditLog /></MemoryRouter>);
    await screen.findByLabelText('Event details');
    fireEvent.change(screen.getByPlaceholderText(/Search action/), { target: { value: 'duplicate' } });
    expect(listAuditLogs).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(listAuditLogs).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'duplicate', page: 1 }), expect.any(AbortSignal)));
  });
  it('copies the exact recorded snapshot without replacing technical keys or values', async () => {
    const user=userEvent.setup();
    const write=vi.spyOn(navigator.clipboard,'writeText').mockResolvedValue();
    render(<MemoryRouter><AuditLog /></MemoryRouter>);
    const details=within(await screen.findByLabelText('Event details'));
    await user.click(details.getByText('Technical details'));
    await user.click(details.getByText('Raw before JSON'));
    expect(details.getByText(dismissed.oldValuesJson!)).toBeInTheDocument();
    await user.click(details.getByRole('button', { name: 'Copy raw before JSON' }));
    expect(write).toHaveBeenCalledWith(dismissed.oldValuesJson);
    expect(await details.findByText('Copied')).toBeInTheDocument();
  });

  it('shows real backend entries with the recorded before/after change', async () => {
    render(<MemoryRouter><AuditLog /></MemoryRouter>);
    const details = await screen.findByLabelText('Event details');
    expect(within(details).getByText('Incident dismissed')).toBeInTheDocument();
    expect(within(details).getByText('Incident · #B6F0C9A2')).toBeVisible();
    expect(within(details).getByText('Duplicate report')).toBeInTheDocument();
    expect(within(details).getByText('In progress')).toBeInTheDocument();
    expect(within(details).getByText('Dismissed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('row', { name: /Notification settings changed/ }));
    expect(within(screen.getByLabelText('Event details')).getByText('Push notifications')).toBeInTheDocument();
    expect(listAuditLogs).toHaveBeenCalledWith(expect.objectContaining({ page: 1, pageSize: 50, from: expect.any(String), to: expect.any(String) }), expect.any(AbortSignal));
    expect(screen.queryByText('Operator Linh')).not.toBeInTheDocument();
  });

  it('distinguishes a decision from an export and omits unchanged reviewer IDs', async () => {
    vi.mocked(listAuditLogs).mockResolvedValueOnce({ items: [
      { ...dismissed, action: 'RECOMMENDATION_DECISION', entityType: 'Recommendation',
        oldValuesJson: '{"status":"DEFERRED","reviewedByUserId":"u1"}',
        newValuesJson: '{"status":"DISMISSED","reviewedByUserId":"u1","entityName":"Check queue","zoneName":"Snack Aisle"}' },
      { ...setting, action: 'EXPORT_ANALYTICS_REPORT', entityType: 'AnalyticsReport', oldValuesJson: null,
        newValuesJson: '{"zoneId":null,"format":"pdf","generatedAt":"2026-12-11T08:24:24.0026713Z"}' },
    ], totalCount: 2, page: 1, pageSize: 50, generatedAt: dismissed.createdAt, timeZone: 'Asia/Ho_Chi_Minh' });
    render(<MemoryRouter><AuditLog /></MemoryRouter>);
    const details = within(await screen.findByLabelText('Event details'));
    expect(details.getByText('Review later')).toBeVisible();
    expect(details.getByText('Not accepted')).toBeVisible();
    expect(details.getByText(/Check queue · Snack Aisle · #B6F0C9A2/)).toBeVisible();
    expect(details.queryByText('Reviewer')).toBeNull();
    fireEvent.click(screen.getByRole('row', { name: /Analytics report exported/ }));
    const report = within(screen.getByLabelText('Event details'));
    expect(report.getByText('All zones')).toBeVisible();
    expect(report.getByText('PDF')).toBeVisible();
    expect(report.getByText(/15:24:24.002/)).toBeVisible();
  });

  it('exports the selected event separately from the current page', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL() { return 'blob:test'; }
      static revokeObjectURL() {}
    });
    try {
      render(<MemoryRouter><AuditLog /></MemoryRouter>);
      fireEvent.click(await screen.findByRole('row', { name: /Notification settings changed/ }));
      for (const label of [/Selected event/, /Current page/]) {
        fireEvent.click(screen.getByText('Export'));
        fireEvent.click(screen.getByRole('button', { name: label }));
      }
      expect(click.mock.contexts.map(link => (link as HTMLAnchorElement).download)).toEqual(['audit-a2.json', 'audit-logs-page-1.csv']);
    } finally {
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('sends filters to the server and resets to the first page', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><AuditLog /></MemoryRouter>);
    await screen.findByLabelText('Event details');
    await user.selectOptions(screen.getByLabelText('Action'), 'DISMISS_INCIDENT');
    await user.selectOptions(screen.getByLabelText('Actor'), 'u1');
    await user.selectOptions(screen.getByLabelText('Period'), 'all');
    await user.type(screen.getByPlaceholderText(/Search action/), 'duplicate{Enter}');
    await waitFor(() => expect(listAuditLogs).toHaveBeenLastCalledWith({ action: 'DISMISS_INCIDENT', userId: 'u1', search: 'duplicate', page: 1, pageSize: 50,
      entityType: undefined, result: undefined }, expect.any(AbortSignal)));
  });

  it('shows a load failure instead of mock or empty data', async () => {
    vi.mocked(listAuditLogs).mockRejectedValue(new Error('Audit log data is temporarily unavailable. Retry later.'));
    render(<MemoryRouter><AuditLog /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('temporarily unavailable');
    expect(screen.queryByText('No audit events match these filters.')).not.toBeInTheDocument();
  });
});
