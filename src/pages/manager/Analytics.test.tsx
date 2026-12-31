import { trafficText } from './useCustomerTraffic';
import * as realtime from '../../realtime/operations';
import Heatmap from './ActivityHeatmap';
import { AnalyticsZones } from './AnalyticsZones';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../../auth/session';
import type { AnalyticsPeriod, AnalyticsSummary } from '../../api/analytics';
import Analytics from './Analytics';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const summary = (): AnalyticsSummary => ({
  events: { total: 12, active: 2, cleared: 10, latestCritical: 3, clearTime: { samples: 10, averageSeconds: 180 } },
  incidents: { recorded: 4, total: 3, open: 1, closed: 2, dismissed: 1, resolutionTime: { samples: 2, averageSeconds: 1200 } },
  tasks: {
    total: 8, byStatus: { OFFERED: 1, ACCEPTED: 1, IN_PROGRESS: 1, SUBMITTED: 1, VERIFIED: 3, CANCELLED: 1 },
    responseTime: { samples: 6, averageSeconds: 45 }, completionTime: { samples: 3, averageSeconds: 600 },
    responseSla: { evaluated: 6, met: 5, breached: 1, pending: 0, unavailable: 1, metPercent: 100 * 5 / 6 },
    resolutionSla: { evaluated: 3, met: 3, breached: 0, pending: 3, unavailable: 1, metPercent: 100 },
  },
});
/** Same zone with no records, to check sorting. */
const quiet = (): AnalyticsSummary => { const value = summary(); value.incidents.total = 0; value.tasks.responseSla.metPercent = null; return value; };
const period: AnalyticsPeriod = { from: '2026-10-31', to: '2026-11-06', timeZone: 'Asia/Ho_Chi_Minh',
  fromUtc: '2026-10-30T17:00:00Z', toUtcExclusive: '2026-11-06T17:00:00Z', generatedAt: '2026-11-06T07:00:00Z', zoneId: null };
let empty = false;
let extra: object[] = [];
let fail: string;
let stats: AnalyticsSummary;
let calls: { url: URL; headers: Headers; signal: AbortSignal | null | undefined }[];
let trafficCalls: URL[];
let downloaded: { url: string; name: string }[];

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  empty = false;
  extra = [];
  fail = '';
  stats = summary();
  calls = [];
  trafficCalls = [];
  downloaded = [];
  vi.stubGlobal('URL', class extends globalThis.URL {
    static createObjectURL = vi.fn(() => 'blob:analytics-report');
    static revokeObjectURL = vi.fn();
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloaded.push({ url: this.href, name: this.download });
  });
  saveSession({ accessToken: 'manager-token', expiresAt: '2099-01-01T00:00:00Z', user: { userId: 'manager', email: 'manager@test.example', fullName: 'Manager', roleId: 'mgr', role: 'MANAGER', status: 'ACTIVE' } }, true);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/traffic')) {
      trafficCalls.push(url);
      if (fail === '/traffic') return json({ detail: 'Customer data is temporarily unavailable.' }, 503);
      const live = url.searchParams.get('source') === 'LIVE';
      const none = { observedSeconds: 0, averagePeople: null, averageQueue: null, longestWaitSeconds: null, density: null };
      const busy = { observedSeconds: 3600, averagePeople: live ? 8.4 : 5, averageQueue: live ? 2 : null, longestWaitSeconds: live ? 270 : null, density: live ? 0.84 : null,
        ...(live && { averageWaitSeconds: 90, finishedWaits: 4, leftQueue: 2, lostByCamera: 1 }) };
      const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, figures: empty ? none : hour === 18 ? busy : hour === 9 ? { observedSeconds: 60, averagePeople: 0, averageQueue: 0, longestWaitSeconds: 0, density: 0 } : none }));
      return json({ period, source: url.searchParams.get('source'), summary: empty ? none : busy, busiestHour: empty ? null : 18, hours,
        zones: [{ zoneId: 'checkout', zoneName: 'Checkout', figures: empty ? none : busy, busiestHour: empty ? null : 18, hours }, { zoneId: 'aisle', zoneName: 'Aisle', figures: none, busiestHour: null, hours: hours.map(({ hour }) => ({ hour, figures: none })) }] });
    }
    if (url.pathname.endsWith('/staff')) {
      if (fail === '/staff') return json({ detail: 'Staff data is temporarily unavailable.' }, 503);
      return json({ period, staff: empty ? [] : [
        { staffUserId: 'a', name: 'Cashier A', specialty: 'Cashier', completedTasks: 3, onTimePercent: 66.7, responseTime: { samples: 3, averageSeconds: 45 } },
        { staffUserId: 'b', name: 'Floor Staff B', specialty: null, completedTasks: 0, onTimePercent: null, responseTime: { samples: 1, averageSeconds: 90 } },
      ] });
    }
    calls.push({ url, headers: new Headers(init?.headers), signal: init?.signal });
    if (fail && url.pathname.endsWith(fail)) return json({ detail: 'Analytics data is temporarily unavailable. Retry later.', code: 'ANALYTICS_UNAVAILABLE' }, 503);
    const metadata = { ...period, from: url.searchParams.get('from') || period.from, to: url.searchParams.get('to') || period.to, zoneId: url.searchParams.get('zoneId') };
    if (url.pathname.endsWith('/floors/f/map')) return new Response(new Blob(['map'], {type:'image/png'}));
    if (url.pathname.endsWith('/records')) return json({ counts:{Queue:3}, records:[{id:'e1',isEvent:true,typeName:'Queue',recordedAt:period.generatedAt}] });
    const preset = url.searchParams.get('preset');
    if (preset) metadata.from = preset === 'Day' ? period.to : '2026-11-01';
    if (url.pathname.endsWith('/heatmap')) return json({ period:metadata,
      zones: [...(extra.length ? [{ zoneId: 'entrance', name: 'Entrance', floorId: 'f', floor: 'First', polygon: '' }] : []), { zoneId: 'checkout', name: 'Checkout', floorId: 'f', floor: 'First', polygon: '[{"X":0,"Y":0},{"X":1,"Y":0},{"X":0.5,"Y":1}]' }],
      cells: empty ? [] : [{ zoneId: 'checkout', date: '2026-11-02', weekday: 0, hour: 18, events: 3, incidents: 1 }, ...extra],
    });
    if (url.pathname.endsWith('/overview')) return json({ period: metadata, summary: stats });
    if (url.pathname.endsWith('/trends')) return json({ period: metadata, days: [{ date: metadata.from, summary: stats }] });
    if (url.pathname.endsWith('/zones')) return json({ period: metadata, zones: [
      { zoneId: 'old-zone', zoneName: 'Old zone (inactive)', summary: quiet() },
      { zoneId: 'checkout', zoneName: 'Checkout', summary: stats },
    ].filter(zone => !metadata.zoneId || zone.zoneId === metadata.zoneId) });
    if (url.pathname.endsWith('/export')) return new Response('report', { headers: { 'Content-Type': 'application/octet-stream' } });
    return json({}, 404);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function show() { return render(<MemoryRouter><Analytics /></MemoryRouter>); }
const viewBy = (name: string) => fireEvent.click(within(screen.getByRole('group', { name: 'View by' })).getByText(name));
function choosePeriod(value: string) { fireEvent.change(screen.getByLabelText('Period'), { target: { value } }); }
function chooseDates(from: string, to: string) {
  choosePeriod('custom');
  fireEvent.change(screen.getByLabelText('From'), { target: { value: from } });
  fireEvent.change(screen.getByLabelText('To'), { target: { value: to } });
}

describe('Manager analytics', () => {
  it('shows whole people without turning a small average into zero', () => {
    expect([0, 0.3, 0.5, 6.4, 6.96, 10.5].map(value => trafficText(value, 'averagePeople'))).toEqual(['0', 'Under 1', '1', '6', '7', '11']);
    expect(trafficText(2.4, 'averageQueue')).toBe('2.4');
    expect(trafficText(null, 'averagePeople')).toBe('—');
  });

  it('lists staff by name with missing rates as a dash', async () => {
    show();
    const table = await screen.findByRole('table', { name: 'Staff performance' });
    expect(within(table).getAllByRole('row').slice(1).map(row => row.textContent)).toEqual(['Cashier ACashier366.7%45 sec', 'Floor Staff B—0—1.5 min']);
  });

  it('keeps the other figures when staff data fails and retries it alone', async () => {
    fail = '/staff';
    show();
    expect(await screen.findByText('Staff data is temporarily unavailable.')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Zones' })).toBeInTheDocument();
    fail = '';
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('table', { name: 'Staff performance' })).toBeInTheDocument();
  });

  it('switches the heatmap to measured customers and queues without showing gaps as zero', async () => {
    render(<MemoryRouter><Heatmap /></MemoryRouter>);
    await screen.findByLabelText('Checkout · 18:00–19:00 · 4 issues');
    expect(trafficCalls).toHaveLength(0);
    viewBy('Day');
    fireEvent.click(screen.getByRole('button', { name: 'Customers' }));
    expect(await screen.findByLabelText('Checkout · 18:00–19:00 · 8 people on average')).toBeInTheDocument();
    expect(trafficCalls[0].searchParams.get('from')).toBe(period.from);
    expect(screen.getByLabelText('Checkout · 09:00–10:00 · 0 people on average')).toBeInTheDocument();
    expect(screen.getByLabelText('Checkout · 10:00–11:00 · No data')).toBeInTheDocument();
    const busy = screen.getByLabelText('Checkout · 18:00–19:00 · 8 people on average');
    expect(busy).toBeEmptyDOMElement();
    fireEvent.mouseOver(busy);
    expect(screen.getByText('18:00–19:00 · 8 people on average')).toBeInTheDocument();
    fireEvent.mouseLeave(busy.closest('[class*=matrix]')!);
    expect(screen.queryByText('18:00–19:00 · 8 people on average')).toBeNull();
    expect(within(screen.getByRole('group', { name: 'View by' })).queryByText('Day')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Queue' }));
    expect(screen.getByLabelText('Checkout · 18:00–19:00 · 2.0 waiting on average')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Wait' }));
    expect(screen.getByLabelText('Checkout · 18:00–19:00 · 4.5 min longest wait')).toBeInTheDocument();
    expect(screen.getByLabelText('Checkout · 10:00–11:00 · No data')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Density' }));
    expect(screen.getByLabelText('Checkout · 18:00–19:00 · 0.84 people/m²')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Queue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Floor map' }));
    expect(screen.getByTitle('Checkout · 2.0 waiting on average')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Hour'), { target: { value: '10' } });
    expect(screen.getByTitle('Checkout · No data')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'RECORDED' } });
    expect(await screen.findByText('No data')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Density' }));
    expect(screen.getByText('No zone area entered')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Issues' }));
    expect(screen.getByLabelText('Issue type')).toBeInTheDocument();
  });

  it('shows opening hours, widens them for earlier issues and puts the busiest zone first', async () => {
    extra = [{ zoneId: 'entrance', date: '2026-11-03', weekday: 1, hour: 6, events: 1, incidents: 0 }];
    render(<MemoryRouter><Heatmap /></MemoryRouter>);
    const busiest = await screen.findByLabelText('Checkout · 06:00–07:00 · 0 issues');
    expect(busiest.compareDocumentPosition(screen.getByLabelText('Entrance · 06:00–07:00 · 1 issue'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByLabelText(/05:00–06:00/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Issue type'), { target: { value: 'INCIDENTS' } });
    expect(screen.queryByLabelText(/07:00–08:00/)).toBeNull();
  });

  it('folds zones without issues and shows them on request', async () => {
    extra = [{ zoneId: 'entrance', date: '2026-11-03', weekday: 1, hour: 9, events: 0, incidents: 0 }];
    render(<MemoryRouter><Heatmap /></MemoryRouter>);
    const issue = await screen.findByLabelText('Checkout · 18:00–19:00 · 4 issues');
    expect(screen.queryByLabelText('Entrance · 09:00–10:00 · 0 issues')).toBeNull();
    fireEvent.focus(issue);
    expect(screen.getByText('18:00–19:00 · 4 issues')).toBeInTheDocument();
    fireEvent.blur(issue);
    expect(screen.queryByText('18:00–19:00 · 4 issues')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 more zone' }));
    expect(screen.getByLabelText('Entrance · 09:00–10:00 · 0 issues')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer zones' }));
    expect(screen.queryByLabelText('Entrance · 09:00–10:00 · 0 issues')).toBeNull();
    fireEvent.change(screen.getByLabelText('Zone'), { target: { value: 'entrance' } });
    expect(screen.getByLabelText('Entrance · 09:00–10:00 · 0 issues')).toBeInTheDocument();
  });

  it('shows an empty grid and updates it on a SignalR event without changing the view', async () => {
    empty = true;
    const listeners = new Set<(event: realtime.RealtimeEvent) => void>();
    vi.spyOn(realtime, 'subscribeRealtime').mockImplementation(listener => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    });
    const page = render(<MemoryRouter><Heatmap /></MemoryRouter>);
    expect(await screen.findByLabelText('Checkout · 21:00–22:00 · 0 issues')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', {name:'Floor map'}));
    expect(screen.getByTitle('Checkout · 0 issues')).toBeDisabled();
    viewBy('Day');
    expect(screen.getByLabelText('Tue 3 Nov · 08:00–09:00 · 0 issues')).toBeDisabled();
    empty = false;
    listeners.forEach(listener => listener('events'));
    expect(await screen.findByLabelText('Mon 2 Nov · 18:00–19:00 · 4 issues')).toBeEnabled();
    page.unmount();
    expect(listeners.size).toBe(0);
  });

  it('moves between calendar periods and scopes drill-down to one date', async () => {
    render(<MemoryRouter><Heatmap /></MemoryRouter>);
    // Same default period as the Dashboard preview, so both show the same totals.
    expect(await screen.findByText('7 days')).toHaveAttribute('aria-pressed','true');
    expect(calls[0].url.search).toBe('');
    expect(screen.getByText(/31 Oct.*6 Nov 2026/)).toBeInTheDocument();
    expect(screen.getByLabelText('Next 7 days')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Previous 7 days'));
    await screen.findByText(/24.*30 Oct 2026/);
    await waitFor(() => expect(calls.at(-1)!.url.search).toBe('?from=2026-10-24&to=2026-10-30'));
    fireEvent.click(screen.getByLabelText('Next 7 days'));
    expect(await screen.findByText(/31 Oct.*6 Nov 2026/)).toBeInTheDocument();
    expect(screen.getByLabelText('Next 7 days')).toBeDisabled();
    fireEvent.click(screen.getByText('Month'));
    fireEvent.click(screen.getByLabelText('Previous month'));
    await screen.findByText('October 2026');
    fireEvent.click(within(screen.getByRole('group', { name: 'Period' })).getByText('Day'));
    expect(within(screen.getByRole('group', { name: 'View by' })).queryByText('Day')).toBeNull();
    fireEvent.click(screen.getByLabelText('Previous day'));
    expect(await screen.findByText('5 Nov 2026')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Custom'));
    fireEvent.change(screen.getByLabelText('From'), {target:{value:'2026-10-19'}});
    viewBy('Day');
    expect(await screen.findByText('Mon 19 Oct')).toBeInTheDocument();
    expect(screen.getByText('Mon 26 Oct')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Mon 2 Nov · 18:00–19:00 · 4 issues'));
    await screen.findByText(/View issues/);
    const params = calls.find(c => c.url.pathname.endsWith('/records'))!.url.searchParams;
    expect(params.get('from')).toBe('2026-11-02');
    expect(params.get('to')).toBe('2026-11-02');
  });

  it('shows counts by zone, weekday and floor and links to the selected source', async () => {
    render(<MemoryRouter><Heatmap /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Checkout · 18:00–19:00 · 4 issues' }));
    expect(screen.getByText(/Get AI recommendations/)).toHaveAttribute('href', expect.stringContaining('source=BOTH&zoneId=checkout'));
    fireEvent.click(await screen.findByText(/View issues/));
    expect(screen.getByRole('link',{name:/Queue/})).toHaveAttribute('href','/manager/events/e1');
    fireEvent.click(screen.getByLabelText('Close dialog'));
    viewBy('Day');
    expect(screen.getByRole('button', { name: 'Mon 2 Nov · 18:00–19:00 · 4 issues' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button',{name:'Floor map'}));
    fireEvent.change(screen.getByLabelText('Issue type'), { target: { value: 'INCIDENTS' } });
    expect(await screen.findByTitle('Checkout · 1 incident')).toHaveStyle({ backgroundColor: '#86dab0' });
    const image = await screen.findByAltText('Floor plan');
    expect(screen.getByTitle('Checkout · 1 incident').style.clipPath).toBe('polygon(0% 0%, 100% 0%, 50% 100%)');
    fireEvent.error(image);
    expect(screen.queryByAltText('Floor plan')).toBeNull();
    expect(screen.getByTitle('Checkout · 1 incident')).toBeEnabled();
    expect(screen.getByText('10+')).toBeInTheDocument();
  });
  it('links to Recommendations with the applied dates and zone without generating here', async () => {
    show();
    await screen.findByRole('heading', { name: 'Daily activity' });
    fireEvent.change(screen.getByLabelText('Zone'), { target: { value: 'checkout' } });
    const link = await screen.findByRole('link', { name: /Find improvements/ });
    await waitFor(() => expect(link).toHaveAttribute('href', `/manager/recommendations?from=${period.from}&to=${period.to}&zoneId=checkout`));
    expect(screen.queryByRole('button', { name: 'Generate recommendations' })).not.toBeInTheDocument();
    expect(calls.every(call => !call.url.pathname.endsWith('/generate-historical'))).toBe(true);
  });

  it('loads all three authenticated endpoints and presents real values once', async () => {
    show();
    expect(screen.getByRole('status')).toHaveTextContent('Loading analytics');
    await screen.findByRole('heading', { name: 'Daily activity' });
    expect(calls.map(call => call.url.pathname)).toEqual(['/api/manager/analytics/overview', '/api/manager/analytics/trends', '/api/manager/analytics/zones']);
    expect(within(screen.getByRole('banner')).getByText('Updated 6 Nov 2026, 14:00')).toBeInTheDocument();
    expect(screen.queryByText(/Asia\/Ho_Chi_Minh| UTC/)).not.toBeInTheDocument();
    expect(calls.every(call => call.headers.get('Authorization') === 'Bearer manager-token')).toBe(true);
    expect(screen.getByLabelText('Period')).toHaveDisplayValue('Last 7 days');
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
    const times = within(screen.getByRole('table', { name: 'Handling times' }));
    expect(times.getByRole('row', { name: 'Task response 45 sec 83.3% 1' })).toBeInTheDocument();
    expect(times.getByRole('row', { name: 'Task completion 10.0 min 100.0% 0' })).toBeInTheDocument();
    expect(times.getByRole('row', { name: /Event clearance 3.0 min/ })).toBeInTheDocument();
    expect(times.getByRole('row', { name: /Incident resolution 20.0 min/ })).toBeInTheDocument();
    expect(times.getByTitle('6 samples')).toHaveTextContent('45 sec');
    expect(screen.getByText('Incidents', { selector: 'p' }).nextElementSibling).toHaveTextContent(/^3$/);
    expect(within(screen.getByRole('list', { name: 'Events by day' })).getByLabelText('31/10: 12')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Analytics' })).toHaveAttribute('href', '/manager/analytics');
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/manager/dashboard');
    expect(screen.getByRole('link', { name: 'View 12 events in this period' })).toHaveAttribute('href', '/manager/events?from=2026-10-31&to=2026-11-06');
  });

  it('applies identical filters to overview, trends and zones and retains the full zone selector', async () => {
    show();
    await screen.findByRole('heading', { name: 'Daily activity' });
    chooseDates('2026-11-01', '2026-11-04');
    fireEvent.change(screen.getByLabelText('Zone'), { target: { value: 'checkout' } });
    await waitFor(() => expect(screen.getByRole('table', { name: 'Zones' })).not.toHaveTextContent('Old zone (inactive)'));
    const filtered = calls.slice(-3);
    expect(filtered).toHaveLength(3);
    for (const call of filtered) expect(Object.fromEntries(call.url.searchParams)).toEqual({ from: '2026-11-01', to: '2026-11-04', zoneId: 'checkout' });
    expect(screen.getByRole('option', { name: 'Old zone (inactive)' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Trend metric'), { target: { value: 'tasks' } });
    expect(screen.getByRole('list', { name: 'Tasks by day' })).toBeInTheDocument();
  });

  it('shows customers and queues per source and never shows a missing hour as zero', async () => {
    show();
    const hours = await screen.findByRole('list', { name: 'Average people by hour' });
    expect(within(hours).getAllByRole('listitem')).toHaveLength(24);
    expect(within(hours).getByLabelText('18:00–19:00: 8')).toBeInTheDocument();
    expect(within(hours).getByLabelText('09:00–10:00: 0')).toBeInTheDocument();
    expect(within(hours).getByLabelText('10:00–11:00: No data')).toBeInTheDocument();
    const zones = within(screen.getByRole('table', { name: 'Zones' }));
    expect(zones.getByRole('row', { name: 'Checkout 8 0.84 2.0 1.5 min 4.5 min 2 18:00–19:00 12 3 8 83.3%' })).toBeInTheDocument();
    expect(zones.getByRole('row', { name: 'Old zone (inactive) — — — — — — — 12 0 8 —' })).toBeInTheDocument();
    expect(Object.fromEntries(trafficCalls[0].searchParams)).toEqual({ source: 'LIVE', from: period.from, to: period.to });
    fireEvent.change(screen.getByLabelText('Hourly metric'), { target: { value: 'longestWait' } });
    expect(screen.getByLabelText('18:00–19:00: 4.5 min')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Hourly metric'), { target: { value: 'averageWait' } });
    expect(screen.getByLabelText('18:00–19:00: 1.5 min')).toBeInTheDocument();
    expect(screen.getByLabelText('09:00–10:00: No data')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Hourly metric'), { target: { value: 'averagePeople' } });
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'RECORDED' } });
    expect(await screen.findByLabelText('18:00–19:00: 5')).toBeInTheDocument();
    expect(zones.getByRole('row', { name: /^Checkout 5 —/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Hourly metric'), { target: { value: 'averageQueue' } });
    expect(screen.getByLabelText('18:00–19:00: No data')).toBeInTheDocument();
  });

  it('keeps the other analytics visible when customer data fails, then retries', async () => {
    fail = '/traffic';
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Customer data is temporarily unavailable.');
    expect(screen.getByRole('heading', { name: 'Daily activity' })).toBeInTheDocument();
    fail = '';
    empty = true;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No data')).toBeInTheDocument();
  });

  it('leaves out zones with nothing recorded unless one is chosen', () => {
    const all = summary();
    const none = { ...all, events: { ...all.events, total: 0 }, incidents: { ...all.incidents, total: 0 }, tasks: { ...all.tasks, total: 0 } };
    const quiet = { zoneId: 'stock', zoneName: 'Stockroom', summary: none }, busy = { zoneId: 'aisle', zoneName: 'Aisle', summary: all };
    const page = render(<AnalyticsZones zones={[quiet, busy]} />);
    expect(screen.getAllByRole('rowheader').map(cell => cell.textContent)).toEqual(['Aisle']);
    page.rerender(<AnalyticsZones zones={[quiet]} />);
    expect(screen.getByRole('rowheader', { name: 'Stockroom' })).toBeInTheDocument();
    page.rerender(<AnalyticsZones zones={[quiet, { ...quiet, zoneId: 'break' }]} />);
    expect(screen.getByText('No activity in this period.')).toBeInTheDocument();
  });

  it('puts zones with the most incidents first and sorts by any column with missing values last', async () => {
    show();
    const table = within(await screen.findByRole('table', { name: 'Zones' }));
    const order = () => table.getAllByRole('rowheader').map(cell => cell.textContent);
    expect(order()).toEqual(['Checkout', 'Old zone (inactive)']);
    expect(table.getByRole('columnheader', { name: 'Incidents' })).toHaveAttribute('aria-sort', 'descending');
    fireEvent.click(table.getByRole('button', { name: 'Incidents' }));
    expect(order()).toEqual(['Old zone (inactive)', 'Checkout']);
    fireEvent.click(table.getByRole('button', { name: 'SLA met' }));
    expect(order()).toEqual(['Checkout', 'Old zone (inactive)']);
    fireEvent.click(table.getByRole('button', { name: 'SLA met' }));
    expect(order()).toEqual(['Checkout', 'Old zone (inactive)']);
  });

  it('applies a preset period at once, ending today, and returns to the server default', async () => {
    show(); await screen.findByRole('heading', { name: 'Daily activity' });
    choosePeriod('30');
    expect(screen.getByRole('heading', { name: 'Daily activity' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export report' })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Export report' })).toBeEnabled());
    expect(Object.fromEntries(calls.at(-1)!.url.searchParams)).toEqual({ from: '2026-10-08', to: '2026-11-06' });
    choosePeriod('7');
    await waitFor(() => expect(calls).toHaveLength(9));
    expect(calls.at(-1)!.url.search).toBe('');
  });

  it('validates reversed and oversized ranges without sending more requests', async () => {
    show(); await screen.findByRole('heading', { name: 'Daily activity' });
    choosePeriod('custom');
    expect(screen.getByLabelText('From')).toHaveValue(period.from);
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-10-01' } });
    expect(screen.getByRole('alert')).toHaveTextContent('1–93 days');
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '' } });
    expect(screen.getByRole('alert')).toHaveTextContent('1–93 days');
    expect(calls).toHaveLength(3);
    choosePeriod('7');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('exports the applied period and zone in the selected format without replacing dashboard data', async () => {
    show(); await screen.findByRole('heading', { name: 'Daily activity' });
    chooseDates('2026-11-01', '2026-11-04');
    fireEvent.change(screen.getByLabelText('Zone'), { target: { value: 'checkout' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Export report' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Export report' }));
    expect(screen.getByRole('dialog', { name: 'Export report' })).toHaveTextContent('Checkout');
    fireEvent.change(screen.getByLabelText('Export format'), { target: { value: 'pdf' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(downloaded).toEqual([{ url: 'blob:analytics-report', name: 'operational-analytics-2026-11-01-to-2026-11-04.pdf' }]));
    const request = calls.at(-1)!;
    expect(request.url.pathname).toBe('/api/manager/analytics/export');
    expect(Object.fromEntries(request.url.searchParams)).toEqual({ format: 'pdf', from: '2026-11-01', to: '2026-11-04', zoneId: 'checkout' });
    expect(request.headers.get('Authorization')).toBe('Bearer manager-token');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:analytics-report');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Daily activity' })).toBeInTheDocument();
  });

  it('shows an export-only error while keeping the loaded dashboard visible', async () => {
    show(); await screen.findByRole('heading', { name: 'Daily activity' });
    fail = '/export';
    fireEvent.click(screen.getByRole('button', { name: 'Export report' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not export the report');
    expect(screen.getByRole('heading', { name: 'Daily activity' })).toBeInTheDocument();
    expect(downloaded).toHaveLength(0);
  });

  it('lets Export be cancelled without a request', async () => {
    show(); await screen.findByRole('heading', { name: 'Daily activity' });
    expect(screen.queryByLabelText('Export format')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Export report' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls).toHaveLength(3);
    expect(downloaded).toHaveLength(0);
  });

  it('hides figures on failure and restores them after retry succeeds', async () => {
    show(); await screen.findByRole('heading', { name: 'Daily activity' });
    fail = '/trends';
    choosePeriod('14');
    await screen.findByRole('alert');
    expect(screen.queryByText('83.3%')).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Zones' })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('temporarily unavailable');
    fail = '';
    fireEvent.click(screen.getByRole('button', { name: 'Retry analytics' }));
    await screen.findByRole('heading', { name: 'Daily activity' });
    expect(screen.getByText('Response SLA met').nextElementSibling).toHaveTextContent('83.3%');
  });

  it('distinguishes an empty cohort from unavailable averages and keeps a true zero-second sample', async () => {
    const sla = { evaluated: 0, met: 0, breached: 0, pending: 0, unavailable: 0, metPercent: null };
    const unavailable = { samples: 0, averageSeconds: null };
    stats = { events: { total: 0, active: 0, cleared: 0, latestCritical: 0, clearTime: unavailable },
      incidents: { recorded: 0, total: 0, open: 0, closed: 0, dismissed: 0, resolutionTime: unavailable },
      tasks: { total: 0, byStatus: { OFFERED: 0 }, responseTime: unavailable, completionTime: unavailable, responseSla: sla, resolutionSla: sla } };
    show();
    await screen.findByText(/No events, incidents or tasks/);
    const response = screen.getByRole('row', { name: /Task response/ });
    expect(response).toHaveTextContent('—');
    expect(response).not.toHaveTextContent('0.0%');
    expect(screen.getByText('No events in this period')).toBeInTheDocument();
    stats.tasks.responseTime = { samples: 1, averageSeconds: 0 };
    choosePeriod('14');
    expect(await screen.findByText('0 sec')).toBeInTheDocument();
  });

  it('aborts all requests when the page unmounts', async () => {
    vi.mocked(globalThis.fetch).mockImplementation((input, init) => {
      calls.push({ url: new URL(String(input)), headers: new Headers(init?.headers), signal: init?.signal });
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
    });
    const view = show(); await waitFor(() => expect(calls).toHaveLength(3));
    view.unmount();
    await waitFor(() => expect(calls.every(call => call.signal?.aborted)).toBe(true));
  });
});
