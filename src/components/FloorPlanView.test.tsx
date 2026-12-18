import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FloorPlanView } from './FloorPlanView';
import s from './FloorPlanView.module.css';
const zone={zoneId:'z',floorId:'f',code:'Z',name:'Beverage',zoneType:'STORE_AISLE',mapPolygon:[{x:.1,y:.1},{x:.4,y:.1},{x:.4,y:.4},{x:.1,y:.4}],colorHex:null,minStaff:1,status:'ACTIVE',updatedAt:''};
const camera={cameraId:'c',floorId:'f',code:'C01',name:'Camera',manufacturer:null,model:null,serialNumber:null,installedAt:null,warrantyExpiresAt:null,mapX:.5,mapY:.5,mapRotationDeg:0,status:'ACTIVE',healthStatus:'HEALTHY',lastSeenAt:null};
const props={mapUrl:'/floor.png',mapContentType:'image/png',zones:[zone],cameras:[camera],zoneTone:()=> 'neutral' as const,cameraTone:()=> 'success' as const};
describe('FloorPlanView decluttering',()=>{
 it('reveals the zone label on hover and keeps selection available',()=>{
  const select=vi.fn();
  const clear=vi.fn();
  const {container}=render(<FloorPlanView {...props} onSelectZone={select} onClearSelection={clear}/>);
  const label=screen.getByRole('button',{name:'Beverage'});
  expect(label).not.toHaveClass(s.labelVisible);
  fireEvent.pointerEnter(container.querySelector('polygon')!);
  expect(label).toHaveClass(s.labelVisible);
  fireEvent.click(label);
  expect(select).toHaveBeenCalledWith('z');
  fireEvent.pointerLeave(container.querySelector('polygon')!);
  expect(label).not.toHaveClass(s.labelVisible);
  fireEvent.click(screen.getByAltText('Floor plan'));
  expect(clear).toHaveBeenCalledOnce();
 });
 it('shows selected labels and direction only for the selected camera',()=>{
  const {rerender}=render(<FloorPlanView {...props}/>);
  expect(screen.queryByTestId('camera-direction')).not.toBeInTheDocument();
  rerender(<FloorPlanView {...props} selectedCameraId="c" selectedZoneId="z" highlightedZoneIds={new Set(['z'])}/>);
  expect(screen.getByTestId('camera-direction')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Beverage'})).toHaveClass(s.labelVisible);
  rerender(<FloorPlanView {...props} compact/>);
  expect(screen.queryByRole('button',{name:'Beverage'})).not.toBeInTheDocument();
  expect(screen.queryByTestId('camera-direction')).not.toBeInTheDocument();
 });
});
