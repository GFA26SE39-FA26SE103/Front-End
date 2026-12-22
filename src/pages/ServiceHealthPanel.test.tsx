import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../auth/session';
import type { ServiceHealthView } from '../api/serviceHealth';
import ServiceHealthPanel from './ServiceHealthPanel';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const check = (service: string, status: ServiceHealthView['services'][number]['status'], summary: string) =>
  ({ service, status, checkedAt: '2026-12-11T17:05:00.000+07:00', responseMs: 42, severity: status === 'UNAVAILABLE' ? 'ERROR' : status === 'DEGRADED' ? 'WARNING' : 'INFO', summary, reference: 'ref-1' });

describe('Service health panel', () => {
  let view: ServiceHealthView;
  let calls: { path: string; method: string }[];

  beforeEach(() => {
    calls = [];
    view = {
      services: [
        check('Backend', 'HEALTHY', 'Backend host is running.'),
        check('AI', 'UNAVAILABLE', 'AI health returned HTTP 503.'),
        check('Database', 'DEGRADED', 'The response exceeded the slow-check threshold.'),
        check('Cache', 'UNKNOWN', 'Redis is not configured.'),
      ],
      issues: [
        { id: 'e1', service: 'AI', status: 'UNAVAILABLE', detectedAt: '2026-12-11T17:04:00.000+07:00', resolvedAt: null, summary: 'AI health returned HTTP 503.' },
        { id: 'e2', service: 'Database', status: 'UNAVAILABLE', detectedAt: '2026-12-11T16:00:00.000+07:00', resolvedAt: '2026-12-11T16:02:00.000+07:00', summary: 'The dependency check failed.' },
      ],
      historyAvailable: true,
    };
    saveSession({ accessToken: 'admin-token', expiresAt: '2099-01-01T00:00:00Z', user: { userId: 'admin', email: 'admin@test.example', fullName: 'Admin', roleId: 'role', role: 'ADMIN', status: 'ACTIVE' } }, true);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname; const method = init?.method ?? 'GET'; calls.push({ path, method });
      if (path === '/api/admin/service-health' && method === 'GET') return json(view);
      if (path === '/api/admin/service-health/check' && method === 'POST') {
        view = { ...view, services: view.services.map(s => s.service === 'AI' ? check('AI', 'HEALTHY', 'AI reported ready.') : s),
          issues: view.issues.map(i => i.id === 'e1' ? { ...i, resolvedAt: '2026-12-11T17:06:00.000+07:00' } : i) };
        return json(view);
      }
      return json({ code: 'UNEXPECTED_REQUEST' }, 500);
    });
  });

  it('shows the four statuses with store time, open issues and recoveries', async () => {
    render(<ServiceHealthPanel />);
    const table = await screen.findByRole('table', { name: 'Service health' });
    for (const status of ['Healthy', 'Unavailable', 'Degraded', 'Unknown']) expect(within(table).getByText(status)).toBeInTheDocument();
    expect(within(table).getAllByText('11 Dec 2026, 5:05:00 PM')).toHaveLength(4);
    expect(screen.queryByText(/Reference|ref-1/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Service issues and recoveries'));
    const history = screen.getByRole('table', { name: 'Service issue history' });
    expect(within(history).getByText('Open')).toBeInTheDocument();
    expect(within(history).getByText('Resolved 11 Dec 2026, 4:02:00 PM')).toBeInTheDocument();
  });

  it('runs a manual check and shows the recovery', async () => {
    render(<ServiceHealthPanel />);
    await screen.findByText('Open');
    fireEvent.click(screen.getByRole('button', { name: 'Check services' }));
    await screen.findByText('Resolved 11 Dec 2026, 5:06:00 PM');
    expect(screen.queryByText('Open')).not.toBeInTheDocument();
    expect(calls).toContainEqual({ path: '/api/admin/service-health/check', method: 'POST' });
  });

  it.each(['2026-12-12T11:00:45.000+07:00', '2026-12-12T11:00:45.000-04:00'])('preserves the supplied store time and seconds for %s', async checkedAt => {
    view.services[0].checkedAt = checkedAt;
    render(<ServiceHealthPanel />);
    const table = await screen.findByRole('table', { name: 'Service health' });
    expect(within(table).getByText('12 Dec 2026, 11:00:45 AM')).toBeInTheDocument();
  });

  it('says when issue history is unavailable instead of showing no issues', async () => {
    view = { ...view, issues: [], historyAvailable: false };
    render(<ServiceHealthPanel />);
    expect(await screen.findByText('Service issue history is temporarily unavailable.')).toBeInTheDocument();
    expect(screen.queryByText('No recorded service issues.')).not.toBeInTheDocument();
  });
});
