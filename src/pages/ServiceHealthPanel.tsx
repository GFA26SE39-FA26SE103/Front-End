import { displayStatus } from '../displayStatus';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readServiceHealth, runServiceChecks, type ServiceHealthView } from '../api/serviceHealth';
import { CAMERA_HEALTH_POLL_MS } from '../api/setup';
import { Button, Chip } from '../components/ui';
import s from './SetupHealth.module.css';
import { observeRealtimeRefresh } from '../realtime/refresh';

// The API includes the configured store offset. Preserve it even on a remote administrator's device.
const storeDateTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric',
  hour: 'numeric', minute: '2-digit', second: '2-digit', hourCycle: 'h12',
});
const storeTime = (iso: string) => {
  // Format the store's supplied wall-clock time, not the administrator's device timezone.
  if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(iso)) return '—';
  const date = new Date(iso.replace(/(?:Z|[+-]\d{2}:\d{2})$/, 'Z'));
  if (!Number.isFinite(date.getTime())) return '—';
  return storeDateTime.formatToParts(date).map(part => part.type === 'dayPeriod' ? part.value.toUpperCase() : part.value).join('');
};

export default function ServiceHealthPanel() {
  const [data, setData] = useState<ServiceHealthView | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const request = useRef<AbortController | null>(null);
  const queued = useRef(false);
  const refresh = useCallback(async function refresh(manual: boolean) {
    if (request.current && !manual) { queued.current = true; return; }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setChecking(manual);
    try {
      const result = await (manual ? runServiceChecks : readServiceHealth)(controller.signal);
      if (!controller.signal.aborted) { setData(result); setError(''); }
    } catch {
      if (!controller.signal.aborted) setError(manual ? 'Could not complete service checks.' : 'Service status could not be refreshed.');
    } finally {
      if (request.current === controller) {
        request.current = null; setChecking(false);
        if (queued.current && !controller.signal.aborted) { queued.current = false; void refresh(false); }
      }
    }
  }, []);

  useEffect(() => {
    const stop = observeRealtimeRefresh(() => refresh(false), ['health'], CAMERA_HEALTH_POLL_MS);
    return () => { stop(); queued.current = false; request.current?.abort(); request.current = null; };
  }, [refresh]);

  return <section className={s.panel}>
    <div className={s.head}><h2>Service health</h2><Button variant="secondary" disabled={checking} onClick={() => void refresh(true)}>
      {checking ? 'Checking services…' : 'Check services'}</Button></div>
    {error && <p role="alert" className={s.alert}>{error}{data && ' Showing the last successful snapshot.'}</p>}
    {!data && !error && <p role="status">Loading service health…</p>}
    {data && <>
      <div className={s.tableWrap}><table aria-label="Service health"><thead><tr>
        <th>Service</th><th>Status</th><th>Last check (store time)</th><th>Response</th><th>Details</th>
      </tr></thead><tbody>{data.services.map(check => <tr key={check.service}>
        <td>{check.service}</td><td><Chip tone={check.status === 'HEALTHY' ? 'success' : check.status === 'UNAVAILABLE' ? 'danger' : check.status === 'DEGRADED' ? 'warning' : 'neutral'}>{displayStatus(check.status)}</Chip></td>
        <td>{check.checkedAt ? storeTime(check.checkedAt) : 'Awaiting first check'}</td>
        <td>{check.responseMs === null ? '—' : check.responseMs + ' ms'}</td>
        <td>{displayStatus(check.severity)} · {check.summary}</td>
      </tr>)}</tbody></table></div>
      <h3>Service issues and recoveries</h3>
      {!data.historyAvailable ? <p role="alert">Service issue history is temporarily unavailable.</p>
        : !data.issues.length ? <p className={s.empty}>No recorded service issues.</p>
        : <div className={s.tableWrap}><table aria-label="Service issue history"><thead><tr><th>Service</th><th>Issue</th><th>Detected</th><th>Recovery</th></tr></thead>
          <tbody>{data.issues.map(issue => <tr key={issue.id}><td>{issue.service}</td><td>{issue.status} · {issue.summary}</td>
            <td>{storeTime(issue.detectedAt)}</td><td>{issue.resolvedAt ? 'Resolved ' + storeTime(issue.resolvedAt) : 'Open'}</td></tr>)}</tbody></table></div>}
    </>}
  </section>;
}
