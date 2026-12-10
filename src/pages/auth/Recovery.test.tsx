import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForgotPassword, PasswordUpdated, ResetLinkExpired, ResetLinkSent, SetNewPassword } from './Recovery';
import { requestPasswordReset, resetPassword, validateResetToken } from '../../api/passwordRecovery';
import { ApiError } from '../../api/client';
import { loadSession, saveSession } from '../../auth/session';

vi.mock('../../api/passwordRecovery', async (original) => ({
  ...await original<typeof import('../../api/passwordRecovery')>(),
  requestPasswordReset: vi.fn(), resetPassword: vi.fn(), validateResetToken: vi.fn(),
}));

function Location() {
  const location = useLocation();
  return <span data-testid="recovery-location">{location.pathname}{location.search}{location.hash}</span>;
}
function show(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/forgot-password" element={<ForgotPassword />} />
    <Route path="/forgot-password/sent" element={<ResetLinkSent />} />
    <Route path="/reset-password" element={<SetNewPassword />} />
    <Route path="/reset-password/done" element={<PasswordUpdated />} />
    <Route path="/reset-password/expired" element={<ResetLinkExpired />} />
  </Routes><Location /></MemoryRouter>);
}

describe('real password recovery screens', () => {
  beforeEach(() => {
    vi.mocked(requestPasswordReset).mockReset().mockResolvedValue({ message: 'Accepted' });
    vi.mocked(resetPassword).mockReset().mockResolvedValue(undefined);
    vi.mocked(validateResetToken).mockReset().mockResolvedValue({ serverTime: '2026-12-10T10:00:00Z', expiresAt: '2026-12-10T10:15:00Z' });
  });

  it('waits for real request success before showing the generic inbox screen', async () => {
    const user = userEvent.setup(); show('/forgot-password');
    await user.type(screen.getByRole('textbox', { name: /Email/ }), 'owner@example.test');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(requestPasswordReset).toHaveBeenCalledWith('owner@example.test');
    await screen.findByRole('heading', { name: 'Check your inbox' });
    expect(screen.queryByText(/Demo:/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Resend in/ })).toBeDisabled();
  });

  it('shows delivery-service errors instead of pretending email was sent', async () => {
    vi.mocked(requestPasswordReset).mockRejectedValue(new ApiError(503, 'PASSWORD_RECOVERY_UNAVAILABLE', 'Unavailable'));
    const user = userEvent.setup(); show('/forgot-password');
    await user.type(screen.getByRole('textbox', { name: /Email/ }), 'owner@example.test');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/temporarily unavailable/);
    expect(screen.getByTestId('recovery-location')).toHaveTextContent(/^\/forgot-password$/);
    expect(screen.getByRole('button', { name: 'Send reset link' })).toBeEnabled();
  });

  it('does not allow opening the reset form without a token', async () => {
    show('/reset-password');
    await screen.findByRole('heading', { name: 'Reset link expired' });
    expect(validateResetToken).not.toHaveBeenCalled();
  });

  it('rejects used or expired tokens using the server result', async () => {
    vi.mocked(validateResetToken).mockRejectedValue(new ApiError(400, 'RESET_LINK_INVALID', 'Invalid'));
    show('/reset-password#token=used-token');
    await screen.findByRole('heading', { name: 'Reset link expired' });
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it('clears the token from the URL, uses the existing password policy and waits for server reset', async () => {
    saveSession({ accessToken: 'old-session', expiresAt: '2099-01-01T00:00:00Z', user: {
      userId: 'user', email: 'owner@example.test', roleId: 'role', role: 'STAFF', fullName: 'Owner', status: 'ACTIVE',
    } }, true);
    const user = userEvent.setup(); show('/reset-password#token=private-token');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update password' })).toBeEnabled());
    expect(screen.getByTestId('recovery-location')).toHaveTextContent(/^\/reset-password$/);
    expect(screen.getByText('Reset link expires in 15:00')).toBeInTheDocument();
    await user.type(screen.getByLabelText('New password'), 'lowercase!');
    await user.type(screen.getByLabelText('Confirm password'), 'lowercase!');
    await user.click(screen.getByRole('button', { name: 'Update password' }));
    expect(resetPassword).toHaveBeenCalledWith('private-token', 'lowercase!', 'lowercase!');
    await screen.findByRole('heading', { name: 'Password updated' });
    expect(loadSession()).toBeNull();
  });

  it('does not submit a mismatched confirmation', async () => {
    const user = userEvent.setup(); show('/reset-password#token=valid-token');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update password' })).toBeEnabled());
    await user.type(screen.getByLabelText('New password'), 'password!');
    await user.type(screen.getByLabelText('Confirm password'), 'different!');
    await user.click(screen.getByRole('button', { name: 'Update password' }));
    expect(screen.getByRole('alert')).toHaveTextContent('The two passwords do not match.');
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it('lets the user retry a transient link-check failure without exposing the token', async () => {
    vi.mocked(validateResetToken).mockRejectedValueOnce(new TypeError('Network error'));
    const user = userEvent.setup(); show('/reset-password#token=private-token');
    await user.click(await screen.findByRole('button', { name: 'Retry checking link' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update password' })).toBeEnabled());
    expect(validateResetToken).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('recovery-location')).not.toHaveTextContent('private-token');
  });
});
