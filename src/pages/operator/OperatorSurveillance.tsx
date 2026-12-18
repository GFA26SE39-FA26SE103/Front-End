import { useEffect, useState } from 'react';
import { listCameras, type CameraRecord } from '../../api/cameras';
import type { FloorRecord } from '../../api/floors';
import { CAMERA_HEALTH_POLL_MS } from '../../api/setup';
import { OperatorLayout } from '../../components/OperatorLayout';
import { CameraLivePreview } from '../../components/CameraLivePreview';
import { Button, Chip } from '../../components/ui';
import { cameraName } from '../../components/cameraIdentity';
import { healthLabel, healthTone, loadStoreFloors, messageOf } from './operatorData';
import { SurveillanceTabs } from './SurveillanceTabs';
import s from './OperatorSurveillance.module.css';

export const CAMERAS_PER_PAGE = 12;
export function gridColumns(count: number) { return Math.max(1, Math.ceil(Math.sqrt(Math.min(count, CAMERAS_PER_PAGE)))); }
export default function OperatorSurveillance() {
  const [floors, setFloors] = useState<FloorRecord[]>([]);
  const [cameras, setCameras] = useState<CameraRecord[]>([]);
  const [floor, setFloor] = useState('');
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState<string|null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(()=>{
    const change=()=>setVisible(!document.hidden);
    document.addEventListener('visibilitychange',change);
    return ()=>document.removeEventListener('visibilitychange',change);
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
  const expanded=zoom && displayed.some(c=>c.cameraId===zoom)?zoom:null;
  useEffect(()=>{
    if(!expanded)return;
    const close=(event:KeyboardEvent)=>{if(event.key==='Escape')setZoom(null);};
    window.addEventListener('keydown',close);
    return ()=>window.removeEventListener('keydown',close);
  },[expanded]);
  return <OperatorLayout title="Surveillance"><div className={s.workspace}>
    <SurveillanceTabs/>
    <div className={s.toolbar}><label>Floor <select value={floor} onChange={e=>{setFloor(e.target.value);setPage(0);setZoom(null);}}><option value="">All floors</option>{floors.map(f=><option key={f.floorId} value={f.floorId}>{f.name}</option>)}</select></label><span>{filtered.length} active cameras</span></div>
    {error&&<div role="alert">{error} <Button variant="secondary" onClick={()=>setRetry(n=>n+1)}>Retry</Button></div>}
    {loading&&!cameras.length?<p role="status">Loading cameras…</p>:!filtered.length?<p role="status">No active cameras{floor?' on this floor':''}.</p>:null}
    <div className={s.grid} style={{gridTemplateColumns:`repeat(${gridColumns(displayed.length)}, minmax(0, 1fr))`}}>
      {displayed.map(camera=><section key={camera.cameraId} className={`${s.tile} ${expanded===camera.cameraId?s.expanded:''}`} aria-label={cameraName(camera)}>
        <div className={s.tileHeader}><strong>{cameraName(camera)}</strong><span>{camera.code}</span><Chip tone={healthTone(camera)}>{healthLabel(camera)}</Chip><Button variant="secondary" aria-label={`${expanded===camera.cameraId?'Restore':'Expand'} ${cameraName(camera)}`} aria-pressed={expanded===camera.cameraId} onClick={()=>setZoom(expanded===camera.cameraId?null:camera.cameraId)}>{expanded===camera.cameraId?'Restore':'Expand'}</Button></div>
        <div className={s.player}><CameraLivePreview cameraId={camera.cameraId} enabled={visible} pollInterval={2000}/>{expanded!==camera.cameraId&&<button type="button" className={s.openTile} aria-label={`View ${cameraName(camera)}`} onClick={()=>setZoom(camera.cameraId)}/>}</div>
      </section>)}
    </div>
    {pageCount>1&&<nav className={s.pagination} aria-label="Camera pages"><Button variant="secondary" disabled={safePage===0} onClick={()=>{setPage(safePage-1);setZoom(null);}}>Previous</Button><span>{safePage+1} / {pageCount}</span><Button variant="secondary" disabled={safePage+1===pageCount} onClick={()=>{setPage(safePage+1);setZoom(null);}}>Next</Button></nav>}
  </div></OperatorLayout>;
}
