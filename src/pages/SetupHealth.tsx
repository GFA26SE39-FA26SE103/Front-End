import { Pager } from '../components/Pager';
import { useTablePage } from '../components/useTablePage';
import { displayStatus } from '../displayStatus';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AdminLayout } from '../components/AdminLayout';
import { Button, Chip, type Tone } from '../components/ui';
import { getSetupOverview, getSystemHealthStatus, type SetupZone, type SetupOverview } from '../api/setup';
import s from './SetupHealth.module.css';
import { observeRealtimeRefresh } from '../realtime/refresh';

const layoutLink = (floorId: string, zoneId?: string) => '/admin/store-layout?floorId=' + encodeURIComponent(floorId) + (zoneId ? '&zoneId=' + encodeURIComponent(zoneId) : '');
const aiLink = (zoneId: string) => '/admin/ai-config?zoneId=' + encodeURIComponent(zoneId);
const tone = (status: string): Tone => status === 'ACTIVE' || status === 'ONLINE' || status === 'READY' || status === 'AVAILABLE' ? 'success' : status === 'DRAFT' || status === 'DEGRADED' || status === 'UNKNOWN' ? 'warning' : status === 'OFFLINE' || status === 'NOT_READY' || status === 'UNAVAILABLE' ? 'danger' : 'neutral';
const stepLinks: Record<string, string> = {
  'camera-source': '/admin/cameras',
  'mapping-roi': '/admin/store-layout',
  activation: '/admin/ai-config',
};

export default function SetupHealth() {
  const [data, setData] = useState<SetupOverview | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(true);
  const [error, setError] = useState('');
  const [floorId, setFloorId] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    let controller: AbortController | null = null;
    let disposed = false;
    const refresh = async () => {
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      setRefreshing(true);
      try {
        const saved = await getSetupOverview(signal);
        if (disposed || signal.aborted) return;
        setData(saved); setError('');
        setFloorId(current => saved.floors.some(f => f.floorId === current) ? current : '');
      } catch (e) {
        if (!disposed && !signal.aborted) setError(e instanceof Error ? e.message : 'Could not load setup status.');
      } finally { if (!disposed && !signal.aborted) setRefreshing(false); }
    };
    const stop = observeRealtimeRefresh(refresh, ['health'], 30000);
    return () => { disposed = true; stop(); controller?.abort(); };
  }, [refreshKey]);
  const normalized = query.trim().toLowerCase();
  const match = (value: string) => value.toLowerCase().includes(normalized);
  const floors = data?.floors.filter(f => !floorId || f.floorId === floorId) ?? [];
  const allZones = (data?.floors ?? []).flatMap(f => f.zones);
  const configStatus = (zone: SetupZone) => zone.configuration?.status ?? 'Not configured';
  const statuses = [...new Set(['ACTIVE', 'DRAFT', ...allZones.map(configStatus), 'Not configured'])];
  const rank = (zone: SetupZone) => (configStatus(zone) === 'ACTIVE' ? 0 : 2) + Number(zone.setupReady);
  const zones = floors.flatMap(floor => floor.zones.map(zone => ({ floor, zone })))
    .filter(({ zone, floor }) => (!status || configStatus(zone) === status) &&
      (!normalized || match([zone.code, zone.name, zone.configuration?.name, floor.name].join(' '))))
    .sort((a, b) => rank(a.zone) - rank(b.zone) || a.floor.floorNumber - b.floor.floorNumber ||
      a.zone.name.localeCompare(b.zone.name, 'en', { numeric: true }));
  const { items, pager } = useTablePage(zones);
  return <AdminLayout title="Store setup overview">
    <div className={s.page}>
      {error && <div className={s.alert} role="alert">{error}{data && <p>Showing the last successful snapshot. Status may have changed.</p>}<Button variant="secondary" disabled={refreshing} onClick={() => setRefreshKey(k => k + 1)}>Retry loading setup</Button></div>}
      {!data && refreshing && <p role="status">Loading floors, zones and configurations…</p>}
      {data && <>
        {!data.hasDefaultStore && <div className={s.alert} role="alert">No default store is configured. Contact support before adding floors.</div>}
        <div className={s.stats}>
          <Stat label="Floor & zone structure" value={data.totals.floorCount + ' floors · ' + data.totals.zoneCount + ' zones'} />
          <Stat label="Monitoring rules active" value={data.totals.activeConfigurationCount + ' / ' + data.totals.zoneCount} />
          <Stat label="Camera setup" value={(data.steps.find(step => step.code === 'test-enable')?.completed ?? 0) + ' / ' + data.totals.cameraCount} />
          <Stat label="System health" value={getSystemHealthStatus(data)} to="/admin/system-health" />
        </div>
        <section className={s.panel}>
          <div className={s.head}><h2>Quick Access</h2></div>
          <div className={s.steps}>{data.steps.filter(step => Object.hasOwn(stepLinks, step.code)).map(step => {
            const complete = step.total > 0 && step.completed === step.total;
            return <Link key={step.code} to={stepLinks[step.code]} className={s.step}>
              <div className={s.head}><strong>{step.code === 'activation' ? 'Monitoring rules' : step.name}</strong><Chip tone={complete ? 'success' : step.completed ? 'warning' : 'neutral'}>{step.completed} / {step.total}</Chip></div>
              <span className={s.open}>Open setup →</span>
            </Link>;
          })}</div>
        </section>
        <div className={s.filters}>
          <label>Floor<select aria-label="Filter dashboard by floor" value={floorId} onChange={e => { setFloorId(e.target.value); pager.onChange(1); }}><option value="">All floors</option>{data.floors.map(f => <option key={f.floorId} value={f.floorId}>Floor {f.floorNumber} · {f.name}</option>)}</select></label>
          <label className={s.search}>Search<input aria-label="Search zones" value={query} onChange={e => { setQuery(e.target.value); pager.onChange(1); }} placeholder="Zone or configuration" /></label>
          <label>Status<select aria-label="Configuration status" value={status} onChange={e => { setStatus(e.target.value); pager.onChange(1); }}>
            <option value="">All statuses</option>
            {statuses.map(value => <option key={value} value={value}>{displayStatus(value)}</option>)}
          </select></label>
        </div>
        <section className={s.panel}>
          <div className={s.head}><div><h2>Zone monitoring configurations</h2></div><Link className={s.linkButton} to="/admin/ai-config">Open monitoring rules</Link></div>
          {!data.floors.length ? <p className={s.empty}>No floors yet. <Link to="/admin/store-layout">Open Store layout</Link> to begin floor and zone setup.</p> : !zones.length ? <p className={s.empty}>No zones match these filters.{!data.totals.zoneCount && <> <Link to="/admin/store-layout">Add zones in Store layout</Link>.</>}</p> :
            <div className={s.tableWrap}><table aria-label="Zone monitoring configurations"><thead><tr><th>Floor / Zone</th><th>Configuration</th><th>Status</th><th>Readiness</th><th>Actions</th></tr></thead><tbody>
              {items.map(({ floor, zone }) => <tr key={zone.zoneId}>
                <td><span className={s.muted}>Floor {floor.floorNumber} · {floor.name}</span><strong>{zone.name}</strong></td>
                <td><strong>{zone.configuration?.name ?? 'Not configured'}</strong></td>
                <td><Chip tone={tone(zone.configuration?.status ?? '')}>{displayStatus(zone.configuration?.status ?? 'Not configured')}</Chip></td>
                <td><strong className={(zone.configuration?.status === 'ACTIVE' ? zone.setupReady : zone.canActivate) ? s.ready : s.needs}>{zone.configuration?.status === 'ACTIVE' ? (zone.setupReady ? 'No setup issues' : 'Needs setup') : zone.canActivate ? 'Ready to activate' : 'Needs setup'}</strong><Requirements zone={zone} /></td>
                <td><div className={s.rowActions}><Link className={s.linkButton} to={aiLink(zone.zoneId)}>{zone.canActivate ? 'Review configuration' : zone.configuration ? 'View configuration' : 'Configure monitoring'}</Link><Link className={s.linkButton} to={layoutLink(floor.floorId, zone.zoneId)}>Configure zone layout</Link></div></td>
              </tr>)}
            </tbody></table></div>}
          <Pager label="Zone monitoring" {...pager} />
          {floors.filter(f => !f.hasMap || !f.zones.length).map(f => <p className={s.layoutIssue} key={f.floorId}>Floor {f.floorNumber} · {f.name}: {!f.hasMap ? 'floor map missing' : 'map saved'}{!f.zones.length ? ' · no zones' : ''}. <Link to={layoutLink(f.floorId)}>Complete layout</Link></p>)}
        </section>
      </>}
    </div>
  </AdminLayout>;
}

function Stat({ label, value, to }: { label: string; value: string; to?: string }) {
  return <section className={s.stat} aria-label={label}><p>{label}</p><strong className={to ? s.health : undefined} data-status={to ? value : undefined}>{to ? <Link className={s.statusLink} to={to}>{value}</Link> : value}</strong></section>;
}
function Requirements({ zone }: { zone: SetupZone }) {
  const cameraIssues = zone.setupReady ? [] : zone.cameras.flatMap(c => c.issues.map(i => ({ code: c.cameraId + i.code, message: c.code + ': ' + i.message })));
  const issues = [...zone.issues, ...cameraIssues];
  if (!issues.length && !zone.warnings.length) return null;
  return <details className={s.requirements}>
    <summary>{issues.length ? `${issues.length} missing requirement${issues.length === 1 ? '' : 's'}` : 'Details'}</summary>
    <ul>{issues.map((i, n) => <li key={i.code + n}>{i.message}</li>)}
      {zone.warnings.map(w => <li key={w}>{w}</li>)}</ul>
  </details>;
}
