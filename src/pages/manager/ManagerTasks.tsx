import { useCallback, useState } from 'react';
import { DetailLink } from './DetailNavigation';
import { FilterSearch } from './FilterSearch';
import list from '../operator/OperationalEvents.module.css';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { listManagerTasks, taskStatuses, type ManagerTaskPage } from '../../api/tasks';
import { ManagerLayout } from '../../components/ManagerLayout';
import { Button, Card, Chip } from '../../components/ui';
import { useTaskPolling } from '../operator/useTaskPolling';
import { date, labels, origins } from './taskDisplay';
import s from './ManagerTasks.module.css';

export default function ManagerTasks() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || 'ACTIVE', zoneId = params.get('zoneId') || '', search = params.get('search') || '';
  const requestedPage = Number(params.get('page') || 1);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const load = useCallback(async (signal: AbortSignal) => {
    try { return await listManagerTasks({ status, zoneId, search, page }, signal); }
    catch (cause) { throw new Error(cause instanceof ApiError && cause.status === 403 ? 'You do not have access to tasks.'
      : cause instanceof ApiError && (cause.status === 400 || cause.status === 404 || cause.status === 422) ? 'These filters are unavailable. Reset filters and try again.'
        : 'Could not load tasks. Try again.'); }
  }, [status, zoneId, search, page]);
  const { data, error, refresh } = useTaskPolling(load, false, true);
  const visible = error ? undefined : data;
  const [zones, setZones] = useState<ManagerTaskPage['zones']>([]);
  if (visible && visible.zones !== zones) setZones(visible.zones);
  const changePage = (value: number) => { const next = new URLSearchParams(params); next.set('page', String(value)); setParams(next); };
  return <ManagerLayout title="Tasks"><div className={`${list.page} ${list.managerPage}`}>
    <Card>
      <Filters status={status} zoneId={zoneId} search={search} zones={zones}
        onApply={(next, replace) => setParams(next, { replace })} />
    </Card>
    <Card>
      {error && <p role="alert" className={s.error}>{error} <Button variant="secondary" onClick={refresh}>Retry tasks</Button> <Button variant="secondary" onClick={() => setParams({})}>Reset filters</Button></p>}
      {!visible && !error && <p role="status" className={s.muted}>Loading tasks…</p>}
      {visible && <>
        <div className={list.heading}><h3>{visible.total} matching {visible.total === 1 ? 'task' : 'tasks'}</h3></div>
        {visible.items.length === 0 ? <p className={s.empty}>No tasks match these filters.</p>
          : <div className={list.tableWrap}><table className={list.table} aria-label="Tasks">
            <thead><tr><th>Task</th><th>Zone</th><th>Priority</th><th>Status</th><th>Assignee</th><th>Created</th><th>Actions</th></tr></thead>
            <tbody>{visible.items.map(({ task }) => {
              const priority = task.slaPriorityCode ?? task.priority;
              return <tr key={task.taskId}>
                <th scope="row">{task.title}
                  <p className={list.note}>{origins[task.origin] ?? task.origin}</p></th>
                <td>{task.zoneName}</td><td><Chip tone={priority === 'CRITICAL' ? 'danger' : priority === 'HIGH' ? 'warning' : 'neutral'}>{priority}</Chip></td>
                <td><Chip tone={task.status === 'VERIFIED' ? 'success' : task.status === 'IN_PROGRESS' ? 'primary' : task.status === 'SUBMITTED' ? 'purple' : 'neutral'}>{labels[task.status]}</Chip></td>
                <td>{task.assigneeName ?? 'Unassigned'}</td>
                <td>{date(task.createdAt)}</td>
                <td><DetailLink to={`/manager/tasks/${encodeURIComponent(task.taskId)}`} aria-label={`View details for ${task.title}`}>View details</DetailLink></td>
              </tr>;
            })}</tbody>
          </table></div>}
        <div className={list.pagination}><span className={s.muted}>Page {visible.page} of {Math.max(1, Math.ceil(visible.total / visible.pageSize))}</span>
          <div className={s.actions}><Button variant="secondary" disabled={page <= 1} onClick={() => changePage(page - 1)}>Previous</Button>
            <Button variant="secondary" disabled={page * visible.pageSize >= visible.total} onClick={() => changePage(page + 1)}>Next</Button></div></div>
      </>}
    </Card>
  </div></ManagerLayout>;
}

function Filters({ status, zoneId, search, zones, onApply }: { status: string; zoneId: string; search: string;
  zones: ManagerTaskPage['zones']; onApply: (params: URLSearchParams, replace?: boolean) => void }) {
  function change(patch: { status?: string; zoneId?: string; search?: string }) {
    const value = { status, zoneId, search, ...patch };
    const next = new URLSearchParams();
    if (value.status !== 'ACTIVE') next.set('status', value.status);
    if (value.zoneId) next.set('zoneId', value.zoneId);
    if (value.search) next.set('search', value.search);
    onApply(next, patch.search !== undefined);
  }
  return <form className={list.filters} onSubmit={event => event.preventDefault()} aria-label="Task filters">
    <label>Status<select value={status} onChange={event => change({ status: event.target.value })}><option value="ACTIVE">Active tasks</option>
      <option value="ALL">All tasks</option>{taskStatuses.map(value => <option key={value} value={value}>{labels[value]}</option>)}</select></label>
    <label>Zone<select value={zoneId} onChange={event => change({ zoneId: event.target.value })}><option value="">All zones</option>
      {zoneId && !zones.some(zone => zone.zoneId === zoneId) && <option value={zoneId}>Selected zone</option>}
      {zones.map(zone => <option key={zone.zoneId} value={zone.zoneId}>{zone.name}</option>)}</select></label>
    <label className={list.zoneFilter}>Search tasks<FilterSearch placeholder="Task title" value={search} onChange={value => change({ search: value })} /></label>
    <Button variant="secondary" onClick={() => onApply(new URLSearchParams())}>Clear filters</Button>
  </form>;
}
