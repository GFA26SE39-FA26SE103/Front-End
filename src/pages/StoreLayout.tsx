import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { listCameras, updateCamera, type CameraRecord, type CreateCameraRequest } from '../api/cameras';
import { ApiError } from '../api/client';
import {
  createZone,
  deleteZone,
  getFloorMap,
  listFloors,
  listSupermarkets,
  listZones,
  updateZone,
  uploadFloorMap,
  type FloorRecord,
  type SupermarketRecord,
  type ZoneRequest,
  type ZoneRecord,
} from '../api/floors';
import { AdminLayout } from '../components/AdminLayout';
import { CameraCoverageEditor } from '../components/CameraCoverageEditor';
import { cameraName, cameraCode } from '../components/cameraIdentity';
import { useConfirm } from '../components/ConfirmDialog';
import { Dialog } from '../components/Dialog';
import { FloorPlanSurface, type PlacementChange } from '../components/FloorPlanSurface';
import { FloorEditor } from '../components/FloorEditor';
import { ZoneAdjacencyEditor } from '../components/ZoneAdjacencyEditor';
import type { ZoneEditorSave } from '../components/ZoneEditorOverlay';
import { Icon } from '../components/Icon';
import { Button, CardHeader, Chip, Segmented } from '../components/ui';
import s from './StoreLayout.module.css';

const MAX_MAP_BYTES = 20 * 1024 * 1024;
const SUPPORTED_MAP_TYPES = new Set(['image/png', 'image/jpeg', 'application/pdf']);

type MapState =
  | { status: 'idle' | 'loading' | 'missing'; url: null; contentType: null; message?: string }
  | { status: 'ready'; url: string; contentType: string }
  | { status: 'error'; url: null; contentType: null; message: string };

const initialMapState: MapState = { status: 'idle', url: null, contentType: null };

// New cameras are registered on the Cameras page without a map position; Store layout only places them.
const isPlaced = (camera: Pick<CameraRecord, 'mapX' | 'mapY'>) => camera.mapX !== null && camera.mapY !== null;

function getSuggestedFloorNumber(floors: FloorRecord[]) {
  return floors
    .map((floor) => floor.floorNumber)
    .filter((number) => Number.isSafeInteger(number) && number > 0)
    .sort((a, b) => a - b)
    .reduce((next, number) => number === next ? next + 1 : next, 1);
}

export default function StoreLayout() {
  const [params, setParams] = useSearchParams();
  const requestedFloorId = params.get('floorId') ?? '';
  const requestedCameraId = params.get('cameraId') ?? '';
  const requestedZoneId = params.get('zoneId');
  const [initialZoneId, setInitialZoneId] = useState<string>();
  const [stores, setStores] = useState<SupermarketRecord[]>([]);
  const [floors, setFloors] = useState<FloorRecord[]>([]);
  const [floorEditor, setFloorEditor] = useState<FloorRecord | 'new' | null>(null);
  const [selectedFloorId, setSelectedFloorId] = useState<string | null>(null);
  const [zones, setZones] = useState<ZoneRecord[]>([]);
  const [cameras, setCameras] = useState<CameraRecord[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, PlacementChange>>({});
  const [mapState, setMapState] = useState<MapState>(initialMapState);
  const [mapVersion, setMapVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [cameraSelectionError, setCameraSelectionError] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [zoneToolbarHost, setZoneToolbarHost] = useState<HTMLDivElement | null>(null);
  const [listOpen, setListOpen] = useState(true);
  const [listTab, setListTab] = useState<'zones' | 'cameras'>(requestedCameraId ? 'cameras' : 'zones');
  const [focusedZoneId, setFocusedZoneId] = useState<string | undefined>(requestedZoneId ?? undefined);
  const focusedZone = zones.find(zone => zone.zoneId === focusedZoneId);
  const [zoneEditing, setZoneEditing] = useState(false);
  const [zoneSaving, setZoneSaving] = useState(false);
  const [coverageEditing, setCoverageEditing] = useState(false);
  const [nextZone, setNextZone] = useState<{ zoneId: string; floorId: string; name: string } | null>(null);
  const [nextCameraId, setNextCameraId] = useState('');
  const [coverageDirty, setCoverageDirty] = useState(false);
  const [coverageBusy, setCoverageBusy] = useState(false);
  const [adjacencyOpen, setAdjacencyOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      setLoading(true);
      setLoadError('');
      try {
        const loadedStores = await listSupermarkets(controller.signal);
        const loadedFloors = (await Promise.all(loadedStores.map((store) => listFloors(store.supermarketId, controller.signal)))).flat();
        if (controller.signal.aborted) return;
        setStores(loadedStores);
        setFloors(loadedFloors.sort((a, b) => a.floorNumber - b.floorNumber));
        setSelectedFloorId((current) => requestedFloorId ? loadedFloors.find(floor => floor.floorId === requestedFloorId)?.floorId ?? null : loadedFloors.some((floor) => floor.floorId === current) ? current : loadedFloors[0]?.floorId ?? null);
        if (requestedFloorId && !loadedFloors.some(f => f.floorId === requestedFloorId)) setLoadError('The requested floor was not found. Choose a floor from the list.');
      } catch (reason) {
        if (!controller.signal.aborted) setLoadError(messageOf(reason, 'Could not load the store layout.'));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [requestedFloorId]);

  useEffect(() => {
    if (!selectedFloorId) return;
    const controller = new AbortController();
    void (async () => {
      setDetailsLoading(true);
      setLoadError('');
      setCameraSelectionError('');
      try {
        const [loadedZones, loadedCameras] = await Promise.all([
          listZones(selectedFloorId, controller.signal),
          listCameras(selectedFloorId, controller.signal),
        ]);
        if (controller.signal.aborted) return;
        setZones(loadedZones);
        if (requestedZoneId && selectedFloorId === requestedFloorId) {
          if (loadedZones.some(zone => zone.zoneId === requestedZoneId)) {
            setInitialZoneId(requestedZoneId);
            setZoneEditing(true);
          } else setActionError('The requested zone was not found on this floor.');
        }
        setCameras(loadedCameras);
        setDrafts({});
        const targetCamera = selectedFloorId === requestedFloorId ? requestedCameraId : '';
        setSelectedCameraId((current) => targetCamera ? loadedCameras.find(camera => camera.cameraId === targetCamera)?.cameraId ?? null : loadedCameras.some((camera) => camera.cameraId === current) ? current : null);
        if (targetCamera && !loadedCameras.some(c => c.cameraId === targetCamera)) setCameraSelectionError('The requested camera was not found on this floor. Choose a camera from the list.');
      } catch (reason) {
        if (!controller.signal.aborted) setLoadError(messageOf(reason, 'Could not load floor details.'));
      } finally {
        if (!controller.signal.aborted) setDetailsLoading(false);
      }
    })();
    return () => controller.abort();
  }, [selectedFloorId, requestedFloorId, requestedCameraId, requestedZoneId]);

  useEffect(() => {
    if (!selectedFloorId) return;
    let disposed = false;
    let inFlight = false;
    let controller: AbortController | null = null;
    const refreshCameraStatus = async () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      controller = new AbortController();
      try {
        const records = await listCameras(selectedFloorId, controller.signal);
        if (!disposed && !controller.signal.aborted) {
          const healthById = new Map(records.map((record) => [record.cameraId, record]));
          setCameras((current) => current.map((camera) => {
            const refreshed = healthById.get(camera.cameraId);
            return refreshed ? { ...camera, healthStatus: refreshed.healthStatus, lastSeenAt: refreshed.lastSeenAt } : camera;
          }));
        }
      } catch {
        // Preserve the last known floor state until the next refresh succeeds.
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(() => void refreshCameraStatus(), 15000);
    return () => {
      disposed = true;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, [selectedFloorId]);

  const selectedFloor = floors.find((floor) => floor.floorId === selectedFloorId) ?? null;

  useEffect(() => {
    if (!selectedFloorId || !selectedFloor?.mapAssetUrl) return;
    const controller = new AbortController();
    const mapAssetUrl = selectedFloor.mapAssetUrl;
    let objectUrl: string | null = null;
    void (async () => {
      try {
        const blob = await getFloorMap(selectedFloorId, controller.signal);
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setMapState({ status: 'ready', url: objectUrl, contentType: blob.type || mapTypeFromUrl(mapAssetUrl) });
      } catch (reason) {
        if (controller.signal.aborted) return;
        if (reason instanceof ApiError && reason.status === 404) setMapState({ status: 'missing', url: null, contentType: null });
        else setMapState({ status: 'error', url: null, contentType: null, message: messageOf(reason, 'Could not load the floor plan.') });
      }
    })();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [mapVersion, selectedFloor?.mapAssetUrl, selectedFloorId]);

  const displayedCameras = useMemo(() => cameras.map((camera) => {
    const draft = drafts[camera.cameraId];
    return draft ? { ...camera, mapX: draft.x, mapY: draft.y, mapRotationDeg: draft.rotationDeg } : camera;
  }), [cameras, drafts]);
  const mapCameras = useMemo(() => displayedCameras.filter(isPlaced), [displayedCameras]);
  const listedCameras = useMemo(() => displayedCameras.filter((camera) => camera.status === 'ACTIVE'), [displayedCameras]);
  const selectedCamera = cameras.find((camera) => camera.cameraId === selectedCameraId) ?? null;
  const selectedDraft = selectedCameraId ? drafts[selectedCameraId] : undefined;
  const dirtyCameraIds = useMemo(() => new Set(Object.keys(drafts)), [drafts]);
  const otherFloorChangesBlocked = uploading || saving || zoneSaving || (zoneEditing && mapState.status === 'ready') || adjacencyOpen || dirtyCameraIds.size > 0;
  const floorChangesBlocked = otherFloorChangesBlocked || coverageEditing;

  // Checking permission must not clear flags: another guard may still reject dismissal.
  // The editor's stable notification setters receive false from its unmount cleanup.
  const { guardDiscard, confirmDialog } = useConfirm();
  const leaveCoverage = (action: () => void) => {
    if (coverageEditing && coverageBusy) return;
    guardDiscard(coverageEditing && coverageDirty, 'Your unsaved ROI or counter changes will be lost.', action);
  };

  const selectFloor = (floorId: string | null) => {
    if (otherFloorChangesBlocked) return;
    leaveCoverage(() => openFloor(floorId));
  };

  const openFloor = (floorId: string | null) => {
    setFocusedZoneId(undefined);
    if (floorId !== selectedFloorId) setMapState(initialMapState);
    setSelectedFloorId(floorId);
    setSelectedCameraId(null);
    setCameraSelectionError('');
    setInitialZoneId(undefined);
    setActionError('');
    setActionMessage('');
    setZoneEditing(false);
    setCoverageEditing(false);
    setAdjacencyOpen(false);
  };

  const uploadMap = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !selectedFloorId) return;
    setActionError('');
    setActionMessage('');
    if (!SUPPORTED_MAP_TYPES.has(file.type)) return setActionError('Choose a PNG, JPEG, or PDF floor plan.');
    if (file.size <= 0 || file.size > MAX_MAP_BYTES) return setActionError('Choose a non-empty floor plan of at most 20 MB.');
    setUploading(true);
    try {
      const result = await uploadFloorMap(selectedFloorId, file);
      setFloors((all) => all.map((floor) => floor.floorId === selectedFloorId ? {
        ...floor,
        mapAssetUrl: result.mapUrl,
        mapWidth: result.mapWidth,
        mapHeight: result.mapHeight,
      } : floor));
      setMapState({ status: 'loading', url: null, contentType: null });
      setMapVersion((value) => value + 1);
      setActionMessage('Floor plan uploaded.');
    } catch (reason) {
      setActionError(messageOf(reason, 'Could not upload the floor plan.'));
    } finally {
      setUploading(false);
    }
  };

  const changePlacement = (cameraId: string, placement: PlacementChange) => {
    setSelectedCameraId(cameraId);
    setDrafts((current) => ({ ...current, [cameraId]: placement }));
    setActionError('');
    setActionMessage('');
  };

  const savePlacement = async () => {
    if (!selectedCamera || !selectedDraft) return;
    if (!selectedCamera.installedAt || !selectedCamera.warrantyExpiresAt) {
      setActionError('This camera is missing installation or warranty metadata and cannot be updated safely.');
      return;
    }
    const request: CreateCameraRequest = {
      code: selectedCamera.code,
      name: selectedCamera.name,
      manufacturer: selectedCamera.manufacturer,
      model: selectedCamera.model,
      serialNumber: selectedCamera.serialNumber,
      installedAt: selectedCamera.installedAt,
      warrantyExpiresAt: selectedCamera.warrantyExpiresAt,
      mapX: selectedDraft.x,
      mapY: selectedDraft.y,
      mapRotationDeg: selectedDraft.rotationDeg,
      status: selectedCamera.status,
    };
    setSaving(true);
    setActionError('');
    setActionMessage('');
    try {
      const saved = await updateCamera(selectedCamera.cameraId, request);
      setCameras((all) => all.map((camera) => camera.cameraId === saved.cameraId ? saved : camera));
      setDrafts((current) => {
        const next = { ...current };
        delete next[saved.cameraId];
        return next;
      });
      setActionMessage('Camera placement saved.');
    } catch (reason) {
      setActionError(messageOf(reason, 'Could not save camera placement.'));
    } finally {
      setSaving(false);
    }
  };

  const placeCamera = (camera: CameraRecord) => {
    setSelectedCameraId(camera.cameraId);
    setDrafts((current) => ({ ...current, [camera.cameraId]: { x: 0.5, y: 0.5, rotationDeg: camera.mapRotationDeg ?? 0 } }));
    setActionError('');
    setActionMessage(`${camera.code} is in the centre of the map. Drag it into position, then save its placement.`);
  };

  const removePlacement = async () => {
    if (!selectedCamera) return;
    if (!selectedCamera.installedAt || !selectedCamera.warrantyExpiresAt) {
      setActionError('This camera is missing installation or warranty metadata and cannot be updated safely.');
      setRemoveConfirmOpen(false);
      return;
    }
    setRemoving(true);
    setActionError('');
    setActionMessage('');
    try {
      const saved = await updateCamera(selectedCamera.cameraId, {
        code: selectedCamera.code,
        name: selectedCamera.name,
        manufacturer: selectedCamera.manufacturer,
        model: selectedCamera.model,
        serialNumber: selectedCamera.serialNumber,
        installedAt: selectedCamera.installedAt,
        warrantyExpiresAt: selectedCamera.warrantyExpiresAt,
        mapX: null,
        mapY: null,
        mapRotationDeg: null,
        status: selectedCamera.status,
      });
      setCameras((all) => all.map((camera) => camera.cameraId === saved.cameraId ? saved : camera));
      setDrafts((current) => {
        const next = { ...current };
        delete next[saved.cameraId];
        return next;
      });
      setRemoveConfirmOpen(false);
      setActionMessage(`${saved.code} was removed from the map.`);
    } catch (reason) {
      setActionError(messageOf(reason, 'Could not remove the camera from the map.'));
    } finally {
      setRemoving(false);
    }
  };

  const saveZone = async (draft: ZoneEditorSave) => {
    if (!selectedFloorId) throw new Error('Select a floor before saving a zone.');
    const existing = draft.zoneId ? zones.find((zone) => zone.zoneId === draft.zoneId) : undefined;
    const request: ZoneRequest = {
      code: existing?.code ?? createZoneCode(draft.name, zones),
      name: draft.name,
      zoneType: draft.zoneType,
      mapPolygon: draft.mapPolygon,
      colorHex: draft.colorHex,
      status: existing?.status ?? 'ACTIVE',
      ...(draft.areaM2 !== undefined ? { areaM2: draft.areaM2 } : {}),
    };
    setZoneSaving(true);
    setActionError('');
    setActionMessage('');
    try {
      const saved = existing
        ? await updateZone(existing.zoneId, request)
        : await createZone(selectedFloorId, request);
      setZones((current) => [...current.filter((zone) => zone.zoneId !== saved.zoneId), saved]);
      setActionMessage(existing ? 'Zone updated.' : 'Zone saved.');
      if (!existing) { setFocusedZoneId(saved.zoneId); setNextZone({zoneId: saved.zoneId, floorId: saved.floorId, name: saved.name}); setNextCameraId(''); }
    } catch (reason) {
      const message = messageOf(reason, 'Could not save the zone.');
      setActionError(message);
      throw reason instanceof Error ? reason : new Error(message);
    } finally {
      setZoneSaving(false);
    }
  };

  const removeZone = async (zoneId: string) => {
    setZoneSaving(true);
    setActionError('');
    setActionMessage('');
    try {
      await deleteZone(zoneId);
      setZones(current => current.filter(zone => zone.zoneId !== zoneId));
      setActionMessage('Zone deleted.');
    } finally {
      setZoneSaving(false);
    }
  };

  return (
    <AdminLayout title="Store layout" actions={params.get('from') === 'monitoring' && requestedZoneId ? <a href={`/admin/ai-config?zoneId=${encodeURIComponent(requestedZoneId)}`}>Back to monitoring rules</a> : undefined}>
      <div className={s.page}>
      <div className={s.floorToolbar}>
        <Button variant="secondary" aria-expanded={listOpen} aria-controls="store-layout-list" onClick={() => setListOpen(open => !open)}>{listOpen ? 'Hide list' : 'Show list'}</Button>
        <div className={s.floorActions}>
          <Button disabled={loading || !stores[0] || floorChangesBlocked} onClick={() => setFloorEditor('new')}>Create floor</Button>
          <Button variant="secondary" disabled={loading || !selectedFloor || floorChangesBlocked} onClick={() => selectedFloor && setFloorEditor(selectedFloor)}>Edit floor</Button>
        </div>
        {floorChangesBlocked && <p className={s.meta}>Finish the current camera or zone edits before changing floors.</p>}
        {!loading && !floors.length && <p>{stores[0] ? 'No floors yet. Create the first floor, then upload its floor plan.' : 'No default store is configured. Contact support before adding floors.'}</p>}
        <label>Floor<select aria-label="Select floor" value={selectedFloorId ?? ''} disabled={loading} onChange={event => selectFloor(event.target.value)}>
          {!floors.length && <option value="">No floors</option>}
          {floors.map(floor => <option key={floor.floorId} value={floor.floorId}>{floor.name || `Floor ${floor.floorNumber}`}</option>)}
        </select></label>
            {selectedFloor && !coverageEditing && (
              <div className={s.canvasTools}>
                <Chip tone="neutral">{zones.length} zones</Chip>
                <Button
                  variant="secondary"
                  disabled={mapState.status !== 'ready'}
                  onClick={() => {
                    setFocusedZoneId(undefined);
                    setInitialZoneId(undefined);
                    if (!zoneEditing) setSelectedCameraId(null);
                    setZoneEditing(!zoneEditing);
                    setCoverageEditing(false);
                    setActionError('');
                    setActionMessage('');
                  }}
                >
                  {zoneEditing ? (initialZoneId ? 'Close editor' : 'Cancel drawing') : 'Add new zone'}
                </Button>
              </div>
            )}
      </div>
      <div className={s.layoutBody}>
      <section id="store-layout-list" aria-label="Floor objects" hidden={!listOpen} className={s.structure}>
        <Segmented value={listTab} onChange={setListTab} options={[{value:'zones',label:'Zones'},{value:'cameras',label:'Cameras'}]} />
        {listTab === 'zones' && <div className={s.cameraList} role="region" aria-label="Zones on this floor">
          {zones.map(zone => <button key={zone.zoneId} className={`${s.cameraRow} ${focusedZoneId === zone.zoneId ? s.activeRow : ''}`} disabled={coverageEditing || zoneSaving} onClick={() => { setFocusedZoneId(zone.zoneId); setSelectedCameraId(null); setInitialZoneId(zone.zoneId); setZoneEditing(true); }}>{zone.name}</button>)}
          {!zones.length && <p className={s.state}>No zones on this floor.</p>}
        </div>}
        <div hidden={listTab !== 'cameras'}>
        <div className={s.cameraList}>
          {detailsLoading ? <p className={s.state}>Loading cameras…</p> : listedCameras.map((camera) => (
            <button
              key={camera.cameraId}
              className={`${s.cameraRow} ${selectedCameraId === camera.cameraId ? s.activeRow : ''}`}
              onClick={() => leaveCoverage(() => {
                setFocusedZoneId(undefined);
                setSelectedCameraId(camera.cameraId);
                setCameraSelectionError('');
                setCoverageEditing(false);
              })}
              aria-pressed={selectedCameraId === camera.cameraId}
              aria-label={`${camera.code} ${camera.name}`}
              disabled={zoneEditing}
            >
              <Icon name="tree-camera" size={14} />
              <span><strong>{cameraName(camera)}</strong>{cameraCode(camera) && <small>{cameraCode(camera)}</small>}</span>
              {drafts[camera.cameraId] ? <i>Unsaved</i> : !isPlaced(camera) && <i className={s.notPlaced}>Not on map</i>}
            </button>
          ))}
          {!detailsLoading && listedCameras.length === 0 && <p className={s.state}>{cameras.length ? 'No active cameras on this floor.' : 'No cameras registered on this floor.'}</p>}
        </div>

        </div>
        <details className={s.source} open={!selectedFloor?.mapAssetUrl ? true : undefined}><summary>Floor plan</summary>
          {!selectedFloor?.mapAssetUrl && <p className={s.sourceName}>No floor plan uploaded</p>}
          {selectedFloor?.mapWidth && selectedFloor.mapHeight && <p className={s.meta}>{selectedFloor.mapWidth} × {selectedFloor.mapHeight} px</p>}
          <input
            ref={fileInput}
            className={s.fileInput}
            type="file"
            accept="image/png,image/jpeg,application/pdf"
            aria-label="Upload floor plan"
            disabled={!selectedFloor || uploading}
            onChange={uploadMap}
          />
          <Button variant="secondary" icon="upload" block disabled={!selectedFloor || uploading} onClick={() => fileInput.current?.click()}>
            {uploading ? 'Uploading…' : selectedFloor?.mapAssetUrl ? 'Replace floor plan' : 'Upload floor plan'}
          </Button>
          <p className={s.meta}>PNG, JPG, PDF · Max 20 MB</p>
        </details>
      </section>

      {floorEditor && stores[0] && <FloorEditor
        storeId={stores[0].supermarketId}
        floor={floorEditor === 'new' ? undefined : floorEditor}
        suggestedNumber={getSuggestedFloorNumber(floors)}
        onClose={() => setFloorEditor(null)}
        onSaved={saved => {
          const creating = floorEditor === 'new';
          setFloors(all => [...all.filter(f => f.floorId !== saved.floorId), saved].sort((a, b) => a.floorNumber - b.floorNumber));
          setFloorEditor(null);
          if (creating) selectFloor(saved.floorId);
          setActionMessage(creating ? 'Floor created. Upload its floor plan to continue setup.' : 'Floor details updated.');
        }}
        onDeleted={deleted => {
          const remaining = floors.filter(f => f.floorId !== deleted.floorId);
          setFloors(remaining);
          setFloorEditor(null);
          selectFloor(remaining[0]?.floorId ?? null);
          if (requestedFloorId === deleted.floorId) {
            const next = new URLSearchParams(params);
            next.delete('floorId');
            next.delete('cameraId');
            next.delete('zoneId');
            setParams(next, { replace: true });
          }
          setActionMessage(`Deleted floor "${deleted.name}".`);
        }}
      />}
      {adjacencyOpen && <ZoneAdjacencyEditor
        zones={zones} initialZoneId={focusedZoneId} mapWidth={Math.max(1, selectedFloor?.mapWidth ?? 1)} mapHeight={Math.max(1, selectedFloor?.mapHeight ?? 1)}
        onClose={() => setAdjacencyOpen(false)}
        onSaved={zoneName => {
          setActionError('');
          setActionMessage(`Zone adjacency saved for ${zoneName}.`);
        }}
      />}

      <div className={s.workspace}>
        <section className={s.canvas}>
          {coverageEditing && selectedCamera ? (
            <CameraCoverageEditor camera={selectedCamera} zones={zones} initialZoneId={initialZoneId} onClose={() => setCoverageEditing(false)}
              onDirtyChange={setCoverageDirty} onBusyChange={setCoverageBusy} />
          ) : <>
          <div className={s.canvasHeader}>
            <CardHeader
              title={selectedFloor?.name ?? 'Floor plan'}
            />

          </div>
          {mapState.status === 'ready' ? (
            <FloorPlanSurface compactZones
              mapUrl={mapState.url}
              mapContentType={mapState.contentType}
              cameras={mapCameras}
              selectedCameraId={selectedCameraId}
              dirtyCameraIds={dirtyCameraIds}
              onSelectCamera={id => { setSelectedCameraId(id); setCameraSelectionError(''); }}
              onChangePlacement={changePlacement}
              zones={zones}
              onSelectZone={coverageEditing || adjacencyOpen ? undefined : id => {
                setFocusedZoneId(id); setListTab('zones');
                setInitialZoneId(id);
                setZoneEditing(true);
                setSelectedCameraId(null);
                setActionError('');
                setActionMessage('');
              }}
              zoneEditor={zoneEditing ? { onEditAdjacency: id => { setFocusedZoneId(id); setAdjacencyOpen(true); }, toolbarContainer: zoneToolbarHost, onSelectZone: setFocusedZoneId, zones, initialZoneId, saving: zoneSaving, onSave: saveZone, onDelete: removeZone, onCancel: () => { setZoneEditing(false); setFocusedZoneId(undefined); setInitialZoneId(undefined); } } : undefined}
            />
          ) : mapState.status === 'loading' || (mapState.status === 'idle' && Boolean(selectedFloor?.mapAssetUrl)) ? (
            <div className={s.emptyPlan}><Icon name="scan" size={20} /><p>Loading floor plan…</p></div>
          ) : mapState.status === 'error' ? (
            <div className={s.emptyPlan}><p role="alert">{mapState.message}</p><Button variant="secondary" onClick={() => { setMapState({ status: 'loading', url: null, contentType: null }); setMapVersion((value) => value + 1); }}>Retry</Button></div>
          ) : (
            <div className={s.emptyPlan}>
              <Icon name="upload" size={20} />
              <p>Upload a floor plan before positioning cameras.</p>
              <Button variant="secondary" icon="upload" disabled={!selectedFloor} onClick={() => fileInput.current?.click()}>Upload floor plan</Button>
            </div>
          )}
          </>}
        </section>
        {(loadError || cameraSelectionError || actionError || actionMessage) && (
          <div className={s.feedback}>
            {loadError && <p className={s.error} role="alert">{loadError}</p>}
            {cameraSelectionError && <p className={s.error} role="alert">{cameraSelectionError}</p>}
            {actionError && <p className={s.error} role="alert">{actionError}</p>}
            {actionMessage && <p className={s.success} role="status">{actionMessage}</p>}
          </div>
        )}
      </div>

      {(focusedZone || zoneEditing) && !coverageEditing && <aside className={s.props} aria-label="Zone details">
        <div className={s.panelHeader}><CardHeader title={focusedZone?.name ?? 'New zone'} />
          <Button variant="secondary" disabled={zoneSaving} onClick={() => { setZoneEditing(false); setFocusedZoneId(undefined); setInitialZoneId(undefined); }}>Close panel</Button>
        </div>
        <div ref={setZoneToolbarHost} />
      {nextZone?.floorId === selectedFloorId && nextZone && <div className={s.nextStep}>
        <strong>{nextZone.name}</strong>
        <select aria-label="Camera for new zone" value={nextCameraId} onChange={event => setNextCameraId(event.target.value)}>
          <option value="">Choose camera</option>
          {cameras.filter(camera => camera.status === 'ACTIVE').map(camera => <option key={camera.cameraId} value={camera.cameraId}>{cameraName(camera)}</option>)}
        </select>
        <Button disabled={!nextCameraId || zoneSaving || coverageBusy} onClick={() => {
          setInitialZoneId(nextZone.zoneId); setSelectedCameraId(nextCameraId); setZoneEditing(false); setCoverageEditing(true); setNextZone(null);
        }}>Set camera coverage</Button>
      </div>}

        {focusedZone && !zoneEditing && <Button variant="secondary" disabled={zoneSaving} onClick={() => setAdjacencyOpen(true)}>Adjacent zones</Button>}
      </aside>}
      {selectedCamera && !zoneEditing && !coverageEditing && <aside className={s.props} aria-label="Camera details">
        <div className={s.panelHeader}><CardHeader title="Camera placement" />
          <Button variant="secondary" disabled={saving || removing} onClick={() => setSelectedCameraId(null)}>Close panel</Button>
        </div>
        <div className={s.cameraTitle}>
          <Icon name="camera-row" size={17} />
          <div><strong>{cameraName(selectedCamera)}</strong>{cameraCode(selectedCamera) && <small>{cameraCode(selectedCamera)}</small>}</div>
          <Chip tone={selectedCamera.healthStatus === 'ONLINE' ? 'success' : 'neutral'}>{selectedCamera.healthStatus}</Chip>
        </div>
        {selectedCamera.status === 'ACTIVE' && !isPlaced(selectedCamera) && !selectedDraft ? (
          <>
            <p className={s.placementHelp}>This camera is not on the map yet.</p>
            <Button block disabled={mapState.status !== 'ready'} onClick={() => placeCamera(selectedCamera)}>Place on map</Button>
          </>
        ) : null}
        <Button
          variant="secondary"
          block
          disabled={zones.length === 0}
          onClick={() => {
            setCoverageEditing(true);
            setActionError('');
            setActionMessage('');
          }}
        >
          Configure coverage
        </Button>
        {zones.length === 0 && <p className={s.placementHelp}>Create a zone on this floor before mapping camera coverage.</p>}
        {selectedDraft && <><p className={s.unsaved}>Unsaved placement</p>
        <div className={s.actions}>
          <Button variant="secondary" disabled={saving} onClick={() => {
            setActionMessage('');
            setDrafts((current) => {
              const next = { ...current };
              delete next[selectedCamera.cameraId];
              return next;
            });
          }}>{isPlaced(selectedCamera) ? 'Reset' : 'Cancel'}</Button>
          <Button disabled={saving} onClick={() => void savePlacement()}>{saving ? 'Saving…' : 'Save placement'}</Button>
        </div></>}
        {isPlaced(selectedCamera) && (
          <Button variant="dangerGhost" block disabled={saving || removing} onClick={() => setRemoveConfirmOpen(true)}>
            Remove from map
          </Button>
        )}
      </aside>}
      {confirmDialog}
      {selectedCamera && removeConfirmOpen && <Dialog title="Remove camera from map?" busy={removing} onClose={() => setRemoveConfirmOpen(false)}>
        <p className={s.placementHelp}><strong>{selectedCamera.code}</strong> will return to the “Not on map” list. Its camera record, connection settings and coverage configuration will be kept.</p>
        <div className={s.actions}>
          <Button variant="secondary" data-autofocus disabled={removing} onClick={() => setRemoveConfirmOpen(false)}>Cancel</Button>
          <Button variant="dangerGhost" disabled={removing} onClick={() => void removePlacement()}>{removing ? 'Removing…' : 'Remove from map'}</Button>
        </div>
      </Dialog>}
      </div>
      </div>
    </AdminLayout>
  );
}

function messageOf(reason: unknown, fallback: string) {
  return reason instanceof Error && reason.message ? reason.message : fallback;
}

function mapTypeFromUrl(url: string) {
  const path = url.split('?', 1)[0].toLowerCase();
  if (path.endsWith('.pdf')) return 'application/pdf';
  if (path.endsWith('.jpg') || path.endsWith('.jpeg')) return 'image/jpeg';
  return 'image/png';
}

function createZoneCode(name: string, zones: ZoneRecord[]) {
  const base = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 44) || 'ZONE';
  const used = new Set(zones.map((zone) => zone.code.toUpperCase()));
  if (!used.has(base)) return base;
  for (let suffix = 2; suffix <= 99999; suffix += 1) {
    const ending = `-${suffix}`;
    const candidate = `${base.slice(0, 50 - ending.length)}${ending}`;
    if (!used.has(candidate)) return candidate;
  }
  throw new Error('Could not generate a unique zone code.');
}
