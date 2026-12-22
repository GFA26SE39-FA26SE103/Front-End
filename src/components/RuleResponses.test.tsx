import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { listResponsePolicies, type ResponsePolicy } from '../api/responsePolicies';
import { RuleResponses } from './RuleResponses';
vi.mock('../api/responsePolicies',()=>({listResponsePolicies:vi.fn()}));
const policy=(level:'WARNING'|'CRITICAL',enabled=true):ResponsePolicy=>({policyId:level,ruleId:'r',eventPriority:level,isEnabled:enabled,version:1,updatedAt:'',readyForAutomaticTask:true,issues:[],action:{actionId:level,isEnabled:true,actionType:level==='WARNING'?'NOTIFY_OPERATOR':'CREATE_OPERATIONAL_TASK',executionMode:'AUTOMATIC',taskTypeCode:level==='CRITICAL'?'TT-1':null,title:null,instructions:null}});
const tasks=[{taskTypeId:'t',code:'TT-1',name:'Manage crowding',description:null,status:'ACTIVE' as const,requiredSpecialtyId:null}];
describe('Rule response summary',()=>{
 beforeEach(()=>vi.clearAllMocks());
 it('shows the saved warning action and critical task name',async()=>{vi.mocked(listResponsePolicies).mockResolvedValue([policy('WARNING'),policy('CRITICAL')]);render(<RuleResponses ruleId="r" revision={0} tasks={tasks}/>);expect(await screen.findByText('Notify Operator')).toBeInTheDocument();expect(await screen.findByText('Create task: Manage crowding')).toBeInTheDocument();});
 it('does not invent an enabled response when disabled or missing',async()=>{vi.mocked(listResponsePolicies).mockResolvedValue([policy('WARNING',false)]);render(<RuleResponses ruleId="r" revision={0} tasks={tasks}/>);expect(await screen.findByText('Disabled')).toBeInTheDocument();expect(screen.getByText('Not configured')).toBeInTheDocument();});
 it('reports load failure instead of claiming nothing is configured',async()=>{vi.mocked(listResponsePolicies).mockRejectedValue(new Error('offline'));render(<RuleResponses ruleId="r" revision={0} tasks={tasks}/>);expect(await screen.findByRole('button',{name:'Retry responses'})).toBeInTheDocument();expect(screen.queryByText('Not configured')).not.toBeInTheDocument();});
});
