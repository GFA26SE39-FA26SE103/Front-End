import { describe, expect, it } from 'vitest';
import { zoneBoundaryDistance } from './zoneBoundaryDistance';
const rect=(x:number,y:number,w:number,h:number)=>[{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}];
describe('Zone boundary distance',()=>{
 it('uses edges rather than centres',()=>expect(zoneBoundaryDistance(rect(0,0,.1,.9),rect(.11,0,.1,.1))).toBeCloseTo(.01));
 it('handles touching and crossing polygons',()=>{expect(zoneBoundaryDistance(rect(0,0,.2,.2),rect(.2,0,.2,.2))).toBe(0);expect(zoneBoundaryDistance(rect(0,.1,.8,.1),rect(.3,0,.1,.8))).toBe(0);});
 it('accounts for image aspect ratio and missing geometry',()=>{expect(zoneBoundaryDistance(rect(0,0,.1,.1),rect(.2,0,.1,.1),1000,500)).toBeCloseTo(100);expect(zoneBoundaryDistance([],rect(0,0,.1,.1))).toBe(Infinity);});
});
