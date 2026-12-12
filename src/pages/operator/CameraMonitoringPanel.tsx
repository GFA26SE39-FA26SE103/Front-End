import { displayStatus } from '../../displayStatus';
import { useState } from 'react';
import { DetailLink } from '../manager/DetailNavigation';
import { dismissIncident } from '../../api/incidents';
import { Dialog } from '../../components/Dialog';
import { Button, Chip, Overline, type Tone } from '../../components/ui';
import type { IncidentFeedItem } from '../../api/monitoringRuntime';
import { WARMUP_ISSUE as WARMUP, type CameraMonitoringState } from './useCameraMonitoring';
import s from './OperatorCameraLive.module.css';

const reasons: Record<string, string> = {
  MONITORING_STOP_PENDING: 'Monitoring is stopping. Wait until it stops before restarting playback.',
  NO_ACTIVE_CONFIGURATION: 'No active monitoring configuration.', SUSTAIN_PENDING: 'Waiting for the reading to stay above the threshold.',
  QUEUE_DWELL_PENDING: 'Waiting for someone to stay in the queue area for 5 seconds.',
  COOLDOWN: 'Cooldown after incident closure.', RULE_RUNTIME_UNSUPPORTED: 'This rule measurement is not supported yet.',
  MEASUREMENT_SOURCE_AMBIGUOUS: 'Zone has multiple active cameras. Select one active measurement mapping in Store layout.',
  DENSITY_AREA_REQUIRED: 'Enter the measured zone area in Store layout before activating crowd density.',
  DENSITY_SINGLE_ROI_REQUIRED: 'Use one active ROI covering the measured zone area.',
  MONITORING_SCHEMA_NOT_READY: 'Monitoring is unavailable. Contact your administrator.',
  CAMERA_NOT_ACTIVE: 'Camera is not active.', CAMERA_STREAM_UNAVAILABLE: 'Camera stream is unavailable.',
  AI_SERVICE_UNAVAILABLE: 'AI service is unavailable.', AI_MONITORING_START_PENDING: 'Monitoring is starting…',
  NO_ENABLED_COUNTERS: 'No enabled checkout counter in this zone.',
};
// Internal evaluator states the level chip already expresses; the Operator never needs them spelled out.
const silent = new Set(['COMPLETED', 'MEDIA_COMPLETED', 'MEASUREMENTS_ACTIVE', 'MEASUREMENTS_AVAILABLE', 'BELOW_THRESHOLD', 'THRESHOLD_SUSTAINED', 'RECOVERY_SUSTAINED', 'RECOVERY_PENDING']);
const reasonLabel = (code: string) => reasons[code] ?? displayStatus(code);
const queueModes = new Set(['QUEUE_LENGTH', 'CHECKOUT_QUEUE_LENGTH']);
const densityDisplay = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 });
const seconds = (value: number) => (value / 1000).toFixed(1).replace(/\.0$/, '');
const date = (value: string) => new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short' });
const time = (value: string) => new Date(value).toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
const slaTone = (priority: string | null): Tone => priority === 'CRITICAL' ? 'danger' : priority === 'HIGH' ? 'warning' : priority === 'MEDIUM' ? 'primary' : 'neutral';
const levelLabel = (level?: string | null) => level === 'CRITICAL' ? 'Critical' : level === 'WARNING' ? 'Warning' : level ?? 'Below thresholds';
const levelTone = (level?: string | null): Tone => level === 'CRITICAL' ? 'danger' : level === 'WARNING' ? 'warning' : 'neutral';
const unitLabel = (unit: string) => unit === 'PEOPLE' ? 'people' : unit;
const metricName = (mode: string) => mode === 'PEOPLE_COUNT' ? 'People in ROI' : queueModes.has(mode) ? 'Queue length' : mode.replaceAll('_', ' ');
const ended = (incident: IncidentFeedItem) => !!incident.closedAt || ['CLOSED', 'DISMISSED'].includes(incident.status);

export type CoveredZone = { zoneId: string; name: string; coverage?: { label: string; tone: Tone } };
export function CameraMonitoringPanel({ state, canDismiss = false, eventsBase, tasksBase, zones, zonesNote }: {
  state: CameraMonitoringState; canDismiss?: boolean; eventsBase?: string; tasksBase?: string; zones?: CoveredZone[]; zonesNote?: string;
}) {
  const { runtime, feed, runtimeError, feedError, loading, events, eventsError, eventTasks, stuckZoneIds } = state;
  const [target, setTarget] = useState<IncidentFeedItem | null>(null);
  const [reason, setReason] = useState('');
  const [dismissError, setDismissError] = useState('');
  const [dismissing, setDismissing] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [dismissMessage, setDismissMessage] = useState('');
  const incidents = feed?.items.filter(incident => !dismissedIds.has(incident.incidentId));
  const runtimeReason = runtime ? runtime.errorCode ?? runtime.reason : '';
  const live = !!runtime && !runtime.isStale && !runtimeError && runtime.state !== 'ERROR';
  const closeDialog = () => { setTarget(null); setReason(''); setDismissError(''); };
  const submitDismiss = async () => {
    if (!target) return;
    const value = reason.trim();
    if (!value) return setDismissError('Enter a reason before dismissing this incident.');
    setDismissing(true); setDismissError(''); setDismissMessage('');
    try {
      await dismissIncident(target.incidentId, value);
      setDismissedIds(current => new Set(current).add(target.incidentId));
      setDismissMessage('Incident dismissed.');
      closeDialog();
    } catch (cause) {
      setDismissError(cause instanceof Error ? cause.message : 'Could not dismiss this incident.');
    } finally {
      setDismissing(false);
    }
  };
  const zoneCards: CoveredZone[] = [...(zones ?? []), ...(runtime?.zones ?? [])
    .filter(zone => !zones?.some(item => item.zoneId === zone.zoneId)).map(zone => ({ zoneId: zone.zoneId, name: zone.zoneName }))];
  const showReason = !!runtime && runtime.state !== 'COMPLETED' && (!live || runtime.state !== 'RUNNING') && !silent.has(runtimeReason);
  return <><section className={s.monitoring} aria-label="Monitoring and incidents">
    {loading && !runtime && <p role="status" className={s.muted}>Loading monitoring…</p>}
    {runtimeError && <p role="alert">{runtimeError}{runtime ? ' · Last runtime data is stale.' : ''}</p>}
    {showReason && <p>{reasonLabel(runtimeReason)}{runtime.isStale && !runtimeError ? ' Measurements are stale.' : ''}</p>}

    <Overline>ACTIVE EVENTS</Overline>
    {eventsError && <p role="alert">{eventsError}{events ? ' · Last event list is stale.' : ''}</p>}
    {!eventsError && !events?.length && <p className={s.allClear}>No active events</p>}
    {events?.map(event => {
      const task = eventTasks?.[event.eventId];
      return <article key={event.eventId} className={s.incident} aria-label={`${event.eventTypeName} event`}>
        <div className={s.cardHead}><strong>{event.eventTypeName}</strong><Chip tone={levelTone(event.priority)}>{levelLabel(event.priority)}</Chip></div>
        <p>{event.zoneName} · {event.metricValue} {queueModes.has(event.measurementType) || event.measurementType === 'PEOPLE_COUNT' ? 'people' : ''} · since {time(event.detectedAt)}</p>
        {task ? <p className={task.needsAssignment ? s.needsAction : s.muted}>{task.label}</p>
          : !eventTasks && <p className={s.muted}>{event.taskCount ? `${event.taskCount} task${event.taskCount > 1 ? 's' : ''}` : 'No task yet'}</p>}
        {task?.needsAssignment && task.taskId && tasksBase
          ? <DetailLink to={`${tasksBase}/${task.taskId}`}>Assign Staff</DetailLink>
          : eventsBase && <DetailLink to={`${eventsBase}/${event.eventId}`}>Open event</DetailLink>}
      </article>;
    })}

    <Overline>ZONES</Overline>
    {zonesNote && <p className={s.muted}>{zonesNote}</p>}
    {zoneCards.map(card => {
      const zone = runtime?.zones.find(item => item.zoneId === card.zoneId);
      const configured = !!zone && zone.configurationStatus !== 'NOT_CONFIGURED';
      const count = zone?.peopleCount;
      const area = zone?.areaM2;
      const density = live && zone?.configurationStatus === 'ACTIVE' && !zone.issueCode
        && typeof count === 'number' && Number.isFinite(count) && Number.isInteger(count) && count >= 0
        && typeof area === 'number' && Number.isFinite(area) && area >= .01 && area <= 9999999999.99
        ? count / area : null;
      const warming = live && zone?.issueCode === WARMUP;
      const stuck = warming && !!stuckZoneIds?.includes(card.zoneId);
      const zoneNote = zone?.issueCode && zone.issueCode !== runtimeReason
        ? zone.issueCode === WARMUP ? (stuck ? 'No checkout reading yet. Check the Lane, Staff and Service ROIs.' : '') : reasonLabel(zone.issueCode)
        : '';
      return <article key={card.zoneId} className={s.incident} aria-label={`${card.name} zone`}>
        <div className={s.cardHead}><strong>{card.name}</strong><span className={s.chips}>
          {configured && zone.configurationStatus !== 'ACTIVE' && <Chip tone="neutral">{displayStatus(zone.configurationStatus)}</Chip>}
          {card.coverage && <Chip tone={card.coverage.tone} pill>{card.coverage.label}</Chip>}
        </span></div>
        {!configured ? <p className={s.muted}>AI monitoring is not configured for this zone.</p> : <>
          {zoneNote && <p>{zoneNote}</p>}
          {zone.rules.some(rule => rule.mode === 'PEOPLE_COUNT') && <p className={s.muted}>
            Crowd density (estimate): {density === null ? 'Unavailable' : `${densityDisplay.format(density)} people/m²`}
          </p>}
          {zone.rules.map(rule => {
            const hasMetric = live && rule.metricValue !== null;
            const value = rule.mode === 'CROWD_DENSITY' ? `${densityDisplay.format(rule.metricValue ?? 0)} people/m²` : `${rule.metricValue} ${unitLabel(rule.unit)}`;
            const ruleNote = rule.reason !== zone.issueCode && rule.reason !== runtimeReason && !silent.has(rule.reason) ? reasonLabel(rule.reason) : '';
            return <div key={rule.ruleId} className={s.runtimeRule}>
              <div className={s.cardHead}><strong>{rule.incidentName}</strong>
                {hasMetric
                  ? <span className={s.levelLine} aria-label={`${metricName(rule.mode)} ${value}, level ${levelLabel(rule.currentLevel)}`}><span>{value}</span><Chip tone={levelTone(rule.currentLevel)}>{levelLabel(rule.currentLevel)}</Chip></span>
                  : <span className={s.levelLine}>{warming && !stuck ? 'Waiting for first reading…' : 'No reading'}</span>}
              </div>
              {live && (ruleNote || rule.cooldownRemainingSec > 0) && <p>{[ruleNote, rule.cooldownRemainingSec > 0 ? `${Math.ceil(rule.cooldownRemainingSec)}s cooldown remaining` : ''].filter(Boolean).join(' · ')}</p>}
              {rule.incidentId && <p>Open incident</p>}
              <details className={s.ruleDetails}><summary>Rule details</summary>
              <p>
                <strong>Warning</strong> · {rule.warningThreshold} ≤ x &lt; {rule.criticalThreshold}<br />
                <span className={s.muted}>Leave Warning when x &lt; {rule.warningExitThreshold ?? rule.warningThreshold}</span>
              </p>
              <p>
                <strong>Critical</strong> · x ≥ {rule.criticalThreshold}<br />
                <span className={s.muted}>Leave Critical when x &lt; {rule.criticalExitThreshold ?? rule.criticalThreshold}</span>
              </p>
              <p>Warning sustain: {seconds(rule.warningProgressMs)}/{rule.sustainSec}s · Critical: {seconds(rule.criticalProgressMs)}/{rule.sustainSec}s</p>
              </details>
            </div>;
          })}
        </>}
      </article>;
    })}

    {(feedError || dismissMessage || !!incidents?.length) && <Overline>OPEN INCIDENTS</Overline>}
    {feedError && <p role="alert">{feedError}{feed ? ' · Last incident feed is stale.' : ''}</p>}
    {dismissMessage && <p role="status" className={s.dismissSuccess}>{dismissMessage}</p>}
    {incidents?.map(incident => <article key={incident.incidentId} className={s.incident}>
      <div className={s.cardHead}><Chip tone={slaTone(incident.slaPriorityCode)}>{incident.slaPriorityCode ? `SLA ${displayStatus(incident.slaPriorityCode)}` : 'SLA unavailable'}</Chip><Chip tone="neutral">{displayStatus(incident.status)}</Chip>{incident.isDemo && <Chip tone="warning">DEMO</Chip>}</div>
      <strong>{incident.incidentName} · {incident.zoneName}</strong>
      {incident.title !== incident.incidentName && <p>{incident.title}</p>}
      {incident.status === 'DETECTED' && <p>AI created · not dispatched</p>}
      {(incident.responseDeadlineAt || incident.resolutionDeadlineAt) && <p>
        {incident.responseDeadlineAt && <>Respond by {date(incident.responseDeadlineAt)}</>}
        {incident.responseDeadlineAt && incident.resolutionDeadlineAt && ' · '}
        {incident.resolutionDeadlineAt && <>Resolve by {date(incident.resolutionDeadlineAt)}</>}
      </p>}
      {incident.mitigatedAt && <p>Mitigated at {date(incident.mitigatedAt)}</p>}
      {incident.triggerCameraId && incident.triggerCameraId !== runtime?.cameraId && <p className={s.muted}>Trigger camera: {incident.triggerCameraName ?? '—'}</p>}
      {canDismiss && !ended(incident) && <Button variant="dangerGhost" aria-label={`Dismiss ${incident.incidentName} incident`} onClick={() => { setTarget(incident); setReason(''); setDismissError(''); }}>Dismiss incident</Button>}
    </article>)}
    {feed?.hasMore && <p className={s.muted}>Showing the 20 newest incidents.</p>}
  </section>
  {target && <Dialog title="Dismiss incident?" busy={dismissing} onClose={closeDialog}>
    <p className={s.dismissHelp}><strong>{target.incidentName}</strong> in {target.zoneName} will end as DISMISSED. The reason is required and will be audited.</p>
    <label className={s.dismissField}>Dismiss reason<textarea aria-label="Dismiss reason" maxLength={2000} value={reason} disabled={dismissing} onChange={event => setReason(event.target.value)} /></label>
    {dismissError && <p className={s.dismissError} role="alert">{dismissError}</p>}
    <div className={s.dismissActions}><Button variant="secondary" data-autofocus disabled={dismissing} onClick={closeDialog}>Cancel</Button><Button variant="dangerGhost" disabled={dismissing} onClick={() => void submitDismiss()}>{dismissing ? 'Dismissing…' : 'Dismiss incident'}</Button></div>
  </Dialog>}
  </>;
}
