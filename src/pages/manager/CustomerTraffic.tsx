import { useEffect, useState } from 'react';
import { ApiError } from '../../api/client';
import { getCustomerTraffic, type CustomerTraffic as Traffic, type TrafficSource } from '../../api/analytics';
import { Button, Card } from '../../components/ui';
import { observeRealtimeRefresh } from '../../realtime/refresh';
import s from './Analytics.module.css';

type Metric = 'averagePeople' | 'averageQueue';
type Result = { key: string; data?: Traffic; error?: string };
const sources: Record<TrafficSource, string> = { LIVE: 'Live camera', RECORDED: 'Demo video' };
const metrics: Record<Metric, string> = { averagePeople: 'Average people', averageQueue: 'Average queue' };
const clock = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
const hourRange = (hour: number | null) => hour === null ? '—' : `${clock(hour)}–${clock(hour + 1)}`;
const average = (value: number | null) => value === null ? '—' : value.toFixed(1);

export function CustomerTraffic({ from, to, zoneId }: { from: string; to: string; zoneId: string | null }) {
  const [source, setSource] = useState<TrafficSource>('LIVE');
  const [metric, setMetric] = useState<Metric>('averagePeople');
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const key = JSON.stringify([from, to, zoneId, source, revision]);
  const current = result?.key === key ? result : null;
  const data = current?.data;

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => getCustomerTraffic({ from, to, ...(zoneId ? { zoneId } : {}) }, source, controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({ key, data: value });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setResult({ key, error: reason instanceof ApiError ? reason.message : 'Could not load customer data. Check your connection and try again.' });
    });
    const stop = observeRealtimeRefresh(refresh, ['manager'], 30000);
    return () => { stop(); controller.abort(); };
  }, [key, from, to, zoneId, source]);

  const maximum = Math.max(...(data?.hours ?? []).map(hour => hour.figures[metric] ?? 0)) || 1;
  const measured = data?.hours.some(hour => hour.figures[metric] !== null);
  const zones = (data?.zones ?? []).filter(zone => zone.figures.averagePeople !== null)
    .sort((a, b) => b.figures.averagePeople! - a.figures.averagePeople!);
  const unmeasured = (data?.zones ?? []).filter(zone => zone.figures.averagePeople === null);

  return <Card>
    <div className={s.sectionHeading}><h2>Customers &amp; queues</h2>
      <select aria-label="Source" value={source} onChange={event => setSource(event.target.value as TrafficSource)}>{Object.entries(sources).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
    </div>
    {!current && <p className={s.loading} role="status">Loading customers…</p>}
    {current?.error && <div className={`${s.errorPanel} ${s.trafficError}`} role="alert"><p>{current.error}</p><Button variant="secondary" onClick={() => setRevision(value => value + 1)}>Retry</Button></div>}
    {data && data.summary.averagePeople === null && <p className={s.chartEmpty}>No data</p>}
    {data && data.summary.averagePeople !== null && <>
      <div className={s.trafficFigures}>
        <div><p>{zoneId ? 'Average people' : 'Average people per zone'}</p><strong>{average(data.summary.averagePeople)}</strong></div>
        <div><p>Average queue</p><strong>{average(data.summary.averageQueue)}</strong></div>
        <div><p>Busiest hour</p><strong>{hourRange(data.busiestHour)}</strong></div>
      </div>
      <div className={`${s.sectionHeading} ${s.trafficChart}`}><h3>By hour</h3>
        <select aria-label="Hourly metric" value={metric} onChange={event => setMetric(event.target.value as Metric)}>{Object.entries(metrics).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      </div>
      {measured ? <div className={s.chartScroll}><ol className={`${s.chart} ${s.hours}`} aria-label={`${metrics[metric]} by hour`}>
        {data.hours.map(({ hour, figures }) => {
          const value = figures[metric];
          const label = `${hourRange(hour)}: ${value === null ? 'No data' : average(value)}`;
          return <li key={hour} className={s.chartColumn} title={label} aria-label={label}>
            <div className={s.barTrack} aria-hidden="true">{value === null ? <em className={s.noData}>No data</em>
              : <><div className={s.bar} style={{ height: `${100 * value / maximum}%` }} /><span>{average(value)}</span></>}</div>
            <span className={s.tick} aria-hidden="true">{String(hour).padStart(2, '0')}</span>
          </li>;
        })}
      </ol></div> : <p className={s.chartEmpty}>No data</p>}
      <div className={s.tableScroll}><table><caption className={s.srOnly}>Customers by zone</caption>
        <thead><tr><th scope="col">Zone</th><th scope="col">Average people</th><th scope="col">Average queue</th><th scope="col">Busiest hour</th></tr></thead>
        <tbody>{zones.map(zone => <tr key={zone.zoneId}><th scope="row">{zone.zoneName}</th><td>{average(zone.figures.averagePeople)}</td><td>{average(zone.figures.averageQueue)}</td><td>{hourRange(zone.busiestHour)}</td></tr>)}
          {unmeasured.length > 0 && <tr title={unmeasured.map(zone => zone.zoneName).join(', ')}><th scope="row">{unmeasured.length === 1 ? unmeasured[0].zoneName : `${unmeasured.length} other zones`}</th><td colSpan={3}>No data</td></tr>}</tbody>
      </table></div>
    </>}
  </Card>;
}
