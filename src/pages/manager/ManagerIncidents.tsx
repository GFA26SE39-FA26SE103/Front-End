import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ApiError, apiFetch } from '../../api/client';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { getIncident, listIncidents, type IncidentRow, type IncidentState } from '../../api/incidents';
import { ManagerLayout } from '../../components/ManagerLayout';
import { Button, Card, Chip } from '../../components/ui';
import { useTaskPolling } from '../operator/useTaskPolling';
import s from '../operator/OperationalEvents.module.css';
import detail from './ManagerIncidents.module.css';

type Report = { title: string; description: string | null; locationDescription: string | null; photos: { mediaId: string; imageUrl: string }[] };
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

function Photo({ url }: { url: string }) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController(); let objectUrl = '';
    setSrc(''); setFailed(false);
    void apiFetch<Blob>(url, { signal: controller.signal, responseType: 'blob' }).then(blob => {
      if (!controller.signal.aborted) { objectUrl = URL.createObjectURL(blob); setSrc(objectUrl); }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [url]);
  return failed ? <p className={s.note}>Photo unavailable.</p> : src
    ? <a href={src} target="_blank" rel="noreferrer"><img className={detail.photo} src={src} alt="Staff report photo" /></a>
    : <p className={s.note} role="status">Loading photo…</p>;
}

function StaffReport({ reportId }: { reportId: string }) {
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setReport(undefined); setError('');
    void apiFetch<Report>(`/api/staff-reports/${encodeURIComponent(reportId)}`, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setReport(value); })
      .catch(reason => { if (!controller.signal.aborted) setError(problem(reason)); });
    return () => controller.abort();
  }, [reportId, attempt]);
  return <section className={detail.section}><h3>Staff report</h3>
    {error ? <><p className={s.error} role="alert">{error}</p><Button variant="secondary" onClick={() => setAttempt(n => n + 1)}>Retry report</Button></>
      : !report ? <p className={s.note} role="status">Loading staff report…</p> : <>
        <strong>{report.title}</strong>{report.description && <p>{report.description}</p>}
        {report.locationDescription && <dl className={s.facts}><div><dt>Location</dt><dd>{report.locationDescription}</dd></div></dl>}
        {report.photos.length > 0 && <div className={detail.photos}>{report.photos.map(photo => <Photo key={photo.mediaId} url={photo.imageUrl} />)}</div>}
      </>}
  </section>;
}

function IncidentDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const location = useLocation();
  const [incident, setIncident] = useState<IncidentRow>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    const controller = new AbortController(); setIncident(undefined); setError('');
    void getIncident(id, controller.signal).then(value => { if (!controller.signal.aborted) setIncident(value); })
      .catch(reason => { if (!controller.signal.aborted) setError(problem(reason)); });
    return () => controller.abort();
  }, [id, attempt]);
  return <aside className={detail.panel} aria-label="Incident details" onKeyDown={event => { if (event.key === 'Escape') onClose(); }}>
    <div className={s.heading}><h2 ref={heading} tabIndex={-1}>Incident details</h2><Button variant="secondary" onClick={onClose}>Close</Button></div>
    {error ? <><p className={s.error} role="alert">{error}</p><Button variant="secondary" onClick={() => setAttempt(n => n + 1)}>Retry detail</Button></>
      : !incident ? <p className={s.note} role="status">Loading incident…</p> : <>
        <section className={detail.section}><h3 className={detail.title}>{incident.title}</h3><div className={s.badges}><Status status={incident.status} />{incident.slaPriorityCode && <Chip tone="neutral">SLA {incident.slaPriorityCode}</Chip>}</div>
          {incident.description && <p>{incident.description}</p>}
          <dl className={s.facts}>
            <div><dt>Incident type</dt><dd>{incident.incidentTypeName ?? '—'}</dd></div><div><dt>Zone</dt><dd>{incident.zoneName}</dd></div>
            <div><dt>Created</dt><dd>{date(incident.createdAt)}</dd></div><div><dt>Resolve by</dt><dd>{date(incident.resolutionDeadlineAt)}</dd></div>
            <div><dt>Mitigated</dt><dd>{date(incident.mitigatedAt)}</dd></div><div><dt>Closed</dt><dd>{date(incident.closedAt)}</dd></div>
          </dl>{incident.statusReason && <p className={s.note}>{incident.statusReason}</p>}
        </section>
        <section className={detail.section}><div className={s.heading}><h3>Linked tasks</h3><span className={s.note}>{incident.tasks.length}</span></div>
          {incident.tasks.length ? <ul className={detail.tasks}>{incident.tasks.map(task => <li key={task.taskId}><Link to={`/manager/tasks/${encodeURIComponent(task.taskId)}`}
            state={{ managerTaskReturn: location.pathname + location.search }}>{task.title}</Link><Status status={task.status} />
            <span className={s.note}>{task.assigneeName ?? 'Unassigned'}{task.isMandatory ? ' · Mandatory' : ''}{task.isMitigation ? ' · Mitigation' : ''}</span>
          </li>)}</ul> : <p className={s.note}>No linked tasks.</p>}
        </section>
        {incident.staffReportId ? <StaffReport key={incident.staffReportId} reportId={incident.staffReportId} /> : <section className={detail.section}><h3>Staff report</h3><p className={s.note}>No linked staff report.</p></section>}
      </>}
  </aside>;
}

export default function ManagerIncidents() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [draft, setDraft] = useState<Filters>(emptyFilters);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [filterError, setFilterError] = useState('');
  const [page, setPage] = useState(1);
  const selected = searchParams.get('incidentId') || undefined;
  const setSelected = (id: string | undefined) => setSearchParams(previous => {
    const next = new URLSearchParams(previous);
    if (id) next.set('incidentId', id); else next.delete('incidentId');
    return next;
  }, { replace: true });
  const trigger = useRef<HTMLButtonElement | null>(null);
  const { data, error, checkedAt, refresh } = useTaskPolling(loadIncidents, false);
  const zones = useMemo(() => [...new Map((data ?? []).map(row => [row.zoneId, row.zoneName])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [data]);
  const visible = useMemo(() => (data ?? []).filter(row => {
    const day = localDay(row.createdAt);
    return (!filters.zone || row.zoneId === filters.zone) && (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to)
      && (filters.state === 'all' || (filters.state === 'ended' ? ended(row) : !ended(row)))
      && (!filters.search.trim() || `${row.title} ${row.incidentTypeName ?? ''} ${row.zoneName}`.toLowerCase().includes(filters.search.trim().toLowerCase()));
  }), [data, filters]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const close = useCallback(() => {
    setSearchParams(previous => { const next = new URLSearchParams(previous); next.delete('incidentId'); return next; }, { replace: true });
    trigger.current?.focus();
  }, [setSearchParams]);
  function apply(event: FormEvent) {
    event.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) { setFilterError('From date must not be later than To date.'); return; }
    setFilters(draft); setPage(1); setSelected(undefined); setFilterError('');
  }
  return <ManagerLayout title="Incidents"><div className={selected && !error ? s.withPanel : detail.workspace}>
    <div className={`${s.page} ${s.managerPage}`}>
      <div className={s.heading}><h2>Incident history</h2><Button variant="secondary" onClick={refresh}>Refresh incidents</Button></div>
      <Card><form onSubmit={apply} className={s.filters} aria-label="Incident filters">
        <label>Search<input type="search" placeholder="Title, type or zone" maxLength={200} value={draft.search} onChange={e => setDraft({ ...draft, search: e.target.value })} /></label>
        <label>Status<select value={draft.state} onChange={e => setDraft({ ...draft, state: e.target.value as IncidentState })}><option value="all">All statuses</option><option value="open">Open incidents</option><option value="ended">Closed or dismissed</option></select></label>
        <label className={s.zoneFilter}>Zone<select value={draft.zone} onChange={e => setDraft({ ...draft, zone: e.target.value })}><option value="">All zones</option>{zones.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label>From<input type="date" value={draft.from} onChange={e => setDraft({ ...draft, from: e.target.value })} /></label>
        <label>To<input type="date" value={draft.to} onChange={e => setDraft({ ...draft, to: e.target.value })} /></label>
        <Button type="submit">Apply filters</Button><Button variant="secondary" onClick={() => { setDraft(emptyFilters); setFilters(emptyFilters); setPage(1); setSelected(undefined); setFilterError(''); }}>Clear filters</Button>
      </form>{filterError && <p className={s.error} role="alert">{filterError}</p>}</Card>
      {error ? <Card><p className={s.error} role="alert">{error}</p><Button variant="secondary" onClick={refresh}>Retry incidents</Button></Card>
        : !data ? <p role="status" className={s.note}>Loading incidents…</p> : <Card>
          <div className={s.heading}><h3>{visible.length} matching incidents</h3>{checkedAt && <span className={s.note}>Updated {date(checkedAt.toISOString())}</span>}</div>
          {data.length >= 200 && <p className={s.note}>Filters apply to the 200 most recent incidents returned by the server.</p>}
          {!visible.length ? <p className={s.empty}>No incidents match these filters.</p> : <div className={s.tableWrap}><table className={s.table} aria-label="Incident history">
            <thead><tr><th scope="col">Incident</th><th scope="col">Zone</th><th scope="col">Status / SLA</th><th scope="col">Created</th><th scope="col">Closed</th><th scope="col">Mandatory tasks</th><th scope="col">Actions</th></tr></thead>
            <tbody>{visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE).map(row => <tr key={row.incidentId} className={selected === row.incidentId ? s.selectedRow : undefined}>
              <th scope="row">{row.title}<p className={s.note}>{row.incidentTypeName ?? '—'}</p></th><td>{row.zoneName}</td>
              <td><div className={s.badges}><Status status={row.status} />{row.slaPriorityCode && <Chip tone="neutral">{row.slaPriorityCode}</Chip>}</div></td>
              <td>{date(row.createdAt)}</td><td>{date(row.closedAt)}</td><td>{row.mandatoryTasks ? `${row.verifiedMandatoryTasks}/${row.mandatoryTasks} verified` : '—'}</td>
              <td><Button variant="secondary" aria-label={`View ${row.title}`} aria-expanded={selected === row.incidentId} onClick={event => { trigger.current = event.currentTarget; setSelected(row.incidentId); }}>View</Button></td>
            </tr>)}</tbody>
          </table></div>}
          <div className={s.pagination}><span className={s.note}>Page {currentPage} of {pages} · {visible.length} loaded matches</span><div><Button variant="secondary" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Previous</Button><Button variant="secondary" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>Next</Button></div></div>
        </Card>}
    </div>{selected && !error && <IncidentDetail key={selected} id={selected} onClose={close} />}
  </div></ManagerLayout>;
}
