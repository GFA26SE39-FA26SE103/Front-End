import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { approveSwap, SHIFT_CHANGES_UPDATED } from '../api/planning';
import { saveSession } from '../auth/session';
import { ShiftChangesBadge } from './ShiftChangesBadge';

describe('Shift changes sidebar badge', () => {
  beforeEach(() => saveSession({ accessToken: 'test-token', expiresAt: '2099-01-01T00:00:00Z', user: {
    userId: 'manager-1', email: 'manager@test.invalid', fullName: 'Manager', roleId: 'manager', role: 'MANAGER', status: 'ACTIVE',
  } }, true));

  it('counts actionable requests, refreshes after approval, and hides when none remain', async () => {
    let pending = true;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'POST') { pending = false; return Response.json({}); }
      return Response.json(pending ? [
        { status: 'PENDING_MANAGER', canDecide: true },
        { status: 'EXPIRED', canDecide: false },
        { status: 'PENDING_PEER', canDecide: false },
      ] : []);
    });
    render(<MemoryRouter><ShiftChangesBadge enabled /></MemoryRouter>);
    expect(await screen.findByLabelText('1 shift change awaiting your decision')).toHaveTextContent('1');
    expect(String(fetchMock.mock.calls[0][0])).toContain('status=PENDING_MANAGER');
    await act(async () => { await approveSwap('request-1', null); });
    await waitFor(() => expect(screen.queryByLabelText(/shift changes? awaiting/)).not.toBeInTheDocument());
  });

  it('caps the count and retries without dropping the last count after a transient error', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json(Array.from({ length: 105 }, () => ({ status: 'PENDING_MANAGER', canDecide: true }))))
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValue(Response.json([]));
    render(<MemoryRouter><ShiftChangesBadge enabled /></MemoryRouter>);
    expect(await screen.findByLabelText('105 shift changes awaiting your decision')).toHaveTextContent('99+');
    act(() => window.dispatchEvent(new Event(SHIFT_CHANGES_UPDATED)));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText('105 shift changes awaiting your decision')).toBeVisible();
    act(() => window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(screen.queryByText('99+')).not.toBeInTheDocument());
  });
});
