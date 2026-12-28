import { displayStatus } from '../../displayStatus';
import { useCallback, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { IncidentSections } from '../manager/ManagerIncidents';
import { DetailBack, DetailLink } from '../manager/DetailNavigation';
import { useHistoryScroll } from '../../components/useHistoryScroll';
import { useBoard } from './BoardFilters';
import list from './OperationalEvents.module.css';
import detail from '../manager/ManagerIncidents.module.css';
import { dismissIncident, getIncident, listIncidents, type IncidentRow, type IncidentState } from '../../api/incidents';
import { loadSession } from '../../auth/session';
import { Dialog } from '../../components/Dialog';
import { OperatorLayout } from '../../components/OperatorLayout';
import { Button, Card, Chip } from '../../components/ui';
import { useTaskPolling } from './useTaskPolling';
import s from './OperatorTasks.module.css';

/** L3: Incident history; Operator may dismiss with an audited reason (BR-19, BR-20). */
const date = (value: string | null) => value ? new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short' }) : '—';
const problem = (error: unknown) => error instanceof Error ? error.message : 'The request could not be completed.';
const statusTone = (row: IncidentRow) => row.status === 'CLOSED' ? 'success' : row.status === 'DISMISSED' ? 'neutral' : 'warning';

export default function OperatorIncidents() {
  const scroll = useHistoryScroll<HTMLDivElement>();
  const [params, setParams] = useSearchParams();
  const filter = params.get('state');
  const state: IncidentState = filter === 'ended' || filter === 'all' ? filter : 'open';
  const load = useCallback((signal: AbortSignal) => listIncidents(state, signal), [state]);
  const { data: incidents, error, refresh } = useTaskPolling(load, false, 'incidents');
  const camera = params.get('camera');
  const board = useBoard(camera ? incidents?.filter(incident => incident.detection?.cameraId === camera) : incidents, 'Incident', true);
  return <OperatorLayout title="Incidents">
    <div ref={scroll} className={list.page}>
      {camera && <p>Incidents from {incidents?.find(incident => incident.detection?.cameraId === camera)?.detection?.cameraName || 'the selected camera'}. <Button variant="secondary" onClick={() => setParams(current => { const next = new URLSearchParams(current); next.delete('camera'); next.delete('page'); return next; })}>Show all cameras</Button></p>}
      {board.filters(<label>Status<select name="state" defaultValue={state}>
        <option value="open">Open incidents</option><option value="ended">Closed or dismissed</option><option value="all">All incidents</option>
      </select></label>)}
      <Card>
        {incidents && <div className={list.heading}><h3>{board.count} matching incidents</h3></div>}
        {error && <p className={s.error} role="alert">{error}{incidents ? ' Showing the last successful result; it may be out of date.' : ''} <Button variant="secondary" onClick={refresh}>Retry incidents</Button></p>}
        {!incidents && !error && <p className={s.message} role="status">Loading incidents…</p>}
        {incidents && !board.count && <p className={s.message}>No incidents match this filter.</p>}
        {!!board.count && <div className={list.tableWrap}><table className={list.table}>
          <thead><tr><th>Incident</th><th>Zone</th><th>Status</th><th>Priority</th><th>Resolve by / Ended at</th><th>Actions</th></tr></thead>
          <tbody>{board.items.map(row => <tr key={row.incidentId}>
            <td><strong>{row.title}</strong></td>
            <td>{row.zoneName}</td>
            <td><Chip tone={statusTone(row)}>{displayStatus(row.status)}</Chip></td>
            <td>{row.slaPriorityCode ? <Chip tone="neutral">{row.slaPriorityCode}</Chip> : '—'}</td>
            <td>{row.isOpen && row.resolutionDeadlineAt ? <>Resolve by {date(row.resolutionDeadlineAt)}</> : row.closedAt ? <>{row.status === 'DISMISSED' ? 'Dismissed at' : 'Closed at'} {date(row.closedAt)}</> : '—'}</td>
            <td><div className={s.rowActions}><DetailLink to={`/operator/incidents/${encodeURIComponent(row.incidentId)}`} aria-label={`View details for ${row.title}`}>View details</DetailLink></div></td>
          </tr>)}</tbody>
        </table></div>}
        {incidents && board.pager}
      </Card>

    </div>
  </OperatorLayout>;
}

function DismissDialog({ incident, onClose, onDone, onStale }: { incident: IncidentRow; onClose: () => void; onDone: () => void; onStale: () => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  async function submit() {
    if (busy || blocked) return;
    if (!reason.trim()) return setError('A reason is required to dismiss an incident.');
    setBusy(true); setError('');
    try {
      const latest = await getIncident(incident.incidentId);
      if (!latest.isOpen || latest.updatedAt !== incident.updatedAt) {
        setBlocked(true); setBusy(false); onStale();
        setError('Incident changed. Close this dialog and review the latest details before dismissing.');
        return;
      }
      await dismissIncident(incident.incidentId, reason.trim()); onDone();
    }
    catch (cause) { setError(problem(cause)); setBusy(false); }
  }
  return <Dialog title="Dismiss incident" busy={busy} onClose={onClose}>
    <div className={s.form}>
      <p className={s.muted}>{incident.title} · {incident.zoneName}</p>
      <p className={s.info}>Dismiss only if this incident is invalid, duplicated or a false alarm. Unfinished linked tasks will be cancelled and pending offers withdrawn. Verified tasks and audit history are kept.</p>
      <label>Reason (required)<textarea rows={3} maxLength={2000} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} /></label>
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.actions}><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button variant="dangerGhost" disabled={busy || blocked} onClick={() => void submit()}>{busy ? 'Dismissing…' : 'Dismiss incident'}</Button></div>
    </div>
  </Dialog>;
}

export function OperatorIncidentDetail() {
  const { incidentId = '' } = useParams();
  return <IncidentPage key={incidentId} id={incidentId} />;
}

function IncidentPage({ id }: { id: string }) {
  const scroll = useHistoryScroll<HTMLDivElement>();
  const [confirm, setConfirm] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const load = useCallback((signal: AbortSignal) => getIncident(id, signal), [id]);
  const { data, error, checkedAt, refresh } = useTaskPolling(load, confirm, 'incidents');
  return <OperatorLayout title="Incident details" updatedAt={error ? undefined : checkedAt?.toISOString()}>
    <div ref={scroll} className={list.page}>
      <div className={list.heading}>
        <DetailBack fallback="/operator/incidents" />
        {data?.isOpen && !dismissed && loadSession()?.user.role === 'OPERATOR' &&
          <Button variant="dangerGhost" disabled={!!error} onClick={() => setConfirm(true)}>Dismiss</Button>}
      </div>
      {error && <p role="alert" className={s.error}>{error}{data ? ' Showing the last successful result; dismissal is disabled until refreshed.' : ''} <Button variant="secondary" onClick={refresh}>Retry detail</Button></p>}
      {data && <div className={`${detail.panel} ${s.incidentPanel}`}><div className={`${detail.grid} ${s.incidentDetail}`} role="region" aria-label="Incident details">
        <IncidentSections incident={data} workspace="operator" />
      </div></div>}
      {!data && !error && <p role="status">Loading incident…</p>}
      {dismissed && <p role="status" className={s.success}>Incident dismissed. The reason is recorded in the audit log.</p>}
      {confirm && data && <DismissDialog incident={data} onStale={refresh} onClose={() => setConfirm(false)} onDone={() => {
        setConfirm(false); setDismissed(true); refresh();
      }} />}
    </div>
  </OperatorLayout>;
}
