import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { listCameras } from '../../api/cameras';
import { loadStoreFloors } from './operatorData';
import OperatorSurveillance, { gridColumns, HIDDEN_STREAM_MS } from './OperatorSurveillance';
import { listIncidents, type IncidentRow } from '../../api/incidents';
import { listOperationalEvents, type OperationalEvent } from '../../api/operationalEvents';
const realtime = vi.hoisted(() => ({ listeners: new Set<(event: string) => void>() }));
vi.mock('../../realtime/operations', () => ({ REALTIME_RECONCILE_MS: 30000, isRealtimeConnected: () => true,
 subscribeRealtime: (listener: (event: string) => void) => { realtime.listeners.add(listener); return () => realtime.listeners.delete(listener); } }));
vi.mock('../../api/incidents', () => ({ listIncidents: vi.fn() }));
vi.mock('../../api/operationalEvents', () => ({ listOperationalEvents: vi.fn() }));
vi.mock('../../api/cameras',()=>({listCameras:vi.fn()}));
vi.mock('./operatorData',()=>({loadStoreFloors:vi.fn(),healthLabel:()=> 'Healthy',healthTone:()=> 'success',messageOf:()=> 'Could not refresh cameras.'}));
vi.mock('../../components/OperatorLayout',()=>({OperatorLayout:({actions,children}:{actions?:React.ReactNode;children:React.ReactNode})=><div>{actions}{children}</div>}));
const starts=vi.fn();
vi.mock('../../components/CameraLivePreview',()=>({CameraLivePreview:({cameraId,enabled,onStateChange}:{cameraId:string;enabled:boolean;onStateChange?:(state:string)=>void})=>{starts(cameraId);return <div data-testid="camera-player" data-enabled={enabled} onDoubleClick={()=>onStateChange?.('error')}>{cameraId}</div>;}}));
const camera=(id:number,status='ACTIVE')=>({cameraId:`camera-${id}`,floorId:'floor-1',code:`C${String(id).padStart(3,'0')}`,name:`Camera ${id}`,status,manufacturer:null,model:null,serialNumber:null,installedAt:null,warrantyExpiresAt:null,mapX:null,mapY:null,mapRotationDeg:null,healthStatus:'HEALTHY',lastSeenAt:null});
const incident: IncidentRow = { incidentId: 'incident-1', title: 'Spill', description: null, sourceType: 'AI_DETECTION', incidentTypeCode: 'SPILL', incidentTypeName: 'Spill',
 zoneId: 'zone-1', zoneName: 'Aisle', status: 'OPEN', statusReason: null, createdAt: '', updatedAt: '', closedAt: null, mitigatedAt: null,
 resolutionDeadlineAt: null, slaPriorityCode: 'HIGH', isOpen: true, mandatoryTasks: 0, verifiedMandatoryTasks: 0, tasks: [],
 detection: { cameraId: 'camera-2', cameraName: 'Camera 2', detectedAt: '', lastObservedAt: '', endedAt: null, confidence: .9, method: 'SPILL', hasEvidence: false } };
const event: OperationalEvent = { eventId: 'event-1', sourceCode: 'EVT-1', eventTypeId: 'type-1', eventTypeCode: 'CONGESTION', eventTypeName: 'Congestion', zoneId: 'zone-1', zoneName: 'Aisle',
 cameraId: 'camera-1', cameraCode: 'C001', cameraName: 'Camera 1', priority: 'CRITICAL', status: 'ACTIVE', metricValue: 4, measurementType: 'PEOPLE_COUNT',
 detectedAt: '', lastObservedAt: '', clearedAt: null, updatedAt: '', taskCount: 1 };
const eventPage = (items: OperationalEvent[] = [], totalCount = items.length) => ({ items, totalCount, page: 1, pageSize: 100, generatedAt: '', timeZone: 'UTC' });
describe('Surveillance',()=>{
 beforeEach(()=>{vi.clearAllMocks();
  vi.mocked(listIncidents).mockResolvedValue([]); vi.mocked(listOperationalEvents).mockResolvedValue(eventPage());
  vi.mocked(loadStoreFloors).mockResolvedValue({stores:[],floors:[{floorId:'floor-1',name:'Retail',supermarketId:'s',floorNumber:1,status:'ACTIVE',mapAssetUrl:null,mapWidth:null,mapHeight:null}]});});
 it('links current activity to the exact source camera without inferring staff reports from a shared zone', async () => {
  vi.mocked(listCameras).mockResolvedValue([camera(1), camera(2), camera(3)]);
  vi.mocked(listOperationalEvents).mockResolvedValue(eventPage([event]));
  vi.mocked(listIncidents).mockResolvedValue([incident, { ...incident, incidentId: 'staff-report', detection: null, sourceType: 'STAFF_REPORTED' }]);
  render(<MemoryRouter><OperatorSurveillance /></MemoryRouter>);
  const first = within(await screen.findByRole('region', { name: 'Camera 1' }));
  await waitFor(() => expect(first.getByRole('link', { name: '1 active event' })).toHaveAttribute('href', '/operator/events/event-1'));
  expect(within(screen.getByRole('region', { name: 'Camera 2' })).getByRole('link', { name: '1 open incident' })).toHaveAttribute('href', '/operator/incidents/incident-1');
  expect(within(screen.getByRole('region', { name: 'Camera 3' })).queryByRole('link')).not.toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Work to review' })).not.toBeInTheDocument();
  expect(listOperationalEvents).toHaveBeenCalledTimes(1);
  expect(listIncidents).toHaveBeenCalledTimes(1);
 });
 it('does not turn a failed activity request into a stale camera marker', async () => {
  vi.mocked(listCameras).mockResolvedValue([camera(1)]);
  vi.mocked(listOperationalEvents).mockResolvedValue(eventPage([event]));
  render(<MemoryRouter><OperatorSurveillance /></MemoryRouter>);
  await screen.findByRole('link', { name: '1 active event' });
  vi.mocked(listOperationalEvents).mockRejectedValue(new Error('Offline'));
  vi.mocked(listIncidents).mockRejectedValue(new Error('Offline'));
  await act(async () => { realtime.listeners.forEach(listener => listener('resync')); });
  expect(await screen.findByRole('button', { name: 'Retry activity' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: '1 active event' })).not.toBeInTheDocument();
 });
 it('discloses capped results rather than claiming complete camera coverage', async () => {
  vi.mocked(listCameras).mockResolvedValue([camera(1), camera(2)]);
  vi.mocked(listOperationalEvents).mockResolvedValue(eventPage([event], 101));
  vi.mocked(listIncidents).mockResolvedValue(Array.from({ length: 200 }, (_, i) => ({ ...incident, incidentId: String(i) })));
  render(<MemoryRouter><OperatorSurveillance /></MemoryRouter>);
  expect(await screen.findByRole('link', { name: '200 open incidents' })).toBeInTheDocument();
  expect(screen.getByText(/Camera markers may be incomplete/)).toBeInTheDocument();
 });
 it('keeps streams through a short tab switch, stops them later and restarts only a dropped one', async () => {
  vi.mocked(listCameras).mockResolvedValue([camera(1), camera(2)]);
  render(<MemoryRouter><OperatorSurveillance /></MemoryRouter>);
  await waitFor(() => expect(screen.getAllByTestId('camera-player')).toHaveLength(2));
  const players = screen.getAllByTestId('camera-player');
  let hidden = false;
  const spy = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  const show = (visible: boolean) => { hidden = !visible; fireEvent(document, new Event('visibilitychange')); };
  vi.useFakeTimers();
  try {
   show(false);
   act(() => { vi.advanceTimersByTime(HIDDEN_STREAM_MS - 1000); });
   expect(players[0]).toHaveAttribute('data-enabled', 'true');
   show(true);
   act(() => { vi.advanceTimersByTime(2000); });
   expect(screen.getAllByTestId('camera-player')).toEqual(players);
   expect(players[0]).toHaveAttribute('data-enabled', 'true');
   show(false);
   act(() => { vi.advanceTimersByTime(HIDDEN_STREAM_MS); });
   expect(players[0]).toHaveAttribute('data-enabled', 'false');
   show(true);
   expect(players[0]).toHaveAttribute('data-enabled', 'true');
   fireEvent.doubleClick(players[0]);
   show(false);
   show(true);
   expect(screen.getAllByTestId('camera-player')[0]).not.toBe(players[0]);
   expect(screen.getAllByTestId('camera-player')[1]).toBe(players[1]);
  } finally { vi.useRealTimers(); spy.mockRestore(); }
 });
 it('refreshes activity from push without replacing the existing video player', async () => {
  vi.mocked(listCameras).mockResolvedValue([camera(1), camera(2)]);
  render(<MemoryRouter><OperatorSurveillance /></MemoryRouter>);
  await waitFor(() => expect(screen.getAllByTestId('camera-player')).toHaveLength(2));
  const player = screen.getAllByTestId('camera-player')[0];
  vi.mocked(listOperationalEvents).mockResolvedValue(eventPage([event]));
  vi.mocked(listIncidents).mockResolvedValue([incident]);
  await act(async () => { realtime.listeners.forEach(listener => { listener('events'); listener('incidents'); }); });
  await screen.findByRole('link', { name: '1 active event' });
  await screen.findByRole('link', { name: '1 open incident' });
  expect(screen.getAllByTestId('camera-player')[0]).toBe(player);
 });
 it.each([[1,1],[4,2],[6,3],[7,3],[8,3],[9,3],[10,4],[11,4],[12,4],[30,4]])('uses dynamic columns for %i cameras',(count,columns)=>expect(gridColumns(count)).toBe(columns));
 it('renders active cameras and expands the existing player without mounting a duplicate',async()=>{
  vi.mocked(listCameras).mockResolvedValue([camera(1),camera(2),camera(3,'INACTIVE')]);
  render(<MemoryRouter><OperatorSurveillance/></MemoryRouter>);
  await waitFor(()=>expect(screen.getAllByTestId('camera-player')).toHaveLength(2));
  const player=screen.getAllByTestId('camera-player')[0];
  fireEvent.click(screen.getByRole('button',{name:'Expand Camera 1'}));
  expect(screen.getAllByTestId('camera-player')).toHaveLength(2);
  expect(screen.getAllByTestId('camera-player')[0]).toBe(player);
  fireEvent.keyDown(window,{key:'Escape'});
  expect(screen.getByRole('button',{name:'Expand Camera 1'})).toBeInTheDocument();
 });
 it.each([
  ['the Close button',()=>fireEvent.click(screen.getByRole('button',{name:'Close Camera 1'}))],
  ['Escape',()=>fireEvent.keyDown(window,{key:'Escape'})],
  ['a click outside',()=>fireEvent.click(screen.getByTestId('camera-backdrop'))],
 ])('closes the enlarged camera with %s',async(_,close)=>{
  vi.mocked(listCameras).mockResolvedValue([camera(1),camera(2)]);
  render(<MemoryRouter><OperatorSurveillance/></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button',{name:'View Camera 1'}));
  expect(screen.getByRole('button',{name:'Close Camera 1'})).toBeInTheDocument();
  close();
  expect(screen.queryByTestId('camera-backdrop')).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Expand Camera 1'})).toBeInTheDocument();
 });
 it('opens monitoring from the expanded tile and restores floor and page on return',async()=>{
  vi.mocked(listCameras).mockResolvedValue(Array.from({length:13},(_,i)=>camera(i+1)));
  function MonitoringDestination(){const {state}=useLocation();return <Link to={state.detailOrigin}>Back to surveillance</Link>;}
  render(<MemoryRouter initialEntries={['/operator/surveillance']}><Routes>
   <Route path="/operator/surveillance" element={<OperatorSurveillance/>}/>
   <Route path="/operator/cameras/:cameraId" element={<MonitoringDestination/>}/>
  </Routes></MemoryRouter>);
  await waitFor(()=>expect(screen.getAllByTestId('camera-player')).toHaveLength(12));
  expect(screen.queryByRole('link',{name:'Open monitoring'})).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox',{name:'Floor'}),{target:{value:'floor-1'}});
  fireEvent.click(screen.getByRole('button',{name:'Next'}));
  const player=screen.getByTestId('camera-player');
  fireEvent.click(screen.getByRole('button',{name:'Expand Camera 13'}));
  expect(screen.getByTestId('camera-player')).toBe(player);
  expect(screen.getByRole('link',{name:'Open monitoring'})).toHaveAttribute('href','/operator/cameras/camera-13');
  fireEvent.click(screen.getByRole('link',{name:'Open monitoring'}));
  expect(screen.getByRole('link',{name:'Back to surveillance'})).toHaveAttribute('href','/operator/surveillance?floorId=floor-1&page=2');
  fireEvent.click(screen.getByRole('link',{name:'Back to surveillance'}));
  await waitFor(()=>expect(screen.getByTestId('camera-player')).toHaveTextContent('camera-13'));
  expect(screen.getByRole('combobox',{name:'Floor'})).toHaveValue('floor-1');
  expect(screen.getByText('2 / 2')).toBeInTheDocument();
 });
 it('does not repeat the camera code when it is also the camera name',async()=>{
  vi.mocked(listCameras).mockResolvedValue([{...camera(1),name:'C001'}]);
  render(<MemoryRouter><OperatorSurveillance/></MemoryRouter>);
  await screen.findByTestId('camera-player');
  expect(screen.getAllByText('C001')).toHaveLength(1);
 });
 it('falls back to the first page for an invalid page parameter',async()=>{
  vi.mocked(listCameras).mockResolvedValue(Array.from({length:13},(_,i)=>camera(i+1)));
  render(<MemoryRouter initialEntries={['/operator/surveillance?page=-9']}><OperatorSurveillance/></MemoryRouter>);
  await waitFor(()=>expect(screen.getAllByTestId('camera-player')).toHaveLength(12));
  expect(screen.getByText('1 / 2')).toBeInTheDocument();
 });
 it('caps concurrent players and paginates additional cameras',async()=>{
  vi.mocked(listCameras).mockResolvedValue(Array.from({length:13},(_,i)=>camera(i+1)));
  render(<MemoryRouter><OperatorSurveillance/></MemoryRouter>);
  await waitFor(()=>expect(screen.getAllByTestId('camera-player')).toHaveLength(12));
  fireEvent.click(screen.getByRole('button',{name:'Next'}));
  expect(screen.getAllByTestId('camera-player')).toHaveLength(1);
 });
});
