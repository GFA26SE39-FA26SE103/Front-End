import { useEffect, useMemo, useState } from 'react';
import { ApiError, apiFetch } from '../../api/client';
import { DetailBack, DetailLink } from './DetailNavigation';
import { FilterSearch } from './FilterSearch';
import { Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { Dialog } from '../../components/Dialog';
import { getIncidentEvidence, getIncident, listIncidents, type IncidentRow, type IncidentState } from '../../api/incidents';
import { ManagerLayout } from '../../components/ManagerLayout';
import { Button, Card, Chip } from '../../components/ui';
import { useTaskPolling } from '../operator/useTaskPolling';
import s from '../operator/OperationalEvents.module.css';
import detail from './ManagerIncidents.module.css';

type Report = { title: string; description: string | null; locationDescription: string | null; photos: { mediaId: string; imageUrl: string }[]; voiceNote?: { imageUrl: string } | null };
type Filters = { state: IncidentState; zone: string; from: string; to: string; search: string };
const emptyFilters: Filters = { state: 'all', zone: '', from: '', to: '', search: '' };
const PAGE_SIZE = 20;
const date = (value: string | null | undefined) => value ? new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short' }) : '—';
const localDay = (value: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
const ended = (row: IncidentRow) => !!row.closedAt || ['CLOSED', 'DISMISSED'].includes(row.status);
const label = (value: string) => value.replaceAll('_', ' ').toLowerCase().replace(/^./, c => c.toUpperCase());
function problem(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 403) return 'Incident access denied (403). Contact your administrator.';
    if (error.status === 404) return 'Incident information is unavailable (404).';
    return `Could not load incident information (${error.status}). Try again.`;
  }
  return 'Could not load incident information. Check your connection and try again.';
}
const loadIncidents = async (signal: AbortSignal) => {
  try { return await listIncidents('all', signal); } catch (error) { throw new Error(problem(error)); }
};
function Status({ status }: { status: string }) {
  // Also used for linked Tasks, whose CANCELLED status remains valid.
  return <Chip tone={status === 'CLOSED' || status === 'VERIFIED' ? 'success' : ['DISMISSED', 'CANCELLED'].includes(status) ? 'neutral' : 'warning'}>{label(status)}</Chip>;
}

function EvidenceMedia({ url, incidentId, label, audio, retryable = false }: {
  url?: string; incidentId?: string; label: string; audio?: boolean; retryable?: boolean;
}) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = '';
    const request = incidentId ? getIncidentEvidence(incidentId, controller.signal)
      : apiFetch<Blob>(url!, { signal: controller.signal, responseType: 'blob' });
    void request.then(blob => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setSrc(objectUrl);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [url, incidentId, attempt]);
  if (failed) return <div>
    <p className={s.note} role={retryable ? 'alert' : undefined}>{label} unavailable.</p>
    {retryable && <Button variant="secondary" onClick={() => {
      setSrc(''); setFailed(false); setOpen(false); setAttempt(value => value + 1);
    }}>Retry {label.toLowerCase()}</Button>}
  </div>;
  if (!src) return <p role="status" className={s.note}>Loading {label.toLowerCase()}…</p>;
  if (audio) return <audio controls aria-label={label} src={src} onError={() => setFailed(true)} />;
  return <>
    <button className={detail.thumbnail} onClick={() => setOpen(true)} aria-label={`Enlarge ${label}`}>
      <img className={detail.photo} src={src} alt={label} onError={() => setFailed(true)} />
    </button>
    {open && <Dialog title={label} className={detail.preview} busy={false} onClose={() => setOpen(false)}>
      <img src={src} alt={label} onError={retryable ? () => setFailed(true) : undefined} />
    </Dialog>}
  </>;
}

function StaffReport({ reportId, compact = false }: { reportId: string; compact?: boolean }) {
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void apiFetch<Report>(`/api/staff-reports/${encodeURIComponent(reportId)}`, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setReport(value); })
      .catch(reason => { if (!controller.signal.aborted) setError(problem(reason)); });
    return () => controller.abort();
  }, [reportId, attempt]);
  return <section className={detail.section}><h3>Staff report</h3>
    {error ? <><p className={s.error} role="alert">{error}</p><Button variant="secondary" onClick={() => { setError(''); setAttempt(n => n + 1); }}>Retry report</Button></>
      : !report ? <p className={s.note} role="status">Loading staff report…</p> : <>
        {!compact && <><strong>{report.title}</strong>{report.description && <p>{report.description}</p>}</>}
        {report.locationDescription && <dl className={s.facts}><div><dt>Location</dt><dd>{report.locationDescription}</dd></div></dl>}
        {!compact && <h3 className={detail.evidence}>Evidence</h3>}
        {report.photos.length > 0 && <div className={detail.photos}>{report.photos.map((photo, index) =>
          <EvidenceMedia retryable={compact} key={photo.mediaId + photo.imageUrl} label={`Staff report photo ${index + 1}`} url={photo.imageUrl} />)}</div>}
        {report.voiceNote && <EvidenceMedia retryable={compact} key={report.voiceNote.imageUrl} audio label="Voice note" url={report.voiceNote.imageUrl} />}
        {!report.photos.length && !report.voiceNote && <p className={s.note}>No evidence attached.</p>}
        {compact && <details><summary>Report details</summary><strong>{report.title}</strong>{report.description && <p>{report.description}</p>}</details>}
      </>}
  </section>;
}

export function ManagerIncidentDetail() {
  const { incidentId = '' } = useParams();
  return <ManagerLayout title="Incident details"><div className={detail.panel}>
    <div><DetailBack fallback="/manager/incidents" /></div>
    <IncidentDetail key={incidentId} id={incidentId} />
  </div></ManagerLayout>;
}

function IncidentDetail({ id }: { id: string }) {
  const [incident, setIncident] = useState<IncidentRow>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void getIncident(id, controller.signal).then(value => { if (!controller.signal.aborted) setIncident(value); })
      .catch(reason => { if (!controller.signal.aborted) setError(problem(reason)); });
    return () => controller.abort();
  }, [id, attempt]);
  return <div className={detail.grid} role="region" aria-label="Incident details">
    {error ? <><p className={s.error} role="alert">{error}</p><Button variant="secondary" onClick={() => { setError(''); setAttempt(n => n + 1); }}>Retry detail</Button></>
      : !incident ? <p className={s.note} role="status">Loading incident…</p> : <IncidentSections incident={incident} workspace="manager" />}
  </div>;
}

export function IncidentSections({ incident, workspace }: { incident: IncidentRow; workspace: 'manager' | 'operator' }) {
  const evidence = (incident.staffReportId ? <StaffReport key={incident.staffReportId} reportId={incident.staffReportId} compact={workspace === 'operator'} /> : (
          <section className={detail.section}>
            <h3>{incident.detection ? 'Detection evidence' : 'Evidence'}</h3>
            {incident.detection && <dl className={s.facts}>
              <div><dt>Camera</dt><dd>{workspace === 'operator'
                ? <DetailLink to={`/operator/cameras/${encodeURIComponent(incident.detection.cameraId)}`}>Open monitoring · {incident.detection.cameraName || 'Camera'}</DetailLink>
                : incident.detection.cameraName}</dd></div>
              <div><dt>Detected</dt><dd>{date(incident.detection.detectedAt)}</dd></div>
              {incident.detection.endedAt && <div><dt>Recovered</dt><dd>{date(incident.detection.endedAt)}</dd></div>}
            </dl>}
            {incident.detection?.hasEvidence
              ? <EvidenceMedia incidentId={incident.incidentId} label={incident.detection.method === 'SPILL' || incident.detection.method === 'OBSTRUCTION' ? 'Detection frame' : 'Fall detection frame'} />
              : <p className={s.note}>No evidence attached.</p>}
          </section>
        ));
  if (workspace === 'operator') return <>
    <section className={detail.section}>
      <h2 className={detail.title}>{incident.title}</h2>
      <div className={s.badges}><Status status={incident.status} />{incident.slaPriorityCode && <Chip tone="neutral">{incident.slaPriorityCode}</Chip>}</div>
      {incident.description && <p>{incident.description}</p>}
      <dl className={s.facts}><div><dt>Incident type</dt><dd>{incident.incidentTypeName ?? '—'}</dd></div><div><dt>Zone</dt><dd>{incident.zoneName}</dd></div></dl>
      {incident.statusReason && <p className={s.note}>{incident.status === 'CLOSED' && incident.statusReason === 'ALL_MANDATORY_TASKS_VERIFIED'
        ? 'Closed automatically after all required tasks were verified.' : incident.status === 'DISMISSED' ? `Dismissal reason: ${incident.statusReason}` : incident.statusReason}</p>}
    </section>
    <section className={detail.section}>
      <h3>Linked tasks</h3>
      {incident.mandatoryTasks > 0 && <p className={s.note}>Required tasks verified: {incident.verifiedMandatoryTasks}/{incident.mandatoryTasks}</p>}
      {incident.isOpen && incident.mandatoryTasks > 0 && <p className={s.note}>Closes automatically when all required tasks are verified.</p>}
      {incident.tasks.length ? <div className={s.tableWrap}><table className={s.table} aria-label="Linked tasks">
        <thead><tr><th scope="col">Task</th><th scope="col">Requirement</th><th scope="col">Status</th><th scope="col">Staff</th><th scope="col">Actions</th></tr></thead>
        <tbody>{incident.tasks.map(task => <tr key={task.taskId}><th scope="row"><DetailLink to={`/operator/tasks/${encodeURIComponent(task.taskId)}`}>{task.title}</DetailLink></th>
          <td>{task.isMandatory ? 'Required' : 'Optional'}</td><td><Status status={task.status} /></td><td>{task.assigneeName ?? 'Unassigned'}</td>
          <td><DetailLink to={`/operator/tasks/${encodeURIComponent(task.taskId)}`}>Open task</DetailLink></td></tr>)}</tbody>
      </table></div> : incident.isOpen ? <div role="status">
        <strong>Needs attention · No linked tasks</strong>
        <p className={s.note}>Arrange a response and ask an administrator to check task mapping and SLA.</p>
        <DetailLink to="/operator/tasks">Open tasks</DetailLink>
      </div> : <p className={s.note}>No linked tasks.</p>}
    </section>
    {evidence}
    <section className={detail.section}><h3>SLA &amp; timeline</h3><dl className={s.facts}>
      <div><dt>Created</dt><dd>{date(incident.createdAt)}</dd></div><div><dt>Resolve by</dt><dd>{date(incident.resolutionDeadlineAt)}</dd></div>
      {incident.closedAt && <div><dt>{incident.status === 'DISMISSED' ? 'Dismissed at' : 'Closed at'}</dt><dd>{date(incident.closedAt)}</dd></div>}
    </dl></section>
  </>;
  return <>
      <div className={detail.summary}>
        <section className={detail.section}><h2 className={detail.title}>{incident.title}</h2><div className={s.badges}><Status status={incident.status} />{incident.slaPriorityCode && <Chip tone="neutral">SLA {incident.slaPriorityCode}</Chip>}</div>
          {incident.description && <p>{incident.description}</p>}
          <dl className={s.facts}>
            <div><dt>Incident type</dt><dd>{incident.incidentTypeName ?? '—'}</dd></div><div><dt>Zone</dt><dd>{incident.zoneName}</dd></div>
          </dl>{incident.statusReason && <p className={s.note}>{incident.statusReason}</p>}
          <h3 className={detail.evidence}>{incident.tasks.length === 1 ? 'Linked task' : 'Linked tasks'}</h3>
          {incident.tasks.length ? <ul className={detail.tasks}>{incident.tasks.map(task => <li key={task.taskId}><DetailLink to={`/${workspace}/tasks/${encodeURIComponent(task.taskId)}`}>{task.title}</DetailLink><Status status={task.status} />
          </li>)}</ul> : <p className={s.note}>No linked tasks.</p>}
        </section>
        <section className={detail.section}>
          <h3>SLA &amp; timeline</h3>
          <dl className={s.facts}>
            <div><dt>Created</dt><dd>{date(incident.createdAt)}</dd></div><div><dt>Resolve by</dt><dd>{date(incident.resolutionDeadlineAt)}</dd></div>
            {incident.closedAt && <div><dt>{incident.status === 'DISMISSED' ? 'Dismissed at' : 'Closed at'}</dt><dd>{date(incident.closedAt)}</dd></div>}
          </dl>
        </section>
      </div>
        {evidence}

  </>;
}

export default function ManagerIncidents() {
  const [params] = useSearchParams();
  const location = useLocation();
  const legacyId = params.get('incidentId');
  if (legacyId) return <Navigate replace state={location.state} to={`/manager/incidents/${encodeURIComponent(legacyId)}`} />;
  return <IncidentList />;
}

function IncidentList() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo<Filters>(() => {
    const state = params.get('state');
    return { state: state === 'open' || state === 'ended' ? state : 'all', zone: params.get('zone') ?? '',
      search: params.get('search') ?? '', from: params.get('from') ?? '', to: params.get('to') ?? '' };
  }, [params]);
  const [draft, setDraft] = useState(filters), [applied, setApplied] = useState(filters);
  if (applied !== filters) { setApplied(filters); setDraft(filters); }
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '', 10) || 1);
  function setPage(value: number) {
    const next = new URLSearchParams(params);
    next.set('page', String(value));
    setParams(next);
  }
  const { data, error, refresh } = useTaskPolling(loadIncidents, false, 'incidents');
  const zones = useMemo(() => [...new Map((data ?? []).map(row => [row.zoneId, row.zoneName])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [data]);
  const visible = useMemo(() => (data ?? []).filter(row => {
    const day = localDay(row.createdAt);
    return (!filters.zone || row.zoneId === filters.zone) && (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to)
      && (filters.state === 'all' || (filters.state === 'ended' ? ended(row) : !ended(row)))
      && (!filters.search.trim() || `${row.title} ${row.incidentTypeName ?? ''} ${row.zoneName}`.toLowerCase().includes(filters.search.trim().toLowerCase()));
  }), [data, filters]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const filterError = draft.from && draft.to && draft.from > draft.to ? 'From date must not be later than To date.' : '';
  function change(patch: Partial<Filters>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    // A year is typed one digit at a time, so wait until it is complete.
    if ((next.from && next.to && next.from > next.to) || [next.from, next.to].some(day => day && day < '2000-01-01')) return;
    setParams(Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== emptyFilters[key as keyof Filters])),
      { replace: patch.search !== undefined });
  }
  return <ManagerLayout title="Incidents"><div className={detail.workspace}>
    <div className={`${s.page} ${s.managerPage}`}>
      <Card><form onSubmit={event => event.preventDefault()} className={s.filters} aria-label="Incident filters">
        <label>Status<select value={draft.state} onChange={e => change({ state: e.target.value as IncidentState })}><option value="all">All statuses</option><option value="open">Open incidents</option><option value="ended">Closed or dismissed</option></select></label>
        <label className={s.zoneFilter}>Zone<select value={draft.zone} onChange={e => change({ zone: e.target.value })}><option value="">All zones</option>{zones.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label>Search<FilterSearch placeholder="Title, type or zone" value={draft.search} onChange={search => change({ search })} /></label>
        <label>From<input type="date" value={draft.from} onChange={e => change({ from: e.target.value })} /></label>
        <label>To<input type="date" value={draft.to} onChange={e => change({ to: e.target.value })} /></label>
        <Button variant="secondary" onClick={() => { setDraft(emptyFilters); setParams({}); }}>Clear filters</Button>
      </form>{filterError && <p className={s.error} role="alert">{filterError}</p>}</Card>
      {error ? <Card><p className={s.error} role="alert">{error}</p><Button variant="secondary" onClick={refresh}>Retry incidents</Button></Card>
        : !data ? <p role="status" className={s.note}>Loading incidents…</p> : <Card>
          <div className={s.heading}><h3>{visible.length} matching incidents</h3></div>
          {data.length >= 200 && <p className={s.note}>Filters apply to the 200 most recent incidents returned by the server.</p>}
          {!visible.length ? <p className={s.empty}>No incidents match these filters.</p> : <div className={s.tableWrap}><table className={s.table} aria-label="Incident history">
            <thead><tr><th scope="col">Incident</th><th scope="col">Zone</th><th scope="col">Status</th><th scope="col">SLA</th><th scope="col">Created</th><th scope="col">Closed</th><th scope="col">Actions</th></tr></thead>
            <tbody>{visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE).map(row => <tr key={row.incidentId}>
              <th scope="row">{row.title}</th><td>{row.zoneName}</td>
              <td><Status status={row.status} /></td>
              <td>{row.slaPriorityCode ? <Chip tone="neutral">{row.slaPriorityCode}</Chip> : '—'}</td>
              <td>{date(row.createdAt)}</td><td>{date(row.closedAt)}</td>
              <td><DetailLink to={`/manager/incidents/${encodeURIComponent(row.incidentId)}`} aria-label={`View details for ${row.title}`}>View details</DetailLink></td>
            </tr>)}</tbody>
          </table></div>}
          <div className={s.pagination}><span className={s.note}>Page {currentPage} of {pages}</span><div><Button variant="secondary" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Previous</Button><Button variant="secondary" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>Next</Button></div></div>
        </Card>}
    </div>
  </div></ManagerLayout>;
}
