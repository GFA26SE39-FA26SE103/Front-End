import { useId, useState } from 'react';
export function SlaDurationInput({label,value,onChange}:{label:string;value:string;onChange:(seconds:string)=>void}) {
 const [unit,setUnit]=useState('1');const id=useId();
 const units=[{value:'1',label:'seconds'},{value:'60',label:'minutes'},{value:'3600',label:'hours'}];
 const name=units.find(item=>item.value===unit)!.label;
 return <div><label htmlFor={id}>{label}</label><div style={{display:'flex',gap:8}}><input id={id} aria-label={`${label} (${name})`} type="number" min={1/Number(unit)} step="any" value={value===''?'':Number(value)/Number(unit)} onChange={e=>onChange(e.target.value===''?'':String(Number(e.target.value)*Number(unit)))}/><select aria-label={`${label} unit`} value={unit} onChange={e=>setUnit(e.target.value)}>{units.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></div></div>;
}
