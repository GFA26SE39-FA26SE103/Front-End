import { useState } from 'react';
import type { TrafficSource } from '../../api/analytics';
import { Button, Card } from '../../components/ui';
import { hourRange, trafficText, trafficValue, type useCustomerTraffic } from './useCustomerTraffic';
import s from './Analytics.module.css';

type Metric = 'averagePeople' | 'averageQueue' | 'averageWait' | 'longestWait' | 'leftQueue';
const sources: Record<TrafficSource, string> = { LIVE: 'Live camera', RECORDED: 'Demo video' };
const metrics: Record<Metric, string> = { averagePeople: 'Average people', averageQueue: 'Average queue', averageWait: 'Average wait', longestWait: 'Longest wait', leftQueue: 'Left queue' };

export function CustomerTraffic({ traffic }: { traffic: ReturnType<typeof useCustomerTraffic> }) {
  const [metric, setMetric] = useState<Metric>('averagePeople');
  const { source, setSource, data, error, retry } = traffic;
  const highest = Math.max(...(data?.hours ?? []).map(hour => trafficValue(hour.figures, metric) ?? 0));
  const measured = data?.hours.some(hour => trafficValue(hour.figures, metric) !== null);

  return <Card>
    <div className={s.sectionHeading}><h2>Customers by hour</h2><div className={s.chartControls}>
      <select aria-label="Source" value={source} onChange={event => setSource(event.target.value as TrafficSource)}>{Object.entries(sources).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      <select aria-label="Hourly metric" value={metric} onChange={event => setMetric(event.target.value as Metric)}>{Object.entries(metrics).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
    </div></div>
    {!data && !error && <p className={s.chartEmpty} role="status">Loading customers…</p>}
    {error && <div className={s.chartEmpty} role="alert"><p>{error}</p><Button variant="secondary" onClick={retry}>Retry</Button></div>}
    {data && !measured && <p className={s.chartEmpty}>No data</p>}
    {data && measured && <div className={s.chartScroll}><ol className={`${s.chart} ${s.hours}`} aria-label={`${metrics[metric]} by hour`}>
      {data.hours.map(({ hour, figures }) => {
        const value = trafficValue(figures, metric);
        const label = `${hourRange(hour)}: ${value === null ? 'No data' : trafficText(value, metric)}`;
        return <li key={hour} className={s.chartColumn} title={label} aria-label={label}>
          <div className={s.barTrack} aria-hidden="true">{value !== null && <>
            <div className={s.bar} style={{ height: `${100 * value / (highest || 1)}%` }} />
            {value === highest && <span style={{ bottom: `${100 * value / (highest || 1)}%` }}>{trafficText(value, metric)}</span>}
          </>}</div>
          <span className={s.tick} aria-hidden="true">{hour % 3 === 0 ? String(hour).padStart(2, '0') : ''}</span>
        </li>;
      })}
    </ol></div>}
  </Card>;
}
