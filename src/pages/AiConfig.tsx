import { RuleResponses } from '../components/RuleResponses';
import { listTaskTypes, type TaskType } from '../api/taskTypes';
import { displayStatus } from '../displayStatus';
import { ConfigFreshnessNotice } from '../realtime/ConfigFreshnessNotice';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AnnotatedPreview } from '../components/AnnotatedPreview';
import { AdminLayout } from '../components/AdminLayout';
import { getSetupOverview } from '../api/setup';
import { useConfirm } from '../components/ConfirmDialog';
import { Dialog } from '../components/Dialog';
import { Button, Chip, Toggle, type Tone } from '../components/ui';
import { ApiError } from '../api/client';
import { listFloors, listSupermarkets, listZones, type ZoneRecord } from '../api/floors';
import { deleteMonitoring, getMonitoring, listIncidentTypes, listMonitoringEventTypes, reviewMonitoring, saveMonitoring, setMonitoringActive, type MonitoringEventType, type MonitoringConfiguration, type MonitoringReview, type MonitoringRule } from '../api/monitoring';
import { ResponsePolicyEditor } from './admin/ResponsePolicies';
import s from './AiConfig.module.css';
import { measurementMode, modeLabel } from './monitoringRuleMode';

type RuleType = MonitoringEventType & Pick<MonitoringRule, 'outcomeType' | 'incidentTypeId'>;
const incidentCodes = new Set(['SPILL_BROKEN_EQUIPMENT', 'PATHWAY_OBSTRUCTION']);
const incidentSustainBounds: Record<string, readonly [number, number]> = {
  SPILL_BROKEN_EQUIPMENT: [3, 600], PATHWAY_OBSTRUCTION: [5, 1800],
};
const isIncident = (r: Pick<MonitoringRule, 'outcomeType'>) => r.outcomeType === 'INCIDENT';
const ruleKey = (r: Pick<MonitoringRule, 'outcomeType' | 'incidentTypeId' | 'eventTypeId'>) => isIncident(r) ? `incident:${r.incidentTypeId}` : r.eventTypeId ?? '';
const findType = (r: Pick<MonitoringRule, 'outcomeType' | 'incidentTypeId' | 'eventTypeId'>, types: RuleType[]) => types.find(t => t.eventTypeId === ruleKey(r));

type MeasurementOption = NonNullable<MonitoringEventType['measurementOptions']>[number];
type RuleInput = Omit<MonitoringRule, 'warningThreshold' | 'criticalThreshold' | 'sustainSec' | 'cooldownSec' | 'clearDurationSec' | 'warningExitThreshold' | 'criticalExitThreshold' | 'thresholdUnit'> & {
  thresholdUnit: string;
  warningThreshold: string; criticalThreshold: string; sustainSec: string; cooldownSec: string;
  clearDurationSec: string;
  warningExitThreshold: string; criticalExitThreshold: string;
};
type FloorGroup = { floorId: string; floorNumber: number; name: string; zones: ZoneRecord[] };
// undefined = still loading, null = no configuration saved for the zone, 'error' = could not be loaded.
type ConfigSummary = MonitoringConfiguration | null | 'error' | undefined;

const inputRule = (r: MonitoringRule): RuleInput => ({ ...r, thresholdUnit: r.thresholdUnit ?? '', warningThreshold: r.warningThreshold == null ? '' : String(r.warningThreshold), criticalThreshold: r.criticalThreshold == null ? '' : String(r.criticalThreshold), sustainSec: String(r.sustainSec), cooldownSec: String(r.cooldownSec),
  clearDurationSec: r.clearDurationSec == null ? '' : String(r.clearDurationSec),
  warningExitThreshold: r.warningExitThreshold == null ? '' : String(r.warningExitThreshold),
  criticalExitThreshold: r.criticalExitThreshold == null ? '' : String(r.criticalExitThreshold) });
/** Congestion is measured in people per m². A rule saved in people needs new thresholds, never a silent conversion. */
const countBased = (r: Pick<MonitoringRule, 'eventCode' | 'thresholdUnit'>) => r.eventCode === 'CONGESTION' && r.thresholdUnit === 'PEOPLE';
const editRule = (r: MonitoringRule): RuleInput => countBased(r)
  ? { ...inputRule(r), thresholdUnit: 'PEOPLE_PER_M2', warningThreshold: '', criticalThreshold: '', warningExitThreshold: '', criticalExitThreshold: '' }
  : inputRule(r);
/** Shows "≥ enter" and, when a dead band is configured, "held until < exit". */
const band = (enter: number | null, exit: number | null | undefined, unit: string) => `≥ ${enter}${exit != null && exit !== enter ? ` · held until < ${exit}` : ''} ${unit}`;
const message = (e: unknown) => e instanceof ApiError && e.code === 'CONFIGURATION_CHANGED' ? 'Configuration changed. Refresh the page and try again.' : e instanceof Error ? e.message : 'The request could not be completed.';
const RULE_REQUIRED = 'Add at least one monitoring rule before saving. Choose an operational event or incident rule from the list.';
function decimal(raw: string, label: string) {
  if (!/^\d+(\.\d{1,4})?$/.test(raw.trim()) || !Number.isFinite(Number(raw))) throw new Error(label + ' must be a non-negative number with at most 4 decimal places.');
  return Number(raw);
}
const thresholdFields = [
  { level: 'WARNING', entry: 'warningThreshold', exit: 'warningExitThreshold' },
  { level: 'CRITICAL', entry: 'criticalThreshold', exit: 'criticalExitThreshold' },
] as const;
type ThresholdField = typeof thresholdFields[number]['entry' | 'exit'];

function validateThresholds(rule: RuleInput) {
  if (isIncident(rule)) return { warning: null, critical: null, warningExit: null, criticalExit: null, errors: {} as Partial<Record<ThresholdField, string>> };
  const errors: Partial<Record<ThresholdField, string>> = {};
  const parse = (field: ThresholdField) => {
    const input = rule[field].trim();
    const value = Number(input);
    if (!input) errors[field] = 'Enter a threshold.';
    else if (!/^\d+(\.\d{1,4})?$/.test(input) || value >= 1e14) {
      errors[field] = 'Enter a non-negative number below 100 trillion with up to 4 decimal places.';
    } else if (rule.thresholdUnit === 'PEOPLE' && !Number.isInteger(value)) {
      errors[field] = 'Enter a whole number of people.';
    } else return value;
    return null;
  };
  const warning = parse('warningThreshold');
  const critical = parse('criticalThreshold');
  const warningExit = parse('warningExitThreshold');
  const criticalExit = parse('criticalExitThreshold');
  if (warning !== null && critical !== null) {
    if (warning >= critical) errors.criticalThreshold = 'Critical must be higher than warning.';
    else if (rule.thresholdUnit === 'PEOPLE' && critical - warning < 2) {
      errors.criticalThreshold = 'Set Critical entry at least 2 people above Warning entry to allow a whole-number exit between them.';
    }
  }
  if (rule.enabled && rule.thresholdUnit === 'PEOPLE' && warning !== null && warning < 2) {
    errors.warningThreshold = 'Set Warning entry to at least 2 people so its exit can be positive and lower.';
  }
  if (warningExit !== null && warning !== null && warningExit >= warning) {
    errors.warningExitThreshold = 'Warning exit must be below Warning entry.';
  }
  if (rule.enabled && warningExit === 0) {
    errors.warningExitThreshold = 'Use a value above 0 so the event can clear.';
  }
  if (criticalExit !== null && ((warning !== null && criticalExit <= warning) || (critical !== null && criticalExit >= critical))) {
    errors.criticalExitThreshold = 'Critical exit must be above Warning entry and below Critical entry.';
  }
  return { warning, critical, warningExit, criticalExit, errors };
}
function seconds(raw: string, label: string) {
  const n = decimal(raw, label);
  if (!Number.isInteger(n) || n > 2147483647) throw new Error(label + ' must be whole seconds from 0 to 2147483647.');
  return n;
}
async function loadConfig(zoneId: string, signal?: AbortSignal) {
  try { return await getMonitoring(zoneId, signal); }
  catch (e) { if (e instanceof ApiError && e.status === 404) return null; throw e; }
}
const statusTone = (status: string | undefined): Tone => status === 'ACTIVE' ? 'success' : status === 'DRAFT' ? 'warning' : 'neutral';
const ruleName = (rule: Pick<MonitoringRule, 'eventName' | 'eventTypeId' | 'outcomeType' | 'incidentTypeId'>, types: RuleType[]) => rule.eventName ?? findType(rule, types)?.name ?? 'Unknown rule type';
const ruleMode = (rule: Pick<MonitoringRule, 'eventTypeId' | 'eventCode' | 'thresholdUnit' | 'parametersJson' | 'outcomeType' | 'incidentTypeId'>, types: RuleType[]) => measurementMode({ ...rule, eventCode: rule.eventCode ?? findType(rule, types)?.code });
const formatTime = (value: string) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleString(); };

const units: Record<string, string> = { PEOPLE: 'people', MINUTES: 'minutes', PEOPLE_PER_M2: 'people/m²', PEOPLE_PER_STAFFED_COUNTER: 'people/staffed counter' };
const unitName = (unit: string | null) => unit ? units[unit] ?? unit : '';
// Long Queue, waiting time and capacity are checkout-only and read the counters' Lane/Staff/Service ROIs.
const isCheckoutMode = (mode: string | null | undefined) => mode === 'QUEUE_LENGTH' || mode === 'WAITING_TIME' || mode === 'CHECKOUT_CAPACITY';

function checkoutParameters(rule: Pick<MonitoringRule, 'parametersJson'>): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(rule.parametersJson ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // An existing malformed draft still needs editable fields.
  }
  return {};
}

function ZonePreview({ review, busy }: { review: MonitoringReview; busy: boolean }) {
  const [previewCameraId, setPreviewCameraId] = useState<string | null>(null);
  const { zone, cameras } = review;
  const zoneId = zone.zoneId;
  const uniqueCameras = Array.from(new Map(cameras.map(camera => [camera.cameraId, camera])).values());
  const previewRegions = cameras.filter(camera => camera.cameraId === previewCameraId && camera.roiPolygon.length >= 3)
    .map((camera, index) => ({ id: `${zoneId}:${index}`, label: `${zone.name} ROI ${index + 1}`,
      color: zone.colorHex ?? '#0d9494', points: camera.roiPolygon }));

  return <>
    {uniqueCameras.map(camera => (
      <Button key={camera.cameraId} variant="secondary" disabled={busy || !camera.ready}
        onClick={() => setPreviewCameraId(current => current === camera.cameraId ? null : camera.cameraId)}>
        {previewCameraId === camera.cameraId ? 'Stop zone preview: ' : 'Preview zone: '}{camera.code}
      </Button>
    ))}
    {previewCameraId && <div className={s.zonePreview}>
      <AnnotatedPreview key={previewCameraId} cameraId={previewCameraId} zoneId={zoneId} regions={previewRegions} enabled />
    </div>}
  </>;
}

function reviewMessages(review: MonitoringReview) {
  const messages = new Set<string>();
  const unmapped = !review.cameras.length && review.issues.some(issue => issue.code === 'CAMERA_NOT_READY');
  if (unmapped) messages.add('No active camera mapping.');
  const issues = [...review.issues, ...review.cameras.flatMap(camera => camera.issues)];
  const inactive = issues.some(issue => issue.code === 'CAMERA_NOT_ACTIVE');
  for (const issue of issues) {
    if (issue.code === 'CAMERA_NOT_READY' && (unmapped || inactive)) continue;
    if (issue.code === 'CONNECTION_NOT_READY' && inactive) continue;
    messages.add(issue.code === 'CAMERA_NOT_ACTIVE' ? issue.code : issue.message);
  }
  return [...messages];
}

export default function AiConfig() {
  const [params, setParams] = useSearchParams();
  const zoneId = params.get('zoneId') ?? '';
  const [editZoneId, setEditZoneId] = useState<string | null>(null);
  const [floorId, setFloorId] = useState('');
  const [floors, setFloors] = useState<FloorGroup[]>([]);
  const [types, setTypes] = useState<RuleType[]>([]);
  const [mappedZones, setMappedZones] = useState(new Set<string>());
  const [summaries, setSummaries] = useState<Record<string, ConfigSummary>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [overviewKey, setOverviewKey] = useState(0);
  const onConfigChanged = useCallback((config: MonitoringConfiguration | null) => {
    setSummaries(all => ({ ...all, [zoneId]: config }));
  }, [zoneId]);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true); setError('');
      try {
        const [stores, allTypes, overview, incidentTypes] = await Promise.all([
          listSupermarkets(controller.signal), listMonitoringEventTypes(controller.signal),
          getSetupOverview(controller.signal).catch(() => null), listIncidentTypes(controller.signal),
        ]);
        const catalog: RuleType[] = [...allTypes, ...incidentTypes.map(t => ({ ...t, eventTypeId: `incident:${t.incidentTypeId}`, outcomeType: 'INCIDENT' as const }))];
        const floorRecords = stores[0] ? (await listFloors(stores[0].supermarketId, controller.signal)).sort((a, b) => a.floorNumber - b.floorNumber) : [];
        const groups = await Promise.all(floorRecords.map(async f => ({ floorId: f.floorId, floorNumber: f.floorNumber, name: f.name || 'Floor ' + f.floorNumber, zones: await listZones(f.floorId, controller.signal) })));
        const entries = await Promise.all(groups.flatMap(g => g.zones).map(async z => {
          try { return [z.zoneId, await loadConfig(z.zoneId, controller.signal)] as const; }
          catch { return [z.zoneId, 'error'] as const; }
        }));
        if (controller.signal.aborted) return;
        const mapped = overview?.floors.flatMap(f => f.zones)
          .filter(z => z.cameras.some(c => c.mappingStatus === 'ACTIVE')).map(z => z.zoneId);
        setMappedZones(new Set(mapped));
        setTypes(catalog); setFloors(groups); setSummaries(Object.fromEntries(entries));
        setFloorId(id => groups.some(g => g.floorId === id) ? id : '');
      } catch (e) { if (!controller.signal.aborted) setError(message(e)); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [overviewKey]);
  const floor = floors.find(f => f.zones.some(z => z.zoneId === zoneId));
  const zone = floor?.zones.find(z => z.zoneId === zoneId);
  const open = (id: string, edit = false) => {
    setEditZoneId(edit ? id : null);
    if (id !== zoneId) setParams({ zoneId: id });
  };
  return <AdminLayout title="Monitoring rules">
    <div className={s.column}>
      {loading && <p className={s.help} role="status">Loading floors, zones and configurations…</p>}
      {error && <section className={s.panel}><p className={s.alertBox} role="alert">{error}</p><Button variant="secondary" onClick={() => setOverviewKey(k => k + 1)}>Retry loading zones</Button></section>}
      {!loading && !error && (zone && floor ? <ZoneConfig
        key={zone.zoneId} zone={zone} floorName={floor.name} types={types} editing={editZoneId === zoneId}
        onOpen={edit => open(zone.zoneId, edit)} onBack={() => { setEditZoneId(null); setParams({}); }}
        onChanged={onConfigChanged}
      /> : <Overview floors={floors} summaries={summaries} types={types} missingZone={Boolean(zoneId)}
        floorId={floorId} onFloorChange={setFloorId} mappedZones={mappedZones} onOpen={id => open(id)} />)}
    </div>
  </AdminLayout>;
}

function Overview({ floors, summaries, types, missingZone, floorId, onFloorChange, onOpen }: {
  floors: FloorGroup[]; summaries: Record<string, ConfigSummary>; types: RuleType[]; missingZone: boolean;
  floorId: string; onFloorChange: (id: string) => void; mappedZones: Set<string>; onOpen: (zoneId: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  function matchesZone(zone: ZoneRecord) {
    const summary = summaries[zone.zoneId];
    return zone.name.toLowerCase().includes(search.trim().toLowerCase()) && (statusFilter === 'ALL' || (summary === null ? statusFilter === 'NONE' : summary && summary !== 'error' && summary.status === statusFilter));
  }
  const zoneCount = floors.reduce((n, f) => n + f.zones.length, 0);
  const configured = Object.values(summaries).filter(c => c && c !== 'error').length;
  const activeCount = Object.values(summaries).filter(c => c && c !== 'error' && c.status === 'ACTIVE').length;
  return <>
    <section className={s.panel}>
      <h2 className={s.title}>Zones by floor</h2>
      {missingZone && <p className={s.alertBox} role="alert">The requested zone was not found. Choose a zone below.</p>}
      <div className={s.stats}><div><strong>{zoneCount}</strong><span>Zones</span></div><div><strong>{configured}</strong><span>Saved configurations</span></div><div><strong>{activeCount}</strong><span>Active configurations</span></div></div>
      <div className={s.overviewFilters}><label>Floor<select aria-label="Filter by floor" value={floorId} onChange={e => onFloorChange(e.target.value)}><option value="">All floors</option>{floors.map(f => <option key={f.floorId} value={f.floorId}>Floor {f.floorNumber} · {f.name}</option>)}</select></label>
      <label>Search zones<input type="search" value={search} onChange={e => setSearch(e.target.value)} /></label><label>Status<select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option value="ALL">All statuses</option><option value="NONE">Not configured</option><option value="DRAFT">Draft</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select></label></div>
      {!floors.length && <p className={s.help}>Create a floor and zone in <a href="/admin/store-layout">Store layout</a> first.</p>}
    </section>
    {floors.filter(f => !floorId || f.floorId === floorId).map(f => <section key={f.floorId} className={s.panel} aria-label={'Floor ' + f.floorNumber + ': ' + f.name}>
      <div className={s.head}><div><p className={s.eyebrow}>Floor {f.floorNumber}</p><h2 className={s.title}>{f.name}</h2></div><span className={s.help}>{f.zones.length} zone{f.zones.length === 1 ? '' : 's'}</span></div>
      {!f.zones.length && <p className={s.help}>No zones on this floor. Add a zone in <a href="/admin/store-layout">Store layout</a>.</p>}
      <div className={s.zoneGrid}>{[...f.zones].filter(z => matchesZone(z)).sort((a,b) => a.name.localeCompare(b.name) || a.zoneId.localeCompare(b.zoneId)).map(z => {
        const summary = summaries[z.zoneId];
        const saved = summary && summary !== 'error' ? summary : null;
        return <button key={z.zoneId} type="button" className={s.zoneCard} aria-label={'View rules for ' + z.name} onClick={() => onOpen(z.zoneId)}>
          <div className={s.head}><span className={s.zoneCode}><i style={{ background: z.colorHex ?? 'var(--color-primary)' }} /></span><Chip tone={summary === 'error' ? 'danger' : statusTone(saved?.status)}>{summary === 'error' ? 'Load failed' : saved ? displayStatus(saved.status) : 'Not configured'}</Chip></div>
          <h3>{z.name}</h3>
          {summary === 'error' ? <p className={s.error}>Could not load this configuration. Open its detail to retry.</p> : saved ? <><div className={s.ruleTags}>{saved.rules.map(r => <span key={ruleKey(r)}>{ruleName(r, types)}{!r.enabled ? ' · Disabled' : ''}</span>)}</div>{!saved.rules.length && <p className={s.help}>No monitoring rules saved. Edit to add one.</p>}</> : null}
          <span className={s.cardLink}>View rules →</span>
        </button>;
      })}</div>
    </section>)}
  </>;
}

function ZoneConfig({ zone, floorName, types, editing, onOpen, onBack, onChanged }: {
  zone: ZoneRecord; floorName: string; types: RuleType[]; editing: boolean;
  onOpen: (edit: boolean) => void; onBack: () => void; onChanged: (config: MonitoringConfiguration | null) => void;
}) {
  const zoneId = zone.zoneId;
  const [responseRevision, setResponseRevision] = useState(0);
  const [responseTasks, setResponseTasks] = useState<TaskType[]>([]);
  useEffect(() => { const c = new AbortController(); listTaskTypes(c.signal).then(rows => { if (!c.signal.aborted) setResponseTasks(rows); }).catch(() => {}); return () => c.abort(); }, []);
  const [config, setConfig] = useState<MonitoringConfiguration | null>(null);
  const [name, setName] = useState('Zone monitoring');
  const [confidence, setConfidence] = useState('0.5');
  const [rules, setRules] = useState<RuleInput[]>([]);
  const [policyBusy, setPolicyBusy] = useState(false);
  const [policyRuleId, setPolicyRuleId] = useState<string | null>(null);
  const [review, setReview] = useState<MonitoringReview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [rulesMissing, setRulesMissing] = useState(false);
  const [showRequiredThresholds, setShowRequiredThresholds] = useState(false);
  const [notice, setNotice] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [deleting, setDeleting] = useState<MonitoringConfiguration | null>(null);
  const [ruleToRemove, setRuleToRemove] = useState<RuleInput | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const mounted = useRef(true);
  const typeSelect = useRef<HTMLSelectElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const closeEditor = () => { onOpen(false); requestAnimationFrame(() => detailHeading.current?.focus()); };
  useEffect(() => { if (editing && !loading) nameInput.current?.focus(); }, [editing, loading]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const fillForm = (saved: MonitoringConfiguration | null) => {
    setName(saved?.name ?? 'Zone monitoring'); setConfidence(String(saved?.confidenceThreshold ?? .5));
    setRules(saved?.rules.map(editRule) ?? []); setDirty(false); setRulesMissing(false); setShowRequiredThresholds(false);
  };
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const saved = await loadConfig(zoneId, controller.signal);
        if (controller.signal.aborted) return;
        setConfig(saved); fillForm(saved); onChanged(saved);
      } catch (e) { if (!controller.signal.aborted) { setLoadFailed(true); setError(message(e)); } }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [zoneId, reloadKey, onChanged]);

  const active = config?.status === 'ACTIVE';
  const showForm = editing && !active && !loadFailed;
  const locked = loading || busy || active;
  const needsDensity = (rule: MonitoringRule) => rule.enabled && countBased(rule);
  const incidentBlocked = config?.rules.some(r => { const t = findType(r, types); return isIncident(r) && r.enabled && (!t || t.status !== 'ACTIVE' || !t.supported || !incidentCodes.has(t.code)); }) ?? false;
  const congestionBlocked = config?.rules.some(needsDensity) ?? false;
  const needsThresholdUpdate = config?.rules.some(rule => rule.enabled && Object.keys(validateThresholds(inputRule(rule)).errors).length > 0) ?? false;
  const available = types.filter(t => !rules.some(r => ruleKey(r) === t.eventTypeId));
  const ruleChoices = available.flatMap<{ value: string; label: string; type: RuleType; measurement?: MeasurementOption; unavailableReason?: string }>(type => {
    if (isIncident(type)) return type.status === 'ACTIVE' && type.supported && incidentCodes.has(type.code)
      ? [{ value: type.eventTypeId, label: `${type.name} · Incident`, type }] : [];
    if (isCheckoutMode(type.measurementType)) {
      if (zone.zoneType !== 'CHECKOUT') return [];
      const unavailableReason = type.status !== 'ACTIVE' || !type.supported
        ? type.unsupportedReason ?? 'Checkout measurement is unavailable in this environment.' : undefined;
      return [{ value: type.eventTypeId, label: type.name, type, unavailableReason }];
    }
    if (type.status !== 'ACTIVE') return [];
    if (type.code === 'CONGESTION') {
      if (zone.zoneType === 'CHECKOUT') return [];
      const measurement = type.measurementOptions?.find(option => option.mode === 'CROWD_DENSITY' && option.supported);
      return measurement ? [{ value: `${type.eventTypeId}:CROWD_DENSITY`, label: type.name, type, measurement }] : [];
    }
    const supported = type.supported && type.measurementType === 'QUEUE_LENGTH';
    return supported ? [{ value: type.eventTypeId, label: type.name, type }] : [];
  });
  const policyRule = !showForm && !loading && !loadFailed && config?.rules.find(rule => !isIncident(rule) && rule.ruleId === policyRuleId);
  const touch = () => { setDirty(true); setReview(null); setNotice(''); setError(''); };
  const changeRule = (id: string, patch: Partial<RuleInput>) => { setRules(all => all.map(r => ruleKey(r) === id ? { ...r, ...patch } : r)); touch(); };
  const confirmRemoveRule = () => {
    if (!ruleToRemove || rules.length <= 1) return;
    setRules(all => all.filter(rule => ruleKey(rule) !== ruleKey(ruleToRemove)));
    setRuleToRemove(null);
    touch();
    requestAnimationFrame(() => typeSelect.current?.focus());
  };
  const apply = (saved: MonitoringConfiguration) => { setConfig(saved); fillForm(saved); onChanged(saved); };
  const { guardDiscard, confirmDialog } = useConfirm();
  const reloadSaved = () => guardDiscard(dirty, 'Your unsaved changes will be lost and the saved configuration will be reloaded.', () => {
    setLoading(true); setLoadFailed(false); setError(''); setNotice(''); setReview(null);
    onOpen(false); setReloadKey(k => k + 1);
  });

  async function operation(work: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await work(); } catch (e) { if (mounted.current) setError(message(e)); }
    finally { if (mounted.current) setBusy(false); }
  }
  async function save(form: HTMLFormElement) {
    if (!rules.length) {
      setRulesMissing(true); setError(RULE_REQUIRED); setNotice('');
      typeSelect.current?.focus();
      return;
    }
    if (rules.some(rule => Object.keys(validateThresholds(rule).errors).length)) {
      setShowRequiredThresholds(true);
      requestAnimationFrame(() => form.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus());
      return;
    }
    await operation(async () => {
      const conf = decimal(confidence, 'Detection confidence');
      if (conf > 1) throw new Error('Detection confidence must be between 0 and 1.');
      if (!name.trim()) throw new Error('Configuration name is required.');
      const parsed = rules.map(r => {
        const label = ruleName(r, types);
        if (isIncident(r)) {
          const t = findType(r, types);
          if (r.enabled && (!t || t.status !== 'ACTIVE' || !t.supported || !incidentCodes.has(t.code))) throw new Error(label + ': disable this inactive or unsupported incident rule before saving.');
          const parameters = checkoutParameters(r);
          if (parameters.minConfidence != null) {
            const confidence = Number(parameters.minConfidence);
            if (parameters.minConfidence === '' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error(label + ': minimum confidence must be between 0 and 1.');
            parameters.minConfidence = confidence;
          }
          const code = t?.code ?? r.eventCode;
          if (code === 'PATHWAY_OBSTRUCTION') {
            const ratio = parameters.minBlockRatio ?? .3;
            if (ratio === '' || !Number.isFinite(Number(ratio)) || Number(ratio) < 0 || Number(ratio) > 1) throw new Error(label + ': minimum blocked ratio must be between 0 and 1.');
            parameters.minBlockRatio = Number(ratio);
          }
          if (code === 'SPILL_BROKEN_EQUIPMENT') {
            const diff = Number(parameters.diffThreshold ?? 22);
            const version = Number(parameters.referenceVersion ?? 0);
            if (!Number.isInteger(diff) || diff < 5 || diff > 100) throw new Error(label + ': difference threshold must be a whole number between 5 and 100.');
            if (!Number.isInteger(version) || version < 0 || version > 2147483647) throw new Error(label + ': invalid baseline reference version.');
            parameters.diffThreshold = diff; parameters.referenceVersion = version;
          }
          const clear = r.clearDurationSec === '' ? undefined : seconds(r.clearDurationSec, label + ' clear duration');
          if (clear !== undefined && (clear < 1 || clear > 600)) throw new Error(label + ': clear duration must be between 1 and 600 seconds.');
          const sustain = seconds(r.sustainSec, label + ' sustain time');
          const bounds = incidentSustainBounds[code ?? ''];
          if (bounds && (sustain < bounds[0] || sustain > bounds[1])) throw new Error(label + ': sustain time must be between ' + bounds[0] + ' and ' + bounds[1] + ' seconds.');
          return { outcomeType: 'INCIDENT' as const, incidentTypeId: r.incidentTypeId, warningThreshold: null, criticalThreshold: null, thresholdUnit: null, warningExitThreshold: null, criticalExitThreshold: null, sustainSec: sustain, cooldownSec: seconds(r.cooldownSec, label + ' cooldown'), ...(clear !== undefined ? { clearDurationSec: clear } : {}), enabled: r.enabled, parametersJson: JSON.stringify(parameters) };
        }
        const { warning, critical, warningExit, criticalExit, errors } = validateThresholds(r);
        if (warning === null || critical === null || warningExit === null || criticalExit === null || Object.keys(errors).length) {
          throw new Error(label + ': check the threshold fields.');
        }
        if (!r.thresholdUnit.trim()) throw new Error(label + ': threshold unit is required.');
        const clearDurationSec = r.clearDurationSec === '' ? undefined : seconds(r.clearDurationSec, label + ' clear duration');
        if (clearDurationSec !== undefined && (clearDurationSec < 1 || clearDurationSec > 86400)) {
          throw new Error(label + ': clear duration must be between 1 and 86400 seconds.');
        }
        if (r.enabled && ruleMode(r, types) === 'CHECKOUT_CAPACITY') {
          const { minQueue, noStaffedAlertLevel } = checkoutParameters(r);
          if (typeof minQueue !== 'number' || !Number.isInteger(minQueue) || minQueue < 1 || minQueue > 2147483647) {
            throw new Error('Enter a minimum checkout queue of at least one person.');
          }
          if (noStaffedAlertLevel !== 'WARNING' && noStaffedAlertLevel !== 'CRITICAL') {
            throw new Error('Choose an alert level for a queue with no staffed counter.');
          }
        }
        return { eventTypeId: r.eventTypeId, warningThreshold: warning, criticalThreshold: critical, thresholdUnit: r.thresholdUnit, sustainSec: seconds(r.sustainSec, label + ' sustain time'), cooldownSec: seconds(r.cooldownSec, label + ' cooldown'), enabled: r.enabled, parametersJson: r.parametersJson,
          warningExitThreshold: warningExit, criticalExitThreshold: criticalExit,
          ...(clearDurationSec !== undefined ? { clearDurationSec } : {}) };
      });
      const saved = await saveMonitoring(zoneId, { name: name.trim(), confidenceThreshold: conf, rules: parsed, ...(config ? { expectedUpdatedAt: config.updatedAt } : {}) });
      if (mounted.current) { apply(saved); setReview(null); setNotice('Configuration saved as Draft. Review it before activating.'); closeEditor(); }
    });
  }
  async function changeActive(value: boolean) {
    const version = value ? review?.configuration.updatedAt : config?.updatedAt;
    if (!version || (value && (!review?.canActivate || dirty || congestionBlocked || incidentBlocked || needsThresholdUpdate))) return;
    await operation(async () => {
      const saved = await setMonitoringActive(zoneId, value, version);
      if (mounted.current) { apply(saved); setReview(null); setNotice(value ? 'Configuration activated. Monitoring worker requested; check live monitoring status to confirm it is running.' : 'Monitoring deactivated. Edit and save a new Draft before reactivation.'); }
    });
  }
  async function reviewConfiguration() {
    setReview(null);
    await operation(async () => {
      const result = await reviewMonitoring(zoneId);
      if (!mounted.current) return;
      apply(result.configuration);
      setReview(result);
      requestAnimationFrame(() => { document.getElementById('configuration-review-title')?.focus({ preventScroll: true }); document.getElementById('configuration-review')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }); });
    });
  }
  async function removeConfiguration() {
    if (!deleting || active || busy) return;
    const selected = deleting;
    await operation(async () => {
      await deleteMonitoring(zoneId, selected);
      if (mounted.current) {
        setConfig(null); fillForm(null); setReview(null);
        setDeleting(null); onChanged(null); closeEditor();
        setNotice('Configuration deleted. This zone is now not configured.');
      }
    });
  }
  function addRule(value: string) {
    const choice = ruleChoices.find(option => option.value === value);
    if (!choice || choice.unavailableReason) return;
    const { type: selectedType, measurement } = choice;
    const rule = inputRule({
      eventTypeId: isIncident(selectedType) ? undefined : selectedType.eventTypeId, eventCode: selectedType.code,
      ...(isIncident(selectedType) ? { outcomeType: 'INCIDENT' as const, incidentTypeId: selectedType.incidentTypeId } : {}),
      warningThreshold: isIncident(selectedType) ? null : measurement?.defaultWarning ?? selectedType.defaultWarningThreshold ?? 0,
      criticalThreshold: isIncident(selectedType) ? null : measurement?.defaultCritical ?? selectedType.defaultCriticalThreshold ?? 1,
      thresholdUnit: isIncident(selectedType) ? null : measurement?.unit ?? selectedType.thresholdUnit ?? '',
      sustainSec: 30, cooldownSec: 300, enabled: true,
      clearDurationSec: isIncident(selectedType) || selectedType.code === 'CONGESTION' || isCheckoutMode(selectedType.measurementType) ? 60 : undefined,
      parametersJson: isIncident(selectedType) ? JSON.stringify(selectedType.code === 'PATHWAY_OBSTRUCTION' ? { minBlockRatio: .3 } : { diffThreshold: 22, referenceVersion: 0 }) : null,
    });
    if (selectedType.measurementType === 'CHECKOUT_CAPACITY') {
      rule.warningThreshold = '';
      rule.criticalThreshold = '';
    }
    setRules(all => [rule, ...all]);
    touch(); setRulesMissing(false);
  }

  return <div>
    <ConfigFreshnessNotice scope={'monitoring:' + zoneId} baseline={loading ? undefined : config}
      read={signal => loadConfig(zoneId, signal)} busy={busy || policyBusy} />
    {confirmDialog}
    <div className={s.column}>
    <button type="button" className={s.back} disabled={busy} onClick={() => guardDiscard(dirty, 'Your unsaved changes to this configuration will be lost.', onBack)}>‹ All zones</button>
    <section className={s.panel}>
      <div className={s.head}>
        <div>
          <h2 ref={detailHeading} tabIndex={-1} className={s.title}>{showForm ? (config ? 'Edit configuration' : 'Create configuration') + ' · ' + zone.name : zone.name}</h2>
        </div>
        {!loading && !loadFailed && <Chip tone={statusTone(config?.status)}>{config ? displayStatus(config.status) : 'Not configured'}</Chip>}
      </div>
      {loading && <p className={s.help} role="status">Loading configuration…</p>}
      {error && !deleting && <p className={s.alertBox} role="alert">{error}</p>}
      {notice && <p className={s.saved} role="status">{notice}</p>}
      {loadFailed && <Button variant="secondary" onClick={reloadSaved}>Retry</Button>}

      {!loading && !loadFailed && !showForm && <>
        {editing && active && <p className={s.help}>An active configuration cannot be edited. Deactivate it first.</p>}
        {config ? <>
          <dl className={s.facts}>
            <div><dt>Configuration name</dt><dd>{config.name}</dd></div>
            <div><dt>Detection confidence</dt><dd>{config.confidenceThreshold}</dd></div>
            <div><dt>Last saved</dt><dd>{formatTime(config.updatedAt)}</dd></div>
          </dl>
          {incidentBlocked && <p className={s.missingBox}>Disable inactive or unsupported incident rules before activation. Type availability for staff reports is separate from this rule’s Enabled setting.</p>}
          {congestionBlocked && <p className={s.missingBox}>Congestion is measured in people/m². {active ? 'Deactivate, then edit' : 'Edit'} the configuration to set new thresholds.</p>}
          {!active && !review && zone.areaM2 == null && config.rules.some(rule => rule.enabled && rule.eventCode === 'CONGESTION')
            && <p className={s.missingBox}>Congestion needs the zone area. <Link to={`/admin/store-layout?floorId=${encodeURIComponent(zone.floorId)}&zoneId=${encodeURIComponent(zoneId)}`}>Enter it in Store layout</Link></p>}
          {!active && needsThresholdUpdate && <p className={s.missingBox}>Edit and save valid Warning and Critical thresholds before activation.</p>}
          <h3 className={s.section}>Monitoring rules</h3>
          {config.rules.length ? <div className={s.ruleTable} role="table" aria-label="Monitoring rules">
            <div role="row" className={s.ruleHeadRow}><span role="columnheader">Rule type</span><span role="columnheader">Warning</span><span role="columnheader">Critical</span><span role="columnheader">Sustain</span><span role="columnheader">Cooldown</span><span role="columnheader">Rule setting</span><span role="columnheader">Actions</span></div>
            {config.rules.map(r => <Fragment key={ruleKey(r)}><div role="row" className={r.ruleId && policyRuleId === r.ruleId ? s.selectedRule : undefined}>
              <span role="cell"><strong>{ruleName(r, types)}</strong><small>{isIncident(r) ? 'Incident hazard' : modeLabel(ruleMode(r, types))}</small></span>
              <span role="cell">{isIncident(r) ? 'Not applicable' : band(r.warningThreshold, r.warningExitThreshold, unitName(r.thresholdUnit))}</span>
              <span role="cell">{isIncident(r) ? 'Not applicable' : band(r.criticalThreshold, r.criticalExitThreshold, unitName(r.thresholdUnit))}</span>
              <span role="cell">{r.sustainSec}s</span>
              <span role="cell">{r.cooldownSec}s</span>
              <span role="cell"><Chip tone={needsDensity(r) ? 'warning' : r.enabled && active ? 'success' : 'neutral'}>{needsDensity(r) ? 'Needs update' : r.enabled ? active ? 'Enabled' : 'Enabled when active' : 'Disabled'}</Chip></span>
              <div role="cell">{r.ruleId && !isIncident(r) && <>
                <Button variant="secondary" disabled={busy} aria-haspopup="dialog"
                  aria-label={`Manage response policy for ${ruleName(r, types)}`} onClick={() => setPolicyRuleId(r.ruleId!)}>Edit responses</Button>
              </>}</div>
            </div><div className={s.responseSummary} role="row"><div role="cell" aria-colspan={7}>{!r.enabled ? <small>Rule disabled · configured responses</small> : !active ? <small>Responses apply when the configuration is active</small> : null}{isIncident(r) ? 'Automatically creates an Incident and mapped tasks when detected. No Warning/Critical response policy.' : r.ruleId ? <RuleResponses ruleId={r.ruleId} revision={responseRevision} tasks={responseTasks} /> : 'Save draft to configure responses.'}</div></div></Fragment>)}
          </div> : <p className={s.missingBox}>This configuration has no monitoring rules. Edit it and add at least one rule.</p>}
          <div className={s.actions}>
            <Button disabled={busy || active} onClick={() => { fillForm(config); setReview(null); setPolicyRuleId(null); setError(''); setNotice(''); onOpen(true); }}>Edit configuration</Button>
            <Button variant="secondary" className={s.deleteButton} disabled={busy || active} onClick={() => { setError(''); setNotice(''); setDeleting(config); }}>Delete configuration</Button>
          </div>
          <div className={s.activation}>
            <div><h3>{active ? 'Configuration active' : 'Activation'}</h3>{!active && !review && <Chip tone="neutral">Not checked</Chip>}<p>{active ? 'Configuration is enabled. Check live monitoring status to confirm it is running.' : 'Review and activate the saved configuration.'}</p></div>
            {!active && <Button disabled={busy} onClick={() => void reviewConfiguration()}>Review configuration</Button>}
            {active && <Button variant="secondary" disabled={busy} onClick={() => void changeActive(false)}>Deactivate configuration</Button>}
          </div>
        </> : <div className={s.empty}>
          <p>This zone has no monitoring configuration yet.</p>
          <Button onClick={() => { fillForm(null); setError(''); setNotice(''); onOpen(true); }}>Create configuration</Button>
        </div>}
      </>}

      {!loading && showForm && <form noValidate onSubmit={e => { e.preventDefault(); void save(e.currentTarget); }}>
        <fieldset disabled={locked} className={s.fields}>
          <label className={s.field}>Configuration name<input ref={nameInput} aria-label="Configuration name" maxLength={100} value={name} onChange={e => { setName(e.target.value); touch(); }} /></label>
          <label className={s.field}>Minimum detection confidence<input aria-label="Detection confidence" type="number" min="0" max="1" step=".0001" value={confidence} onChange={e => { setConfidence(e.target.value); touch(); }} /></label>
        </fieldset>

        <h3 className={s.section}>Monitoring rules <span className={s.required}>Required</span></h3>
        <div className={`${s.addRule} ${rulesMissing ? s.addRuleMissing : ''}`}>
          <label className={s.field}><select ref={typeSelect} aria-label="Add a rule" aria-invalid={rulesMissing || undefined} disabled={locked || !ruleChoices.length} value="" onChange={e => addRule(e.target.value)}>
            <option value="" disabled>{ruleChoices.length ? 'Choose a rule to add…' : 'No more rules available'}</option>
            {ruleChoices.map(option => <option key={option.value} value={option.value} disabled={!!option.unavailableReason}>
              {option.label}{option.unavailableReason ? ' · Unavailable' : ''}
            </option>)}
          </select></label>
          {ruleChoices.filter(choice => choice.unavailableReason).map(choice => (
            <p key={choice.value} className={s.help}>{choice.label}: {choice.unavailableReason}</p>
          ))}
        </div>
        {!rules.length && <p className={rulesMissing ? s.error : s.help}>No monitoring rules yet. A configuration needs at least one rule before it can be saved.</p>}
        {rules.map(r => {
          const t = findType(r, types);
          const incident = isIncident(r);
          const sustainBounds = incident ? incidentSustainBounds[t?.code ?? r.eventCode ?? ''] : undefined;
          const label = t?.name ?? r.eventName ?? 'Unknown rule type';
          const mode = ruleMode(r, types);
          const { errors } = validateThresholds(r);
          const checkoutMode = isCheckoutMode(mode);
          const supported = incident ? !!t?.supported && incidentCodes.has(t.code) : checkoutMode
            ? zone.zoneType === 'CHECKOUT' && !!t?.supported
            : !!t?.measurementOptions?.some(option => option.mode === mode && option.supported);
          const parameters = incident || mode === 'CHECKOUT_CAPACITY' ? checkoutParameters(r) : {};
          const savedRule = config?.rules.find(saved => ruleKey(saved) === ruleKey(r));
          const referenceChanged = Number(parameters.referenceVersion ?? 0) !== Number(savedRule ? checkoutParameters(savedRule).referenceVersion ?? 0 : 0);
          return <section key={ruleKey(r)} className={s.rule}>
            <div className={s.head}><h3>{label}</h3><Button variant="secondary" className={s.deleteButton} disabled={locked} onClick={() => setRuleToRemove(r)}>Remove {label}</Button></div>
            {!supported && <p className={s.help}>This measurement mode is unavailable.</p>}
            {!supported && checkoutMode && zone.zoneType !== 'CHECKOUT' && <p className={s.help}>{label} only applies to checkout zones. Use Overcrowding / Congestion for other areas.</p>}
            {!supported && t?.unsupportedReason && <p className={s.help}>{t.unsupportedReason}</p>}
            {!incident && <div className={s.thresholdPairs}>
              {thresholdFields.map(({ level, entry, exit }) => {
                return <fieldset key={level} disabled={locked} className={s.thresholdPair}>
                  <legend>{level}</legend>
                  <div className={s.thresholdInputs}>
                    {([entry, exit] as const).map(key => {
                      const isExit = key === exit;
                      const error = showRequiredThresholds || r[key].trim() ? errors[key] : undefined;
                      const errorId = `${r.eventTypeId}-${key}-error`;
                      return <label key={key} className={s.field}>
                        {isExit ? 'Exit when' : 'Enter when'} {unitName(r.thresholdUnit)} {isExit ? '<' : '≥'}
                        <input aria-label={`${label} ${level.toLowerCase()}${isExit ? ' exit' : ''}`}
                          aria-invalid={Boolean(error) || undefined} aria-describedby={error ? errorId : undefined}
                          type="number" min="0" step={r.thresholdUnit === 'PEOPLE' ? '1' : '.0001'} required
                          value={r[key]} onChange={e => changeRule(ruleKey(r), { [key]: e.target.value })} />
                        {error && <span id={errorId} className={s.fieldError}>{error}</span>}
                      </label>;
                    })}
                  </div>
                </fieldset>;
              })}
            </div>}
            <fieldset disabled={locked} className={s.fields}>
              <label className={s.field}>Sustain time (seconds)<input aria-label={label + ' sustain time'} type="number" min={sustainBounds?.[0] ?? 0} max={sustainBounds?.[1] ?? 2147483647} step="1" value={r.sustainSec} onChange={e => changeRule(ruleKey(r), { sustainSec: e.target.value })} /></label>
              {(incident || mode === 'CROWD_DENSITY' || checkoutMode) && supported && <label className={s.field}>Clear duration (seconds)
                <input aria-label={label + ' clear duration'} type="number" min="1" max={incident ? 600 : 86400} step="1" value={r.clearDurationSec}
                  onChange={e => changeRule(ruleKey(r), { clearDurationSec: e.target.value })} />
              </label>}
              <label className={s.field}>{incident ? 'Incident cooldown (seconds)' : 'Event cooldown (seconds)'}<input aria-label={label + ' cooldown'} type="number" min="0" step="1" value={r.cooldownSec} onChange={e => changeRule(ruleKey(r), { cooldownSec: e.target.value })} /></label>
              <label className={s.check}>
                <Toggle label={label + ' enabled'} on={r.enabled} disabled={!r.enabled && (!supported || t?.status !== 'ACTIVE')}
                  onChange={enabled => changeRule(ruleKey(r), { enabled })} />
                Enabled
              </label>
            </fieldset>
            {incident && <>
              <p className={s.help}>Automatically creates an Incident and mapped tasks. Cooldown starts after the Incident is closed or dismissed.</p>
              {t?.code === 'SPILL_BROKEN_EQUIPMENT' && <fieldset disabled={locked} className={s.reference}>
                <legend>Clean-floor reference</legend>
                <p className={s.help}>Use a clean floor in the camera ROI. The reference is updated after you save, review and activate this configuration.</p>
                <Button variant="secondary" disabled={!Number.isInteger(Number(parameters.referenceVersion ?? 0)) || Number(parameters.referenceVersion ?? 0) < 0 || Number(parameters.referenceVersion ?? 0) >= 2147483647}
                  onClick={() => changeRule(ruleKey(r), { parametersJson: JSON.stringify({ ...parameters, referenceVersion: Number(parameters.referenceVersion ?? 0) + 1 }) })}>Update reference on activation</Button>
                {referenceChanged && <p role="status" className={s.help}>Reference update selected. Save, review and activate to apply.</p>}
              </fieldset>}
              <details className={s.advanced} onInvalid={e => { e.currentTarget.open = true; }}>
                <summary>Advanced detection settings</summary>
                <fieldset disabled={locked} className={s.fields}>
              <label className={s.field}>Detection confidence override
                <input aria-label={label + ' minimum confidence'} type="number" min="0" max="1" step=".0001" placeholder={confidence}
                  value={String(parameters.minConfidence ?? '')} onChange={e => { const next = { ...parameters }; if (e.target.value === '') delete next.minConfidence; else next.minConfidence = e.target.value; changeRule(ruleKey(r), { parametersJson: JSON.stringify(next) }); }} />
                <span className={s.fieldHelp}>Optional, 0–1. Leave blank to use the configuration value.</span>
              </label>
              {t?.code === 'PATHWAY_OBSTRUCTION' && <label className={s.field}>Minimum obstruction coverage
                <input aria-label={label + ' minimum blocked ratio'} type="number" min="0" max="1" step=".0001" value={String(parameters.minBlockRatio ?? .3)}
                  onChange={e => changeRule(ruleKey(r), { parametersJson: JSON.stringify({ ...parameters, minBlockRatio: e.target.value }) })} />
                <span className={s.fieldHelp}>Fraction of the camera ROI that must be blocked (0–1; 0.3 = 30%).</span>
              </label>}
              {t?.code === 'SPILL_BROKEN_EQUIPMENT' && <label className={s.field}>Floor-change threshold
                  <input aria-label={label + ' difference threshold'} type="number" min="5" max="100" step="1" value={String(parameters.diffThreshold ?? 22)}
                    onChange={e => changeRule(ruleKey(r), { parametersJson: JSON.stringify({ ...parameters, diffThreshold: e.target.value }) })} />
                  <span className={s.fieldHelp}>5–100. Lower values detect smaller changes from the clean-floor reference.</span>
                </label>}
                </fieldset>
              </details>
            </>}
            {mode === 'CHECKOUT_CAPACITY' && <fieldset disabled={locked} className={s.fields}>
              <label className={s.field}>Minimum queue (people)
                <input type="number" min="1" max="2147483647" step="1"
                  value={typeof parameters.minQueue === 'number' ? parameters.minQueue : ''}
                  onChange={e => changeRule(ruleKey(r), { parametersJson: JSON.stringify({ ...parameters, minQueue: e.target.value === '' ? null : Number(e.target.value) }) })} />
              </label>
              <label className={s.field}>Alert when no counter is staffed
                <select value={typeof parameters.noStaffedAlertLevel === 'string' ? parameters.noStaffedAlertLevel : ''}
                  onChange={e => changeRule(ruleKey(r), { parametersJson: JSON.stringify({ ...parameters, noStaffedAlertLevel: e.target.value }) })}>
                  <option value="">Choose an alert level</option><option value="WARNING">Warning</option><option value="CRITICAL">Critical</option>
                </select>
              </label>
            </fieldset>}
          </section>;
        })}
        <div className={s.actions}>
          {dirty && <span className={s.help}>Unsaved changes</span>}
          <Button type="submit" disabled={locked}>{busy ? 'Saving…' : 'Save configuration'}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => {
            fillForm(config); setError(''); setNotice(''); closeEditor();
          }}>Cancel</Button>
        </div>
      </form>}
    </section>


    {review && !showForm && <section className={`${s.panel} ${s.review}`} id="configuration-review" aria-labelledby="configuration-review-title">
      <h2 tabIndex={-1} className={s.title} id="configuration-review-title">Review & activate</h2>
      {!active && <Chip tone={review.canActivate && !dirty && !congestionBlocked && !incidentBlocked && !needsThresholdUpdate ? 'success' : 'warning'}>{dirty ? 'Not checked' : review.canActivate && !congestionBlocked && !incidentBlocked && !needsThresholdUpdate ? 'Ready to activate' : 'Needs setup'}</Chip>}
      <h3>Mapped cameras & camera ROI</h3>
      {review.cameras.some(camera => camera.sourceType === 'RECORDED') && <Chip tone="warning">Recorded test footage</Chip>}
      <p className={s.help}><a href={`/admin/store-layout?floorId=${encodeURIComponent(zone.floorId)}&zoneId=${encodeURIComponent(zoneId)}&from=monitoring${review.cameras.length === 1 ? `&cameraId=${encodeURIComponent(review.cameras[0].cameraId)}` : ''}`}>Review or edit camera ROI in Store layout</a></p>
      <ZonePreview key={zoneId} review={review} busy={busy} />
      {reviewMessages(review).map(message => <p key={message} className={s.error}>{message}</p>)}
      <Button disabled={busy || dirty || active || !review.canActivate || congestionBlocked || incidentBlocked || needsThresholdUpdate} onClick={() => void changeActive(true)}>Activate configuration</Button>
    </section>}
    {showForm && ruleToRemove && <Dialog title="Remove monitoring rule?" busy={false} onClose={() => setRuleToRemove(null)}>
      <p className={s.alertBox}>{rules.length === 1
        ? 'A configuration must have at least one rule.'
        : <span><strong>{ruleName(ruleToRemove, types)}</strong> will be removed from this draft. Saving the configuration applies the removal to this zone.</span>}</p>
      <div className={s.actions}>
        <Button className={s.confirmDelete} disabled={rules.length <= 1} onClick={confirmRemoveRule}>Remove rule</Button>
        <Button variant="secondary" data-autofocus onClick={() => setRuleToRemove(null)}>Cancel</Button>
      </div>
    </Dialog>}
    {deleting && <Dialog title="Delete monitoring configuration?" busy={busy} onClose={() => { setDeleting(null); setError(''); }}>
      <p className={s.help}>Delete <strong>{deleting.name}</strong> for <strong>{zone.name}</strong> on {floorName}?</p>
      <p className={s.alertBox}>This permanently removes the configuration and its monitoring rules. The zone, cameras and ROI mappings are kept.</p>
      {error && <p className={s.alertBox} role="alert">{error}</p>}
      <div className={s.actions}><Button className={s.confirmDelete} disabled={busy} onClick={() => void removeConfiguration()}>{busy ? 'Deleting…' : 'Delete configuration'}</Button><Button variant="secondary" data-autofocus disabled={busy} onClick={() => { setDeleting(null); setError(''); }}>Cancel</Button></div>
    </Dialog>}
    </div>
    {policyRule && policyRule.ruleId && <Dialog title="Response policy" className={s.policyDialog} busy={policyBusy} onClose={() => setPolicyRuleId(null)}>
      <strong>{ruleName(policyRule, types)} · {zone.name}</strong>
      <ResponsePolicyEditor key={policyRule.ruleId} ruleId={policyRule.ruleId} eventTypeId={policyRule.eventTypeId ?? ''}
        compact onSaved={() => { setResponseRevision(n => n + 1); setReview(null); }} onBusyChange={setPolicyBusy} />
    </Dialog>}
  </div>;
}

