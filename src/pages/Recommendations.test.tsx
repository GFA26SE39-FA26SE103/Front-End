import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Recommendation, HistoricalAnalysisSummary } from '../api/recommendations';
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
const analysisSummary: HistoricalAnalysisSummary = { from: '2026-11-01', to: '2026-11-12', timeZone: 'Asia/Ho_Chi_Minh',
  generatedAt: now, includesToday: true, source: 'BOTH', dataScope: 'LIVE', events: { total: 4, eligible: 2 },
  incidents: { total: 3, eligible: 2 }, excludedRecorded: 2, excludedUnknown: 1, recurringPatterns: 0, groups: [] };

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
  it('shows the earlier outcome before acceptance', async () => {
    signIn('MANAGER');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ ...row, eventId: null,
      recommendationType: 'REVIEW_HISTORICAL_CHECKOUT_COVERAGE',
      historicalEvidence: { from: '2026-12-14', to: '2026-12-23', zoneName: 'Checkout 1', eventCount: 11,
        source: 'EVENTS', dataScope: 'LIVE', localHour: 18 },
      staffing: { enabledCountersNow: 1, sampleSize: 11, samplesWithoutSchedule: 0, meanScheduledStaff: 1,
        priorImpact: { status: 'IMPROVED', baseline: '2026-12-14', workDate: '2026-12-21', hour: 18,
          role: 'Floor Staff', target: 1, beforeStaff: 0, afterStaff: 1, before: 8, after: 3 } } }));
    view('/manager/recommendations/' + id);
    const previous = await screen.findByRole('table', { name: 'Previous intervention' });
    expect(previous).toHaveTextContent('3 (-62.5%)');
    expect(previous).toHaveTextContent('14 Dec 2026');
    expect(screen.queryByText('Plan staffing')).not.toBeInTheDocument();
  });

  it('links directly to existing coverage and explains partial attendance', async () => {
    signIn('MANAGER');
    const saved = { ...row, status: 'ACCEPTED', eventId: null,
      recommendationType: 'REVIEW_HISTORICAL_CHECKOUT_COVERAGE',
      historicalEvidence: { ...analysisSummary, zoneName: 'Checkout 1', eventCount: 11, source: 'EVENTS', localHour: 18 },
      activePlan: { recommendationId: id, status: 'SCHEDULED', workDate: '2026-12-28', role: 'Floor Staff', target: 1 },
      staffing: { enabledCountersNow: 1, sampleSize: 11, verifiedSamples: 9, meanCheckedInStaff: 1,
        samplesWithoutSchedule: 0, meanScheduledStaff: 1 } };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/analyze')) return json({ recommendations: [saved], summary: analysisSummary });
      if (path.endsWith('/' + id)) return json(saved);
      if (path.endsWith('/recommendations')) return json({ items: [saved], page: 1, hasMore: false });
      return json([]);
    });
    view('/manager/recommendations');
    await userEvent.click(await screen.findByText('Analyze activity'));
    expect(await screen.findByText('Open schedule')).toHaveAttribute('href', '/manager/schedule?date=2026-12-28');
    await userEvent.click(screen.getByText('View recommendation'));
    expect((await screen.findByText('Attendance verified')).parentElement).toHaveTextContent('9 of 11 events');
    expect(screen.queryByText('Plan staffing')).not.toBeInTheDocument();
    expect(screen.getByText('Scheduled')).toBeVisible();
  });

  it.each([['STABLE', 'Little change'], ['WORSENED', 'Worsened'], ['INSUFFICIENT', 'Insufficient data']])(
    'closes staffing for %s', async (status, label) => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ ...row, status: 'ACCEPTED', eventId: null,
        recommendationType: 'INSPECT_HISTORICAL_CONGESTION',
        historicalEvidence: { from: '2026-11-01', to: '2026-11-07', zoneName: 'Bakery', eventCount: 7, source: 'EVENTS', dataScope: 'LIVE' },
        impacts: [{ status, workDate: '2026-11-09', role: 'Floor Staff', target: 1 }] }));
      view('/manager/recommendations/' + id);
      expect(await screen.findByText(label)).toBeVisible();
      expect(screen.queryByText(/Plan staffing|Open schedule|Accepted/i)).not.toBeInTheDocument();
    });

  it('shows measured queue and attendance changes for an accepted staffing target', async () => {
    signIn('MANAGER');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ ...row, status: 'ACCEPTED', eventId: null,
      recommendationType: 'REVIEW_HISTORICAL_CHECKOUT_COVERAGE',
      historicalEvidence: { from: '2026-11-01', to: '2026-11-07', zoneName: 'Checkout 1', eventCount: 7, source: 'EVENTS', dataScope: 'LIVE' },
      impacts: [{ status: 'IMPROVED', baseline: '2026-11-02', workDate: '2026-11-09', hour: 18,
        role: 'Floor Staff', target: 1, beforeStaff: 0, afterStaff: 1, before: 8, after: 3 }] }));
    view('/manager/recommendations/' + id);
    expect(await screen.findByText('Improved')).toBeVisible();
    expect(screen.queryByText('Plan staffing')).not.toBeInTheDocument();
    expect(screen.queryByText('Accepted')).not.toBeInTheDocument();
    expect(screen.queryByText('Decision recorded')).not.toBeInTheDocument();
    expect(screen.getByText('Average queue (people)').parentElement).toHaveTextContent('83');
    expect(screen.getByText('Floor Staff checked in').parentElement).toHaveTextContent('01');
  });
  beforeEach(() => {
    signIn('MANAGER');
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  });

  it('keeps a single prolonged event in review without a staffing action', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ...row, eventId: null, status: 'ACCEPTED',
      recommendationType: 'REVIEW_HISTORICAL_CHECKOUT_COVERAGE',
      historicalEvidence: { from: '2026-11-01', to: '2026-11-12', zoneName: 'Checkout', dataScope: 'LIVE',
        eventTypeName: 'Long queue', source: 'EVENTS', localHour: 17, eventCount: 1, daysWithEvents: 1,
        assessment: { trigger: 'SERIOUS', priority: 'HIGH', longestMinutes: 40, repeatHour: null, canPlanStaffing: false } } }));
    view(`/manager/recommendations/${id}`);
    expect(await screen.findByText('High priority')).toBeVisible();
    expect(screen.getByText('1 event · Longest 40 min')).toBeVisible();
    expect(screen.queryByText('Open Schedule')).not.toBeInTheDocument();
  });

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
    expect(await screen.findByRole('heading', { name: 'Evidence' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: historical.title })).toBeVisible();
    expect(screen.queryByText('test-model')).not.toBeInTheDocument();
    expect(screen.getByText('6 events on 4 different days, between 17:00 and 18:00.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: /Accept suggestion/ }));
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

  it.each([['Review later', 'Need more data', 'DEFERRED', 'Review later'],
    ['Do not accept', 'Already resolved', 'DISMISSED', 'Not accepted']] as const)(
    'restores analysis after saving %s with a quick reason', async (label, reason, decision, badge) => {
      const suggestion = { ...row, eventId: null, recommendationType: 'REVIEW_HISTORICAL_CHECKOUT_COVERAGE',
        historicalEvidence: { ...analysisSummary, eventTypeName: 'Long queue', zoneName: 'Checkout 1',
          localHour: 18, eventCount: 8, daysWithEvents: 6, periodDays: 12, source: 'EVENTS' },
        staffing: { sampleSize: 8, verifiedSamples: 8, meanScheduledStaff: 1, meanCheckedInStaff: 1,
          samplesWithoutSchedule: 0, enabledCountersNow: 2, traffic: { adjacentZone: 'Checkout 3',
            matchedSourceQueue: 8, adjacentQueue: 1, matchedSamples: 7 } } };
      const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith('/analyze')) return json({ recommendations: [suggestion], summary: analysisSummary });
        if (path.endsWith('/decision')) {
          expect(JSON.parse(String(options?.body))).toEqual({ decision, reason });
          return json({ ...suggestion, status: decision, decisionReason: reason });
        }
        if (path.endsWith('/' + id)) return json(suggestion);
        if (path.endsWith('/recommendations')) return json({ items: [], page: 1, hasMore: false });
        return json([]);
      });
      view('/manager/recommendations');
      await userEvent.selectOptions(screen.getByLabelText('Period'), '30');
      await userEvent.click(screen.getByText('Analyze activity'));
      await screen.findByText('Review recommendation');
      expect(screen.queryByText(/Average queue|Average staff|Cashier positions at analysis/)).not.toBeInTheDocument();
      await userEvent.click(await screen.findByText('Review recommendation'));
      expect(await screen.findByText('8 waiting')).toBeVisible();
      expect(screen.getByText('1 waiting')).toBeVisible();
      expect(screen.getByText('Cashier positions at analysis').parentElement).toHaveTextContent('2');
      await userEvent.click(screen.getByRole('radio', { name: label }));
      await userEvent.click(screen.getByRole('button', { name: reason }));
      await userEvent.click(screen.getByRole('button', { name: 'Save decision' }));
      await screen.findByText(reason);
      await userEvent.click(screen.getByText('← Recommendations'));
      expect(await screen.findByText('Activity summary')).toBeVisible();
      expect(screen.getByLabelText('Period')).toHaveValue('30');
      expect(within(screen.getByLabelText('Generated recommendations')).getByText(badge)).toBeVisible();
      expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/analyze'))).toHaveLength(1);
    });

  it('keeps history independent of Heatmap and Find improvements filters', async () => {
    const queries: URLSearchParams[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/zones')) return json([{ zoneId: 'zone-1', name: 'Checkout', status: 'ACTIVE' }]);
      if (url.pathname.endsWith('/recommendations')) queries.push(url.searchParams);
      const page = Number(url.searchParams.get('page'));
      return json({ items: [{ ...row, zoneId: 'zone-2', title: 'Spill in Bakery' }], page, hasMore: page === 1 });
    });
    view('/manager/recommendations?zoneId=zone-1&from=2026-11-01&to=2026-11-12&source=EVENTS');
    expect(await screen.findByText('Spill in Bakery')).toBeVisible();
    expect(screen.getByLabelText('Zone')).toHaveValue('zone-1');
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Page 2');
    await userEvent.selectOptions(screen.getByLabelText('Zone'), '');
    expect(screen.getByText('Page 2')).toBeVisible();
    expect(queries.length).toBeGreaterThan(0);
    for (const query of queries) expect(query.has('zoneId')).toBe(false);
  });

  it('generates historical advice with carried filters, displays evidence and refreshes history', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/zones')) return json([{ zoneId: 'zone-1', name: 'Checkout', status: 'ACTIVE' }]);
      if (path.endsWith('/analyze')) {
        expect(JSON.parse(String(options?.body))).toEqual({ from: '2026-11-01', to: '2026-11-12', zoneId: 'zone-1', source: 'INCIDENTS', dataScope: 'LIVE' });
        return json({ recommendations: [{ ...row, recommendationType: 'REVIEW_HISTORICAL_INCIDENT_PREVENTION',
          historicalEvidence: { from: '2026-11-01', to: '2026-11-12', timeZone: 'Asia/Ho_Chi_Minh', zoneName: 'Checkout',
            eventTypeName: 'Spill', source: 'INCIDENTS', localHour: null, eventCount: 3, daysWithEvents: 2, periodDays: 12, evidenceVersion: 'historical-pattern-v1' } }], reason: null });
      }
      if (path === '/api/me/notifications') return json([]);
      return json({ items: [], page: 1, hasMore: false });
    });
    view('/manager/recommendations?from=2026-11-01&to=2026-11-12&zoneId=zone-1&source=INCIDENTS');
    expect(screen.getByLabelText('From')).toHaveValue('2026-11-01');
    await userEvent.click(screen.getByRole('button', { name: 'Analyze activity' }));
    expect(await screen.findByText('3 incidents on 2 different days.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review recommendation' })).toHaveAttribute('href', `/manager/recommendations/${id}`);
    await waitFor(() => expect(fetch.mock.calls.filter(([url]) => new URL(String(url)).pathname === '/api/manager/recommendations').length).toBe(2));
  });

  it('explains missing recurrence and allows retry after a generation failure', async () => {
    let attempt = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/zones') || path === '/api/me/notifications') return json([]);
      if (path.endsWith('/analyze')) return ++attempt === 1
        ? json({ recommendations: [], reason: 'AI_UNAVAILABLE', summary: analysisSummary })
        : json({ recommendations: [], reason: 'NO_RECURRING_PATTERN', summary: analysisSummary });
      return json({ items: [], page: 1, hasMore: false });
    });
    view('/manager/recommendations?from=2026-11-01&to=2026-11-12');
    await userEvent.click(screen.getByRole('button', { name: 'Analyze activity' }));
    expect(await screen.findByText(/Showing standard suggestions/)).toBeInTheDocument();
    expect(screen.queryByText(/cleared events used|analyzed ·|What happened|Suggestions use 2 or more/i)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Activity summary' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Analyze activity' }));
    expect(await screen.findByText(/No action suggested/)).toBeInTheDocument();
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
    await userEvent.click(screen.getByRole('radio', { name: /Accept suggestion/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save decision' }));
    expect(await screen.findByText('Arrange the next steps with your team.')).toBeInTheDocument();
    expect(screen.getByText('Review site conditions')).toBeInTheDocument();
    expect(screen.getByText('Demo Manager')).toBeInTheDocument();
    expect(screen.queryByText(/available for Operator review/)).not.toBeInTheDocument();
  });

  const freezer = { ...row, eventId: null, recommendationType: 'REVIEW_HISTORICAL_INCIDENT_PREVENTION', guidance: null, zoneId: 'z1',
    actions: ['ARRANGE_MAINTENANCE', 'CHECK_MORE_OFTEN', 'OTHER'],
    context: { action: 'ARRANGE_MAINTENANCE', mainIssue: { title: 'Freezer alarm', count: 6 },
      previous: { action: 'CHECK_MORE_OFTEN', reviewOn: '2026-11-01', status: 'STILL_HAPPENING', days: 14, before: 7, after: 6 } },
    historicalEvidence: { from: '2026-11-01', to: '2026-11-12', timeZone: 'Asia/Ho_Chi_Minh', zoneName: 'Frozen Foods',
      eventTypeName: 'Equipment', source: 'INCIDENTS', localHour: null, eventCount: 7, daysWithEvents: 6, periodDays: 12, evidenceVersion: 'historical-pattern-v1' } };

  it('accepts a concrete action with a review date and shows what is being followed', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, options) => json(options?.method === 'POST'
      ? { ...freezer, status: 'ACCEPTED', actionPlan: { action: 'ARRANGE_MAINTENANCE', reviewOn: '2026-11-20' },
        followUp: { action: 'ARRANGE_MAINTENANCE', reviewOn: '2026-11-20', status: 'WAITING', days: 0 } } : freezer));
    view(`/manager/recommendations/${id}`);
    expect(await screen.findByText('Freezer alarm')).toBeVisible();
    expect(screen.getByText(/7 → 6 records/)).toHaveTextContent('Last time: Check the area more often');
    await userEvent.click(screen.getByRole('radio', { name: /Accept suggestion/ }));
    expect(screen.getByLabelText('What will you do?')).toHaveDisplayValue('Arrange maintenance');
    await userEvent.selectOptions(screen.getByLabelText('Check the result after'), '1 week');
    await userEvent.click(screen.getByRole('button', { name: 'Save decision' }));
    expect(await screen.findByText('In progress')).toBeVisible();
    expect(screen.getByText('20 Nov 2026')).toBeVisible();
    const post = fetch.mock.calls.find(([, options]) => options?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ decision: 'ACCEPTED', reason: null, action: 'ARRANGE_MAINTENANCE', reviewAfterDays: 7 });
  });

  it('asks what will be done when the Manager chooses another action', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(freezer));
    view(`/manager/recommendations/${id}`);
    await userEvent.click(await screen.findByRole('radio', { name: /Accept suggestion/ }));
    await userEvent.selectOptions(screen.getByLabelText('What will you do?'), 'Something else');
    await userEvent.click(screen.getByRole('button', { name: 'Save decision' }));
    expect(screen.getByText('Describe what you will do.')).toBeVisible();
  });

  it('compares records before and after and leads to another suggestion when nothing changed', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ ...freezer, status: 'ACCEPTED',
      actionPlan: { action: 'ARRANGE_MAINTENANCE', reviewOn: '2026-11-20' },
      followUp: { action: 'ARRANGE_MAINTENANCE', reviewOn: '2026-11-20', status: 'STILL_HAPPENING', days: 14, before: 7, after: 6 } }));
    view(`/manager/recommendations/${id}`);
    expect(await screen.findByText('Still happening')).toBeVisible();
    expect(screen.getByText('Incidents · 14 days before').parentElement).toHaveTextContent('7');
    expect(screen.getByText('Incidents · 14 days after').parentElement).toHaveTextContent('6');
    expect(screen.getByRole('link', { name: 'Find another suggestion' })).toHaveAttribute('href', '/manager/recommendations?zoneId=z1');
  });

  it('requires a nonblank reason for defer and updates the displayed status', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, options) => options?.method === 'POST'
      ? json({ ...row, status: 'DEFERRED', reviewedAt: now }) : json(row));
    view(`/manager/recommendations/${id}`);
    await userEvent.click(await screen.findByRole('radio', { name: /Review later/ }));
    const save = screen.getByRole('button', { name: 'Save decision' });
    await userEvent.click(save);
    expect(screen.getByText('Choose or enter a reason to save.')).toBeVisible();
    await userEvent.type(screen.getByLabelText(/Reason/), '  Review later  ');
    await userEvent.click(save);
    expect(await screen.findByText('Review later')).toBeInTheDocument();
    const post = fetch.mock.calls.find(([, options]) => options?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ decision: 'DEFERRED', reason: 'Review later' });
    expect(screen.queryByRole('radio', { name: /Review later/ })).not.toBeInTheDocument();
  });

  it.each([['ACCEPTED', 'Accept suggestion'], ['DISMISSED', 'Do not accept']] as const)(
    'finds saved-for-later historical advice in history and finalizes it as %s', async (decision, label) => {
      let saved: Recommendation = { ...row, eventId: null, expiresAt: null, status: 'DEFERRED', guidance: null,
        title: 'Congestion in Aisle', reviewedByName: 'Demo Manager', reviewedByUserId: 'manager', reviewedAt: now,
        decisionReason: 'Discuss the aisle layout', recommendationType: 'INSPECT_HISTORICAL_CONGESTION',
        historicalEvidence: { from: '2026-11-12', to: '2026-11-12', timeZone: 'Asia/Ho_Chi_Minh', zoneName: 'Aisle',
          eventTypeName: 'Congestion', source: 'EVENTS', localHour: null, eventCount: 2, daysWithEvents: 1, periodDays: 1,
          evidenceVersion: 'historical-pattern-v3', ruleVersion: 'historical-pattern-v3', dataScope: 'LIVE' } };
      const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
        const path = new URL(String(url)).pathname;
        if (options?.method === 'POST') {
          const body = JSON.parse(String(options.body));
          saved = { ...saved, status: body.decision, decisionReason: body.reason };
          return json(saved);
        }
        if (path.endsWith(`/recommendations/${id}`)) return json(saved);
        if (path.endsWith('/recommendations')) return json({ items: [saved], page: 1, pageSize: 20, hasMore: false });
        return json([]);
      });
      view('/manager/recommendations');
      await screen.findByRole('heading', { name: 'Recommendation history' });
      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'DEFERRED');
      await waitFor(() => expect(fetch.mock.calls.some(([url]) => new URL(String(url)).searchParams.get('status') === 'DEFERRED')).toBe(true));
      const history = screen.getByRole('table', { name: 'Recommendations' });
      await userEvent.click(within(history).getByRole('link', { name: 'Congestion · Aisle' }));
      expect(await screen.findByText('Saved for later review.')).toBeInTheDocument();
      expect(screen.getByText('Discuss the aisle layout')).toBeInTheDocument();
      expect(screen.queryByRole('radio', { name: 'Review later' })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('radio', { name: label }));
      await userEvent.type(screen.getByLabelText(/Reason/), 'Reviewed with the team');
      await userEvent.click(screen.getByRole('button', { name: 'Save decision' }));
      await waitFor(() => expect(saved.status).toBe(decision));
      expect(await screen.findByText('Reviewed with the team')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Save decision' })).not.toBeInTheDocument();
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
    expect(await screen.findByText('2 people')).toBeInTheDocument();
    expect(screen.getByText('7 PEOPLE')).toBeInTheDocument();
    expect(screen.getByText('Cleared')).toBeInTheDocument();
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

  it('uses store activity even for old demo URLs and keeps the summary visible without expanders', async () => {
    const calls: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/zones') || path === '/api/me/notifications') return json([]);
      if (path.endsWith('/analyze')) {
        const query = JSON.parse(String(options?.body)); calls.push(query);
        return json({ recommendations: [], reason: 'NO_RECURRING_PATTERN', summary: { ...analysisSummary, dataScope: query.dataScope } });
      }
      return json({ items: [], page: 1, hasMore: false });
    });
    view('/manager/recommendations?from=2026-11-01&to=2026-11-12&dataScope=RECORDED');
    expect(screen.getByLabelText('Records')).toHaveValue('BOTH');
    expect(screen.queryByLabelText('Data source')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Analyze activity' }));
    expect(await screen.findByRole('heading', { name: 'Activity summary' })).toBeVisible();
    expect(screen.getByText('Demo videos and records with no known source are excluded.')).toBeVisible();
    expect(within(screen.getByRole('banner')).getByText('Updated 12 Nov 2026, 16:00')).toBeVisible();
    expect(screen.queryByLabelText('Analysis overview')).not.toBeInTheDocument();
    expect(screen.queryByText('More filters')).not.toBeInTheDocument();
    expect(screen.queryByText('Analysis details')).not.toBeInTheDocument();
    expect(calls[0]).toMatchObject({ source: 'BOTH', dataScope: 'LIVE' });
    await userEvent.selectOptions(screen.getByLabelText('Records'), 'EVENTS');
    expect(screen.queryByRole('heading', { name: 'Activity summary' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Analyze activity' }));
    await screen.findByRole('heading', { name: 'Activity summary' });
    expect(calls[1]).toMatchObject({ source: 'EVENTS', dataScope: 'LIVE' });
  });

  it('allows a daily summary and distinguishes no data from missing recurrence', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/zones') || path === '/api/me/notifications') return json([]);
      if (path.endsWith('/analyze')) return json({ recommendations: [], reason: 'NO_RECURRING_PATTERN',
        summary: { ...analysisSummary, from: '2026-11-12', events: { total: 1, eligible: 1 } } });
      return json({ items: [], page: 1, hasMore: false });
    });
    view('/manager/recommendations?from=2026-11-12&to=2026-11-12');
    await userEvent.click(screen.getByRole('button', { name: 'Analyze activity' }));
    expect(await screen.findByText(/No action suggested/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Activity summary' })).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([['EVENTS', 2], ['EVENTS', 7], ['INCIDENTS', 2]] as const)('can analyze and review %s with %i independent occurrences on one day', async (source, count) => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/zones') || path === '/api/me/notifications') return json([]);
      if (path.endsWith('/analyze')) {
        expect(JSON.parse(String(options?.body))).toEqual({ from: '2026-11-12', to: '2026-11-12', source, dataScope: 'LIVE' });
        return json({ reason: null, summary: { ...analysisSummary, from: '2026-11-12', to: '2026-11-12', source },
          recommendations: [{ ...row, eventId: null, historicalEvidence: { from: '2026-11-12', to: '2026-11-12', timeZone: 'Asia/Ho_Chi_Minh',
            zoneName: 'Checkout', eventTypeName: 'Problem', localHour: null, source, eventCount: count, daysWithEvents: 1, periodDays: 1,
            evidenceVersion: 'historical-pattern-v3', ruleVersion: 'historical-pattern-v3', dataScope: 'LIVE' } }] });
      }
      return json({ items: [], page: 1, hasMore: false });
    });
    view(`/manager/recommendations?from=2026-11-12&to=2026-11-12&source=${source}`);
    await userEvent.click(screen.getByRole('button', { name: 'Analyze activity' }));
    const results = await screen.findByRole('region', { name: 'Generated recommendations' });
    expect(within(results).getByText(`${count} ${source === 'EVENTS' ? 'events' : 'incidents'} on 1 day.`)).toBeVisible();
    expect(within(results).getByRole('link', { name: 'Review recommendation' })).toHaveAttribute('href', `/manager/recommendations/${id}`);
    expect(screen.queryByText(/Choose at least 2 days|across different days yet|must also be in the same time slot/)).not.toBeInTheDocument();
  });

  it('counts analyzed records only, excluding dismissed incidents and ineligible events', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/zones') || path === '/api/me/notifications') return json([]);
      if (path.endsWith('/analyze')) return json({ recommendations: [], reason: 'AI_UNAVAILABLE',
        summary: { ...analysisSummary, events: { total: 4, eligible: 3 }, incidents: { total: 7, eligible: 6 } } });
      return json({ items: [], page: 1, hasMore: false });
    });
    view('/manager/recommendations?from=2026-11-01&to=2026-11-12');
    await userEvent.click(screen.getByRole('button', { name: 'Analyze activity' }));
    expect((await screen.findByText('Events analyzed')).nextElementSibling).toHaveTextContent(/^3$/);
    expect(screen.getByText('Incidents analyzed').nextElementSibling).toHaveTextContent(/^6$/);
  });

  it('does not present a source excluded by the filter as zero activity', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/zones') || path === '/api/me/notifications') return json([]);
      if (path.endsWith('/analyze')) return json({ recommendations: [], reason: 'NO_RECURRING_PATTERN',
        summary: { ...analysisSummary, source: 'EVENTS', incidents: { total: 0, eligible: 0 } } });
      return json({ items: [], page: 1, hasMore: false });
    });
    view('/manager/recommendations?from=2026-11-01&to=2026-11-12&source=EVENTS');
    await userEvent.click(screen.getByRole('button', { name: 'Analyze activity' }));
    expect(await screen.findByLabelText('Not included in this analysis')).toHaveTextContent('—');
  });

  it('shows the staffing result of accepted advice in history', async () => {
    const accepted = { ...row, eventId: null, status: 'ACCEPTED' };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async url => String(url).includes('/zones') ? json([])
      : String(url).endsWith('/' + id) ? json({ ...accepted, impacts: [{ status: 'IMPROVED', workDate: '2026-12-29', role: 'Floor Staff', target: 1 }] })
        : json({ items: [accepted], page: 1, pageSize: 20, hasMore: false }));
    view('/manager/recommendations');
    const history = await screen.findByRole('table', { name: 'Recommendations' });
    expect(await within(history).findByText('Improved')).toBeVisible();
    expect(within(history).getByText('Accepted')).toBeVisible();
  });

  it('identifies incident history from the recommendation type when the list omits evidence', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async url => String(url).includes('/zones') ? json([]) : json({
      items: [{ ...row, eventId: null, recommendationType: 'REVIEW_HISTORICAL_INCIDENT_PREVENTION' }], page: 1, hasMore: false,
    }));
    view('/manager/recommendations');
    const history = await screen.findByRole('row', { name: new RegExp(row.title) });
    expect(within(history).getByText('Incidents')).toBeVisible();
  });

  it('looks up the camera only when opening live incident records', async () => {
    const historical: Recommendation = { ...row, eventId: null, recommendationType: 'REVIEW_HISTORICAL_INCIDENT_PREVENTION',
      historicalEvidence: { from: '2026-11-01', to: '2026-11-12', timeZone: 'Asia/Ho_Chi_Minh', zoneName: 'Checkout',
        eventTypeName: 'Fall', source: 'INCIDENTS', localHour: null, eventCount: 2, daysWithEvents: 2, periodDays: 12,
        evidenceVersion: 'historical-pattern-v3', dataScope: 'LIVE' },
      historicalRecords: [{ recordId: 'incident-1', source: 'INCIDENTS', typeName: 'Fall', zoneName: 'Checkout',
        recordedAt: now, status: 'DETECTED', sourceKind: 'LIVE' }] };
    const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => String(url).includes('/incidents/')
      ? json({ title: 'Fall at checkout', detection: { cameraName: 'RealSense D435' } }) : json(historical));
    view(`/manager/recommendations/${id}`);
    const records = await screen.findByText('View records (2)');
    expect(request.mock.calls.some(([url]) => String(url).includes('/incidents/'))).toBe(false);
    await userEvent.click(records);
    expect(await screen.findByText('RealSense D435')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Fall at checkout' })).toBeVisible();
  });

  it('links each snapshotted Incident and requires an explicit Manager decision', async () => {
    const historical: Recommendation = { ...row, eventId: null, recommendationType: 'REVIEW_HISTORICAL_INCIDENT_PREVENTION',
      historicalEvidence: { from: '2026-11-01', to: '2026-11-12', timeZone: 'Asia/Ho_Chi_Minh', zoneName: 'Checkout',
        eventTypeName: 'Spill', source: 'INCIDENTS', localHour: null, eventCount: 2, daysWithEvents: 2, periodDays: 12,
        evidenceVersion: 'historical-pattern-v2', dataScope: 'LIVE' },
      historicalRecords: [{ recordId: 'incident-1', source: 'INCIDENTS', typeName: 'Spill', zoneName: 'Checkout',
        recordedAt: now, status: 'DETECTED', sourceKind: 'STAFF_REPORT' }] };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async url => String(url).endsWith('/incidents/incident-1')
      ? json({ title: 'Liquid spill on sales floor', status: 'CLOSED' }) : json(historical));
    view(`/manager/recommendations/${id}`);
    const save = await screen.findByRole('button', { name: 'Save decision' });
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByText('View records (2)'));
    expect(await screen.findByRole('link', { name: 'Liquid spill on sales floor' })).toHaveAttribute('href', '/manager/incidents/incident-1');
    expect(screen.getByText('detected')).toBeVisible();
    expect(screen.getByText('1 of 2 records')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    await userEvent.click(screen.getByRole('radio', { name: /Do not accept/ }));
    await userEvent.click(save);
    expect(screen.getByText('Choose or enter a reason to save.')).toBeVisible();
    await userEvent.type(screen.getByLabelText(/Reason/), 'Already addressed');
    expect(save).toBeEnabled();
  });

  it('shows every problem group in plain sentences and opens its records without expanding the page', async () => {
    const groups = Array.from({ length: 7 }, (_, index) => ({ recurring: index === 0,
      evidence: { from: '2026-11-01', to: '2026-11-12', timeZone: 'Asia/Ho_Chi_Minh', zoneName: `Aisle ${index}`,
        eventTypeName: 'Spill', source: 'INCIDENTS' as const, localHour: null, eventCount: 2,
        daysWithEvents: index === 0 ? 2 : 1, periodDays: 12, evidenceVersion: 'historical-pattern-v2' },
      records: [{ recordId: `incident-${index}`, source: 'INCIDENTS' as const, typeName: 'Spill', zoneName: `Aisle ${index}`,
        recordedAt: now, status: 'DETECTED', sourceKind: 'STAFF_REPORT' }] }));
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/zones') || path === '/api/me/notifications') return json([]);
      if (path.endsWith('/analyze')) return json({ recommendations: [], reason: 'AI_UNAVAILABLE', summary: { ...analysisSummary, groups } });
      return json({ items: [], page: 1, hasMore: false });
    });
    view('/manager/recommendations');
    await userEvent.click(screen.getByRole('button', { name: 'Analyze activity' }));
    const table = await screen.findByRole('table', { name: 'Activity by problem' });
    expect(within(table).getAllByRole('row')).toHaveLength(8);
    expect(within(table).getByText('2 incidents on 2 different days.')).toBeVisible();
    expect(within(table).getAllByText('2 incidents on 1 day.')).toHaveLength(6);
    expect(screen.queryByText('Recurring', { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText(/Show \d+ more patterns/)).not.toBeInTheDocument();
    const lastRow = within(table).getAllByRole('row').at(-1)!;
    const records = within(lastRow).getByRole('button', { name: 'View records (2)' });
    await userEvent.click(records);
    expect(screen.getByRole('dialog', { name: 'Source records' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Spill · Aisle 6' })).toHaveAttribute('href', '/manager/incidents/incident-6');
    await userEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(records).toHaveFocus();
    expect(within(table).getByText('Aisle 6')).toBeVisible();
  });

  it('explains changed evidence and links back to analysis with the original dates and source', async () => {
    const historical = { ...row, eventId: null, historicalEvidence: { from: '2026-11-01', to: '2026-11-12', timeZone: 'Asia/Ho_Chi_Minh',
      zoneName: 'Checkout', eventTypeName: 'Long queue', source: 'EVENTS', localHour: 17, eventCount: 2, daysWithEvents: 2,
      periodDays: 12, evidenceVersion: 'historical-pattern-v2', dataScope: 'RECORDED' } };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, options) => options?.method === 'POST'
      ? json({ code: 'RECOMMENDATION_EVIDENCE_UNAVAILABLE', detail: 'internal detail' }, 409) : json(historical));
    view(`/manager/recommendations/${id}`);
    await userEvent.click(await screen.findByRole('radio', { name: /Accept suggestion/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save decision' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The supporting records have changed. Update the analysis before deciding.');
    expect(screen.getByRole('link', { name: 'Update analysis' })).toHaveAttribute('href',
      '/manager/recommendations?from=2026-11-01&to=2026-11-12&zoneId=zone-1&source=EVENTS&dataScope=RECORDED');
    expect(screen.queryByText('internal detail')).not.toBeInTheDocument();
  });
});
