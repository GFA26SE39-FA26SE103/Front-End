import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { PlanStaffing } from './Staffing';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('../../api/client', () => ({ apiFetch: fetchApi }));
afterEach(() => { fetchApi.mockReset(); });

function Path() { return <output>{useLocation().search}</output>; }

it('approves only the selected total before opening the corresponding schedule', async () => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  fetchApi.mockResolvedValueOnce([{ zoneId: 'z', specialty: 'Cashier', zoneName: 'A', specialtyId: 'c', capacity: 2, checkout: true }])
    .mockResolvedValueOnce([{ shiftId: 's', name: 'Evening', startTime: '18:00', endTime: '22:00', status: 'ACTIVE' }])
    .mockResolvedValueOnce('target');
  render(<MemoryRouter><PlanStaffing id="r" zone="z" coverage hour={19} /><Path /></MemoryRouter>);
  fireEvent.click(screen.getByText('Plan staffing'));
  await screen.findByText(/Evening/);
  const workDate = (screen.getByLabelText('Date') as HTMLInputElement).value;
  expect(fetchApi).toHaveBeenCalledTimes(2);
  fireEvent.change(screen.getByLabelText(/Total staff/), { target: { value: '2' } });
  fireEvent.click(screen.getByText('Approve & open schedule'));
  await waitFor(() => expect(screen.getByText('?date=' + workDate)).toBeInTheDocument());
  expect(fetchApi).toHaveBeenCalledTimes(3);
  expect(fetchApi.mock.calls[2][0]).toBe('/api/manager/recommendations/r/staffing');
  expect(JSON.parse(fetchApi.mock.calls[2][1].body)).toEqual({ shiftId: 's', workDate, zoneId: 'z', specialtyId: 'c', requiredStaff: 2 });
});
