import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSession, saveSession } from '../auth/session';
import type { AccountRecord } from '../api/accounts';
import UsersRoles from './UsersRoles';

const roles = ['ADMIN', 'OPERATOR', 'MANAGER', 'STAFF'].map((name) => ({ roleId: `role-${name}`, name }));
const specialties = [
  { specialtyId: 'specialty-queue', code: 'QUEUE', name: 'Queue Operations', description: 'Responds to queue incidents.' },
  { specialtyId: 'specialty-cleaning', code: 'CLEANING', name: 'Cleaning', description: null },
];
const account = (userId: string, role: string, status = 'ACTIVE'): AccountRecord => ({
  userId, email: `${userId}@example.test`, fullName: userId, roleId: `role-${role}`, role, status,
  specialtyId: null, specialtyCode: null, specialtyName: null,
});
const admin = account('admin', 'ADMIN');
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let users: AccountRecord[];
let writeError: { code: string; detail: string } | null;
let requests: { path: string; method: string; body: Record<string, unknown> | null; bearer: string | null }[];
let specialtyLoadFails: boolean;

function show() {
  render(<MemoryRouter initialEntries={['/admin/users']}><Routes>
    <Route path="/admin/users" element={<UsersRoles />} />
    <Route path="/login" element={<p>Signed out after access change</p>} />
  </Routes></MemoryRouter>);
}

describe('Users & Roles account integration', () => {
  const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
  const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
  beforeAll(() => {
    // jsdom has no native dialog implementation; the browser supplies modal focus/inert behavior.
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
  });
  afterAll(() => {
    for (const [method, descriptor] of [['showModal', originalShowModal], ['close', originalClose]] as const) {
      if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, method, descriptor);
      else Reflect.deleteProperty(HTMLDialogElement.prototype, method);
    }
  });
  beforeEach(() => {
    users = [admin, account('second-admin', 'ADMIN'), account('operator', 'OPERATOR')];
    writeError = null;
    specialtyLoadFails = false;
    requests = [];
    saveSession({ accessToken: 'admin-token', expiresAt: '2099-01-01T00:00:00Z', user: admin }, true);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
      requests.push({ path, method, body, bearer: new Headers(init?.headers).get('Authorization') });
      if (method === 'GET' && path === '/api/users') return json(users);
      if (method === 'GET' && path === '/api/roles') return json(roles);
      if (method === 'GET' && path === '/api/staff-specialties') return specialtyLoadFails ? json({ detail: 'Unavailable' }, 503) : json(specialties);
      if (writeError) return json(writeError, 409);
      if (method === 'POST' && path === '/api/users' && body) {
        const specialty = specialties.find((item) => item.specialtyId === body.specialtyId);
        const created = {
          ...account('created', roles.find((role) => role.roleId === body.roleId)!.name),
          email: String(body.email), fullName: String(body.fullName), status: 'PENDING_ACTIVATION', mustChangePassword: true, invitationEmailStatus: 'SENT' as const,
          specialtyId: specialty?.specialtyId ?? null, specialtyCode: specialty?.code ?? null, specialtyName: specialty?.name ?? null,
        };
        users = [...users, created];
        return json(created, 201);
      }
      const id = path.split('/')[3];
      const current = users.find((user) => user.userId === id);
      if (current && method === 'POST' && path.endsWith('/resend-invitation')) {
        const updated = { ...current, invitationEmailStatus: 'SENT' as const };
        users = users.map(user => user.userId === id ? updated : user);
        return json(updated);
      }
      if (current && method === 'PATCH' && body) {
        const specialty = specialties.find((item) => item.specialtyId === body.specialtyId);
        const updated = {
          ...current, fullName: String(body.fullName), roleId: String(body.roleId), role: roles.find((role) => role.roleId === body.roleId)!.name,
          specialtyId: specialty?.specialtyId ?? null, specialtyCode: specialty?.code ?? null, specialtyName: specialty?.name ?? null,
        };
        users = users.map((user) => user.userId === id ? updated : user);
        return json(updated);
      }
      if (current && method === 'POST' && /\/(enable|disable)$/.test(path)) {
        const updated = { ...current, status: path.endsWith('/enable') ? 'ACTIVE' : 'DISABLED' };
        users = users.map((user) => user.userId === id ? updated : user);
        return json(updated);
      }
      return json({ code: 'UNEXPECTED_REQUEST' }, 500);
    });
  });

  it('creates an invitation without a password and edits the existing account', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('button', { name: 'Edit operator@example.test' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Invite|Save permissions/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await user.type(screen.getByLabelText('Full name'), 'New Operator');
    await user.type(screen.getByLabelText('Email'), 'new@example.test');
    await user.selectOptions(screen.getByLabelText('Role'), 'role-OPERATOR');
    await user.click(screen.getAllByRole('button', { name: 'Create account' })[1]);
    await screen.findByText('Account invitation sent.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(requests.find((request) => request.method === 'POST' && request.path === '/api/users')).toMatchObject({
      bearer: 'Bearer admin-token', body: { email: 'new@example.test', fullName: 'New Operator', roleId: 'role-OPERATOR', specialtyId: null },
    });
    expect(screen.queryByLabelText(/Password/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit new@example.test' }));
    expect(screen.getByLabelText('Email')).toHaveAttribute('readonly');
    await user.clear(screen.getByLabelText('Full name'));
    await user.type(screen.getByLabelText('Full name'), 'New Manager');
    await user.selectOptions(screen.getByLabelText('Role'), 'role-MANAGER');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    if (screen.queryByRole('button', { name: 'Save role change' })) await user.click(screen.getByRole('button', { name: 'Save role change' }));
    await screen.findByText('Account changes saved.');
    expect(requests.find((request) => request.method === 'PATCH')).toMatchObject({ path: '/api/users/created', body: { fullName: 'New Manager', roleId: 'role-MANAGER', specialtyId: null } });
  });

  it('loads Staff specialties and sends the selected specialty when creating a Staff account', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('button', { name: 'Create account' });
    expect(requests.some((request) => request.path === '/api/staff-specialties' && request.method === 'GET')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByLabelText('Staff specialty')).toBeVisible();
    await user.type(screen.getByLabelText('Full name'), 'Queue Staff');
    await user.type(screen.getByLabelText('Email'), 'queue.staff@example.test');
    expect(screen.queryByText('Please select a specialty')).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Create account' })[1]);
    expect(screen.getByText('Please select a specialty')).toBeVisible();
    expect(requests.some((request) => request.method === 'POST' && request.path === '/api/users')).toBe(false);
    await user.selectOptions(screen.getByLabelText('Staff specialty'), 'specialty-queue');
    expect(screen.queryByText('Please select a specialty')).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Create account' })[1]);
    await screen.findByText('Account invitation sent.');
    expect(requests.find((request) => request.method === 'POST' && request.path === '/api/users')).toMatchObject({
      body: { roleId: 'role-STAFF', specialtyId: 'specialty-queue' },
    });
    expect(screen.getByRole('cell', { name: 'Queue Operations' })).toBeVisible();
  });

  it('clears a Staff specialty when changing the account to a non-Staff role', async () => {
    const user = userEvent.setup();
    users = [...users, {
      ...account('queue-staff', 'STAFF'),
      specialtyId: 'specialty-queue', specialtyCode: 'QUEUE', specialtyName: 'Queue Operations',
    }];
    show();
    await screen.findByRole('button', { name: 'Edit queue-staff@example.test' });
    await user.click(screen.getByRole('button', { name: 'Edit queue-staff@example.test' }));
    expect(screen.getByLabelText('Staff specialty')).toHaveValue('specialty-queue');
    await user.selectOptions(screen.getByLabelText('Role'), 'role-MANAGER');
    expect(screen.queryByLabelText('Staff specialty')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    if (screen.queryByRole('button', { name: 'Save role change' })) await user.click(screen.getByRole('button', { name: 'Save role change' }));
    await screen.findByText('Account changes saved.');
    expect(requests.find((request) => request.method === 'PATCH' && request.path === '/api/users/queue-staff')).toMatchObject({
      body: { roleId: 'role-MANAGER', specialtyId: null },
    });
  });

  it('blocks account editing when the specialty catalog cannot be loaded', async () => {
    specialtyLoadFails = true;
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Unavailable');
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
  });

  it('disables and re-enables an account', async () => {
    const user = userEvent.setup();
    users = [...users, { ...account('created', 'MANAGER'), email: 'new@example.test', fullName: 'New Manager' }];
    show();
    await screen.findByRole('button', { name: 'Edit new@example.test' });
    await user.click(screen.getByRole('button', { name: 'Edit new@example.test' }));
    await user.click(screen.getByRole('button', { name: 'Disable account' }));
    if (screen.queryByRole('button', { name: 'Confirm disable' })) await user.click(screen.getByRole('button', { name: 'Confirm disable' }));
    await screen.findByText('Account disabled. Existing sessions can no longer access the system.');
    await user.click(screen.getByRole('button', { name: 'Edit new@example.test' }));
    await screen.findByRole('button', { name: 'Enable account' });
    await user.click(screen.getByRole('button', { name: 'Enable account' }));
    if (screen.queryByRole('button', { name: 'Confirm enable' })) await user.click(screen.getByRole('button', { name: 'Confirm enable' }));
    await screen.findByText('Account enabled.');
    expect(requests.filter((request) => request.path.startsWith('/api/users/created') && request.method === 'POST').map((request) => request.path))
      .toEqual(['/api/users/created/disable', '/api/users/created/enable']);
  });

  it('preserves the draft and shows duplicate-email errors, then allows retry', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('button', { name: 'Edit operator@example.test' });
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await user.type(screen.getByLabelText('Full name'), 'Keep my draft');
    await user.type(screen.getByLabelText('Email'), 'admin@example.test');
    // A new account defaults to Staff, which needs a specialty before the form submits.
    await user.selectOptions(screen.getByLabelText('Staff specialty'), 'specialty-queue');
    writeError = { code: 'DUPLICATE', detail: 'Duplicate account' };
    await user.click(screen.getAllByRole('button', { name: 'Create account' })[1]);
    expect(await screen.findByRole('alert')).toHaveTextContent('An account with this email already exists.');
    expect(screen.getByLabelText('Full name')).toHaveValue('Keep my draft');
    expect(screen.queryByLabelText(/Password/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit created@example.test' })).not.toBeInTheDocument();
    writeError = null;
    await user.clear(screen.getByLabelText('Email'));
    await user.type(screen.getByLabelText('Email'), 'retry@example.test');
    await user.click(screen.getAllByRole('button', { name: 'Create account' })[1]);
    await screen.findByText('Account invitation sent.');
  });

  it('resends invitations only for accounts still awaiting password setup', async () => {
    const user = userEvent.setup();
    users.push({ ...account('pending', 'STAFF', 'PENDING_ACTIVATION'), mustChangePassword: true, invitationEmailStatus: 'UNCONFIRMED' });
    show();
    await screen.findByRole('button', { name: 'Edit pending@example.test' });
    expect(screen.getByText(/Password change required/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Edit pending@example.test' }));
    await user.click(screen.getByRole('button', { name: 'Resend account invitation' }));
    if (screen.queryByRole('button', { name: 'Send new invitation' })) await user.click(screen.getByRole('button', { name: 'Send new invitation' }));
    await screen.findByText('A new account invitation was sent. The previous temporary password no longer works.');
    expect(requests.find(request => request.path.endsWith('/resend-invitation'))?.bearer).toBe('Bearer admin-token');
    await user.click(screen.getByRole('button', { name: 'Edit operator@example.test' }));
    expect(screen.queryByRole('button', { name: 'Resend account invitation' })).not.toBeInTheDocument();
  });

  it('pages ten accounts and combines name or email with role and specialty filters', async () => {
    const user = userEvent.setup();
    users = [admin, ...Array.from({ length: 10 }, (_, i) => account('member' + i, 'OPERATOR')),
      { ...account('alice', 'STAFF'), specialtyId: 'specialty-queue', specialtyName: 'Queue Operations' }];
    show();
    await screen.findByText('Page 1 of 2');
    expect(screen.getAllByRole('button', { name: /^Edit / })).toHaveLength(10);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('alice')).toBeVisible();
    await user.selectOptions(screen.getByLabelText('Filter by role'), 'role-STAFF');
    expect(screen.getByText('Page 1 of 1')).toBeVisible();
    await user.selectOptions(screen.getByLabelText('Filter by specialty'), 'specialty-cleaning');
    expect(screen.queryByText('alice')).toBeNull();
    await user.selectOptions(screen.getByLabelText('Filter by specialty'), 'specialty-queue');
    const search = screen.getByLabelText('Search accounts');
    await user.type(search, 'Queue');
    expect(screen.queryByText('alice')).toBeNull();
    await user.clear(search);
    await user.type(search, 'ICE@');
    expect(screen.getByText('alice')).toBeVisible();
  });

  it('protects the last active Admin in the UI', async () => {
    const user = userEvent.setup();
    users = [admin, account('operator', 'OPERATOR')];
    show();
    await screen.findByRole('button', { name: 'Edit operator@example.test' });
    await user.click(screen.getByRole('button', { name: 'Edit admin@example.test' }));
    expect(screen.getByRole('button', { name: 'Disable account' })).toBeDisabled();
    expect(screen.getByLabelText('Role')).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    if (screen.queryByRole('button', { name: 'Discard changes' })) await user.click(screen.getByRole('button', { name: 'Discard changes' }));
  });

  it('handles a backend rejection after a concurrent admin change', async () => {
    const user = userEvent.setup();
    users = [admin, account('second-admin', 'ADMIN')];
    show();
    await screen.findByRole('button', { name: 'Edit second-admin@example.test' });
    await user.click(screen.getByRole('button', { name: 'Edit admin@example.test' }));
    writeError = { code: 'LAST_ACTIVE_ADMIN', detail: 'Last Admin' };
    await user.click(screen.getByRole('button', { name: 'Disable account' }));
    if (screen.queryByRole('button', { name: 'Confirm disable' })) await user.click(screen.getByRole('button', { name: 'Confirm disable' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('last active Administrator cannot be disabled');
    expect(loadSession()).not.toBeNull();
  });

  it.each(['role', 'status'])('clears the session immediately after changing its own %s', async (change) => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('button', { name: 'Edit second-admin@example.test' });
    await user.click(screen.getByRole('button', { name: 'Edit admin@example.test' }));
    if (change === 'role') {
      await user.selectOptions(screen.getByLabelText('Role'), 'role-MANAGER');
      await user.click(screen.getByRole('button', { name: 'Save changes' }));
    if (screen.queryByRole('button', { name: 'Save role change' })) await user.click(screen.getByRole('button', { name: 'Save role change' }));
    } else await user.click(screen.getByRole('button', { name: 'Disable account' }));
    if (screen.queryByRole('button', { name: 'Confirm disable' })) await user.click(screen.getByRole('button', { name: 'Confirm disable' }));
    await screen.findByText('Signed out after access change');
    expect(loadSession()).toBeNull();
  });

  it('updates its own display name without changing Remember me storage', async () => {
    const user = userEvent.setup();
    saveSession({ accessToken: 'admin-token', expiresAt: '2099-01-01T00:00:00Z', user: admin }, false);
    show();
    await screen.findByRole('button', { name: 'Edit second-admin@example.test' });
    await user.click(screen.getByRole('button', { name: 'Edit admin@example.test' }));
    await user.clear(screen.getByLabelText('Full name'));
    await user.type(screen.getByLabelText('Full name'), 'Renamed Admin');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    if (screen.queryByRole('button', { name: 'Save role change' })) await user.click(screen.getByRole('button', { name: 'Save role change' }));
    await waitFor(() => expect(loadSession()?.user.fullName).toBe('Renamed Admin'));
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(1);
  });

  it('can retry a failed initial load and signs out with token storage cleared', async () => {
    const user = userEvent.setup();
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('offline'));
    show();
    await screen.findByRole('button', { name: 'Retry loading accounts' });
    await user.click(screen.getByRole('button', { name: 'Retry loading accounts' }));
    await screen.findByRole('button', { name: 'Edit operator@example.test' });
    await user.click(screen.getByRole('button', { name: 'Logout' }));
    expect(loadSession()).toBeNull();
  });

  it('keeps edited account details when a discard prompt is rejected', async () => {
    const user = userEvent.setup(); show();
    await user.click(await screen.findByRole('button', { name: 'Edit operator@example.test' }));
    await user.clear(screen.getByLabelText('Full name'));
    await user.type(screen.getByLabelText('Full name'), 'Keep this name');
    await user.click(screen.getByRole('button', { name: 'Disable account' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Full name')).toHaveValue('Keep this name');
    expect(requests.every(request => request.method === 'GET')).toBe(true);
  });

  it('opens only on request and Cancel discards create and edit drafts without an API write', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('button', { name: 'Edit operator@example.test' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Roles' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await user.type(screen.getByLabelText('Full name'), 'Discard name');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    if (screen.queryByRole('button', { name: 'Discard changes' })) await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create account' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByLabelText('Full name')).toHaveValue('');
    expect(screen.queryByLabelText(/Password/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    if (screen.queryByRole('button', { name: 'Discard changes' })) await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    await user.click(screen.getByRole('button', { name: 'Edit operator@example.test' }));
    expect(screen.getByRole('dialog', { name: 'Edit account' })).toBeVisible();
    await user.clear(screen.getByLabelText('Full name'));
    await user.type(screen.getByLabelText('Full name'), 'Discard edit');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    if (screen.queryByRole('button', { name: 'Discard changes' })) await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    await user.click(screen.getByRole('button', { name: 'Edit operator@example.test' }));
    expect(screen.getByLabelText('Full name')).toHaveValue('operator');
    await user.click(screen.getByRole('button', { name: 'Close account form' }));
    expect(requests.every((request) => request.method === 'GET')).toBe(true);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('treats native Escape cancellation like Cancel', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('button', { name: 'Edit operator@example.test' });
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();
    await screen.findByRole('button', { name: 'Edit operator@example.test' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not open a creation form automatically for an empty account list', async () => {
    users = [];
    show();
    await screen.findByText('No accounts yet. Create an account to get started.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('prevents closing a submitted form while its write is pending', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByRole('button', { name: 'Edit operator@example.test' });
    await user.click(screen.getByRole('button', { name: 'Edit operator@example.test' }));
    let finish!: (response: Response) => void;
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    if (screen.queryByRole('button', { name: 'Save role change' })) await user.click(screen.getByRole('button', { name: 'Save role change' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Close account form' })).toBeDisabled();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.getByRole('dialog')).toBeVisible();
    finish(json(account('operator', 'OPERATOR')));
    await screen.findByText('Account changes saved.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
