import { DetailLink } from './DetailNavigation';
import { displayStatus } from '../../displayStatus';
import { Link, useSearchParams } from 'react-router-dom';
import { getManagerDashboard, type ManagerDashboard } from '../../api/dashboard';
import { ManagerLayout } from '../../components/ManagerLayout';
import { cameraName, cameraCode } from '../../components/cameraIdentity';
import { Button, Card, Chip } from '../../components/ui';
import { useTaskPolling } from '../operator/useTaskPolling';
import s from './Dashboard.module.css';

const statuses: Record<string, string> = { OFFERED: 'Awaiting acceptance', ACCEPTED: 'Accepted', IN_PROGRESS: 'In progress', SUBMITTED: 'Awaiting verification' };
const health: Record<string, string> = { ONLINE: 'Online', OFFLINE: 'Offline', UNAVAILABLE: 'Status unavailable' };
const count = (value: number) => value.toLocaleString('en-GB');
const date = (value: string, timeZone: string) => new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));

export default function Dashboard() {
  const { data, error, refresh } = useTaskPolling(getManagerDashboard);
  return <ManagerLayout title="Dashboard" updatedAt={error ? undefined : data?.asOf} timeZone={data?.timeZone}>
    <div className={s.page}>
      <div className={s.heading}><div><h2>Current operations</h2></div>
        <Link className={s.action} to="/manager/analytics">View analytics →</Link></div>
      {error ? <Card><div className={s.failure} role="alert"><div><h2>Dashboard unavailable</h2><p>Could not load current operations. Please try again.</p></div>
        <Button variant="secondary" onClick={refresh}>Retry dashboard</Button></div></Card>
        : !data ? <Card><p className={s.muted} role="status">Loading current operations…</p></Card>
          : <Snapshot data={data} />}
    </div>
  </ManagerLayout>;
}

function Snapshot({ data }: { data: ManagerDashboard }) {
  const { summary, cameraSummary: cameras } = data;
  const [params, setParams] = useSearchParams();
  const showIssues = params.get('issues') === 'open';
  const issueCount = summary.activeEvents + summary.openIncidents;
  function toggleIssues() {
    const next = new URLSearchParams(params);
    if (showIssues) next.delete('issues');
    else next.set('issues', 'open');
    setParams(next, { replace: true, state: { preserveScroll: true } });
  }
  const camerasNeedingAttention = cameras.active - cameras.online;
  const cameraList = data.cameras ?? data.cameraAttention;
  return <>
    <div className={s.kpis}>
      <Link to="/manager/events?status=ACTIVE" className={s.kpi}><span>Active events</span><strong>{count(summary.activeEvents)}</strong><small>{count(summary.criticalEvents)} critical</small></Link>
      <Link to="/manager/incidents" className={s.kpi}><span>Open incidents</span><strong>{count(summary.openIncidents)}</strong><small>Not closed or dismissed</small></Link>
      <Link to="/manager/tasks" className={s.kpi}><span>Active tasks</span><strong>{count(summary.activeTasks)}</strong><small>{count(summary.awaitingAcceptance)} awaiting acceptance</small></Link>
      <a href="#dashboard-task-attention" className={`${s.kpi} ${summary.overdueTasks ? s.urgent : ''}`}><span>Overdue tasks</span><strong>{count(summary.overdueTasks)}</strong><small>Response or resolution deadline passed</small></a>
      <Link to="/manager/floor-map" className={s.kpi}><span>Cameras online</span><strong>{count(cameras.online)}<em> / {count(cameras.active)}</em></strong><small>{cameras.active ? `${count(camerasNeedingAttention)} ${camerasNeedingAttention === 1 ? 'needs' : 'need'} attention` : 'No active cameras'}</small></Link>
    </div>
    <div className={`${s.sections} ${cameraList.length < 3 || data.attentionTasks.length < 3 ? s.stacked : ''}`}>
      <Card><div className={s.sectionHeading}><h2 id="dashboard-task-attention">Tasks needing attention</h2><Link to="/manager/tasks">View all tasks →</Link></div>
        <p className={s.muted}>{count(summary.awaitingVerification)} awaiting verification</p>
        {!data.attentionTasks.length ? <p className={s.empty}>No tasks need attention right now.</p>
          : <><div className={s.tableWrap}><table aria-label="Tasks needing attention"><thead><tr><th>Task</th><th>Staff</th><th>Status</th><th>SLA</th></tr></thead>
            <tbody>{data.attentionTasks.map(task => <tr key={task.taskId}>
              <td><DetailLink className={s.itemAction} to={`/manager/tasks/${encodeURIComponent(task.taskId)}`}>{task.title}</DetailLink><p className={s.muted}>{task.zoneName}</p></td>
              <td>{task.assigneeName ?? 'Unassigned'}</td>
              <td><Chip tone={task.status === 'VERIFIED' ? 'success' : task.status === 'IN_PROGRESS' ? 'primary' : task.status === 'SUBMITTED' ? 'purple' : 'neutral'}>
                {statuses[task.status] ?? displayStatus(task.status)}
              </Chip></td>
              <td>{task.responseOverdue || task.resolutionOverdue ? <Chip tone="danger">{task.responseOverdue && task.resolutionOverdue ? 'Response & resolution overdue' : task.responseOverdue ? 'Response overdue' : 'Resolution overdue'}</Chip> : '—'}</td>
            </tr>)}</tbody></table></div>
            <p className={s.footnote}>Showing {data.attentionTasks.length} of {count(summary.tasksNeedingAttention)}</p></>}
      </Card>
      <Card className={s.cameraCard}><div className={s.sectionHeading}><h2>Camera status</h2><Link to="/manager/floor-map">Floor map →</Link></div>
        <dl className={s.health} aria-label="Camera health">
          {(['online', 'offline', 'unavailable'] as const).map(key => (
            <div key={key} className={s[key]}>
              <dt>{key === 'unavailable' ? 'Unavailable' : health[key.toUpperCase()]}</dt>
              <dd>{count(key === 'unavailable' ? cameras.unavailable + cameras.degraded : cameras[key])}</dd>
            </div>
          ))}
        </dl>
        {cameras.inactive > 0 && <p className={s.muted}>{count(cameras.inactive)} inactive</p>}
        {!cameraList.length ? <p className={s.empty}>{data.cameras ? 'No cameras configured.' : cameras.active ? 'No camera issues reported.' : 'No active cameras configured.'}</p>
          : <ul className={s.cameraList}>{cameraList.map(camera => <li key={camera.cameraId}>
            <div className={s.cameraHeading}><Link className={s.itemAction} to={`/manager/floor-map?floor=${encodeURIComponent(camera.floorId)}&camera=${encodeURIComponent(camera.cameraId)}`}>{cameraName(camera)}</Link><Chip tone={camera.status === 'INACTIVE' ? 'neutral' : camera.healthStatus === 'ONLINE' ? 'success' : camera.healthStatus === 'OFFLINE' ? 'danger' : 'neutral'}>{camera.status === 'INACTIVE' ? 'Inactive' : health[camera.healthStatus] ?? health.UNAVAILABLE}</Chip></div>
            <p className={s.muted}>{camera.floorName}{cameraCode(camera) && ` · ${cameraCode(camera)}`}</p><p className={s.muted}>Last seen: {camera.lastSeenAt ? date(camera.lastSeenAt, data.timeZone) : 'Not available'}</p>
            {camera.isPlaced === false && <p className={s.muted}>Not placed on floor plan</p>}
          </li>)}</ul>}
        {data.cameras && cameras.active + cameras.inactive > cameraList.length && <p className={s.footnote}>Showing {cameraList.length} of {count(cameras.active + cameras.inactive)} cameras.</p>}
      </Card>
    </div>
    <Card>
      <h2><button type="button" className={s.issueToggle} aria-expanded={showIssues} aria-controls="dashboard-issues" onClick={toggleIssues}>
        Recent open issues <span>{count(issueCount)}</span>
      </button></h2>
      <div id="dashboard-issues" hidden={!showIssues}>
        <div className={s.sectionHeading}><div className={s.links}>
          <Link to="/manager/events?status=ACTIVE">Events →</Link><Link to="/manager/incidents">Incidents →</Link>
        </div></div>
        {!data.openIssues.length ? <p className={s.empty}>No active events or open incidents.</p>
          : <div className={s.tableWrap}><table aria-label="Recent open issues"><thead><tr><th>Issue</th><th>Zone</th><th>Type</th><th>Since</th></tr></thead>
            <tbody>{data.openIssues.map(issue => <tr key={`${issue.kind}-${issue.id}`}>
              <td><DetailLink className={s.itemAction} to={issue.kind === 'EVENT' ? `/manager/events/${encodeURIComponent(issue.id)}` : `/manager/incidents/${encodeURIComponent(issue.id)}`}>{issue.title}</DetailLink></td>
              <td>{issue.zoneName}</td><td><div className={s.badges}><span>{issue.kind === 'EVENT' ? 'Event' : 'Incident'}</span>{issue.alertLevel && <Chip tone={issue.alertLevel === 'CRITICAL' ? 'danger' : 'warning'}>{displayStatus(issue.alertLevel)}</Chip>}</div></td><td>{date(issue.since, data.timeZone)}</td>
            </tr>)}</tbody></table></div>}
        {!!data.openIssues.length && <p className={s.footnote}>Showing {data.openIssues.length} of {count(issueCount)} open issues.</p>}
      </div>
    </Card>
  </>;
}
