import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Recommendation } from '../api/recommendations';
import { saveSession } from '../auth/session';
import { OperatorNotifications } from './NotificationInbox';
import { RecommendationDetail, Recommendations } from './Recommendations';
import { OperationalEventDetail } from './operator/OperationalEvents';

const id = 'c065cf2b-c187-49c3-a70b-f6a2d92d3e95';
const now = '2026-11-12T09:00:00Z';
const event = { eventId: 'ev-1', eventTypeName: 'Long queue', sourceCode: 'EVT-1', zoneName: 'Checkout', cameraName: 'Camera A', cameraCode: 'A',
  metricValue: 7, measurementType: 'QUEUE_LENGTH', eventTypeCode: 'LONG_QUEUE', priority: 'WARNING', status: 'ACTIVE', detectedAt: now,
  lastObservedAt: now, clearedAt: null, updatedAt: now, taskCount: 0 };
const row: Recommendation = { recommendationId: id, eventId: event.eventId, zoneId: 'zone-1', recommendationType: 'REVIEW_CHECKOUT_CAPACITY',
  title: 'Review checkout capacity', description: 'Check whether additional checkout support is appropriate.', status: 'AVAILABLE',
  generatedAt: now, expiresAt: '2026-11-12T09:05:00Z', reviewedByUserId: null, reviewedAt: null,
  guidance: { rationale: 'The latest observation meets the warning threshold.',
    immediateSteps: ['Verify the queue on site.', 'Assess whether additional staffed checkout support is needed.'], recheckAfterMinutes: 5,
    escalationCondition: 'Escalate if the metric reaches the critical threshold.' },
  evidence: { observedAt: now, confidence: 'HIGH', slaPolicyVersion: 3, signal: { eventType: 'LONG_QUEUE', alertLevel: 'WARNING', metric: 7,
    unit: 'PEOPLE', warningThreshold: 5, criticalThreshold: 10, sustainSeconds: 30, slaPriority: 'MEDIUM' } } };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

function signIn(role: 'MANAGER' | 'OPERATOR') {
  saveSession({ accessToken: 'test-token', expiresAt: '2099-01-01T00:00:00Z', user: { userId: 'user', email: 'test@example.test',
    fullName: 'User', roleId: 'role', role, status: 'ACTIVE' } }, false);
}

function view(initial: string) {
  return render(<MemoryRouter initialEntries={[initial]}><Routes>
    <Route path="/manager/events/:eventId" element={<OperationalEventDetail workspace="manager" />} />
    <Route path="/manager/recommendations" element={<Recommendations workspace="manager" />} />
    <Route path="/manager/recommendations/:id" element={<RecommendationDetail workspace="manager" />} />
    <Route path="/operator/notifications" element={<OperatorNotifications />} />
    <Route path="/operator/events/:eventId" element={<OperationalEventDetail />} />
    <Route path="/operator/recommendations" element={<Recommendations workspace="operator" />} />
    <Route path="/operator/recommendations/:id" element={<RecommendationDetail workspace="operator" />} />
  </Routes></MemoryRouter>);
}

describe('D14 recommendation screens', () => {
  beforeEach(() => { signIn('MANAGER'); });

  it('shows historical evidence and directs accepted coverage advice to Schedule', async () => {
    const historical: Recommendation = {
      ...row, eventId: null, recommendationType: 'REVIEW_HISTORICAL_CHECKOUT_COVERAGE', evidence: null, guidance: null,
      historicalModel: 'test-model',
      historicalEvidence: { from: '2026-11-01', to: '2026-11-12', timeZone: 'Asia/Ho_Chi_Minh', zoneName: 'Checkout',
        eventTypeName: 'Excessive wait', localHour: 17, eventCount: 6, daysWithEvents: 4, periodDays: 12,
        evidenceVersion: 'historical-pattern-v1' },
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, options) => options?.method === 'POST'
      ? json({ ...historical, status: 'ACCEPTED' }) : json(historical));
    view(`/manager/recommendations/${id}`);
    expect(await screen.findByRole('heading', { name: 'Historical evidence' })).toBeInTheDocument();
    expect(screen.getByText(/Possible causes and improvements need human verification/)).toBeInTheDocument();
    expect(screen.getByText('Cleared events')).toBeInTheDocument();
    expect(screen.getByText('6', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByText('17:00–18:00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save decision' }));
    expect(await screen.findByRole('link', { name: 'Open Schedule' })).toHaveAttribute('href', '/manager/schedule');
  });

  it('shows the signed-in reviewer name for older responses and hides the deadline after acceptance', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ...row, status: 'ACCEPTED', reviewedByUserId: 'user', reviewedAt: now }));
    view(`/manager/recommendations/${id}`);
    await screen.findByRole('heading', { name: row.title });
    expect(screen.getByText('User', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.queryByText('Review deadline')).not.toBeInTheDocument();
    expect(screen.queryByText('user', { selector: 'dd' })).not.toBeInTheDocument();
  });

  it('does not expose an account ID or attribute another reviewer to the signed-in Manager', async () => {
    const reviewerId = 'b1d6433e-f36b-1410-8ea4-00a58c1f9867';
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ...row, status: 'ACCEPTED', reviewedByUserId: reviewerId, reviewedByName: ' ', reviewedAt: now }));
    view(`/manager/recommendations/${id}`);
    expect(await screen.findByText('Name unavailable')).toBeInTheDocument();
    expect(screen.queryByText(reviewerId)).not.toBeInTheDocument();
    expect(screen.queryByText('User', { selector: 'dd' })).not.toBeInTheDocument();
  });

  it('hides the old seven-day deadline on a pending historical recommendation', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ...row, eventId: null,
      recommendationType: 'INSPECT_HISTORICAL_CONGESTION', expiresAt: '2026-11-19T09:00:00Z' }));
    view(`/manager/recommendations/${id}`);
    await screen.findByRole('heading', { name: row.title });
    expect(screen.queryByText('Review deadline')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save decision' })).toBeInTheDocument();
  });

  it('keeps the review expiry visible while a pending recommendation can still expire', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(row));
    view(`/manager/recommendations/${id}`);
    expect(await screen.findByText('Review deadline')).toBeInTheDocument();
  });

  it('does not offer live recommendation generation on an active event', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ event, tasks: [], hasMoreTasks: false }));
    view('/manager/events/ev-1');
    await screen.findByRole('heading', { name: 'Long queue' });
    expect(screen.queryByRole('button', { name: /Generate recommendation/ })).not.toBeInTheDocument();
  });

  it('generates historical advice with carried filters, displays evidence and refreshes history', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/zones')) return json([{ zoneId: 'zone-1', name: 'Checkout', status: 'ACTIVE' }]);
      if (path.endsWith('/generate-historical')) {
        expect(JSON.parse(String(options?.body))).toEqual({ from: '2026-11-01', to: '2026-11-12', zoneId: 'zone-1', source: 'INCIDENTS' });
        return json({ recommendations: [{ ...row, recommendationType: 'REVIEW_HISTORICAL_INCIDENT_PREVENTION',
          historicalEvidence: { from: '2026-11-01', to: '2026-11-12', timeZone: 'Asia/Ho_Chi_Minh', zoneName: 'Checkout',
            eventTypeName: 'Spill', source: 'INCIDENTS', localHour: null, eventCount: 3, daysWithEvents: 2, periodDays: 12, evidenceVersion: 'historical-pattern-v1' } }], reason: null });
      }
      if (path === '/api/me/notifications') return json([]);
      return json({ items: [], page: 1, hasMore: false });
    });
    view('/manager/recommendations?from=2026-11-01&to=2026-11-12&zoneId=zone-1&source=INCIDENTS');
    expect(screen.getByLabelText('From')).toHaveValue('2026-11-01');
    await userEvent.click(screen.getByRole('button', { name: 'Generate recommendations' }));
    expect(await screen.findByText('3 recorded incidents on 2 of 12 selected days, excluding dismissed incidents.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review recommendation' })).toHaveAttribute('href', `/manager/recommendations/${id}`);
    await waitFor(() => expect(fetch.mock.calls.filter(([url]) => new URL(String(url)).pathname === '/api/manager/recommendations').length).toBe(2));
  });

  it('explains missing recurrence and allows retry after a generation failure', async () => {
    let attempt = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/zones') || path === '/api/me/notifications') return json([]);
      if (path.endsWith('/generate-historical')) return ++attempt === 1
        ? json({ code: 'RECOMMENDATION_AI_UNAVAILABLE', detail: 'Model unavailable' }, 503)
        : json({ recommendations: [], reason: 'NO_RECURRING_PATTERN' });
      return json({ items: [], page: 1, hasMore: false });
    });
    view('/manager/recommendations?from=2026-11-01&to=2026-11-12');
    await userEvent.click(screen.getByRole('button', { name: 'Generate recommendations' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Model unavailable');
    await userEvent.click(screen.getByRole('button', { name: 'Generate recommendations' }));
    expect(await screen.findByText(/No recurring pattern was found/)).toBeInTheDocument();
  });

  it('records an accepted prevention direction and shows the reviewer note without handoff', async () => {
    const historical = { ...row, eventId: null, recommendationType: 'REVIEW_HISTORICAL_INCIDENT_PREVENTION', guidance: null,
      historicalEvidence: { from: '2026-11-01', to: '2026-11-12', timeZone: 'Asia/Ho_Chi_Minh', zoneName: 'Checkout',
        eventTypeName: 'Spill', source: 'INCIDENTS', localHour: null, eventCount: 3, daysWithEvents: 2, periodDays: 12, evidenceVersion: 'historical-pattern-v1' } };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, options) => options?.method === 'POST'
      ? json({ ...historical, status: 'ACCEPTED', reviewedAt: now, reviewedByUserId: 'manager', reviewedByName: 'Demo Manager', decisionReason: 'Review site conditions' })
      : json(historical));
    view(`/manager/recommendations/${id}`);
    await userEvent.type(await screen.findByLabelText(/Reason/), 'Review site conditions');
    await userEvent.click(screen.getByRole('button', { name: 'Save decision' }));
    expect(await screen.findByText('Improvement direction accepted. Your decision has been recorded.')).toBeInTheDocument();
    expect(screen.getByText('Review site conditions')).toBeInTheDocument();
    expect(screen.getByText('Demo Manager')).toBeInTheDocument();
    expect(screen.queryByText(/available for Operator review/)).not.toBeInTheDocument();
  });

  it('requires a nonblank reason for defer and updates the displayed status', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, options) => options?.method === 'POST'
      ? json({ ...row, status: 'DEFERRED', reviewedAt: now }) : json(row));
    view(`/manager/recommendations/${id}`);
    await userEvent.selectOptions(await screen.findByLabelText('Decision'), 'DEFERRED');
    const save = screen.getByRole('button', { name: 'Save decision' });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Reason/), '  Review later  ');
    await userEvent.click(save);
    expect(await screen.findByText('Deferred')).toBeInTheDocument();
    const post = fetch.mock.calls.find(([, options]) => options?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ decision: 'DEFERRED', reason: 'Review later' });
    expect(screen.queryByRole('option', { name: 'Defer' })).not.toBeInTheDocument();
  });

  it('opens the accepted recommendation from the Operator inbox without Manager actions', async () => {
    signIn('OPERATOR');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      if (String(url).endsWith('/api/me/notifications/n-1/read')) return new Response(null, { status: 204 });
      if (String(url).endsWith('/api/me/notifications')) return json([{ notificationId: 'n-1', type: 'RECOMMENDATION_ACCEPTED', title: 'Recommendation accepted',
        message: `Review recommendation ${id}: ${row.title}`, createdAt: now, readAt: null, taskId: null, eventId: event.eventId }]);
      if (String(url).endsWith(`/api/operational-events/${event.eventId}`)) return json({ event: { ...event, status: 'CLEARED', metricValue: 2 }, tasks: [], hasMoreTasks: false });
      return json({ ...row, status: 'ACCEPTED' });
    });
    view('/operator/notifications');
    await userEvent.click(await screen.findByRole('link', { name: /Recommendation accepted:/ }));
    expect(await screen.findByRole('heading', { name: row.title })).toBeInTheDocument();
    expect(await screen.findByText('2 (QUEUE_LENGTH)')).toBeInTheDocument();
    expect(screen.getByText('7 PEOPLE')).toBeInTheDocument();
    expect(screen.getByText('CLEARED')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save decision' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Open operational event' }));
    await userEvent.click(await screen.findByRole('link', { name: /Back to recommendation$/ }));
    await userEvent.click(await screen.findByRole('link', { name: /Back to Notifications/ }));
    expect(await screen.findByText('Recommendation accepted')).toBeInTheDocument();
  });

  it('removes the Operator recommendation queue while keeping legacy inbox links readable', () => {
    signIn('OPERATOR');
    view('/operator/recommendations');
    expect(screen.getByRole('heading', { name: 'Recommendations are managed by the Manager' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Recommendations' })).not.toBeInTheDocument();
  });
});
