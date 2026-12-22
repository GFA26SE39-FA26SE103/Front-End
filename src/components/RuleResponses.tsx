import { useEffect, useState } from 'react';
import { listResponsePolicies, type ResponsePolicy } from '../api/responsePolicies';
import type { TaskType } from '../api/taskTypes';
import { Button } from './ui';
export function RuleResponses({ruleId, revision, tasks}:{ruleId:string;revision:number;tasks:TaskType[]}) {
 const [policies,setPolicies]=useState<ResponsePolicy[]>();
 const [failed,setFailed]=useState(false);
 const [retry,setRetry]=useState(0);
 useEffect(()=>{const controller=new AbortController();setPolicies(undefined);setFailed(false);
  listResponsePolicies(ruleId,controller.signal).then(rows=>{if(!controller.signal.aborted)setPolicies(rows);},()=>{if(!controller.signal.aborted)setFailed(true);});
  return ()=>controller.abort();
 },[ruleId,revision,retry]);
 if(failed)return <div role="status">Could not load responses. <Button variant="secondary" onClick={()=>setRetry(n=>n+1)}>Retry responses</Button></div>;
 if(!policies)return <p role="status">Loading responses…</p>;
 const describe=(level:'WARNING'|'CRITICAL')=>{
  const matches=policies.filter(p=>p.eventPriority===level);
  if(!matches.length)return 'Not configured';
  if(matches.length>1)return 'Needs setup — multiple policies';
  const p=matches[0];
  if(!p.isEnabled)return 'Disabled';
  if(!p.action)return 'Needs setup — no action';
  if(!p.action.isEnabled)return 'Disabled';
  if(p.action.executionMode!=='AUTOMATIC')return 'Needs setup — action is not automatic';
  if(level==='WARNING')return p.action.actionType==='NOTIFY_OPERATOR' ? 'Notify Operator' : 'Needs setup — unsupported notification action';
  if(p.action.actionType!=='CREATE_OPERATIONAL_TASK'||!p.action.taskTypeCode)return 'Needs setup — no valid task action';
  const task=tasks.find(t=>t.code===p.action!.taskTypeCode);
  const name=task?.name ?? 'Task type unavailable';
  const blocked=p.issues.some(issue=>!['CONFIGURATION_NOT_ACTIVE','RULE_DISABLED'].includes(issue));
  return `Create task: ${name}${blocked || !task || task.status!=='ACTIVE' ? ' · Needs setup' : ''}`;
 };
 return <div><div><strong>Warning → </strong>{describe('WARNING')}</div><div><strong>Critical → </strong>{describe('CRITICAL')}</div></div>;
}
