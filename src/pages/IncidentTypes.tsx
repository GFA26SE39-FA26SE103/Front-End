import { TaskMappingPanel } from '../components/TaskMappingPanel';
import { Pager } from '../components/Pager';
import { useTablePage } from '../components/useTablePage';
import { displayStatus } from '../displayStatus';
import { ConfigFreshnessNotice } from '../realtime/ConfigFreshnessNotice';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api/client';
import { createIncidentType, listIncidentTypes, updateIncidentType, type IncidentType } from '../api/monitoring';
import {
  createOperationalEventType, deactivateOperationalEventType, listOperationalEventTypes, updateOperationalEventType,
  type OperationalEventType,
} from '../api/operationalEventTypes';
import { getFallDetection, setFallDetectionParameters, type FallDetectionStatus } from '../api/monitoringRuntime';
import { listSlaPolicies, type IncidentSlaPolicy } from '../api/slaPolicies';
import { getTaskTypeMapping, listTaskTypes, saveTaskTypeMapping, type MappingScope, type TaskType } from '../api/taskTypes';
import { ObstructionObjectList } from './admin/ObstructionObjectList';
import { TaskTypeList } from './admin/TaskTypeList';
import { AdminLayout } from '../components/AdminLayout';
import { Dialog } from '../components/Dialog';
import { Badge, Button, Card, CardHeader, SearchBox, Segmented, Toggle } from '../components/ui';
import s from './IncidentTypes.module.css';

type StaffType = Pick<IncidentType, 'incidentTypeId' | 'code' | 'name' | 'description' | 'requiresBeforePhoto' | 'status'>;
type CatalogueType = StaffType | OperationalEventType;
type TypeDraft = {
  existing?: CatalogueType;
  code: string;
  name: string;
  description: string;
  requiresBeforePhoto: boolean;
  measurementType: string;
};
const emptyType: TypeDraft = { code: '', name: '', description: '', requiresBeforePhoto: false, measurementType: '' };
/** Activation follows the incident type. Edit only changes detector criteria. */
const FALLEN_PERSON = 'FALLEN_PERSON';
type FallDraft = { sustainSeconds: string; clearSeconds: string; minConfidencePercent: string };
const toFallDraft = (status: FallDetectionStatus): FallDraft => ({ sustainSeconds: String(status.sustainSeconds ?? 5),
  clearSeconds: String(status.clearSeconds ?? 10), minConfidencePercent: String(status.minConfidencePercent ?? 50) });
function fallCriteria(draft: FallDraft) {
  const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : NaN);
  const parsed = { sustainSeconds: whole(draft.sustainSeconds), clearSeconds: whole(draft.clearSeconds), minConfidencePercent: whole(draft.minConfidencePercent) };
  if (!(parsed.sustainSeconds >= 1 && parsed.sustainSeconds <= 60)) return 'Lying time must be a whole number from 1 to 60 seconds.';
  if (!(parsed.clearSeconds >= 1 && parsed.clearSeconds <= 300)) return 'Clear time must be a whole number from 1 to 300 seconds.';
  if (!(parsed.minConfidencePercent >= 0 && parsed.minConfidencePercent <= 100)) return 'Minimum confidence must be a whole number from 0 to 100%.';
  return parsed;
}
const problem = (error: unknown) => error instanceof Error ? error.message : 'The request could not be completed.';
const categories = [
  { value: 'OPERATIONAL_EVENT', label: 'Operational event types' },
  { value: 'STAFF_REPORTED', label: 'Staff incident types' },
  { value: 'TASK', label: 'Task types' },
  { value: 'OBSTRUCTION_OBJECT', label: 'Obstruction objects' },
] as const;
type Category = typeof categories[number]['value'];
const typeId = (type: CatalogueType) => 'eventTypeId' in type ? type.eventTypeId : type.incidentTypeId;

async function loadStaffCatalogue(signal?: AbortSignal): Promise<{ types: StaffType[]; policies: IncidentSlaPolicy[] }> {
  const [types, policies] = await Promise.all([listIncidentTypes(signal), listSlaPolicies(signal)]);
  return { types: types.filter(type => type.sourceType === 'STAFF_REPORTED'), policies };
}

function PolicyLink({ type, policies }: { type: CatalogueType; policies: IncidentSlaPolicy[] }) {
  if ('eventTypeId' in type) {
    return <Link className={s.policyLink} to={`/admin/sla-policies?scope=event&typeId=${encodeURIComponent(type.eventTypeId)}`}>Operational event SLA</Link>;
  }

  const matches = policies.filter(policy => policy.incidentTypeId === type.incidentTypeId);
  const [policy] = matches;
  const label = matches.length > 1 ? 'Multiple incident SLAs'
    : !policy ? 'Missing incident SLA'
      : policy.isEnabled ? `${displayStatus(policy.priorityCode)} · Active` : 'Incident SLA disabled';
  return <Link className={s.policyLink} to={`/admin/sla-policies?scope=incident&typeId=${encodeURIComponent(type.incidentTypeId)}`} aria-label={`${label} for ${type.name}`}>{label}</Link>;
}

type TaskSelection = { original: string[]; selected: string[] };

function TaskPicker({ scope, id, busy, value, onChange }: {
  scope: MappingScope; id?: string; busy: boolean; value?: TaskSelection; onChange: (next: TaskSelection) => void;
}) {
  const [options, setOptions] = useState<TaskType[]>([]);
  const [query, setQuery] = useState('');
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  // Keep the selection when a newly created type needs a mapping retry.
  const [initialId] = useState(id);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setFailed(false);
    void Promise.all([listTaskTypes(signal), initialId ? getTaskTypeMapping(scope, initialId, signal) : { taskTypeIds: [] }])
      .then(([types, { taskTypeIds }]) => {
        if (signal.aborted) return;
        const linked = new Set(taskTypeIds);
        setOptions(types.filter(t => t.status === 'ACTIVE' || linked.has(t.taskTypeId)));
        onChange({ original: taskTypeIds, selected: taskTypeIds });
      }).catch(() => { if (!signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [initialId, scope, retry, onChange]);

  const visible = options.filter(t => `${t.code} ${t.name}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <fieldset className={s.fall} disabled={busy}>
    <legend>{scope === 'incident-types' ? 'Available in staff reports' : 'Available for critical responses'}{value ? ` (${value.selected.length})` : ''}</legend>
    {failed ? <div role="alert">Could not load task types. <Button type="button" variant="secondary" onClick={() => setRetry(n => n + 1)}>Retry</Button></div>
      : !value ? <span role="status">Loading task types…</span> : <>
        <span className={s.help}>{scope === 'incident-types' ? 'Staff can select these tasks when reporting this incident.'
          : 'Choose which tasks can be selected in the critical response policy.'}</span>
        <input type="search" aria-label="Search task types" placeholder="Search task types" value={query} onChange={e => setQuery(e.target.value)} />
        <div className={s.taskOptions}>
          {visible.length === 0 && <span className={s.help}>{options.length ? 'No matching task types.' : 'No active task types.'}</span>}
          {visible.map(t => {
            const checked = value.selected.includes(t.taskTypeId);
            return <label key={t.taskTypeId} className={s.check}>
              <input type="checkbox" checked={checked} disabled={!checked && (t.status === 'INACTIVE' || value.selected.length >= 100)}
                onChange={() => onChange({ ...value, selected: checked
                  ? value.selected.filter(item => item !== t.taskTypeId) : [...value.selected, t.taskTypeId] })} />
              {t.name}{t.status === 'INACTIVE' && ' (inactive)'}
            </label>;
          })}
        </div>
      </>}
  </fieldset>;
}

export default function IncidentTypes() {
  const [staff, setStaff] = useState<Awaited<ReturnType<typeof loadStaffCatalogue>>>();
  const [eventTypes, setEventTypes] = useState<OperationalEventType[]>();
  const [staffLoadError, setStaffLoadError] = useState('');
  const [eventLoadError, setEventLoadError] = useState('');
  const [category, setCategory] = useState<Category>(categories[0].value);
  const [query, setQuery] = useState(''); const [selected, setSelected] = useState<string>();
  const [selection, setSelection] = useState<TaskSelection>();
  const [editor, setEditor] = useState<TypeDraft>();
  const [deactivating, setDeactivating] = useState<CatalogueType>();
  const [formError, setFormError] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [updatingType, setUpdatingType] = useState<string>();
  const [fall, setFall] = useState<FallDetectionStatus>();
  const [fallDraft, setFallDraft] = useState<FallDraft>();
  const [fallError, setFallError] = useState('');
  const cameraEvents = category === 'OPERATIONAL_EVENT';
  useEffect(() => {
    const controller = new AbortController();
    void loadStaffCatalogue(controller.signal).then(data => {
      if (!controller.signal.aborted) setStaff(data);
    }).catch(cause => {
      if (!controller.signal.aborted) setStaffLoadError(problem(cause));
    });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void getFallDetection(controller.signal).then(status => { if (!controller.signal.aborted) setFall(status); }).catch(() => undefined);
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!cameraEvents || eventTypes) return;
    const controller = new AbortController();
    void listOperationalEventTypes(controller.signal).then(data => {
      if (!controller.signal.aborted) setEventTypes(data);
    }).catch(cause => {
      if (!controller.signal.aborted) {
        setEventLoadError(cause instanceof ApiError && cause.status === 404
          ? 'Operational event types are currently unavailable.'
          : problem(cause));
      }
    });
    return () => controller.abort();
  }, [cameraEvents, eventTypes]);
  const types = cameraEvents ? eventTypes : staff?.types;
  const policies = staff?.policies ?? [];
  const loadError = cameraEvents ? eventLoadError : staffLoadError;
  const visible = (types ?? []).filter(type => `${type.code} ${type.name}`.toLowerCase().includes(query.trim().toLowerCase()));
  const { items, pager } = useTablePage(visible ?? []);
  const chosen = types?.find(type => typeId(type) === selected);
  function switchCategory(next: Category) {
    if (next === category || busy) return;
    pager.onChange(1);
    setCategory(next);
    setSelected(undefined);
    setQuery('');
    setError('');
    setEventLoadError('');
  }
  function openEditor(type?: CatalogueType) {
    setSelection(undefined);
    setFormError('');
    setFallDraft(undefined); setFallError('');
    if (type?.code === FALLEN_PERSON) {
      void getFallDetection().then(status => { setFall(status); setFallDraft(toFallDraft(status)); })
        .catch(() => setFallError('Fall detection settings are currently unavailable.'));
    }
    setEditor(type ? {
      existing: type, code: type.code, name: type.name, description: type.description ?? '',
      requiresBeforePhoto: 'eventTypeId' in type ? false : type.requiresBeforePhoto ?? false,
      measurementType: 'eventTypeId' in type ? type.measurementType : '',
    } : emptyType);
  }
  function applyStaffUpdate(saved: StaffType) {
    setStaff(current => current && { ...current, types: current.types.some(row => row.incidentTypeId === saved.incidentTypeId)
      ? current.types.map(row => row.incidentTypeId === saved.incidentTypeId ? saved : row)
      : [...current.types, saved].sort((a, b) => a.code.localeCompare(b.code)) });
  }
  function applyEventUpdate(saved: OperationalEventType) {
    setEventTypes(current => current && (current.some(row => row.eventTypeId === saved.eventTypeId)
      ? current.map(row => row.eventTypeId === saved.eventTypeId ? saved : row)
      : [...current, saved].sort((a, b) => a.code.localeCompare(b.code))));
  }
  async function saveType(draft: TypeDraft) {
    const { existing } = draft;
    if (busy || (!selection && !existing)) return;
    const changed = selection && (selection.original.length !== selection.selected.length
      || selection.selected.some(id => !selection.original.includes(id)));
    const code = draft.code.trim();
    const name = draft.name.trim();
    const measurementType = draft.measurementType.trim();
    if (!code || !name) return setFormError('Code and name are required.');
    if (cameraEvents && !measurementType) return setFormError('Measurement type is required.');
    const criteria = fallDraft ? fallCriteria(fallDraft) : undefined;
    if (typeof criteria === 'string') return setFormError(criteria);
    const fields = { name, description: draft.description.trim() || null };
    setBusy(true);
    setFormError('');
    setError('');
    try {
      let saved: CatalogueType;
      if (cameraEvents) {
        saved = existing && 'eventTypeId' in existing
          ? await updateOperationalEventType(existing.eventTypeId, { ...fields, measurementType, status: existing.status })
          : await createOperationalEventType({ ...fields, code, measurementType, status: 'INACTIVE' });
        applyEventUpdate(saved);
      } else {
        const incidentFields = { ...fields, requiresBeforePhoto: draft.requiresBeforePhoto };
        saved = existing && 'incidentTypeId' in existing
          ? await updateIncidentType(existing.incidentTypeId, { ...incidentFields, status: existing.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE' })
          : await createIncidentType({ ...incidentFields, code, status: code === FALLEN_PERSON ? 'INACTIVE' : 'ACTIVE' });
        applyStaffUpdate(saved);
        if (existing?.code === FALLEN_PERSON && criteria && fall &&
          (criteria.sustainSeconds !== fall.sustainSeconds || criteria.clearSeconds !== fall.clearSeconds
            || criteria.minConfidencePercent !== fall.minConfidencePercent)) {
          try {
            setFall(await setFallDetectionParameters(criteria));
          } catch (cause) {
            setEditor({ ...draft, existing: saved });
            setFormError(`Incident type saved, but fall detection settings could not be confirmed. Review the values and retry. ${problem(cause)}`);
            return;
          }
        }
      }
      if (selection && changed) {
        try {
          if ('eventTypeId' in saved) await saveTaskTypeMapping('operational-event-types', saved.eventTypeId, selection.selected);
          else await saveTaskTypeMapping('incident-types', saved.incidentTypeId, selection.selected);
        } catch (cause) {
          setEditor({ ...draft, existing: saved });
          setFormError(`Type saved, but task types were not saved. ${problem(cause)}`);
          return;
        }
      }
      setEditor(undefined);
    } catch (cause) { setFormError(problem(cause)); }
    finally { setBusy(false); }
  }
  async function saveAvailability(type: CatalogueType, status: OperationalEventType['status']) {
    const fields = { name: type.name, description: type.description, status };
    if ('incidentTypeId' in type) {
      applyStaffUpdate(await updateIncidentType(type.incidentTypeId, {
        ...fields, requiresBeforePhoto: type.requiresBeforePhoto ?? false,
      }));
    } else if (status === 'INACTIVE') {
      await deactivateOperationalEventType(type.eventTypeId);
      applyEventUpdate({ ...type, status });
    } else {
      applyEventUpdate(await updateOperationalEventType(type.eventTypeId, { ...fields, measurementType: type.measurementType }));
    }
  }
  function confirmDeactivation(type: CatalogueType) {
    setFormError('');
    setError('');
    setDeactivating(type);
  }
  async function deactivate(type: CatalogueType) {
    setBusy(true);
    setFormError('');
    try {
      await saveAvailability(type, 'INACTIVE');
      setDeactivating(undefined);
    } catch (cause) { setFormError(problem(cause)); }
    finally { setBusy(false); }
  }
  async function activate(type: CatalogueType) {
    setBusy(true); setError(''); setUpdatingType(typeId(type));
    try {
      await saveAvailability(type, 'ACTIVE');
    } catch (cause) { setError(problem(cause)); }
    finally { setUpdatingType(undefined); setBusy(false); }
  }
  const tabs = <Segmented value={category} options={categories} onChange={switchCategory} />;
  if (category === 'TASK') return <AdminLayout title="Event, incident & task types"><TaskTypeList tabs={tabs} /></AdminLayout>;
  if (category === 'OBSTRUCTION_OBJECT') return <AdminLayout title="Event, incident & task types"><ObstructionObjectList tabs={tabs} /></AdminLayout>;
  return <AdminLayout title="Event, incident & task types">
    <ConfigFreshnessNotice scope={category} baseline={cameraEvents ? eventTypes : staff} busy={busy}
      read={signal => cameraEvents ? listOperationalEventTypes(signal) : loadStaffCatalogue(signal)} />
    <Card className={s.list}>
      <div className={s.toolbar}>
        {tabs}
        <div className={s.actions}>
          <SearchBox value={query} onChange={value => { setQuery(value); pager.onChange(1); }} placeholder="Search code or name" width={190} />
          <Button disabled={busy || !types} onClick={() => openEditor()}>
            {cameraEvents ? 'Add operational event type' : 'Add incident type'}
          </Button>
        </div>
      </div>
      {(loadError || error) && <p className={s.error} role="alert">{loadError || error}</p>}
      {!types && !loadError && <p className={s.muted}>Loading catalogue…</p>}
      <div className={s.tableWrap}>
        <table className={s.table} aria-label={cameraEvents ? 'Operational event types' : 'Staff incident types'}>
          <thead><tr><th scope="col">Type</th>{cameraEvents && <th scope="col">Measurement</th>}
            <th scope="col">SLA policy</th>
            <th scope="col" className={s.status}>Status</th>
            <th scope="col" className={s.action}>Action</th>
          </tr></thead>
          <tbody>{items.map(type => {
            const isEvent = 'eventTypeId' in type;
            const active = type.status === 'ACTIVE';
            return <tr key={typeId(type)} aria-busy={updatingType === typeId(type)}>
              <td><button type="button" className={s.name} onClick={() => setSelected(typeId(type))}>
                {type.name}
              </button></td>
              {isEvent && <td className={s.muted}>{type.measurementType}</td>}
              <td><PolicyLink type={type} policies={policies} /></td>
              <td className={s.status}>
                <Badge tone={active ? 'success' : 'neutral'}>{active ? 'Active' : 'Inactive'}</Badge>
              </td>
              <td className={s.action}>
                <div className={s.rowActions}>
                  <Button variant="secondary" aria-label={`Edit ${type.name}`} disabled={busy} onClick={() => openEditor(type)}>Edit</Button>
                  {active
                    ? <Button variant="dangerGhost" aria-label={`Deactivate ${type.name}`} disabled={busy}
                      onClick={() => confirmDeactivation(type)}>Deactivate</Button>
                    : <Button variant="secondary" aria-label={`Activate ${type.name}`} disabled={busy}
                      onClick={() => void activate(type)}>Activate</Button>}
                </div>
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <Pager label={cameraEvents ? 'Event type' : 'Incident type'} {...pager} />
      {types && !visible.length && <p className={s.muted}>{query.trim() ? 'No types match this search.' : 'No types in this category.'}</p>}
    </Card>
    {chosen && <Card className={s.drawer}>
      <CardHeader title={chosen.name} />
      {chosen.description && <p className={s.help}>{chosen.description}</p>}
      {'eventTypeId' in chosen ? <p className={s.help}>Measurement: {displayStatus(chosen.measurementType ?? 'Not specified')}</p>
        : <p className={s.help}>Before photo: {chosen.requiresBeforePhoto ? 'Required' : 'Not required'}</p>}
      {chosen.code === FALLEN_PERSON && fall && <p className={s.help}>Fall detection: {chosen.status === 'ACTIVE' ? 'On' : 'Off'} · lying {fall.sustainSeconds} s · clear {fall.clearSeconds} s · confidence {fall.minConfidencePercent}%</p>}
      <p className={s.help}><PolicyLink type={chosen} policies={policies} /></p>
      <TaskMappingPanel key={typeId(chosen)} id={typeId(chosen)} scope={cameraEvents ? 'operational-event-types' : 'incident-types'} fixed={chosen.code === FALLEN_PERSON} onBusyChange={setBusy} />
      <section aria-label="SLA policy"><h3>SLA policy</h3><PolicyLink type={chosen} policies={policies} /></section>
      <Button variant="secondary" disabled={busy} onClick={() => setSelected(undefined)}>Close details</Button>
    </Card>}
    {editor && <Dialog title={cameraEvents ? (editor.existing ? 'Edit operational event type' : 'Add operational event type')
      : (editor.existing ? 'Edit staff incident type' : 'Add staff incident type')}
      busy={busy} onClose={() => setEditor(undefined)}>
      <form className={s.form} onSubmit={event => { event.preventDefault(); void saveType(editor); }}>
        <label>Code<input required maxLength={cameraEvents ? 100 : 50} readOnly={Boolean(editor.existing)} disabled={busy} value={editor.code}
          onChange={event => setEditor({ ...editor, code: event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_') })} /></label>
        <label>Name<input required maxLength={cameraEvents ? 200 : 120} disabled={busy} value={editor.name}
          onChange={event => setEditor({ ...editor, name: event.target.value })} /></label>
        {cameraEvents && <>
          <label>Measurement type<input required maxLength={100} list="operational-measurements" disabled={busy} value={editor.measurementType}
            onChange={event => setEditor({ ...editor, measurementType: event.target.value.toUpperCase() })} /></label>
          <datalist id="operational-measurements">
            <option value="QUEUE_LENGTH" /><option value="CROWD_DENSITY" />
            <option value="WAITING_TIME" /><option value="CHECKOUT_CAPACITY" />
          </datalist>
          {!editor.existing && <p className={s.help}>New types start inactive. Activation requires a supported event code and measurement.</p>}
        </>}
        <label>Description<textarea maxLength={1000} disabled={busy} value={editor.description}
          onChange={event => setEditor({ ...editor, description: event.target.value })} /></label>
        {!cameraEvents && <label className={s.check}>
          <Toggle label="Require before photo" disabled={busy} on={editor.requiresBeforePhoto}
            onChange={requiresBeforePhoto => setEditor({ ...editor, requiresBeforePhoto })} />
          Require before photo
        </label>}
        {editor.existing?.code === FALLEN_PERSON
          ? <p className={s.help}>Applicable task type: Respond to Fallen Person (required).</p>
          : !editor.existing || selection ? <TaskPicker scope={cameraEvents ? 'operational-event-types' : 'incident-types'} busy={busy}
              id={editor.existing && ('eventTypeId' in editor.existing ? editor.existing.eventTypeId : editor.existing.incidentTypeId)}
              value={selection} onChange={setSelection} /> : <p className={s.help}>Edit task mapping from type details.</p>}
        {editor.existing?.code === FALLEN_PERSON && <fieldset className={s.fall} disabled={busy || !fallDraft}>
          <legend>Fall detection</legend>
          {fallError && <p className={s.error} role="alert">{fallError}</p>}
          {!fallDraft && !fallError && <p className={s.help} role="status">Loading fall detection…</p>}
          {fallDraft && <>
            <p className={s.help}>Use Activate or Deactivate in the incident types list to control fall detection on monitored cameras.</p>
            <label>Lying time before alert (seconds)<input type="number" value={fallDraft.sustainSeconds}
              onChange={event => setFallDraft({ ...fallDraft, sustainSeconds: event.target.value })} /></label>
            <label>Clear after up or out of view (seconds)<input type="number" value={fallDraft.clearSeconds}
              onChange={event => setFallDraft({ ...fallDraft, clearSeconds: event.target.value })} /></label>
            <label>Minimum person confidence (%)<input type="number" value={fallDraft.minConfidencePercent}
              onChange={event => setFallDraft({ ...fallDraft, minConfidencePercent: event.target.value })} /></label>
          </>}
        </fieldset>}
        {formError && <p className={s.error} role="alert">{formError}</p>}
        <div className={s.actions}>
          <Button variant="secondary" disabled={busy} onClick={() => setEditor(undefined)}>Cancel</Button>
          <Button type="submit" disabled={busy || (!selection && !editor.existing)}>{busy ? 'Saving…' : editor.existing ? 'Save changes'
            : cameraEvents ? 'Create operational event type' : 'Create incident type'}</Button>
        </div>
      </form>
    </Dialog>}
    {deactivating && <Dialog title={`Deactivate ${deactivating.name}?`} busy={busy} onClose={() => setDeactivating(undefined)}>
      <div className={s.form}>
        <p>{'eventTypeId' in deactivating
          ? 'The type will become unavailable for monitoring. Existing event history stays accessible.'
          : deactivating.code === FALLEN_PERSON
          ? 'Fall detection will stop on monitored cameras. Existing incidents stay accessible.'
          : 'Staff will no longer be able to select this type for new reports. Existing reports and incidents stay accessible.'}</p>
        {formError && <p className={s.error} role="alert">{formError}</p>}
        <div className={s.actions}>
          <Button variant="secondary" disabled={busy} onClick={() => setDeactivating(undefined)}>Cancel</Button>
          <Button variant="dangerGhost" disabled={busy} onClick={() => void deactivate(deactivating)}>
            {busy ? 'Deactivating…' : 'Deactivate type'}
          </Button>
        </div>
      </div>
    </Dialog>}
  </AdminLayout>;
}
