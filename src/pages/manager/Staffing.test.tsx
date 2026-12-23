import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PlanStaffing, StaffingTargets } from './Staffing';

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

it('opens the schedule without rewriting a fulfilled target from Plan staffing', async () => {
  fetchApi.mockResolvedValueOnce([{ zoneId: 'z', specialty: 'Cashier', zoneName: 'A', specialtyId: 'c', capacity: 2, checkout: true }])
    .mockResolvedValueOnce([{ shiftId: 's', name: 'Evening', startTime: '18:00', endTime: '22:00', status: 'ACTIVE' }])
    .mockImplementationOnce(async (path: string) => ({ requirements: [
      { id: 't', recommendationId: 'r', shiftId: 's', workDate: new URL(path, 'http://localhost').searchParams.get('from'),
        zoneId: 'z', specialtyId: 'c', requiredStaff: 2, published: 2, progress: 'FULFILLED' },
    ] }));
  render(<MemoryRouter><PlanStaffing id="r" zone="z" coverage hour={19} /><Path /></MemoryRouter>);
  fireEvent.click(screen.getByText('Plan staffing'));
  expect(await screen.findByText('Fulfilled')).toBeVisible();
  expect(screen.getByLabelText(/Total staff/)).toBeDisabled();
  fireEvent.click(screen.getByText('Open schedule'));
  await screen.findByText(/^\?date=/);
  expect(fetchApi).toHaveBeenCalledTimes(3);
});

it('loads the approved total from Schedule and updates it instead of creating a duplicate', async () => {
  fetchApi.mockResolvedValueOnce([{ zoneId: 'z', specialty: 'Cashier', zoneName: 'A', specialtyId: 'c', capacity: 2, checkout: true }])
    .mockResolvedValueOnce([{ shiftId: 's', name: 'Evening', startTime: '18:00', endTime: '22:00', status: 'ACTIVE' }])
    .mockImplementationOnce(async (path: string) => ({ requirements: [
      { id: 't', recommendationId: 'r', shiftId: 's', workDate: new URL(path, 'http://localhost').searchParams.get('from'),
        zoneId: 'z', specialtyId: 'c', requiredStaff: 2 },
    ] }));
  render(<MemoryRouter><PlanStaffing id="r" zone="z" coverage hour={19} /><Path /></MemoryRouter>);
  fireEvent.click(screen.getByText('Plan staffing'));
  await screen.findByText('Update & open schedule');
  expect(screen.getByLabelText(/Total staff/)).toHaveValue(2);
  fireEvent.change(screen.getByLabelText(/Total staff/), { target: { value: '1' } });
  fireEvent.click(screen.getByText('Update & open schedule'));
  await waitFor(() => expect(fetchApi).toHaveBeenLastCalledWith('/api/schedule/requirements/t', {
    method: 'PATCH', body: JSON.stringify({ requiredStaff: 1, expectedRequiredStaff: 2 }),
  }));
});

it('defaults to queue support at a single cashier position', async () => {
  fetchApi.mockResolvedValueOnce([{ zoneId: 'z', specialty: 'Cashier', zoneName: 'A', specialtyId: 'c', capacity: 1, checkout: true },
    { zoneId: 'z', specialty: 'Floor Staff', zoneName: 'A', specialtyId: 'f', capacity: null, checkout: true }])
    .mockResolvedValueOnce([{ shiftId: 's', name: 'Evening', startTime: '18:00', endTime: '22:00', status: 'ACTIVE' }])
    .mockResolvedValueOnce({ requirements: [] });
  render(<MemoryRouter><PlanStaffing id="r" zone="z" coverage hour={18} /><Path /></MemoryRouter>);
  fireEvent.click(screen.getByText('Plan staffing'));
  await screen.findByText(/Evening/);
  expect(screen.getByLabelText(/Zone · Specialty/)).toHaveDisplayValue(/Floor Staff/);
  fireEvent.change(screen.getByLabelText(/Zone · Specialty/), { target: { value: '1' } });
  expect(screen.getByLabelText(/Total staff/)).toHaveAttribute('max', '1');
});

it('approves only the selected total before opening the corresponding schedule', async () => {
  fetchApi.mockResolvedValueOnce([{ zoneId: 'z', specialty: 'Cashier', zoneName: 'A', specialtyId: 'c', capacity: 2, checkout: true },
    { zoneId: 'z', specialty: 'Floor Staff', zoneName: 'A', specialtyId: 'f', capacity: null, checkout: true }])
    .mockResolvedValueOnce([{ shiftId: 's', name: 'Evening', startTime: '18:00', endTime: '22:00', status: 'ACTIVE' }])
    .mockResolvedValueOnce({ requirements: [] })
    .mockResolvedValueOnce('target');
  render(<MemoryRouter><PlanStaffing id="r" zone="z" coverage hour={19} /><Path /></MemoryRouter>);
  fireEvent.click(screen.getByText('Plan staffing'));
  await screen.findByText(/Evening/);
  const total = screen.getByLabelText(/Total staff/);
  expect(total).toHaveAttribute('max', '2');
  expect(total).toHaveAccessibleDescription('2 configured counters · Up to 2 cashiers in total');
  const role = screen.getByLabelText(/Zone · Specialty/);
  fireEvent.change(role, { target: { value: '1' } });
  expect(total).not.toHaveAttribute('max');
  expect(total).toHaveAccessibleDescription(/do not count toward the cashier target/);
  fireEvent.change(role, { target: { value: '0' } });
  const workDate = (screen.getByLabelText('Date') as HTMLInputElement).value;
  expect(fetchApi).toHaveBeenCalledTimes(3);
  fireEvent.change(screen.getByLabelText(/Total staff/), { target: { value: '2' } });
  fireEvent.click(screen.getByText('Approve & open schedule'));
  await waitFor(() => expect(screen.getByText('?date=' + workDate)).toBeInTheDocument());
  expect(fetchApi).toHaveBeenCalledTimes(4);
  expect(fetchApi.mock.calls[3][0]).toBe('/api/manager/recommendations/r/staffing');
  expect(JSON.parse(fetchApi.mock.calls[3][1].body)).toEqual({ shiftId: 's', workDate, zoneId: 'z', specialtyId: 'c', requiredStaff: 2 });
});
