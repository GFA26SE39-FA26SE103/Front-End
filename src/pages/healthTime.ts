export function healthOffset(value:string|undefined|null):string|undefined {
 return value?.match(/(Z|[+-]\d{2}:\d{2})$/)?.[1];
}
export function formatHealthTime(value:string|null|undefined,offset='Z') {
 if(!value||!healthOffset(value))return '—';
 const date=new Date(value);if(!Number.isFinite(date.getTime()))return '—';
 const match=/^([+-])(\d{2}):(\d{2})$/.exec(offset);
 const minutes=match?(match[1]==='-'?-1:1)*(Number(match[2])*60+Number(match[3])):0;
 return new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',hourCycle:'h12'}).formatToParts(new Date(date.getTime()+minutes*60000)).map(part=>part.type==='dayPeriod'?part.value.toUpperCase():part.value).join('');
}
