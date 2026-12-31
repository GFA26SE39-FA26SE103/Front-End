import { displayStatus } from '../../displayStatus';
import { DetailLink } from '../manager/DetailNavigation';
import { Chip, Overline, type Tone } from '../../components/ui';
import { WARMUP_ISSUE as WARMUP, type CameraMonitoringState, type LiveWorkspace } from './useCameraMonitoring';
import s from './OperatorCameraLive.module.css';

const reasons: Record<string, string> = {
  MONITORING_STOP_PENDING: 'Monitoring is stopping. Wait until it stops before restarting playback.',
  NO_ACTIVE_CONFIGURATION: 'No active monitoring configuration.', SUSTAIN_PENDING: 'Waiting for the reading to stay above the threshold.',
  QUEUE_DWELL_PENDING: 'Waiting for someone to stay in the queue area for 5 seconds.',
  COOLDOWN: 'Event cooldown.', RULE_RUNTIME_UNSUPPORTED: 'This rule measurement is not supported yet.',
  MEASUREMENT_SOURCE_AMBIGUOUS: 'Zone has multiple active cameras. Select one active measurement mapping in Store layout.',
  DENSITY_AREA_REQUIRED: 'Enter the zone area in Store layout.',
  DENSITY_SINGLE_ROI_REQUIRED: 'Use one active ROI covering the measured zone area.',
  MONITORING_SCHEMA_NOT_READY: 'Monitoring is unavailable. Contact your administrator.',
  CAMERA_NOT_ACTIVE: 'Camera is not active.', CAMERA_STREAM_UNAVAILABLE: 'Camera stream is unavailable.',
  AI_SERVICE_UNAVAILABLE: 'AI service is unavailable.', AI_MONITORING_START_PENDING: 'Monitoring is starting…',
  NO_ENABLED_COUNTERS: 'No enabled checkout counter in this zone.',
};
// Internal evaluator states the level chip already expresses; the Operator never needs them spelled out.
const silent = new Set(['COMPLETED', 'MEDIA_COMPLETED', 'MEASUREMENTS_ACTIVE', 'MEASUREMENTS_AVAILABLE', 'BELOW_THRESHOLD', 'THRESHOLD_SUSTAINED', 'RECOVERY_SUSTAINED', 'RECOVERY_PENDING']);
const reasonLabel = (code: string) => reasons[code] ?? displayStatus(code);
const hazardModes = new Set(['SPILL', 'OBSTRUCTION']);
const hazardReasons: Record<string, string> = {
  HAZARD_DETECTED: 'Hazard detected', OBSERVATION_ENDED: 'Observation ended',
  HAZARD_UNVERIFIED: 'Hazard not verified', HAZARD_EVIDENCE_UNAVAILABLE: 'Evidence unavailable',
  CONFIDENCE_TOO_LOW: 'Confidence too low', COOLDOWN: 'Detector cooldown',
  SUSTAIN_PENDING: 'Verifying hazard', RECOVERY_PENDING: 'Waiting for hazard to clear',
};
const queueModes = new Set(['QUEUE_LENGTH', 'CHECKOUT_QUEUE_LENGTH']);
const densityDisplay = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const seconds = (value: number) => (value / 1000).toFixed(1).replace(/\.0$/, '');
const date = (value: string) => new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short' });
const time = (value: string) => new Date(value).toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
const slaTone = (priority: string | null): Tone => priority === 'CRITICAL' ? 'danger' : priority === 'HIGH' ? 'warning' : priority === 'MEDIUM' ? 'primary' : 'neutral';
const waitText = (value: number) => {
  const total = Math.round(value);
  return total < 60 ? `${total} s` : `${Math.floor(total / 60)} min ${total % 60} s`;
};
const levelLabel = (level?: string | null) => level === 'CRITICAL' ? 'Critical' : level === 'WARNING' ? 'Warning' : level ?? 'Below thresholds';
const levelTone = (level?: string | null): Tone => level === 'CRITICAL' ? 'danger' : level === 'WARNING' ? 'warning' : 'neutral';
const unitLabel = (unit: string | null) => unit === 'PEOPLE' ? 'people' : unit;
const metricName = (mode: string) => mode === 'PEOPLE_COUNT' ? 'People in ROI' : mode === 'CROWD_DENSITY' ? 'Crowd density' : queueModes.has(mode) ? 'Queue length' : mode.replaceAll('_', ' ');
export type CoveredZone = { zoneId: string; name: string; coverage?: { label: string; tone: Tone } };
export function CameraMonitoringPanel({ state, workspace = 'admin', eventsBase, tasksBase, incidentsBase, zones, zonesNote }: {
  state: CameraMonitoringState; workspace?: LiveWorkspace; eventsBase?: string; tasksBase?: string; incidentsBase?: string; zones?: CoveredZone[]; zonesNote?: string;
}) {
  const { runtime, feed, runtimeError, feedError, loading, events, eventsError, eventTasks, eventTasksLoading, eventTasksError, stuckZoneIds } = state;
  const operator = workspace === 'operator';
  const incidentPath = incidentsBase ?? (operator ? '/operator/incidents' : undefined);
  const runtimeReason = runtime ? runtime.errorCode ?? runtime.reason : '';
  const live = !!runtime && !runtime.isStale && !runtimeError && (operator ? runtime.state === 'RUNNING' : runtime.state !== 'ERROR');
  const zoneCards: CoveredZone[] = [...(zones ?? []), ...(runtime?.zones ?? [])
    .filter(zone => !zones?.some(item => item.zoneId === zone.zoneId)).map(zone => ({ zoneId: zone.zoneId, name: zone.zoneName }))];
  const showReason = !!runtime && runtime.state !== 'COMPLETED' && (!live || runtime.state !== 'RUNNING') && !silent.has(runtimeReason);
  return <section className={`${s.monitoring} ${operator ? s.operatorMonitoring : ''}`} aria-label={operator ? 'Monitoring' : 'Monitoring and incidents'}>
    {loading && !runtime && <p role="status" className={s.muted}>Loading monitoring…</p>}
    {runtimeError && <p role="alert">{runtimeError}{runtime ? ' · Last runtime data is stale.' : ''}</p>}
    {showReason && <p>{reasonLabel(runtimeReason)}{runtime.isStale && !runtimeError ? ' Measurements are stale.' : ''}</p>}

    <Overline>{operator ? 'ACTIVE OPERATIONAL EVENTS' : 'ACTIVE EVENTS'}</Overline>
    {eventsError && <p role="alert">{eventsError}{events ? ' · Last event list is stale.' : ''}</p>}
    {!eventsError && events == null && <p role="status" className={s.muted}>Loading events…</p>}
    {!eventsError && events?.length === 0 && <p className={s.allClear}>{operator ? 'No active operational events' : 'No active events'}</p>}
    {eventTasksError && <p role="alert">{eventTasksError}</p>}
    {events?.map(event => {
      const task = eventTasks?.[event.eventId];
      return <article key={event.eventId} className={s.incident} aria-label={`${event.eventTypeName} event`}>
        <div className={s.cardHead}><strong>{event.eventTypeName}</strong><Chip tone={levelTone(event.priority)}>{levelLabel(event.priority)}</Chip></div>
        <p>{event.zoneName} · {event.measurementType === 'CROWD_DENSITY' ? `${densityDisplay.format(event.metricValue)} people/m²` : `${event.metricValue} ${queueModes.has(event.measurementType) || event.measurementType === 'PEOPLE_COUNT' ? 'people' : ''}`} · since {time(event.detectedAt)}</p>
        {task ? <p className={task.needsAssignment ? s.needsAction : s.muted}>{task.label}</p>
          : eventTasks && <p className={s.muted}>{eventTasksLoading ? 'Loading task status…' : 'Task status unavailable'}</p>}
        {!task && !eventTasks && <p className={s.muted}>{event.taskCount ? `${event.taskCount} task${event.taskCount > 1 ? 's' : ''}` : 'No task yet'}</p>}
        <div className={s.eventLinks}>
          {task?.taskId && tasksBase && <DetailLink to={`${tasksBase}/${task.taskId}`}>{task.needsAssignment ? 'Assign Staff' : 'Open task'}</DetailLink>}
          {eventsBase && <DetailLink to={`${eventsBase}/${event.eventId}`}>Open event</DetailLink>}
        </div>
      </article>;
    })}

    <Overline>{operator ? 'ZONE MONITORING' : 'ZONES'}</Overline>
    {zonesNote && <p className={s.muted}>{zonesNote}</p>}
    {zoneCards.map(card => {
      const zone = runtime?.zones.find(item => item.zoneId === card.zoneId);
      const configured = !!zone && zone.configurationStatus !== 'NOT_CONFIGURED';
      const count = live && zone?.configurationStatus === 'ACTIVE' && !zone.issueCode ? zone.peopleCount : null;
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
        {!configured ? <p className={s.muted}>{!operator ? 'AI monitoring is not configured for this zone.' : !runtime ? loading ? 'Loading zone readings…' : 'Zone readings unavailable.' : runtimeError || runtime.isStale ? 'Zone readings unavailable.' : 'AI monitoring is not configured for this zone.'}</p> : <>
          {zoneNote && <p>{zoneNote}</p>}
          {count != null && zone.areaM2 != null && zone.rules.some(rule => rule.mode === 'CROWD_DENSITY')
            && <p className={s.muted}>{count} {count === 1 ? 'person' : 'people'} in {zone.areaM2} m²</p>}
          {zone.finishedWaits != null && <div className={s.runtimeRule}>
            <div className={s.cardHead}><strong>Average wait, last 15 min</strong>
              <span className={s.levelLine}>{zone.averageWaitSeconds == null ? 'No finished waits'
                : `${waitText(zone.averageWaitSeconds)} · ${zone.finishedWaits} ${zone.finishedWaits === 1 ? 'customer' : 'customers'}`}</span>
            </div>
          </div>}
          {zone.rules.map(rule => {
            if (hazardModes.has(rule.mode)) {
              const detectorLive = live && zone.configurationStatus === 'ACTIVE';
              const status = detectorLive ? hazardReasons[rule.reason] ?? reasons[rule.reason] ?? 'Monitoring for hazards' : 'Detector status unavailable';
              return <div key={rule.ruleId} className={s.runtimeRule}>
                <div className={s.cardHead}><strong>{rule.incidentName}</strong>
                  <Chip tone={detectorLive && rule.reason === 'HAZARD_DETECTED' ? 'danger' : 'neutral'}>{status}</Chip>
                </div>
                {detectorLive && rule.cooldownRemainingSec > 0 && <p>{Math.ceil(rule.cooldownRemainingSec)}s cooldown remaining</p>}
                {rule.incidentId && (incidentPath
                  ? <DetailLink to={`${incidentPath}/${encodeURIComponent(rule.incidentId)}`}>Open incident</DetailLink>
                  : <p>Incident created</p>)}
                <details className={s.ruleDetails}><summary>Rule details</summary>
                  <p>Sustain: {rule.sustainSec}s</p>
                  {rule.clearDurationSec != null && <p>Clear: {rule.clearDurationSec}s</p>}
                </details>
              </div>;
            }
            const unit = rule.mode === 'CROWD_DENSITY' ? 'people/m²' : unitLabel(rule.unit);
            const measure = operator ? unit : 'x';
            const hasMetric = live && rule.metricValue !== null;
            const value = `${rule.mode === 'CROWD_DENSITY' ? densityDisplay.format(rule.metricValue ?? 0) : rule.metricValue} ${unit}`;
            const ruleNote = rule.reason !== zone.issueCode && rule.reason !== runtimeReason && !silent.has(rule.reason) ? reasonLabel(rule.reason) : '';
            return <div key={rule.ruleId} className={s.runtimeRule}>
              <div className={s.cardHead}><strong>{rule.incidentName}</strong>
                {hasMetric
                  ? <span className={s.levelLine} aria-label={`${metricName(rule.mode)} ${value}, level ${levelLabel(rule.currentLevel)}`}><span>{value}</span><Chip tone={levelTone(rule.currentLevel)}>{levelLabel(rule.currentLevel)}</Chip></span>
                  : <span className={s.levelLine}>{warming && !stuck ? 'Waiting for first reading…' : 'No reading'}</span>}
              </div>
              {live && (ruleNote || rule.cooldownRemainingSec > 0) && <p>{[ruleNote, rule.cooldownRemainingSec > 0 ? `${Math.ceil(rule.cooldownRemainingSec)}s cooldown remaining` : ''].filter(Boolean).join(' · ')}</p>}
              {!operator && rule.incidentId && <p>Open incident</p>}
              <details className={s.ruleDetails}><summary>Rule details</summary>
              <p>
                <strong>Warning</strong> · {rule.warningThreshold} ≤ {measure} &lt; {rule.criticalThreshold}<br />
                <span className={s.muted}>Leave Warning when {measure} &lt; {rule.warningExitThreshold ?? rule.warningThreshold}</span>
              </p>
              <p>
                <strong>Critical</strong> · {measure} ≥ {rule.criticalThreshold}<br />
                <span className={s.muted}>Leave Critical when {measure} &lt; {rule.criticalExitThreshold ?? rule.criticalThreshold}</span>
              </p>
              <p>Warning sustain: {seconds(rule.warningProgressMs)}/{rule.sustainSec}s · Critical: {seconds(rule.criticalProgressMs)}/{rule.sustainSec}s</p>
              </details>
            </div>;
          })}
        </>}
      </article>;
    })}

    {!operator && <>
      {(feedError || !!feed?.items.length) && <Overline>OPEN INCIDENTS</Overline>}
      {feedError && <p role="alert">{feedError}{feed ? ' · Last incident feed is stale.' : ''}</p>}
      {feed?.items.map(incident => <article key={incident.incidentId} className={s.incident}>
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
      </article>)}
      {feed?.hasMore && <p className={s.muted}>Showing the 20 newest incidents.</p>}
    </>}
  </section>;
}
