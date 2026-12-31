import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DetailLink } from '../manager/DetailNavigation';
import { listCameras, type CameraRecord } from '../../api/cameras';
import { listIncidents } from '../../api/incidents';
import { listOperationalEvents } from '../../api/operationalEvents';
import type { FloorRecord } from '../../api/floors';
import { CAMERA_HEALTH_POLL_MS } from '../../api/setup';
import { OperatorLayout } from '../../components/OperatorLayout';
import { CameraLivePreview, type CameraLiveViewState } from '../../components/CameraLivePreview';
import { Button, Chip } from '../../components/ui';
import { cameraName, cameraCode } from '../../components/cameraIdentity';
import { healthLabel, healthTone, loadStoreFloors, messageOf } from './operatorData';
import { useTaskPolling } from './useTaskPolling';
import s from './OperatorSurveillance.module.css';

export const CAMERAS_PER_PAGE = 12;
/** Streams keep running this long in a hidden tab, so a short tab switch does not reconnect every camera. */
export const HIDDEN_STREAM_MS = 5 * 60_000;
// Existing API ceilings: no per-camera activity requests or unbounded page walks.
const ACTIVITY_LIST_LIMIT = 200;
const EVENT_PAGE_SIZE = 100;
const loadEvents = (signal: AbortSignal) => listOperationalEvents({ status: 'ACTIVE', pageSize: EVENT_PAGE_SIZE }, signal);
const loadIncidents = (signal: AbortSignal) => listIncidents('open', signal);
export function gridColumns(count: number) { return Math.max(1, Math.ceil(Math.sqrt(Math.min(count, CAMERAS_PER_PAGE)))); }
export default function OperatorSurveillance() {
  const events = useTaskPolling(loadEvents, false, 'events');
  const incidents = useTaskPolling(loadIncidents, false, 'incidents');
  const [floors, setFloors] = useState<FloorRecord[]>([]);
  const [cameras, setCameras] = useState<CameraRecord[]>([]);
  const [params, setParams] = useSearchParams();
  const floor = params.get('floorId') ?? '';
  const requestedPage = Number(params.get('page') ?? 1);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage - 1 : 0;
  const [zoom, setZoom] = useState<string|null>(null);
  const changeView = (floorId: string, pageIndex: number) => {
    setZoom(null);
    setParams(current => {
      const next = new URLSearchParams(current);
      if (floorId) next.set('floorId', floorId); else next.delete('floorId');
      if (pageIndex > 0) next.set('page', String(pageIndex + 1)); else next.delete('page');
      return next;
    });
  };
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [visible, setVisible] = useState(!document.hidden);
  const streams = useRef(new Map<string, CameraLiveViewState>());
  const [restarts, setRestarts] = useState<Record<string, number>>({});
  useEffect(()=>{
    let timer:number|undefined;
    const change=()=>{
      window.clearTimeout(timer);
      if(document.hidden){timer=window.setTimeout(()=>{if(document.hidden)setVisible(false);},HIDDEN_STREAM_MS);return;}
      setVisible(true);
      // A stream that dropped while the tab was hidden does not recover by itself: start it again.
      const dropped=[...streams.current].filter(([,state])=>state==='error'||state==='unauthorized'||state==='reconnecting').map(([id])=>id);
      if(!dropped.length)return;
      dropped.forEach(id=>streams.current.delete(id));
      setRestarts(current=>({...current,...Object.fromEntries(dropped.map(id=>[id,(current[id]??0)+1]))}));
    };
    document.addEventListener('visibilitychange',change);
    return ()=>{window.clearTimeout(timer);document.removeEventListener('visibilitychange',change);};
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    let timer:number|undefined;
    const refresh=async()=>{
      try {
        const result=await loadStoreFloors(controller.signal);
        // Limit discovery concurrency independently of the number of floors.
        const rows:CameraRecord[][]=new Array(result.floors.length);
        let cursor=0;
        await Promise.all(Array.from({length:Math.min(3,result.floors.length)},async()=>{
          while(cursor<result.floors.length && !controller.signal.aborted){
            const index=cursor++;
            rows[index]=await listCameras(result.floors[index].floorId,controller.signal);
          }
        }));
        if(!controller.signal.aborted){
          setFloors(result.floors);
          setCameras(rows.flat().filter(c=>c.status==='ACTIVE').sort((a,b)=>a.code.localeCompare(b.code)||a.cameraId.localeCompare(b.cameraId)));
          setError('');
        }
      } catch(reason){if(!controller.signal.aborted)setError(messageOf(reason,'Could not refresh cameras.'));}
      finally {
        if(!controller.signal.aborted){setLoading(false);timer=window.setTimeout(()=>{if(document.hidden)timer=window.setTimeout(refresh,CAMERA_HEALTH_POLL_MS);else void refresh();},CAMERA_HEALTH_POLL_MS);}
      }
    };
    setLoading(true);
    void refresh();
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[retry]);
  const filtered=cameras.filter(c=>!floor||c.floorId===floor);
  const pageCount=Math.max(1,Math.ceil(filtered.length/CAMERAS_PER_PAGE));
  const safePage=Math.min(page,pageCount-1);
  const displayed=filtered.slice(safePage*CAMERAS_PER_PAGE,(safePage+1)*CAMERAS_PER_PAGE);
  const cameraEvents = new Map<string, { count: number; eventId: string; critical: boolean }>();
  if (!events.error) for (const event of events.data?.items ?? []) {
    const previous = cameraEvents.get(event.cameraId);
    cameraEvents.set(event.cameraId, { count: (previous?.count ?? 0) + 1, eventId: event.eventId, critical: !!previous?.critical || event.priority === 'CRITICAL' });
  }
  const cameraIncidents = new Map<string, { count: number; incidentId: string }>();
  if (!incidents.error) for (const incident of incidents.data ?? []) {
    if (!incident.isOpen || !incident.detection) continue;
    const previous = cameraIncidents.get(incident.detection.cameraId);
    cameraIncidents.set(incident.detection.cameraId, { count: (previous?.count ?? 0) + 1, incidentId: incident.incidentId });
  }
  const activityFailures = [[events.error, 'events'], [incidents.error, 'incidents']].filter(([error]) => error).map(([, label]) => label);
  const incompleteMarkers = (!events.error && !!events.data && events.data.totalCount > events.data.items.length)
    || (!incidents.error && (incidents.data?.length ?? 0) >= ACTIVITY_LIST_LIMIT);
  const expanded=zoom && displayed.some(c=>c.cameraId===zoom)?zoom:null;
  useEffect(()=>{
    if(!expanded)return;
    const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setZoom(null);};
    window.addEventListener('keydown',close);
    return ()=>window.removeEventListener('keydown',close);
  },[expanded]);
  return <OperatorLayout title="Surveillance" actions={<div className={s.filter}>
    {cameras.length > 0 && <span>{filtered.length} active camera{filtered.length === 1 ? '' : 's'}</span>}
    <select aria-label="Floor" value={floor} onChange={e=>changeView(e.target.value,0)}><option value="">All floors</option>{floors.map(f=><option key={f.floorId} value={f.floorId}>{f.name}</option>)}</select>
  </div>}><div className={s.workspace}>
    {activityFailures.length > 0 && <p role="alert" className={s.activityNote}>Activity unavailable: {activityFailures.join(', ')}. <Button variant="secondary" onClick={() => { events.refresh(); incidents.refresh(); }}>Retry activity</Button></p>}
    {incompleteMarkers && <p className={s.activityNote}>Camera markers may be incomplete: based on the latest {EVENT_PAGE_SIZE} active events and {ACTIVITY_LIST_LIMIT} open incidents.</p>}
    {error&&<div role="alert">{error} <Button variant="secondary" onClick={()=>setRetry(n=>n+1)}>Retry</Button></div>}
    {loading&&!cameras.length?<p role="status">Loading cameras…</p>:!filtered.length?<p role="status">No active cameras{floor?' on this floor':''}.</p>:null}
    <div className={s.grid} style={{gridTemplateColumns:`repeat(${gridColumns(displayed.length)}, minmax(0, 1fr))`}}>
      {displayed.map(camera=>{
        const eventActivity = cameraEvents.get(camera.cameraId);
        const incidentActivity = cameraIncidents.get(camera.cameraId);
        return <section key={camera.cameraId} className={`${s.tile} ${expanded===camera.cameraId?s.expanded:''}`} aria-label={cameraName(camera)}>
        <div className={s.tileHeader}>
          <div className={s.cameraIdentity}><strong>{cameraName(camera)}</strong>{cameraCode(camera) && <small>{cameraCode(camera)}</small>}</div>
          <div className={s.tileActions}>
            <Chip tone={healthTone(camera)}>{healthLabel(camera)}</Chip>
            {expanded===camera.cameraId && <DetailLink className={s.monitoringLink} to={`/operator/cameras/${encodeURIComponent(camera.cameraId)}`}>Open monitoring</DetailLink>}
            <Button variant="secondary" icon={expanded===camera.cameraId?'close':undefined} aria-label={`${expanded===camera.cameraId?'Close':'Expand'} ${cameraName(camera)}`} onClick={()=>setZoom(expanded===camera.cameraId?null:camera.cameraId)}>{expanded===camera.cameraId?'Close':'Expand'}</Button>
          </div>
        </div>
        {(eventActivity || incidentActivity) && <div className={s.cameraActivity}>
          {eventActivity && <DetailLink to={eventActivity.count === 1 ? `/operator/events/${encodeURIComponent(eventActivity.eventId)}` : `/operator/cameras/${encodeURIComponent(camera.cameraId)}`}>
            <Chip tone={eventActivity.critical ? 'danger' : 'warning'}>{eventActivity.count} active event{eventActivity.count === 1 ? '' : 's'}</Chip>
          </DetailLink>}
          {incidentActivity && <DetailLink to={incidentActivity.count === 1 ? `/operator/incidents/${encodeURIComponent(incidentActivity.incidentId)}` : `/operator/incidents?state=open&camera=${encodeURIComponent(camera.cameraId)}`}>
            <Chip tone="danger">{incidentActivity.count} open incident{incidentActivity.count === 1 ? '' : 's'}</Chip>
          </DetailLink>}
        </div>}
        <div className={s.player}><CameraLivePreview key={restarts[camera.cameraId]??0} cameraId={camera.cameraId} enabled={visible} pollInterval={2000} onStateChange={state=>{streams.current.set(camera.cameraId,state);}}/>{expanded!==camera.cameraId&&<button type="button" className={s.openTile} aria-label={`View ${cameraName(camera)}`} onClick={()=>setZoom(camera.cameraId)}/>}</div>
      </section>;})}
    </div>
    {expanded && <div className={s.backdrop} data-testid="camera-backdrop" aria-hidden onClick={()=>setZoom(null)}/>}
    {pageCount>1&&<nav className={s.pagination} aria-label="Camera pages"><Button variant="secondary" disabled={safePage===0} onClick={()=>changeView(floor,safePage-1)}>Previous</Button><span>{safePage+1} / {pageCount}</span><Button variant="secondary" disabled={safePage+1===pageCount} onClick={()=>changeView(floor,safePage+1)}>Next</Button></nav>}
  </div></OperatorLayout>;
}
