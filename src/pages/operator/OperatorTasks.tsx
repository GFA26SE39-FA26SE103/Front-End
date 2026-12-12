import { displayStatus } from '../../displayStatus';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { DetailBack, DetailLink } from '../manager/DetailNavigation';
import { useHistoryScroll } from '../../components/useHistoryScroll';
import list from './OperationalEvents.module.css';
import { useBoard } from './BoardFilters';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { recommendationReturnPath } from './recommendationNavigation';
import { ApiError } from '../../api/client';
import { assignTask, createManualTask, getManualTaskOptions, getTask, listAssignableStaff, listTaskOffers, listTasks, taskStatuses, type AssignableStaff, type ManualTaskOptions, type OperationalTask, type TaskOffer, type TaskStatus } from '../../api/tasks';
import { loadSession } from '../../auth/session';
import { Dialog } from '../../components/Dialog';
import { OperatorLayout } from '../../components/OperatorLayout';
import { PageUpdatedAt } from '../../components/PageUpdatedAt';
import { Button, Card, CardHeader, Chip } from '../../components/ui';
import { TaskVerification } from './TaskVerification';
import { useTaskPolling } from './useTaskPolling';
import s from './OperatorTasks.module.css';

const labels: Record<TaskStatus, string> = { OFFERED: 'Offered', ACCEPTED: 'Accepted', IN_PROGRESS: 'In progress', SUBMITTED: 'Pending verification', VERIFIED: 'Verified', CANCELLED: 'Cancelled' };
const date = (value: string | null) => value ? new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short' }) : '—';
const source = (origin: string) => ({ OPERATIONAL_EVENT: 'Operational event', INCIDENT: 'Incident', STAFF_REPORT: 'Staff report', MANUAL: 'Manual' }[origin] ?? origin);
const problem = (error: unknown) => error instanceof Error ? error.message : 'The request could not be completed.';
const workload = (count: number) => count === 0 ? 'No active tasks' : `${count} active ${count === 1 ? 'task' : 'tasks'}`;
function TaskStatusChip({ task }: { task: OperationalTask }) {
  return <Chip tone={task.status === 'VERIFIED' ? 'success' : task.status === 'IN_PROGRESS' ? 'primary' : task.status === 'SUBMITTED' ? 'purple' : 'neutral'}>{labels[task.status] ?? displayStatus(task.status)}</Chip>;
}
function TaskStatusBadges({ task }: { task: OperationalTask }) {
  if (task.status === 'SUBMITTED' && task.verificationMode === 'AUTO') {
    return <Chip tone="primary">Awaiting auto verification</Chip>;
  }
  return <>
    <TaskStatusChip task={task} />
    {task.verificationMode && <Chip tone={task.verificationMode === 'AUTO' ? 'primary' : 'purple'}>{task.verificationMode} verification</Chip>}
  </>;
}
function Priority({ value }: { value: string }) { return <Chip tone={value === 'CRITICAL' ? 'danger' : value === 'HIGH' || value === 'WARNING' ? 'warning' : 'neutral'}>{displayStatus(value)}</Chip>; }
const endReason: Record<string, string> = {
  REJECTED_TWICE: 'Re-dispatched after 2 rejections',
  REJECTED_AFTER_REASSIGNMENT: 'Replacement rejected · Operator must assign',
};
function AssignmentFlags({ task }: { task: OperationalTask }) {
  return <>
    {!!task.rejectionCount && <Chip tone="danger">Rejected {task.rejectionCount}×</Chip>}
    {task.lastAssignmentEndReason && endReason[task.lastAssignmentEndReason] && <Chip tone="warning">{endReason[task.lastAssignmentEndReason]}</Chip>}
    {task.pendingManualStaffName && <Chip tone="neutral">Waiting for {task.pendingManualStaffName}</Chip>}
  </>;
}
const assignmentMethod = (task: OperationalTask) => task.assigneeUserId
  ? task.assignmentType === 'MANUAL' ? 'Operator request accepted by Staff' : 'Staff accepted offer'
  : task.pendingManualStaffName ? `Operator request sent · waiting for ${task.pendingManualStaffName} to accept` : 'Awaiting acceptance';
const offerTone = (offer: TaskOffer) => offer.status === 'ACCEPTED' ? 'success' : offer.status === 'PENDING' ? 'primary' : offer.status === 'DECLINED' ? 'warning' : 'neutral';

export default function OperatorTasks() {
  const scroll = useHistoryScroll<HTMLDivElement>();
  const [params] = useSearchParams();
  const requested = params.get('status') ?? '';
  const status = requested === 'ALL' || taskStatuses.some(value => value === requested) ? requested : '';
  const needsAssignment = params.get('needsAssignment') === 'true';
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<OperationalTask>();
  const canCreate = loadSession()?.user.role === 'OPERATOR';
  const load = useCallback((signal: AbortSignal) => listTasks({ status: status === 'ALL' ? taskStatuses.join(',') : status, needsAssignment }, signal), [status, needsAssignment]);
  const { data: tasks, error, checkedAt, refresh } = useTaskPolling(load);
  const board = useBoard(tasks, 'Task');
  return <OperatorLayout title="Tasks"  updatedAt={error ? undefined : checkedAt?.toISOString()}>
    <div ref={scroll} className={list.page}>
      <div className={s.heading}>
        <h2>Task history</h2>
        {canCreate && <Button onClick={() => { setCreated(undefined); setCreating(true); }}>Create task</Button>}
      </div>
      {canCreate && creating && <CreateTaskDialog onClose={() => setCreating(false)} onSaved={saved => {
        setCreating(false); setCreated(saved); refresh();
      }} />}
      {created && <p className={s.success} role="status">Task created: {created.title}.{' '}
        <DetailLink to={`/operator/tasks/${encodeURIComponent(created.taskId)}`}>View task</DetailLink></p>}
      <div className={s.stats}>
        {[['Total tasks', tasks?.length], ['Needs assignment', tasks?.filter(t => t.needsAssignment).length], ['In progress', tasks?.filter(t => t.status === 'IN_PROGRESS').length], ['Pending verification', tasks?.filter(t => t.status === 'SUBMITTED').length]].map(([label, count]) => <div className={s.stat} key={label}><span className={s.muted}>{label}</span><strong>{count ?? '—'}</strong></div>)}
      </div>
      {board.filters(<>
        <label>Status<select value={status} onChange={event => board.change({ status: event.target.value })}>
          <option value="">Active tasks</option><option value="ALL">All tasks</option>
          {taskStatuses.map(value => <option key={value} value={value}>{labels[value]}</option>)}
        </select></label>
        <label className={s.assignmentFilter}><input type="checkbox" checked={needsAssignment}
          onChange={event => board.change({ needsAssignment: event.target.checked ? 'true' : '' })} />Needs assignment only</label>
      </>)}
      <Card>
        {tasks && <div className={list.heading}><h3>{board.count} matching tasks</h3></div>}
        {error && <p className={s.error} role="alert">{error}{tasks ? ' Showing the last successful result; data may have changed.' : ''} <Button variant="secondary" onClick={refresh}>Retry tasks</Button></p>}
        {!tasks && !error && <p className={s.message} role="status">Loading tasks…</p>}
        {tasks && !board.count && <p className={s.message}>No tasks match these filters.</p>}
        {!!board.count && <div className={list.tableWrap}><table className={list.table}>
          <thead><tr><th>Task / source</th><th>Zone</th><th>Priority</th><th>Status</th><th>Assignee</th><th>Planned start</th><th>Actions</th></tr></thead>
          <tbody>{board.items.map(task => <tr key={task.taskId}>
            <td><strong>{task.title}</strong><p className={s.muted}>{source(task.origin)} · {task.sourceCode}</p>{task.eventClearedAt && <p className={s.muted}>Source event cleared</p>}</td>
            <td>{task.zoneName}<p className={s.muted}>{task.cameraCode ?? '—'}</p></td>
            <td><Priority value={task.priority} /></td>
            <td><TaskStatusChip task={task} /></td>
            <td>{task.needsAssignment ? <Chip tone="warning">Needs assignment</Chip> : task.assigneeName ?? 'Unassigned'}</td>
            <td>{date(task.plannedStartAt)}</td>
            <td><DetailLink to={`/operator/tasks/${encodeURIComponent(task.taskId)}`} aria-label={`View details for ${task.title}`}>View details</DetailLink></td>
          </tr>)}</tbody>
        </table></div>}
        {tasks && board.pager}
      </Card>
    </div>
  </OperatorLayout>;
}

function SlaPreview({ type }: { type: ManualTaskOptions['taskTypes'][number] }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, []);
  function deadline(seconds: number) {
    const duration = seconds % 3600 === 0 ? `${seconds / 3600} h` : seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`;
    return `${date(new Date(now + seconds * 1000).toISOString())} · ${duration}`;
  }
  return <section className={s.preview} aria-live="polite">
    <div className={s.heading}><strong>SLA preview</strong><Priority value={type.priorityCode} /></div>
    <dl className={s.kv}>
      <dt>Respond by</dt><dd>{deadline(type.responseTargetSec)}</dd>
      <dt>Resolve by</dt><dd>{deadline(type.resolutionTargetSec)}</dd>
    </dl>
    <p className={s.muted}>Estimated store time. Deadlines are set when the task is created.</p>
  </section>;
}

function newTaskId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // HTTP on a local network exposes getRandomValues but not randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return Array.from(bytes, (byte, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + byte.toString(16).padStart(2, '0')).join('');
}

function CreateTaskDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (task: OperationalTask) => void }) {
  const [options, setOptions] = useState<ManualTaskOptions>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [taskTypeCode, setTaskTypeCode] = useState('');
  const [instructions, setInstructions] = useState('');
  // Keep the same ID for this draft, including retries after a lost response.
  const [taskId] = useState(newTaskId);
  useEffect(() => {
    const controller = new AbortController();
    void getManualTaskOptions(controller.signal).then(data => {
      if (!controller.signal.aborted) setOptions(data);
    }).catch(cause => { if (!controller.signal.aborted) setError(problem(cause)); });
    return () => controller.abort();
  }, [retry]);
  const type = options?.taskTypes.find(item => item.code === taskTypeCode);
  const ready = !!title.trim() && !!zoneId && !!type && !busy;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    setBusy(true); setError('');
    try {
      onSaved(await createManualTask({ taskId, title: title.trim(), zoneId, taskTypeCode, instructions: instructions.trim() || null }));
    } catch (cause) {
      setBusy(false); setError(problem(cause));
    }
  }
  return <Dialog title="Create task" busy={busy} onClose={onClose}>
    <form className={s.form} onSubmit={event => void submit(event)}>
      <label>Title<input required maxLength={200} value={title} disabled={busy} onChange={e => setTitle(e.target.value)} /></label>
      {!options && !error && <p role="status" className={s.muted}>Loading zones and task types…</p>}
      <label>Zone<select required value={zoneId} disabled={busy || !options?.zones.length} onChange={e => setZoneId(e.target.value)}>
        <option value="">Select a zone</option>
        {options?.zones.map(zone => <option key={zone.zoneId} value={zone.zoneId}>{zone.floorName} · {zone.name}</option>)}
      </select></label>
      {options?.zones.length === 0 && <p className={s.info}>No active zones are available. Contact an administrator.</p>}
      <label>Task type<select required value={taskTypeCode} disabled={busy || !options?.taskTypes.length} onChange={e => setTaskTypeCode(e.target.value)}>
        <option value="">Select a task type</option>
        {options?.taskTypes.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
      </select></label>
      {options?.taskTypes.length === 0 && <p className={s.info}>No task types have a valid active SLA. Contact an administrator.</p>}
      {type && <SlaPreview type={type} />}
      <label>Instructions (optional)<textarea rows={3} maxLength={4000} value={instructions} disabled={busy} onChange={e => setInstructions(e.target.value)} /></label>
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.actions}>
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        {error && !options && <Button variant="secondary" onClick={() => { setError(''); setRetry(n => n + 1); }}>Retry</Button>}
        <Button type="submit" disabled={!ready}>{busy ? 'Creating…' : 'Create task'}</Button>
      </div>
    </form>
  </Dialog>;
}

export function OperatorTaskDetail() {
  const { taskId = '' } = useParams();
  return <TaskDetail key={taskId} taskId={taskId} />;
}

function TaskDetail({ taskId }: { taskId: string }) {
  const scroll = useHistoryScroll<HTMLDivElement>();
  const returnTo = recommendationReturnPath(useLocation().state);
  const [assigning, setAssigning] = useState(false);
  const [notice, setNotice] = useState('');
  const load = useCallback((signal: AbortSignal) => getTask(taskId, signal), [taskId]);
  const { data: task, error, refresh, checkedAt } = useTaskPolling(load, assigning);
  const canAssign = loadSession()?.user.role === 'OPERATOR';
  // null until the offers load; false when automatic dispatch never found anyone to offer the task to.
  const [ringOffersSent, setRingOffersSent] = useState<boolean | null>(null);
  return <OperatorLayout title="Task details" updatedAt={error ? undefined : checkedAt?.toISOString()}>
    <div ref={scroll} className={list.page}>
      <div><DetailBack fallback={returnTo ?? '/operator/tasks'} /></div>
      {notice && <p className={s.success} role="status">{notice}</p>}
      {error && <p className={s.error} role="alert">{error}{task ? ' Details may be stale; assignment is disabled until data is available.' : ''} <Button variant="secondary" onClick={refresh}>Retry task</Button></p>}
      {!task && !error && <p className={s.message} role="status">Loading task…</p>}
      <Card><div className={s.heading}><div><h2>{task?.title ?? 'Task unavailable'}</h2>{task && <p className={s.muted}>{task.zoneName} · {source(task.origin)} · {task.sourceCode}</p>}</div>
        {task && <div className={s.badges}><Priority value={task.priority} /><TaskStatusBadges task={task} />{task.needsAssignment && <Chip tone="warning">Needs assignment</Chip>}<AssignmentFlags task={task} /></div>}
      </div></Card>
      {task && <>
        {task.needsAssignment && <p className={s.error}>Operator exception: {task.lastAssignmentEndReason === 'REJECTED_AFTER_REASSIGNMENT'
          ? 'the replacement Staff member\'s work was rejected, so automatic dispatch stopped.'
          : ringOffersSent === false
            ? 'no eligible Staff member was checked in within the dispatch rings, so no offer was sent.'
            : 'every eligible Staff member in the dispatch rings declined or let the offer expire.'} Assign the task manually; it is assigned only after the Staff member accepts.</p>}
        {task.eventClearedAt && <p className={s.info}>The source event cleared at {date(task.eventClearedAt)}. Work already accepted remains with its assignee until the task workflow is completed.</p>}
        <div className={s.detail}><div className={s.stack}>
          <Card><CardHeader title="Work instructions" /><p className={s.instructions}>{task.instructions || 'No additional instructions.'}</p><dl className={s.kv}>
            <dt>Task ID</dt><dd>{taskId}</dd><dt>Origin</dt><dd>{source(task.origin)}</dd><dt>Source</dt><dd>{task.sourceCode}</dd><dt>Zone</dt><dd>{task.zoneName}</dd><dt>Camera</dt><dd>{task.cameraCode ?? '—'}</dd>
            {task.raisedFrom && <><dt>Priority changed</dt><dd>{displayStatus(task.raisedFrom)} → {displayStatus(task.priority)}</dd></>}
          </dl></Card>
          <Card><CardHeader title="Progress" /><ol className={s.timeline}>
            <li>Created · {date(task.createdAt)}</li><li>Assigned · {date(task.assignedAt)}</li><li>Accepted · {date(task.acceptedAt)}</li>
            {task.plannedStartAt && <li>Planned start · {date(task.plannedStartAt)}</li>}<li>Started · {date(task.startedAt)}</li><li>Submitted · {date(task.submittedAt)}</li>
          </ol></Card>
          <Card><CardHeader title="SLA snapshot" /><dl className={s.kv}>
            <dt>Priority</dt><dd>{task.slaPriorityCode ?? 'Unavailable'}</dd><dt>Policy version</dt><dd>{task.slaPolicyVersion ?? '—'}</dd>
            <dt>Respond by</dt><dd>{date(task.responseDeadlineAt ?? null)}</dd><dt>Resolve by</dt><dd>{date(task.resolutionDeadlineAt ?? null)}</dd>
          </dl>{!task.slaPolicyId && <p className={s.info}>No SLA policy available.</p>}</Card>
          <TaskVerification task={task} canReview={canAssign} onDecided={message => { setNotice(message); refresh(); }} />
        </div><div className={s.stack}><Card><CardHeader title="Assignment" />
          <dl className={s.kv}><dt>Staff</dt><dd>{task.assigneeName ?? 'Unassigned'}</dd><dt>Method</dt><dd>{assignmentMethod(task)}</dd><dt>Verification</dt><dd>{task.verificationMode ? `${task.verificationMode}${task.verificationMethod ? ` · ${task.verificationMethod.replaceAll('_', ' ').toLowerCase()}` : ''}` : '—'}</dd><dt>Updated</dt><dd>{date(task.updatedAt)}</dd></dl>
          {canAssign && ['OFFERED', 'ACCEPTED'].includes(task.status) ? <Button disabled={!!error} onClick={() => setAssigning(true)}>{task.assigneeUserId ? 'Reassign task' : 'Assign task'}</Button>
            : <p className={s.muted}>{!canAssign ? 'Assignment actions require an Operator account.' : 'Assignment is available for offered or accepted tasks before work starts.'}</p>}
        </Card><TaskOffers taskId={task.taskId} onLoaded={setRingOffersSent} /></div></div>
        {assigning && <AssignDialog key={task.taskId} task={task} onClose={() => setAssigning(false)} onConflict={refresh} onSaved={saved => {
          setAssigning(false);
          setNotice(saved.assigneeUserId ? `Task assigned to ${saved.assigneeName ?? 'Staff'}.` : `Assignment request sent to ${saved.pendingManualStaffName ?? 'the Staff member'}. The task is assigned only after they accept.`);
          refresh();
        }} />}
      </>}
    </div>
  </OperatorLayout>;
}

function TaskOffers({ taskId, onLoaded }: { taskId: string; onLoaded?: (ringOffersSent: boolean) => void }) {
  const load = useCallback((signal: AbortSignal) => listTaskOffers({ taskId }, signal), [taskId]);
  const { data: offers, error, checkedAt, refresh } = useTaskPolling(load);
  useEffect(() => { if (offers) onLoaded?.(offers.some(offer => offer.dispatchScope !== 'MANUAL')); }, [offers, onLoaded]);
  return <Card><CardHeader title="Dispatch offers"><PageUpdatedAt updatedAt={error ? undefined : checkedAt?.toISOString()} /></CardHeader>
    {error && <p className={s.error} role="alert">{error} <Button variant="secondary" onClick={refresh}>Retry offers</Button></p>}
    {!offers && !error && <p className={s.message} role="status">Loading offers…</p>}
    {offers?.length === 0 && <p className={s.message}>No Staff offers were sent for this Task.</p>}
    {!!offers?.length && <ol className={s.offerList}>{offers.map(offer => <li key={offer.offerId} className={s.offer}>
      <div className={s.offerTitle}><strong>{offer.staffName ?? offer.staffUserId}</strong><Chip tone={offerTone(offer)}>{displayStatus(offer.status)}</Chip></div>
      <p className={s.muted}>Wave {offer.waveNumber} · {offer.dispatchScope.replaceAll('_', ' ').toLowerCase()}</p>
      <dl className={s.offerFacts}><dt>Offered</dt><dd>{date(offer.createdAt)}</dd><dt>{offer.respondedAt ? 'Responded' : 'Expires'}</dt><dd>{date(offer.respondedAt ?? offer.expiresAt)}</dd></dl>
      {offer.closedReason && <p className={s.muted}>{offer.closedReason}</p>}
    </li>)}</ol>}
  </Card>;
}

function AssignDialog({ task, onClose, onSaved, onConflict }: { task: OperationalTask; onClose: () => void; onSaved: (task: OperationalTask) => void; onConflict: () => void }) {
  const [staff, setStaff] = useState<AssignableStaff[]>();
  const [userId, setUserId] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [conflict, setConflict] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void listAssignableStaff(task.taskId, controller.signal).then(rows => {
      if (!controller.signal.aborted) { setStaff(rows.filter(row => row.userId !== task.assigneeUserId)); setError(''); }
    }).catch(cause => { if (!controller.signal.aborted) setError(problem(cause)); });
    return () => controller.abort();
  }, [task.taskId, task.assigneeUserId, retry]);
  const chosen = staff?.find(row => row.userId === userId);
  const reasonRequired = !!task.assigneeUserId || chosen?.assignedToZone === false;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!chosen) return setError('Choose a Staff member.');
    if (reasonRequired && !reason.trim()) return setError('A reason is required for reassignment or assignment outside this Zone.');
    setBusy(true); setError('');
    try {
      onSaved(await assignTask(task.taskId, { staffUserId: userId, reason: reason.trim() || null, expectedUpdatedAt: task.updatedAt }));
    } catch (cause) {
      setError(problem(cause)); setBusy(false);
      if (cause instanceof ApiError && cause.code === 'TASK_CHANGED') {
        setConflict(true); onConflict();
      }
    }
  }
  return <Dialog title={task.assigneeUserId ? 'Reassign task' : 'Assign task'} busy={busy} onClose={onClose}>
    <form className={s.form} onSubmit={event => void save(event)}>
      <label>Staff member<select value={userId} disabled={busy || !staff || conflict} onChange={event => setUserId(event.target.value)}><option value="">{staff ? 'Choose Staff…' : 'Loading Staff…'}</option>
        {staff?.map(row => <option key={row.userId} value={row.userId}>{row.fullName} · {row.assignedToZone ? 'Assigned to this zone' : 'Assigned to another zone'} · {workload(row.activeTasks)}</option>)}</select></label>
      {staff?.length === 0 && <p className={s.info}>No eligible Staff available. Check shift, check-in and workload, then refresh candidates.</p>}
      {chosen && <p className={s.muted}>Shift ends {date(chosen.shiftEndsAt)}.{!chosen.assignedToZone && ' This Staff member is assigned outside the task Zone; record the reason.'}</p>}
      <label>Reason {reasonRequired ? '(required)' : '(optional)'}<textarea rows={3} maxLength={2000} value={reason} disabled={busy || conflict} onChange={event => setReason(event.target.value)} /></label>
      {error && <p className={s.error} role="alert">{error}</p>}
      {conflict && <p className={s.info}>Close this dialog to review the latest Task before assigning again.</p>}
      <div className={s.actions}><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        {!conflict && <Button variant="secondary" disabled={busy} onClick={() => { setStaff(undefined); setUserId(''); setRetry(n => n + 1); }}>Refresh candidates</Button>}
        <Button type="submit" disabled={busy || !chosen || conflict}>{busy ? 'Assigning…' : 'Confirm assignment'}</Button></div>
    </form>
  </Dialog>;
}
