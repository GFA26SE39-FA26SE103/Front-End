import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../api/client';
import { Card } from '../../components/ui';
import nav from './DetailNavigation.module.css';
import s from './ActivityHeatmap.module.css';

type Zone = { zoneId: string; name: string; floorId: string; floor: string; polygon: string };
type Cell = { zoneId: string; weekday: number; hour: number; events: number; incidents: number };
type Activity = { zones: Zone[]; cells: Cell[] };
const weekdays = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const hours = Array.from({ length: 24 }, (_, i) => i);
const label = (hour: number) => String(hour).padStart(2, '0');

function bounds(zone: Zone) {
  try {
    const points: { x?: number; X?: number; y?: number; Y?: number }[] = JSON.parse(zone.polygon);
    const x = points.map(p => (p.x ?? p.X ?? NaN) * 900);
    const y = points.map(p => (p.y ?? p.Y ?? NaN) * 450);
    if (!x.length || ![...x, ...y].every(Number.isFinite)) return null;
    return { x: Math.min(...x), y: Math.min(...y), width: Math.max(...x) - Math.min(...x), height: Math.max(...y) - Math.min(...y) };
  } catch { return null; }
}

export default function ActivityHeatmap({ query }: { query: string }) {
  const [data, setData] = useState<Activity>();
  const [failed, fail] = useState(false);
  const [metric, setMetric] = useState<'events' | 'incidents'>('events');
  const [mode, setMode] = useState('zone');
  const [floor, setFloor] = useState('');
  const [hour, setHour] = useState('');
  const [selection, select] = useState<{ zone?: string; title: string }>();
  useEffect(() => {
    const controller = new AbortController();
    apiFetch<Activity>('/api/manager/analytics/heatmap?' + query, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setData(value); })
      .catch(() => { if (!controller.signal.aborted) fail(true); });
    return () => controller.abort();
  }, [query]);

  if (failed) return <p role="alert">Could not load the heatmap.</p>;
  if (!data) return <p role="status">Loading heatmap…</p>;
  const floors = new Map(data.zones.map(z => [z.floorId, z.floor]));
  const map = mode === 'map';
  const floorId = floor || (map ? data.zones[0]?.floorId : '');
  const zones = data.zones.filter(z => !floorId || z.floorId === floorId);
  const ids = new Set(zones.map(z => z.zoneId));
  const rows = mode === 'day' ? weekdays.map((name, i) => ({ name, id: String(i) }))
    : zones.map(z => ({ name: z.name, id: z.zoneId }));
  const counts = new Map<string, number>();
  for (const c of data.cells) {
    if (!ids.has(c.zoneId) || (map && hour && c.hour !== Number(hour))) continue;
    const key = map ? c.zoneId : (mode === 'day' ? c.weekday : c.zoneId) + '-' + c.hour;
    counts.set(key, (counts.get(key) ?? 0) + c[metric]);
  }
  const peak = Math.max(0, ...counts.values());
  const shade = (n: number) => n ? 'color-mix(in srgb, var(--color-primary) ' + Math.round(20 + 80*n/peak) + '%, var(--color-surface))' : 'var(--color-border)';
  const params = new URLSearchParams(query);
  params.set('source', metric.toUpperCase());
  const target = selection?.zone ?? (zones.length === 1 ? zones[0].zoneId : '');
  if (target) params.set('zoneId', target);
  return <Card>
    <div className={s.bar}>
      <h2>Activity heatmap</h2>
      <select aria-label="Heatmap view" value={mode} onChange={e => { setMode(e.target.value); select(undefined); }}>
        <option value="zone">Zone × hour</option><option value="day">Weekday × hour</option><option value="map">Floor map</option>
      </select>
      <select aria-label="Record type" value={metric} onChange={e => { setMetric(e.target.value === 'events' ? 'events' : 'incidents'); select(undefined); }}>
        <option value="events">Events</option><option value="incidents">Incidents</option>
      </select>
      <select aria-label="Floor" value={floorId} onChange={e => { setFloor(e.target.value); select(undefined); }}>
        {!map && <option value="">All floors</option>}
        {[...floors].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      {map && <select aria-label="Hour" value={hour} onChange={e => { setHour(e.target.value); select(undefined); }}>
        <option value="">All hours</option>{hours.map(h => <option key={h} value={h}>{label(h)}:00</option>)}
      </select>}
    </div>
    {!peak ? <p>No {metric} in this selection.</p> : map ? <>
      <svg viewBox="0 0 900 450" className={s.map} aria-label="Zone totals">
        {zones.map(z => {
          const rect = bounds(z);
          const n = counts.get(z.zoneId) ?? 0;
          const title = z.name + ' · ' + n + ' ' + (n === 1 ? metric.slice(0, -1) : metric);
          const activate = () => select({ zone: z.zoneId, title });
          return rect && <g key={z.zoneId} role="button" tabIndex={0} aria-label={title} onClick={activate}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); } }}>
            <title>{title}</title>
            <rect {...rect} fill={shade(n)} stroke={selection?.zone === z.zoneId ? 'var(--color-text)' : 'var(--color-surface)'} strokeWidth={3} />
            <text x={rect.x + rect.width / 2} y={rect.y + rect.height / 2} textAnchor="middle" dominantBaseline="middle"
              fill="var(--color-text)" fontSize={Math.min(17, rect.height / 2, rect.width / 2)}>{n}</text>
          </g>;
        })}
      </svg>
      <div className={s.bar}>{zones.map(z => <button key={z.zoneId} onClick={() => select({ zone: z.zoneId, title: z.name })}>{z.name} · {counts.get(z.zoneId) ?? 0}</button>)}</div>
    </> : <div className={s.scroll}>
      <div className={s.grid}><span />{hours.map(h => <span key={h}>{label(h)}</span>)}
        {rows.map(row => <div className={s.line} key={row.id}><strong>{row.name}</strong>{hours.map(h => {
          const n = counts.get(row.id + '-' + h) ?? 0;
          const title = row.name + ' · ' + label(h) + ':00 · ' + n + ' ' + (n === 1 ? metric.slice(0, -1) : metric);
          return <button key={h} title={title} aria-label={title} aria-pressed={selection?.title === title}
            style={{ background: shade(n) }} disabled={!n} onClick={() => select({ zone: mode === 'zone' ? row.id : undefined, title })}>{n || ''}</button>;
        })}</div>)}
      </div>
    </div>}
    {peak > 0 && <div className={s.bar}>
      <span>0</span><i className={s.scale} /><span>{peak} {peak === 1 ? metric.slice(0, -1) : metric}</span>
      <strong>{selection?.title}</strong>
      {(!floorId || target) && <Link className={nav.action} to={'/manager/recommendations?' + params}>{target ? 'Review zone' : 'Review period'} →</Link>}
    </div>}
  </Card>;
}
