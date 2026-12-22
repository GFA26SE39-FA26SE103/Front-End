import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { getTaskTypeMapping, listTaskTypes, type TaskType } from '../../api/taskTypes';
import { listOperationalEventSlaPolicies } from '../../api/slaPolicies';
import {
  listResponsePolicies,
  saveResponsePolicy,
  type PolicyPriority,
  type ResponsePolicy,
} from '../../api/responsePolicies';
import { AdminLayout } from '../../components/AdminLayout';
import { Button, Card, Chip, Toggle } from '../../components/ui';
import s from './ResponsePolicies.module.css';
import { ConfigFreshnessNotice } from '../../realtime/ConfigFreshnessNotice';

const priorities: PolicyPriority[] = ['WARNING', 'CRITICAL'];

type Draft = {
  policyId: string | null;
  version: number | null;
  policyEnabled: boolean;
  actionEnabled: boolean;
  taskTypeCode: string;
  title: string;
  instructions: string;
  ready: boolean;
  issues: string[];
};
const emptyDraft = (): Draft => ({ policyId: null, version: null, policyEnabled: true, actionEnabled: true, taskTypeCode: '', title: '', instructions: '', ready: false, issues: [] });
const fromPolicy = (policy: ResponsePolicy): Draft => ({
  policyId: policy.policyId,
  version: policy.version,
  policyEnabled: policy.isEnabled,
  actionEnabled: policy.action?.isEnabled ?? true,
  taskTypeCode: policy.action?.taskTypeCode ?? '',
  title: policy.action?.title ?? '',
  instructions: policy.action?.instructions ?? '',
  ready: policy.readyForAutomaticTask,
  issues: policy.issues,
});
const issueLabels: Record<string, string> = {
  RULE_DISABLED: 'The monitoring rule is disabled.',
  CONFIGURATION_NOT_ACTIVE: 'The monitoring configuration is not active.',
  POLICY_DISABLED: 'This policy is disabled.',
  ACTION_MISSING: 'The response action is missing.',
  ACTION_DISABLED: 'This response action is disabled.',
  ACTION_AMBIGUOUS: 'Multiple task actions require administrator cleanup.',
  ACTION_NOT_AUTOMATIC: 'The response action is not configured for automatic execution.',
  ACTION_TYPE_INVALID: 'The action does not match this alert level.',
  SLA_POLICY_INVALID: 'The shared SLA policy is invalid.',
  TASK_TYPE_MISSING: 'Critical task dispatch requires a task type code.',
};

function message(reason: unknown): string {
  if (reason instanceof ApiError) {
    if (reason.code === 'POLICY_VERSION_CONFLICT') return 'This policy changed elsewhere. Reload it before saving again.';
    if (reason.status === 403) return 'Only an Administrator can manage response policies.';
    return reason.message;
  }
  return 'Could not complete the request. Check the connection and try again.';
}

export default function ResponsePolicies() {
  const { ruleId = '' } = useParams<{ ruleId: string }>();
  const location = useLocation();
  const context = location.state as { returnTo?: string; eventName?: string; zoneName?: string } | null;
  const returnTo = context?.returnTo ?? '/admin/ai-config';
  return <AdminLayout title="Event response policies">
    <div className={s.page}>
      <div className={s.toolbar}>
        <Link className={s.back} to={returnTo}>← Back to monitoring rules</Link>
        <div className={s.context}>
          {context?.eventName && <span>{context.eventName}</span>}
          {context?.zoneName && <span>Zone: {context.zoneName}</span>}
        </div>
      </div>
      <ResponsePolicyEditor key={ruleId} ruleId={ruleId} />
    </div>
  </AdminLayout>;
}

export function ResponsePolicyEditor({ ruleId, eventTypeId, onBusyChange, onSaved, compact = false }: {
  ruleId: string; eventTypeId?: string; onBusyChange?: (busy: boolean) => void; onSaved?: () => void; compact?: boolean;
}) {
  const [drafts, setDrafts] = useState<Record<PolicyPriority, Draft>>({ WARNING: emptyDraft(), CRITICAL: emptyDraft() });
  const [loadedRuleId, setLoadedRuleId] = useState<string | null>(null);
  const [busy, setBusy] = useState<PolicyPriority | null>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [needsReload, setNeedsReload] = useState(false);
  const [hasPolicy, setHasPolicy] = useState(false);
  const [resolvedEventId, setResolvedEventId] = useState<string>();
  const [taskTypes, setTaskTypes] = useState<TaskType[]>([]);
  const [taskTypesLoading, setTaskTypesLoading] = useState(true);
  const [taskTypesError, setTaskTypesError] = useState('');
  const [catalogReload, setCatalogReload] = useState(0);
  const [savedPolicies, setSavedPolicies] = useState<ResponsePolicy[]>();

  useEffect(() => {
    const controller = new AbortController();
    if (!resolvedEventId) {
      setTaskTypes([]);
      setTaskTypesLoading(false);
      return;
    }
    setTaskTypesLoading(true);
    setTaskTypes([]);
    void Promise.all([listTaskTypes(controller.signal), getTaskTypeMapping('operational-event-types', resolvedEventId, controller.signal)])
      .then(([types, mapping]) => {
      if (controller.signal.aborted) return;
      setTaskTypes(types.filter(t => t.status !== 'INACTIVE' && mapping.taskTypeIds.includes(t.taskTypeId)));
      setTaskTypesError('');
      setTaskTypesLoading(false);
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      setTaskTypesError(message(reason));
      setTaskTypesLoading(false);
    });
    return () => controller.abort();
  }, [catalogReload, resolvedEventId, reload]);

  useEffect(() => {
    if (!ruleId) return;
    const controller = new AbortController();
    void listResponsePolicies(ruleId, controller.signal).then(async (policies) => {
      if (controller.signal.aborted) return;
      // The standalone route has only the rule ID. Its response policy points to the shared event SLA.
      const policyId = policies[0]?.policyId;
      const eventPolicies = !eventTypeId && policyId
        ? await listOperationalEventSlaPolicies(controller.signal).catch(() => []) : [];
      if (controller.signal.aborted) return;
      setResolvedEventId(eventTypeId ?? eventPolicies.find(row => row.policy?.policyId === policyId)?.eventTypeId);
      const next = { WARNING: emptyDraft(), CRITICAL: emptyDraft() };
      setSavedPolicies(policies);
      for (const policy of policies) {
        if (policy.eventPriority in next) next[policy.eventPriority] = fromPolicy(policy);
      }
      // A missing action still belongs to the existing shared SLA policy.
      if (policies.length > 0) for (const level of priorities) next[level].version = policies[0].version;
      setDrafts(next);
      setHasPolicy(policies.length > 0);
      setNeedsReload(false);
      setLoadedRuleId(ruleId);
      setLoadError('');
      setError('');
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) {
        setLoadError(message(reason));
        setError('');
        setLoadedRuleId(ruleId);
      }
    });
    return () => controller.abort();
  }, [ruleId, eventTypeId, reload]);
  const loading = Boolean(ruleId) && loadedRuleId !== ruleId;
  const configurationInactive = priorities.some(priority => drafts[priority].issues.includes('CONFIGURATION_NOT_ACTIVE'));
  const availableTaskTypes = taskTypes;
  const taskPickerDisabled = taskTypesLoading || Boolean(taskTypesError) || availableTaskTypes.length === 0;

  function retry() {
    setLoadedRuleId(null);
    setLoadError('');
    setError('');
    setReload((value) => value + 1);
  }

  function update(priority: PolicyPriority, change: Partial<Draft>) {
    setDrafts((current) => ({ ...current, [priority]: { ...current[priority], ...change } }));
    setNotice('');
    setError('');
  }

  async function save(priority: PolicyPriority) {
    if (!ruleId || busy || needsReload || !hasPolicy) return;
    const draft = drafts[priority];
    if (priority === 'CRITICAL' && draft.policyEnabled && (taskPickerDisabled || !availableTaskTypes.some(type => type.code === draft.taskTypeCode))) {
      setError('Select an available task type before enabling critical task dispatch.');
      return;
    }
    setBusy(priority); onBusyChange?.(true);
    setError('');
    setNotice('');
    try {
      const saved = await saveResponsePolicy(ruleId, priority, {
        isEnabled: draft.policyEnabled,
        expectedVersion: draft.version,
        action: {
          isEnabled: draft.policyEnabled,
          taskTypeCode: priority === 'CRITICAL' ? draft.taskTypeCode.trim().toUpperCase() || null : null,
          title: priority === 'CRITICAL' ? draft.title.trim() || null : null,
          instructions: priority === 'CRITICAL' ? draft.instructions.trim() || null : null,
          targetRoleCode: priority === 'WARNING' ? 'OPERATOR' : null,
        },
      });
      // Alert actions share the EventType policy version. Preserve the other draft while
      // advancing its version so a subsequent save does not conflict with this write.
      setDrafts((current) => ({
        WARNING: { ...current.WARNING, version: saved.version, policyId: saved.policyId },
        CRITICAL: { ...current.CRITICAL, version: saved.version, policyId: saved.policyId },
        [priority]: fromPolicy(saved),
      }));
      // Advance the canonical baseline without replacing the other level's unsaved draft.
      setSavedPolicies(await listResponsePolicies(ruleId).catch(() => undefined));
      setNotice(`${priority === 'WARNING' ? 'Warning notification' : 'Critical task dispatch'} saved.`);
      onSaved?.();
    } catch (reason) {
      setNeedsReload(true);
      setError(`${message(reason)} Reload saved state to confirm the current policy before saving again.`);
    }
    finally { setBusy(null); onBusyChange?.(false); }
  }

  return <div className={`${s.page} ${compact ? s.compact : ''}`}>
    <ConfigFreshnessNotice scope={'response:' + ruleId} baseline={savedPolicies}
      read={signal => listResponsePolicies(ruleId, signal)} busy={busy !== null} />

      {!ruleId && <div className={s.feedback} role="alert"><p>Open response policies from a monitoring rule.</p></div>}
      {loadError && !loading && <div className={s.feedback} role="alert"><p>{loadError}</p><Button variant="secondary" onClick={retry}>Reload</Button></div>}
      {error && !loadError && <div className={s.feedback} role="alert"><p>{error}</p>{needsReload && <Button variant="secondary" onClick={retry}>Reload saved state</Button>}</div>}
      {notice && <p className={s.success} role="status">{notice}</p>}
      {ruleId && !loading && !loadError && configurationInactive && <p className={s.configurationNotice} role="status"><strong>Configuration inactive.</strong> Activate it in Monitoring rules for responses to run.</p>}
      {ruleId && !loading && !loadError && !hasPolicy && <p className={s.issues} role="alert">No shared operational SLA policy exists for this event type. <Link to="/admin/sla-policies">Create it in SLA policies</Link> before editing response actions.</p>}
      {loading ? <p className={s.loading} role="status">Loading response policies…</p> : ruleId && !loadError && <div className={s.grid}>
        {priorities.map((priority) => {
          const draft = drafts[priority];
          const working = busy === priority;
          const toggleLabel = compact
            ? priority === 'WARNING' ? 'Notify operators' : 'Create task'
            : priority === 'WARNING' ? 'Enable warning notification' : 'Enable critical task dispatch';
          const issues = draft.issues.filter(issue => issue !== 'CONFIGURATION_NOT_ACTIVE');
          return <Card className={`${s.policy} ${priority === 'WARNING' ? s.warning : s.critical}`} key={priority}>
            <fieldset aria-label={`${priority} policy`} disabled={Boolean(busy) || needsReload || !hasPolicy}>
              <div className={s.heading}>
                <div><legend>{priority === 'WARNING' ? 'Warning response' : 'Critical response'}</legend>{!compact && <p>{priority === 'WARNING' ? 'Notify the Operator to monitor the condition. No task is created.' : 'Create one task of the type you select and offer it to eligible Staff with the required specialty.'}</p>}</div>
                {draft.policyId === null ? <Chip tone="neutral">Not configured</Chip>
                  : draft.issues.some(issue => !['CONFIGURATION_NOT_ACTIVE', 'RULE_DISABLED', 'POLICY_DISABLED', 'ACTION_DISABLED'].includes(issue)) ? <Chip tone="warning">Needs attention</Chip>
                    : !draft.policyEnabled ? <Chip tone="neutral">Disabled</Chip>
                      : draft.issues.includes('CONFIGURATION_NOT_ACTIVE') ? null
                        : draft.issues.includes('RULE_DISABLED') ? <Chip tone="neutral">Rule disabled</Chip>
                          : <Chip tone="success">{priority === 'WARNING' ? 'Notification ready' : 'Task dispatch ready'}</Chip>}
              </div>

              <label className={s.toggle}>
                <Toggle label={toggleLabel} on={draft.policyEnabled} onChange={policyEnabled => update(priority, { policyEnabled })} />
                {toggleLabel}
              </label>
              {priority === 'CRITICAL' && <div className={s.taskFields}>
              <div className={s.taskTypeField}>
                <label htmlFor="response-task-type">{compact ? 'Task type' : 'Task type (required when enabled)'}</label>
                <select id="response-task-type" required={draft.policyEnabled} disabled={taskPickerDisabled} value={draft.taskTypeCode} onChange={event => update(priority, { taskTypeCode: event.target.value })} aria-describedby={compact ? undefined : 'response-task-type-help'}>
                  <option value="">{taskTypesLoading ? 'Loading task types…' : 'Select a task type'}</option>
                  {draft.taskTypeCode && !availableTaskTypes.some(type => type.code === draft.taskTypeCode) && <option value={draft.taskTypeCode} disabled>{taskTypesLoading ? 'Loading…' : 'Saved, unavailable for this event'}</option>}
                  {availableTaskTypes.map(type => <option key={type.taskTypeId} value={type.code}>{type.name}</option>)}
                </select>
                {!compact && <span id="response-task-type-help" className={s.help}>{availableTaskTypes.find(type => type.code === draft.taskTypeCode)?.description || 'Choose a task type for this event. It determines the required Staff specialty.'}</span>}
                {taskTypesError && <div className={s.catalogError} role="alert"><span>Could not load task types. {taskTypesError}</span><Button variant="secondary" onClick={() => { setTaskTypesLoading(true); setTaskTypesError(''); setCatalogReload(value => value + 1); }}>Retry task types</Button></div>}
                {hasPolicy && !taskTypesLoading && !taskTypesError && availableTaskTypes.length === 0 && <span className={s.catalogError}>{resolvedEventId
                  ? 'No task types are available for this operational event.'
                  : 'Could not identify the operational event. Reload the policy or open it from Monitoring rules.'}</span>}
              </div>
              </div>}

              {issues.length > 0 && <ul className={`${s.issues} ${s.policyIssues}`}>{issues.map((issue) => <li key={issue}>{issueLabels[issue] ?? 'This policy needs administrator review.'}</li>)}</ul>}
              <div className={s.policyFooter}>
              <div className={s.actions}>
                <Button disabled={working || (priority === 'CRITICAL' && draft.policyEnabled && taskPickerDisabled)} onClick={() => void save(priority)}>{working ? 'Saving…' : compact ? 'Save' : priority === 'WARNING' ? 'Save warning notification' : 'Save critical task dispatch'}</Button>
              </div>
              </div>
            </fieldset>
          </Card>;
        })}
      </div>}
  </div>;
}
