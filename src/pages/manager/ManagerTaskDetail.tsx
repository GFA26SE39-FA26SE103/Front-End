import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { getEvidenceImage, getManagerTask, getTaskEvidence, type ManagerTaskView, type OperationalTask } from '../../api/tasks';
import { ManagerLayout } from '../../components/ManagerLayout';
import { Dialog } from '../../components/Dialog';
import { Button, Card, Chip } from '../../components/ui';
import { TaskSubmissionSummary } from '../operator/TaskVerification';
import { useTaskPolling } from '../operator/useTaskPolling';
import s from './ManagerTaskDetail.module.css';
import { taskSlaLabel } from './taskSla';

const date = (value?: string | null) => value ? new Date(value).toLocaleString('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short',
}) : '—';
const labels: Record<string, string> = { OFFERED: 'Awaiting acceptance', ACCEPTED: 'Accepted', IN_PROGRESS: 'In progress',
  SUBMITTED: 'Awaiting verification', VERIFIED: 'Verified', CANCELLED: 'Cancelled' };
const origin: Record<string, string> = { OPERATIONAL_EVENT: 'Event', INCIDENT: 'Incident', STAFF_REPORT: 'Staff report', MANUAL: 'Manual' };
const text = (value: string) => value.replaceAll('_', ' ').toLowerCase();
const problem = (cause: unknown) => cause instanceof ApiError && cause.status === 404 ? 'Task not found or no longer available.'
  : cause instanceof ApiError && cause.status === 403 ? 'You do not have access to this task.'
  : 'Could not load task details. Check your connection and try again.';

function DetectionImage({ imageUrl, label }: { imageUrl: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController(); let objectUrl = '';
    void getEvidenceImage(imageUrl, controller.signal).then(blob => {
      if (!controller.signal.aborted) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); }
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [open, imageUrl]);
  return <><Button variant="secondary" onClick={() => { setUrl(''); setError(false); setOpen(true); }}>{label}</Button>
    {open && <Dialog title={label} busy={false} onClose={() => setOpen(false)}>{error ? <p role="alert">Image unavailable. Close and try again.</p>
      : url ? <img className={s.image} src={url} alt={label} /> : <p role="status">Loading image…</p>}</Dialog>}</>;
}

function CompletionEvidence({ task }: { task: OperationalTask }) {
  const load = useCallback((signal: AbortSignal) => getTaskEvidence(task.taskId, signal), [task.taskId]);
  const { data, error, refresh } = useTaskPolling(load);
  return <Card className={s.card}><div className={s.toolbar}><h3>Completion evidence</h3><Button variant="secondary" onClick={refresh}>Refresh evidence</Button></div>
    {error ? <p role="alert">Completion evidence unavailable. Try refreshing.</p> : !data ? <p role="status">Loading submissions…</p>
      : !data.submissions.length ? <p className={s.muted}>No completion submission yet.</p>
        : data.submissions.map(submission => <TaskSubmissionSummary key={submission.submissionId} submission={submission} />)}
  </Card>;
}

export default function ManagerTaskDetail() {
  const { taskId = '' } = useParams();
  return <TaskDetail key={taskId} taskId={taskId} />;
}

function TaskDetail({ taskId }: { taskId: string }) {
  const location = useLocation();
  const requested = (location.state as { managerTaskReturn?: unknown } | null)?.managerTaskReturn;
  const back = typeof requested === 'string' && /^\/manager\/(notifications|incidents|tasks|events\/[^/?#]+)(\?[^#]*)?$/.test(requested)
    ? requested : '/manager/tasks';
  const load = useCallback(async (signal: AbortSignal) => {
    try { return await getManagerTask(taskId, signal); } catch (cause) { throw new Error(problem(cause)); }
  }, [taskId]);
  const { data, error, refresh } = useTaskPolling(load);
  const visible = error ? undefined : data;
  return <ManagerLayout title="Task detail" subtitle="Manager · Read-only"><div className={s.page}>
    <div className={s.toolbar}><Link to={back}>← Back to {back.includes('/events/') ? 'event' : back.includes('/incidents') ? 'incident' : back.includes('/tasks') ? 'tasks' : 'notifications'}</Link>
      <Button variant="secondary" onClick={refresh}>Refresh task</Button></div>
    {error && <p className={s.error} role="alert">{error}</p>}
    {!visible && !error && <p role="status">Loading task…</p>}
    {visible && <TaskSummary detail={visible} />}
  </div></ManagerLayout>;
}

function TaskSummary({ detail }: { detail: ManagerTaskView }) {
  const task = detail.task;
  const response = taskSlaLabel(task.responseDeadlineAt, task.acceptedAt, detail.asOf, task.status);
  const resolution = taskSlaLabel(task.resolutionDeadlineAt, detail.verifiedAt, detail.asOf, task.status);
  const explanation = task.status === 'OFFERED' ? 'No Staff member has accepted this task yet.'
    : task.status === 'SUBMITTED' ? task.verificationMode === 'AUTO' ? 'Waiting for automatic verification.' : 'Waiting for Operator verification.'
      : task.status === 'ACCEPTED' ? 'Accepted; work has not started yet.' : task.status === 'IN_PROGRESS' ? 'Staff is working on this task.' : null;
  return <>
    <Card className={s.card}><div className={s.toolbar}><h2>{task.title}</h2><div className={s.badges}>
      <Chip tone={task.priority === 'CRITICAL' ? 'danger' : 'neutral'}>{task.slaPriorityCode ?? task.priority}</Chip>
      <Chip tone={task.status === 'VERIFIED' ? 'success' : 'primary'}>{labels[task.status] ?? task.status}</Chip><Chip tone="neutral">Read-only</Chip>
    </div></div><p className={s.muted}>{task.zoneName} · {origin[task.origin] ?? task.origin} · {task.sourceCode}</p>
      {explanation && <p>{explanation}</p>}
      {(response.startsWith('Overdue') || resolution.startsWith('Overdue')) && <p className={s.notice}>SLA overdue. Ask the Operator to review progress and coordinate the next action.</p>}
    </Card>
    <div className={s.columns}><div className={s.stack}>
      <Card className={s.card}><h3>Task information</h3><dl className={s.facts}>
        <div><dt>Assignee</dt><dd>{task.assigneeName ?? 'Unassigned'}</dd></div>
        <div><dt>Zone</dt><dd>{task.zoneName}</dd></div><div><dt>Verification</dt><dd>{task.verificationMode === 'AUTO' ? 'Automatic' : task.verificationMode === 'MANUAL' ? 'Operator review' : 'Not available'}</dd></div>
        <div><dt>Planned start</dt><dd>{date(task.plannedStartAt)}</dd></div>
      </dl>{task.pendingManualStaffName && <p className={s.muted}>Awaiting acceptance from {task.pendingManualStaffName}.</p>}
        {task.instructions && <p className={s.instructions}>{task.instructions}</p>}
        <div className={s.badges}>{detail.eventId && <Link to={`/manager/events/${encodeURIComponent(detail.eventId)}`}>View source event</Link>}
          {detail.incidentId && <Link to={`/manager/incidents?incidentId=${encodeURIComponent(detail.incidentId)}`}>View source incident</Link>}</div>
      </Card>
      {!!task.detectionEvidence?.length && <Card className={s.card}><h3>Detection evidence</h3><div className={s.badges}>
        {task.detectionEvidence.map(frame => <DetectionImage key={frame.priority} imageUrl={frame.imageUrl} label={`View ${text(frame.priority)} image`} />)}
      </div></Card>}
      <CompletionEvidence task={task} />
      <Card className={s.card}><h3>Assignment history</h3>{detail.assignmentHistory.length ? <div className={s.tableWrap}><table className={s.table}>
        <thead><tr><th>Staff</th><th>Assigned</th><th>Response</th><th>Ended</th><th>Status / reason</th></tr></thead>
        <tbody>{detail.assignmentHistory.map(row => <tr key={row.assignmentId}><td>{row.staffName ?? 'Staff unavailable'}</td>
          <td>{date(row.assignedAt)}</td><td>{date(row.respondedAt)}</td><td>{date(row.endedAt)}</td>
          <td>{text(row.status)}{row.reason && <p className={s.muted}>{/^[A-Z_]+$/.test(row.reason) ? text(row.reason) : row.reason}</p>}</td></tr>)}</tbody>
      </table></div> : <p className={s.muted}>No assignment history.</p>}</Card>
    </div><aside className={s.stack}>
      <Card className={s.card}><h3>SLA · Vietnam time</h3><SlaDeadline title="Response" deadline={task.responseDeadlineAt} label={response} />
        <SlaDeadline title="Resolution" deadline={task.resolutionDeadlineAt} label={resolution} />
        <p className={s.muted}>Response ends at first acceptance. Resolution ends when verified.</p>
        <p className={s.muted}>As of {date(detail.asOf)}</p>
      </Card>
      <Card className={s.card}><h3>Timeline · Vietnam time</h3><dl className={s.timeline}>
        {([['Created', task.createdAt], ['Assigned', task.assignedAt], ['Accepted', task.acceptedAt], ['Started', task.startedAt],
          ['Submitted', task.submittedAt], ['Verified', detail.verifiedAt], ['Last updated', task.updatedAt]] as const)
          .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{date(value)}</dd></div>)}
      </dl></Card>
    </aside></div>
  </>;
}

function SlaDeadline({ title, deadline, label }: { title: string; deadline?: string | null; label: string }) {
  return <section className={s.deadline}><div className={s.toolbar}><strong>{title}</strong>
    <Chip tone={label.startsWith('Overdue') || label === 'Completed late' ? 'danger' : label === 'Met' ? 'success' : 'neutral'}>{label}</Chip></div>
    <p>{date(deadline)}</p></section>;
}
