import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { listCameras } from '../../api/cameras';
import { loadStoreFloors } from './operatorData';
import OperatorSurveillance, { gridColumns } from './OperatorSurveillance';
vi.mock('../../api/cameras',()=>({listCameras:vi.fn()}));
vi.mock('./operatorData',()=>({loadStoreFloors:vi.fn(),healthLabel:()=> 'Healthy',healthTone:()=> 'success',messageOf:()=> 'Could not refresh cameras.'}));
vi.mock('../../components/OperatorLayout',()=>({OperatorLayout:({children}:{children:React.ReactNode})=><div>{children}</div>}));
const starts=vi.fn();
vi.mock('../../components/CameraLivePreview',()=>({CameraLivePreview:({cameraId}:{cameraId:string})=>{starts(cameraId);return <div data-testid="camera-player">{cameraId}</div>;}}));
const camera=(id:number,status='ACTIVE')=>({cameraId:`camera-${id}`,floorId:'floor-1',code:`C${String(id).padStart(3,'0')}`,name:`Camera ${id}`,status,manufacturer:null,model:null,serialNumber:null,installedAt:null,warrantyExpiresAt:null,mapX:null,mapY:null,mapRotationDeg:null,healthStatus:'HEALTHY',lastSeenAt:null});
describe('Surveillance',()=>{
 beforeEach(()=>{vi.clearAllMocks();vi.mocked(loadStoreFloors).mockResolvedValue({stores:[],floors:[{floorId:'floor-1',name:'Retail',supermarketId:'s',floorNumber:1,status:'ACTIVE',mapAssetUrl:null,mapWidth:null,mapHeight:null}]});});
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
 it('caps concurrent players and paginates additional cameras',async()=>{
  vi.mocked(listCameras).mockResolvedValue(Array.from({length:13},(_,i)=>camera(i+1)));
  render(<MemoryRouter><OperatorSurveillance/></MemoryRouter>);
  await waitFor(()=>expect(screen.getAllByTestId('camera-player')).toHaveLength(12));
  fireEvent.click(screen.getByRole('button',{name:'Next'}));
  expect(screen.getAllByTestId('camera-player')).toHaveLength(1);
 });
});
