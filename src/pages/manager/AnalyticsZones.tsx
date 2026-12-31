import { useState } from 'react';
import type { AnalyticsZones as Zones, CustomerTraffic } from '../../api/analytics';
import { Card } from '../../components/ui';
import { hourRange, trafficText, trafficValue } from './useCustomerTraffic';
import s from './Analytics.module.css';

type Zone = Zones['zones'][number];
type Row = Zone & { traffic?: CustomerTraffic['zones'][number] };
type Column = { label: string; value: (row: Row) => string | number | null; text: (row: Row) => string };
const count = (value: number) => value.toLocaleString('en-GB');
const percent = (value: number | null) => value === null ? '—' : `${value.toFixed(1)}%`;
const columns: Column[] = [
  { label: 'Zone', value: row => row.zoneName, text: row => row.zoneName },
  { label: 'People', value: row => trafficValue(row.traffic?.figures, 'averagePeople'), text: row => trafficText(trafficValue(row.traffic?.figures, 'averagePeople'), 'averagePeople') },
  { label: 'People/m²', value: row => trafficValue(row.traffic?.figures, 'density'), text: row => trafficText(trafficValue(row.traffic?.figures, 'density'), 'density') },
  { label: 'Queue', value: row => trafficValue(row.traffic?.figures, 'averageQueue'), text: row => trafficText(trafficValue(row.traffic?.figures, 'averageQueue'), 'averageQueue') },
  { label: 'Average wait', value: row => trafficValue(row.traffic?.figures, 'averageWait'), text: row => trafficText(trafficValue(row.traffic?.figures, 'averageWait'), 'averageWait') },
  { label: 'Longest wait', value: row => trafficValue(row.traffic?.figures, 'longestWait'), text: row => trafficText(trafficValue(row.traffic?.figures, 'longestWait'), 'longestWait') },
  { label: 'Left queue', value: row => trafficValue(row.traffic?.figures, 'leftQueue'), text: row => trafficText(trafficValue(row.traffic?.figures, 'leftQueue'), 'leftQueue') },
  { label: 'Busiest hour', value: row => row.traffic?.busiestHour ?? null, text: row => hourRange(row.traffic?.busiestHour ?? null) },
  { label: 'Events', value: row => row.summary.events.total, text: row => count(row.summary.events.total) },
  { label: 'Incidents', value: row => row.summary.incidents.total, text: row => count(row.summary.incidents.total) },
  { label: 'Tasks', value: row => row.summary.tasks.total, text: row => count(row.summary.tasks.total) },
  { label: 'SLA met', value: row => row.summary.tasks.responseSla.metPercent, text: row => percent(row.summary.tasks.responseSla.metPercent) },
];

export function AnalyticsZones({ zones, traffic }: { zones: Zone[]; traffic?: CustomerTraffic }) {
  const [sort, setSort] = useState({ label: 'Incidents', descending: true });
  const column = columns.find(item => item.label === sort.label)!;
  const measured = new Map(traffic?.zones.map(zone => [zone.zoneId, zone]));
  const all = zones.map((zone): Row => ({ ...zone, traffic: measured.get(zone.zoneId) }));
  // A zone chosen in the filter always keeps its row; otherwise zones with nothing recorded are left out.
  const rows = all.filter(({ summary, traffic: people }) => all.length === 1 || !!people?.figures.observedSeconds || people?.figures.finishedWaits != null
    || summary.events.total + summary.incidents.total + summary.tasks.total > 0).sort((a, b) => {
    const left = column.value(a), right = column.value(b);
    // Zones without a value stay last in either direction.
    if (left === null || right === null) return Number(left === null) - Number(right === null);
    const order = typeof left === 'string' ? left.localeCompare(String(right)) : left - Number(right);
    return (sort.descending ? -order : order) || b.summary.events.total - a.summary.events.total;
  });

  return <Card><h2>Zones</h2>
    <div className={s.tableScroll}><table className={s.zones} aria-label="Zones">
      <thead><tr>{columns.map(({ label }) => {
        const active = label === sort.label;
        return <th key={label} scope="col" aria-sort={active ? sort.descending ? 'descending' : 'ascending' : undefined}>
          <button type="button" onClick={() => setSort({ label, descending: active ? !sort.descending : label !== 'Zone' })}>{label}<span aria-hidden="true">{active ? sort.descending ? '↓' : '↑' : ''}</span></button>
        </th>;
      })}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.zoneId}>{columns.map((item, index) => index === 0
        ? <th key={item.label} scope="row">{item.text(row)}</th> : <td key={item.label}>{item.text(row)}</td>)}</tr>)}
        {rows.length === 0 && <tr><td colSpan={columns.length}>{zones.length ? 'No activity in this period.' : 'No zones are configured.'}</td></tr>}</tbody>
    </table></div>
  </Card>;
}
