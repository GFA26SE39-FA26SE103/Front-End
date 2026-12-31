import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getCameraPreview, listCameras, type CameraRecord } from '../../api/cameras';
import type { FloorRecord, ZoneRecord } from '../../api/floors';
import { CAMERA_HEALTH_POLL_MS } from '../../api/setup';
import { AdminLayout } from '../../components/AdminLayout';
import { FloorPlanView } from '../../components/FloorPlanView';
import { ManagerLayout } from '../../components/ManagerLayout';
import { cameraName, cameraCode } from '../../components/cameraIdentity';
import { OperatorLayout } from '../../components/OperatorLayout';
import { ZoneHeatSwatch } from '../../components/ZoneHeat';
import { Button, Chip, Overline, Segmented } from '../../components/ui';
import { CROWD_LEVEL_LABEL, crowdRanges, crowdSummary, formatDensity, formatWindow, useCrowdHeatmap } from './crowdHeat';
import {
  COVERAGE,
  camerasForZone,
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
import s from './OperatorFloorMap.module.css';

const SNAPSHOT_REFRESH_MS = 10_000;
const emptyDetails: FloorDetails = { zones: [], cameras: [], mappings: [], checkoutMappings: [], checkoutCoverageUnavailable: false };

type FloorMapWorkspace = 'operator' | 'admin' | 'manager';

export default function OperatorFloorMap({ workspace = 'operator' }: { workspace?: FloorMapWorkspace }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [floors, setFloors] = useState<FloorRecord[] | null>(null);
  const [loaded, setLoaded] = useState<{ floorId: string; details: FloorDetails } | null>(null);
  const [error, setError] = useState('');
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const selectedCameraId = params.get('camera');
  const setSelectedCameraId = (value: string | null | ((current: string | null) => string | null)) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      const cameraId = typeof value === 'function' ? value(current.get('camera')) : value;
      if (cameraId) next.set('camera', cameraId); else next.delete('camera');
      return next;
    }, { replace: true });
  };

  const selectedFloorId = params.get('floor') ?? floors?.[0]?.floorId ?? null;
  const selectedFloor = floors?.find((floor) => floor.floorId === selectedFloorId) ?? null;
  const details = loaded?.floorId === selectedFloorId ? loaded.details : emptyDetails;
  const loading = floors === null || (selectedFloorId !== null && loaded?.floorId !== selectedFloorId && !error);
  const map = useFloorMap(selectedFloor);
  // The Manager has the historical heatmap; live counts are for Operator and Admin only.
  const canShowHeat = workspace !== 'manager';
  const view = canShowHeat && params.get('view') === 'heatmap' ? 'heatmap' : 'coverage';
  const crowd = useCrowdHeatmap(selectedFloorId, view === 'heatmap');
  const heat = useMemo(() => (view === 'heatmap' ? new Map((crowd?.data?.zones ?? []).map((zone) => [zone.zoneId, zone])) : undefined), [crowd, view]);
  const setView = (next: 'coverage' | 'heatmap') => setParams((current) => {
    const query = new URLSearchParams(current);
    if (next === 'heatmap') query.set('view', next); else query.delete('view');
    return query;
  }, { replace: true });

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const { floors: loadedFloors } = await loadStoreFloors(controller.signal);
        if (controller.signal.aborted) return;
        setFloors(loadedFloors);
      } catch (reason) {
        if (!controller.signal.aborted) {
          setError(messageOf(reason, 'Could not load the store floors.'));
          setFloors([]);
        }
      }
    })();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selectedFloorId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const floorDetails = await loadFloorDetails(selectedFloorId, controller.signal);
        if (controller.signal.aborted) return;
        setLoaded({ floorId: selectedFloorId, details: floorDetails });
        setError('');
      } catch (reason) {
        if (!controller.signal.aborted) setError(messageOf(reason, 'Could not load zones and cameras.'));
      }
    })();
    return () => controller.abort();
  }, [selectedFloorId]);

  // Camera health changes over time (health worker); refresh it without reloading zones or the map.
  useEffect(() => {
    if (!selectedFloorId) return;
    const controller = new AbortController();
    let inFlight = false;
    const timer = window.setInterval(() => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      listCameras(selectedFloorId, controller.signal)
        .then((cameras) => setLoaded((current) => (current?.floorId === selectedFloorId
          ? { floorId: current.floorId, details: { ...current.details, cameras } }
          : current)))
        .catch(() => undefined)
        .finally(() => { inFlight = false; });
    }, CAMERA_HEALTH_POLL_MS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [selectedFloorId]);

  const coverage = useMemo(
    () => new Map(details.zones.map((zone) => [zone.zoneId, zoneCoverage(zone, details)])),
    [details],
  );
  const zoneTone = (zone: ZoneRecord) => COVERAGE[coverage.get(zone.zoneId)?.status ?? 'uncovered'].tone;
  const selectedCamera = details.cameras.find((camera) => camera.cameraId === selectedCameraId) ?? null;
  const selectedZone = details.zones.find((zone) => zone.zoneId === selectedZoneId) ?? null;
  const selectedZoneCameras = selectedZoneId ? camerasForZone(selectedZoneId, details) : [];
  const highlighted = useMemo(() => {
    if (selectedZoneId) return new Set([selectedZoneId]);
    if (selectedCameraId) return new Set(zonesForCamera(selectedCameraId, details).map((zone) => zone.zoneId));
    return undefined;
  }, [details, selectedCameraId, selectedZoneId]);
  const unplaced = details.cameras.filter((camera) => camera.mapX === null || camera.mapY === null).length;
  const cameraPath = (cameraId: string) => workspace === 'admin'
    ? `/admin/live-cameras/${encodeURIComponent(cameraId)}`
    : `/operator/cameras/${encodeURIComponent(cameraId)}`;

  const actions = (
    <div className={s.headerControls}>
      <select aria-label="Floor" value={selectedFloorId ?? ''} disabled={!floors?.length} onChange={event => {
        setSelectedZoneId(null);
        setParams(view === 'heatmap' ? { floor: event.target.value, view } : { floor: event.target.value });
      }}>
        {!floors?.length && <option value="">{loading ? 'Loading floors…' : 'No floors configured'}</option>}
        {(floors ?? []).map(floor => <option key={floor.floorId} value={floor.floorId}>{floor.name || `Floor ${floor.floorNumber}`}</option>)}
      </select>
      {canShowHeat && <Segmented value={view} onChange={setView}
        options={[{ value: 'coverage', label: 'Coverage' }, { value: 'heatmap', label: 'Heatmap' }]} />}
    </div>
  );

  const content = (
    <div className={s.workspace}>
      <div className={s.mapWorkspace}>
      <section className={s.center}>
        <div className={s.board}>
          {error && <p className={s.error} role="alert">{error}</p>}
          {details.checkoutCoverageUnavailable && <p className={s.error} role="status">Checkout camera coverage could not be loaded.</p>}
          {crowd?.error && <p className={s.error} role="alert">{crowd.error}</p>}
          {map.status === 'ready' ? (
            <FloorPlanView
              mapUrl={map.url}
              mapContentType={map.contentType}
              zones={details.zones}
              cameras={details.cameras}
              zoneTone={zoneTone}
              heat={heat}
              cameraTone={healthTone}
              selectedCameraId={selectedCameraId}
              selectedZoneId={selectedZoneId}
              highlightedZoneIds={highlighted}
              onSelectCamera={(cameraId) => {
                setSelectedZoneId(null);
                setSelectedCameraId((current) => (current === cameraId ? null : cameraId));
              }}
              onClearSelection={() => { setSelectedZoneId(null); setSelectedCameraId(null); }}
              onSelectZone={(zoneId) => {
                setSelectedCameraId(null);
                setSelectedZoneId((current) => (current === zoneId ? null : zoneId));
              }}
            />
          ) : (
            <div className={s.empty}>
              {map.status === 'error' ? map.message
                : map.status === 'missing' ? 'This floor has no floor plan yet. An Admin uploads it in Store layout.'
                  : floors?.length === 0 ? 'No floor to show yet.'
                    : 'Loading floor plan…'}
            </div>
          )}
          {unplaced > 0 && <p className={s.muted}>{unplaced} camera{unplaced === 1 ? ' is' : 's are'} not placed on the floor plan yet.</p>}
        </div>
        {view === 'heatmap' ? <div className={s.coverageLegend}>
          <span>People/m²{crowd?.data?.settings && ` · ${formatWindow(crowd.data.settings.windowSeconds)} average`}</span>
          <ul className={s.legend} aria-label="Heatmap legend">
            {crowd?.data?.settings && crowdRanges(crowd.data.settings).map(({ level, label }) => <li key={level}><ZoneHeatSwatch level={level} />{label}</li>)}
            {crowd?.data && !crowd.data.settings && <li>Heatmap colors are not configured</li>}
            <li><ZoneHeatSwatch level={null} />No data</li>
          </ul>
        </div> : <div className={s.coverageLegend}>
          <span>Camera coverage</span>
          <ul className={s.legend} aria-label="Camera coverage legend">
            {([['covered', 'All cameras online'], ['degraded', 'Some cameras unavailable'], ['offline', 'No cameras online'], ['uncovered', 'No camera mapped']] as const).map(([status, label]) => (
              <li key={status}><span aria-hidden="true" className={`${s.swatch} ${s[`swatch-${COVERAGE[status].tone}`]}`} />{label}</li>
            ))}
          </ul>
        </div>}
      </section>

      <aside className={s.right}>
        {workspace === 'manager' && <section className={s.zoneCameraSection} aria-label="Cameras on this floor">
          <Overline>CAMERA STATUS</Overline>
          <div className={s.zoneCameraList}>
            {details.cameras.map(camera => <button key={camera.cameraId} className={s.zoneCameraRow}
              aria-label={`Inspect camera ${camera.code} details`} aria-pressed={selectedCameraId === camera.cameraId}
              onClick={() => { setSelectedZoneId(null); setSelectedCameraId(camera.cameraId); }}>
              <span><strong>{cameraName(camera)}</strong>{cameraCode(camera) && <small>{cameraCode(camera)}</small>}
                {(camera.mapX === null || camera.mapY === null) && <small>Not placed on floor plan</small>}</span>
              <Chip tone={healthTone(camera)} pill>{healthLabel(camera)}</Chip>
            </button>)}
            {!loading && !details.cameras.length && <p className={s.muted}>No cameras on this floor.</p>}
          </div>
          {selectedCamera && <ManagerCameraPopup camera={selectedCamera} zones={zonesForCamera(selectedCamera.cameraId, details)} onClose={() => setSelectedCameraId(null)} />}
          {!loading && selectedCameraId && !selectedCamera && <p role="status" className={s.muted}>Camera not found on this floor.</p>}
        </section>}
        {workspace !== 'manager' && selectedCamera && <CameraPopup
          camera={selectedCamera}
          zones={zonesForCamera(selectedCamera.cameraId, details)}
          onOpenLive={() => navigate(cameraPath(selectedCamera.cameraId))}
          onClose={() => setSelectedCameraId(null)}
        />}

        {selectedZone && heat && <section className={s.zoneCameraSection} aria-label="Crowd in selected zone">
          <Overline>CROWD</Overline>
          <dl className={s.facts}>
            <dt>People now</dt><dd>{heat.get(selectedZone.zoneId)?.peopleCount ?? 'No data'}</dd>
            <dt>Average</dt><dd>{heat.get(selectedZone.zoneId)?.averagePeople?.toFixed(1) ?? '—'}</dd>
            <dt>Density</dt><dd>{densityText(selectedZone, heat.get(selectedZone.zoneId)?.density)}</dd>
            <dt>Level</dt><dd>{levelText(heat.get(selectedZone.zoneId)?.level)}</dd>
          </dl>
        </section>}
        {selectedZone && <section className={s.zoneCameraSection} aria-label="Cameras in selected zone">
            <Overline>CAMERAS IN ZONE</Overline>
            {selectedZone ? (
              <>
                <p className={s.selectedZoneName}>{selectedZone.name}</p>
                <div className={s.zoneCameraList}>
                  {selectedZoneCameras.map((camera) => (
                    <button
                      key={camera.cameraId}
                      className={s.zoneCameraRow}
                      onClick={() => {
                        setSelectedCameraId(camera.cameraId);
                      }}
                    >
                      <span><strong>{cameraName(camera)}</strong>{cameraCode(camera) && <small>{cameraCode(camera)}</small>}</span>
                      <Chip tone={healthTone(camera)} pill>{healthLabel(camera)}</Chip>
                    </button>
                  ))}
                  {selectedZoneCameras.length === 0 && <p className={s.muted}>No cameras are mapped to this Zone.</p>}
                </div>
              </>
            ) : <p className={s.muted}>Select a Zone on the map or in the list to see its cameras.</p>}
          </section>}

        <Overline>ZONES</Overline>
        <div className={s.zoneList}>
          {details.zones.map((zone) => {
            const info = coverage.get(zone.zoneId);
            const meta = COVERAGE[info?.status ?? 'uncovered'];
            const active = zone.zoneId === selectedZoneId;
            return (
              <button
                key={zone.zoneId}
                className={`${s.zoneCard} ${heat ? '' : s[`zone-${meta.tone}`]} ${active ? s.zoneActive : ''}`}
                aria-pressed={active}
                onClick={() => {
                  setSelectedCameraId(null);
                  setSelectedZoneId(active ? null : zone.zoneId);
                }}
              >
                <span className={s.zoneHead}>
                  <strong>{zone.name}</strong>
                </span>
                {heat && zone.status === 'ACTIVE'
                  ? <span className={s.zoneMeta}>{crowdSummary(heat.get(zone.zoneId))}</span>
                  : zone.status === 'ACTIVE' && info?.onlineCount
                  ? <span className={s.zoneMeta}>{info.onlineCount} {info.onlineCount === 1 ? 'camera' : 'cameras'} online</span>
                  : <span className={s.zoneMeta}>{meta.label}</span>}
              </button>
            );
          })}
          {!loading && details.zones.length === 0 && <p className={s.muted}>No zones on this floor yet.</p>}
        </div>

      </aside>
      </div>
    </div>
  );

  if (workspace === 'admin') {
    return (
      <AdminLayout title="Live floor map" actions={actions}>
        <div className={s.adminWorkspace}>{content}</div>
      </AdminLayout>
    );
  }

  if (workspace === 'manager') {
    return (
      <ManagerLayout title="Floor map" actions={actions}>
        <div className={s.adminWorkspace}>{content}</div>
      </ManagerLayout>
    );
  }

  return <OperatorLayout title="Floor map" actions={actions}>{content}</OperatorLayout>;
}

const levelText = (level?: keyof typeof CROWD_LEVEL_LABEL | null) => (level ? CROWD_LEVEL_LABEL[level] : '—');
const densityText = (zone: ZoneRecord, density?: number | null) =>
  typeof density === 'number' ? formatDensity(density) : zone.areaM2 ? '—' : 'No zone area entered';

function ManagerCameraPopup({ camera, zones, onClose }: { camera: CameraRecord; zones: ZoneRecord[]; onClose: () => void }) {
  return (
    <div className={s.popup} role="dialog" aria-label={`Camera ${camera.code}`}>
      <div className={s.popupHead}>
        <div>
          <strong>{cameraName(camera)}</strong>
          {cameraCode(camera) && <small>{cameraCode(camera)}</small>}
        </div>
        <Chip tone={healthTone(camera)} pill>{healthLabel(camera)}</Chip>
        <button className={s.close} aria-label="Close camera details" onClick={onClose}>×</button>
      </div>
      <dl className={s.facts}>
        <dt>Zones</dt><dd>{zones.length ? zones.map((zone) => zone.name).join(', ') : 'Not mapped'}</dd>
        <dt>Last seen</dt><dd>{formatSeen(camera.lastSeenAt)}</dd>
        <dt>Floor plan</dt><dd>{camera.mapX === null || camera.mapY === null ? 'Not placed' : 'Placed'}</dd>
      </dl>
    </div>
  );
}

function CameraPopup({ camera, zones, onOpenLive, onClose }: { camera: CameraRecord; zones: ZoneRecord[]; onOpenLive: () => void; onClose: () => void }) {
  const [snapshot, setSnapshot] = useState<{ cameraId: string; url: string | null; failed: boolean } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;
    const refresh = () => {
      getCameraPreview(camera.cameraId, controller.signal)
        .then((blob) => {
          if (controller.signal.aborted) return;
          const nextUrl = URL.createObjectURL(blob);
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          objectUrl = nextUrl;
          setSnapshot({ cameraId: camera.cameraId, url: nextUrl, failed: false });
        })
        .catch(() => {
          if (!controller.signal.aborted) setSnapshot({ cameraId: camera.cameraId, url: null, failed: true });
        });
    };
    refresh();
    const timer = window.setInterval(refresh, SNAPSHOT_REFRESH_MS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [camera.cameraId]);

  const current = snapshot?.cameraId === camera.cameraId ? snapshot : null;

  return (
    <div className={s.popup} role="dialog" aria-label={`Camera ${camera.code}`}>
      <div className={s.popupHead}>
        <div>
          <strong>{cameraName(camera)}</strong>
          {cameraCode(camera) && <small>{cameraCode(camera)}</small>}
        </div>
        <Chip tone={healthTone(camera)} pill>{healthLabel(camera)}</Chip>
        <button className={s.close} aria-label="Close camera details" onClick={onClose}>×</button>
      </div>
      <span className={s.snapshotLabel}>Latest snapshot · refreshes every 10s</span>
      <div className={s.snapshot}>
        {current?.url ? <img src={current.url} alt={`Latest frame from ${camera.code}`} />
          : <span>{current?.failed ? 'Snapshot unavailable' : 'Loading snapshot…'}</span>}
      </div>
      <dl className={s.facts}>
        <dt>Zones</dt><dd>{zones.length ? zones.map((zone) => zone.name).join(', ') : 'Not mapped'}</dd>
        <dt>Last seen</dt><dd>{formatSeen(camera.lastSeenAt)}</dd>
      </dl>
      <Button block onClick={onOpenLive}>Open live</Button>
    </div>
  );
}
