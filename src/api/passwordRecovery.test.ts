import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestPasswordReset, resetPassword, validateResetToken } from './passwordRecovery';

describe('password recovery API', () => {
  beforeEach(() => { vi.stubEnv('VITE_API_URL', 'https://api.example.test'); });

  it('sends email, token validation and reset only to their actual API endpoints', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Accepted' }), { status: 202 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ expiresAt: '2026-12-10T10:15:00Z', serverTime: '2026-12-10T10:00:00Z' })))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await requestPasswordReset(' owner@example.test ');
    await validateResetToken('private-token');
    await resetPassword('private-token', 'password!', 'password!');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://api.example.test/api/auth/forgot-password',
      'https://api.example.test/api/auth/reset-password/validate',
      'https://api.example.test/api/auth/reset-password',
    ]);
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ email: 'owner@example.test' });
    expect(JSON.parse(fetchMock.mock.calls[2][1]!.body as string)).toEqual({ token: 'private-token', password: 'password!', confirmPassword: 'password!' });
    expect(fetchMock.mock.calls.every(([, init]) => init?.method === 'POST')).toBe(true);
    expect(fetchMock.mock.calls.every(([url]) => !String(url).includes('private-token'))).toBe(true);
  });
});
