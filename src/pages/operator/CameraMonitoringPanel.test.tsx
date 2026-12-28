import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { CameraMonitoringPanel } from './CameraMonitoringPanel';
import type { CameraMonitoringState } from './useCameraMonitoring';
const state: CameraMonitoringState = { loading: false, runtimeError: '', feedError: '', runtime: { cameraId: 'cam', state: 'RUNNING', reason: 'MEASUREMENTS_ACTIVE', errorCode: null, videoSourceType: 'RECORDED', sessionId: 'session', sourceElapsedMs: 6000, observedAt: '2026-10-03T00:00:00Z', isStale: false, annotationContext: 'confidence:0.5', zones: [{ zoneId: 'z', zoneName: 'Frozen', configId: 'c', configVersion: '2026-10-03T00:00:00Z', configurationStatus: 'ACTIVE', confidence: .7, peopleCount: 3, queueCount: 0, issueCode: null, rules: [{ ruleId: 'r', incidentCode: 'LONG_QUEUE', incidentName: 'Long Queue', mode: 'QUEUE_LENGTH', unit: 'PEOPLE', warningThreshold: 1, criticalThreshold: 2, sustainSec: 1, cooldownSec: 300, metricValue: 0, warningProgressMs: 0, criticalProgressMs: 0, cooldownRemainingSec: 0, reason: 'QUEUE_DWELL_PENDING', incidentId: null, operationalEventPriority: 'WARNING' }] }] }, feed: { items: [], hasMore: false, nextCreatedAt: null, nextIncidentId: null } };
describe('live monitoring and incidents', () => {
  it('does not describe an incident detection as all clear when there are no operational events', () => {
    const zone = state.runtime!.zones[0];
    const rule = { ...zone.rules[0], mode: 'SPILL', reason: 'HAZARD_DETECTED', incidentName: 'Spill', metricValue: null, incidentId: 'spill-1' };
    render(<MemoryRouter><CameraMonitoringPanel workspace="operator" state={{ ...state, events: [], runtime: { ...state.runtime!, zones: [{ ...zone, rules: [rule] }] } }} /></MemoryRouter>);
    expect(screen.getByText('ACTIVE OPERATIONAL EVENTS')).toBeInTheDocument();
    expect(screen.getByText('No active operational events')).toBeInTheDocument();
    expect(screen.queryByText('No active events')).not.toBeInTheDocument();
    expect(screen.getByText('ZONE MONITORING')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open incident' })).toHaveAttribute('href', '/operator/incidents/spill-1');
  });
  it.each([
    ['SPILL', 'HAZARD_DETECTED', 'Hazard detected'],
    ['OBSTRUCTION', 'OBSERVATION_ENDED', 'Observation ended'],
    ['SPILL', 'HAZARD_UNVERIFIED', 'Hazard not verified'],
    ['OBSTRUCTION', 'HAZARD_EVIDENCE_UNAVAILABLE', 'Evidence unavailable'],
    ['SPILL', 'CONFIDENCE_TOO_LOW', 'Confidence too low'],
    ['OBSTRUCTION', 'COOLDOWN', 'Detector cooldown'],
  ])('shows %s detector status %s without numeric thresholds', (mode, reason, label) => {
    const zone = state.runtime!.zones[0];
    const rule = { ...zone.rules[0], mode, reason, incidentName: 'Hazard', metricValue: null, warningThreshold: null, criticalThreshold: null, unit: null, sustainSec: 10, clearDurationSec: 20, incidentId: 'incident/1' };
    render(<MemoryRouter><CameraMonitoringPanel workspace="operator" state={{ ...state, runtime: { ...state.runtime!, zones: [{ ...zone, issueCode: 'CHECKOUT_COVERAGE_UNAVAILABLE', rules: [rule] }] } }} /></MemoryRouter>);
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText('Sustain: 10s')).toBeInTheDocument();
    expect(screen.getByText('Clear: 20s')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open incident' })).toHaveAttribute('href', '/operator/incidents/incident%2F1');
    expect(screen.queryByText(/Waiting for first reading|No reading|unit unavailable|Warning|Critical|Below thresholds/i)).not.toBeInTheDocument();
  });

  it('does not present a stale hazard observation as a current detection', () => {
    const zone = state.runtime!.zones[0];
    const rule = { ...zone.rules[0], mode: 'SPILL', reason: 'HAZARD_DETECTED', metricValue: null };
    render(<CameraMonitoringPanel workspace="operator" state={{ ...state, runtime: { ...state.runtime!, isStale: true, zones: [{ ...zone, rules: [rule] }] } }} />);
    expect(screen.getByText('Detector status unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Hazard detected')).not.toBeInTheDocument();
  });

  it('does not show all clear before events have loaded', () => {
    render(<CameraMonitoringPanel workspace="operator" state={{ ...state, loading: true, events: null }} />);
    expect(screen.getByText('Loading events…')).toBeInTheDocument();
    expect(screen.queryByText('No active events')).not.toBeInTheDocument();
  });
  it('does not show stopped monitoring measurements as current', () => {
    render(<CameraMonitoringPanel workspace="operator" state={{ ...state, runtime: { ...state.runtime!, state: 'STOPPED' } }} />);
    expect(screen.getByText('No reading')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Queue length 0 people/)).not.toBeInTheDocument();
  });
  it.each([
    { peopleCount: 3, areaM2: 20, isStale: false, expected: /0[.,]15 people\/m²/ },
    { peopleCount: 0, areaM2: 20, isStale: false, expected: /0 people\/m²/ },
    { peopleCount: 3, areaM2: null, isStale: false, expected: /Unavailable/ },
    { peopleCount: null, areaM2: 20, isStale: false, expected: /Unavailable/ },
    { peopleCount: 3, areaM2: 0, isStale: false, expected: /Unavailable/ },
    { peopleCount: 3, areaM2: 20, isStale: true, expected: /Unavailable/ },
  ])('shows advisory density from count/area without changing the trigger: %j', ({ peopleCount, areaM2, isStale, expected }) => {
    const zone = state.runtime!.zones[0];
    const rule = { ...zone.rules[0], mode: 'PEOPLE_COUNT', metricValue: peopleCount };
    render(<CameraMonitoringPanel state={{ ...state, runtime: { ...state.runtime!, isStale, zones: [{ ...zone, peopleCount, areaM2, rules: [rule] }] } }} />);
    expect(screen.getByText(/Crowd density \(estimate\)/)).toHaveTextContent(expected);
    expect(screen.getByText('Warning').closest('p')).toHaveTextContent('Warning · 1 ≤ x < 2');
  });

  it('shows two people in a measured zone, hides the stalled count and displays the next reading', () => {
    const runtime = state.runtime!;
    const zone = runtime.zones[0];
    const panel = (count: number | null, isStale: boolean) => <CameraMonitoringPanel state={{
      ...state, runtime: { ...runtime, isStale, zones: [{ ...zone, peopleCount: count,
        rules: [{ ...zone.rules[0], mode: 'PEOPLE_COUNT', metricValue: count }] }] },
    }} />;
    const { rerender } = render(panel(2, false));
    expect(screen.getByLabelText(/People in ROI 2 people/)).toBeVisible();
    rerender(panel(null, true));
    expect(screen.getByText('No reading')).toBeVisible();
    expect(screen.queryByLabelText(/People in ROI/)).toBeNull();
    rerender(panel(1, false));
    expect(screen.getByLabelText(/People in ROI 1 people/)).toBeVisible();
  });

  it('does not imply the source is released while deactivation is pending', () => {
    render(<CameraMonitoringPanel state={{ ...state, runtime: { ...state.runtime!, state: 'STOPPING', reason: 'MONITORING_STOP_PENDING', zones: [] } }} />);
    expect(screen.getByText(/Wait until it stops before restarting playback/)).toBeInTheDocument();
  });
  it('shows each rule as one line with its reading and level, plus the queue dwell reason', () => {
    render(<CameraMonitoringPanel state={state} />);
    expect(screen.getByLabelText('Queue length 0 people, level Below thresholds')).toBeInTheDocument();
    expect(screen.queryByText(/People in ROI/)).not.toBeInTheDocument();
    expect(screen.getByText(/Waiting for someone to stay in the queue area for 5 seconds/)).toBeInTheDocument();
    expect(screen.getByText('Warning').closest('p')).toHaveTextContent('Warning · 1 ≤ x < 2');
    expect(screen.getByText('Critical').closest('p')).toHaveTextContent('Critical · x ≥ 2');
    expect(screen.getByText('Leave Warning when x < 1')).toBeInTheDocument();
    expect(screen.getByText('Leave Critical when x < 2')).toBeInTheDocument();
    expect(screen.queryByText(/Highest level reached/)).not.toBeInTheDocument();
    expect(screen.getByText('Rule details')).toBeInTheDocument();
    expect(screen.queryByText('OPEN INCIDENTS')).not.toBeInTheDocument();
  });
  it('lists the active operational events of this camera first', () => {
    render(<MemoryRouter><CameraMonitoringPanel state={{ ...state, events: [{ eventId: 'e1', sourceCode: 'EVT-1', eventTypeId: 't', eventTypeCode: 'LONG_QUEUE', eventTypeName: 'Long Queue', zoneId: 'z', zoneName: 'Checkout 1', cameraId: 'cam', cameraCode: 'CAM', cameraName: 'Cam', priority: 'CRITICAL', status: 'ACTIVE', metricValue: 7, measurementType: 'CHECKOUT_QUEUE_LENGTH', detectedAt: '2026-11-28T16:05:00Z', lastObservedAt: '2026-11-28T16:06:00Z', clearedAt: null, updatedAt: '2026-11-28T16:06:00Z', taskCount: 1 }] }} eventsBase="/operator/events" /></MemoryRouter>);
    const card = screen.getByRole('article', { name: 'Long Queue event' });
    expect(card).toHaveTextContent('Critical');
    expect(card).toHaveTextContent('Checkout 1 · 7 people · since 23:05');
    expect(card).toHaveTextContent('1 task');
    expect(within(card).getByRole('link', { name: 'Open event' })).toHaveAttribute('href', '/operator/events/e1');
  });
  it('links an existing task alongside its event', () => {
    render(<MemoryRouter><CameraMonitoringPanel state={{ ...state, eventTasks: { e1: { label: 'Awaiting verification', tone: 'warning', taskId: 'task-1' } }, events: [{ eventId: 'e1', sourceCode: 'EVT-1', eventTypeId: 't', eventTypeCode: 'LONG_QUEUE', eventTypeName: 'Long Queue', zoneId: 'z', zoneName: 'Checkout 1', cameraId: 'cam', cameraCode: 'CAM', cameraName: 'Cam', priority: 'CRITICAL', status: 'ACTIVE', metricValue: 7, measurementType: 'CHECKOUT_QUEUE_LENGTH', detectedAt: '2026-11-28T16:05:00Z', lastObservedAt: '2026-11-28T16:06:00Z', clearedAt: null, updatedAt: '2026-11-28T16:06:00Z', taskCount: 1 }] }} eventsBase="/operator/events" tasksBase="/operator/tasks" /></MemoryRouter>);
    const card = screen.getByRole('article', { name: 'Long Queue event' });
    expect(card).toHaveTextContent('Critical');
    expect(card).toHaveTextContent('Checkout 1 · 7 people · since 23:05');
    expect(within(card).getByRole('link', { name: 'Open task' })).toHaveAttribute('href', '/operator/tasks/task-1');
    expect(within(card).getByRole('link', { name: 'Open event' })).toHaveAttribute('href', '/operator/events/e1');
  });
  it('folds the AI rules into each covered zone and keeps rules visible when the camera is down', () => {
    const down = { ...state, runtime: { ...state.runtime!, state: 'ERROR', reason: 'CAMERA_NOT_ACTIVE', isStale: true, zones: [state.runtime!.zones[0], { ...state.runtime!.zones[0], zoneId: 'b', zoneName: 'Beverage', configurationStatus: 'NOT_CONFIGURED', rules: [] }] } };
    render(<CameraMonitoringPanel state={down} zones={[{ zoneId: 'z', name: 'Frozen', coverage: { label: 'No live camera', tone: 'danger' } }, { zoneId: 'b', name: 'Beverage' }]} />);
    const zone = screen.getByRole('article', { name: 'Frozen zone' });
    expect(zone).toHaveTextContent('No live camera');
    expect(zone).toHaveTextContent('Long Queue');
    expect(zone).toHaveTextContent('No reading');
    expect(screen.getByRole('article', { name: 'Beverage zone' })).toHaveTextContent('AI monitoring is not configured for this zone.');
    expect(screen.getAllByText('Camera is not active. Measurements are stale.')).toHaveLength(1);
    expect(screen.queryByText('AI MONITORING')).not.toBeInTheDocument();
  });
  it('waits quietly while a checkout counter warms up and flags it only once it lasts', () => {
    const zone = { ...state.runtime!.zones[0], issueCode: 'CHECKOUT_COVERAGE_UNAVAILABLE', rules: [{ ...state.runtime!.zones[0].rules[0], mode: 'CHECKOUT_QUEUE_LENGTH', metricValue: null, reason: 'CHECKOUT_COVERAGE_UNAVAILABLE' }] };
    const warming = { ...state, runtime: { ...state.runtime!, zones: [zone] } };
    const { rerender } = render(<CameraMonitoringPanel state={warming} />);
    expect(screen.getByText('Waiting for first reading…')).toBeInTheDocument();
    expect(screen.queryByText(/CHECKOUT COVERAGE/)).not.toBeInTheDocument();
    rerender(<CameraMonitoringPanel state={{ ...warming, stuckZoneIds: ['z'] }} />);
    expect(screen.getByText('No checkout reading yet. Check the Lane, Staff and Service ROIs.')).toBeInTheDocument();
    expect(screen.getByText('No reading')).toBeInTheDocument();
  });
  it('hides evaluator bookkeeping such as threshold sustained', () => {
    const zone = { ...state.runtime!.zones[0], rules: [{ ...state.runtime!.zones[0].rules[0], metricValue: 3, currentLevel: 'WARNING' as const, reason: 'THRESHOLD_SUSTAINED' }] };
    render(<CameraMonitoringPanel state={{ ...state, runtime: { ...state.runtime!, zones: [zone] } }} />);
    expect(screen.getByLabelText('Queue length 3 people, level Warning')).toBeInTheDocument();
    expect(screen.queryByText(/THRESHOLD SUSTAINED/)).not.toBeInTheDocument();
  });
  it('turns an event whose task ran out of dispatch rings into an assign action', () => {
    const event = { eventId: 'e1', sourceCode: 'EVT-1', eventTypeId: 't', eventTypeCode: 'LONG_QUEUE', eventTypeName: 'Long Queue', zoneId: 'z', zoneName: 'Checkout 1', cameraId: 'cam', cameraCode: 'CAM', cameraName: 'Cam', priority: 'CRITICAL', status: 'ACTIVE', metricValue: 3, measurementType: 'CHECKOUT_QUEUE_LENGTH', detectedAt: '2026-11-28T16:56:00Z', lastObservedAt: '2026-11-28T16:57:00Z', clearedAt: null, updatedAt: '2026-11-28T16:57:00Z', taskCount: 1 };
    render(<MemoryRouter><CameraMonitoringPanel state={{ ...state, events: [event], eventTasks: { e1: { label: 'Needs manual assignment', tone: 'danger', taskId: 't1', needsAssignment: true } } }} eventsBase="/operator/events" tasksBase="/operator/tasks" /></MemoryRouter>);
    const card = screen.getByRole('article', { name: 'Long Queue event' });
    expect(card).toHaveTextContent('Needs manual assignment');
    expect(within(card).getByRole('link', { name: 'Assign Staff' })).toHaveAttribute('href', '/operator/tasks/t1');
  });
  it('says plainly when the camera has no active event', () => {
    render(<CameraMonitoringPanel state={{ ...state, events: [] }} />);
    expect(screen.getByText('No active events')).toBeInTheDocument();
  });
  it('shows activation ranges, separate exit thresholds and the level currently held by the rule', () => {
    const zone = state.runtime!.zones[0];
    const rule = { ...zone.rules[0], warningThreshold: 10, criticalThreshold: 20, warningExitThreshold: 8, criticalExitThreshold: 18, metricValue: 19, currentLevel: 'CRITICAL' as const };
    render(<CameraMonitoringPanel state={{ ...state, runtime: { ...state.runtime!, zones: [{ ...zone, rules: [rule] }] } }} />);
    expect(screen.getByText('Warning').closest('p')).toHaveTextContent('Warning · 10 ≤ x < 20');
    expect(screen.getByText('Critical', { selector: 'strong' }).closest('p')).toHaveTextContent('Critical · x ≥ 20');
    expect(screen.getByText('Leave Warning when x < 8')).toBeInTheDocument();
    expect(screen.getByText('Leave Critical when x < 18')).toBeInTheDocument();
    expect(screen.getByLabelText('Queue length 19 people, level Critical')).toBeInTheDocument();
  });

  it('shows only the Long Queue reading for a checkout zone, not lane occupancy', () => {
    const zone = state.runtime!.zones[0];
    const rule = { ...zone.rules[0], mode: 'CHECKOUT_QUEUE_LENGTH', metricValue: 1 };
    render(<CameraMonitoringPanel state={{ ...state, runtime: { ...state.runtime!, zones: [
      { ...zone, peopleCount: null, lanePeopleCount: 5, queueCount: 1, rules: [rule] },
    ] } }} />);
    expect(screen.getByLabelText('Queue length 1 people, level Below thresholds')).toBeInTheDocument();
    expect(screen.queryByText(/People in lane/)).not.toBeInTheDocument();
  });

  it('shows stale errors instead of an empty or healthy feed', () => {
    render(<CameraMonitoringPanel state={{ ...state, runtimeError: 'Runtime unavailable', feedError: 'Feed unavailable', feed: null }} />);
    expect(screen.getByText(/Last runtime data is stale/)).toBeInTheDocument();
    expect(screen.getByText('Feed unavailable')).toBeInTheDocument();
  });
  it('labels DETECTED demo incidents as not dispatched and retains the trigger-camera label', () => {
    render(<CameraMonitoringPanel state={{ ...state, feed: { ...state.feed!, items: [{ incidentId: 'i', zoneId: 'z', zoneName: 'Frozen', incidentCode: 'OVERCROWDING_CONGESTION', incidentName: 'Overcrowding', triggerCameraId: 'old', triggerCameraName: 'Previous camera', status: 'DETECTED', title: 'Crowd incident', createdAt: '2026-10-03T00:00:00Z', updatedAt: '2026-10-03T00:00:01Z', closedAt: null, slaPolicyId: 'policy-1', slaPriorityCode: 'HIGH', slaPolicyVersion: 3, responseDeadlineAt: '2026-11-05T10:30:00Z', resolutionDeadlineAt: '2026-11-05T11:00:00Z', mitigatedAt: null, metricValue: 3, measurementMode: 'PEOPLE_COUNT', thresholdUnit: 'PEOPLE', videoSourceType: 'RECORDED', isDemo: true }] } }} />);
    expect(screen.getByText(/AI created · not dispatched/)).toBeInTheDocument();
    expect(screen.getAllByText(/DEMO/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Previous camera/)).toBeInTheDocument();
    expect(screen.getByText('SLA High')).toBeInTheDocument();
    expect(screen.queryByText(/Policy snapshot/)).not.toBeInTheDocument();
    expect(screen.getByText((_, element) => element?.tagName === 'P' && element.textContent === 'Respond by 5 Nov 2026, 17:30 · Resolve by 5 Nov 2026, 18:00')).toBeInTheDocument();
    expect(within(screen.getByText('Crowd incident').closest('article')!).queryByText(/^critical$/i)).not.toBeInTheDocument();
  });
  it('shows an explicit unavailable state instead of inventing SLA data', () => {
    render(<CameraMonitoringPanel state={{ ...state, feed: { ...state.feed!, items: [{ incidentId: 'i', zoneId: 'z', zoneName: 'Frozen', incidentCode: 'LONG_QUEUE', incidentName: 'Long queue', triggerCameraId: null, triggerCameraName: null, status: 'OPEN', title: 'Queue incident', createdAt: '2026-11-05T10:00:00Z', updatedAt: '2026-11-05T10:01:00Z', closedAt: null, slaPolicyId: null, slaPriorityCode: null, slaPolicyVersion: null, responseDeadlineAt: null, resolutionDeadlineAt: null, mitigatedAt: null, metricValue: 4, measurementMode: 'QUEUE_LENGTH', thresholdUnit: 'PEOPLE', videoSourceType: 'LIVE', isDemo: false }] } }} />);
    expect(screen.getByText('SLA unavailable')).toBeInTheDocument();
    expect(screen.queryByText(/Respond by/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Resolve by/)).not.toBeInTheDocument();
  });
  it('ignores a legacy incident severity field on an open runtime incident', () => {
    const legacy = { ...state, runtime: { ...state.runtime!, zones: [{ ...state.runtime!.zones[0], rules: [{ ...state.runtime!.zones[0].rules[0], incidentId: 'incident-1', incidentSeverity: 'CRITICAL' }] }] } } as unknown as CameraMonitoringState;
    render(<CameraMonitoringPanel state={legacy} />);
    expect(screen.getByText('Open incident')).toBeInTheDocument();
    // Rule details always include the Critical threshold, independent of the live level.
    expect(screen.getByLabelText(/level Below thresholds/)).toBeInTheDocument();
    expect(screen.queryAllByText(/^critical$/i).filter(label => !label.closest('details'))).toHaveLength(0);
  });
  it('distinguishes Draft and completed, cooldown and sustain pending', () => {
    render(<CameraMonitoringPanel state={{ ...state, runtime: { ...state.runtime!, state: 'COMPLETED', zones: [{ ...state.runtime!.zones[0], configurationStatus: 'DRAFT', peopleCount: null, queueCount: null, rules: [{ ...state.runtime!.zones[0].rules[0], reason: 'SUSTAIN_PENDING', metricValue: null, cooldownRemainingSec: 20, warningProgressMs: 500 }] }] } }} />);
    expect(screen.queryByText(/Deactivate → Activate|COMPLETED/)).not.toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(screen.getByText(/20s cooldown remaining/)).toBeInTheDocument();
    expect(screen.getByText(/Waiting for the reading to stay above the threshold/)).toBeInTheDocument();
  });
  it('shows estimated density on the operator camera for a live people count', () => {
    const zone = state.runtime!.zones[0];
    const rule = { ...zone.rules[0], mode: 'PEOPLE_COUNT', metricValue: 3 };
    render(<CameraMonitoringPanel workspace="operator" state={{ ...state, runtime: {
      ...state.runtime!, isStale: false, zones: [{ ...zone, peopleCount: 3, areaM2: 20, rules: [rule] }],
    } }} />);
    expect(screen.getByText(/Crowd density/)).toHaveTextContent(/0[.,]15 people[/]m²/);
  });

  it('keeps operator thresholds in people and marks stale density unavailable without the incident feed', () => {
    const incident = { incidentId: 'i', zoneId: 'z', zoneName: 'Frozen', incidentCode: 'LONG_QUEUE', incidentName: 'Long queue', triggerCameraId: null, triggerCameraName: null, status: 'OPEN', title: 'Queue incident', createdAt: '2026-11-05T10:00:00Z', updatedAt: '2026-11-05T10:01:00Z', closedAt: null, slaPolicyId: null, slaPriorityCode: null, slaPolicyVersion: null, responseDeadlineAt: null, resolutionDeadlineAt: null, mitigatedAt: null, metricValue: 4, measurementMode: 'QUEUE_LENGTH', thresholdUnit: 'PEOPLE', videoSourceType: 'LIVE', isDemo: false };
    const zone = state.runtime!.zones[0];
    const rule = { ...zone.rules[0], mode: 'PEOPLE_COUNT', incidentId: incident.incidentId,
      warningThreshold: 2, criticalThreshold: 4, warningExitThreshold: 1, criticalExitThreshold: 3 };
    render(<CameraMonitoringPanel workspace="operator" state={{
      ...state, runtime: { ...state.runtime!, isStale: true, zones: [{ ...zone, areaM2: null, rules: [rule] }] },
      feed: { ...state.feed!, items: [incident], hasMore: true }, feedError: 'Feed unavailable',
    }} />);
    expect(screen.getByText(/Crowd density/)).toHaveTextContent('Unavailable');
    expect(screen.queryByText(/open incident|Queue incident|Feed unavailable|newest incidents/i)).not.toBeInTheDocument();
    expect(screen.getByText('No reading')).toBeVisible();
    expect(screen.getByText('Warning').closest('p')).toHaveTextContent('Warning · 2 ≤ people < 4');
    expect(screen.getByText('Critical').closest('p')).toHaveTextContent('Critical · people ≥ 4');
    expect(screen.getByText('Leave Warning when people < 1')).toBeInTheDocument();
    expect(screen.getByText('Leave Critical when people < 3')).toBeInTheDocument();
  });
});
