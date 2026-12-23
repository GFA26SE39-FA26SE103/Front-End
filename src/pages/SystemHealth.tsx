import { formatHealthTime } from './healthTime';
import { displayStatus } from '../displayStatus';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CAMERA_HEALTH_POLL_MS, checkCameraHealth, getSetupOverview, getSystemHealthStatus, type SetupCamera, type SetupOverview } from '../api/setup';
import { AdminLayout } from '../components/AdminLayout';
import { cameraName } from '../components/cameraIdentity';
import { Button, Chip, type Tone } from '../components/ui';
import s from './SetupHealth.module.css';
import ServiceHealthPanel from './ServiceHealthPanel';
import { observeRealtimeRefresh } from '../realtime/refresh';

const pausedReason=(camera:SetupCamera)=>camera.status!=='ACTIVE'?'Camera inactive':!camera.hasConnection?'No connection configured':!camera.isEnabled?'Connection disabled':!camera.connectionValid?'Connection needs configuration':null;
const cameraLink = (cameraId: string) => '/admin/cameras?cameraId=' + encodeURIComponent(cameraId);
const tone = (status: string): Tone => status === 'ONLINE' || status === 'READY' || status === 'AVAILABLE'
  ? 'success' : status === 'UNKNOWN' ? 'warning' : status === 'OFFLINE' || status === 'NOT_READY' || status === 'UNAVAILABLE' ? 'danger' : 'neutral';
const healthIssueLabels: Record<string, string> = {
  STREAM_UNAVAILABLE: 'Camera stream unavailable', CAMERA_VIEW_BLOCKED: 'Camera view blocked', CAMERA_VIEW_BLURRED: 'Camera view blurred',
  CAMERA_VIEW_FROZEN: 'Camera view frozen', CAMERA_FRAME_INVALID: 'Camera frame invalid',
};
const healthIssueLabel = (eventType: string) => healthIssueLabels[eventType] ?? eventType.replaceAll('_', ' ').toLowerCase();
const cameraIssues = (camera: SetupCamera) => {
  if (camera.issues.length) return camera.issues.map(issue => issue.code === 'PROCESSING_UNAVAILABLE'
    ? { ...issue, message: 'AI image check unavailable' } : issue);
  if (camera.monitoringReadiness !== 'NOT_READY') return [];
  return [{ code: 'MONITORING_NOT_READY', message: camera.processingAvailability === 'UNAVAILABLE'
    ? 'AI image check unavailable' : camera.processingAvailability === 'UNKNOWN'
      ? 'Awaiting image check' : 'Awaiting monitoring' }];
};

export default function SystemHealth() {
  const [storeOffset,setStoreOffset]=useState('Z');
  const time=(value:string|null|undefined)=>formatHealthTime(value,storeOffset);
  const [query,setQuery]=useState('');
  const [floor,setFloor]=useState('');
  const [filter,setFilter]=useState('ALL');
  const [noticeTone,setNoticeTone]=useState<Tone>('neutral');
  const [data, setData] = useState<SetupOverview | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(true);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState<{ title: string; detail: string } | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const actionController = useRef<AbortController | null>(null);

  useEffect(() => {
    let controller: AbortController | null = null;
    let disposed = false;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      controller?.abort(); controller = new AbortController(); const signal = controller.signal; setRefreshing(true);
      try {
        const saved = await getSetupOverview(signal);
        if (disposed || signal.aborted) return;
        setData(saved); setError('');
      } catch (e) {
        if (!disposed && !signal.aborted) setError(e instanceof Error ? e.message : 'Could not load system health.');
      } finally { inFlight = false; if (!disposed && !signal.aborted) setRefreshing(false); }
    };
    const stop = observeRealtimeRefresh(refresh, ['health'], CAMERA_HEALTH_POLL_MS);
    return () => { disposed = true; stop(); controller?.abort(); };
  }, [refreshKey]);
  useEffect(() => () => actionController.current?.abort(), []);

  async function check(camera: SetupCamera) {
    if (pausedReason(camera) || checking !== null) return;
    const controller = new AbortController(); actionController.current = controller;
    setChecking(camera.cameraId); setActionError(''); setNotice(null);
    try {
      const result=await checkCameraHealth(camera.cameraId, controller.signal);
      if (controller.signal.aborted) return;
      const healthy=result.connectionStatus==='ONLINE'&&result.monitoringReadiness==='READY'&&result.activeHealthIssues.length===0;
      setNoticeTone(healthy?'success':'warning');
      setNotice({ title: `${cameraName(camera)} — ${healthy ? 'Healthy' : 'Needs attention'}`,
        detail: result.activeHealthIssues.map(healthIssueLabel).join(', ') || (healthy ? '' :
          result.connectionStatus === 'OFFLINE' ? 'Camera stream unavailable' :
          result.connectionStatus !== 'ONLINE' ? 'Camera connection has not been confirmed' :
          result.monitoringReadiness === 'UNKNOWN' ? 'Awaiting image check' : 'Monitoring is not ready') });
      setRefreshKey(key => key + 1);
    } catch (e) {
      if (!controller.signal.aborted) setActionError(e instanceof Error ? e.message : 'Health check failed.');
    } finally { if (!controller.signal.aborted) setChecking(null); }
  }

  const cameras = data?.cameras ?? [];
  const enabled = cameras.filter(camera => camera.status === 'ACTIVE' && camera.isEnabled && camera.connectionValid);
  const ready = enabled.filter(camera => camera.monitoringReadiness === 'READY').length;
  const overall = getSystemHealthStatus(data);
  const shown=cameras.filter(camera=>(!floor||camera.floorId===floor)&&`${camera.name} ${camera.code}`.toLowerCase().includes(query.toLowerCase())&&(filter==='ALL'||(filter==='PAUSED'?Boolean(pausedReason(camera)):filter==='READY'?!pausedReason(camera)&&camera.monitoringReadiness==='READY':!pausedReason(camera)&&(camera.monitoringReadiness!=='READY'||camera.activeHealthIssues.length>0))));

  return <AdminLayout title="System health"
    actions={<><span className={s.updated}>{data ? 'Camera snapshot ' + time(data.generatedAt) : 'Loading system health'}</span><Button variant="secondary" disabled={refreshing || checking !== null} onClick={() => setRefreshKey(key => key + 1)}>{refreshing ? 'Refreshing…' : 'Refresh camera status'}</Button></>}>
    <div className={s.page}>
      <ServiceHealthPanel onStoreOffset={setStoreOffset} />
      <p className={s.muted}>Times: UTC{storeOffset === 'Z' ? '' : storeOffset}</p>
      {error && <div className={s.alert} role="alert">{error}{data && <p>Showing the last successful snapshot. Status may have changed.</p>}<Button variant="secondary" disabled={refreshing} onClick={() => setRefreshKey(key => key + 1)}>Retry loading health</Button></div>}
      {!data && refreshing && <p role="status">Loading camera and processing health…</p>}
      {data && <>
        <div className={s.stats}>
          <Stat label="Camera monitoring health" value={overall} />
          <Stat label="Camera connectivity" value={enabled.filter(camera=>camera.healthStatus==='ONLINE').length + ' / ' + enabled.length + ' online'} />
          <Stat label="Monitoring readiness" value={ready + ' / ' + enabled.length + ' ready'} />
          <Stat label="Active camera alerts" value={String(data.totals.unresolvedHealthEventCount)} />
        </div>

        <section className={`${s.panel} ${s.cameraHealthPanel}`}>
          <div className={s.head}><div><h2>Camera health</h2></div><Link className={s.linkButton} to="/admin/cameras">Manage cameras</Link></div>
          {actionError && <p className={s.alert} role="alert">{actionError}</p>}
          {notice && <div role="status" className={s.checkResult} data-tone={noticeTone}>
            <strong>{notice.title}</strong>
            {notice.detail && <p>{notice.detail}</p>}
          </div>}
          <div className={s.filters}><label>Search cameras<input type="search" value={query} onChange={e=>setQuery(e.target.value)} /></label><label>Floor<select value={floor} onChange={e=>setFloor(e.target.value)}><option value="">All floors</option>{Array.from(new Map(cameras.map(camera=>[camera.floorId,camera.floorName])).entries()).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label><label>Camera status<select value={filter} onChange={e=>setFilter(e.target.value)}><option value="ALL">All cameras</option><option value="ATTENTION">Needs attention</option><option value="READY">Ready</option><option value="PAUSED">Checks paused</option></select></label></div>
          {!cameras.length ? <p className={s.empty}>No cameras registered yet. <Link to="/admin/cameras">Add and configure a camera</Link>.</p> :
            <div className={s.tableWrap}><table aria-label="Camera health"><thead><tr><th>Camera</th><th>Connection</th><th>Monitoring</th><th>Last frame received</th><th>Issue</th><th>Action</th></tr></thead><tbody>
              {shown.map(camera => { const paused=pausedReason(camera); const issues = paused ? [] : cameraIssues(camera); return <tr key={camera.cameraId}>
                <td><Link className={s.cameraLink} to={cameraLink(camera.cameraId)}>{cameraName(camera)}</Link></td>
                <td><Chip tone={camera.isEnabled && camera.connectionValid && camera.status === 'ACTIVE' ? tone(camera.healthStatus) : 'neutral'}>{paused ? 'Checks paused' : displayStatus(camera.healthStatus)}</Chip></td>
                <td><Chip tone={camera.isEnabled && camera.connectionValid && camera.status === 'ACTIVE' ? tone(camera.monitoringReadiness) : 'neutral'}>{paused ? 'Paused' : camera.monitoringReadiness === 'READY' ? 'Ready' : camera.monitoringReadiness === 'UNKNOWN' ? 'Not checked' : 'Not ready'}</Chip></td>
                <td>{camera.lastSeenAt ? time(camera.lastSeenAt) : 'No frame received yet'}</td>
                <td>{paused ? <span>{paused}</span> : issues.length ? <ul className={s.issues}>{issues.map(issue => <li key={issue.code}>{issue.message}</li>)}</ul> : '—'}</td>
                <td><Button variant="secondary" disabled={Boolean(paused) || checking !== null} onClick={() => void check(camera)}>{checking === camera.cameraId ? 'Checking…' : 'Check health'}</Button></td>
              </tr>; })}
            </tbody></table></div>}
          {!!cameras.length && !shown.length && <p className={s.empty}>No cameras match these filters.</p>}
          {!!data.healthEvents.length && <details className={s.events}><summary>Unresolved camera alerts ({data.healthEvents.length})</summary>{data.healthEvents.map(event => <div key={event.healthEventId}><strong>{event.cameraCode}</strong><Chip tone={event.status === 'OPEN' ? 'danger' : 'warning'}>{displayStatus(event.status)}</Chip><span>{healthIssueLabel(event.eventType)} · {time(event.detectedAt)}</span><Link to={cameraLink(event.cameraId)}>Investigate camera →</Link></div>)}</details>}
        </section>
      </>}
    </div>
  </AdminLayout>;
}

function Stat({ label, value }: { label: string; value: string }) {
  return <section className={s.stat} aria-label={label}><p>{label}</p><strong className={s.health} data-status={value}>{value}</strong></section>;
}
