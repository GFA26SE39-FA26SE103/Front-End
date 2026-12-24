import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { getCamera, type CameraRecord } from '../../api/cameras';
import type { FloorRecord, ZoneRecord } from '../../api/floors';
import { replayRecordedMonitoring } from '../../api/monitoringRuntime';
import { AdminLayout } from '../../components/AdminLayout';
import { AnnotatedPreview } from '../../components/AnnotatedPreview';
import { CameraLivePreview } from '../../components/CameraLivePreview';
import { FloorPlanView } from '../../components/FloorPlanView';
import { OperatorLayout } from '../../components/OperatorLayout';
import type { PreviewRegion } from '../../components/PreviewRegions';
import { Button, Chip, Overline } from '../../components/ui';
import {
  COVERAGE,
  formatSeen,
  healthLabel,
  healthTone,
  loadFloorDetails,
  loadStoreFloors,
  messageOf,
  useFloorMap,
  zoneCoverage,
  zonesForCamera,
  type FloorDetails,
} from './operatorData';
import s from './OperatorCameraLive.module.css';
import { monitoringStatus, useCameraMonitoring, type LiveWorkspace } from './useCameraMonitoring';
import { CameraMonitoringPanel } from './CameraMonitoringPanel';

// Same fallback colour as the Admin ROI editor, so a zone looks the same in both places.
const ROI_COLOR = '#3B82F6';


const clampPercent = (value: number) => Math.max(0, Math.min(100, value));

function Minimap({ floor, children }: { floor: string; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [{ x, y }, setPosition] = useState({ x: 100, y: 100 });
  const drag = useRef<{ id: number; left: number; top: number; width: number; height: number } | null>(null);

  // Use percentages of free space so resizing the video keeps the map inside it.
  return <div className={s.mapBounds}>
    <div className={s.minimap} style={{
      left: `${x}%`, top: `${y}%`, transform: `translate(-${x}%, -${y}%)`,
    }}>
      <div className={s.mapHeader}>
        {!collapsed && <div className={s.minimapTitle} tabIndex={0} role="group"
          aria-label="Move minimap with arrow keys"
          onKeyDown={event => {
            const step = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[event.key];
            if (!step) return;
            event.preventDefault();
            setPosition({ x: clampPercent(x + step[0]), y: clampPercent(y + step[1]) });
          }}
          onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary) return;
            const panel = event.currentTarget.closest<HTMLElement>(`.${s.minimap}`);
            const bounds = panel?.parentElement;
            if (!panel || !bounds) return;
            const width = bounds.clientWidth - panel.offsetWidth;
            const height = bounds.clientHeight - panel.offsetHeight;
            drag.current = { id: event.pointerId, left: event.clientX - width * x / 100, top: event.clientY - height * y / 100, width, height };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            const start = drag.current;
            if (!start || start.id !== event.pointerId) return;
            setPosition({
              x: start.width > 0 ? clampPercent(100 * (event.clientX - start.left) / start.width) : x,
              y: start.height > 0 ? clampPercent(100 * (event.clientY - start.top) / start.height) : y,
            });
          }}
          onLostPointerCapture={() => { drag.current = null; }}>
          <span aria-hidden="true">⠿</span> {floor} <span>· minimap</span>
        </div>}
        <button type="button" aria-expanded={!collapsed} aria-label={collapsed ? 'Expand minimap' : 'Collapse minimap'}
          onClick={() => setCollapsed(!collapsed)}>{collapsed ? 'Map' : '−'}</button>
      </div>
      {!collapsed && children}
    </div>
  </div>;
}

export default function OperatorCameraLive({ workspace = 'operator' }: { workspace?: LiveWorkspace }) {
  const { cameraId = '' } = useParams();
  // Keyed so all page state resets when the operator opens a different camera.
  return <CameraLiveView key={cameraId} cameraId={cameraId} workspace={workspace} />;
}

function CameraLiveView({ cameraId, workspace }: { cameraId: string; workspace: LiveWorkspace }) {
  const { state } = useLocation();
  const origin = state?.detailOrigin;
  const surveillanceOrigin = workspace === 'operator' && typeof origin === 'string'
    && /^\/operator\/surveillance(?:\?[^#]*)?$/.test(origin) ? origin : null;
  const [camera, setCamera] = useState<CameraRecord | null>(null);
  const [floor, setFloor] = useState<FloorRecord | null>(null);
  const [details, setDetails] = useState<FloorDetails | null>(null);
  const [error, setError] = useState('');
  const [live, setLive] = useState(true);
  const [videoState, setVideoState] = useState<string>('starting');
  const onVideoState = useCallback((value: string) => setVideoState(value), []);
  const [replayId, setReplayId] = useState<number | null>(null);
  const [aiRestartKey, setAiRestartKey] = useState(0);
  const [restartingAi, setRestartingAi] = useState(false);
  const [replayedSessionId, setReplayedSessionId] = useState<string | null>(null);
  const [replayError, setReplayError] = useState('');
  const map = useFloorMap(floor);
  const monitoring = useCameraMonitoring(cameraId, Boolean(camera), 1000, workspace);
  const watching = monitoringStatus(monitoring.runtime, monitoring.runtimeError);
  const canReplay = workspace === 'operator' && monitoring.runtime?.videoSourceType === 'RECORDED';
  const showReplay = canReplay && replayId !== null;
  // The recorded video can be restarted mid-way, not only after it finished playing.
  const replaySessionId = canReplay && !monitoring.runtimeError && (monitoring.runtime?.state === 'RUNNING' || monitoring.runtime?.state === 'COMPLETED')
    ? monitoring.runtime.sessionId : null;

  async function replayWithAi() {
    if (!replaySessionId || replaySessionId === replayedSessionId || restartingAi) return;
    setRestartingAi(true);
    setReplayError('');
    try {
      await replayRecordedMonitoring(cameraId, replaySessionId);
      setReplayedSessionId(replaySessionId);
      setReplayId(null);
      setLive(true);
      setAiRestartKey((key) => key + 1);
    } catch (reason) {
      setReplayError(messageOf(reason, 'Could not replay the recorded video with AI.'));
    } finally {
      setRestartingAi(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const loaded = await getCamera(cameraId, controller.signal);
        // Connection details (stream URI) are Admin-only, so the operator view never requests them.
        const [{ floors }, floorDetails] = await Promise.all([
          loadStoreFloors(controller.signal),
          loadFloorDetails(loaded.floorId, controller.signal),
        ]);
        if (controller.signal.aborted) return;
        setCamera(loaded);
        setFloor(floors.find((item) => item.floorId === loaded.floorId) ?? null);
        setDetails(floorDetails);
      } catch (reason) {
        if (!controller.signal.aborted) setError(messageOf(reason, 'Could not load this camera.'));
      }
    })();
    return () => controller.abort();
  }, [cameraId]);

  const zones = useMemo(() => (details && camera ? zonesForCamera(camera.cameraId, details) : []), [camera, details]);
  const zoneIds = useMemo(() => new Set(zones.map((zone) => zone.zoneId)), [zones]);
  const regions = useMemo<PreviewRegion[]>(() => {
    if (!details) return [];
    const zoneRegions = details.mappings.flatMap((mapping) => {
      const zone = details.zones.find((item) => item.zoneId === mapping.zoneId);
      if (mapping.cameraId !== cameraId || mapping.status !== 'ACTIVE' || !zone || mapping.roiPolygon.length < 3) return [];
      return [{ id: mapping.cameraZoneId, label: zone.name, color: zone.colorHex ?? ROI_COLOR, points: mapping.roiPolygon }];
    });
    const checkoutRegions = details.checkoutMappings.filter((mapping) => mapping.cameraId === cameraId).flatMap((mapping) => {
      const rois = [
        ['Lane ROI', '#2563EB', mapping.laneRoi],
        ['Staff ROI', '#7C5CC4', mapping.staffRoi],
        ['Service ROI', '#16965F', mapping.serviceRoi],
      ] as const;
      return rois.flatMap(([name, color, points]) => points && points.length >= 3
        ? [{ id: `${mapping.mappingId}:${name}`, label: `${mapping.counterName} · ${name}`, color, points }] : []);
    });
    return [...zoneRegions, ...checkoutRegions];
  }, [cameraId, details]);
  const zoneTone = (zone: ZoneRecord) => (details ? COVERAGE[zoneCoverage(zone, details).status].tone : 'neutral');
  const emptyCoverage = details?.checkoutCoverageUnavailable ? 'Coverage unavailable' : 'Not mapped';
  const floorBase = workspace === 'admin' ? '/admin/live-floor-map' : '/operator/floor-map';
  const cameraBase = workspace === 'admin' ? '/admin/live-cameras' : '/operator/cameras';
  const floorLink = `${floorBase}${floor ? `?floor=${floor.floorId}` : ''}`;
  const eventOrigin = workspace === 'operator' && typeof origin === 'string'
    && /^\/operator\/(?:events|incidents)\/[^/?#]+(?:\?[^#]*)?$/.test(origin) ? origin : null;
  const returnPath = surveillanceOrigin ?? eventOrigin ?? floorLink;
  const returnLabel = surveillanceOrigin ? 'Back to surveillance' : eventOrigin ? (eventOrigin.startsWith('/operator/incidents/') ? 'Back to incident' : 'Back to event') : 'Back to floor map';

  if (error) {
    const message = (
      <div className={s.message}>
        <p role="alert">{error}</p>
        <Link to={surveillanceOrigin ?? eventOrigin ?? floorBase}>{returnLabel}</Link>
      </div>
    );
    if (workspace === 'admin') {
      return <AdminLayout title="Live camera" subtitle="Camera unavailable">{message}</AdminLayout>;
    }
    return (
      <OperatorLayout title="Camera live" subtitle="Camera unavailable">
        {message}
      </OperatorLayout>
    );
  }

  const videoLabel = !live && !showReplay ? 'Stopped' : videoState === 'live' ? 'Playing'
    : videoState === 'completed' ? 'Ended' : videoState === 'reconnecting' ? 'Reconnecting'
    : ['error', 'unauthorized', 'unavailable', 'monitoring-owned'].includes(videoState) ? 'Unavailable' : 'Connecting…';
  const title = camera ? `${camera.code}${zones.length ? ` · ${zones.map((zone) => zone.name).join(', ')}` : ''}` : 'Camera live';

  const content = (
    <>
      <section className={s.stage}>
        <div className={s.video}>
          {/* Surveillance uses the existing stream; runtime/Event/Task data comes from useCameraMonitoring without an AI preview lease. */}
          {showReplay
            ? <CameraLivePreview key={replayId} cameraId={cameraId} enabled recorded regions={regions} onStateChange={onVideoState} />
            : surveillanceOrigin ? <CameraLivePreview cameraId={cameraId} enabled={live && Boolean(camera)} regions={regions} onStateChange={onVideoState} />
            : <AnnotatedPreview cameraId={cameraId} enabled={live && Boolean(camera)} regions={regions} onStateChange={onVideoState}
                restartKey={aiRestartKey} monitoringReplayAvailable={canReplay} />}
          {!showReplay && map.status === 'ready' && details && camera && (
            <Minimap floor={floor?.name ?? 'Floor'}>
              <FloorPlanView
                compact
                mapUrl={map.url}
                mapContentType={map.contentType}
                zones={details.zones}
                cameras={[camera]}
                zoneTone={zoneTone}
                cameraTone={healthTone}
                selectedCameraId={camera.cameraId}
                highlightedZoneIds={zoneIds}
              />
              {zones[0] && (
                <p className={s.minimapZone}>
                  <span className={`${s.dot} ${s[`dot-${zoneTone(zones[0])}`]}`} />
                  {zones.map((zone) => zone.name).join(', ')}
                </p>
              )}
            </Minimap>
          )}
        </div>
        <div className={s.controls}>
          {showReplay ? <Button variant="secondary" onClick={() => setReplayId(null)}>Back to monitoring</Button> : (
            <Button variant={live ? 'secondary' : 'primary'} disabled={!camera} onClick={() => setLive((value) => !value)}>
              {live ? 'Stop video' : 'Start video'}
            </Button>
          )}
          {canReplay && <>
            <Button disabled={!replaySessionId || replaySessionId === replayedSessionId || restartingAi} onClick={() => void replayWithAi()}>
              {restartingAi ? 'Restarting AI…' : 'Replay with AI'}
            </Button>
            <Button variant="secondary" disabled={restartingAi} onClick={() => setReplayId((id) => (id ?? 0) + 1)}>Watch recording</Button>
          </>}
          {showReplay && <span className={s.controlNote}>Recorded video playback</span>}
          <Link className={s.back} to={returnPath}>{returnLabel}</Link>
        </div>
        {replayError && <p role="alert">{replayError}</p>}
      </section>

      <aside className={s.panel}>
        <Overline>CAMERA</Overline>
        {camera ? (
          <>
            <div className={s.cameraHead}>
              <strong>{camera.code}</strong>
              <span className={s.chips}>
                {workspace === 'admin' && (watching ? <Chip tone={watching.tone} pill>{watching.label}</Chip> : <Chip tone={healthTone(camera)} pill>{healthLabel(camera)}</Chip>)}
              </span>
            </div>
            <dl className={s.facts}>
              {workspace === 'operator' && <>
                <dt>Video</dt><dd><Chip tone={videoLabel === 'Playing' ? 'success' : videoLabel === 'Unavailable' ? 'warning' : 'neutral'}>{videoLabel}</Chip></dd>
                <dt>Monitoring</dt><dd><Chip tone={watching?.tone ?? 'neutral'}>{watching?.label ?? (monitoring.runtime?.state === 'COMPLETED' ? 'Completed' : 'Loading…')}</Chip></dd>
              </>}
              <dt>Floor</dt><dd>{floor?.name ?? '—'}</dd>
              {camera.healthStatus !== 'ONLINE' && <><dt>Last signal</dt><dd>{formatSeen(camera.lastSeenAt)}</dd></>}
            </dl>
          </>
        ) : <p className={s.muted}>Loading camera…</p>}

        <CameraMonitoringPanel
          state={monitoring}
          workspace={workspace}
          eventsBase={workspace === 'operator' ? '/operator/events' : undefined}
          tasksBase={workspace === 'operator' ? '/operator/tasks' : undefined}
          zones={zones.map((zone) => ({ zoneId: zone.zoneId, name: zone.name, coverage: details ? COVERAGE[zoneCoverage(zone, details).status] : undefined }))}
          zonesNote={details?.checkoutCoverageUnavailable ? 'Checkout camera coverage could not be loaded.' : camera && zones.length === 0 ? 'Not mapped to any zone.' : undefined}
        />

        <details className={s.otherCameras} open={workspace === 'admin' ? true : undefined}>
        <summary>Other cameras</summary>
        <nav className={s.switcher} aria-label="Cameras on this floor">
          {(details?.cameras ?? []).map((item) => {
            const current = item.cameraId === cameraId;
            const itemZones = details ? zonesForCamera(item.cameraId, details) : [];
            return (
              <Link
                key={item.cameraId}
                to={`${cameraBase}/${item.cameraId}`}
                state={surveillanceOrigin ? { detailOrigin: surveillanceOrigin } : undefined}
                className={`${s.switchRow} ${current ? s.switchCurrent : ''}`}
                aria-current={current ? 'page' : undefined}
              >
                <span className={`${s.dot} ${s[`dot-${healthTone(item)}`]}`} aria-hidden="true" />
                <span className={s.switchLabels}>
                  <strong>{item.code}</strong>
                  <small>{itemZones.length ? itemZones.map((zone) => zone.name).join(', ') : emptyCoverage}</small>
                </span>
                <span className={`${s.switchStatus} ${current ? '' : s[`status-${healthTone(item)}`]}`}>{current ? 'Viewing' : healthLabel(item)}</span>
              </Link>
            );
          })}
        </nav>
        </details>
      </aside>
    </>
  );

  const subtitle = camera ? camera.name : 'Loading camera…';
  if (workspace === 'admin') {
    return (
      <AdminLayout title={title} subtitle={subtitle}>
        <div className={s.adminWorkspace}>{content}</div>
      </AdminLayout>
    );
  }

  return <OperatorLayout title={title} subtitle={subtitle}>{content}</OperatorLayout>;
}
