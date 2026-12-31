import { useEffect, useState } from 'react';
import { ApiError } from '../../api/client';
import { getAnalyticsStaff, type AnalyticsDuration, type AnalyticsPeriod, type AnalyticsStaff } from '../../api/analytics';
import { observeRealtimeRefresh } from '../../realtime/refresh';
import { Button, Card } from '../../components/ui';
import s from './Analytics.module.css';

type Result = { key: string; data?: AnalyticsStaff; error?: string };

/** Loads apart from the other figures, and lists people by name rather than ranking them. */
export function StaffPerformance({ period, duration }: { period: AnalyticsPeriod; duration: (value: AnalyticsDuration) => string }) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const { from, to, zoneId } = period;
  const key = JSON.stringify([from, to, zoneId, revision]);
  const { data, error } = result?.key === key ? result : {};

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => getAnalyticsStaff({ from, to, ...(zoneId ? { zoneId } : {}) }, controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({ key, data: value });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setResult({ key, error: reason instanceof ApiError ? reason.message : 'Could not load staff data. Check your connection and try again.' });
    });
    const stop = observeRealtimeRefresh(refresh, ['manager'], 30000);
    return () => { stop(); controller.abort(); };
  }, [key, from, to, zoneId]);

  return <Card><h2>Staff performance</h2>
    {!data && !error && <p className={s.loading} role="status">Loading staff…</p>}
    {error && <div className={s.errorPanel} role="alert"><p>{error}</p><Button variant="secondary" onClick={() => setRevision(value => value + 1)}>Retry</Button></div>}
    {data && <div className={`${s.tableScroll} ${s.staff}`}><table className={s.zones} aria-label="Staff performance">
      <thead><tr>{['Staff', 'Role', 'Tasks done', 'On time', 'Average response'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{data.staff.map(person => <tr key={person.staffUserId}>
        <th scope="row">{person.name}</th><td>{person.specialty ?? '—'}</td><td>{person.completedTasks.toLocaleString('en-GB')}</td>
        <td>{person.onTimePercent === null ? '—' : `${person.onTimePercent.toFixed(1)}%`}</td><td>{duration(person.responseTime)}</td>
      </tr>)}
        {data.staff.length === 0 && <tr><td colSpan={5}>No tasks in this period.</td></tr>}</tbody>
    </table></div>}
  </Card>;
}
