import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../../auth/session';
import { mockNativeDialogs } from '../../test/dialog';
import type { OperationalEvent } from '../../api/operationalEvents';
import OperationalEvents, { OperationalEventDetail } from './OperationalEvents';
mockNativeDialogs();

const event: OperationalEvent = { eventId: 'event-1', sourceCode: 'EVT-12345678', eventTypeId: 'type-1', eventTypeCode: 'LONG_QUEUE', eventTypeName: 'Long queue', zoneId: 'zone-1', zoneName: 'Checkout', cameraId: 'cam-1', cameraCode: 'CAM-01', cameraName: 'Checkout camera', priority: 'WARNING', status: 'CLEARED', metricValue: 4, measurementType: 'QUEUE_LENGTH', detectedAt: '2026-11-03T03:00:00Z', lastObservedAt: '2026-11-03T03:05:00Z', clearedAt: '2026-11-03T03:05:00Z', updatedAt: '2026-11-03T03:05:00Z', taskCount: 1 };
let calls: URL[]; let fail: boolean;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
beforeEach(() => {
  calls = []; fail = false;
  saveSession({ accessToken: 'operator-token', expiresAt: '2099-01-01T00:00:00Z', user: { userId: 'operator', roleId: 'op', role: 'OPERATOR', fullName: 'Operator', email: 'operator@example.test', status: 'ACTIVE' } }, true);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const url = new URL(String(input)); calls.push(url);
    if (url.pathname.endsWith('/zones')) return json([{ zoneId: 'zone-1', name: 'Checkout', status: 'INACTIVE' }]);
    if (fail) return json({ detail: 'Operational event data is temporarily unavailable.' }, 503);
    if (url.pathname.endsWith('/event-1')) return json({ event, tasks: [{ taskId: 'task-1', title: 'Assist queue', status: 'IN_PROGRESS', priority: 'WARNING', assigneeName: 'Staff A', createdAt: event.detectedAt }], hasMoreTasks: false });
    return json({ items: [event], totalCount: 21, page: Number(url.searchParams.get('page') || 1), pageSize: 20, generatedAt: event.updatedAt, timeZone: 'Asia/Ho_Chi_Minh' });
  });
});
function show(path = '/operator/events', workspace: 'operator' | 'manager' = 'operator') {
  return render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path={`/${workspace}/events`} element={<OperationalEvents workspace={workspace} />} />
    <Route path={`/${workspace}/events/:eventId`} element={<OperationalEventDetail workspace={workspace} />} />
  </Routes></MemoryRouter>);
}
describe('Operational Event history', () => {
  it.each(['operator', 'manager'] as const)('loads protected evidence for %s and releases the image when closed', async workspace => {
    URL.createObjectURL = vi.fn(() => 'blob:event-evidence');
    URL.revokeObjectURL = vi.fn();
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = new URL(String(input)); calls.push(url);
      if (url.pathname.endsWith('/evidence/WARNING')) {
        expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer operator-token');
        return new Response('jpeg', { headers: { 'Content-Type': 'image/jpeg' } });
      }
      return json({ event, tasks: [], hasMoreTasks: false, evidence: [{ priority: 'WARNING', cameraId: event.cameraId, capturedAt: event.detectedAt }] });
    });
    if (workspace === 'manager') saveSession({ accessToken: 'operator-token', expiresAt: '2099-01-01T00:00:00Z', user: { userId: 'manager', roleId: 'manager', role: 'MANAGER', fullName: 'Manager', email: 'manager@example.test', status: 'ACTIVE' } }, true);
    show(`/${workspace}/events/event-1`, workspace);
    fireEvent.click(await screen.findByRole('button', { name: 'View evidence' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('img', { name: 'Long queue detection frame' })).toHaveAttribute('src', 'blob:event-evidence');
    fireEvent.click(within(dialog).getByRole('button', { name: /^Close$/ }));
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:event-evidence'));
  });

  it('keeps the event visible when evidence cannot be retrieved', async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async input => String(input).includes('/evidence/')
      ? json({ detail: 'Not found' }, 404)
      : json({ event, tasks: [], hasMoreTasks: false, evidence: [{ priority: 'CRITICAL', cameraId: event.cameraId, capturedAt: event.detectedAt }] }));
    show('/operator/events/event-1');
    fireEvent.click(await screen.findByRole('button', { name: 'View evidence' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Evidence unavailable');
    expect(screen.getByRole('button', { name: 'Retry evidence' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Long queue' })).toBeInTheDocument();
  });

  it('keeps Manager event history focused on events without live recommendation generation', async () => {
    show('/manager/events?status=ACTIVE&page=2', 'manager');
    await screen.findByRole('table', { name: 'Operational event history' });
    expect(screen.queryByText(/^(Event history|Updated )/)).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Zone' })).toBeVisible();
    expect(screen.queryByText(event.sourceCode)).not.toBeInTheDocument();
    expect(screen.queryByText(event.cameraCode)).not.toBeInTheDocument();
    expect(screen.getByText('Page 2 of 2')).toBeVisible();
    expect(screen.getByRole('link', { name: 'View details for Long queue' })).toHaveAttribute('href', expect.stringMatching(/^\/manager\/events\/event-1/));
    expect(screen.queryByRole('columnheader', { name: 'Linked tasks' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /AI recommendation/ })).not.toBeInTheDocument();
    expect(calls.every(call => !call.pathname.includes('/recommendations'))).toBe(true);
  });

  it('defaults Operator to Active with all priorities, dates and zones and opens the linked task', async () => {
    show();
    expect(await screen.findByRole('link', { name: 'View details for Long queue' })).toBeInTheDocument();
    expect(screen.queryByText(/^(Event history|Updated )/)).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Zone' })).toBeVisible();
    expect(screen.queryByText(event.sourceCode)).not.toBeInTheDocument();
    expect(screen.queryByText(event.cameraCode)).not.toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeVisible();
    expect(screen.getByLabelText('Event status')).toHaveValue('ACTIVE');
    expect(screen.getByLabelText('Event priority')).toHaveValue('ALL');
    expect(screen.getByLabelText('Detected from')).toHaveValue('');
    expect(within(screen.getByRole('row', { name: /Long queue/ })).getByText('Cleared')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'View details for Long queue' }));
    expect(await screen.findByRole('link', { name: 'Assist queue' })).toHaveAttribute('href', '/operator/tasks/task-1');
  });
  it('shows that an open event with a zero last reading still requires observed recovery', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(json({
      event: { ...event, status: 'ACTIVE', clearedAt: null, metricValue: 0 }, tasks: [], hasMoreTasks: false,
    }));
    show('/operator/events/event-1');

    expect(await screen.findByText('Active')).toBeInTheDocument();
    expect(screen.queryByText('Cleared', { selector: 'span' })).not.toBeInTheDocument();
  });
  it('shows the last zone count in plain language', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({
      event: { ...event, measurementType: 'PEOPLE_COUNT', metricValue: 1 }, tasks: [], hasMoreTasks: false,
    }));
    show('/operator/events/event-1');
    expect(await screen.findByText('1 person')).toBeVisible();
    expect(screen.getByText('Last zone count')).toBeVisible();
  });
  it('shows checkout queue units and prioritises linked tasks before evidence', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(json({
      event: { ...event, measurementType: 'CHECKOUT_QUEUE_LENGTH' },
      tasks: [{ taskId: 'task-1', title: 'Assist queue', status: 'IN_PROGRESS', assigneeName: 'Staff A', createdAt: event.detectedAt }],
      hasMoreTasks: false,
    }));
    show('/operator/events/event-1');
    expect(await screen.findByText('Last queue count')).toBeVisible();
    expect(screen.getByText('4 people')).toBeVisible();
    expect(screen.getByText('Event cleared · Task handling ongoing')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open task' })).toHaveAttribute('href', '/operator/tasks/task-1');
    expect(screen.getByRole('link', { name: /Open monitoring/ })).toHaveAttribute('href', '/operator/cameras/cam-1');
    const headings = screen.getAllByRole('heading').map(item => item.textContent);
    expect(headings.indexOf('Linked tasks · 1')).toBeLessThan(headings.indexOf('Detection evidence'));
    expect(headings.indexOf('Detection evidence')).toBeLessThan(headings.indexOf('Timeline'));
  });
  it('retains the last list with a stale warning when a background refresh fails', async () => {
    vi.useFakeTimers();
    try {
      show();
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByRole('table')).toBeInTheDocument();
      fail = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(screen.getByRole('alert')).toHaveTextContent('Showing the last successful result');
      expect(screen.getByRole('table')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Retry events' })).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });
  it('keeps explicit All statuses selected after applying filters', async () => {
    show('/operator/events?status=ALL');
    await screen.findByRole('table');
    expect(screen.getByLabelText('Event status')).toHaveValue('ALL');
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => expect(calls.at(-1)?.searchParams.get('status')).toBe('ALL'));
  });
  it('limits the Operator end date to the last day of 2030', async () => {
    show();
    await screen.findByRole('table');
    const to = screen.getByLabelText('Detected to');
    fireEvent.change(to, { target: { value: '2031-01-01' } });
    expect(to).toBeInvalid();
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(calls.some(url => url.searchParams.has('to'))).toBe(false);
    fireEvent.change(to, { target: { value: '2030-12-31' } });
    expect(to).toBeValid();
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => expect(calls.some(url => url.searchParams.get('to') === '2030-12-31')).toBe(true));
  });

  it('applies combined server filters, paginates them and clears to All history', async () => {
    show(); await screen.findByRole('link', { name: 'View details for Long queue' });
    fireEvent.change(screen.getByLabelText('Event status'), { target: { value: 'ACTIVE' } });
    fireEvent.change(screen.getByLabelText('Event priority'), { target: { value: 'CRITICAL' } });
    fireEvent.change(screen.getByLabelText('Event zone'), { target: { value: 'zone-1' } });
    fireEvent.change(screen.getByLabelText('Detected from'), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText('Detected to'), { target: { value: '2026-11-06' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() => expect(calls.at(-1)?.searchParams.get('priority')).toBe('CRITICAL'));
    expect(calls.at(-1)?.searchParams.get('zoneId')).toBe('zone-1');
    await screen.findByRole('link', { name: 'View details for Long queue' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(calls.at(-1)?.searchParams.get('page')).toBe('2'));
    expect(calls.at(-1)?.searchParams.get('from')).toBe('2026-11-01');
    await screen.findByRole('link', { name: 'View details for Long queue' });
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(calls.at(-1)?.searchParams.get('status')).toBe('ALL'));
    expect(calls.at(-1)?.searchParams.has('from')).toBe(false);
    expect(calls.at(-1)?.searchParams.has('zoneId')).toBe(false);
  });
  it('restores analytics deep-link dates and gives Manager read-only linked tasks', async () => {
    show('/manager/events?from=2026-11-01&to=2026-11-06&zoneId=zone-1', 'manager');
    await screen.findByRole('link', { name: 'View details for Long queue' });
    expect(screen.getByLabelText('Detected from')).toHaveValue('2026-11-01');
    fireEvent.click(screen.getByRole('link', { name: 'View details for Long queue' }));
    await screen.findByText('Assist queue');
    expect(screen.getByRole('link', { name: 'Assist queue' })).toHaveAttribute('href', '/manager/tasks/task-1');
    expect(screen.getByRole('link', { name: /Back to events/ })).toHaveAttribute('href', '/manager/events?from=2026-11-01&to=2026-11-06&zoneId=zone-1');
  });
  it('applies Manager filters at once, waits for a complete date and rejects reversed dates', async () => {
    show('/manager/events', 'manager'); await screen.findByRole('link', { name: 'View details for Long queue' });
    expect(screen.queryByRole('button', { name: 'Apply filters' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Event priority'), { target: { value: 'CRITICAL' } });
    await waitFor(() => expect(calls.at(-1)?.searchParams.get('priority')).toBe('CRITICAL'));
    const count = calls.length;
    fireEvent.change(screen.getByLabelText('Detected from'), { target: { value: '0202-11-06' } });
    expect(calls).toHaveLength(count);
    fireEvent.change(screen.getByLabelText('Detected from'), { target: { value: '2026-11-06' } });
    await waitFor(() => expect(calls.at(-1)?.searchParams.get('from')).toBe('2026-11-06'));
    fireEvent.change(screen.getByLabelText('Detected to'), { target: { value: '2026-11-01' } });
    expect(screen.getByRole('alert')).toHaveTextContent('From must be on or before To.');
    expect(calls.at(-1)?.searchParams.has('to')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(screen.getByLabelText('Event priority')).toHaveValue('ALL'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('does not show a stale table as a successful empty list when loading fails and retries', async () => {
    show(); await screen.findByRole('link', { name: 'View details for Long queue' }); fail = true;
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    await screen.findByRole('alert');
    expect(screen.queryByRole('table', { name: 'Operational event history' })).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry events' }));
    await screen.findByRole('link', { name: 'View details for Long queue' });
  });
  it('rejects reversed dates before calling the API', async () => {
    show(); await screen.findByRole('link', { name: 'View details for Long queue' });
    const count = calls.length;
    fireEvent.change(screen.getByLabelText('Detected from'), { target: { value: '2026-11-06' } });
    fireEvent.change(screen.getByLabelText('Detected to'), { target: { value: '2026-11-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(within(screen.getByRole('alert')).getByText('From must be on or before To.')).toBeInTheDocument();
    expect(calls).toHaveLength(count);
  });
});
