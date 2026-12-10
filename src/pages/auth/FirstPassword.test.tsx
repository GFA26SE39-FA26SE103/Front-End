import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { clearInitialChallenge, getInitialChallenge, signIn } from '../../api/auth';
import { loadSession, saveSession } from '../../auth/session';
import FirstPassword from './FirstPassword';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const user = { userId: 'pending', roleId: 'role-staff', email: 'new@example.test', fullName: 'New user', role: 'STAFF', status: 'PENDING_ACTIVATION' };
let writes: Record<string, unknown>[];
let rejectProof: boolean;
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); clearInitialChallenge(); writes = []; rejectProof = false;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input).endsWith('/api/auth/login')) return json({ accessToken: '', expiresAt: '2099-01-01T00:00:00Z', user, passwordChangeRequired: true, passwordChangeToken: 'private-setup-proof' });
    if (String(input).endsWith('/api/auth/first-password')) {
      writes.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return rejectProof ? json({ code: 'INITIAL_PASSWORD_INVALID', detail: 'Sign in again with your latest temporary password.' }, 400) : new Response(null, { status: 204 });
    }
    throw new Error('Unexpected request');
  });
});
const show = () => render(<MemoryRouter><FirstPassword /></MemoryRouter>);

it('does not save a normal session when temporary credentials are accepted', async () => {
  saveSession({ accessToken: 'old-access', expiresAt: '2099-01-01T00:00:00Z', user: { ...user, status: 'ACTIVE' } }, true);
  expect(await signIn(user.email, 'Temporary-password!', true)).toBe('password-change-required');
  expect(loadSession()).toBeNull();
  expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
  expect(getInitialChallenge()?.token).toBe('private-setup-proof');
});

it('validates confirmation and completes setup using the restricted proof, then asks the user to sign in', async () => {
  await signIn(user.email, 'Temporary-password!', true); show();
  const input = userEvent.setup();
  await input.type(screen.getByLabelText('New password'), 'My-private-password!');
  await input.type(screen.getByLabelText('Confirm password'), 'different!');
  await input.click(screen.getByRole('button', { name: 'Save new password' }));
  expect(screen.getByRole('alert')).toHaveTextContent('The passwords do not match.');
  expect(writes).toHaveLength(0);
  await input.clear(screen.getByLabelText('Confirm password'));
  await input.type(screen.getByLabelText('Confirm password'), 'My-private-password!');
  await input.click(screen.getByRole('button', { name: 'Save new password' }));
  await screen.findByRole('heading', { name: 'Your password is ready' });
  expect(writes).toEqual([{ token: 'private-setup-proof', password: 'My-private-password!', confirmPassword: 'My-private-password!' }]);
  expect(getInitialChallenge()).toBeNull(); expect(loadSession()).toBeNull();
});

it('cannot complete setup without a temporary-password login', () => {
  show(); expect(screen.getByText(/Sign in with the temporary password/)).toBeVisible();
  expect(screen.queryByLabelText('New password')).not.toBeInTheDocument();
});

it('rejects an expired or superseded proof without granting access', async () => {
  await signIn(user.email, 'Temporary-password!', false); rejectProof = true; show();
  const input = userEvent.setup();
  await input.type(screen.getByLabelText('New password'), 'My-private-password!');
  await input.type(screen.getByLabelText('Confirm password'), 'My-private-password!');
  await input.click(screen.getByRole('button', { name: 'Save new password' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Sign in again with your latest temporary password.');
  expect(getInitialChallenge()).toBeNull(); expect(loadSession()).toBeNull();
});
