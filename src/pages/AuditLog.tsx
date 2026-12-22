import { useEffect, useMemo, useState } from 'react';
import { ApiError } from '../api/client';
import { getAuditLogFacets, listAuditLogs, type AuditLogEntry, type AuditLogFacets, type AuditLogFilter, type AuditLogPage } from '../api/auditLogs';
import { AdminLayout } from '../components/AdminLayout';
import { Badge, Button, Overline, SearchBox, Select, StatCard } from '../components/ui';
import s from './Monitoring.module.css';

/** FE-12 §3.13.3: Admin inspection of the append-only audit log recorded by the backend. Nothing here edits or deletes entries. */
const PAGE_SIZE = 50;
const TIME_ZONE = 'Asia/Ho_Chi_Minh';
type Range = 'today' | '7d' | '30d' | 'all';
const ranges: { value: Range; label: string }[] = [
  { value: 'today', label: 'Today' }, { value: '7d', label: 'Last 7 days' }, { value: '30d', label: 'Last 30 days' }, { value: 'all', label: 'All time' },
];
const actionLabels: Record<string, string> = {
  DISMISS_INCIDENT: 'Incident dismissed', CLOSE_INCIDENT: 'Incident closed', MITIGATE_INCIDENT: 'Incident mitigated',
  UPDATE_RECOMMENDATION_SETTINGS: 'AI recommendation settings changed',
  CREATE_SLA_POLICY: 'SLA policy created', UPDATE_SLA_POLICY: 'SLA policy updated', UPDATE_SLA_ESCALATION: 'SLA escalation updated',
  UPDATE_SLA_ALERT_ACTION: 'SLA alert response updated', DELETE_SLA_ALERT_ACTION: 'SLA alert response removed',
  UPDATE_NOTIFICATION_SETTINGS: 'Notification settings changed', EXPORT_ANALYTICS_REPORT: 'Analytics report exported',
  RECOMMENDATION_DECISION: 'Recommendation decided',
};
const reasonLabels: Record<string, string> = { ALL_MANDATORY_TASKS_VERIFIED: 'Every mandatory task was verified', 'TT-12_MANUAL_VERIFIED': 'Mitigation task TT-12 verified' };
const resultTone = (result: string | null): 'success' | 'danger' | 'warning' | 'neutral' => result === 'SUCCESS' ? 'success' : result === 'FAILED' || result === 'DENIED' ? 'danger' : result ? 'warning' : 'neutral';
const actionLabel = (action: string) => actionLabels[action] ?? action.replaceAll('_', ' ').toLowerCase().replace(/^./, c => c.toUpperCase());
const day = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(date);
const time = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3,
});
const date = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, dateStyle: 'medium' });
const shortId = (id: string) => '#' + id.slice(0, 8).toUpperCase();
const words = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ').toLowerCase().replace(/^./, c => c.toUpperCase());
const actor = (e: AuditLogEntry) => e.userName || (e.action === 'LOGIN_FAILED' ? 'Unknown account' : e.userId ? 'User ' + shortId(e.userId) : 'System');
function rangeDates(range: Range, now = new Date()): Pick<AuditLogFilter, 'from' | 'to'> {
  if (range === 'all') return {};
  const days = range === 'today' ? 0 : range === '7d' ? 6 : 29;
  return { from: day(new Date(now.getTime() - days * 86_400_000)), to: day(now) };
}
function problem(reason: unknown) {
  if (reason instanceof ApiError && reason.status === 403) return 'Only an Administrator can inspect audit logs.';
  return reason instanceof Error ? reason.message : 'Audit logs could not be loaded.';
}
function parse(json: string | null): Record<string, unknown> | null {
  if (!json) return null;
  try { const value: unknown = JSON.parse(json); return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : { value }; }
  catch { return { value: json }; }
}
const decisions = new Map([
  ['AVAILABLE', 'Needs review'], ['DEFERRED', 'Review later'], ['DISMISSED', 'Not accepted'], ['ACCEPTED', 'Accepted'],
]);
function target(e: AuditLogEntry) {
  const snapshot = parse(e.newValuesJson);
  const name = typeof snapshot?.entityName === 'string' ? snapshot.entityName.trim() : '';
  const zone = typeof snapshot?.zoneName === 'string' ? snapshot.zoneName.trim() : '';
  const reference = e.entityId ? shortId(e.entityId) : '';
  return [name || (reference ? words(e.entityType) : ''), zone && !name.includes(zone) ? zone : '', reference].filter(Boolean).join(' · ');
}

function title(e: AuditLogEntry) {
  if (e.action === 'RECOMMENDATION_DECISION') {
    const decision = decisions.get(String(parse(e.newValuesJson)?.status));
    if (decision) return 'Recommendation · ' + decision;
  }
  if (e.action === 'EXPORT_ANALYTICS_REPORT' && e.resultStatus === 'FAILED') return 'Analytics export failed';
  return actionLabel(e.action);
}

function display(e: AuditLogEntry, field: string, value: unknown, actors: AuditLogFacets['actors']): string {
  if (field === 'zoneId' && value === null && e.action === 'EXPORT_ANALYTICS_REPORT') return 'All zones';
  if (value == null) return 'Not set';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return JSON.stringify(value);
  const raw = String(value);
  if (field === 'status') return (e.action === 'RECOMMENDATION_DECISION' && decisions.get(raw)) || words(raw);
  if (field === 'format') return raw.toUpperCase();
  if (/^\d{4}-\d\d-\d\d$/.test(raw) && Number.isFinite(Date.parse(raw))) return date.format(new Date(raw));
  if (/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(raw) && Number.isFinite(Date.parse(raw))) {
    return date.format(new Date(raw)) + ', ' + time.format(new Date(raw));
  }
  if (/userId$/i.test(field)) {
    const name = actors.find(a => a.userId === raw)?.fullName ?? (e.userId === raw ? e.userName : null);
    if (name) return name + ' (' + shortId(raw) + ')';
  }
  return raw;
}

function changes(e: AuditLogEntry, actors: AuditLogFacets['actors']) {
  const before = parse(e.oldValuesJson) ?? {}, after = parse(e.newValuesJson) ?? {};
  const labels = new Map([['reviewedByUserId', 'Reviewer'], ['zoneId', 'Zone'], ['push_enabled', 'Push notifications']]);
  return Array.from(new Set([...Object.keys(before), ...Object.keys(after)]))
    .filter(key => key !== 'entityName' && key !== 'zoneName')
    .filter(key => !(['zoneId', 'cameraId', 'taskId'].includes(key) && after[key.replace(/Id$/, 'Name')]))
    .filter(key => !(key === 'timeZone' && after[key] === TIME_ZONE && !Object.hasOwn(before, key)))
    .filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map(key => ({
      key, label: labels.get(key) ?? words(key).replace(/ id$/, ' ID'),
      from: Object.hasOwn(before, key) && before[key] != null ? display(e, key, before[key], actors) : null,
      to: Object.hasOwn(after, key) ? display(e, key, after[key], actors) : 'Not recorded',
    }));
}
function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}
const csv = (value: string) => `"${value.replace(/^(?=\s*[=+@-])/, "'").replace(/"/g, '""')}"`;

export default function AuditLog() {
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [userId, setUserId] = useState('all');
  const [action, setAction] = useState('all');
  const [entityType, setEntityType] = useState('all');
  const [result, setResult] = useState('all');
  const [range, setRange] = useState<Range>('7d');
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<AuditLogPage>();
  const [facets, setFacets] = useState<AuditLogFacets>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [facetsError, setFacetsError] = useState('');
  const [facetRetry,setFacetRetry]=useState(0);
  const [selectedId, setSelectedId] = useState<string>();

  const filter = useMemo<AuditLogFilter>(() => ({
    ...rangeDates(range), userId: userId === 'all' ? undefined : userId, action: action === 'all' ? undefined : action,
    entityType: entityType === 'all' ? undefined : entityType, result: result === 'all' ? undefined : result,
    search: appliedSearch.trim() || undefined, page, pageSize: PAGE_SIZE,
  }), [range, userId, action, entityType, result, appliedSearch, page]);

  useEffect(() => {
    const controller = new AbortController();
    setFacetsError('');
    void getAuditLogFacets(controller.signal).then(value => { if (!controller.signal.aborted) setFacets(value); }).catch(() => {if(!controller.signal.aborted)setFacetsError('Filter options could not be loaded. Audit results are still available.');});
    return () => controller.abort();
  }, [reload,facetRetry]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(''); setSelectedId(undefined);
    void listAuditLogs(filter, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setData(value); setError('');
    }).catch(cause => { if (!controller.signal.aborted) setError(problem(cause)); }).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return () => controller.abort();
  }, [filter, reload]);

  const items = useMemo(() => error || loading ? [] : data?.items ?? [], [data, error, loading]);
  const selected = items.find(item => item.auditLogId === selectedId) ?? items[0];
  const pages = data ? Math.max(1, Math.ceil(data.totalCount / data.pageSize)) : 1;
  const failed = items.filter(item => item.resultStatus && item.resultStatus !== 'SUCCESS').length;
  const choose = <T,>(set: (value: T) => void) => (value: T) => { set(value); setPage(1); };

  function exportCsv() {
    const header = 'time,action,entity_type,entity_id,target,actor,role,result,reason';
    const rows = items.map(e => [e.createdAt, e.action, e.entityType, e.entityId ?? '', target(e), actor(e), e.userRole ?? '', e.resultStatus ?? '', e.reason ?? ''].map(csv).join(','));
    download(`audit-logs-page-${data?.page ?? 1}.csv`, [header, ...rows].join('\n'), 'text/csv');
  }
  function clear() {
    setSearch(''); setAppliedSearch(''); setUserId('all'); setAction('all'); setEntityType('all'); setResult('all'); setRange('7d'); setPage(1);
  }

  return (
    <AdminLayout title="Audit logs"
      actions={!!selected && <details className={s.exportMenu}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.currentTarget.open = false;
            event.currentTarget.querySelector('summary')?.focus();
          }
        }}>
        <summary>Export</summary>
        <div onClick={event => { event.currentTarget.closest('details')!.open = false; }}>
          <button onClick={exportCsv}>Current page (CSV)</button>
          <button onClick={() => download(`audit-${selected.auditLogId}.json`, JSON.stringify(selected, null, 2), 'application/json')}>Selected event (JSON)</button>
        </div>
      </details>}>
      <div className={`${s.page} ${s.auditPage}`}>
        <div className={s.stats}>
          <StatCard label="EVENTS IN RANGE" value={data && !error && !loading ? data.totalCount.toLocaleString('en-GB') : '—'} note={ranges.find(r => r.value === range)?.label ?? ''} tone="primary" />
          <StatCard label="NOT SUCCESSFUL" value={data && !error && !loading ? String(failed) : '—'} note="On this page" tone="danger" />
          <StatCard label="ACTION TYPES" value={facets ? String(facets.actions.length) : '—'} note="Recorded so far" tone="warning" />
          <StatCard label="ACTORS" value={facets ? String(facets.actors.length) : '—'} note="Users with recorded actions" tone="success" />
        </div>

        <form className={s.filters} onSubmit={event => { event.preventDefault(); setAppliedSearch(search); setPage(1); }}>
          <SearchBox value={search} onChange={setSearch} placeholder="Search action, entity, reason or user" width={300} height={34} />
          <Button type="submit" disabled={loading}>Search</Button>
          <div style={{ width: 170 }}><Select ariaLabel="Actor" value={userId} onChange={choose(setUserId)} chevron="chevron-down-small" chevronSize={13} height={34}
            options={[{ value: 'all', label: 'All actors' }, ...(facets?.actors ?? []).map(a => ({ value: a.userId, label: `${a.fullName}${a.role ? ` · ${a.role}` : ''}` }))]} /></div>
          <div style={{ width: 200 }}><Select ariaLabel="Action" value={action} onChange={choose(setAction)} chevron="chevron-down-small" chevronSize={13} height={34}
            options={[{ value: 'all', label: 'All actions' }, ...(facets?.actions ?? []).map(a => ({ value: a, label: `${actionLabel(a)} · ${a}` }))]} /></div>
          <div style={{ width: 160 }}><Select ariaLabel="Entity type" value={entityType} onChange={choose(setEntityType)} chevron="chevron-down-small" chevronSize={13} height={34}
            options={[{ value: 'all', label: 'All entities' }, ...(facets?.entityTypes ?? []).map(t => ({ value: t, label: words(t) }))]} /></div>
          <div style={{ width: 130 }}><Select ariaLabel="Result" value={result} onChange={choose(setResult)} chevron="chevron-down-small" chevronSize={13} height={34}
            options={[{ value: 'all', label: 'All results' }, ...(facets?.results ?? []).map(r => ({ value: r, label: r }))]} /></div>
          <div style={{ width: 140 }}><Select ariaLabel="Period" value={range} onChange={choose(setRange)} chevron="chevron-down-small" chevronSize={13} height={34} options={ranges} /></div>
          <Button variant="secondary" onClick={clear} style={{ height: 36, color: 'var(--color-text-muted)', width: 110 }}>Clear filters</Button>
        </form>

        {search.trim() !== appliedSearch.trim() && <p role="status">Search text not applied. Press Search or Enter.</p>}
        {facetsError && <p role="alert">{facetsError} <Button variant="secondary" onClick={()=>setFacetRetry(n=>n+1)}>Retry filters</Button></p>}
        {loading && <p role="status">Updating results…</p>}
        {error && <p className={s.empty} role="alert">{error} <Button variant="secondary" onClick={() => setReload(n => n + 1)}>Retry</Button></p>}
        <div className={s.split}>
          <div className={s.box} style={{ flex: 1, minWidth: 0, overflow: 'auto' }}>
            <div className={s.headRow}><Overline>AUDIT EVENTS</Overline>
              <span>{data && !error && !loading ? `Page ${data.page} of ${pages} · ${data.totalCount.toLocaleString('en-GB')} events` : loading ? 'Loading…' : 'Results unavailable'}</span></div>
            <div className={s.divider} />
            <div className={s.list} role="table" aria-label="Audit events" aria-busy={loading}>
              {items.map(e => {
                const subject = target(e);
                return (
                <button key={e.auditLogId} role="row" className={`${s.auditRow} ${e.auditLogId === selected?.auditLogId ? s.auditSelected : ''}`} onClick={() => setSelectedId(e.auditLogId)}>
                  <span className={s.time}>{date.format(new Date(e.createdAt))}<br />{time.format(new Date(e.createdAt))}</span>
                  <span><p className={s.evTitle}>{title(e)}</p><code className={s.evSub}>{e.action}</code>{subject && <p className={s.evSub}>{subject}</p>}</span>
                  <span className={s.actor}>{actor(e)}{e.userRole && <p className={s.evSub}>{words(e.userRole)}</p>}</span>
                  <Badge tone={resultTone(e.resultStatus)} width={84}>{e.resultStatus ?? '—'}</Badge>
                </button>
                );
              })}
              {data && !error && !loading && items.length === 0 && <p className={s.empty}>No audit events match these filters.</p>}
            </div>
            {data && !error && !loading && pages > 1 && <div className={s.headRow}>
              <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</Button>
              <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</Button>
            </div>}
          </div>
          {selected && <Details key={selected.auditLogId} e={selected} actors={facets?.actors ?? []} />}
        </div>
      </div>
    </AdminLayout>
  );
}

function Details({ e, actors }: { e: AuditLogEntry; actors: AuditLogFacets['actors'] }) {
  const rows = changes(e, actors);
  const when = new Date(e.createdAt);
  return (
    <div className={`${s.box} ${s.details}`} aria-label="Event details">
      <div className={s.headRow}><Overline>EVENT DETAILS</Overline><Badge tone={resultTone(e.resultStatus)} width={76}>{e.resultStatus ?? '—'}</Badge></div>
      <h2>{title(e)}</h2>
      <p>{date.format(when)}, {time.format(when)}</p>
      <div className={s.kv}><p>{e.action === 'LOGIN_FAILED' ? 'ACCOUNT' : 'ACTOR'}</p>
        <p>{[actor(e), e.userRole && words(e.userRole), e.userEmail].filter(Boolean).join(' · ')}</p>
      </div>
      {target(e) && <p>{target(e)}</p>}
      {e.reason && <div className={s.kv}><p>REASON</p><p>{reasonLabels[e.reason] ?? e.reason}</p></div>}
      {rows.length > 0 && <dl className={s.change}>
        {rows.map(row => <div key={row.key}>
          <dt>{row.label}</dt>
          <dd>{row.from && <><span>{row.from}</span> → </>}<strong>{row.to}</strong></dd>
        </div>)}
      </dl>}
      <details className={s.technical}>
        <summary>Technical details</summary>
        <p>Action code · {e.action}</p>
        <p>Entity · {e.entityType} {e.entityId}</p>
        {e.userId && <p>User ID · {e.userId}</p>}
        {e.ipAddress && <p>IP address · {e.ipAddress}</p>}
        <p>Audit ID · {e.auditLogId} <CopyAuditValue label="Copy Audit ID" value={e.auditLogId}/></p>
        {e.entityId && <CopyAuditValue label="Copy Entity ID" value={e.entityId}/>}
        {e.userId && <CopyAuditValue label="Copy User ID" value={e.userId}/>}
        <p>Recorded timestamp · {e.createdAt}</p>
        <details><summary>Raw before JSON</summary>{e.oldValuesJson !== null && <CopyAuditValue label="Copy raw before JSON" value={e.oldValuesJson}/>}<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:280,overflow:'auto'}}>{e.oldValuesJson ?? 'Not recorded'}</pre></details>
        <details><summary>Raw after JSON</summary>{e.newValuesJson !== null && <CopyAuditValue label="Copy raw after JSON" value={e.newValuesJson}/>}<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:280,overflow:'auto'}}>{e.newValuesJson ?? 'Not recorded'}</pre></details>
      </details>
    </div>
  );
}

function CopyAuditValue({label,value}:{label:string;value:string}) {
  const [notice,setNotice]=useState('');
  async function copy(){try{if(!navigator.clipboard?.writeText)throw new Error('Clipboard unavailable');await navigator.clipboard.writeText(value);setNotice('Copied');}catch{setNotice('Could not copy. Select the value and copy manually.');}}
  return <><Button variant="secondary" aria-label={label} onClick={()=>void copy()}>{label}</Button><span aria-live="polite">{notice}</span></>;
}
