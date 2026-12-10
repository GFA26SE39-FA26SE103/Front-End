import { ApiError, apiFetch } from './client';

export function requestPasswordReset(email: string): Promise<{ message: string }> {
  return apiFetch('/api/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email: email.trim() }) });
}

export function validateResetToken(token: string, signal?: AbortSignal): Promise<{ expiresAt: string; serverTime: string }> {
  return apiFetch('/api/auth/reset-password/validate', { method: 'POST', body: JSON.stringify({ token }), signal });
}

export function resetPassword(token: string, password: string, confirmPassword: string): Promise<void> {
  return apiFetch('/api/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, password, confirmPassword }) });
}

export const invalidResetLink = (error: unknown) => error instanceof ApiError && error.code === 'RESET_LINK_INVALID';
export function recoveryError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return 'Too many requests. Please wait a few minutes and try again.';
    if (error.status === 503) return 'Password recovery is temporarily unavailable. Please try again later or contact your administrator.';
    return error.message;
  }
  return 'Could not connect to the server. Please try again.';
}
