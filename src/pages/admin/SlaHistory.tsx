import { useEffect, useState } from 'react';
import { listAuditLogs, type AuditLogEntry } from '../../api/auditLogs';
import type { SlaPolicySummary } from '../../api/slaPolicies';
import { Dialog } from '../../components/Dialog';
import { Button } from '../../components/ui';
import { duration } from './slaFormat';
import s from './SlaPolicies.module.css';

type Values = Partial<Pick<SlaPolicySummary, 'version' | 'isEnabled' | 'priorityCode' | 'responseTargetSec' | 'resolutionTargetSec' | 'offerTimeoutSec' | 'warningPercent'>>
  & { alertLevel?: string; warningRoles?: string[]; breachRoles?: string[] };
type Version = { key: string; values: Values; previous: Values | null; savedAt: string | null; savedBy: string; change: string };
const timing = ['isEnabled', 'priorityCode', 'responseTargetSec', 'resolutionTargetSec', 'offerTimeoutSec', 'warningPercent'] as const;
const headers = ['Status', 'Priority', 'Response', 'Resolution', 'Offer timeout', 'Warning at'];
const when = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const HISTORY_LIMIT = 100;

function parse(json: string | null): Values | null {
  try {
    const value: unknown = json ? JSON.parse(json) : null;
    return value && typeof value === 'object' ? value as Values : null;
  } catch { return null; }
}
const roleNames = (roles?: string[]) => roles?.map(role => role === 'OPERATOR' ? 'Operator' : 'Manager').join(' + ') ?? '—';
function changeOf(row: AuditLogEntry, values: Values) {
  if (row.action === 'CREATE_SLA_POLICY') return 'Policy created';
  if (row.action === 'UPDATE_SLA_ESCALATION') return `Escalation: warning → ${roleNames(values.warningRoles)}, breach → ${roleNames(values.breachRoles)}`;
  if (row.action === 'UPDATE_SLA_ALERT_ACTION') return `${values.alertLevel ?? 'Alert'} response changed`;
  if (row.action === 'DELETE_SLA_ALERT_ACTION') return `${values.alertLevel ?? 'Alert'} response removed`;
  return 'SLA values updated';
}
function show(key: typeof timing[number], values: Values) {
  const value = values[key];
  if (value === undefined) return '—';
  if (key === 'isEnabled') return value ? 'Active' : 'Disabled';
  if (key === 'priorityCode') return String(value);
  return key === 'warningPercent' ? `${value}%` : duration(Number(value));
}
/** Newest first. The values before the oldest recorded change are the earliest version still known. */
function toVersions(rows: AuditLogEntry[]): Version[] {
  const versions = rows.flatMap((row): Version[] => {
    const values = parse(row.newValuesJson);
    return values ? [{ key: row.auditLogId, values, previous: parse(row.oldValuesJson), savedAt: row.createdAt, savedBy: row.userName ?? 'System', change: changeOf(row, values) }] : [];
  }).sort((a, b) => (b.values.version ?? 0) - (a.values.version ?? 0));
  const first = versions.at(-1);
  if (first?.previous) versions.push({ key: 'before', values: first.previous, previous: null, savedAt: null, savedBy: '—', change: 'Earliest recorded version' });
  return versions;
}

/** Every saved version of one SLA policy, read from the append-only audit log. */
export function SlaHistory({ name, policy, onClose }: { name: string; policy: SlaPolicySummary; onClose: () => void }) {
  const [versions, setVersions] = useState<Version[]>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void listAuditLogs({ entityType: 'SLAPolicy', entityId: policy.policyId, pageSize: HISTORY_LIMIT }, controller.signal)
      .then(page => { if (!controller.signal.aborted) setVersions(toVersions(page.items)); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'The version history could not be loaded.'); });
    return () => controller.abort();
  }, [policy.policyId, attempt]);
  // A policy saved before history was recorded has no rows yet: show at least its current version.
  const shown = versions?.length ? versions
    : versions && [{ key: 'current', values: policy, previous: null, savedAt: policy.updatedAt, savedBy: '—', change: 'Current version. Earlier versions were not recorded.' }];

  return <Dialog title="Version history" busy={false} className={s.history} onClose={onClose}>
    <p className={s.historyName}>{name}</p>
    {error && <p className={s.error} role="alert">{error} <Button variant="secondary" onClick={() => { setError(''); setAttempt(n => n + 1); }}>Retry</Button></p>}
    {!shown && !error && <p className={s.muted} role="status">Loading version history…</p>}
    {shown && <div className={s.tableWrap}><table className={s.table} aria-label={`${name} version history`}>
      <thead><tr><th scope="col">Version</th><th scope="col">Saved</th>{headers.map(header => <th key={header} scope="col">{header}</th>)}</tr></thead>
      <tbody>{shown.map(version => <tr key={version.key}>
        <td><strong>v{version.values.version ?? '—'}</strong>{version.values.version === policy.version && ' · Current'}<small className={s.muted}>{version.change}</small></td>
        <td>{version.savedAt ? when.format(new Date(version.savedAt)) : '—'}<small className={s.muted}>{version.savedBy}</small></td>
        {timing.map(key => {
          const changed = version.previous !== null && version.previous[key] !== version.values[key];
          return <td key={key} className={changed ? s.changed : undefined} title={changed ? `Was ${show(key, version.previous!)}` : undefined}>{show(key, version.values)}</td>;
        })}
      </tr>)}</tbody>
    </table></div>}
  </Dialog>;
}
