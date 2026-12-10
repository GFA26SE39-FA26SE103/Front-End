import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ApiError } from '../api/client';
import { loadSession } from '../auth/session';
import { listEventZones, getOperationalEvent } from '../api/operationalEvents';
import { decideRecommendation, analyzeRecommendations, getRecommendation, listRecommendations,
  type HistoricalGenerationResult, type HistoricalAnalysisSummary, type HistoricalSourceRecord, type HistoricalRecommendationSource,
  type HistoricalRecommendationEvidence, type Recommendation, type RecommendationDecision, type RecommendationStatus, type RecommendationWorkspace } from '../api/recommendations';
import { ManagerLayout } from '../components/ManagerLayout';
import { OperatorLayout } from '../components/OperatorLayout';
import { Icon } from '../components/Icon';
import { Button, Card, Chip } from '../components/ui';
import s from './Recommendations.module.css';

const statusLabels: Record<RecommendationStatus, string> = {
  AVAILABLE: 'Needs review', DEFERRED: 'Review later', ACCEPTED: 'Accepted', DISMISSED: 'Not accepted', EXPIRED: 'Expired',
};
const noRecommendation: Record<string, string> = {
  NO_DATA: 'No matching records were found in this period. Try another period or area.',
  PERIOD_TOO_SHORT: 'Your daily summary is ready. Select at least 2 days to look for recurring problems.',
  NO_RECURRING_PATTERN: 'Your summary is ready. There is not enough recurrence to suggest an improvement yet.',
  EVIDENCE_CHANGED: 'Records changed while the analysis was running. Update the analysis before reviewing suggestions.',
  NO_SUPPORTED_RECOMMENDATION: 'Your summary is ready. AI did not find a useful next step supported by these records.',
  AI_UNAVAILABLE: 'Your summary is ready, but AI suggestions are temporarily unavailable. Try the analysis again.',
};
const date = (value: string | null) => value ? new Date(value).toLocaleString('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'medium',
}) : '—';
const message = (error: unknown) => error instanceof ApiError && error.status === 403
  ? 'You do not have access to this analysis. Contact your administrator.'
  : error instanceof ApiError && error.status === 404 ? 'The selected record or area is no longer available. Refresh and try again.'
  : error instanceof ApiError && error.status === 400 ? 'Check the selected dates and area. Choose 1–93 days ending today or earlier.'
  : error instanceof ApiError && error.status === 409 ? 'This review has changed. Refresh the recommendation and try again.'
  : 'Could not complete the request. Check your connection and try again.';
const path = (workspace: RecommendationWorkspace) => `/${workspace}/recommendations`;
const hour = (value: number) => `${String(value % 24).padStart(2, '0')}:00`;
const scopeLabel = (scope?: string) => scope === 'LIVE' ? 'Operational data · Live cameras and staff reports'
  : scope === 'RECORDED' ? 'Demo data · Recorded video' : 'Older analysis · Video source was not separated';
const problemTitle = (item: Recommendation) => item.historicalEvidence
  ? `${item.historicalEvidence.eventTypeName} recurring in ${item.historicalEvidence.zoneName}` : item.title;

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
  return <>
    <p><strong>{evidence.zoneName} · {evidence.eventTypeName}</strong></p>
    <p>{evidence.source === 'INCIDENTS'
      ? `${evidence.eventCount} recorded incidents on ${evidence.daysWithEvents} of ${evidence.periodDays} selected days, excluding dismissed incidents.`
      : `${evidence.eventCount} cleared events${evidence.localHour === null ? '' : ` from ${hour(evidence.localHour)} to ${hour(evidence.localHour + 1)}`} on ${evidence.daysWithEvents} of ${evidence.periodDays} selected days.`}</p>
    <p className={s.muted}>{evidence.from} — {evidence.to} · {evidence.timeZone}</p>
  </>;
}

function AnalysisPattern({ group }: { group: HistoricalAnalysisSummary['groups'][number] }) {
  const evidence = group.evidence;
  return <section className={s.pattern}>
    <div className={s.toolbar}><strong>{evidence.eventTypeName} · {evidence.zoneName}</strong>
      <Chip tone={group.recurring ? 'warning' : 'neutral'}>{group.recurring ? 'Recurring' : 'Not recurring yet'}</Chip></div>
    <p>{evidence.eventCount} {evidence.source === 'INCIDENTS' ? 'eligible incidents' : 'cleared events'} on {evidence.daysWithEvents} dates
      {evidence.localHour !== null ? ` · ${hour(evidence.localHour)}–${hour(evidence.localHour + 1)}` : ''}</p>
    <SourceRecords records={group.records} total={evidence.eventCount} />
  </section>;
}

function SourceRecords({ records, total }: { records?: HistoricalSourceRecord[] | null; total: number }) {
  if (!records?.length) return <p className={s.muted}>Record links were not saved with this older recommendation. Run a new analysis to view its supporting records.</p>;
  const visible = records.filter(record => record.recordId !== '00000000-0000-0000-0000-000000000000');
  return <details className={s.evidence}><summary>View supporting records ({total})</summary>
    <p className={s.muted}>Showing the latest {visible.length} of {total} records used in this analysis. Times are in Vietnam time.</p>
    <div className={s.tableWrap}><table className={s.table}><thead><tr><th>Recorded</th><th>Record</th><th>Source</th><th>Status at analysis</th></tr></thead>
      <tbody>{visible.map(record => <tr key={`${record.source}-${record.recordId}`}>
        <td>{date(record.recordedAt)}</td><td><Link to={record.source === 'EVENTS'
          ? `/manager/events/${encodeURIComponent(record.recordId)}` : `/manager/incidents?incidentId=${encodeURIComponent(record.recordId)}`}>
          {record.typeName} · {record.zoneName}</Link></td><td>{record.sourceKind === 'RECORDED' ? 'Recorded video (demo)'
            : record.sourceKind === 'LIVE' ? 'Live camera' : record.sourceKind === 'UNKNOWN' ? 'Source unknown' : 'Staff report'}</td>
        <td>{record.status.replaceAll('_', ' ').toLowerCase()}</td></tr>)}</tbody></table></div>
  </details>;
}

function AnalysisSummary({ summary }: { summary: HistoricalAnalysisSummary }) {
  return <Card className={s.reviewCard}>
    <div className={s.toolbar}><h2>Activity summary</h2><Chip tone={summary.dataScope === 'RECORDED' ? 'warning' : 'neutral'}>{scopeLabel(summary.dataScope)}</Chip></div>
    <p className={s.muted}>{summary.from} — {summary.to} · Analyzed {date(summary.generatedAt)} · Active zones only</p>
    {summary.includesToday && <p className={s.notice}>This period includes today. More records may arrive before the day ends.</p>}
    {summary.dataScope === 'RECORDED' && <p className={s.notice}>These are video test results, not evidence of recurring problems in live store operations.</p>}
    <dl className={s.evidenceMetrics}>
      <div><dt>Events recorded</dt><dd>{summary.source === 'INCIDENTS' ? '—' : summary.events.total}</dd><span className={s.muted}>{summary.source === 'INCIDENTS'
        ? 'Not included in this analysis' : `${summary.events.eligible} cleared and eligible for pattern analysis`}</span></div>
      <div><dt>Incidents recorded</dt><dd>{summary.source === 'EVENTS' ? '—' : summary.incidents.total}</dd><span className={s.muted}>{summary.source === 'EVENTS'
        ? 'Not included in this analysis' : `${summary.incidents.eligible} eligible; dismissed incidents excluded`}</span></div>
      <div><dt>Recurring patterns</dt><dd>{summary.recurringPatterns}</dd><span className={s.muted}>Same problem on at least 2 dates</span></div>
    </dl>
    {(summary.excludedRecorded > 0 || summary.excludedUnknown > 0) && <p className={s.muted}>
      Excluded from this analysis: {summary.excludedRecorded} recorded-video records and {summary.excludedUnknown} records with an unknown video source.</p>}
    <div className={s.patterns}><h3>What happened</h3>
      {!summary.groups.length ? <p className={s.muted}>{summary.events.total + summary.incidents.total === 0
        ? 'No matching records were found.' : 'Records are present, but none are eligible for recurrence analysis yet.'}</p>
        : summary.groups.slice(0, 3).map((group, index) => <AnalysisPattern key={index} group={group} />)}
      {summary.groups.length > 3 && <details className={s.evidence}><summary>Show {summary.groups.length - 3} more patterns</summary>
        <div className={s.patterns}>{summary.groups.slice(3).map((group, index) => <AnalysisPattern key={index} group={group} />)}</div>
      </details>}
      {summary.groups.length === 20 && <p className={s.muted}>Showing up to 20 patterns, ordered by affected dates and record count. Narrow the period or zone to explore more.</p>}
    </div>
    <details className={s.evidence}><summary>How this analysis works</summary><p className={s.muted}>
      Counts come from saved records. Event patterns use cleared Long Queue, Excessive Wait, Checkout Capacity and Congestion events of the same type, zone and hour on at least 2 dates.
      Incident patterns use the same type and zone on at least 2 dates. AI suggests next steps from these patterns; it does not establish their cause.
      Days without records do not prove that monitoring was available or that no problem occurred.</p></details>
  </Card>;
}

function HistoricalEvidenceCard({ evidence, records }: { evidence: HistoricalRecommendationEvidence; records?: HistoricalSourceRecord[] | null }) {
  const incident = evidence.source === 'INCIDENTS';
  return <Card className={s.reviewCard}>
    <div className={s.sectionHeading}><span className={s.sectionIcon}><Icon name="nav-chart" size={20} /></span>
      <div><h3>What happened</h3><p className={s.muted}>Saved evidence behind this suggestion</p></div>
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
      <div><dt>Source</dt><dd>{scopeLabel(evidence.dataScope)}<span className={s.contextHint}>Vietnam time</span></dd></div>
    </dl>
    <SourceRecords records={records} total={evidence.eventCount} />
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
    zoneId: params.get('zoneId') ?? '', source: (['EVENTS', 'INCIDENTS'].includes(params.get('source') ?? '') ? params.get('source')! : 'BOTH') as HistoricalRecommendationSource | 'BOTH',
    dataScope: (params.get('dataScope') === 'RECORDED' ? 'RECORDED' : 'LIVE') as 'LIVE' | 'RECORDED' });
  const [period, setPeriod] = useState(params.has('from') || params.has('to') ? 'CUSTOM' : '7');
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
    if (!Number.isFinite(days) || days < 1 || days > 93) { setGenerationError('Choose a period of 1–93 calendar days ending today or earlier.'); return; }
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setGenerationError(''); setGenerated(null);
    try {
      const result = await analyzeRecommendations({ from: draft.from, to: draft.to, source: draft.source, dataScope: draft.dataScope,
        ...(draft.zoneId ? { zoneId: draft.zoneId } : {}) }, controller.signal);
      if (!controller.signal.aborted) { setGenerated(result); setPage(1); refresh(); }
    } catch (reason) { if (!controller.signal.aborted) setGenerationError(message(reason)); }
    finally { request.current = null; if (!controller.signal.aborted) setBusy(false); }
  }
  return <Layout workspace="manager">
    <Card>
      <h2>Review store activity</h2>
      <p className={s.summary}>See what happened, review supporting records, then decide which improvements to consider.</p>
      <label className={s.field}>Period<select value={period} disabled={busy} onChange={event => {
        const selected = event.target.value; setPeriod(selected);
        if (selected !== 'CUSTOM') update({ ...draft, to: today,
          from: new Date(Date.parse(`${today}T00:00:00Z`) - (Number(selected) - 1) * 86400000).toISOString().slice(0, 10) });
      }}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="CUSTOM">Custom period</option></select></label>
      <form className={s.generationForm} onSubmit={event => void generate(event)} aria-label="Activity analysis filters">
        <label className={s.field}>From<input type="date" required min="2000-01-01" max={today} value={draft.from} disabled={busy} onChange={event => { setPeriod('CUSTOM'); update({ ...draft, from: event.target.value }); }} /></label>
        <label className={s.field}>To<input type="date" required min="2000-01-01" max={today} value={draft.to} disabled={busy} onChange={event => { setPeriod('CUSTOM'); update({ ...draft, to: event.target.value }); }} /></label>
        <label className={s.field}>Zone<select value={draft.zoneId} disabled={busy} onChange={event => update({ ...draft, zoneId: event.target.value })}>
          <option value="">All active zones</option>
          {draft.zoneId && !zones.value?.some(zone => zone.zoneId === draft.zoneId) && <option value={draft.zoneId}>Selected zone</option>}
          {zones.value?.filter(zone => zone.status === 'ACTIVE').map(zone => <option key={zone.zoneId} value={zone.zoneId}>{zone.name}</option>)}
        </select></label>
        <label className={s.field}>Records<select value={draft.source} disabled={busy} onChange={event => update({ ...draft, source: event.target.value as typeof draft.source })}>
          <option value="BOTH">Events and Incidents</option><option value="EVENTS">Events only</option><option value="INCIDENTS">Incidents only</option>
        </select></label>
        <label className={s.field}>Data source<select value={draft.dataScope} disabled={busy} onChange={event => update({ ...draft, dataScope: event.target.value as typeof draft.dataScope })}>
          <option value="LIVE">Operational data</option><option value="RECORDED">Recorded video (demo)</option>
        </select></label>
        <Button type="submit" disabled={busy}>{busy ? 'Analyzing…' : 'Analyze activity'}</Button>
      </form>
      {zones.error && <p className={s.error} role="alert">Zone choices unavailable. <Button variant="secondary" onClick={zones.refresh}>Retry zones</Button></p>}
      {generationError && <p className={s.error} role="alert">{generationError}</p>}
      {busy && <p className={s.muted} role="status">Summarizing saved records and preparing suggestions…</p>}
    </Card>
    {generated?.summary && <AnalysisSummary summary={generated.summary} />}
    {generated?.reason && <p className={s.notice} role="status">{noRecommendation[generated.reason] ?? 'Your analysis is ready. No suggestion was added.'}</p>}
    {!!generated?.recommendations.length && <section className={s.results} aria-label="Generated recommendations">
      <h2>Suggested improvements</h2>
      {generated.recommendations.map(item => <Card key={item.recommendationId}>
        <div className={s.toolbar}><h3>{problemTitle(item)}</h3><Status status={item.status} /></div>
        <p className={s.muted}>{scopeLabel(item.historicalEvidence?.dataScope)}</p>
        <p className={s.summary}>{item.description}</p>
        {item.historicalEvidence && <div className={s.generatedEvidence}><HistoricalEvidenceSummary evidence={item.historicalEvidence} /></div>}
        <Link to={`/manager/recommendations/${encodeURIComponent(item.recommendationId)}`}>Review recommendation</Link>
      </Card>)}
    </section>}
    {!!generated?.summary && generated.summary.recurringPatterns > 8 && <p className={s.muted}>AI reviews up to 8 recurring patterns per analysis, prioritizing affected dates and record counts. Narrow the zone or period to explore others.</p>}
    <Card>
      <div className={s.toolbar}><h2>Recommendation history</h2><Button variant="secondary" onClick={refresh}>Refresh</Button></div>
      <label className={s.field}>Status<select value={status} onChange={event => { setStatus(event.target.value as RecommendationStatus | ''); setPage(1); }}>
        <option value="">All statuses</option>{Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {error && <p className={s.error} role="alert">{error}</p>}
      {!value && !error && <p role="status">Loading recommendations…</p>}
      {value && <>
        {!value.items.length ? <p className={s.muted}>No recommendations on this page.</p> : <div className={s.tableWrap}><table className={s.table} aria-label="Recommendations">
          <thead><tr><th scope="col">Recommendation</th><th scope="col">Data source</th><th scope="col">Status</th><th scope="col">Generated · Vietnam time</th></tr></thead>
          <tbody>{value.items.map(item => <tr key={item.recommendationId}><th scope="row"><Link to={`/manager/recommendations/${encodeURIComponent(item.recommendationId)}`}>{problemTitle(item)}</Link></th>
            <td>{item.historicalEvidence ? scopeLabel(item.historicalEvidence.dataScope) : 'Legacy recommendation'}</td>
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
        <div><p className={s.eyebrow}>Improvement suggestion</p><h2>{problemTitle(value)}</h2></div>
      </div><Status status={value.status} /></div>
      {value.historicalEvidence && <div className={s.heroContext}><span>{scopeLabel(value.historicalEvidence.dataScope)}</span>
        {value.historicalEvidence.localHour !== null && <span>{hour(value.historicalEvidence.localHour)}–{hour(value.historicalEvidence.localHour + 1)}</span>}</div>}
    </Card>
    <div className={s.reviewLayout}>
      <div className={s.reviewBody}>
        {value.historicalEvidence && <HistoricalEvidenceCard evidence={value.historicalEvidence} records={value.historicalRecords} />}
        <Card className={s.reviewCard}>
          <div className={s.sectionHeading}><span className={s.sectionIcon}><Icon name="nav-recommendation" size={20} /></span><h3>Suggested next step</h3></div>
          <p className={s.actionDescription}>{value.description}</p>
          {historical && <p className={s.muted}>AI suggestion based on the records above. Check the situation before deciding how to act.</p>}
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
            ? <><p className={s.reviewCopy} role="status">Your decision has been recorded. Review staffing in Schedule and arrange any changes yourself.</p><Link to="/manager/schedule" className={s.scheduleLink}>Open Schedule <span aria-hidden="true">→</span></Link></>
            : <p className={s.reviewCopy} role="status">Your decision has been recorded. You can arrange the next steps with your team.</p>}
          <p className={s.muted}>Acceptance does not mean the improvement has been completed. No tasks or schedule changes were created.</p>
        </Card>}
        {workspace === 'manager' && value.status === 'DISMISSED' && <Card><p role="status">Your decision has been recorded. This suggestion was not accepted.</p></Card>}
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
  const [decision, setDecision] = useState<RecommendationDecision | ''>('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const needsReason = decision === 'DEFERRED' || decision === 'DISMISSED';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !decision || (needsReason && !reason.trim())) return;
    setBusy(true); setError('');
    try {
      const saved = await decideRecommendation(item.recommendationId, decision, reason);
      setDecision(''); setReason(''); onSaved(saved);
    } catch (error: unknown) {
      setError(error instanceof ApiError && error.code === 'RECOMMENDATION_EVIDENCE_UNAVAILABLE'
        ? (item.historicalEvidence
          ? 'The supporting records have changed. Update the analysis before deciding.'
          : 'The source evidence changed or expired. Open the source event and request a new recommendation.')
        : message(error));
    } finally { setBusy(false); }
  }
  return <Card className={s.reviewCard}><h3>Manager decision</h3>
    <p className={s.muted}>Record your review. You arrange any follow-up; saving a decision does not create tasks or change schedules.</p>
    {item.status === 'DEFERRED' && <p className={s.notice} role="status">Saved for later review. Return here when you are ready to decide.</p>}
    <form className={s.form} onSubmit={event => void submit(event)}>
      <fieldset className={s.decisions} disabled={busy}><legend>Your decision</legend>
        {([['ACCEPTED', 'Accept suggestion', 'Agree to consider this improvement.'],
          ...(item.status === 'AVAILABLE' ? [['DEFERRED', 'Review later', 'Keep this suggestion for another review.']] : []),
          ['DISMISSED', 'Do not accept', 'This suggestion is not suitable.']] as const).map(([key, label, hint]) =>
          <label key={key} className={s.decisionChoice}><input type="radio" name="decision" value={key} checked={decision === key}
            onChange={() => setDecision(key as RecommendationDecision)} /><span><strong>{label}</strong><small>{hint}</small></span></label>)}
      </fieldset>
      <label className={s.field}>Reason {needsReason ? '(required)' : '(optional)'}
        <textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={2000} required={needsReason} disabled={busy} rows={3} />
      </label>
      {error && <><p className={s.error} role="alert">{error}</p>{item.historicalEvidence && <Link to={`${path('manager')}?${new URLSearchParams({
        from: item.historicalEvidence.from, to: item.historicalEvidence.to, ...(item.zoneId ? { zoneId: item.zoneId } : {}),
        source: item.historicalEvidence.source ?? 'EVENTS', dataScope: item.historicalEvidence.dataScope === 'RECORDED' ? 'RECORDED' : 'LIVE',
      }).toString()}`}>Update analysis</Link>}</>}
      <Button type="submit" disabled={busy || !decision || (needsReason && !reason.trim())}>{busy ? 'Saving…' : 'Save decision'}</Button>
    </form>
  </Card>;
}
