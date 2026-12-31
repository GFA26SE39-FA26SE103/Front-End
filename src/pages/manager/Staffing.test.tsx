import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PlanStaffing, StaffingTargets } from './Staffing';
import { addDays, weekStart } from './dates';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('../../api/client', () => ({ apiFetch: fetchApi }));
afterEach(() => { fetchApi.mockReset(); });

function Path() { return <output>{useLocation().search}</output>; }

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

it('shows a roster shortcut until publication meets the specialty target', () => {
  const onRoster = vi.fn();
  const props = { shifts: [], refresh: vi.fn(), onRoster };
  const row = { id: 't', recommendationId: 'r', zoneId: 'z', zoneName: 'Checkout', specialtyId: 'c', specialty: 'Cashier',
    workDate: '2026-12-28', shiftId: 's', requiredStaff: 2, planned: 2, published: 0, capacity: 2 };
  const { rerender } = render(<StaffingTargets {...props} rows={[{ ...row, progress: 'UNDERSTAFFED' }]} />);
  expect(screen.getByText('Understaffed')).toBeVisible();
  fireEvent.click(screen.getByText('View roster'));
  expect(onRoster).toHaveBeenCalledOnce();
  rerender(<StaffingTargets {...props} rows={[{ ...row, published: 1 }]} />);
  expect(screen.getByText('Understaffed')).toBeVisible();
  fireEvent.click(screen.getByText('Cancel target'));
  rerender(<StaffingTargets {...props} rows={[{ ...row, published: 2 }]} />);
  expect(screen.getByText('Fulfilled')).toBeVisible();
  expect(screen.queryByText('Edit target')).not.toBeInTheDocument();
  expect(screen.queryByText('Cancel target')).not.toBeInTheDocument();
  expect(screen.queryByText('Confirm cancellation')).not.toBeInTheDocument();
});

it('edits a target in place and confirms cancellation in a dialog', async () => {
  const refresh = vi.fn();
  render(<StaffingTargets shifts={[]} refresh={refresh} rows={[{
    id: 't', recommendationId: 'r', zoneId: 'z', zoneName: 'Checkout', specialtyId: 'c', specialty: 'Cashier',
    workDate: '2026-12-28', shiftId: 's', requiredStaff: 1, planned: 1, published: 0, capacity: 2,
  }]} />);
  fireEvent.click(screen.getByText('Edit target'));
  fireEvent.change(screen.getByLabelText(/Total staff/), { target: { value: '2' } });
  fireEvent.click(screen.getByText('Save target'));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(fetchApi).toHaveBeenCalledWith('/api/schedule/requirements/t', {
    method: 'PATCH', body: JSON.stringify({ requiredStaff: 2, expectedRequiredStaff: 1 }),
  });
  fireEvent.click(screen.getByText('Cancel target'));
  fireEvent.click(screen.getByText('Keep target'));
  expect(fetchApi).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Cancel target'));
  fireEvent.click(screen.getByText('Confirm cancellation'));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  expect(fetchApi).toHaveBeenLastCalledWith('/api/schedule/requirements/t', { method: 'DELETE' });
});

const monday = () => addDays(weekStart(new Date()), 7);
const options = [{ zoneId: 'z', specialty: 'Cashier', zoneName: 'A', specialtyId: 'c', capacity: 1, checkout: true },
  { zoneId: 'z', specialty: 'Floor Staff', zoneName: 'A', specialtyId: 'f', capacity: null, checkout: true }];
function load(requirements: unknown[] = []) {
  fetchApi.mockResolvedValueOnce(options)
    .mockResolvedValueOnce([{ shiftId: 's', name: 'Evening', startTime: '18:00', endTime: '22:00', status: 'ACTIVE' }])
    .mockResolvedValueOnce({ requirements });
}
// 18:30 in the store on the Wednesday and Friday of an earlier week.
const records = [{ recordedAt: '2026-11-04T11:30:00Z' }, { recordedAt: '2026-11-06T11:30:00Z' }, { recordedAt: '2026-11-07T02:00:00Z' }];

it('puts the suggested role first and limits Cashiers to the counters', async () => {
  load();
  render(<MemoryRouter><PlanStaffing id="r" zone="z" coverage hour={18} role="Cashier" /></MemoryRouter>);
  fireEvent.click(screen.getByText('Plan staffing'));
  await screen.findByText(/Evening/);
  expect(screen.getByLabelText('Zone · Role')).toHaveDisplayValue('A · Cashier');
  expect(screen.getByLabelText('Total Cashier per shift')).toHaveAttribute('max', '1');
  fireEvent.change(screen.getByLabelText('Zone · Role'), { target: { value: '1' } });
  expect(screen.getByLabelText('Total Floor Staff per shift')).not.toHaveAttribute('max');
});

it('plans the weekdays on which the problem happened in one request', async () => {
  load();
  fetchApi.mockResolvedValueOnce('target');
  render(<MemoryRouter><PlanStaffing id="r" zone="z" coverage hour={18} records={records} startOpen /><Path /></MemoryRouter>);
  await screen.findByText(/Evening/);
  const days = [2, 4].map(offset => addDays(monday(), offset));
  expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2);
  fireEvent.change(screen.getByLabelText(/^Total/), { target: { value: '2' } });
  fireEvent.click(screen.getByText('Approve & open schedule'));
  expect(await screen.findByText('?date=' + days[0])).toBeInTheDocument();
  expect(fetchApi.mock.calls[3][0]).toBe('/api/manager/recommendations/r/staffing');
  expect(JSON.parse(fetchApi.mock.calls[3][1].body)).toEqual({ workDate: days[0], workDates: days, shiftId: 's', zoneId: 'z',
    specialtyId: 'f', requiredStaff: 2 });
});

it('does not plan the same day, shift and role twice', async () => {
  load([{ id: 't', recommendationId: 'other', shiftId: 's', workDate: addDays(monday(), 2), zoneId: 'z', specialtyId: 'f', requiredStaff: 1 }]);
  render(<MemoryRouter><PlanStaffing id="r" zone="z" coverage hour={18} records={records.slice(0, 1)} startOpen /></MemoryRouter>);
  expect(await screen.findByLabelText(/· planned/)).toBeDisabled();
  expect(screen.getByText('Approve & open schedule')).toBeDisabled();
});
