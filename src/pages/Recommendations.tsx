import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ApiError } from '../api/client';
import { loadSession } from '../auth/session';
import { listEventZones, getOperationalEvent } from '../api/operationalEvents';
import { decideRecommendation, generateHistoricalRecommendations, getRecommendation, listRecommendations,
  type HistoricalGenerationResult, type HistoricalRecommendationSource, type HistoricalRecommendationEvidence, type Recommendation, type RecommendationDecision, type RecommendationStatus, type RecommendationWorkspace } from '../api/recommendations';
import { ManagerLayout } from '../components/ManagerLayout';
import { OperatorLayout } from '../components/OperatorLayout';
import { Icon } from '../components/Icon';
import { Button, Card, Chip } from '../components/ui';
import s from './Recommendations.module.css';

const statusLabels: Record<RecommendationStatus, string> = {
  AVAILABLE: 'Available', DEFERRED: 'Deferred', ACCEPTED: 'Accepted', DISMISSED: 'Dismissed', EXPIRED: 'Expired',
};
const noRecommendation: Record<string, string> = {
  PERIOD_TOO_SHORT: 'Choose at least 2 calendar days to look for a recurring pattern.',
  NO_RECURRING_PATTERN: 'No recurring pattern was found. Events must repeat in the same Zone and hour on at least 2 dates; Incidents must repeat in the same Zone on at least 2 dates.',
  EVIDENCE_CHANGED: 'The historical evidence changed during generation. Try again.',
  NO_SUPPORTED_RECOMMENDATION: 'The model did not find a supported improvement for this evidence.',
};
const date = (value: string | null) => value ? new Date(value).toLocaleString('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'medium',
}) : '—';
const message = (error: unknown) => error instanceof Error ? error.message : 'The request failed. Try again.';
const path = (workspace: RecommendationWorkspace) => `/${workspace}/recommendations`;

function Layout({ workspace, detail, children }: { workspace: RecommendationWorkspace; detail?: boolean; children: ReactNode }) {
  const Shell = workspace === 'manager' ? ManagerLayout : OperatorLayout;
  return <Shell title={detail ? 'Recommendation details' : 'Recommendations'}>
    <div className={`${s.page} ${workspace === 'operator' ? s.operatorPage : ''}`}>{children}</div>
  </Shell>;
}

function Status({ status }: { status: RecommendationStatus }) {
  return <Chip tone={status === 'ACCEPTED' ? 'success' : status === 'AVAILABLE' ? 'primary' : status === 'DEFERRED' ? 'warning' : 'neutral'}>
    {statusLabels[status] ?? status}
  </Chip>;
}

export function HistoricalEvidenceSummary({ evidence }: { evidence: HistoricalRecommendationEvidence }) {
  const hour = (value: number) => `${String(value).padStart(2, '0')}:00`;
  return <>
    <p><strong>{evidence.zoneName} · {evidence.eventTypeName}</strong></p>
    <p>{evidence.source === 'INCIDENTS'
      ? `${evidence.eventCount} recorded incidents on ${evidence.daysWithEvents} of ${evidence.periodDays} selected days, excluding dismissed incidents.`
      : `${evidence.eventCount} cleared events${evidence.localHour === null ? '' : ` from ${hour(evidence.localHour)} to ${hour(evidence.localHour + 1)}`} on ${evidence.daysWithEvents} of ${evidence.periodDays} selected days.`}</p>
    <p className={s.muted}>{evidence.from} — {evidence.to} · {evidence.timeZone}</p>
  </>;
}

function HistoricalEvidenceCard({ evidence }: { evidence: HistoricalRecommendationEvidence }) {
  const hour = (value: number) => `${String(value).padStart(2, '0')}:00`;
  const incident = evidence.source === 'INCIDENTS';
  return <Card className={s.reviewCard}>
    <div className={s.sectionHeading}><span className={s.sectionIcon}><Icon name="nav-chart" size={20} /></span>
      <div><h3>Historical evidence</h3><p className={s.muted}>Recurring records in the selected period</p></div>
    </div>
    <dl className={s.evidenceMetrics}>
      <div><dt>{incident ? 'Recorded incidents' : 'Cleared events'}</dt><dd>{evidence.eventCount.toLocaleString('en-GB')}</dd></div>
      <div><dt>Days affected</dt><dd>{evidence.daysWithEvents}<span> / {evidence.periodDays} days</span></dd></div>
      <div><dt>{incident ? 'Pattern' : 'Recurring time'}</dt><dd className={s.timeMetric}>{incident || evidence.localHour === null ? 'Across dates' : `${hour(evidence.localHour)}–${hour(evidence.localHour + 1)}`}</dd></div>
    </dl>
    <dl className={s.evidenceContext}>
      <div><dt>Zone</dt><dd>{evidence.zoneName}</dd></div>
      <div><dt>{incident ? 'Incident type' : 'Event type'}</dt><dd>{evidence.eventTypeName}</dd></div>
      <div><dt>Analysis period</dt><dd>{evidence.from} — {evidence.to}</dd></div>
      <div><dt>Source</dt><dd>{incident ? 'Recorded incidents · dismissed incidents excluded' : 'Cleared operational events'}<span className={s.contextHint}>Vietnam time</span></dd></div>
    </dl>
    <p className={s.evidenceFootnote}>These records show recurrence. Possible causes and improvements need human verification.</p>
  </Card>;
}

function useResource<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ load: typeof load; revision: number; value?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({ load, revision, value });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setResult({ load, revision, error: message(error) });
    });
    return () => controller.abort();
  }, [load, revision]);
  const current = result?.load === load && result.revision === revision ? result : undefined;
  return { value: current?.value, error: current?.error, refresh: () => setRevision(value => value + 1),
    replace: (value: T) => setResult(previous => previous?.load === load && previous.revision === revision
      ? { load, revision, value } : previous) };
}

export function Recommendations({ workspace }: { workspace: RecommendationWorkspace }) {
  return workspace === 'manager' ? <ManagerRecommendations /> : <Layout workspace="operator"><Card>
    <h2>Recommendations are managed by the Manager</h2><p className={s.summary}>Open existing operational work from Tasks or Events.</p>
    <Link to="/operator/tasks">View tasks</Link>
  </Card></Layout>;
}

function ManagerRecommendations() {
  const [params] = useSearchParams();
  const [today] = useState(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
  const weekAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10);
  const [draft, setDraft] = useState({ from: params.get('from') ?? weekAgo, to: params.get('to') ?? today,
    zoneId: params.get('zoneId') ?? '', source: (params.get('source') === 'INCIDENTS' ? 'INCIDENTS' : 'EVENTS') as HistoricalRecommendationSource });
  const [status, setStatus] = useState<RecommendationStatus | ''>('');
  const [page, setPage] = useState(1);
  const [generated, setGenerated] = useState<HistoricalGenerationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [generationError, setGenerationError] = useState('');
  const request = useRef<AbortController | null>(null);
  const zoneLoad = useCallback((signal: AbortSignal) => listEventZones(signal), []);
  const zones = useResource(zoneLoad);
  const load = useCallback((signal: AbortSignal) => listRecommendations('manager', page, status, signal, draft.zoneId || undefined), [page, status, draft.zoneId]);
  const { value, error, refresh } = useResource(load);
  useEffect(() => () => request.current?.abort(), []);
  function update(next: typeof draft) { setDraft(next); setGenerated(null); setGenerationError(''); setPage(1); }
  async function generate(event: FormEvent) {
    event.preventDefault();
    if (request.current) return;
    const days = (Date.parse(`${draft.to}T00:00:00Z`) - Date.parse(`${draft.from}T00:00:00Z`)) / 86400000 + 1;
    if (!Number.isFinite(days) || days < 2 || days > 93) { setGenerationError('Choose a period of 2–93 calendar days.'); return; }
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setGenerationError(''); setGenerated(null);
    try {
      const result = await generateHistoricalRecommendations({ from: draft.from, to: draft.to, source: draft.source,
        ...(draft.zoneId ? { zoneId: draft.zoneId } : {}) }, controller.signal);
      if (!controller.signal.aborted) { setGenerated(result); setPage(1); refresh(); }
    } catch (reason) { if (!controller.signal.aborted) setGenerationError(message(reason)); }
    finally { request.current = null; if (!controller.signal.aborted) setBusy(false); }
  }
  return <Layout workspace="manager">
    <Card>
      <h2>Find opportunities to improve</h2>
      <p className={s.summary}>Review recurring Events or Incidents and consider changes that may reduce recurrence.</p>
      <form className={s.generationForm} onSubmit={event => void generate(event)} aria-label="Historical recommendation filters">
        <label className={s.field}>From<input type="date" required min="2000-01-01" max={today} value={draft.from} disabled={busy} onChange={event => update({ ...draft, from: event.target.value })} /></label>
        <label className={s.field}>To<input type="date" required min="2000-01-01" max={today} value={draft.to} disabled={busy} onChange={event => update({ ...draft, to: event.target.value })} /></label>
        <label className={s.field}>Zone<select value={draft.zoneId} disabled={busy} onChange={event => update({ ...draft, zoneId: event.target.value })}>
          <option value="">All active zones</option>
          {draft.zoneId && !zones.value?.some(zone => zone.zoneId === draft.zoneId) && <option value={draft.zoneId}>Selected zone</option>}
          {zones.value?.filter(zone => zone.status === 'ACTIVE').map(zone => <option key={zone.zoneId} value={zone.zoneId}>{zone.name}</option>)}
        </select></label>
        <label className={s.field}>Recommendation source<select value={draft.source} disabled={busy} onChange={event => update({ ...draft, source: event.target.value as HistoricalRecommendationSource })}>
          <option value="EVENTS">Events</option><option value="INCIDENTS">Incidents</option>
        </select></label>
        <Button type="submit" disabled={busy}>{busy ? 'Generating…' : 'Generate recommendations'}</Button>
      </form>
      {zones.error && <p className={s.error} role="alert">Zone choices unavailable. <Button variant="secondary" onClick={zones.refresh}>Retry zones</Button></p>}
      {generationError && <p className={s.error} role="alert">{generationError}</p>}
      {generated && !generated.recommendations.length && <p className={s.notice} role="status">{noRecommendation[generated.reason ?? ''] ?? 'No recommendation was generated.'}</p>}
    </Card>
    {!!generated?.recommendations.length && <section className={s.results} aria-label="Generated recommendations">
      {generated.recommendations.map(item => <Card key={item.recommendationId}>
        <div className={s.toolbar}><h3>{item.title}</h3><Status status={item.status} /></div>
        <p className={s.summary}>{item.description}</p>
        {item.historicalEvidence && <div className={s.generatedEvidence}><HistoricalEvidenceSummary evidence={item.historicalEvidence} /></div>}
        <Link to={`/manager/recommendations/${encodeURIComponent(item.recommendationId)}`}>Review recommendation</Link>
      </Card>)}
    </section>}
    <Card>
      <div className={s.toolbar}><h2>Recommendation history</h2><Button variant="secondary" onClick={refresh}>Refresh</Button></div>
      <label className={s.field}>Status<select value={status} onChange={event => { setStatus(event.target.value as RecommendationStatus | ''); setPage(1); }}>
        <option value="">All statuses</option>{Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {error && <p className={s.error} role="alert">{error}</p>}
      {!value && !error && <p role="status">Loading recommendations…</p>}
      {value && <>
        {!value.items.length ? <p className={s.muted}>No recommendations on this page.</p> : <div className={s.tableWrap}><table className={s.table} aria-label="Recommendations">
          <thead><tr><th scope="col">Recommendation</th><th scope="col">Status</th><th scope="col">Generated · Vietnam time</th></tr></thead>
          <tbody>{value.items.map(item => <tr key={item.recommendationId}><th scope="row"><Link to={`/manager/recommendations/${encodeURIComponent(item.recommendationId)}`}>{item.title}</Link></th>
            <td><Status status={item.status} /></td><td>{date(item.generatedAt)}</td></tr>)}</tbody>
        </table></div>}
        <div className={s.toolbar}><span className={s.muted}>Page {value.page}</span><div className={s.actions}>
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button variant="secondary" disabled={!value.hasMore} onClick={() => setPage(page + 1)}>Next</Button>
        </div></div>
      </>}
    </Card>
  </Layout>;
}

export function RecommendationDetail({ workspace }: { workspace: RecommendationWorkspace }) {
  const { id = '' } = useParams();
  return <Detail key={`${workspace}/${id}`} workspace={workspace} id={id} />;
}

function Detail({ workspace, id }: { workspace: RecommendationWorkspace; id: string }) {
  const [params] = useSearchParams();
  const fromNotifications = workspace === 'operator' && params.get('from') === 'notifications';
  const load = useCallback((signal: AbortSignal) => getRecommendation(workspace, id, signal), [workspace, id]);
  const { value, error, refresh, replace } = useResource(load);
  return <Layout workspace={workspace} detail>
    <div className={s.toolbar}><Link to={fromNotifications ? '/operator/notifications' : path(workspace)}>{fromNotifications ? '← Back to Notifications' : '← Recommendations'}</Link><Button variant="secondary" onClick={refresh}>Refresh</Button></div>
    {error && <p className={s.error} role="alert">{error}</p>}
    {!value && !error && <p role="status">Loading recommendation…</p>}
    {value && <RecommendationReview workspace={workspace} value={value} onSaved={replace} />}
  </Layout>;
}

function RecommendationReview({ workspace, value, onSaved }: { workspace: RecommendationWorkspace; value: Recommendation; onSaved?: (item: Recommendation) => void }) {
  const [viewer] = useState(() => loadSession()?.user);
  const reviewerName = value.reviewedByName?.trim()
    || (value.reviewedByUserId?.toLowerCase() === viewer?.userId.toLowerCase() ? viewer?.fullName.trim() : '')
    || 'Name unavailable';
  const historical = value.eventId === null && ['REVIEW_HISTORICAL_CHECKOUT_COVERAGE', 'INSPECT_HISTORICAL_CONGESTION', 'REVIEW_HISTORICAL_INCIDENT_PREVENTION'].includes(value.recommendationType);
  const pendingReview = !historical && (value.status === 'AVAILABLE' || value.status === 'DEFERRED');
  const goesToSchedule = value.recommendationType === 'REVIEW_HISTORICAL_CHECKOUT_COVERAGE';
  return <>
    <Card className={s.recommendationHero}>
      <div className={s.heroHeading}><div className={s.heroTitle}><span className={s.heroIcon}><Icon name="nav-recommendation-active" size={24} /></span>
        <div><p className={s.eyebrow}>Improvement recommendation</p><h2>{value.title}</h2></div>
      </div><Status status={value.status} /></div>
      {value.historicalEvidence && <div className={s.heroContext}><span>{value.historicalEvidence.zoneName}</span><span>{value.historicalEvidence.eventTypeName}</span></div>}
    </Card>
    <div className={s.reviewLayout}>
      <div className={s.reviewBody}>
        <Card className={s.reviewCard}>
          <div className={s.sectionHeading}><span className={s.sectionIcon}><Icon name="nav-recommendation" size={20} /></span><h3>Suggested improvement</h3></div>
          <p className={s.actionDescription}>{value.description}</p>
        {value.guidance && <div className={s.guidance}>
          <section aria-labelledby="recommendation-why"><h3 id="recommendation-why">Why this action</h3><p>{value.guidance.rationale}</p></section>
          <section aria-labelledby="recommendation-steps"><h3 id="recommendation-steps">Suggested checks</h3>
            <ol>{value.guidance.immediateSteps.map((step, index) => <li key={`${index}-${step}`}>{step}</li>)}</ol>
          </section>
          <div className={s.reviewPlan}>
            <section aria-labelledby="recommendation-recheck"><h3 id="recommendation-recheck">Recheck</h3>
              <p>Review the condition again in {value.guidance.recheckAfterMinutes} minutes.</p></section>
            <section aria-labelledby="recommendation-escalate"><h3 id="recommendation-escalate">Escalate when</h3>
              <p>{value.guidance.escalationCondition}</p></section>
          </div>
        </div>}
        </Card>
        {value.historicalEvidence && <HistoricalEvidenceCard evidence={value.historicalEvidence} />}
      {value.evidence && <Card><details className={s.evidence}>
        <summary>Supporting evidence</summary>
        <dl className={s.facts}>
          <div><dt>Observation</dt><dd>{value.evidence.signal.metric.toLocaleString()} {value.evidence.signal.unit}</dd></div>
          <div><dt>Observed · Vietnam time</dt><dd>{date(value.evidence.observedAt)}</dd></div>
          <div><dt>Alert level</dt><dd>{value.evidence.signal.alertLevel}</dd></div>
          <div><dt>SLA priority</dt><dd>{value.evidence.signal.slaPriority ?? 'Unavailable'}</dd></div>
          <div><dt>Warning threshold</dt><dd>{value.evidence.signal.warningThreshold}</dd></div>
          <div><dt>Critical threshold</dt><dd>{value.evidence.signal.criticalThreshold}</dd></div>
          <div><dt>Sustain duration</dt><dd>{value.evidence.signal.sustainSeconds} s</dd></div>
          <div><dt>Model confidence (self-assessed)</dt><dd>{value.evidence.confidence}</dd></div>
          {value.evidence.slaPolicyVersion != null && <div><dt>SLA policy version</dt><dd>{value.evidence.slaPolicyVersion}</dd></div>}
        </dl>
      </details></Card>}
      {workspace === 'operator' && (value.eventId ? <CurrentEvent key={value.eventId} eventId={value.eventId} />
        : !value.historicalEvidence && <Card><h3>Current event</h3><p className={s.muted}>No source event is linked to this recommendation.</p></Card>)}
      </div>
      <aside className={s.reviewSidebar} aria-label="Manager review">
        {workspace === 'manager' && onSaved && (value.status === 'AVAILABLE' || value.status === 'DEFERRED') && <DecisionForm item={value} onSaved={onSaved} />}
        {workspace === 'manager' && value.status === 'ACCEPTED' && <Card className={s.reviewCard}>
          <div className={s.sectionHeading}><span className={`${s.sectionIcon} ${s.acceptedIcon}`}>✓</span><h3>Decision recorded</h3></div>
          {goesToSchedule
            ? <><p className={s.reviewCopy}>Improvement direction accepted. Review staffing for this time window in Schedule.</p><Link to="/manager/schedule" className={s.scheduleLink}>Open Schedule <span aria-hidden="true">→</span></Link></>
            : <p className={s.reviewCopy} role="status">Improvement direction accepted. Your decision has been recorded.</p>}
        </Card>}
        <Card className={s.reviewCard}>
          <h3>Review record</h3>
          <dl className={s.reviewFacts}>
            <div><dt>Generated · Vietnam time</dt><dd>{date(value.generatedAt)}</dd></div>
            {value.expiresAt && pendingReview && <div><dt>Review deadline</dt><dd>{date(value.expiresAt)}</dd></div>}
            {!historical && value.expiresAt && value.status === 'EXPIRED' && <div><dt>Review window ended</dt><dd>{date(value.expiresAt)}</dd></div>}
            {value.reviewedAt && <div><dt>Last reviewed</dt><dd>{date(value.reviewedAt)}</dd></div>}
            {value.reviewedByUserId && <div><dt>Reviewed by</dt><dd>{reviewerName}</dd></div>}
            {workspace === 'manager' && value.eventId && <div><dt>Source</dt><dd><Link to={`/manager/events/${encodeURIComponent(value.eventId)}`}>Open operational event</Link></dd></div>}
          </dl>
          {value.decisionReason && <section className={s.decisionNote}><h3>Decision note</h3><p>{value.decisionReason}</p></section>}
        </Card>
      </aside>
    </div>
  </>;
}

function CurrentEvent({ eventId }: { eventId: string }) {
  const location = useLocation();
  const returnState = { recommendationReturn: location.pathname + location.search };
  const load = useCallback((signal: AbortSignal) => getOperationalEvent(eventId, signal), [eventId]);
  const { value, error, refresh } = useResource(load);
  return <Card>
    <div className={s.toolbar}><h3>Current event</h3><Button variant="secondary" onClick={refresh}>Refresh event</Button></div>
    {error && <p className={s.error} role="alert">{error}</p>}
    {!value && !error && <p role="status">Loading current event…</p>}
    {value && <>
      <p>{value.event.eventTypeName} · {value.event.zoneName} · {value.event.sourceCode}</p>
      <dl className={s.facts}>
        <div><dt>Event status</dt><dd>{value.event.status}</dd></div>
        <div><dt>Alert level</dt><dd>{value.event.priority}</dd></div>
        <div><dt>Latest recorded metric</dt><dd>{value.event.metricValue.toLocaleString()} ({value.event.measurementType})</dd></div>
        <div><dt>Last observed · Vietnam time</dt><dd>{date(value.event.lastObservedAt)}</dd></div>
      </dl>
      <h3 className={s.linkedTasks}>Linked tasks</h3>
      {value.tasks.length === 0 ? <p className={s.muted}>No tasks are linked to this event.</p> : <ul className={s.taskList}>
        {value.tasks.map(task => <li key={task.taskId}><Link to={`/operator/tasks/${encodeURIComponent(task.taskId)}`} state={returnState}>{task.title}</Link> · {task.status}</li>)}
      </ul>}
    </>}
    <Link className={s.sourceLink} to={`/operator/events/${encodeURIComponent(eventId)}`} state={returnState}>Open operational event</Link>
  </Card>;
}

function DecisionForm({ item, onSaved }: { item: Recommendation; onSaved: (item: Recommendation) => void }) {
  const [decision, setDecision] = useState<RecommendationDecision>('ACCEPTED');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const needsReason = decision !== 'ACCEPTED';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (needsReason && !reason.trim())) return;
    setBusy(true); setError('');
    try {
      const saved = await decideRecommendation(item.recommendationId, decision, reason);
      setDecision('ACCEPTED'); setReason(''); onSaved(saved);
    } catch (error: unknown) {
      setError(error instanceof ApiError && error.code === 'RECOMMENDATION_EVIDENCE_UNAVAILABLE'
        ? (item.historicalEvidence
          ? 'The historical evidence changed. Generate a new recommendation from Recommendations.'
          : 'The source evidence changed or expired. Open the source event and request a new recommendation.')
        : message(error));
    } finally { setBusy(false); }
  }
  return <Card className={s.reviewCard}><h3>Manager decision</h3>
    <p className={s.muted}>Accept an improvement direction and record your review. Arrange follow-up through the existing operational workflows.</p>
    <form className={s.form} onSubmit={event => void submit(event)}>
      <label className={s.field}>Decision<select value={decision} disabled={busy} onChange={event => setDecision(event.target.value as RecommendationDecision)}>
        <option value="ACCEPTED">Accept improvement direction</option>{item.status === 'AVAILABLE' && <option value="DEFERRED">Defer</option>}<option value="DISMISSED">Dismiss</option>
      </select></label>
      <label className={s.field}>Reason {needsReason ? '(required)' : '(optional)'}
        <textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={2000} required={needsReason} disabled={busy} rows={3} />
      </label>
      {error && <p className={s.error} role="alert">{error}</p>}
      <Button type="submit" disabled={busy || (needsReason && !reason.trim())}>{busy ? 'Saving…' : 'Save decision'}</Button>
    </form>
  </Card>;
}
