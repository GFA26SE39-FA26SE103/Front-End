import { PlanStaffing } from './manager/Staffing';
import { EventMeasurement } from '../components/EventMeasurement';
import { getIncident } from '../api/incidents';
import nav from './manager/DetailNavigation.module.css';
import { DetailLink } from './manager/DetailNavigation';
import { displayStatus } from '../displayStatus';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApiError } from '../api/client';
import { loadSession } from '../auth/session';
import { listEventZones, getOperationalEvent } from '../api/operationalEvents';
import { decideRecommendation, analyzeRecommendations, getRecommendation, listRecommendations,
  type HistoricalGenerationResult, type HistoricalAnalysisSummary, type HistoricalSourceRecord, type HistoricalRecommendationSource,
  type FollowUp, type RecommendationAction, type HistoricalRecommendationEvidence, type Recommendation, type RecommendationDecision, type RecommendationStatus, type RecommendationWorkspace } from '../api/recommendations';
import { ManagerLayout } from '../components/ManagerLayout';
import { OperatorLayout } from '../components/OperatorLayout';
import { Icon } from '../components/Icon';
import { Dialog } from '../components/Dialog';
import { Button, Card, Chip } from '../components/ui';
import s from './Recommendations.module.css';
import { observeRealtimeRefresh } from '../realtime/refresh';
import { useConfigFreshness } from '../realtime/useConfigFreshness';

const statusLabels: Record<RecommendationStatus, string> = {
  AVAILABLE: 'Needs review', DEFERRED: 'Review later', ACCEPTED: 'Accepted', DISMISSED: 'Not accepted', EXPIRED: 'Expired',
};
const noRecommendation: Record<string, string> = {
  NO_DATA: 'No matching records. Try another period or area.',
  NO_RECURRING_PATTERN: 'No action suggested for this period.',
  EVIDENCE_CHANGED: 'Records changed. Analyze again before reviewing.',
  NO_SUPPORTED_RECOMMENDATION: 'No supported suggestion for these records.',
  ALL_DECLINED: 'No new suggestions for this period.',
  AI_UNAVAILABLE: 'AI is unavailable. Showing standard suggestions.',
};
const actionLabels: Record<RecommendationAction, string> = {
  ADD_CASHIER: 'Schedule a Cashier', ADD_FLOOR_STAFF: 'Schedule Floor Staff', REDIRECT_QUEUE: 'Guide customers to another checkout',
  CHECK_COUNTER: 'Check the counter', CHANGE_LAYOUT: 'Rearrange the area', ARRANGE_MAINTENANCE: 'Arrange maintenance',
  CHECK_MORE_OFTEN: 'Check the area more often', OTHER: 'Something else',
};
const isStaffing = (action?: RecommendationAction) => action === 'ADD_CASHIER' || action === 'ADD_FLOOR_STAFF';
const dayText = (day: string) => new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB',
  { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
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
const scopeLabel = (scope?: string) => scope === 'LIVE' ? 'Store activity'
  : scope === 'RECORDED' ? 'Demo video' : 'Source not recorded';
const problemTitle = (item: Recommendation) => item.historicalEvidence
  ? `${item.historicalEvidence.eventTypeName} · ${item.historicalEvidence.zoneName}` : item.title;
const concise = (value: string) => value.length <= 220 ? value : value.slice(0, 217).replace(/\s+\S*$/, '') + '…';
function Priority({ evidence }: { evidence?: HistoricalRecommendationEvidence | null }) {
  const assessment = evidence?.assessment;
  if (!assessment || assessment.priority === 'LOW') return null;
  return assessment.priority === 'HIGH' ? <Chip tone="warning">High priority</Chip> : <Chip tone="neutral">Medium priority</Chip>;
}

function factLine(evidence: HistoricalRecommendationEvidence) {
  const a = evidence.assessment;
  if (!a) return legacyFacts(evidence);
  const noun = evidence.source === 'INCIDENTS' ? 'incident' : 'event';
  const facts = [evidence.eventCount + ' ' + noun + (evidence.eventCount === 1 ? '' : 's')];
  if (a.criticalCount) facts.push(a.criticalCount + ' critical');
  if (a.longestMinutes !== null && a.longestMinutes >= 1) facts.push('Longest ' + a.longestMinutes + ' min');
  if (a.trigger === 'INCREASING' || a.trigger === 'SURGE') facts.push(a.previousWeek + ' → ' + a.recentWeek + ' weekly');
  if (a.trigger === 'CLUSTER') facts.push('Within 1 hour');
  if (a.trigger === 'FREQUENT') facts.push('Repeated within 7 days');
  if (a.repeatHour !== null) facts.push(hour(a.repeatHour) + '–' + hour(a.repeatHour + 1) + ' on ' + a.repeatDays + ' days');
  if (a.trigger === 'MONITOR') facts.push('Monitor');
  return facts.join(' · ');
}
const legacyFacts = (evidence: HistoricalRecommendationEvidence) => `${evidence.eventCount} ${evidence.source === 'INCIDENTS'
  ? evidence.eventCount === 1 ? 'incident' : 'incidents' : evidence.eventCount === 1 ? 'event' : 'events'} on ${evidence.daysWithEvents === 1 ? '1 day' : `${evidence.daysWithEvents} different days`}${evidence.localHour === null ? '.' : `, between ${hour(evidence.localHour)} and ${hour(evidence.localHour + 1)}.`}`;
const periodText = (from: string, to: string) => [from, to].map(value => new Date(`${value}T00:00:00Z`).toLocaleDateString('en-GB',
  { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })).join(' – ');

function Layout({ workspace, detail, children, updatedAt }: { workspace: RecommendationWorkspace; detail?: boolean; children: ReactNode; updatedAt?: string }) {
  const Shell = workspace === 'manager' ? ManagerLayout : OperatorLayout;
  return <Shell title={detail ? 'Recommendation details' : 'Recommendations'} updatedAt={updatedAt}>
    <div className={`${s.page} ${workspace === 'operator' ? s.operatorPage : ''}`}>{children}</div>
  </Shell>;
}

function PlanStatus({ plan }: { plan: NonNullable<Recommendation['activePlan']> }) {
  return <Chip tone={plan.status === 'PENDING' ? 'warning' : 'success'}>
    {{ PENDING: 'Awaiting coverage', SCHEDULED: 'Scheduled', MONITORING: 'Monitoring' }[plan.status]}
  </Chip>;
}

function PlanLink({ plan }: { plan: NonNullable<Recommendation['activePlan']> }) {
  return <Link className={nav.action} to={'/manager/schedule?date=' + plan.workDate}>Open schedule</Link>;
}

function Status({ status }: { status: RecommendationStatus }) {
  return <Chip tone={status === 'ACCEPTED' ? 'success' : status === 'AVAILABLE' ? 'primary' : status === 'DEFERRED' ? 'warning' : 'neutral'}>
    {statusLabels[status] ?? displayStatus(status)}
  </Chip>;
}

function basis(item: Recommendation) {
  const source = item.historicalEvidence?.source;
  if (source) return source === 'INCIDENTS' ? 'Incidents' : 'Operational events';
  switch (item.recommendationType) {
    case 'REVIEW_HISTORICAL_INCIDENT_PREVENTION': return 'Incidents';
    case 'INSPECT_HISTORICAL_CONGESTION':
    case 'REVIEW_HISTORICAL_CHECKOUT_COVERAGE': return 'Operational events';
    default: return item.eventId ? 'Operational event' : 'Source unavailable';
  }
}

function recordSource(sourceKind: string, camera?: string | null) {
  if (sourceKind === 'LIVE') return camera || 'Live camera';
  if (sourceKind === 'RECORDED') return camera ? `${camera} · Recorded video` : 'Recorded video (demo)';
  if (sourceKind === 'MANUAL') return 'Manual entry';
  return sourceKind === 'STAFF_REPORT' ? 'Staff report' : 'Source unknown';
}

function SourceRecordRow({ record }: { record: HistoricalSourceRecord }) {
  const { sourceKind, source, recordId } = record;
  const [{ title, camera }, setDetails] = useState<{ title?: string; camera?: string | null }>({});
  useEffect(() => {
    if (source === 'EVENTS' && sourceKind !== 'LIVE' && sourceKind !== 'RECORDED') return;
    const controller = new AbortController();
    const request = source === 'EVENTS'
      ? getOperationalEvent(recordId, controller.signal).then(({ event }) => ({ camera: event.cameraName || event.cameraCode }))
      : getIncident(recordId, controller.signal).then(incident => ({
          title: incident.title?.trim(), camera: incident.detection?.cameraName,
        }));
    void request.then(details => {
      if (!controller.signal.aborted) setDetails(details);
    }).catch(() => { /* Keep the saved type, zone and source when details are unavailable. */ });
    return () => controller.abort();
  }, [sourceKind, source, recordId]);
  return <tr>
    <td>{date(record.recordedAt)}</td><td><DetailLink to={record.source === 'EVENTS'
      ? `/manager/events/${encodeURIComponent(record.recordId)}` : `/manager/incidents/${encodeURIComponent(record.recordId)}`}>
      {title || `${record.typeName} · ${record.zoneName}`}</DetailLink></td><td>{recordSource(sourceKind, camera)}</td>
    <td>{record.status.replaceAll('_', ' ').toLowerCase()}</td></tr>;
}

function SourceRecords({ records, total }: { records?: HistoricalSourceRecord[] | null; total: number }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  if (!records?.length) return <p className={s.muted}>Record links are unavailable for this older suggestion.</p>;
  const visible = records.filter(record => record.recordId !== '00000000-0000-0000-0000-000000000000');
  return <><Button variant="secondary" onClick={() => { setPage(0); setOpen(true); }}>View records ({total})</Button>
    {open && <Dialog title="Source records" busy={false} onClose={() => setOpen(false)} className={s.recordsDialog}>
    <p className={s.muted}>{visible.length} of {total} records</p>
    <div className={s.tableWrap}><table className={s.table}><thead><tr><th>Recorded</th><th>Record</th><th>Source</th><th>Status at analysis</th></tr></thead>
      <tbody>{visible.slice(page * 6, page * 6 + 6).map(record => <SourceRecordRow key={`${record.source}-${record.recordId}`} record={record} />)}</tbody></table></div>
    {visible.length > 6 && <div className={s.toolbar}>
      <Button variant="secondary" disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button>
      <span>Page {page + 1} of {Math.ceil(visible.length / 6)}</span>
      <Button variant="secondary" disabled={(page + 1) * 6 >= visible.length} onClick={() => setPage(page + 1)}>Next</Button>
    </div>}
    </Dialog>}</>;
}

function AnalysisSummary({ summary, suggestions }: { summary: HistoricalAnalysisSummary; suggestions: number }) {
  return <Card className={`${s.reviewCard} ${s.summaryCard}`}>
    <h2>Activity summary</h2>
    <div className={s.toolbar}><p className={s.period}>{periodText(summary.from, summary.to)}</p></div>
    <dl className={s.evidenceMetrics}>
      <div><dt>Events analyzed</dt><dd>{summary.source === 'INCIDENTS' ? <span aria-label="Not included in this analysis">—</span> : summary.events.eligible}</dd></div>
      <div><dt>Incidents analyzed</dt><dd>{summary.source === 'EVENTS' ? <span aria-label="Not included in this analysis">—</span> : summary.incidents.eligible}</dd></div>
      <div><dt>Suggestions</dt><dd>{suggestions}</dd></div>
    </dl>
    {(summary.excludedRecorded > 0 || summary.excludedUnknown > 0) && <p className={s.muted}>
      Demo videos and records with no known source are excluded.</p>}
    <div className={s.patterns}>
      {!summary.groups.length ? <p className={s.muted}>{summary.events.total + summary.incidents.total === 0
        ? 'No matching records were found.' : 'No eligible records.'}</p>
        : <div className={s.tableWrap}><table className={s.table} aria-label="Activity by problem"><thead><tr><th>Problem / area</th><th>What we found</th><th>Records</th></tr></thead>
          <tbody>{summary.groups.map((group, index) => <tr key={index}>
            <td><strong>{group.evidence.eventTypeName}</strong><p className={s.muted}>{group.evidence.zoneName}</p></td>
            <td>{factLine(group.evidence)}</td><td><SourceRecords records={group.records} total={group.evidence.eventCount} /></td>
          </tr>)}</tbody></table></div>}
      {summary.groups.length === 20 && <p className={s.muted}>Showing 20 problem groups. Choose an area or shorter period to see more.</p>}
    </div>
  </Card>;
}

function HistoricalEvidenceCard({ evidence, records }: { evidence: HistoricalRecommendationEvidence; records?: HistoricalSourceRecord[] | null }) {
  return <div className={s.compactBasis}>
    <h3>Evidence</h3><p>{factLine(evidence)}</p>
    <SourceRecords records={records} total={evidence.eventCount} />
    <p className={s.period}>{periodText(evidence.from, evidence.to)}</p>
    {evidence.dataScope !== 'LIVE' && <p className={s.muted}>{scopeLabel(evidence.dataScope)}</p>}
  </div>;
}

function useResource<T>(load: (signal: AbortSignal) => Promise<T>, live = false, paused = false) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ load: typeof load; revision: number; value?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => load(controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({ load, revision, value });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setResult({ load, revision, error: message(error) });
    });
    let stop = () => {};
    if (live && !paused) stop = observeRealtimeRefresh(refresh, ['recommendations'], 30000);
    else void refresh();
    return () => { stop(); controller.abort(); };
  }, [load, revision, live, paused]);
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

type AnalysisSnapshot = {
  owner: string;
  draft: { from: string; to: string; zoneId: string; source: HistoricalRecommendationSource | 'BOTH' };
  period: string;
  result: HistoricalGenerationResult;
};

// Keep large analysis results out of browser history. A history entry holds only its lookup key.
const analyses = new Map<string, AnalysisSnapshot>();
function readAnalysis(key?: string) {
  const entry = key && analyses.get(key);
  return entry && entry.owner === loadSession()?.user.userId ? entry : undefined;
}

function ManagerRecommendations() {
  const location = useLocation();
  const navigate = useNavigate();
  const [restored] = useState(() => readAnalysis(location.state?.analysisKey));
  // The router may still be committing replace() when the user opens the first result.
  const [resultKey, setResultKey] = useState<string | undefined>(location.state?.analysisKey);
  const returnState = { analysisKey: resultKey, analysisSearch: location.search };
  const [params] = useSearchParams();
  const [today] = useState(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
  const weekAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10);
  const [draft, setDraft] = useState(restored?.draft ?? { from: params.get('from') ?? weekAgo, to: params.get('to') ?? today,
    zoneId: params.get('zoneId') ?? '', source: (['EVENTS', 'INCIDENTS'].includes(params.get('source') ?? '') ? params.get('source')! : 'BOTH') as HistoricalRecommendationSource | 'BOTH' });
  const [period, setPeriod] = useState(restored?.period ?? (params.has('from') || params.has('to') ? 'CUSTOM' : '7'));
  const [status, setStatus] = useState<RecommendationStatus | ''>('');
  const [page, setPage] = useState(1);
  const [generated, setGenerated] = useState<HistoricalGenerationResult | null>(restored?.result ?? null);
  const [busy, setBusy] = useState(false);
  const [generationError, setGenerationError] = useState('');
  const request = useRef<AbortController | null>(null);
  const zoneLoad = useCallback((signal: AbortSignal) => listEventZones(signal), []);
  const zones = useResource(zoneLoad);
  const load = useCallback((signal: AbortSignal) => listRecommendations('manager', page, status, signal), [page, status]);
  const { value, error, refresh } = useResource(load, true);
  const outcomes = useOutcomes(value?.items);
  useEffect(() => () => request.current?.abort(), []);
  function update(next: typeof draft) { analyses.delete(location.state?.analysisKey); setDraft(next); setGenerated(null); setGenerationError(''); }
  async function generate(event: FormEvent) {
    event.preventDefault();
    if (request.current) return;
    const days = (Date.parse(`${draft.to}T00:00:00Z`) - Date.parse(`${draft.from}T00:00:00Z`)) / 86400000 + 1;
    if (!Number.isFinite(days) || days < 1 || days > 93) { setGenerationError('Choose a period of 1–93 calendar days ending today or earlier.'); return; }
    const controller = new AbortController(); request.current = controller;
    analyses.delete(location.state?.analysisKey);
    setBusy(true); setGenerationError(''); setGenerated(null);
    try {
      const result = await analyzeRecommendations({ from: draft.from, to: draft.to, source: draft.source, dataScope: 'LIVE',
        ...(draft.zoneId ? { zoneId: draft.zoneId } : {}) }, controller.signal);
      if (!controller.signal.aborted) {
        const owner = loadSession()?.user.userId;
        if (owner) {
          const analysisKey = crypto.randomUUID();
          if (analyses.size >= 5) analyses.delete(analyses.keys().next().value!);
          analyses.set(analysisKey, { owner, draft, period, result });
          setResultKey(analysisKey);
          void navigate(location.pathname + location.search, { replace: true, state: { analysisKey } });
        }
        setGenerated(result); refresh();
      }
    } catch (reason) { if (!controller.signal.aborted) setGenerationError(message(reason)); }
    finally { request.current = null; if (!controller.signal.aborted) setBusy(false); }
  }
  return <Layout workspace="manager" updatedAt={generated?.summary?.generatedAt}>
    <Card>
      <h2>Find improvements</h2>
      <form className={s.generationForm} onSubmit={event => void generate(event)} aria-label="Activity analysis filters">
        <label className={s.field}>Period<select value={period} disabled={busy} onChange={event => {
        const selected = event.target.value; setPeriod(selected);
        if (selected !== 'CUSTOM') update({ ...draft, to: today,
          from: new Date(Date.parse(`${today}T00:00:00Z`) - (Number(selected) - 1) * 86400000).toISOString().slice(0, 10) });
      }}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="CUSTOM">Custom period</option></select></label>
        <label className={s.field}>Zone<select value={draft.zoneId} disabled={busy} onChange={event => update({ ...draft, zoneId: event.target.value })}>
          <option value="">All active zones</option>
          {draft.zoneId && !zones.value?.some(zone => zone.zoneId === draft.zoneId) && <option value={draft.zoneId}>Selected zone</option>}
          {zones.value?.filter(zone => zone.status === 'ACTIVE').map(zone => <option key={zone.zoneId} value={zone.zoneId}>{zone.name}</option>)}
        </select></label>
        <label className={s.field}>Records<select value={draft.source} disabled={busy} onChange={event => update({ ...draft, source: event.target.value as typeof draft.source })}>
          <option value="BOTH">Events and Incidents</option><option value="EVENTS">Events only</option><option value="INCIDENTS">Incidents only</option>
        </select></label>
        <Button type="submit" disabled={busy}>{busy ? 'Analyzing…' : 'Analyze activity'}</Button>
        {period === 'CUSTOM' && <div className={s.customDates}>
          <label className={s.field}>From<input type="date" required min="2000-01-01" max={today} value={draft.from} disabled={busy} onChange={event => update({ ...draft, from: event.target.value })} /></label>
          <label className={s.field}>To<input type="date" required min="2000-01-01" max={today} value={draft.to} disabled={busy} onChange={event => update({ ...draft, to: event.target.value })} /></label>
        </div>}
      </form>
      {zones.error && <p className={s.error} role="alert">Zone choices unavailable. <Button variant="secondary" onClick={zones.refresh}>Retry zones</Button></p>}
      {generationError && <p className={s.error} role="alert">{generationError}</p>}
      {busy && <p className={s.muted} role="status">Analyzing activity…</p>}
    </Card>
    {generated?.reason && <p className={s.notice} role="status">{noRecommendation[generated.reason] ?? 'Your analysis is ready. No suggestion was added.'}</p>}
    {!!generated?.recommendations.length && <section className={s.results} aria-label="Generated recommendations">
      <h2>Suggestions</h2>
      {generated.recommendations.map(item => <Card className={s.suggestionCard} key={item.recommendationId}>
        <div className={s.toolbar}><h3>{problemTitle(item)}</h3><div className={s.badges}><Priority evidence={item.historicalEvidence} />{item.activePlan ? <PlanStatus plan={item.activePlan} />
          : outcome(item) ?? <Status status={value?.items.find(row => row.recommendationId === item.recommendationId)?.status ?? item.status} />}</div></div>
        {item.historicalEvidence && <p className={s.basis}>{factLine(item.historicalEvidence)}</p>}
        {item.activePlan ? <p className={s.suggestionText}>
          {new Date(item.activePlan.workDate + 'T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })} · {item.activePlan.role} × {item.activePlan.target}
        </p> : <><strong className={s.queuePlan}>{item.title}</strong><p className={s.suggestionText}>{concise(item.description)}</p></>}
        <MainIssue item={item} />
        <div className={s.cardActions}>
        {item.activePlan && <PlanLink plan={item.activePlan} />}
        <Link className={nav.action} state={returnState} to={`/manager/recommendations/${encodeURIComponent(item.recommendationId)}`}>{item.status === 'ACCEPTED' ? 'View recommendation' : 'Review recommendation'}</Link>
        </div>
      </Card>)}
    </section>}
    {generated?.summary && <>
      <AnalysisSummary summary={generated.summary} suggestions={generated.recommendations.length} />
      {(generated.summary.actionableGroups ?? generated.summary.recurringPatterns) > 8 && <p className={s.muted}>Showing up to 8 suggestions. Narrow the zone or period for more.</p>}
    </>}
    <Card>
      <div className={s.toolbar}><h2>Recommendation history</h2><Button variant="secondary" onClick={refresh}>Refresh</Button></div>
      <label className={s.field}>Status<select value={status} onChange={event => { setStatus(event.target.value as RecommendationStatus | ''); setPage(1); }}>
        <option value="">All statuses</option>{Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {error && <p className={s.error} role="alert">{error}</p>}
      {!value && !error && <p role="status">Loading recommendations…</p>}
      {value && <>
        {!value.items.length ? <p className={s.muted}>No recommendations on this page.</p> : <div className={s.tableWrap}><table className={s.table} aria-label="Recommendations">
          <thead><tr><th scope="col">Recommendation</th><th scope="col">Based on</th><th scope="col">Status</th><th scope="col">Generated</th></tr></thead>
          <tbody>{value.items.map(item => <tr key={item.recommendationId}><th scope="row"><Link className={nav.action} state={returnState} to={`/manager/recommendations/${encodeURIComponent(item.recommendationId)}`}>{problemTitle(item)}</Link></th>
            <td>{basis(item)}</td>
            <td><div className={s.badges}><Status status={item.status} /><Result item={outcomes[item.recommendationId]} /></div></td><td>{date(item.generatedAt)}</td></tr>)}</tbody>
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
  const { state } = useLocation();
  const snapshot = workspace === 'manager' ? readAnalysis(state?.analysisKey) : undefined;
  const search = workspace === 'manager' && state?.analysisSearch?.startsWith('?') ? state.analysisSearch : '';
  const fromNotifications = workspace === 'operator' && params.get('from') === 'notifications';
  const load = useCallback((signal: AbortSignal) => getRecommendation(workspace, id, signal), [workspace, id]);
  const { value, error, refresh, replace } = useResource(load);
  const stale = useConfigFreshness('recommendation:' + workspace + ':' + id,
    value ? [value.recommendationId, value.status, value.reviewedAt, value.historicalEvidence] : undefined,
    async signal => {
      const saved = await load(signal);
      if (!signal.aborted && value && saved.status === value.status
        && JSON.stringify([saved.impacts, saved.activePlan]) !== JSON.stringify([value.impacts, value.activePlan])) replace(saved);
      return [saved.recommendationId, saved.status, saved.reviewedAt, saved.historicalEvidence];
    },
    false, 'recommendations');
  return <Layout workspace={workspace} detail>
    {stale && <p role="status">This recommendation has changed. Refresh before reviewing it. Your current input has been kept.</p>}
    <div className={s.toolbar}><Link className={nav.back} state={snapshot ? { analysisKey: state.analysisKey } : undefined} to={fromNotifications ? '/operator/notifications' : path(workspace) + search}>{fromNotifications ? '← Back to Notifications' : '← Recommendations'}</Link><Button variant="secondary" onClick={refresh}>Refresh</Button></div>
    {error && <p className={s.error} role="alert">{error}</p>}
    {!value && !error && <p role="status">Loading recommendation…</p>}
    {value && <RecommendationReview workspace={workspace} value={value} onSaved={saved => {
      replace(saved);
      if (snapshot) {
        const recommendations = snapshot.result.recommendations.map(item =>
          item.recommendationId === saved.recommendationId ? saved : item);
        analyses.set(state.analysisKey, { ...snapshot, result: { ...snapshot.result, recommendations } });
      }
    }} />}
  </Layout>;
}

function MainIssue({ item }: { item: Recommendation }) {
  const issue = item.context?.mainIssue;
  const previous = item.context?.previous;
  return <>
    {issue && !item.description.includes(issue.title) && <p className={s.basis}>Most reported: <strong>{issue.title}</strong> · {issue.count} of {item.historicalEvidence?.eventCount}</p>}
    {previous && <p className={s.basis}>Last time: <strong>{actionLabels[previous.action]}</strong> · {previous.before} → {previous.after} records</p>}
  </>;
}

const followUpLabels: Record<FollowUp['status'], string> = {
  WAITING: 'In progress', IMPROVED: 'Improved', STILL_HAPPENING: 'Still happening', INSUFFICIENT: 'Insufficient data',
};

function FollowUpStatus({ status }: { status: FollowUp['status'] }) {
  return <Chip tone={status === 'IMPROVED' ? 'success' : status === 'STILL_HAPPENING' ? 'warning' : status === 'WAITING' ? 'primary' : 'neutral'}>
    {followUpLabels[status]}</Chip>;
}

function FollowUpResult({ item, follow }: { item: Recommendation; follow: FollowUp }) {
  const noun = item.historicalEvidence?.source === 'INCIDENTS' ? 'Incidents' : 'Events';
  const span = `${follow.days} ${follow.days === 1 ? 'day' : 'days'}`;
  const again = new URLSearchParams(item.zoneId ? { zoneId: item.zoneId } : {});
  return <section className={s.staffEvidence}>
    <h4>{actionLabels[follow.action]}</h4>
    <dl>
      <div><dt>Review on</dt><dd>{dayText(follow.reviewOn)}</dd></div>
      {follow.before != null && <div><dt>{noun} · {span} before</dt><dd>{follow.before}</dd></div>}
      {follow.after != null && <div><dt>{noun} · {span} after</dt><dd>{follow.after}</dd></div>}
    </dl>
    {follow.status === 'STILL_HAPPENING' && <Link to={`/manager/recommendations?${again}`}>Find another suggestion</Link>}
  </section>;
}

/** One result for a plan that covers several days, using the same 20% limits as each day. */
function overall(impacts: Recommendation['impacts']) {
  const measured = impacts?.filter(row => row.before != null && row.after != null) ?? [];
  if (measured.length < 2) return measured[0]?.status ?? impacts?.[0]?.status;
  const total = (key: 'before' | 'after') => measured.reduce((sum, row) => sum + row[key]!, 0);
  const before = total('before'), after = total('after');
  return after <= before * 0.8 ? 'IMPROVED' : after >= before * 1.2 ? 'WORSENED' : 'STABLE';
}

const impactLabels: Record<string, string> = {
  PENDING: 'Awaiting coverage', SCHEDULED: 'Scheduled', MONITORING: 'Monitoring',
  IMPROVED: 'Improved', STABLE: 'Little change', WORSENED: 'Worsened', INSUFFICIENT: 'Insufficient data',
};

/** The list omits staffing results, so read them from each accepted recommendation. */
function useOutcomes(items: Recommendation[] = []) {
  const [saved, setSaved] = useState<Record<string, Recommendation>>({});
  const accepted = items.filter(item => item.status === 'ACCEPTED').map(item => item.recommendationId).join();
  useEffect(() => {
    if (!accepted) return;
    const controller = new AbortController();
    // A failed read only leaves the row without a result.
    void Promise.allSettled(accepted.split(',').map(id => getRecommendation('manager', id, controller.signal))).then(results => {
      if (!controller.signal.aborted) setSaved(Object.fromEntries(results.flatMap(result =>
        result.status === 'fulfilled' ? [[result.value.recommendationId, result.value]] : [])));
    });
    return () => controller.abort();
  }, [accepted]);
  return saved;
}

function Result({ item }: { item?: Recommendation }) {
  return item?.activePlan ? <PlanStatus plan={item.activePlan} /> : item ? outcome(item) : null;
}

function outcome(item: Recommendation) {
  if (item.activePlan || item.status !== 'ACCEPTED') return null;
  if (item.followUp) return <FollowUpStatus status={item.followUp.status} />;
  const status = overall(item.impacts);
  if (!status || !['IMPROVED', 'STABLE', 'WORSENED', 'INSUFFICIENT'].includes(status)) return null;
  return <Chip tone={status === 'IMPROVED' ? 'success' : status === 'WORSENED' ? 'warning' : 'neutral'}>{impactLabels[status]}</Chip>;
}

function StaffingResults({ item, previous = false }: { item: Recommendation; previous?: boolean }) {
  const prior = item.staffing?.priorImpact;
  const rows = previous ? (prior ? [prior] : []) : item.impacts;
  if (!rows?.length) return null;
  const heading = previous ? 'Previous intervention' : 'Before & after';
  const date = (day: string) => new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB',
    { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const metric = item.recommendationType === 'REVIEW_HISTORICAL_CHECKOUT_COVERAGE' ? 'Average queue' : 'Average occupancy';
  return <>{rows.map(row => {
    const change = row.before != null && row.before > 0 && row.after != null
      ? ((row.after - row.before) / row.before).toLocaleString('en-US', {
        style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero',
      }) : null;
    const hour = row.hour == null ? '' : ' · ' + String(row.hour).padStart(2, '0') + ':00–' + String(row.hour + 1).padStart(2, '0') + ':00';
    return <section key={row.workDate + row.role + hour} className={s.staffEvidence}>
      <div className={s.actions}><h3>{heading}{hour}</h3>
        {(previous || rows.length > 1 || !outcome(item)) && <strong className={row.status === 'IMPROVED' ? s.improved : row.status === 'WORSENED' ? s.error : undefined}>{impactLabels[row.status]}</strong>}
      </div>
      {row.before != null && row.after != null && row.baseline ? <div className={s.tableWrap}>
        <table aria-label={heading} className={s.table + ' ' + s.impact}>
          <thead><tr><th>Period</th><th>Before · {date(row.baseline)}</th><th>After · {date(row.workDate)}</th></tr></thead>
          <tbody>
            <tr><th scope="row">{row.role} checked in</th><td>{row.beforeStaff}</td><td>{row.afterStaff}</td></tr>
            <tr><th scope="row">{metric} (people)</th><td>{row.before}</td><td><strong>{row.after}</strong>{change && ' (' + change + ')'}</td></tr>
          </tbody>
        </table>
      </div> : <p>{date(row.workDate)} · {row.role} × {row.target}{row.reason && ' · ' + row.reason}</p>}
    </section>;
  })}</>;
}

function StaffingEvidence({ item, checkout }: { item: Recommendation; checkout: boolean }) {
  const staff = item.staffing;
  if (!staff) return null;
  const traffic = staff.traffic;
  const zone = item.historicalEvidence?.zoneName ?? 'This zone';
  const scheduled = staff.sampleSize - staff.samplesWithoutSchedule;
  const verified = staff.verifiedSamples ?? 0;
  return <section className={s.staffEvidence}>
    <h4>Zone staffing · All roles</h4>
    <dl>
      <div><dt>Average scheduled</dt><dd>{scheduled ? staff.meanScheduledStaff + ' staff' : 'No schedule found'}</dd></div>
      <div><dt>Average checked in</dt><dd>{staff.meanCheckedInStaff == null ? 'Unknown' : staff.meanCheckedInStaff + ' staff'}</dd></div>
      {staff.sampleSize > 0 && <div><dt>Attendance verified</dt><dd>{verified} of {staff.sampleSize} {staff.sampleSize === 1 ? 'event' : 'events'}</dd></div>}
      {item.context?.counter && <div><dt>No one at the counter</dt><dd>{item.context.counter.unattended} of {item.context.counter.known} {item.context.counter.known === 1 ? 'event' : 'events'}</dd></div>}
      {checkout && <div><dt>Cashier positions at analysis</dt><dd>{staff.enabledCountersNow}</dd></div>}
    </dl>
    {traffic && (traffic.adjacentZone ? <>
      <h4>Average queue length</h4>
      <dl>
        <div><dt>{zone}</dt><dd>{traffic.matchedSourceQueue} waiting</dd></div>
        <div><dt>{traffic.adjacentZone}</dt><dd>{traffic.adjacentQueue} waiting</dd></div>
      </dl>
    </>
    : <p>{traffic.meanQueue == null ? 'Average people in zone' : 'Average people in line'} <strong>{traffic.meanQueue ?? traffic.meanPeople}</strong></p>)}
  </section>;
}

function RecommendationReview({ workspace, value, onSaved }: { workspace: RecommendationWorkspace; value: Recommendation; onSaved?: (item: Recommendation) => void }) {
  const [viewer] = useState(() => loadSession()?.user);
  const reviewerName = value.reviewedByName?.trim()
    || (value.reviewedByUserId?.toLowerCase() === viewer?.userId.toLowerCase() ? viewer?.fullName.trim() : '')
    || 'Name unavailable';
  const historical = value.eventId === null && ['REVIEW_HISTORICAL_CHECKOUT_COVERAGE', 'INSPECT_HISTORICAL_CONGESTION', 'REVIEW_HISTORICAL_INCIDENT_PREVENTION'].includes(value.recommendationType);
  const pendingReview = !historical && (value.status === 'AVAILABLE' || value.status === 'DEFERRED');
  const [planNow, setPlanNow] = useState(false);
  const canPlan = value.historicalEvidence?.assessment?.canPlanStaffing !== false;
  const accepted = workspace === 'manager' && value.status === 'ACCEPTED';
  const plan = workspace === 'manager' ? value.activePlan : null;
  const goesToSchedule = canPlan && value.recommendationType === 'REVIEW_HISTORICAL_CHECKOUT_COVERAGE';
  return <>
    <Card className={s.recommendationHero}>
      <div className={s.heroHeading}><div className={s.heroTitle}><span className={s.heroIcon}><Icon name="nav-recommendation-active" size={24} /></span>
        <div><p className={s.eyebrow}>Improvement suggestion</p><h2>{problemTitle(value)}</h2></div>
      </div>
        <div className={s.actions}>
          {plan ? <><PlanStatus plan={plan} /><PlanLink plan={plan} /></> : outcome(value) ?? <Status status={value.status} />}
          {!plan && accepted && !value.impacts?.length && (!value.actionPlan || isStaffing(value.actionPlan.action)) && (canPlan && value.zoneId && value.historicalEvidence?.dataScope === 'LIVE'
            && (goesToSchedule || value.recommendationType === 'INSPECT_HISTORICAL_CONGESTION')
            ? <PlanStaffing id={value.recommendationId} zone={value.zoneId} coverage={goesToSchedule}
                role={value.actionPlan?.action === 'ADD_CASHIER' ? 'Cashier' : 'Floor Staff'} records={value.historicalRecords} startOpen={planNow}
                hour={value.historicalEvidence.assessment?.repeatHour ?? value.historicalEvidence.localHour} />
            : goesToSchedule
              ? <Link to="/manager/schedule" className={s.scheduleLink}>Open Schedule <span aria-hidden="true">→</span></Link>
              : <p className={s.reviewCopy} role="status">Arrange the next steps with your team.</p>)}
        </div>
      </div>
      {value.historicalEvidence && <div className={s.heroContext}>
        <Priority evidence={value.historicalEvidence} />
        {value.historicalEvidence.dataScope !== 'LIVE' && <span>{scopeLabel(value.historicalEvidence.dataScope)}</span>}
        {value.historicalEvidence.localHour !== null && <span>{hour(value.historicalEvidence.localHour)}–{hour(value.historicalEvidence.localHour + 1)}</span>}</div>}
    </Card>
    <div className={accepted || plan ? s.reviewBody : s.reviewLayout}>
      <div className={s.reviewBody}>
        <Card className={s.reviewCard}>
          <div className={s.sectionHeading}><span className={s.sectionIcon}><Icon name="nav-recommendation" size={20} /></span><h3>{value.historicalEvidence ? value.title : 'Suggested next step'}</h3></div>
          <StaffingResults item={value} previous />
          <p className={s.actionDescription}>{value.description}</p>
          <MainIssue item={value} />
          {value.followUp && <FollowUpResult item={value} follow={value.followUp} />}
          <StaffingResults item={value} />
          <StaffingEvidence item={value} checkout={value.recommendationType === 'REVIEW_HISTORICAL_CHECKOUT_COVERAGE'} />
          {value.historicalEvidence && <HistoricalEvidenceCard evidence={value.historicalEvidence} records={value.historicalRecords} />}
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
          <div><dt>Observed</dt><dd>{date(value.evidence.observedAt)}</dd></div>
          <div><dt>Alert level</dt><dd>{displayStatus(value.evidence.signal.alertLevel)}</dd></div>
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
        <Card className={s.reviewCard}>
          <h3>Review record</h3>
          <dl className={s.reviewFacts}>
            <div><dt>Generated</dt><dd>{date(value.generatedAt)}</dd></div>
            {value.expiresAt && pendingReview && <div><dt>Review deadline</dt><dd>{date(value.expiresAt)}</dd></div>}
            {!historical && value.expiresAt && value.status === 'EXPIRED' && <div><dt>Review window ended</dt><dd>{date(value.expiresAt)}</dd></div>}
            {value.reviewedAt && <div><dt>Last reviewed</dt><dd>{date(value.reviewedAt)}</dd></div>}
            {value.reviewedByUserId && <div><dt>Reviewed by</dt><dd>{reviewerName}</dd></div>}
            {workspace === 'manager' && value.eventId && <div><dt>Source</dt><dd><DetailLink to={`/manager/events/${encodeURIComponent(value.eventId)}`}>Open operational event</DetailLink></dd></div>}
          </dl>
          {value.decisionReason && <section className={s.decisionNote}><h3>Decision note</h3><p>{value.decisionReason}</p></section>}
        </Card>
      </div>
      {!accepted && !plan && <aside className={s.reviewSidebar} aria-label="Manager review">
        {workspace === 'manager' && onSaved && (value.status === 'AVAILABLE' || value.status === 'DEFERRED') && <DecisionForm item={value} onSaved={saved => {
          setPlanNow(isStaffing(saved.actionPlan?.action)); onSaved(saved);
        }} />}
        {workspace === 'manager' && value.status === 'DISMISSED' && <Card><p role="status">Your decision has been recorded. This suggestion was not accepted.</p></Card>}
      </aside>}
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
        <div><dt>Event status</dt><dd>{displayStatus(value.event.status)}</dd></div>
        <div><dt>Alert level</dt><dd>{displayStatus(value.event.priority)}</dd></div>
        <div><EventMeasurement {...value.event} /></div>
        <div><dt>Last observed</dt><dd>{date(value.event.lastObservedAt)}</dd></div>
      </dl>
      <h3 className={s.linkedTasks}>Linked tasks</h3>
      {value.tasks.length === 0 ? <p className={s.muted}>No tasks are linked to this event.</p> : <ul className={s.taskList}>
        {value.tasks.map(task => <li key={task.taskId}><Link to={`/operator/tasks/${encodeURIComponent(task.taskId)}`} state={returnState}>{task.title}</Link> · {displayStatus(task.status)}</li>)}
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
  const [action, setAction] = useState<RecommendationAction | undefined>(item.context?.action ?? undefined);
  const [reviewAfter, setReviewAfter] = useState('14');
  const accepting = decision === 'ACCEPTED' && !!item.actions?.length && !!action;
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const [missing, setMissing] = useState(false);
  const choices = decision === 'DEFERRED' ? ['Need more data', 'Discuss with team'] : ['Already resolved', 'Not applicable'];
  const needsReason = decision === 'DEFERRED' || decision === 'DISMISSED' || (accepting && action === 'OTHER');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !decision) return;
    if (needsReason && !reason.trim()) {
      setMissing(true);
      reasonField.current?.focus();
      return;
    }
    setBusy(true); setError('');
    try {
      const saved = await decideRecommendation(item.recommendationId, decision, reason,
        accepting ? { action, ...(isStaffing(action) ? {} : { reviewAfterDays: Number(reviewAfter) }) } : undefined);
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
    {item.status === 'DEFERRED' && <p className={s.notice} role="status">Saved for later review.</p>}
    <form className={s.form} noValidate onSubmit={event => void submit(event)}>
      <fieldset className={s.decisions} disabled={busy}><legend>Your decision</legend>
        {([['ACCEPTED', 'Accept suggestion', 'Agree to consider this improvement.'],
          ...(item.status === 'AVAILABLE' ? [['DEFERRED', 'Review later', 'Keep this suggestion for another review.']] : []),
          ['DISMISSED', 'Do not accept', 'This suggestion is not suitable.']] as const).map(([key, label]) =>
          <label key={key} className={s.decisionChoice}><input type="radio" name="decision" value={key} checked={decision === key}
            onChange={() => {
              if (choices.includes(reason)) setReason('');
              setDecision(key as RecommendationDecision); setError(''); setMissing(false);
            }} /><span><strong>{label}</strong></span></label>)}
      </fieldset>
      {accepting && <>
        <label className={s.field}>What will you do?<select value={action} disabled={busy}
          onChange={event => { setAction(event.target.value as RecommendationAction); setMissing(false); }}>
          {item.actions!.map(key => <option key={key} value={key}>{actionLabels[key]}</option>)}
        </select></label>
        {!isStaffing(action) && <label className={s.field}>Check the result after<select value={reviewAfter} disabled={busy}
          onChange={event => setReviewAfter(event.target.value)}>
          <option value="7">1 week</option><option value="14">2 weeks</option><option value="30">30 days</option>
        </select></label>}
      </>}
      {needsReason && !accepting && <div className={s.quickReasons}>{choices.map(choice =>
        <button key={choice} type="button" disabled={busy} aria-pressed={reason === choice}
          onClick={() => { setReason(choice); setMissing(false); }}>{choice}</button>)}</div>}
      <label className={s.field}>{accepting ? 'Details' : 'Reason'} {needsReason ? '(required)' : '(optional)'}
        <textarea ref={reasonField} value={reason} aria-invalid={missing} aria-describedby={missing ? 'missing-reason' : undefined}
          placeholder={needsReason && !accepting ? 'Choose a reason above or type your own' : undefined}
          onChange={event => { setReason(event.target.value); setMissing(false); }} maxLength={2000} required={needsReason} disabled={busy} rows={3} />
      </label>
      {missing && <p className={s.error} id="missing-reason" role="alert">{accepting ? 'Describe what you will do.' : 'Choose or enter a reason to save.'}</p>}
      {error && <><p className={s.error} role="alert">{error}</p>{item.historicalEvidence && <Link to={`${path('manager')}?${new URLSearchParams({
        from: item.historicalEvidence.from, to: item.historicalEvidence.to, ...(item.zoneId ? { zoneId: item.zoneId } : {}),
        source: item.historicalEvidence.source ?? 'EVENTS', dataScope: item.historicalEvidence.dataScope === 'RECORDED' ? 'RECORDED' : 'LIVE',
      }).toString()}`}>Update analysis</Link>}</>}
      <Button type="submit" disabled={busy || !decision}>{busy ? 'Saving…' : accepting && isStaffing(action) ? 'Accept & plan staffing' : 'Save decision'}</Button>
    </form>
  </Card>;
}
