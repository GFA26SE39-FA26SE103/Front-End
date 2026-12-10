import { useCallback, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { listManagerTasks, taskStatuses, type ManagerTaskPage, type TaskStatus } from '../../api/tasks';
import { ManagerLayout } from '../../components/ManagerLayout';
import { Button, Card, Chip } from '../../components/ui';
import { useTaskPolling } from '../operator/useTaskPolling';
import { taskSlaLabel } from './taskSla';
import s from './ManagerTasks.module.css';

const labels: Record<TaskStatus, string> = { OFFERED: 'Awaiting acceptance', ACCEPTED: 'Accepted', IN_PROGRESS: 'In progress',
  SUBMITTED: 'Awaiting verification', VERIFIED: 'Verified', CANCELLED: 'Cancelled' };
const origins: Record<string, string> = { OPERATIONAL_EVENT: 'Event', INCIDENT: 'Incident', STAFF_REPORT: 'Staff report', MANUAL: 'Manual' };
const date = (value: string) => new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short' });

export default function ManagerTasks() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const status = params.get('status') || 'ACTIVE', zoneId = params.get('zoneId') || '', search = params.get('search') || '';
  const requestedPage = Number(params.get('page') || 1);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const load = useCallback(async (signal: AbortSignal) => {
    try { return await listManagerTasks({ status, zoneId, search, page }, signal); }
    catch (cause) { throw new Error(cause instanceof ApiError && cause.status === 403 ? 'You do not have access to tasks.'
      : cause instanceof ApiError && (cause.status === 400 || cause.status === 404 || cause.status === 422) ? 'These filters are unavailable. Reset filters and try again.'
        : 'Could not load tasks. Try refreshing.'); }
  }, [status, zoneId, search, page]);
  const { data, error, refresh } = useTaskPolling(load);
  const visible = error ? undefined : data;
  const changePage = (value: number) => { const next = new URLSearchParams(params); next.set('page', String(value)); setParams(next); };
  return <ManagerLayout title="Tasks" subtitle="Read-only"><div className={s.page}>
    <Card className={s.card}>
      <div className={s.toolbar}><h2>Tasks</h2><Button variant="secondary" onClick={refresh}>Refresh tasks</Button></div>
      <Filters key={location.search} status={status} zoneId={zoneId} search={search} zones={visible?.zones ?? []}
        onApply={next => setParams(next)} />
      {error && <p role="alert" className={s.error}>{error} <Button variant="secondary" onClick={() => setParams({})}>Reset filters</Button></p>}
      {!visible && !error && <p role="status" className={s.muted}>Loading tasks…</p>}
      {visible && <>
        <div className={s.toolbar}><span className={s.muted}>{visible.total} {visible.total === 1 ? 'task' : 'tasks'}</span>
          <span className={s.muted}>Updated {date(visible.asOf)} · Vietnam time</span></div>
        {visible.items.length === 0 ? <p className={s.empty}>No tasks match these filters.</p>
          : <div className={s.tableWrap}><table className={s.table} aria-label="Tasks">
            <thead><tr><th>Task</th><th>Zone</th><th>Priority</th><th>Status</th><th>Assignee</th><th>Resolution SLA</th></tr></thead>
            <tbody>{visible.items.map(({ task, verifiedAt }) => {
              const sla = taskSlaLabel(task.resolutionDeadlineAt, verifiedAt, visible.asOf, task.status);
              const priority = task.slaPriorityCode ?? task.priority;
              return <tr key={task.taskId}>
                <td><Link to={`/manager/tasks/${encodeURIComponent(task.taskId)}`} state={{ managerTaskReturn: location.pathname + location.search }}>{task.title}</Link>
                  <p className={s.muted}>{origins[task.origin] ?? task.origin} · {task.sourceCode}</p></td>
                <td>{task.zoneName}</td><td><Chip tone={priority === 'CRITICAL' ? 'danger' : priority === 'HIGH' ? 'warning' : 'neutral'}>{priority}</Chip></td>
                <td><Chip tone={task.status === 'VERIFIED' ? 'success' : task.status === 'SUBMITTED' ? 'purple' : 'neutral'}>{labels[task.status]}</Chip></td>
                <td>{task.assigneeName ?? 'Unassigned'}</td><td><Chip tone={sla.startsWith('Overdue') || sla === 'Completed late' ? 'danger' : sla === 'Met' ? 'success' : 'neutral'}>{sla}</Chip></td>
              </tr>;
            })}</tbody>
          </table></div>}
        <div className={s.toolbar}><span className={s.muted}>Page {visible.page} of {Math.max(1, Math.ceil(visible.total / visible.pageSize))}</span>
          <div className={s.actions}><Button variant="secondary" disabled={page <= 1} onClick={() => changePage(page - 1)}>Previous</Button>
            <Button variant="secondary" disabled={page * visible.pageSize >= visible.total} onClick={() => changePage(page + 1)}>Next</Button></div></div>
      </>}
    </Card>
  </div></ManagerLayout>;
}

function Filters({ status, zoneId, search, zones, onApply }: { status: string; zoneId: string; search: string;
  zones: ManagerTaskPage['zones']; onApply: (params: URLSearchParams) => void }) {
  const [draftStatus, setStatus] = useState(status), [draftZone, setZone] = useState(zoneId), [draftSearch, setSearch] = useState(search);
  function apply(event: FormEvent) {
    event.preventDefault();
    const next = new URLSearchParams();
    if (draftStatus !== 'ACTIVE') next.set('status', draftStatus);
    if (draftZone) next.set('zoneId', draftZone);
    if (draftSearch.trim()) next.set('search', draftSearch.trim());
    onApply(next);
  }
  return <form className={s.filters} onSubmit={apply} aria-label="Task filters">
    <label>Status<select value={draftStatus} onChange={event => setStatus(event.target.value)}><option value="ACTIVE">Active tasks</option>
      <option value="ALL">All tasks</option>{taskStatuses.map(value => <option key={value} value={value}>{labels[value]}</option>)}</select></label>
    <label>Zone<select value={draftZone} onChange={event => setZone(event.target.value)}><option value="">All zones</option>
      {draftZone && !zones.some(zone => zone.zoneId === draftZone) && <option value={draftZone}>Selected zone</option>}
      {zones.map(zone => <option key={zone.zoneId} value={zone.zoneId}>{zone.name}</option>)}</select></label>
    <label>Search tasks<input type="search" maxLength={200} placeholder="Task title" value={draftSearch} onChange={event => setSearch(event.target.value)} /></label>
    <Button type="submit">Apply filters</Button>
  </form>;
}
