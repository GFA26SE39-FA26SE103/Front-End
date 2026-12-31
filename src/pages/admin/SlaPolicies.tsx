import { SlaDurationInput } from '../../components/SlaDurationInput';
import { useConfirm } from '../../components/ConfirmDialog';
import { displayStatus } from '../../displayStatus';
import { ConfigFreshnessNotice } from '../../realtime/ConfigFreshnessNotice';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { listStaffSpecialties, type StaffSpecialtyRecord } from '../../api/accounts';
import { listIncidentTypes } from '../../api/monitoring';
import { listTaskTypes, listTaskTypeSpecialtyRules, saveTaskTypeSpecialtyRule, type TaskTypeSpecialtyRule } from '../../api/taskTypes';
import {
  getSlaEscalation, listOperationalEventSlaPolicies, listSlaPolicies, listTaskTypeSlaPolicies, saveOperationalEventSlaPolicy, saveSlaEscalation,
  saveSlaPolicy, saveTaskTypeSlaPolicy, slaPriorities, type EscalationRole, type SlaEscalation, type SlaPolicySummary, type SlaPriority, type SlaTimingSave,
} from '../../api/slaPolicies';
import { AdminLayout } from '../../components/AdminLayout';
import { Dialog } from '../../components/Dialog';
import { Pager } from '../../components/Pager';
import { pageCount } from '../../components/paging';
import { Button, Card, CardHeader, Chip, SearchBox, Segmented, Select, Toggle } from '../../components/ui';
import { duration } from './slaFormat';
import { SlaHistory } from './SlaHistory';
import s from './SlaPolicies.module.css';

/** L1: SLA timing (priority, response, resolution, offer timeout, warning %) and escalation routing for every SLA scope. */
type Scope = 'EVENT' | 'TASK' | 'INCIDENT';
type StatusFilter = 'ALL' | 'ACTIVE' | 'DISABLED' | 'MISSING' | 'ATTENTION';
type Row = { id: string; code: string; name: string; detail: string; policy: SlaPolicySummary | null; issues: string[]; specialty?: string; rule?: TaskTypeSpecialtyRule };
type Draft = { isEnabled: boolean; priorityCode: SlaPriority; responseTargetSec: string; resolutionTargetSec: string; offerTimeoutSec: string; warningPercent: string };
const scopes: { id: Scope; label: string }[] = [
  { id: 'EVENT', label: 'Operational events' },
  { id: 'INCIDENT', label: 'Incident types' },
  { id: 'TASK', label: 'Task types' },
];
const PAGE_SIZE = 10;
const roles: EscalationRole[] = ['OPERATOR', 'MANAGER'];
const emptyDraft: Draft = { isEnabled: true, priorityCode: 'HIGH', responseTargetSec: '120', resolutionTargetSec: '1200', offerTimeoutSec: '60', warningPercent: '80' };
const issueLabels: Record<string, string> = {
  POLICY_MISSING: 'Not configured', POLICY_AMBIGUOUS: 'More than one policy — needs cleanup', POLICY_DISABLED: 'Disabled',
  PRIORITY_INVALID: 'Invalid priority', TIMING_INVALID: 'Invalid timing',
};
const toDraft = (policy: SlaPolicySummary | null): Draft => policy ? {
  isEnabled: policy.isEnabled, priorityCode: policy.priorityCode, responseTargetSec: String(policy.responseTargetSec),
  resolutionTargetSec: String(policy.resolutionTargetSec), offerTimeoutSec: String(policy.offerTimeoutSec), warningPercent: String(policy.warningPercent),
} : emptyDraft;
function problem(reason: unknown) {
  if (reason instanceof ApiError) {
    if (reason.code === 'SLA_POLICY_VERSION_CONFLICT') return 'This policy changed elsewhere. Reload saved data, review it and save again.';
    if (reason.status === 403) return 'Only an Administrator can manage SLA policies.';
    return reason.message;
  }
  return reason instanceof Error ? reason.message : 'The request could not be completed.';
}

export function specialtyLabel(rule: TaskTypeSpecialtyRule | undefined, catalog: StaffSpecialtyRecord[]) {
  if (!rule) return 'Unavailable';
  if (rule.anySpecialty) return 'Any specialty';
  const names = rule.specialtyIds.map(id => catalog.find(item => item.specialtyId === id)).filter(item => !!item).map(item => item.name);
  return names.length ? names.join(', ') : 'Unavailable';
}

type Loaded = Record<Scope, Row[]> & { specialties: StaffSpecialtyRecord[]; rulesUnavailable: boolean };
/** Eligible-staff rules, or read-only catalogue specialties when the backend does not offer the rules API yet. */
async function loadRules(signal?: AbortSignal): Promise<{ rules: TaskTypeSpecialtyRule[]; unavailable: boolean }> {
  try { return { rules: await listTaskTypeSpecialtyRules(signal), unavailable: false }; }
  catch (cause) {
    if (signal?.aborted) throw cause;
    const types = await listTaskTypes(signal).catch(() => []);
    return { unavailable: true, rules: types.map(type => ({ taskTypeId: type.taskTypeId, code: type.code, name: type.name,
      requiredSpecialtyId: type.requiredSpecialtyId, anySpecialty: type.requiredSpecialtyId === null, specialtyIds: type.requiredSpecialtyId ? [type.requiredSpecialtyId] : [], usesDefault: true, updatedAt: null })) };
  }
}
async function loadRows(signal?: AbortSignal): Promise<Loaded> {
  const [events, tasks, incidentTypes, incidentPolicies, { rules, unavailable }, specialties] = await Promise.all([
    listOperationalEventSlaPolicies(signal), listTaskTypeSlaPolicies(signal), listIncidentTypes(signal), listSlaPolicies(signal),
    loadRules(signal), listStaffSpecialties(signal).catch(() => [] as StaffSpecialtyRecord[]),
  ]);
  const ruleOf = new Map(rules.map(rule => [rule.taskTypeId, rule]));
  return {
    EVENT: events.map(row => ({ id: row.eventTypeId, code: row.code, name: row.name, detail: row.measurementType, policy: row.policy, issues: row.issues })),
    specialties, rulesUnavailable: unavailable,
    TASK: tasks.map(row => ({ id: row.taskTypeId, code: row.code, name: row.name, detail: row.sourceCategory,
      policy: row.policy, issues: row.issues, rule: ruleOf.get(row.taskTypeId), specialty: specialtyLabel(ruleOf.get(row.taskTypeId), specialties) })),
    INCIDENT: incidentTypes.filter(type => type.sourceType !== 'AI_DETECTED').map(type => {
      const matches = incidentPolicies.filter(policy => policy.incidentTypeId === type.incidentTypeId);
      const policy = matches.length === 1 ? matches[0] : null;
      return {
        id: type.incidentTypeId, code: type.code, name: type.name, detail: type.sourceType,
        policy: policy && {
          policyId: policy.policyId, isEnabled: policy.isEnabled, version: policy.version, priorityCode: policy.priorityCode,
          responseTargetSec: policy.responseTargetSec, resolutionTargetSec: policy.resolutionTargetSec, offerTimeoutSec: policy.offerTimeoutSec,
          warningPercent: policy.warningPercent, createdAt: policy.createdAt, updatedAt: policy.updatedAt,
        },
        issues: matches.length === 0 ? ['POLICY_MISSING'] : matches.length > 1 ? ['POLICY_AMBIGUOUS'] : policy?.isEnabled ? [] : ['POLICY_DISABLED'],
      };
    }),
  };
}

function save(scope: Scope, id: string, body: SlaTimingSave) {
  if (scope === 'EVENT') return saveOperationalEventSlaPolicy(id, body);
  if (scope === 'TASK') return saveTaskTypeSlaPolicy(id, body);
  return saveSlaPolicy(id, body);
}

export default function SlaPolicies() {
  const [searchParams, setSearchParams] = useSearchParams();
  const scope = scopes.find(tab => tab.id.toLowerCase() === searchParams.get('scope'))?.id ?? 'EVENT';
  const { guardDiscard, confirmDialog } = useConfirm();
  const [escalationDirty, setEscalationDirty] = useState(false);
  const [specialtyDirty, setSpecialtyDirty] = useState(false);
  const [childBusy, setChildBusy] = useState(false);
  const [rows, setRows] = useState<Loaded>();
  const [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refreshError, setRefreshError] = useState('');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [priority, setPriority] = useState<SlaPriority | 'ALL'>('ALL');
  const [chosenPage, setChosenPage] = useState(1);
  const [historyOf, setHistoryOf] = useState<string>();
  const reload = useCallback(async (signal?: AbortSignal) => {
    const next = await loadRows(signal);
    if (!signal?.aborted) { setRows(next); setRefreshError(''); }
    return next;
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void loadRows(controller.signal).then(next => { if (!controller.signal.aborted) {
      setRows(next);
      const requested = searchParams.get('typeId');
      const row = next[scope].find(item => item.id === requested);
      if (row) { setSelected(row.id); setDraft(toDraft(row.policy)); }
    } })
      .catch(cause => { if (!controller.signal.aborted) setError(problem(cause)); });
    return () => controller.abort();
  }, []);
  const catalogue = rows?.[scope] ?? [];
  const search = query.trim().toLowerCase();
  const visible = catalogue.filter(row => (!search || row.name.toLowerCase().includes(search))
    && (priority === 'ALL' || row.policy?.priorityCode === priority)
    && (status === 'ALL' || (status === 'ACTIVE' ? row.issues.length === 0
      : status === 'DISABLED' ? row.issues.includes('POLICY_DISABLED')
        : status === 'MISSING' ? row.issues.includes('POLICY_MISSING') : row.issues.some(issue => issue !== 'POLICY_DISABLED'))));
  const currentPage = Math.min(chosenPage, pageCount(visible.length, PAGE_SIZE));
  const chosen = catalogue.find(row => row.id === selected);
  const timingDirty = Boolean(chosen) && JSON.stringify(draft) !== JSON.stringify(toDraft(chosen?.policy ?? null));
  const anyDirty = timingDirty || escalationDirty || specialtyDirty;
  useEffect(() => { if (!anyDirty) return; const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn); }, [anyDirty]);
  const history = catalogue.find(row => row.id === historyOf);
  const scopeLabel = scopes.find(item => item.id === scope)?.label ?? '';

  function choose(row: Row) { setSelected(row.id); setDraft(toDraft(row.policy)); setError(''); setNotice(''); }
  function switchScope(next: Scope) {
    setSearchParams(current => {
      current.set('scope', next.toLowerCase());
      current.delete('typeId');
      return current;
    }, { replace: true });
    setSelected(undefined); setError(''); setNotice(''); setQuery(''); setStatus('ALL'); setPriority('ALL'); setChosenPage(1);
  }

  async function refreshAfterSave(label: string) {
    try { await reload(); }
    catch (cause) { setRefreshError(`${label} saved, but the list could not be refreshed. ${problem(cause)}`); }
  }
  async function retryRefresh() {
    setBusy(true);
    try { await reload(); }
    catch (cause) { setRefreshError(`Could not refresh saved data. ${problem(cause)}`); }
    finally { setBusy(false); }
  }

  async function submit() {
    if (!chosen || busy) return;
    if (escalationDirty || specialtyDirty) return setError('Save or cancel the other section before saving SLA deadlines.');
    const values = [draft.responseTargetSec, draft.resolutionTargetSec, draft.offerTimeoutSec, draft.warningPercent].map(Number);
    if (!values.every(value => Number.isInteger(value) && value > 0)) return setError('SLA values must be positive whole seconds or percent.');
    const [responseTargetSec, resolutionTargetSec, offerTimeoutSec, warningPercent] = values;
    if (resolutionTargetSec < responseTargetSec) return setError('Resolution target cannot be shorter than the response target.');
    if (offerTimeoutSec > resolutionTargetSec) return setError('Offer timeout cannot be longer than the resolution target.');
    if (warningPercent >= 100) return setError('Warning percent must be between 1 and 99.');
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await save(scope, chosen.id, { expectedVersion: chosen.policy?.version ?? null, isEnabled: draft.isEnabled, priorityCode: draft.priorityCode,
        responseTargetSec, resolutionTargetSec, offerTimeoutSec, warningPercent });
      const policy = 'policy' in result ? result.policy : result;
      setRows(current => current && { ...current, [scope]: current[scope].map(row => row.id === chosen.id
        ? { ...row, policy, issues: policy?.isEnabled ? [] : ['POLICY_DISABLED'] } : row) });
      setDraft(toDraft(policy));
      setNotice(chosen.policy ? 'SLA policy saved as a new version. Existing Tasks and Incidents keep their snapshot.' : 'SLA policy created.');
      await refreshAfterSave('SLA policy');
    } catch (cause) {
      setError(problem(cause));
      if (cause instanceof ApiError && cause.code === 'SLA_POLICY_VERSION_CONFLICT') void reload().catch(() => setRefreshError('Could not reload the current policy. Retry refresh before saving again.'));
    } finally { setBusy(false); }
  }

  const refreshWarning = refreshError && <div className={s.error} role="alert">{refreshError}{' '}
    <Button variant="secondary" disabled={busy || childBusy} onClick={() => void retryRefresh()}>Retry refresh</Button>
  </div>;
  return <AdminLayout title="SLA policies">
    {confirmDialog}
    {!chosen && refreshWarning}
    <ConfigFreshnessNotice scope="sla-policies" baseline={rows} read={loadRows} busy={busy || childBusy || anyDirty} />
    <div className={s.page}>
        <Card className={s.list}>
          <div className={s.toolbar}>
            <Segmented value={scope} options={scopes.map(item => ({ value: item.id, label: item.label }))} onChange={switchScope} />
            <div className={s.filters}>
              <SearchBox value={query} onChange={value => { setQuery(value.slice(0,160)); setChosenPage(1); }} placeholder="Search type" width={210} height={36} />
              <Select value={priority} onChange={value => { setPriority(value); setChosenPage(1); }} ariaLabel="Filter by priority" height={36}
                options={[{ value: 'ALL', label: 'All priorities' }, ...slaPriorities.map(value => ({ value, label: displayStatus(value) }))]} />
              <Select value={status} onChange={value => { setStatus(value); setChosenPage(1); }} ariaLabel="Filter by policy status" height={36}
                options={[{ value: 'ALL', label: 'All statuses' }, { value: 'ACTIVE', label: 'Active' }, { value: 'DISABLED', label: 'Disabled' },
                  { value: 'MISSING', label: 'Not configured' }, { value: 'ATTENTION', label: 'Needs attention' }]} />
            </div>
          </div>
          <CardHeader title={scopeLabel} />
          {!chosen && error && <p className={s.error} role="alert">{error}</p>}
          {!chosen && notice && <p className={s.success} role="status">{notice}</p>}
          {!rows && !error && <p className={s.muted} role="status">Loading SLA policies…</p>}
          {rows && <div className={s.tableWrap}><table className={s.table} aria-label={`${scopeLabel} SLA policies`}>
            <thead><tr><th scope="col">Type</th><th scope="col">Priority</th><th scope="col">Response time</th><th scope="col">Resolution time</th><th scope="col">Status</th><th scope="col" className={s.actions}>Actions</th></tr></thead>
            <tbody>{visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE).map(row => <tr key={row.id}>
              <td><button type="button" className={s.link} onClick={() => choose(row)}>{row.name}</button>
                {row.specialty && <small className={s.muted}>Eligible staff · {row.specialty}</small>}
              </td>
              <td>{row.policy ? <Chip tone={row.policy.priorityCode === 'CRITICAL' ? 'danger' : row.policy.priorityCode === 'HIGH' ? 'warning' : 'neutral'}>{displayStatus(row.policy.priorityCode)}</Chip> : '—'}</td>
              <td>{row.policy ? duration(row.policy.responseTargetSec) : '—'}</td><td>{row.policy ? duration(row.policy.resolutionTargetSec) : '—'}</td>
              <td>{row.issues.length === 0 ? <Chip tone="success">Active</Chip> : row.issues.map(issue => <Chip key={issue} tone={issue === 'POLICY_DISABLED' ? 'neutral' : 'warning'}>{issueLabels[issue] ?? displayStatus(issue)}</Chip>)}</td>
              <td className={s.actions}><Button variant="secondary" onClick={() => choose(row)} aria-label={`${row.policy ? 'Edit' : 'Configure'} ${row.name} SLA policy`}>
                {row.policy ? 'Edit' : 'Configure'}</Button>
                {row.policy && <Button variant="secondary" onClick={() => setHistoryOf(row.id)} aria-label={`Version history of ${row.name} SLA policy`}>History</Button>}</td>
            </tr>)}</tbody>
          </table></div>}
          {rows && visible.length === 0 && <p className={s.empty}>{catalogue.length ? 'No policies match your search or filters.' : 'Nothing to configure in this catalogue.'}</p>}
          {rows && <Pager label="SLA policy" page={currentPage} pageSize={PAGE_SIZE} total={visible.length} onChange={setChosenPage} />}
        </Card>
        {history?.policy && <SlaHistory name={history.name} policy={history.policy} onClose={() => setHistoryOf(undefined)} />}
        {chosen && <Dialog title={chosen.policy ? 'Edit SLA policy' : 'Configure SLA policy'} busy={busy || childBusy} className={s.drawer}
          onClose={() => guardDiscard(anyDirty, 'Your unsaved SLA, escalation or staff changes will be lost.', () => { setSelected(undefined); setError(''); setNotice(''); })}>
          <CardHeader title={chosen.name} subtitle={chosen.policy ? `Policy v${chosen.policy.version}` : 'No policy yet'} />
          {error && <p className={s.error} role="alert">{error}</p>}
          {refreshWarning}
          {notice && <p className={s.success} role="status">{notice}</p>}
          <h3>Priority & deadlines</h3>
          <p className={s.muted}>{scope === 'INCIDENT' ? 'Incident resolution runs from SLA application until the Incident ends. Response settings apply to generated Tasks.' : 'Task response runs from SLA application to first acceptance. Resolution runs from the same start to verification, including reassignment and pending verification.'}</p>
          <fieldset className={s.form} disabled={busy || childBusy || Boolean(refreshError)}>
            <label>Priority<select data-autofocus value={draft.priorityCode} onChange={event => setDraft(d => ({ ...d, priorityCode: event.target.value as SlaPriority }))}>
              {slaPriorities.map(value => <option key={value} value={value}>{displayStatus(value)}</option>)}</select></label>
            <div className={s.toggleRow}><span>Policy</span>
              <Toggle on={draft.isEnabled} label="Policy enabled" disabled={busy} onChange={isEnabled => setDraft(d => ({ ...d, isEnabled }))} />
              <span>{draft.isEnabled ? 'Enabled' : 'Disabled'}</span></div>
            {([['responseTargetSec', 'Response target (seconds)'], ['resolutionTargetSec', 'Resolution target (seconds)'], ['offerTimeoutSec', 'Task offer expiry (seconds)'], ['warningPercent', 'Notify after (% of deadline window)']] as const)
              .map(([key, label]) => key === 'warningPercent' ? <label key={key}>{label}<input type="number" min="1" max="99" value={draft[key]} onChange={event => setDraft(d => ({ ...d, [key]: event.target.value }))} /></label> : <SlaDurationInput key={key} label={label.replace(' (seconds)', '')} value={draft[key]} onChange={value => setDraft(d => ({...d,[key]:value}))} />)}
            {timingDirty && <span className={s.muted}>Unsaved deadline changes</span>}<Button disabled={busy || escalationDirty || specialtyDirty} onClick={() => void submit()}>{busy ? 'Saving…' : chosen.policy ? 'Save SLA' : 'Create SLA policy'}</Button>{chosen.policy && <small>Creates version {chosen.policy.version + 1}; existing work keeps its SLA snapshot.</small>}<Button variant="secondary" disabled={busy} aria-label="Cancel deadline changes" onClick={()=>setDraft(toDraft(chosen.policy))}>Cancel</Button>
          </fieldset>
          {chosen.policy ? <EscalationEditor key={`${chosen.policy.policyId}:${chosen.policy.version}`} policyId={chosen.policy.policyId} blocked={timingDirty || specialtyDirty || busy || childBusy || Boolean(refreshError)} onDirtyChange={setEscalationDirty} onBusyChange={setChildBusy}
            onSaved={async () => { setNotice('Escalation saved.'); await refreshAfterSave('Escalation'); }} />
            : <p className={s.muted}>Create the policy first to configure approaching-deadline and overdue recipients.</p>}
          {chosen.rule && rows?.rulesUnavailable && <p className={s.error} role="alert">Staff eligibility settings are currently unavailable. Try again later.</p>}
          {chosen.rule && !rows?.rulesUnavailable && <SpecialtyEditor key={`${chosen.rule.taskTypeId}:${chosen.rule.requiredSpecialtyId ?? 'any'}`} rule={chosen.rule}
            specialties={rows?.specialties ?? []} blocked={timingDirty || escalationDirty || busy || childBusy || Boolean(refreshError)} onDirtyChange={setSpecialtyDirty} onBusyChange={setChildBusy} onSaved={async () => { setNotice('Eligible staff updated.'); await refreshAfterSave('Eligible staff'); }} />}
        </Dialog>}
    </div>
  </AdminLayout>;
}

/** Which Staff specialties are offered and may be assigned this TaskType: one specialty or any specialty. */
function SpecialtyEditor({ rule, specialties, onSaved, blocked, onDirtyChange, onBusyChange }: { rule: TaskTypeSpecialtyRule; specialties: StaffSpecialtyRecord[]; onSaved: () => Promise<void>; blocked: boolean; onDirtyChange:(dirty:boolean)=>void; onBusyChange:(busy:boolean)=>void }) {
  const [chosen, setChosen] = useState(rule.requiredSpecialtyId ?? '');
  const [baseline, setBaseline] = useState(rule.requiredSpecialtyId ?? '');
  useEffect(()=>{onDirtyChange(chosen !== baseline); return()=>onDirtyChange(false);},[chosen,baseline,onDirtyChange]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (blocked) return;
    setBusy(true); onBusyChange(true); setError('');
    try {
      await saveTaskTypeSpecialtyRule(rule.taskTypeId, { anySpecialty: !chosen, specialtyIds: chosen ? [chosen] : [] });
      setBaseline(chosen);
      await onSaved();
    } catch (cause) { setError(problem(cause)); } finally { setBusy(false); onBusyChange(false); }
  }
  return <section className={s.escalation} aria-label="Eligible staff">
    <h3>Eligible staff</h3>
    {blocked && <p className={s.muted}>Save or cancel changes in the other section first.</p>}
    <p className={s.muted}>Saved separately from SLA deadlines.</p>
    {error && <p className={s.error} role="alert">{error}</p>}
    <fieldset className={s.form} disabled={busy || blocked}>
      <label>Specialty<select value={chosen} onChange={event => setChosen(event.target.value)}>
        <option value="">Any specialty</option>
        {chosen && !specialties.some(item => item.specialtyId === chosen) && <option value={chosen} disabled>Current specialty unavailable</option>}
        {specialties.map(item => <option key={item.specialtyId} value={item.specialtyId}>{item.name}</option>)}
      </select></label>
      <Button variant="secondary" disabled={busy || blocked} onClick={() => void submit()}>{busy ? 'Saving…' : 'Save eligible staff'}</Button><Button variant="secondary" disabled={busy} aria-label="Cancel staff changes" onClick={()=>setChosen(baseline)}>Cancel</Button>
    </fieldset>
  </section>;
}

/** Who is notified when a Task/Incident on this policy reaches the warning milestone and when it breaches (BR-38–BR-41). */
function EscalationEditor({ policyId, onSaved, blocked, onDirtyChange, onBusyChange }: { policyId: string; onSaved: () => Promise<void>; blocked:boolean; onDirtyChange:(dirty:boolean)=>void; onBusyChange:(busy:boolean)=>void }) {
  const [escalation, setEscalation] = useState<SlaEscalation>();
  const [warning, setWarning] = useState<EscalationRole[]>([]);
  const [breach, setBreach] = useState<EscalationRole[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void getSlaEscalation(policyId, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setEscalation(value); setWarning(value.warningRoles); setBreach(value.breachRoles); setError('');
    }).catch(cause => { if (!controller.signal.aborted) setError(problem(cause)); });
    return () => controller.abort();
  }, [policyId]);
  const sameRoles=(a:EscalationRole[],b:EscalationRole[])=>a.length===b.length&&a.every(role=>b.includes(role));
  const dirty=Boolean(escalation)&&(!sameRoles(warning,escalation!.warningRoles)||!sameRoles(breach,escalation!.breachRoles));
  useEffect(()=>{onDirtyChange(dirty);return()=>onDirtyChange(false);},[dirty,onDirtyChange]);
  const toggle = (list: EscalationRole[], role: EscalationRole) => list.includes(role) ? list.filter(item => item !== role) : [...list, role];
  async function submit() {
    if (!escalation) return;
    if (warning.length === 0 || breach.length === 0) return setError('Choose at least one role for approaching-deadline and overdue notifications.');
    if (blocked) return;
    setBusy(true); onBusyChange(true); setError('');
    try {
      const saved=await saveSlaEscalation(policyId, { expectedVersion: escalation.version, warningRoles: warning, breachRoles: breach });
      setEscalation(saved); setWarning(saved.warningRoles); setBreach(saved.breachRoles);
      await onSaved();
    } catch (cause) { setError(problem(cause)); } finally { setBusy(false); onBusyChange(false); }
  }
  return <section className={s.escalation} aria-label="Escalation">
    <h3>Escalation notifications</h3>
    <p className={s.muted}>SLA time-limit notifications, not monitoring Warning/Critical alerts.</p>
    {blocked && <p className={s.muted}>Save or cancel changes in the other section first.</p>}
    {escalation && <p className={s.muted}>{escalation.usesDefault ? 'Default recipients' : 'Custom recipients'} · Saved separately from SLA deadlines.</p>}
    {!escalation && !error && <p className={s.muted} role="status">Loading escalation…</p>}
    {error && <p className={s.error} role="alert">{error}</p>}
    {escalation && <fieldset className={s.form} disabled={busy || blocked}>
      {([['Approaching deadline', warning, setWarning], ['Overdue', breach, setBreach]] as const).map(([label, list, set]) => <div key={label} className={s.roles}>
        <span>{label}</span>
        {roles.map(role => <label key={role} className={s.check}><input type="checkbox" aria-label={`${label} ${role}`} checked={list.includes(role)} onChange={() => set(toggle(list, role))} />{role === 'OPERATOR' ? 'Operator' : 'Manager'}</label>)}
      </div>)}
      <Button variant="secondary" disabled={busy || blocked} onClick={() => void submit()}>{busy ? 'Saving…' : 'Save escalation'}</Button><Button variant="secondary" disabled={busy} aria-label="Cancel escalation changes" onClick={()=>{setWarning(escalation.warningRoles);setBreach(escalation.breachRoles);}}>Cancel</Button>
    </fieldset>}
  </section>;
}
