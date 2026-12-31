import { displayStatus } from '../../displayStatus';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import navigation from './DetailNavigation.module.css';
import { ApiError } from '../../api/client';
import {
  exportAnalyticsReport, getAnalyticsOverview, getAnalyticsTrends, getAnalyticsZones,
  type AnalyticsExportFormat,
  type AnalyticsDuration, type AnalyticsOverview, type AnalyticsQuery, type AnalyticsSla,
  type AnalyticsTrends, type AnalyticsZones,
} from '../../api/analytics';
import { ManagerLayout } from '../../components/ManagerLayout';
import { Dialog } from '../../components/Dialog';
import { Button, Card } from '../../components/ui';
import { AnalyticsZones as ZoneTable } from './AnalyticsZones';
import { CustomerTraffic } from './CustomerTraffic';
import { StaffPerformance } from './StaffPerformance';
import { useCustomerTraffic } from './useCustomerTraffic';
import s from './Analytics.module.css';
import { observeRealtimeRefresh } from '../../realtime/refresh';

type Result = { key: string; data?: { overview: AnalyticsOverview; trends: AnalyticsTrends; zones: AnalyticsZones }; error?: string };
type Range = '7' | '14' | '30' | 'custom';
type Metric = 'events' | 'incidents' | 'tasks';
const metrics: Record<Metric, string> = { events: 'Events', incidents: 'Incidents', tasks: 'Tasks' };
const statusLabels: Record<string, string> = { OFFERED: 'Offered', ACCEPTED: 'Accepted', IN_PROGRESS: 'In progress', SUBMITTED: 'Awaiting verification', VERIFIED: 'Verified', CANCELLED: 'Cancelled' };
const number = (value: number) => value.toLocaleString('en-GB');
const percent = (value: number | null) => value === null ? '—' : `${value.toFixed(1)}%`;
const dateLabel = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
function periodLabel(from: string, to: string) {
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  const start = new Date(`${from}T00:00:00Z`), end = new Date(`${to}T00:00:00Z`);
  return from === to ? format.format(start) : format.formatRange(start, end);
}
function duration(value: AnalyticsDuration) {
  if (value.averageSeconds === null) return '—';
  const seconds = value.averageSeconds;
  if (seconds < 60) return `${Math.round(seconds)} sec`;
  if (seconds < 3600) return `${(seconds / 60).toFixed(1)} min`;
  return `${(seconds / 3600).toFixed(1)} hr`;
}
function errorMessage(reason: unknown) {
  if (reason instanceof ApiError && reason.status === 404) return 'Analytics is unavailable. The selected zone may have been removed, or the analytics API is not deployed yet.';
  if (reason instanceof ApiError) return reason.message;
  return 'Could not load analytics. Check your connection and try again.';
}
function dayCount(from: string, to: string) {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 + 1;
}

function daysBefore(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
}

/** The SLA cells are omitted where no SLA applies. */
function HandlingRow({ label, time, sla }: { label: string; time: AnalyticsDuration; sla?: AnalyticsSla }) {
  return <tr><th scope="row">{label}</th>
    <td title={`${number(time.samples)} ${time.samples === 1 ? 'sample' : 'samples'}`}>{duration(time)}</td>
    {sla ? <><td title={`${number(sla.met)} of ${number(sla.evaluated)}`}>{percent(sla.metPercent)}</td>
      <td className={sla.breached ? s.danger : undefined}>{number(sla.breached)}</td></> : <><td /><td /></>}
  </tr>;
}

export default function Analytics() {
  const [query, setQuery] = useState<AnalyticsQuery>({});
  const [revision, setRevision] = useState(0);
  const [range, setRange] = useState<Range>('7');
  const [dates, setDates] = useState({ from: '', to: '' });
  const [today, setToday] = useState('');
  const [zoneOptions, setZoneOptions] = useState<{ zoneId: string; zoneName: string }[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [validation, setValidation] = useState('');
  const [metric, setMetric] = useState<Metric>('events');
  const [exportFormat, setExportFormat] = useState<AnalyticsExportFormat>('xlsx');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const key = JSON.stringify([query, revision]);
  const loading = result?.key !== key;
  // Keep the last figures in place while a new selection loads; a failure still hides them.
  const data = result?.data;
  const error = loading ? undefined : result?.error;

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => Promise.all([
      getAnalyticsOverview(query, controller.signal), getAnalyticsTrends(query, controller.signal), getAnalyticsZones(query, controller.signal),
    ]).then(([overview, trends, zones]) => {
      if (controller.signal.aborted) return;
      setResult({ key, data: { overview, trends, zones } });
      if (!query.zoneId) setZoneOptions(zones.zones.map(({ zoneId, zoneName }) => ({ zoneId, zoneName })));
      if (!query.to) setToday(overview.period.to);
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) {
        setResult({ key, error: errorMessage(reason) });
      }
    });
    const stop = observeRealtimeRefresh(refresh, ['manager'], 30000);
    return () => { stop(); controller.abort(); };
  }, [key, query]);

  function show(from: string, to: string) {
    setValidation('');
    setQuery(current => ({ ...(from ? { from, to } : {}), ...(current.zoneId ? { zoneId: current.zoneId } : {}) }));
  }

  function chooseRange(value: Range) {
    setRange(value);
    setValidation('');
    if (value === 'custom') setDates({ from: period?.from ?? daysBefore(today, 6), to: period?.to ?? today });
    else if (value === '7') show('', '');
    else show(daysBefore(today, Number(value) - 1), today);
  }

  function chooseDates(next: { from: string; to: string }) {
    setDates(next);
    const days = dayCount(next.from, next.to);
    if (Number.isFinite(days) && days >= 1 && days <= 93 && next.from >= '2000-01-01') show(next.from, next.to);
    else setValidation('Choose a date range of 1–93 days, beginning in year 2000 or later.');
  }

  function chooseZone(zoneId: string) {
    setQuery(current => ({ from: current.from, to: current.to, ...(zoneId ? { zoneId } : {}) }));
  }

  async function downloadReport() {
    if (!period || loading || exporting) return;
    setExporting(true);
    setExportError('');
    try {
      const { blob, fileName } = await exportAnalyticsReport({
        from: period.from,
        to: period.to,
        ...(period.zoneId ? { zoneId: period.zoneId } : {}),
      }, exportFormat);
      const url = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = fileName;
        anchor.click();
      } finally {
        URL.revokeObjectURL(url);
      }
      setExportOpen(false);
    } catch (reason: unknown) {
      setExportError(errorMessage(reason));
    } finally {
      setExporting(false);
    }
  }

  const summary = data?.overview.summary;
  const period = data?.overview.period;
  const traffic = useCustomerTraffic(period);
  const days = data?.trends.days ?? [];
  const maximum = Math.max(1, ...days.map(day => day.summary[metric].total));
  const hasTrend = days.some(day => day.summary[metric].total > 0);
  const entries = summary ? Object.entries(summary.tasks.byStatus) : [];
  const selectedZone = zoneOptions.find(zone => zone.zoneId === period?.zoneId)?.zoneName ?? 'All zones';
  const empty = summary && summary.events.total === 0 && summary.incidents.recorded === 0 && summary.tasks.total === 0;

  const scope = period ? new URLSearchParams({ from: period.from, to: period.to, ...(period.zoneId ? { zoneId: period.zoneId } : {}) }) : null;
  const tickEvery = Math.ceil(days.length / 7);

  return <ManagerLayout title="Operational analytics" updatedAt={period?.generatedAt} timeZone={period?.timeZone}>
    <div className={s.page}>
      <div className={s.toolbar}>
        <div className={s.filters} role="group" aria-label="Analytics filters">
          <select aria-label="Period" value={range} disabled={!today} onChange={event => chooseRange(event.target.value as Range)}>
            <option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="30">Last 30 days</option><option value="custom">Custom dates</option>
          </select>
          {range === 'custom' && <>
            <input type="date" aria-label="From" min="2000-01-01" max={today} value={dates.from} onChange={event => chooseDates({ ...dates, from: event.target.value })} />
            <input type="date" aria-label="To" min="2000-01-01" max={today} value={dates.to} onChange={event => chooseDates({ ...dates, to: event.target.value })} />
          </>}
          <select aria-label="Zone" value={query.zoneId ?? ''} onChange={event => chooseZone(event.target.value)}>
            <option value="">All zones</option>{zoneOptions.map(zone => <option key={zone.zoneId} value={zone.zoneId}>{zone.zoneName}</option>)}
          </select>
        </div>
        {scope && <div className={s.filters}>
          <Link className={navigation.action} to={`/manager/recommendations?${scope}`}>Find improvements</Link>
          <Button disabled={loading || exporting} onClick={() => { setExportError(''); setExportOpen(true); }}>Export report</Button>
        </div>}
      </div>
      {validation && <p className={s.error} role="alert">{validation}</p>}

      {loading && !data && <Card><p className={s.loading} role="status">Loading analytics…</p></Card>}
      {error && <Card><div className={s.errorPanel} role="alert"><div><h2>Analytics unavailable</h2><p>{error}</p></div><Button variant="secondary" onClick={() => setRevision(value => value + 1)}>Retry analytics</Button></div></Card>}

      {data && summary && period && <div className={s.content} aria-busy={loading}>
        {empty && <p className={s.emptyNotice} role="status">No events, incidents or tasks in this period.</p>}
        <div className={s.kpis}>
          <Card className={s.kpi}><p>Events</p><strong><Link className={s.eventLink} to={`/manager/events?${scope}`} aria-label={`View ${summary.events.total} events in this period`}>{number(summary.events.total)}</Link></strong></Card>
          <Card className={s.kpi}><p>Incidents</p><strong>{number(summary.incidents.total)}</strong></Card>
          <Card className={s.kpi}><p>Tasks</p><strong>{number(summary.tasks.total)}</strong></Card>
          <Card className={s.kpi}><p>Response SLA met</p><strong>{percent(summary.tasks.responseSla.metPercent)}</strong></Card>
        </div>

        <div className={s.charts}>
          <CustomerTraffic traffic={traffic} />
          <Card>
            <div className={s.sectionHeading}><h2>Daily activity</h2><select aria-label="Trend metric" value={metric} onChange={event => setMetric(event.target.value as Metric)}>{Object.entries(metrics).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
            {hasTrend ? <div className={s.chartScroll}><ol className={s.chart} aria-label={`${metrics[metric]} by day`} style={{ minWidth: days.length * 6, gap: days.length > 31 ? 2 : days.length > 14 ? 4 : 8 }}>
              {days.map((day, index) => {
                const label = `${dateLabel(day.date)}: ${number(day.summary[metric].total)}`;
                return <li key={day.date} className={s.chartColumn} title={label} aria-label={label}>
                  <div className={s.barTrack} aria-hidden="true"><div className={s.bar} style={{ height: `${100 * day.summary[metric].total / maximum}%` }} />{days.length <= 14 && <span style={{ bottom: `${100 * day.summary[metric].total / maximum}%` }}>{number(day.summary[metric].total)}</span>}</div>
                  <span className={s.tick} aria-hidden="true">{index % tickEvery === 0 ? dateLabel(day.date) : ''}</span>
                </li>;
              })}
            </ol></div> : <p className={s.chartEmpty}>No {metrics[metric].toLowerCase()} in this period</p>}
          </Card>
        </div>

        <Card><h2>Team performance</h2><div className={s.team}>
          <div className={s.statuses}>{entries.map(([status, count]) => <div key={status}><div className={s.statusLabel}><span>{statusLabels[status] ?? displayStatus(status)}</span><strong>{number(count)}</strong></div><div className={s.statusTrack}><div className={status === 'VERIFIED' ? s.verifiedBar : s.statusBar} style={{ width: `${summary.tasks.total ? count / summary.tasks.total * 100 : 0}%` }} /></div></div>)}</div>
          <div className={s.teamTable}><table aria-label="Handling times">
            <thead><tr><td /><th scope="col">Average time</th><th scope="col">SLA met</th><th scope="col">Late</th></tr></thead>
            <tbody>
              <HandlingRow label="Task response" time={summary.tasks.responseTime} sla={summary.tasks.responseSla} />
              <HandlingRow label="Task completion" time={summary.tasks.completionTime} sla={summary.tasks.resolutionSla} />
              <HandlingRow label="Event clearance" time={summary.events.clearTime} />
              <HandlingRow label="Incident resolution" time={summary.incidents.resolutionTime} />
            </tbody>
          </table></div>
        </div></Card>

        <StaffPerformance period={period} duration={duration} />

        <ZoneTable zones={data.zones.zones} traffic={traffic.data} />
      </div>}
      {exportOpen && period && <Dialog title="Export report" busy={exporting} onClose={() => setExportOpen(false)}>
        <div className={s.exportBody}>
          <p>{periodLabel(period.from, period.to)} · {selectedZone}</p>
          <label className={s.exportFormat}>Format<select aria-label="Export format" value={exportFormat} disabled={exporting} onChange={event => setExportFormat(event.target.value as AnalyticsExportFormat)}>
            <option value="xlsx">Excel (.xlsx)</option><option value="pdf">PDF</option><option value="csv">CSV</option>
          </select></label>
          {exportError && <p className={s.error} role="alert">Could not export the report. {exportError}</p>}
          <div className={s.exportActions}><Button variant="secondary" disabled={exporting} onClick={() => setExportOpen(false)}>Cancel</Button>
            <Button disabled={exporting} onClick={() => void downloadReport()}>{exporting ? 'Exporting…' : 'Download'}</Button></div>
        </div>
      </Dialog>}
    </div>
  </ManagerLayout>;
}
