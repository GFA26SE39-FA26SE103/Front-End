import { ApiError, apiFetch } from './client';
import { clearSession, saveSession, type AuthSession, type AuthUser } from '../auth/session';

export function getCurrentUser(signal?: AbortSignal): Promise<AuthUser> {
  return apiFetch<AuthUser>('/api/auth/me', { signal });
}

export function renewSession(signal: AbortSignal): Promise<AuthSession> {
  return apiFetch<AuthSession>('/api/auth/renew', { method: 'POST', signal });
}

export type SignInResult = 'ok' | 'invalid' | 'error' | 'suspended' | 'rate-limited' | 'password-change-required' | 'temporary-expired';
type InitialChallenge = { token: string; email: string; expiresAt: string };
let initialChallenge: InitialChallenge | null = null;
export const getInitialChallenge = () => initialChallenge;
export const clearInitialChallenge = () => { initialChallenge = null; };
export async function setInitialPassword(token: string, password: string, confirmPassword: string) {
  await apiFetch('/api/auth/first-password', { method: 'POST', body: JSON.stringify({ token, password, confirmPassword }) });
  clearInitialChallenge(); clearSession();
}

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_SECONDS = 15 * 60;

export async function signIn(email: string, password: string, remember: boolean): Promise<SignInResult> {
  try {
    clearInitialChallenge();
    const session = await apiFetch<AuthSession & { passwordChangeRequired?: boolean; passwordChangeToken?: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (session.passwordChangeRequired) {
      clearSession();
      if (!session.passwordChangeToken) return 'error';
      initialChallenge = { token: session.passwordChangeToken, email, expiresAt: session.expiresAt };
      return 'password-change-required';
    }
    if (session.user.status !== 'ACTIVE') return 'suspended';
    saveSession(session, remember);
    return 'ok';
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status === 429) return 'rate-limited';
      if (error.code === 'ACCOUNT_DISABLED') return 'suspended';
      if (error.code === 'TEMP_PASSWORD_EXPIRED') return 'temporary-expired';
      if (error.status === 401 || error.code === 'INVALID_CREDENTIALS') return 'invalid';
    }
    return 'error';
  }
}

