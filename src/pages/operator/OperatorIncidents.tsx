import { displayStatus } from '../../displayStatus';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { IncidentSections } from '../manager/ManagerIncidents';
import { DetailBack, DetailLink } from '../manager/DetailNavigation';
import { useHistoryScroll } from '../../components/useHistoryScroll';
import { useBoard } from './BoardFilters';
import list from './OperationalEvents.module.css';
import detail from '../manager/ManagerIncidents.module.css';
import { AI_DETECTION, dismissIncident, getIncident, getIncidentEvidence, listIncidents, type IncidentRow, type IncidentState } from '../../api/incidents';
import { loadSession } from '../../auth/session';
import { Dialog } from '../../components/Dialog';
import { OperatorLayout } from '../../components/OperatorLayout';
import { Button, Card, Chip } from '../../components/ui';
import { useTaskPolling } from './useTaskPolling';
import s from './OperatorTasks.module.css';

/** L3: Incidents with mandatory-Task progress, mitigation and closure; Operator may dismiss with an audited reason (BR-19, BR-20). */
const date = (value: string | null) => value ? new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short' }) : '—';
const problem = (error: unknown) => error instanceof Error ? error.message : 'The request could not be completed.';
const statusTone = (row: IncidentRow) => row.status === 'CLOSED' ? 'success' : row.status === 'DISMISSED' ? 'neutral' : 'warning';

export default function OperatorIncidents() {
  const scroll = useHistoryScroll<HTMLDivElement>();
  const [params] = useSearchParams();
  const filter = params.get('state');
  const state: IncidentState = filter === 'ended' || filter === 'all' ? filter : 'open';
  const [target, setTarget] = useState<IncidentRow>();
  const [evidenceOf, setEvidenceOf] = useState<IncidentRow>();
  const [notice, setNotice] = useState('');
  const load = useCallback((signal: AbortSignal) => listIncidents(state, signal), [state]);
  const { data: incidents, error, checkedAt, refresh } = useTaskPolling(load, !!target || !!evidenceOf);
  const board = useBoard(incidents, 'Incident', true);
  const canDismiss = loadSession()?.user.role === 'OPERATOR';
  return <OperatorLayout title="Incidents" updatedAt={error ? undefined : checkedAt?.toISOString()}>
    <div ref={scroll} className={list.page}>
      <div className={list.heading}><h2>Incident history</h2></div>
      {notice && <p className={s.success} role="status">{notice}</p>}
      {board.filters(<label>Status<select value={state} onChange={event => board.change({ state: event.target.value })}>
        <option value="open">Open incidents</option><option value="ended">Closed or dismissed</option><option value="all">All incidents</option>
      </select></label>)}
      <Card>
        {incidents && <div className={list.heading}><h3>{board.count} matching incidents</h3></div>}
        {error && <p className={s.error} role="alert">{error} <Button variant="secondary" onClick={refresh}>Retry incidents</Button></p>}
        {!incidents && !error && <p className={s.message} role="status">Loading incidents…</p>}
        {incidents && !board.count && <p className={s.message}>No incidents match this filter.</p>}
        {!!board.count && <div className={list.tableWrap}><table className={list.table}>
          <thead><tr><th>Incident</th><th>Zone</th><th>Status / SLA</th><th>Mandatory tasks</th><th>Mitigated</th><th>Closed / due</th><th>Actions</th></tr></thead>
          <tbody>{board.items.map(row => <tr key={row.incidentId}>
            <td><strong>{row.title}</strong><p className={list.note}>{row.incidentTypeName}</p>
              {row.sourceType === AI_DETECTION && row.detection && <p className={s.muted}>
                <Chip tone="danger">AI detection</Chip>{' '}
                <Link className={s.taskLink} to={`/operator/cameras/${encodeURIComponent(row.detection.cameraId)}`}>{row.detection.cameraName || 'Camera'}</Link>
                {' '}· detected {date(row.detection.detectedAt)}{row.detection.endedAt ? ` · up at ${date(row.detection.endedAt)}` : ''}
                {row.detection.hasEvidence && <>{' '}<Button variant="secondary" onClick={() => setEvidenceOf(row)}>View evidence</Button></>}
              </p>}
              {row.tasks.length > 0 && <details className={s.linked}><summary>Linked tasks ({row.tasks.length})</summary><ul className={s.muted}>{row.tasks.map(task => <li key={task.taskId}><DetailLink to={`/operator/tasks/${encodeURIComponent(task.taskId)}`}>{task.title}</DetailLink>
                {' '}· {displayStatus(task.status)}{task.isMandatory ? ' · mandatory' : ''}{task.isMitigation ? ' · mitigation' : ''}{task.assigneeName ? ` · ${task.assigneeName}` : ''}</li>)}</ul></details>}</td>
            <td>{row.zoneName}</td>
            <td><Chip tone={statusTone(row)}>{displayStatus(row.status)}</Chip> {row.slaPriorityCode && <Chip tone="neutral">{row.slaPriorityCode}</Chip>}</td>
            <td>{row.mandatoryTasks === 0 ? '—' : `${row.verifiedMandatoryTasks}/${row.mandatoryTasks} verified`}</td>
            <td>{row.mitigatedAt ? <Chip tone="success">{date(row.mitigatedAt)}</Chip>
              : row.tasks.some(task => task.isMitigation) ? <span className={s.muted}>Not yet · after the mitigation task is verified</span>
                : <span className={s.muted}>No mitigation task</span>}</td>
            <td>{row.isOpen && row.resolutionDeadlineAt ? <>Resolve by {date(row.resolutionDeadlineAt)}</> : date(row.closedAt)}</td>
            <td><div className={s.rowActions}><DetailLink to={`/operator/incidents/${encodeURIComponent(row.incidentId)}`} aria-label={`View details for ${row.title}`}>View details</DetailLink>{row.isOpen && canDismiss && <Button variant="dangerGhost" onClick={() => setTarget(row)}>Dismiss</Button>}</div></td>
          </tr>)}</tbody>
        </table></div>}
        {incidents && board.pager}
      </Card>
      {evidenceOf && <EvidenceDialog incident={evidenceOf} onClose={() => setEvidenceOf(undefined)} />}
      {target && <DismissDialog incident={target} onClose={() => setTarget(undefined)} onDone={() => {
        setNotice(`Incident "${target.title}" dismissed. The reason is recorded in the audit log.`); setTarget(undefined); refresh();
      }} />}
    </div>
  </OperatorLayout>;
}

/** Frame the Fallen Person AI captured when the episode opened; the route needs the session token, so it loads as a blob. */
function EvidenceDialog({ incident, onClose }: { incident: IncidentRow; onClose: () => void }) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void getIncidentEvidence(incident.incidentId, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [incident.incidentId]);
  return <Dialog title="Detection evidence" busy={false} onClose={onClose}>
    <div className={s.form}>
      <p className={s.muted}>{incident.detection?.cameraName} · {incident.zoneName}{incident.detection ? ` · ${date(incident.detection.detectedAt)}` : ''}</p>
      {url ? <img className={s.evidenceFrame} src={url} alt="Fall detection frame" />
        : <p className={failed ? s.error : s.message} role={failed ? 'alert' : 'status'}>{failed ? 'Evidence unavailable.' : 'Loading evidence…'}</p>}
      <div className={s.actions}><Button variant="secondary" onClick={onClose}>Close</Button></div>
    </div>
  </Dialog>;
}

function DismissDialog({ incident, onClose, onDone }: { incident: IncidentRow; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!reason.trim()) return setError('A reason is required to dismiss an incident.');
    setBusy(true); setError('');
    try { await dismissIncident(incident.incidentId, reason.trim()); onDone(); }
    catch (cause) { setError(problem(cause)); setBusy(false); }
  }
  return <Dialog title="Dismiss incident" busy={busy} onClose={onClose}>
    <div className={s.form}>
      <p className={s.muted}>{incident.title} · {incident.zoneName}</p>
      <label>Reason (required)<textarea rows={3} maxLength={2000} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} /></label>
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.actions}><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button variant="dangerGhost" disabled={busy} onClick={() => void submit()}>{busy ? 'Dismissing…' : 'Dismiss incident'}</Button></div>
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
  const { data, error, checkedAt, refresh } = useTaskPolling(load, confirm);
  return <OperatorLayout title="Incident details" updatedAt={error ? undefined : checkedAt?.toISOString()}>
    <div ref={scroll} className={list.page}>
      <div className={list.heading}>
        <DetailBack fallback="/operator/incidents" />
        {data?.isOpen && !dismissed && !error && loadSession()?.user.role === 'OPERATOR' &&
          <Button variant="dangerGhost" onClick={() => setConfirm(true)}>Dismiss</Button>}
      </div>
      {error ? <p role="alert" className={s.error}>{error} <Button variant="secondary" onClick={refresh}>Retry detail</Button></p>
        : data ? <div className={`${detail.panel} ${s.incidentPanel}`}><div className={detail.grid} role="region" aria-label="Incident details">
          <IncidentSections incident={data} workspace="operator" />
        </div></div> : <p role="status">Loading incident…</p>}
      {dismissed && <p role="status" className={s.success}>Incident dismissed. The reason is recorded in the audit log.</p>}
      {confirm && data && <DismissDialog incident={data} onClose={() => setConfirm(false)} onDone={() => {
        setConfirm(false); setDismissed(true); refresh();
      }} />}
    </div>
  </OperatorLayout>;
}
