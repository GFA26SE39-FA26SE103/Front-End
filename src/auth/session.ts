export type AuthUser = {
  userId: string;
  email: string;
  fullName: string;
  roleId: string;
  role: string;
  status: string;
  specialtyId?: string | null;
  specialtyCode?: string | null;
  specialtyName?: string | null;
};

export type AuthSession = {
  accessToken: string;
  expiresAt: string;
  user: AuthUser;
};

export const SESSION_KEY = 'shepherd.auth.session';

export function hasStoredSession(): boolean {
  return sessionStorage.getItem(SESSION_KEY) !== null || localStorage.getItem(SESSION_KEY) !== null;
}

export function saveSession(session: AuthSession, remember: boolean): void {
  clearSession();
  const storage = remember ? localStorage : sessionStorage;
  storage.setItem(SESSION_KEY, JSON.stringify(session));
  window.dispatchEvent(new Event('auth:changed'));
}

export function loadSession(): AuthSession | null {
  const raw = sessionStorage.getItem(SESSION_KEY) ?? localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw) as AuthSession;
    const expiry = Date.parse(session.expiresAt);
    if (!session.accessToken || !Number.isFinite(expiry) || expiry <= Date.now() || !session.user?.userId) {
      clearSession();
      return null;
    }
    return session;
  } catch {
    clearSession();
    return null;
  }
}

export function updateSessionUser(user: AuthUser): void {
  const session = loadSession();
  if (!session) return;
  if (JSON.stringify(session.user) === JSON.stringify(user)) return;
  const storage = sessionStorage.getItem(SESSION_KEY) ? sessionStorage : localStorage;
  storage.setItem(SESSION_KEY, JSON.stringify({ ...session, user }));
  window.dispatchEvent(new Event('auth:changed'));
}

export function applyRenewal(previousToken: string, renewed: AuthSession, activityDelayMs: number): void {
  const current = loadSession();
  if (!current || current.accessToken !== previousToken || renewed.user.userId !== current.user.userId) return;
  // A batched request must not extend idle time past the user's last interaction.
  const expiry = Date.parse(renewed.expiresAt) - activityDelayMs;
  if (!renewed.accessToken || !Number.isFinite(expiry) || expiry <= Date.parse(current.expiresAt)) return;
  const storage = sessionStorage.getItem(SESSION_KEY) ? sessionStorage : localStorage;
  storage.setItem(SESSION_KEY, JSON.stringify({ ...renewed, expiresAt: new Date(expiry).toISOString() }));
  window.dispatchEvent(new Event('auth:changed'));
}

export function clearSession(): void {
  localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(SESSION_KEY);
  window.dispatchEvent(new Event('auth:changed'));
}

