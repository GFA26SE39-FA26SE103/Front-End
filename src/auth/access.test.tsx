vi.mock('../pages/operator/OperatorSurveillance', () => ({ default: () => <h1>Surveillance screen</h1> }));
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { getCurrentUser, renewSession, signIn } from '../api/auth';
import { ApiError } from '../api/client';
import { AdminLayout } from '../components/AdminLayout';
import { clearSession, loadSession, saveSession, type AuthUser } from './session';

vi.mock('../api/auth', () => ({ getCurrentUser: vi.fn(), renewSession: vi.fn(), signIn: vi.fn(), MAX_FAILED_ATTEMPTS: 5, LOCK_SECONDS: 900 }));
vi.mock('../pages/SetupHealth', () => ({ default: () => <AdminLayout title="Dashboard" subtitle="Setup"><p>Admin dashboard content</p></AdminLayout> }));
vi.mock('../pages/UsersRoles', () => ({ default: () => <p>Account admin content</p> }));
vi.mock('../pages/manager/Dashboard', () => ({ default: () => <h1>Manager dashboard screen</h1> }));
vi.mock('../pages/admin/ResponsePolicies', () => ({ default: () => <h1>Response policies screen</h1> }));
vi.mock('../pages/operator/OperatorFloorMap', () => ({
  default: ({ workspace = 'operator' }: { workspace?: string }) => (
    <h1>{workspace === 'admin' ? 'Admin live floor map screen' : workspace === 'manager' ? 'Manager floor map screen' : 'Floor map screen'}</h1>
  ),
}));
vi.mock('../pages/operator/OperatorCameraLive', () => ({
  default: ({ workspace = 'operator' }: { workspace?: string }) => <h1>{workspace === 'admin' ? 'Admin live camera screen' : 'Camera live screen'}</h1>,
}));

const makeUser = (role = 'ADMIN', status = 'ACTIVE'): AuthUser => ({
  userId: 'user-1', email: 'account@example.test', fullName: 'Test Account', roleId: `role-${role}`, role, status,
});
function session(user: AuthUser, expiresAt = '2099-01-01T00:00:00Z') {
  saveSession({ accessToken: 'signed-token', expiresAt, user }, true);
}
function Location() {
  const { pathname, search } = useLocation();
  return <span data-testid="location">{pathname}{search}</span>;
}
function show(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><App /><Location /></MemoryRouter>);
}

describe('role routing and authenticated access', () => {
  beforeEach(() => {
    vi.mocked(getCurrentUser).mockReset().mockResolvedValue(makeUser());
    vi.mocked(signIn).mockReset();
    vi.mocked(renewSession).mockReset().mockImplementation(async () => loadSession()!);
  });
  afterEach(() => vi.useRealTimers());

  it.each(['/', '/admin/users', '/manager/schedule', '/operator/floor-map'])(
    'shows normal sign-in for a first-time visitor at %s without claiming the session expired', async (path) => {
      show(path);
      await screen.findByRole('heading', { name: /^Sign in$/ });
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/login$/);
      expect(screen.queryByText('Session expired')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Sign in$/ })).toBeInTheDocument();
      expect(getCurrentUser).not.toHaveBeenCalled();
      expect(loadSession()).toBeNull();
    },
  );

  it('still reports an expired saved session when opening the site again', async () => {
    session(makeUser(), '2000-01-01T00:00:00Z');
    show('/');
    await screen.findByText('Session expired');
    expect(screen.getByTestId('location')).toHaveTextContent('/login?reason=session-expired');
    expect(getCurrentUser).not.toHaveBeenCalled();
    expect(loadSession()).toBeNull();
  });

  it.each([
    ['ADMIN', '/admin/dashboard', 'Dashboard'],
    ['OPERATOR', '/operator/surveillance', 'Surveillance screen'],
    ['MANAGER', '/manager/dashboard', 'Manager dashboard screen'],
    ['STAFF', '/staff/dashboard', 'Staff workspace'],
  ])('sends %s login to its own workspace', async (role, path, heading) => {
    const user = userEvent.setup();
    vi.mocked(getCurrentUser).mockResolvedValue(makeUser(role));
    vi.mocked(signIn).mockImplementation(async (_email, _password, remember) => {
      saveSession({ accessToken: 'signed-token', expiresAt: '2099-01-01T00:00:00Z', user: makeUser(role) }, remember);
      return 'ok';
    });
    show('/login');
    await user.type(screen.getByPlaceholderText('you@store.com'), 'account@example.test');
    await user.type(screen.getByPlaceholderText('••••••••••'), 'TestPassword123!');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: heading });
    expect(screen.getByTestId('location')).toHaveTextContent(path);
    expect(getCurrentUser).toHaveBeenCalled();
  });

  it.each(['OPERATOR', 'MANAGER', 'STAFF'])('blocks %s from a direct Admin URL before rendering the screen', async (role) => {
    session(makeUser(role));
    vi.mocked(getCurrentUser).mockResolvedValue(makeUser(role));
    show('/admin/users');
    await screen.findByRole('heading', { name: 'Access denied' });
    expect(screen.queryByText('Account admin content')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/access-denied');
  });

  it('lets an Admin open a response policy by monitoring rule ID', async () => {
    session(makeUser('ADMIN'));
    vi.mocked(getCurrentUser).mockResolvedValue(makeUser('ADMIN'));
    show('/admin/response-policies/rule-1');
    await screen.findByRole('heading', { name: 'Response policies screen' });
    expect(screen.getByTestId('location')).toHaveTextContent('/admin/response-policies/rule-1');
  });

  it.each([
    ['/admin/live-floor-map', 'Admin live floor map screen'],
    ['/admin/live-cameras/camera-1', 'Admin live camera screen'],
  ])('lets ADMIN open the read-only live view at %s', async (path, heading) => {
    session(makeUser('ADMIN'));
    vi.mocked(getCurrentUser).mockResolvedValue(makeUser('ADMIN'));
    show(path);
    await screen.findByRole('heading', { name: heading });
  });

  it('lets MANAGER open the planning floor map', async () => {
    session(makeUser('MANAGER'));
    vi.mocked(getCurrentUser).mockResolvedValue(makeUser('MANAGER'));
    show('/manager/floor-map');
    await screen.findByRole('heading', { name: 'Manager floor map screen' });
  });

  it.each([
    ['ADMIN', '/manager/dashboard'], ['ADMIN', '/manager/floor-map'], ['MANAGER', '/staff/dashboard'],
    ['ADMIN', '/operator/floor-map'], ['ADMIN', '/operator/cameras/camera-1'],
    ['STAFF', '/operator/dashboard'], ['STAFF', '/operator/floor-map'],
    ['MANAGER', '/operator/floor-map'], ['MANAGER', '/operator/cameras/camera-1'],
  ])('blocks %s from %s when the route requires another role', async (role, path) => {
    session(makeUser(role));
    vi.mocked(getCurrentUser).mockResolvedValue(makeUser(role));
    show(path);
    await screen.findByRole('heading', { name: 'Access denied' });
    expect(screen.queryByRole('heading', { name: /Floor map screen|Camera live screen/ })).not.toBeInTheDocument();
  });

  it.each([
    ['/operator/floor-map', 'Floor map screen'],
    ['/operator/cameras/camera-1', 'Camera live screen'],
    ['/operator/dashboard', 'Surveillance screen'],
  ])('lets OPERATOR open %s', async (path, heading) => {
    session(makeUser('OPERATOR'));
    vi.mocked(getCurrentUser).mockResolvedValue(makeUser('OPERATOR'));
    show(path);
    await screen.findByRole('heading', { name: heading });
  });

  it('uses the backend role even if the stored user has been changed to ADMIN', async () => {
    session(makeUser('ADMIN'));
    vi.mocked(getCurrentUser).mockResolvedValue(makeUser('STAFF'));
    show('/admin/users');
    await screen.findByRole('heading', { name: 'Access denied' });
    expect(loadSession()?.user.role).toBe('STAFF');
    expect(screen.queryByText('Account admin content')).not.toBeInTheDocument();
  });

  it('keeps protected content hidden while access is being verified', async () => {
    session(makeUser());
    let resolve!: (user: AuthUser) => void;
    vi.mocked(getCurrentUser).mockReturnValue(new Promise<AuthUser>((done) => { resolve = done; }));
    show('/admin/users');
    expect(screen.getByRole('status')).toHaveTextContent('Checking your account');
    expect(screen.queryByText('Account admin content')).not.toBeInTheDocument();
    await act(async () => resolve(makeUser()));
    await screen.findByText('Account admin content');
  });

  it('clears revoked sessions and redirects to sign-in', async () => {
    session(makeUser());
    vi.mocked(getCurrentUser).mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'Revoked'));
    show('/admin/users');
    await screen.findByText('Session expired');
    expect(loadSession()).toBeNull();
    expect(screen.queryByText('Account admin content')).not.toBeInTheDocument();
  });

  it('rejects disabled accounts even if /me returns a user', async () => {
    session(makeUser());
    vi.mocked(getCurrentUser).mockResolvedValue(makeUser('ADMIN', 'DISABLED'));
    show('/admin/users');
    await screen.findByText('Session expired');
    expect(loadSession()).toBeNull();
  });

  it('keeps the current screen while re-checking access after navigation', async () => {
    const user = userEvent.setup();
    session(makeUser('OPERATOR'));
    vi.mocked(getCurrentUser).mockResolvedValueOnce(makeUser('OPERATOR')).mockReturnValue(new Promise<AuthUser>(() => {}));
    function GoToCamera() {
      const navigate = useNavigate();
      return <button onClick={() => navigate('/operator/cameras/camera-1')}>Go to camera</button>;
    }
    render(<MemoryRouter initialEntries={['/operator/floor-map']}><App /><GoToCamera /></MemoryRouter>);
    await screen.findByRole('heading', { name: 'Floor map screen' });

    await user.click(screen.getByRole('button', { name: 'Go to camera' }));
    expect(screen.getByRole('heading', { name: 'Camera live screen' })).toBeInTheDocument();
    expect(screen.queryByText(/Checking your account/)).not.toBeInTheDocument();
    expect(getCurrentUser).toHaveBeenCalledTimes(2);
  });

  it('redirects when a background re-check finds the role has changed', async () => {
    const user = userEvent.setup();
    session(makeUser('OPERATOR'));
    vi.mocked(getCurrentUser).mockResolvedValueOnce(makeUser('OPERATOR')).mockResolvedValue(makeUser('STAFF'));
    function GoToCamera() {
      const navigate = useNavigate();
      return <button onClick={() => navigate('/operator/cameras/camera-1')}>Go to camera</button>;
    }
    render(<MemoryRouter initialEntries={['/operator/floor-map']}><App /><GoToCamera /><Location /></MemoryRouter>);
    await screen.findByRole('heading', { name: 'Floor map screen' });

    await user.click(screen.getByRole('button', { name: 'Go to camera' }));
    await screen.findByRole('heading', { name: 'Access denied' });
    expect(screen.getByTestId('location')).toHaveTextContent('/access-denied');
  });

  it('fails closed on a network error and allows verification retry', async () => {
    const user = userEvent.setup();
    session(makeUser());
    vi.mocked(getCurrentUser).mockRejectedValueOnce(new TypeError('offline'));
    show('/admin/users');
    await screen.findByRole('heading', { name: 'Access check unavailable' });
    expect(screen.queryByText('Account admin content')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry access check' }));
    await screen.findByText('Account admin content');
  });

  it('does not accept an invalid expiry or make an authenticated request', async () => {
    session(makeUser(), 'invalid-date');
    show('/admin/users');
    await screen.findByText('Session expired');
    expect(getCurrentUser).not.toHaveBeenCalled();
    expect(loadSession()).toBeNull();
  });

  it('expires an idle session while the protected screen is open', async () => {
    vi.useFakeTimers();
    session(makeUser(), new Date(Date.now() + 10_000).toISOString());
    show('/admin/users');
    await act(async () => {});
    expect(screen.getByText('Account admin content')).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTime(10_001));
    expect(screen.getByText('Session expired')).toBeInTheDocument();
    expect(loadSession()).toBeNull();
    expect(renewSession).not.toHaveBeenCalled();
  });

  it.each([true, false])('extends a working session from the last input and preserves Remember me = %s', async remember => {
    vi.useFakeTimers();
    const user = makeUser();
    const lifetime = 3_600_000;
    saveSession({ user, accessToken: 'first', expiresAt: new Date(Date.now() + lifetime).toISOString() }, remember);
    vi.mocked(renewSession).mockImplementation(async () => ({
      user, accessToken: 'renewed-' + Date.now(), expiresAt: new Date(Date.now() + lifetime).toISOString(),
    }));
    show('/admin/users');
    await act(async () => vi.advanceTimersByTime(lifetime - 60_000));
    await act(async () => { window.dispatchEvent(new Event('keydown')); });
    await act(async () => vi.advanceTimersByTime(10_000));
    await act(async () => { window.dispatchEvent(new Event('pointerdown')); });
    const expectedExpiry = Date.now() + lifetime;
    await act(async () => vi.advanceTimersByTimeAsync(50_001));
    expect(screen.getByText('Account admin content')).toBeInTheDocument();
    expect(Date.parse(loadSession()!.expiresAt)).toBe(expectedExpiry);
    expect((remember ? sessionStorage : localStorage).length).toBe(0);
    expect(renewSession).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(expectedExpiry - Date.now()));
    expect(screen.getByText('Session expired')).toBeInTheDocument();
  });

  it('reacts to logout in another tab', async () => {
    session(makeUser());
    show('/admin/users');
    await screen.findByText('Account admin content');
    act(() => {
      clearSession();
      window.dispatchEvent(new StorageEvent('storage', { key: 'shepherd.auth.session', newValue: null }));
    });
    await screen.findByText('Session expired');
  });

  it('allows Admin live preview access and clears the token on Admin sign-out', async () => {
    const user = userEvent.setup();
    session(makeUser());
    const rendered = show('/admin/live-floor-map');
    await screen.findByRole('heading', { name: 'Admin live floor map screen' });
    rendered.unmount();
    show('/admin/dashboard');
    await screen.findByRole('heading', { name: 'Dashboard' });
    await user.click(screen.getByRole('button', { name: 'Logout' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/login'));
    expect(loadSession()).toBeNull();
  });

  it('denies unknown roles without falling back to the Admin dashboard', async () => {
    session(makeUser('UNKNOWN'));
    vi.mocked(getCurrentUser).mockResolvedValue(makeUser('UNKNOWN'));
    show('/');
    await screen.findByRole('heading', { name: 'Access denied' });
    expect(screen.queryByText('Admin dashboard content')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Go to my workspace' })).not.toBeInTheDocument();
  });
});
