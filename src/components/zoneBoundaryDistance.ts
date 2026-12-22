import type { MapPoint } from '../api/floors';
const cross=(a:MapPoint,b:MapPoint,c:MapPoint)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
const pointDistance=(p:MapPoint,a:MapPoint,b:MapPoint)=>{
 const dx=b.x-a.x,dy=b.y-a.y,len=dx*dx+dy*dy;
 const t=len?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/len)):0;
 return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
};
/** Normalized coordinates are converted to floor-image pixels; never interpreted as metres. */
export function zoneBoundaryDistance(a:MapPoint[],b:MapPoint[],width=1,height=1){
 if(a.length<2||b.length<2)return Infinity;
 const scale=(p:MapPoint)=>({x:p.x*width,y:p.y*height});
 const aa=a.map(scale),bb=b.map(scale);let best=Infinity;
 for(let i=0;i<aa.length;i++)for(let j=0;j<bb.length;j++){
  const p=aa[i],q=aa[(i+1)%aa.length],r=bb[j],s=bb[(j+1)%bb.length];
  const c1=cross(p,q,r),c2=cross(p,q,s),c3=cross(r,s,p),c4=cross(r,s,q);
  if(c1*c2<0&&c3*c4<0)return 0;
  best=Math.min(best,pointDistance(p,r,s),pointDistance(q,r,s),pointDistance(r,p,q),pointDistance(s,p,q));
 }
 return best;
}
