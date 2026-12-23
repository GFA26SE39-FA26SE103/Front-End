import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../../auth/session';
import type { ScheduleView, WorkShift, StaffOption, SwapRequest } from '../../api/planning';
import { mockNativeDialogs } from '../../test/dialog';
import { addDays, dateTime, isoDate, longDayLabel, weekStart } from './dates';
import { assignmentDeadline, assignmentWindowClosed, shiftHasStarted, shiftHours } from './planningData';
import Schedule from './Schedule';
import WorkShifts from './WorkShifts';
import { SwapRequestDetail, SwapRequests } from './SwapRequests';

const manager = { userId: 'mgr', email: 'mgr@store.test', fullName: 'Trần Minh', roleId: 'role-MANAGER', role: 'MANAGER', status: 'ACTIVE' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const problemJson = (status: number, code: string, detail: string) => json({ code, detail }, status);

type Call = { path: string; query: string; method: string; body: Record<string, unknown> | null };
let calls: Call[];
let routes: Record<string, (call: Call) => Response | Promise<Response>>;

function serve() {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const call = { path: url.pathname, query: url.search, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null };
    calls.push(call);
    const handler = routes[`${call.method} ${call.path}`];
    return handler ? handler(call) : json({ detail: 'Not found' }, 404);
  });
}

// Keep Sunday assignments outside the 24-hour cutoff regardless of the CI run date.
const now = new Date('2026-12-08T08:00:00Z');
const monday = weekStart(now);
const day = addDays(monday, 6);
const template = (shiftId: string, name: string, startTime: string, endTime: string): WorkShift =>
  ({ shiftId, weekStart: monday, name, startTime, endTime, hours: shiftHours(startTime, endTime), status: 'ACTIVE', inUse: false });
const morning = template('t-morning', 'Morning', '06:00:00', '14:00:00');
const evening = template('t-evening', 'Evening', '14:00:00', '22:00:00');

function scheduleWith(): ScheduleView {
  return {
    from: monday, to: addDays(monday, 6), draftCount: 1, gapCount: 1,
    assignments: [{
      shiftAssignmentId: 'a-1', userId: 'u-an', fullName: 'Nguyễn An', shiftId: morning.shiftId, shiftName: 'Morning', workDate: day,
      startsAt: `${day}T06:00:00+07:00`, endsAt: `${day}T14:00:00+07:00`, status: 'DRAFT', checkInAt: null,
      zones: [{ zoneId: 'z-b', zoneName: 'Checkout' }], editable: true, pendingSwapRequestId: null, updatedAt: '2026-10-20T00:00:00Z',
    }],
    coverage: [
      { workDate: day, shiftId: morning.shiftId, shiftName: 'Morning', zoneId: 'z-b', zoneName: 'Checkout', minStaff: 1, planned: 1, published: 0, belowMinimum: false },
      { workDate: day, shiftId: evening.shiftId, shiftName: 'Evening', zoneId: 'z-b', zoneName: 'Checkout', minStaff: 1, planned: 0, published: 0, belowMinimum: true },
    ],
  };
}

function storeRoutes() {
  routes['GET /api/supermarkets'] = () => json([{ supermarketId: 'store-1', code: 'S1', name: 'Central' }]);
  routes['GET /api/supermarkets/store-1/floors'] = () => json([{ floorId: 'f-1' }]);
  routes['GET /api/floors/f-1/zones'] = () => json([
    { zoneId: 'z-b', floorId: 'f-1', code: 'B', name: 'Checkout', zoneType: 'CHECKOUT', status: 'ACTIVE' },
    { zoneId: 'z-c', floorId: 'f-1', code: 'C', name: 'Produce', zoneType: 'STORE_AISLE', status: 'ACTIVE' },
    { zoneId: 'z-x', floorId: 'f-1', code: 'X', name: 'Old storage', status: 'INACTIVE' },
  ]);
}

function show(path: string, element: React.ReactNode, pattern = path) {
  render(<MemoryRouter initialEntries={[path]}><Routes><Route path={pattern} element={element} /></Routes></MemoryRouter>);
}

describe('Manager console', () => {
  mockNativeDialogs();
  afterEach(() => { vi.useRealTimers(); });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now });
    calls = [];
    routes = {};
    saveSession({ accessToken: 'manager-token', expiresAt: '2099-01-01T00:00:00Z', user: manager }, true);
    serve();
  });

  it('uses the store timezone and locks assignments exactly at the 24-hour cutoff', () => {
    expect(assignmentDeadline('2026-12-10', '10:00')).toBe('2026-12-09T03:00:00.000Z');
    expect(assignmentWindowClosed('2026-12-10', '10:00', new Date('2026-12-09T02:59:59Z'))).toBe(false);
    expect(assignmentWindowClosed('2026-12-10', '10:00', new Date('2026-12-09T03:00:00Z'))).toBe(true);
  });

  it('keeps a late future roster readable but prevents assignment and publication', async () => {
    const schedule = scheduleWith();
    const cutoff = new Date(`${day}T06:00:00+07:00`).getTime() - 24 * 60 * 60 * 1000;
    vi.setSystemTime(cutoff);
    try {
      storeRoutes();
      routes['GET /api/schedule'] = () => json(schedule);
      routes['GET /api/shifts'] = () => json([morning, evening]);
      show('/manager/schedule', <Schedule />);
      await userEvent.click(await screen.findByRole('button', { name: /View roster for Morning/ }));
      const roster = within(screen.getByRole('dialog'));
      expect(roster.getByText(/Assignments are locked/)).toBeVisible();
      expect(roster.queryByRole('button', { name: /Assign staff to/ })).not.toBeInTheDocument();
      expect(roster.getByRole('button', { name: /Nguyễn An Draft/ })).toBeVisible();
      await userEvent.click(roster.getByRole('button', { name: 'Close' }));
      await userEvent.click(screen.getByRole('button', { name: 'Publish schedule' }));
      expect(screen.getByRole('alert')).toHaveTextContent('All draft shifts must start more than 24 hours from now.');
      expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
      expect(calls.some(c => c.method === 'POST')).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('blocks the entire week at the exact cutoff even when another draft is eligible', async () => {
    storeRoutes();
    const schedule = scheduleWith();
    const early = schedule.assignments[0];
    vi.setSystemTime(Date.parse(early.startsAt) - 24 * 3600_000);
    const later = { ...early, shiftId: evening.shiftId, shiftAssignmentId: 'a-3', shiftName: evening.name,
      startsAt: `${day}T14:00:00+07:00`, endsAt: `${day}T18:00:00+07:00` };
    routes['GET /api/schedule'] = () => json({ ...schedule, draftCount: 3, gapCount: 0,
      assignments: [early, { ...early, shiftAssignmentId: 'a-2', userId: 'u-2' }, later],
      coverage: schedule.coverage.map(c => ({ ...c, planned: 1, belowMinimum: false })) });
    routes['GET /api/shifts'] = () => json([morning, evening]);
    show('/manager/schedule', <Schedule />);
    await screen.findByRole('button', { name: /View roster for Morning/ });
    await userEvent.click(screen.getByRole('button', { name: 'Publish schedule' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('alert')).toHaveTextContent('more than 24 hours');
    expect(dialog.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    expect(calls.some(c => c.path === '/api/schedule/publish')).toBe(false);
    await userEvent.click(dialog.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: /View roster for Morning/ })).toHaveTextContent('Past deadline');
    expect(screen.getByRole('button', { name: /View roster for Evening/ })).not.toHaveTextContent('Past deadline');
  });

  it('publishes Sunday alone when another date has a gap and a late draft', async () => {
    storeRoutes();
    const schedule = scheduleWith();
    schedule.coverage[1].workDate = addDays(day, -1);
    schedule.assignments.push({ ...schedule.assignments[0], shiftAssignmentId: 'late', workDate: addDays(monday, 1),
      startsAt: '2026-12-08T14:00:00Z' });
    routes['GET /api/schedule'] = () => json(schedule);
    routes['GET /api/shifts'] = () => json([morning, evening]);
    routes['POST /api/schedule/publish'] = () => json({ published: 1, notified: 1 });
    show('/manager/schedule', <Schedule />);
    await screen.findAllByRole('button', { name: /View roster for Morning/ });
    await userEvent.click(screen.getByRole('button', { name: 'Publish schedule' }));
    expect(screen.getByRole('alert')).toHaveTextContent('24 hours');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: addDays(day, -1) } });
    expect(screen.getByRole('alert')).toHaveTextContent('Checkout');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: day } });
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(calls.find(c => c.path === '/api/schedule/publish')?.body).toEqual({ from: day, to: day });
  });

  it('checks the next week before publishing a range across Monday', async () => {
    storeRoutes();
    const schedule = scheduleWith();
    const next = addDays(day, 1);
    schedule.coverage.pop();
    routes['GET /api/schedule'] = ({ query }) => json(query.includes(next)
      ? { ...schedule, coverage: [{ ...schedule.coverage[0], workDate: next, shiftId: 'next', belowMinimum: true }] }
      : schedule);
    routes['GET /api/shifts'] = ({ query }) => json(query.includes(next) ? [{ ...morning, shiftId: 'next', weekStart: next }] : [morning]);
    show('/manager/schedule', <Schedule />);
    await screen.findByRole('button', { name: /View roster for Morning/ });
    await userEvent.click(screen.getByRole('button', { name: 'Publish schedule' }));
    fireEvent.change(screen.getByLabelText('To'), { target: { value: next } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Checkout');
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('To'), { target: { value: addDays(monday, 31) } });
    expect(screen.getByRole('alert')).toHaveTextContent('1–31');
    expect(calls.some(c => c.path === '/api/schedule/publish')).toBe(false);
  });

  it('publishes a covered week before the deadline', async () => {
    storeRoutes();
    const schedule = scheduleWith();
    routes['GET /api/schedule'] = () => json({ ...schedule, coverage: schedule.coverage.slice(0, 1), gapCount: 0 });
    routes['GET /api/shifts'] = () => json([morning]);
    routes['POST /api/schedule/publish'] = () => json({ published: 1, notified: 1 });
    show('/manager/schedule', <Schedule />);
    await screen.findByRole('button', { name: /View roster for Morning/ });
    await userEvent.click(screen.getByRole('button', { name: 'Publish schedule' }));
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Published 1 assignment. Notified 1 staff.');
  });

  it('shows the shift target and specialty shortfall in the roster', async () => {
    storeRoutes();
    routes['GET /api/schedule'] = () => json({ ...scheduleWith(), requirements: [
      { id: 'target', workDate: day, shiftId: morning.shiftId, zoneId: 'z-b', specialty: 'Cashier', requiredStaff: 2, planned: 1, published: 0 },
    ] });
    routes['GET /api/shifts'] = () => json([evening, morning]);
    routes['GET /api/swap-requests'] = () => json([]);
    show('/manager/schedule', <Schedule />);
    await userEvent.click(await screen.findByRole('button', { name: /View roster for Morning.*1 staff/ }));
    const roster = within(screen.getByRole('dialog'));
    await userEvent.click(roster.getByRole('checkbox', { name: 'Needs staff only' }));
    expect(roster.getByText('1 of 2 staff · Target unmet')).toBeVisible();
    expect(roster.getByText('Cashier · 1/2 planned')).toBeVisible();
  });

  it('highlights missing zones and opens their filtered roster instead of a publish dialog', async () => {
    storeRoutes();
    const schedule = scheduleWith();
    routes['GET /api/schedule'] = () => json({ ...schedule, gapCount: 2, coverage: [
      ...schedule.coverage,
      { workDate: day, shiftId: morning.shiftId, shiftName: 'Morning', zoneId: 'z-c', zoneName: 'Produce', minStaff: 1, planned: 0, published: 0, belowMinimum: true },
    ] });
    routes['GET /api/shifts'] = () => json([evening, morning]);
    routes['GET /api/swap-requests'] = () => json([]);
    show('/manager/schedule', <Schedule />);

    const morningRoster = await screen.findByRole('button', { name: /View roster for Morning.*1 staff · 2 zones.*1 zone below minimum.*1 draft/ });
    expect(screen.queryByText('Nguyễn An')).not.toBeInTheDocument();
    expect(calls.find((c) => c.path === '/api/schedule')!.query).toBe(`?from=${monday}&to=${addDays(monday, 6)}`);
    // Rows follow the start time, not the API order.
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('Morning');
    expect(screen.getByRole('button', { name: /View roster for Evening.*0 staff · 1 zone.*1 zone below minimum/ })).toBeVisible();

    await userEvent.click(morningRoster);
    const roster = within(screen.getByRole('dialog'));
    expect(roster.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual(['Produce', 'Checkout']);
    expect(roster.getByText('0 of 1 staff · Below minimum')).toBeVisible();
    expect(roster.getByText('No staff assigned')).toBeVisible();
    expect(roster.getByRole('button', { name: 'Nguyễn An Draft' })).toBeVisible();
    await userEvent.click(roster.getByRole('button', { name: 'Close' }));
    expect(morningRoster).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Publish schedule' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Each zone needs at least one staff member per shift.');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(morningRoster).toHaveTextContent('Produce');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await userEvent.click(morningRoster);
    expect(screen.getByRole('checkbox', { name: 'Needs staff only' })).toBeChecked();
    expect(calls.some(c => c.path === '/api/schedule/publish')).toBe(false);
  });

  it('summarizes new server-side gaps once and blocks another submission', async () => {
    storeRoutes();
    const schedule = scheduleWith();
    routes['GET /api/schedule'] = () => json({ ...schedule, coverage: schedule.coverage.slice(0, 1), gapCount: 0 });
    routes['GET /api/shifts'] = () => json([morning]);
    routes['POST /api/schedule/publish'] = () => problemJson(409, 'COVERAGE_GAPS', '439 Zone shift(s) are below the minimum staff...');
    show('/manager/schedule', <Schedule />);
    await screen.findByRole('button', { name: /View roster for Morning/ });
    await userEvent.click(screen.getByRole('button', { name: 'Publish schedule' }));
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Each zone needs at least one staff member per shift.');
    expect(screen.queryByText(/439/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    expect(calls.find(call => call.path === '/api/schedule/publish')).toMatchObject({ method: 'POST', path: '/api/schedule/publish', body: { from: monday, to: addDays(monday, 6) } });
  });

  it('opens missing staffing from the weekly summary and retains roster filters after assignment', async () => {
    storeRoutes();
    let schedule = { ...scheduleWith(), coverage: [
      ...scheduleWith().coverage,
      { workDate: day, shiftId: morning.shiftId, shiftName: morning.name, zoneId: 'z-c', zoneName: 'Produce', minStaff: 1, planned: 0, published: 0, belowMinimum: true },
    ] };
    let refreshing = false;
    let finishRefresh: (response: Response) => void = () => {};
    routes['GET /api/schedule'] = () => refreshing ? new Promise<Response>((resolve) => { finishRefresh = resolve; }) : json(schedule);
    routes['GET /api/shifts'] = () => json([morning]);
    routes['GET /api/schedule/staff-options'] = () => json([{ userId: 'u-lan', fullName: 'Hoàng Lan', eligible: true, weeklyHoursAfter: 4, problems: [] }]);
    routes['POST /api/schedule/assignments'] = () => {
      const added = { ...schedule.assignments[0], shiftAssignmentId: 'a-2', userId: 'u-lan', fullName: 'Hoàng Lan', zones: [{ zoneId: 'z-c', zoneName: 'Produce' }] };
      schedule = { ...schedule, assignments: [...schedule.assignments, added], draftCount: 2,
        coverage: schedule.coverage.map((zone) => zone.zoneId === 'z-c' ? { ...zone, planned: 1, belowMinimum: false } : zone) };
      refreshing = true;
      return json(added);
    };
    show(`/manager/schedule?date=${day}`, <Schedule />, '/manager/schedule');
    expect(await screen.findByRole('heading', { name: 'Week plan' })).toBeVisible();
    expect(screen.queryByText('Pending shift changes')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Zone staffing' })).not.toBeInTheDocument();
    expect(screen.queryByText('Assigned shifts')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Coverage' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /1 shift needs staff/ }));
    expect(screen.getByRole('dialog', { name: /Roster · Morning/ })).toBeVisible();
    expect(screen.getByRole('checkbox', { name: 'Needs staff only' })).toBeChecked();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Floor' }), 'f-1');
    await userEvent.click(screen.getByRole('button', { name: 'Assign staff to Produce' }));
    const form = within(screen.getByRole('dialog'));
    expect(form.getByRole('combobox', { name: 'Zone' })).toHaveValue('z-c');
    expect(form.getByRole('option', { name: /Produce — 0\/1 · Needs staff/ })).toBeVisible();
    await userEvent.click(await form.findByRole('radio', { name: /Hoàng Lan/ }));
    await userEvent.click(form.getByRole('button', { name: 'Add as draft' }));
    expect(calls.find((call) => call.method === 'POST' && call.path === '/api/schedule/assignments')?.body).toMatchObject({ zoneIds: ['z-c'], userId: 'u-lan' });
    expect(screen.getByRole('dialog', { name: /Roster · Morning/ })).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Floor' })).toHaveValue('f-1');
    expect(screen.getByRole('checkbox', { name: 'Needs staff only' })).toBeChecked();
    finishRefresh(json(schedule));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Assign staff to Produce' })).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('checkbox', { name: 'Needs staff only' }));
    expect(screen.getByRole('button', { name: /Hoàng Lan Draft/ })).toBeVisible();
  });

  it('marks a completed week as history and keeps its roster readable without planning actions', async () => {
    storeRoutes();
    const previous = addDays(monday, -7);
    const oldDay = addDays(previous, 6);
    const original = scheduleWith();
    routes['GET /api/schedule'] = () => json({ ...original, from: previous, to: oldDay,
      assignments: original.assignments.map((person) => ({ ...person, workDate: oldDay, editable: false })),
      coverage: original.coverage.map((zone) => ({ ...zone, workDate: oldDay })),
    });
    routes['GET /api/shifts'] = () => json([morning, evening]);
    show(`/manager/schedule?date=${previous}`, <Schedule />, '/manager/schedule');
    expect(await screen.findByText('Week ended')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Publish schedule/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /shifts? needs? staff/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /View roster for Morning/ }));
    expect(screen.getByRole('button', { name: 'Nguyễn An Draft' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Assign staff to/ })).not.toBeInTheDocument();
  });

  it('can assign to a missing Zone directly from the roster', async () => {
    storeRoutes();
    routes['GET /api/schedule'] = () => json(scheduleWith());
    routes['GET /api/shifts'] = () => json([morning, evening]);
    routes['GET /api/schedule/staff-options'] = () => json([]);
    show('/manager/schedule', <Schedule />);
    await userEvent.click(await screen.findByRole('button', { name: /View roster for Evening/ }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Assign staff to Checkout' }));
    expect(within(screen.getByRole('dialog')).getByRole('combobox', { name: 'Zone' })).toHaveValue('z-b');
    expect(screen.getByRole('option', { name: /Checkout — 0\/1 · Needs staff/ })).toBeVisible();
  });

  it('keeps the copy success message concise', async () => {
    routes['GET /api/shifts'] = () => json([]);
    routes['POST /api/shifts/copy-week'] = () => json([]);
    show('/manager/shifts', <WorkShifts />);
    await userEvent.click(await screen.findByRole('button', { name: 'Copy from previous week' }));
    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent(/^Work Shifts copied to .*\.$/);
    expect(notice).not.toHaveTextContent('Staff assignments');
  });

  it('previews period weeks before creating shifts and invalidates the preview when the period changes', async () => {
    routes['GET /api/shifts'] = () => json([morning, evening]);
    routes['POST /api/shifts/period/preview'] = () => json({ from: '2027-01-01', to: '2027-01-31',
      sourceShifts: [morning, evening], fingerprint: 'period-reviewed', weeks: [
        { weekStart: '2026-12-28', action: 'SKIP', reason: 'Already has Work Shifts' },
        { weekStart: '2027-01-04', action: 'CREATE', reason: null },
      ] });
    routes['POST /api/shifts/period/apply'] = () => json({ createdWeeks: 1, createdShifts: 2, skippedWeeks: 1 });
    show('/manager/shifts', <WorkShifts />);
    await userEvent.click(await screen.findByRole('button', { name: 'Create for a period' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('button', { name: 'Create Work Shifts' })).toBeDisabled();
    await userEvent.click(dialog.getByRole('button', { name: 'Preview weeks' }));
    expect(await dialog.findByText('1 week to create')).toBeVisible();
    expect(dialog.getByText('Already has Work Shifts')).toBeVisible();
    expect(calls.some(c => c.path === '/api/shifts/period/apply')).toBe(false);
    await userEvent.selectOptions(dialog.getByLabelText('Period'), 'QUARTER');
    expect(dialog.getByRole('button', { name: 'Create Work Shifts' })).toBeDisabled();
    await userEvent.selectOptions(dialog.getByLabelText('Quarter'), '2');
    await userEvent.click(dialog.getByRole('button', { name: 'Preview weeks' }));
    await dialog.findByText('1 week to create');
    await userEvent.click(dialog.getByRole('button', { name: 'Create Work Shifts' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Created 2 Work Shifts across 1 week');
    expect(calls.find(c => c.path === '/api/shifts/period/apply')?.body).toMatchObject({
      period: { sourceWeekStart: monday, kind: 'QUARTER', period: 2 }, expectedFingerprint: 'period-reviewed',
    });
  });

  it.each(['MONTH', 'QUARTER'] as const)('explains a past %s and prevents creating any shifts', async (period) => {
    routes['GET /api/shifts'] = () => json([morning, evening]);
    routes['POST /api/shifts/period/preview'] = () => json({ from: '2026-02-01', to: '2026-02-28',
      sourceShifts: [morning, evening], fingerprint: 'past-period', weeks: [
        { weekStart: '2026-02-02', action: 'SKIP', reason: 'Week has ended' },
        { weekStart: '2026-02-09', action: 'SKIP', reason: 'Week has ended' },
      ] });
    show('/manager/shifts', <WorkShifts />);
    await userEvent.click(await screen.findByRole('button', { name: 'Create for a period' }));
    const dialog = within(screen.getByRole('dialog'));
    if (period === 'MONTH') fireEvent.change(dialog.getByLabelText('Month'), { target: { value: '2026-02' } });
    else {
      await userEvent.selectOptions(dialog.getByLabelText('Period'), 'QUARTER');
      await userEvent.selectOptions(dialog.getByLabelText('Quarter'), '1');
    }
    await userEvent.click(dialog.getByRole('button', { name: 'Preview weeks' }));
    const alert = await dialog.findByRole('alert');
    expect(alert).toHaveTextContent('This period has ended. Choose a current or future period.');
    expect(dialog.queryByText('0 weeks to create')).not.toBeInTheDocument();
    expect(dialog.queryByRole('table')).not.toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Create Work Shifts' })).toBeDisabled();
    expect(calls.some(c => c.path === '/api/shifts/period/apply')).toBe(false);
    await userEvent.selectOptions(dialog.getByLabelText('Period'), period === 'MONTH' ? 'QUARTER' : 'MONTH');
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('distinguishes occupied and source weeks from a past-period error', async () => {
    routes['GET /api/shifts'] = () => json([morning, evening]);
    routes['POST /api/shifts/period/preview'] = () => json({ from: '2027-01-01', to: '2027-01-31',
      sourceShifts: [morning], fingerprint: 'occupied-period', weeks: [
        { weekStart: '2027-01-04', action: 'SKIP', reason: 'Source week' },
        { weekStart: '2027-01-11', action: 'SKIP', reason: 'Already has Work Shifts' },
      ] });
    show('/manager/shifts', <WorkShifts />);
    await userEvent.click(await screen.findByRole('button', { name: 'Create for a period' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Preview weeks' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('No new weeks to create. Choose another period.');
    expect(dialog.getByText('Already has Work Shifts')).toBeVisible();
    expect(within(dialog.getByRole('table')).getByText('Source week')).toBeVisible();
    expect(dialog.queryByText('This period has ended. Choose a current or future period.')).not.toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Create Work Shifts' })).toBeDisabled();
  });

  it('reviews suggestions and unfilled zones before applying only drafts', async () => {
    storeRoutes();
    routes['GET /api/shifts'] = () => json([morning, evening]);
    routes['GET /api/schedule'] = () => json(scheduleWith());
    routes['POST /api/schedule/suggestions'] = () => json({ weekStart: monday, fingerprint: 'suggestions-reviewed',
      assignments: [{ userId: 'u-binh', fullName: 'Nguyễn Bình', specialtyName: 'Floor Staff', shiftId: evening.shiftId,
        shiftName: 'Evening', workDate: day, zoneId: 'z-b', zoneName: 'Checkout', weeklyHoursAfter: 4 }],
      gaps: [{ shiftId: morning.shiftId, shiftName: 'Morning', workDate: day, zoneId: 'z-c', zoneName: 'Produce', reason: '8 h/day limit; Shift overlap' }] });
    routes['POST /api/schedule/suggestions/apply'] = () => json({ created: 1, remainingGaps: 1 });
    show('/manager/schedule', <Schedule />);
    await userEvent.click(await screen.findByRole('button', { name: 'Suggest assignments' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByText('Nguyễn Bình')).toBeVisible();
    expect(calls.some(c => c.path === '/api/schedule/suggestions/apply')).toBe(false);
    await userEvent.click(dialog.getByRole('button', { name: 'Unfilled' }));
    expect(dialog.getByText('8 h/day limit; Shift overlap')).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Apply as drafts' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved 1 draft assignment. 1 spot still needs staff.');
    expect(calls.find(c => c.path === '/api/schedule/suggestions/apply')?.body).toEqual({ weekStart: monday, expectedFingerprint: 'suggestions-reviewed' });
    expect(calls.some(c => c.path === '/api/schedule/publish')).toBe(false);
  });

  it('requires a new suggestion preview after a concurrent schedule change', async () => {
    storeRoutes();
    routes['GET /api/shifts'] = () => json([morning]);
    routes['GET /api/schedule'] = () => json(scheduleWith());
    routes['POST /api/schedule/suggestions'] = () => json({ weekStart: monday, fingerprint: 'old', gaps: [], assignments: [
      { userId: 'u-binh', fullName: 'Nguyễn Bình', specialtyName: 'Floor Staff', shiftId: morning.shiftId, shiftName: 'Morning', workDate: day, zoneId: 'z-c', zoneName: 'Produce', weeklyHoursAfter: 4 },
    ] });
    routes['POST /api/schedule/suggestions/apply'] = () => problemJson(409, 'PLANNING_PREVIEW_CHANGED', 'Planning data changed. Generate a new preview before applying.');
    show('/manager/schedule', <Schedule />);
    await userEvent.click(await screen.findByRole('button', { name: 'Suggest assignments' }));
    const dialog = within(screen.getByRole('dialog'));
    await dialog.findByText('Nguyễn Bình');
    await userEvent.click(dialog.getByRole('button', { name: 'Apply as drafts' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('Planning data changed');
    expect(dialog.getByRole('button', { name: 'Apply as drafts' })).toBeDisabled();
    expect(dialog.getByRole('button', { name: 'Generate suggestions' })).toBeEnabled();
  });

  it('shows the actual check-in time and marks only late arrivals in the roster and details', async () => {
    storeRoutes();
    const schedule = scheduleWith();
    const startsAt = new Date(`${day}T08:00:00`).toISOString();
    const lateCheckIn = new Date(`${day}T10:00:00`).toISOString();
    const earlyCheckIn = new Date(`${day}T07:50:00`).toISOString();
    const assignment = { ...schedule.assignments[0], startsAt, status: 'SCHEDULED', editable: false };
    routes['GET /api/schedule'] = () => json({ ...schedule, draftCount: 0, assignments: [
      { ...assignment, checkInAt: lateCheckIn },
      { ...assignment, shiftAssignmentId: 'a-2', fullName: 'Nguyễn Bình', checkInAt: earlyCheckIn },
    ] });
    routes['GET /api/shifts'] = () => json([{ ...morning, startTime: '08:00:00', endTime: '16:00:00' }]);
    routes['GET /api/swap-requests'] = () => json([]);
    show('/manager/schedule', <Schedule />);

    await userEvent.click(await screen.findByRole('button', { name: /View roster for Morning/ }));
    const roster = within(screen.getByRole('dialog'));
    const late = roster.getByRole('button', { name: /Nguyễn An.*Checked in at 10:00.*Late by 2h/ });
    expect(within(late).getByText('Checked in at 10:00')).toHaveAttribute('datetime', lateCheckIn);
    expect(within(late).getByText('Late by 2h')).toBeVisible();

    const early = roster.getByRole('button', { name: /Nguyễn Bình/ });
    expect(within(early).getByText('Checked in at 07:50')).toBeVisible();
    expect(within(early).queryByText(/Late by/)).not.toBeInTheDocument();

    await userEvent.click(late);
    const details = within(await screen.findByRole('dialog'));
    expect(details.getByText('Published')).toBeVisible();
    expect(details.getByText('Check-in')).toBeVisible();
    expect(details.getByText('Checked in at 10:00')).toBeVisible();
    expect(details.getByText('Late by 2h')).toBeVisible();
    await userEvent.click(details.getByRole('button', { name: 'Back to roster' }));
    expect(screen.getByRole('dialog', { name: /Roster · Morning/ })).toBeVisible();
  });

  it('links a pending swap to its request and names the replacement in the correct slot', async () => {
    storeRoutes();
    const schedule = scheduleWith();
    const assignment = { ...schedule.assignments[0], status: 'SCHEDULED', pendingSwapRequestId: 'sw-1' };
    routes['GET /api/schedule'] = () => json({ ...schedule, assignments: [assignment] });
    routes['GET /api/shifts'] = () => json([morning]);
    routes['GET /api/swap-requests'] = () => json([{ swapRequestId: 'sw-1', type: 'SWAP',
      requesterShift: assignment, target: { fullName: 'Lan' } }]);
    show('/manager/schedule', <Schedule />);
    const link = await screen.findByRole('link', { name: /Swap pending.*Lan/ });
    expect(link).toHaveTextContent(assignment.fullName);
    expect(link).toHaveAttribute('href', '/manager/schedule?request=sw-1');
  });

  it('distinguishes a published assignment from a recorded check-in', async () => {
    storeRoutes();
    const schedule = scheduleWith();
    const assignment = { ...schedule.assignments[0], status: 'SCHEDULED', checkInAt: null, editable: false };
    routes['GET /api/schedule'] = () => json({ ...schedule, draftCount: 0, assignments: [assignment] });
    routes['GET /api/shifts'] = () => json([morning]);
    routes['GET /api/swap-requests'] = () => json([]);
    show('/manager/schedule', <Schedule />);

    await userEvent.click(await screen.findByRole('button', { name: /View roster for Morning/ }));
    const person = within(screen.getByRole('dialog')).getByRole('button', { name: 'Nguyễn An Not checked in' });
    await userEvent.click(person);
    const details = within(await screen.findByRole('dialog'));
    expect(details.getByText('Published')).toBeVisible();
    expect(details.getByText('Not checked in')).toBeVisible();
    expect(details.queryByText(/This shift has started/)).not.toBeInTheDocument();
  });

  it('keeps an inactive shift visible only when the viewed week already uses it', async () => {
    storeRoutes();
    const inactiveMorning = { ...morning, status: 'INACTIVE' };
    const unusedInactive = { ...template('t-old', 'Old shift', '10:00:00', '14:00:00'), status: 'INACTIVE' };
    routes['GET /api/schedule'] = () => json(scheduleWith());
    routes['GET /api/shifts'] = () => json([inactiveMorning, unusedInactive, evening]);
    routes['GET /api/swap-requests'] = () => json([]);
    show('/manager/schedule', <Schedule />);

    const assigned = await screen.findByRole('button', { name: /View roster for Morning/ });
    expect(assigned).toBeInTheDocument();
    expect(screen.getByText('Inactive')).toBeInTheDocument();
    expect(screen.queryByText('Old shift')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Assign staff to Morning/ })).not.toBeInTheDocument();
  });

  it('warns when published schedule history still references an inactive Zone', async () => {
    storeRoutes();
    const withInactiveZone = {
      ...scheduleWith(),
      assignments: [{
        ...scheduleWith().assignments[0],
        zones: [{ zoneId: 'z-x', zoneName: 'Old storage' }],
      }],
      coverage: [{
        workDate: day, shiftId: morning.shiftId, shiftName: 'Morning', zoneId: 'z-x', zoneName: 'Old storage',
        minStaff: 1, planned: 1, published: 1, belowMinimum: false,
      }],
    };
    routes['GET /api/schedule'] = () => json(withInactiveZone);
    routes['GET /api/shifts'] = () => json([morning]);
    routes['GET /api/swap-requests'] = () => json([]);
    show('/manager/schedule', <Schedule />);

    expect(await screen.findByText(/Published assignments in this week still reference inactive Zone: Old storage/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /View roster for Morning/ }));
    const roster = within(screen.getByRole('dialog'));
    expect(roster.getByRole('heading', { name: 'Old storage (inactive)' })).toBeVisible();
    expect(roster.getByText('1 of 1 staff')).toBeVisible();
  });

  it('assigns an eligible Staff member as a draft; ineligible ones show why', async () => {
    storeRoutes();
    routes['GET /api/schedule'] = () => json({ ...scheduleWith(), assignments: [], draftCount: 0 });
    routes['GET /api/shifts'] = () => json([morning]);
    routes['GET /api/swap-requests'] = () => json([]);
    const options: StaffOption[] = [
      { userId: 'u-cash', fullName: 'Cashier A', eligible: true, weeklyHoursAfter: 16, problems: [], specialtyName: 'Cashier', specialtyCode: 'SPC-01' },
      { userId: 'u-lan', fullName: 'Hoàng Lan', eligible: true, weeklyHoursAfter: 16, problems: [], specialtyName: 'Floor Staff', specialtyCode: 'SPC-02' },
      { userId: 'u-duc', fullName: 'Minh Đức', eligible: false, weeklyHoursAfter: 52, problems: ['Would work 52 h that week (limit 48 h).'], specialtyName: null, specialtyCode: null },
      { userId: 'u-b', fullName: 'Cashier B', specialtyName: 'Cashier', specialtyCode: 'SPC-01', eligible: false, weeklyHoursAfter: 40,
        problems: ['Cashier B is already on this shift.', 'Cashier B has no other shift overlapping Morning Shift 2026-12-25.',
          'Cashier B would work 12/8 hours on 2026-12-25. Overtime is not allowed.'] },
    ];
    routes['GET /api/schedule/staff-options'] = () => json(options);
    routes['POST /api/schedule/assignments'] = (call) => json({ ...scheduleWith().assignments[0], userId: call.body!.userId, fullName: 'Hoàng Lan' });
    show('/manager/schedule', <Schedule />);

    const dayName = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric' }).format(new Date(`${day}T12:00:00`));
    await userEvent.click(await screen.findByRole('button', { name: new RegExp(`View roster for Morning on ${dayName}`) }));
    expect(screen.queryByRole('button', { name: `Assign staff to Morning on ${dayName}` })).not.toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Assign staff to Checkout' }));
    const blocked = await screen.findByRole('radio', { name: /Minh Đức/ });
    expect(blocked).toBeDisabled();
    expect(blocked).toHaveAccessibleName(/No specialty assigned/);
    expect(screen.getByText('Exceeds 48 hours per week.')).toBeVisible();
    const assigned = screen.getByRole('radio', { name: /Cashier B/ });
    expect(assigned).toBeDisabled();
    expect(assigned).toHaveAccessibleName(/Already assigned to this shift/);
    expect(assigned).not.toHaveAccessibleName(/recommended|overlap|hours|2026/i);
    const zone = screen.getByRole('combobox', { name: 'Zone' });
    expect(zone).toHaveValue('z-b');
    expect(screen.getByRole('option', { name: 'Choose a zone' })).toBeDisabled();
    expect(screen.queryByRole('checkbox', { name: 'Checkout' })).not.toBeInTheDocument();
    expect(screen.queryByText('Old storage')).not.toBeInTheDocument();

    const cashier = screen.getByRole('radio', { name: /^Cashier A\b/ });
    await userEvent.click(cashier);
    expect(cashier).toBeChecked();
    await userEvent.selectOptions(zone, 'z-c');
    expect(cashier).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add as draft' })).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: /Hoàng Lan.*Floor Staff/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add as draft' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Hoàng Lan added as a draft');
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      path: '/api/schedule/assignments', body: { userId: 'u-lan', shiftId: morning.shiftId, workDate: day, zoneIds: ['z-c'] },
    });
  });

  it('normalizes a legacy multi-zone assignment to the first Zone when it is saved', async () => {
    storeRoutes();
    const existing = { ...scheduleWith().assignments[0], zones: [{ zoneId: 'z-b', zoneName: 'Checkout' }, { zoneId: 'z-c', zoneName: 'Produce' }] };
    routes['GET /api/schedule'] = () => json({ ...scheduleWith(), assignments: [existing] });
    routes['GET /api/shifts'] = () => json([morning]);
    routes['GET /api/swap-requests'] = () => json([]);
    routes['GET /api/schedule/staff-options'] = () => json([{ userId: existing.userId, fullName: existing.fullName, eligible: true, weeklyHoursAfter: 8, problems: [] }]);
    routes[`PATCH /api/schedule/assignments/${existing.shiftAssignmentId}`] = () => json({ ...existing, zones: [existing.zones[0]] });
    show('/manager/schedule', <Schedule />);

    await userEvent.click(await screen.findByRole('button', { name: /View roster for Morning.*1 staff · 2 zones/ }));
    const people = within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Nguyễn An Draft' });
    expect(people).toHaveLength(2);
    await userEvent.click(people[0]);
    expect(await screen.findByRole('combobox', { name: 'Zone' })).toHaveValue('z-b');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
      path: `/api/schedule/assignments/${existing.shiftAssignmentId}`, body: { zoneIds: ['z-b'] },
    }));
  });

  it('opens replacement and direct swap as separate actions from a published assignment', async () => {
    storeRoutes();
    const schedule = scheduleWith();
    const first = { ...schedule.assignments[0], status: 'SCHEDULED' };
    const second = { ...first, shiftAssignmentId: 'a-2', userId: 'u-lan', fullName: 'Hoàng Lan', shiftId: evening.shiftId, shiftName: 'Evening' };
    routes['GET /api/schedule'] = () => json({ ...schedule, assignments: [first, second] });
    routes['GET /api/shifts'] = () => json([morning, evening]);
    routes['GET /api/swap-requests'] = () => json([]);
    routes['GET /api/schedule/staff-options'] = () => json([
      { userId: second.userId, fullName: second.fullName, eligible: true, weeklyHoursAfter: 16, problems: [], specialtyName: 'Cashier', specialtyCode: 'SPC-01' },
      { userId: 'u-cleaner', fullName: 'Cleaner A', eligible: false, weeklyHoursAfter: 8, problems: ['Both Staff members must have the same assigned specialty to swap or cover a shift.'], specialtyName: 'Cleaner', specialtyCode: 'SPC-03' },
    ]);
    routes['POST /api/swap-requests/manager-direct'] = () => json({});
    show('/manager/schedule', <Schedule />);

    await userEvent.click(await screen.findByRole('button', { name: /View roster for Morning/ }));
    await userEvent.click(screen.getByRole('button', { name: /Nguyễn An/ }));
    const assignment = within(screen.getByRole('dialog'));
    await userEvent.click(assignment.getByRole('button', { name: 'Swap two shifts' }));
    const swap = within(screen.getByRole('dialog', { name: 'Swap two shifts' }));
    expect(await swap.findByText(/Nguyễn An · Morning/)).toBeVisible();
    await userEvent.click(swap.getByRole('button', { name: 'Cancel' }));

    await userEvent.click(screen.getByRole('button', { name: 'Assign replacement' }));
    expect(await screen.findByRole('radio', { name: /Cleaner A.*Specialty mismatch/ })).toBeDisabled();
    await userEvent.click(await screen.findByRole('radio', { name: /Hoàng Lan/ }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Manager assignment reason (required)' }), 'Coverage needed');
    await userEvent.click(screen.getByRole('button', { name: 'Assign cover' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      path: '/api/swap-requests/manager-direct',
      body: { type: 'COVER', requesterShiftAssignmentId: 'a-1', targetUserId: 'u-lan', targetShiftAssignmentId: null, note: 'Coverage needed' },
    }));
  });

  it('exchanges two published shifts directly from Shift changes', async () => {
    const schedule = scheduleWith();
    const first = { ...schedule.assignments[0], status: 'SCHEDULED' };
    const second = { ...first, shiftAssignmentId: 'a-2', userId: 'u-lan', fullName: 'Hoàng Lan', shiftId: evening.shiftId, shiftName: 'Evening' };
    const draft = { ...second, shiftAssignmentId: 'a-draft', status: 'DRAFT' };
    routes['GET /api/swap-requests'] = () => json([]);
    routes['GET /api/schedule'] = () => json({ ...schedule, assignments: [first, second, draft] });
    routes['POST /api/swap-requests/manager-direct'] = () => json({});
    show('/manager/swaps', <SwapRequests />);

    await userEvent.click(screen.getByRole('button', { name: 'Swap two shifts' }));
    const swap = within(screen.getByRole('dialog', { name: 'Swap two shifts' }));
    const firstShift = await swap.findByRole('combobox', { name: 'First shift' });
    expect(within(firstShift).getAllByRole('option')).toHaveLength(3);
    expect(swap.getByRole('combobox', { name: 'Second shift' })).toBeDisabled();
    await userEvent.selectOptions(firstShift, 'a-1');
    await userEvent.selectOptions(swap.getByRole('combobox', { name: 'Second shift' }), 'a-2');
    expect(swap.getByText(/Nguyễn An takes Evening.*Hoàng Lan takes Morning/)).toBeVisible();
    expect(swap.getByRole('button', { name: 'Apply direct swap' })).toBeDisabled();
    await userEvent.type(swap.getByRole('textbox', { name: 'Reason for swap (required)' }), 'Agreed coverage swap');
    await userEvent.click(swap.getByRole('button', { name: 'Apply direct swap' }));
    expect(await screen.findByText('Shifts swapped for Nguyễn An and Hoàng Lan.')).toBeVisible();
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      path: '/api/swap-requests/manager-direct',
      body: { type: 'SWAP', requesterShiftAssignmentId: 'a-1', targetUserId: 'u-lan', targetShiftAssignmentId: 'a-2', note: 'Agreed coverage swap' },
    });
  });

  it('previews the two new shifts, shows conflicts and asks for a reason only on rejection', async () => {
    const shift = (id: string, user: string, date: string) => ({
      shiftAssignmentId: id, userId: user, shiftName: 'Evening', workDate: date, startsAt: `${date}T14:00:00+07:00`, endsAt: `${date}T22:00:00+07:00`,
      zones: [{ zoneId: 'z-b', zoneName: 'Checkout' }],
    });
    const request: SwapRequest = {
      swapRequestId: 'sw-1', type: 'SWAP', status: 'PENDING_MANAGER',
      requester: { userId: 'u-thao', fullName: 'Thảo' }, requesterShift: shift('a-1', 'u-thao', day),
      target: { userId: 'u-duc', fullName: 'Minh Đức' }, targetShift: shift('a-2', 'u-duc', addDays(day, 1)),
      reasonCode: 'PERSONAL', note: 'Family dinner', createdAt: '2026-10-20T03:00:00Z', expiresAt: '2026-10-24T07:00:00Z',
      targetRespondedAt: '2026-10-20T04:00:00Z', decidedBy: null, decidedAt: null, decisionNote: null, cancelledBy: null, cancelledAt: null,
      cancellationReason: null, viewerRole: 'MANAGER', canCancel: false, canRespond: false, canDecide: true, updatedAt: '2026-10-20T04:00:00Z',
      checks: [
        { code: 'NO_OVERLAP', passed: true, message: 'Both free at the new times.' },
        { code: 'DAILY_HOURS', passed: true, message: 'Scheduled on 2026-12-18.' },
        { code: 'DECISION_DEADLINE', passed: true, message: 'Decide by (2026-12-17T03:00:00.0000000+00:00).' },
        { code: 'WEEKLY_HOURS', passed: false, message: 'Minh Đức would work 50 h (limit 48 h).' },
      ],
    };
    routes['GET /api/swap-requests/sw-1'] = () => json(request);
    routes['POST /api/swap-requests/sw-1/reject'] = (call) => json({ ...request, status: 'REJECTED', canDecide: false, decisionNote: call.body!.note, decidedAt: '2026-10-20T05:00:00Z' });
    show('/manager/swaps/sw-1', <SwapRequestDetail />, '/manager/swaps/:swapRequestId');

    expect(await screen.findByRole('heading', { name: 'Thảo ↔ Minh Đức' })).toBeInTheDocument();
    const preview = within(screen.getByRole('region', { name: 'Schedule after approval' }));
    expect(preview.getByText('Thảo')).toBeVisible();
    expect(preview.getByText('Minh Đức')).toBeVisible();
    expect(preview.getByText('Thảo').parentElement).toHaveTextContent(longDayLabel(addDays(day, 1)));
    expect(preview.getByText('Minh Đức').parentElement).toHaveTextContent(longDayLabel(day));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByText(/Minh Đức would work 50 h/)).toBeInTheDocument();
    expect(screen.getByText('Scheduling conflict')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Approve swap' })).toBeDisabled();
    expect(screen.queryByText(/Both free|DAILY_HOURS|View checks/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Due /)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Reject request' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Write a reason before rejecting');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await userEvent.type(screen.getByRole('textbox'), 'Over weekly hours');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm rejection' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Rejected.');
    expect(calls.at(-1)).toMatchObject({ path: '/api/swap-requests/sw-1/reject', body: { note: 'Over weekly hours' } });
    expect(screen.queryByRole('button', { name: 'Approve swap' })).not.toBeInTheDocument();
  });

  it('keeps a separate page for each status and restores it after closing details', async () => {
    const shift = scheduleWith().assignments[0];
    const rows = Array.from({ length: 12 }, (_, index) => ({
      swapRequestId: String(index), type: 'COVER', status: 'APPROVED', checks: [],
      requester: { fullName: `Staff ${index}` }, requesterShift: shift, createdAt: shift.startsAt,
    }));
    routes['GET /api/swap-requests'] = () => json(rows);
    routes['GET /api/swap-requests/10'] = () => json(rows[10]);
    show('/manager/swaps', <SwapRequests />);
    await userEvent.click(screen.getByRole('tab', { name: 'Approved' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Page 2 of 2')).toBeVisible();
    expect(screen.getAllByRole('article')).toHaveLength(2);
    for (const name of ['Pending requests', 'Rejected', 'Other']) {
      await userEvent.click(screen.getByRole('tab', { name }));
      expect(await screen.findByText('Page 1 of 2')).toBeVisible();
    }
    await userEvent.click(screen.getByRole('tab', { name: 'Approved' }));
    await userEvent.click((await screen.findAllByRole('link', { name: /View details/ }))[0]);
    await userEvent.click(await screen.findByRole('button', { name: 'Close dialog' }));
    expect(await screen.findByText('Page 2 of 2')).toBeVisible();
  });

  it('returns to Approved from a completed swap without showing a deadline', async () => {
    const shift = scheduleWith().assignments[0];
    const approved = {
      swapRequestId: 'approved', type: 'SWAP', status: 'APPROVED',
      requester: { fullName: 'A' }, target: { fullName: 'B' },
      requesterShift: shift, targetShift: { ...shift, workDate: monday },
      createdAt: shift.startsAt, decidedAt: shift.endsAt, decidedBy: { fullName: 'Store Manager' }, expiresAt: shift.endsAt, checks: [],
    };
    routes['GET /api/swap-requests'] = () => json([approved]);
    routes['GET /api/swap-requests/approved'] = () => json(approved);
    render(<MemoryRouter initialEntries={['/manager/swaps']}><Routes>
      <Route path="/manager/swaps" element={<SwapRequests />} />
      <Route path="/manager/swaps/:swapRequestId" element={<SwapRequestDetail />} />
    </Routes></MemoryRouter>);
    await userEvent.click(screen.getByRole('tab', { name: 'Approved' }));
    await userEvent.click(await screen.findByRole('link', { name: /View details/ }));
    const preview = await screen.findByRole('region', { name: 'Approved shifts' });
    expect(screen.getByText(`Swap · Approved on ${dateTime(approved.decidedAt)}`)).toBeInTheDocument();
    expect(screen.queryByText(/Approved by/i)).not.toBeInTheDocument();
    for (const [name, original, next] of [['A', day, monday], ['B', monday, day]]) {
      const person = within(within(preview).getByRole('region', { name }));
      expect(person.getByText('Original shift').parentElement).toHaveTextContent(longDayLabel(original));
      expect(person.getByText('New shift').parentElement).toHaveTextContent(longDayLabel(next));
    }
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve swap' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Decide before|^Due /)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: 'Approved' })).toHaveAttribute('aria-selected', 'true');
  });

  it('lets the Manager select cover when Staff asks for assistance', async () => {
    const shift = {
      shiftAssignmentId: 'a-help', userId: 'u-thao', shiftName: 'Evening', workDate: day,
      startsAt: `${day}T14:00:00+07:00`, endsAt: `${day}T22:00:00+07:00`, zones: [{ zoneId: 'z-b', zoneName: 'Checkout' }],
    };
    const request: SwapRequest = {
      swapRequestId: 'sw-help', type: 'COVER', status: 'PENDING_MANAGER', requester: { userId: 'u-thao', fullName: 'Thảo' },
      requesterShift: shift, target: null, targetShift: null, reasonCode: 'HEALTH', note: 'Could not find cover',
      createdAt: '2026-10-20T03:00:00Z', expiresAt: `${day}T14:00:00+07:00`, targetRespondedAt: null,
      decidedBy: null, decidedAt: null, decisionNote: null, cancelledBy: null, cancelledAt: null, cancellationReason: null,
      viewerRole: 'MANAGER', canCancel: false, canRespond: false, canDecide: true, checks: [], updatedAt: '2026-10-20T03:00:00Z',
    };
    routes['GET /api/swap-requests/sw-help'] = () => json(request);
    routes['GET /api/swap-requests/sw-help/manager-candidates'] = () => json({
      shiftAssignmentId: 'a-help', type: 'COVER', deadline: `${day}T14:00:00+07:00`, hiddenCount: 1,
      candidates: [{ colleague: { userId: 'u-lan', fullName: 'Hoàng Lan' }, shift: null, weeklyHoursAfter: 44, recommended: false }],
    });
    routes['POST /api/swap-requests/sw-help/assign-cover'] = (call) => json({
      ...request, status: 'APPROVED', target: { userId: 'u-lan', fullName: 'Hoàng Lan' }, canDecide: false,
      decidedAt: '2026-10-20T04:00:00Z', decisionNote: call.body!.note,
    });
    show('/manager/swaps/sw-help', <SwapRequestDetail />, '/manager/swaps/:swapRequestId');

    expect(await screen.findByRole('option', { name: 'Hoàng Lan · 44/48 h · high workload' })).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox'), 'Emergency coverage');
    await userEvent.click(screen.getByRole('button', { name: 'Assign cover' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Cover assigned');
    expect(screen.queryByText(/^Due |gives nothing back|No exchanged shift/)).not.toBeInTheDocument();
    expect(screen.getByText(/Covered by/)).toHaveTextContent('Hoàng Lan');
    expect(calls.at(-1)).toMatchObject({
      path: '/api/swap-requests/sw-help/assign-cover', body: { targetUserId: 'u-lan', note: 'Emergency coverage' },
    });
  });

  it('toggles work shift status without submitting the form', async () => {
    routes['GET /api/shifts'] = () => json([morning]);
    show('/manager/shifts', <WorkShifts />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Morning' }));
    const toggle = within(screen.getByRole('dialog')).getByRole('switch', { name: /^Active/ });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(calls.some(c => c.method === 'PUT')).toBe(false);
  });

  it('uses weekly Work Shift language and only accepts four-hour shifts', async () => {
    routes['GET /api/shifts'] = () => json([morning]);
    routes['POST /api/shifts'] = (call) => json(template('t-new', String(call.body!.name), String(call.body!.startTime), String(call.body!.endTime)));
    show('/manager/shifts', <WorkShifts />);

    expect(await screen.findByRole('heading', { name: 'Work Shifts', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Work Shifts' })).toHaveAttribute('href', '/manager/shifts');
    expect(screen.getByRole('heading', { name: /Work Shifts ·/, level: 2 })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New Work Shift' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'New Work Shift' })).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Night');
    const [start, end] = [within(dialog).getByLabelText('Start'), within(dialog).getByLabelText('End')];
    await userEvent.clear(start);
    await userEvent.type(start, '22:00');
    await userEvent.clear(end);
    await userEvent.type(end, '03:00');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Work Shift' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('A shift must last exactly 4 hours.');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await userEvent.clear(end);
    await userEvent.type(end, '02:00');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create Work Shift' }));
    await waitFor(() => expect(calls.find((call) => call.method === 'POST')).toMatchObject({ method: 'POST', body: { weekStart: monday, name: 'Night', startTime: '22:00:00', endTime: '02:00:00' } }));
    expect(await screen.findByRole('status')).toHaveTextContent('Night created');
  });

  it('filters weekly Work Shifts by active and inactive status', async () => {
    const inactive = { ...template('t-test', 'Test', '08:00:00', '16:00:00'), status: 'INACTIVE', inUse: true };
    routes['GET /api/shifts'] = () => json([morning, inactive, evening]);
    show('/manager/shifts', <WorkShifts />);

    const filter = await screen.findByRole('combobox', { name: 'Filter Work Shifts by status' });
    expect(screen.getByText('Morning')).toBeInTheDocument();
    expect(screen.getByText('Test')).toBeInTheDocument();

    await userEvent.selectOptions(filter, 'ACTIVE');
    expect(screen.getByText('Morning')).toBeInTheDocument();
    expect(screen.getByText('Evening')).toBeInTheDocument();
    expect(screen.queryByText('Test')).not.toBeInTheDocument();

    await userEvent.selectOptions(filter, 'INACTIVE');
    expect(screen.getByText('Test')).toBeInTheDocument();
    expect(screen.queryByText('Morning')).not.toBeInTheDocument();
  });

  it('formats dates as local store days', () => {
    expect(isoDate(new Date(2026, 9, 5))).toBe('2026-10-05');
    expect(weekStart(new Date(2026, 9, 25))).toBe('2026-10-19');
    expect(shiftHours('22:00', '06:00')).toBe(8);
    expect(shiftHasStarted('2026-10-28', '06:00:00', new Date('2026-10-28T06:00:00+07:00'))).toBe(true);
    expect(shiftHasStarted('2026-10-28', '14:00:00', new Date('2026-10-28T13:59:59+07:00'))).toBe(false);
  });
});
