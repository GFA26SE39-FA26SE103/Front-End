import { observeRealtimeRefresh } from '../../realtime/refresh';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../api/client';
import { getFloorMap } from '../../api/floors';
import { PdfPage } from '../../components/FloorPlanSurface';
import { addDays, isoDate, parseDate } from './dates';
import { Card } from '../../components/ui';
import dash from './Dashboard.module.css';
import { ManagerLayout } from '../../components/ManagerLayout';
import { Dialog } from '../../components/Dialog';
import type { CustomerTraffic, TrafficSource } from '../../api/analytics';
import { trafficText, trafficValue, useCustomerTraffic, type TrafficMetric } from './useCustomerTraffic';
import s from './ActivityHeatmap.module.css';

type Zone = { zoneId: string; name: string; floorId: string; floor: string; polygon: string };
type Cell = { zoneId: string; date: string; hour: number; events: number; incidents: number };
type Activity = { period: Period; zones: Zone[]; cells: Cell[] };
const hours = Array.from({ length: 24 }, (_, i) => i);
/** Opening hours, widened when something was recorded outside them. */
function shownHours(active: number[]) {
  const first = Math.min(8, ...active), last = Math.max(21, ...active);
  return hours.slice(first, last + 1);
}
const columns = (shown: number[]) => ({ '--hours': shown.length }) as CSSProperties;
const label = (hour: number) => String(hour).padStart(2, '0');

function FloorBackground({ floorId }: { floorId: string }) {
  const [asset, setAsset] = useState<{ url: string; pdf: boolean } | null>();
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void getFloorMap(floorId, controller.signal).then((blob) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setAsset({ url, pdf: blob.type === 'application/pdf' });
    }).catch(() => {
      if (!controller.signal.aborted) setAsset(null);
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [floorId]);
  if (asset === undefined) return <span className={s.loading} role="status">Loading floor plan…</span>;
  if (!asset) return null;
  return asset.pdf ? <PdfPage url={asset.url} /> : (
    <img src={asset.url} alt="Floor plan" draggable={false} onError={() => setAsset(null)} />
  );
}

const periodFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
function periodLabel({ from, to }: Dates) {
  return periodFormat.formatRange(new Date(from), new Date(to));
}

type Span = 'Day' | '7 days' | 'Month' | 'Custom';
type Dates = { from: string; to: string };
const rowFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
function calendarDates(span: Span, anchor: string): Dates {
  const date = parseDate(anchor);
  if (span === 'Month') {
    const y = date.getFullYear(), m = date.getMonth();
    return { from: isoDate(new Date(y, m, 1)), to: isoDate(new Date(y, m + 1, 0)) };
  }
  if (span === '7 days') return { from: addDays(anchor, -6), to: anchor };
  return { from: anchor, to: anchor };
}

function dateRows(dates?: Dates) {
  const rows = [];
  if (dates) {
    for (let id = dates.from; id <= dates.to; id = addDays(id, 1)) {
      rows.push({ id, name: rowFormat.format(new Date(id)) });
    }
  }
  return rows;
}

function bounds(zone: Zone) {
  try {
    const points: { x?: number; X?: number; y?: number; Y?: number }[] = JSON.parse(zone.polygon);
    const x = points.map((p) => (p.x ?? p.X ?? NaN) * 100);
    const y = points.map((p) => (p.y ?? p.Y ?? NaN) * 100);
    if (
      Math.max(...x) <= Math.min(...x) ||
      Math.max(...y) <= Math.min(...y) ||
      x.length < 3 ||
      ![...x, ...y].every(Number.isFinite)
    )
      return null;
    return {
      x: (Math.max(...x) + Math.min(...x)) / 2,
      y: (Math.max(...y) + Math.min(...y)) / 2,
      width: Math.max(...x) - Math.min(...x),
      shape: 'polygon(' + x.map((v, i) => v + '% ' + y[i] + '%').join(', ') + ')',
    };
  } catch {
    return null;
  }
}

type Period = { from: string; to: string; timeZone: string; generatedAt: string };
type Filters = { from: string; to: string; floor: string; zone: string; source: string };
type Picked = { zones: Zone[]; hour?: number; day?: string };
type Details = {
  counts: Record<string, number>;
  records: { id: string; typeName: string; isEvent: boolean; recordedAt: string }[];
};
const defaults = { from: '', to: '', floor: '', zone: '', source: 'BOTH' };
const levels = ['var(--color-surface-2)', '#86dab0', '#f6d46f', '#ff9955', '#f35e60'];
// Counts, not severity. Keep the weekly minimums even for a single-day filter.
function heatScale(from: string, to: string) {
  const weeks = Math.max(1, ((Date.parse(to) - Date.parse(from)) / 86400000 + 1) / 7);
  const starts = [0, 1, ...[3, 6, 10].map((n) => Math.ceil(n * weeks))];
  return starts.map((start, i) => {
    const end = starts[i + 1] - 1;
    return {
      start,
      background: levels[i],
      label: i === 4 ? start + '+' : start === end ? String(start) : start + '–' + end,
    };
  });
}
type Measure = 'records' | TrafficMetric;
const measures: Record<Measure, string> = { records: 'Issues', averagePeople: 'Customers', density: 'Density', averageQueue: 'Queue', longestWait: 'Wait' };
const customerScales = {
  averagePeople: { unit: 'people on average', starts: [0, 4, 7, 10], labels: ['Under 4', '4–6', '7–9', '10+'] },
  density: { unit: 'people/m²', starts: [0, 0.25, 0.5, 1], labels: ['Under 0.25/m²', '0.25–0.49/m²', '0.5–0.99/m²', '1+/m²'] },
  averageQueue: { unit: 'waiting on average', starts: [0, 2, 4, 6], labels: ['Under 2', '2–3.9', '4–5.9', '6+'] },
  longestWait: { unit: 'longest wait', starts: [0, 2, 4, 6], labels: ['Under 2 min', '2–3.9 min', '4–5.9 min', '6+ min'] },
};
const total = (c: Cell, source: string) =>
  source === 'EVENTS' ? c.events : source === 'INCIDENTS' ? c.incidents : c.events + c.incidents;
const range = (h: number) => label(h) + ':00–' + label(h + 1) + ':00';

function useActivity<T>(url: string) {
  const [response, set] = useState<{ url: string; data?: T; failed?: boolean }>();
  const [revision, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const stop = observeRealtimeRefresh(
      async () => {
        try {
          const data = await apiFetch<T>(url, { signal: controller.signal });
          if (!controller.signal.aborted) set({ url, data });
        } catch {
          if (!controller.signal.aborted) set({ url, failed: true });
        }
      },
      ['manager', 'events', 'incidents', 'config'],
      30000,
    );
    return () => {
      stop();
      controller.abort();
    };
  }, [url, revision]);
  return {
    ...(response?.url === url ? response : {}),
    reload: () => {
      set(undefined);
      retry((v) => v + 1);
    },
  };
}

export default function Heatmap() {
  return (
    <ManagerLayout title="Activity heatmap">
      <ActivityHeatmap />
    </ManagerLayout>
  );
}

export function ActivityHeatmap({ preview = false }: { preview?: boolean }) {
  const [filters, apply] = useState(defaults);
  const [mode, change] = useState('zone');
  const [hour, setHour] = useState('');
  const [picked, select] = useState<Picked>();
  const [span, setSpan] = useState<Span>('7 days');
  const [measure, setMeasure] = useState<Measure>('records');
  const [allZones, setAllZones] = useState(false);
  const query = preview || (span === '7 days' && !filters.from) ? '' : filters.from ? '?' + new URLSearchParams({ from: filters.from, to: filters.to }) : '?preset=' + span;
  const { data, failed, reload } = useActivity<Activity>('/api/manager/analytics/heatmap' + query);
  const traffic = useCustomerTraffic(measure === 'records' ? undefined : data?.period);
  const [catalog, save] = useState<Activity>();
  const current = data ?? catalog;
  const today = current?.period ? new Intl.DateTimeFormat('en-CA', {
    timeZone: current.period.timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(current.period.generatedAt)) : '';
  const dates = span === 'Custom' ? filters : calendarDates(span, filters.to || today || '2000-01-01');
  const map = mode === 'map';
  const zones = current?.zones ?? [];
  const floor =
    filters.floor || (map ? (zones.find((z) => z.zoneId === filters.zone)?.floorId ?? zones[0]?.floorId) : '');
  const filtered = zones.filter((z) => (!floor || floor === z.floorId) && (!filters.zone || filters.zone === z.zoneId));
  const ids = new Set(filtered.map((z) => z.zoneId));
  const counts = new Map<string, number>();
  const sums = new Map<string, number>();
  const cells = (data?.cells ?? []).filter((c) => ids.has(c.zoneId) && (!map || !hour || c.hour === Number(hour)));
  for (const c of cells) {
    const key = map ? c.zoneId : (mode === 'day' ? c.date : c.zoneId) + '-' + c.hour;
    const n = total(c, filters.source);
    counts.set(key, (counts.get(key) ?? 0) + n);
    sums.set(c.zoneId, (sums.get(c.zoneId) ?? 0) + n);
  }
  const sum = (z: Zone) => sums.get(z.zoneId) ?? 0;
  const ranked = [...filtered].sort((a, b) => sum(b) - sum(a));
  // Zones without issues fold away, unless nothing was recorded at all.
  const active = ranked.filter((z) => sum(z) > 0);
  const quiet = !preview && mode === 'zone' && active.length ? ranked.length - active.length : 0;
  const rows =
    mode === 'day'
      ? dateRows(dates)
      : (preview ? ranked.slice(0, 5) : quiet && !allZones ? active : ranked).map((z) => ({ name: z.name, id: z.zoneId }));
  const scale = mode === 'day' ? heatScale(dates.from, dates.from) : heatScale(current?.period?.from ?? '2000-01-01', current?.period?.to ?? '2000-01-01');
  const color = (n: number) => scale.filter((band) => band.start <= n).at(-1)?.background;
  const count = [...sums.values()].reduce((a, b) => a + b, 0);
  const shown = shownHours(cells.filter((c) => total(c, filters.source) > 0).map((c) => c.hour));
  const metric = filters.source === 'BOTH' ? 'issues' : filters.source.toLowerCase();
  const unit = (n: number) => n + ' ' + (n === 1 ? metric.slice(0, -1) : metric);
  return (
    <div className={s.page}>
      <Card className={s.card}>
        {!preview && current && (
          <FiltersBar
            map={map} zones={zones} filters={filters} floor={floor || ''} dates={dates} today={today} span={span}
            onChange={apply}
            onPeriod={(next, anchor, custom) => {
              const target = custom ?? calendarDates(next, anchor ?? today);
              if (target.from < '2000-01-01') return;
              const live = next !== 'Custom' && target.to >= today;
              save(current);
              setSpan(next);
              apply({ ...filters, from: live ? '' : target.from, to: live ? '' : target.to });
              if (mode === 'day' && target.from === target.to) change('zone');
              select(undefined);
            }}
          />
        )}
        {!preview && (
          <div className={s.tabs} role="group" aria-label="Measure">
            {(Object.keys(measures) as Measure[]).map(key => (
              <button key={key} aria-pressed={measure === key} onClick={() => {
                setMeasure(key);
                if (key !== 'records' && mode === 'day') change('zone');
              }}>{measures[key]}</button>
            ))}
          </div>
        )}
        <div className={s.bar}>
          {preview ? (
            <>
              <h2>Activity heatmap</h2>
              <span>Last 7 days{data ? ' · ' + unit(count) : ''}</span>
              <Link className={dash.action} to="/manager/heatmap">
                View heatmap →
              </Link>
            </>
          ) : (
            <>
              <strong className={s.viewBy} id="view-by">View by</strong>
              <div className={s.modes} role="group" aria-labelledby="view-by">
                {Object.entries({ zone: 'Zone', day: 'Day', map: 'Floor map' }).filter(([key]) => key !== 'day' || (measure === 'records' && dates.from !== dates.to)).map(([key, name]) => (
                  <button key={key} aria-pressed={mode === key} onClick={() => change(key)}>
                    {name}
                  </button>
                ))}
              </div>
              {data && measure === 'records' && <span>{unit(count)}{span !== 'Day' && dates.to > today ? ' · Through ' + rowFormat.format(new Date(today)) : ''}</span>}
              {map && (
                <select aria-label="Hour" value={hour} onChange={(e) => setHour(e.target.value)}>
                  <option value="">All hours</option>
                  {hours.map((h) => (
                    <option key={h} value={h}>
                      {range(h)}
                    </option>
                  ))}
                </select>
              )}
              {measure === 'records' ? (
                <select aria-label="Issue type" value={filters.source} onChange={e => apply({ ...filters, source: e.target.value })}>
                  <option value="BOTH">All issues</option>
                  <option value="EVENTS">Events</option>
                  <option value="INCIDENTS">Incidents</option>
                </select>
              ) : (
                <select aria-label="Source" value={traffic.source} onChange={e => traffic.setSource(e.target.value as TrafficSource)}>
                  <option value="LIVE">Live camera</option>
                  <option value="RECORDED">Demo video</option>
                </select>
              )}
            </>
          )}
        </div>
        {failed ? (
          <div role="alert">
            Heatmap unavailable. <button onClick={reload}>Retry</button>
          </div>
        ) : !data ? (
          <p role="status">Loading heatmap…</p>
        ) : !filtered.length && mode !== 'day' ? (
          <p role="status">No zones available.</p>
        ) : measure !== 'records' ? (
          <CustomerHeatmap key={floor} traffic={traffic} measure={measure} zones={filtered} floor={map ? floor : undefined} hour={hour} />
        ) : (
          <>
            {map && count > 0 && <Legend scale={scale} />}
            {map ? (
              <FloorMap floor={floor} zones={filtered} area={(z) => {
                const n = sum(z);
                return { text: n, title: z.name + ' · ' + unit(n), background: color(n),
                  onClick: n ? () => select({ zones: [z], hour: hour ? Number(hour) : undefined }) : undefined };
              }} />
            ) : (
              <HeatGrid shown={shown} scale={scale} more={quiet > 0 && (
                <button className={s.more} aria-expanded={allZones} onClick={() => setAllZones(!allZones)}>
                  {allZones ? 'Show fewer zones' : `Show ${quiet} more ${quiet === 1 ? 'zone' : 'zones'}`}
                </button>
              )}>
                  <span>{mode === 'day' ? 'Date' : 'Zone'}</span>
                  {shown.map((h) => (
                    <span key={h}>{label(h)}</span>
                  ))}
                  {rows.map((row) => (
                    <div className={s.line} key={row.id}>
                      <strong>{row.name}</strong>
                      {shown.map((h) => {
                        if (mode === 'day' && row.id > today) return <i key={h} className={s.future} aria-hidden="true" />;
                        const n = counts.get(row.id + '-' + h) ?? 0;
                        const title = row.name + ' · ' + range(h) + ' · ' + unit(n);
                        return (
                          <button
                            key={h}
                            data-cell
                            disabled={!n}
                            aria-label={title}
                            style={{ background: color(n) }}
                            onClick={() => {
                              const day = mode === 'day' ? row.id : undefined;
                              const matches = cells.filter(
                                (c) =>
                                  c.hour === h &&
                                  total(c, filters.source) > 0 &&
                                  (day === undefined ? c.zoneId === row.id : c.date === day),
                              );
                              select({
                                hour: h,
                                day,
                                zones: ranked.filter((z) => matches.some((c) => c.zoneId === z.zoneId)),
                              });
                            }}
                          />
                        );
                      })}
                    </div>
                  ))}
              </HeatGrid>
            )}
          </>
        )}
      </Card>
      {data && picked && (
        <Breakdown picked={picked} source={filters.source} period={data.period} close={() => select(undefined)} />
      )}
    </div>
  );
}

function FloorMap({ floor, zones, area }: {
  floor?: string;
  zones: Zone[];
  area: (zone: Zone) => { text: ReactNode; title: string; background?: string; measured?: boolean; onClick?: () => void };
}) {
  return (
    <>
      <div className={s.scroll}>
        <div className={s.map}>
          {floor && <FloorBackground key={floor} floorId={floor} />}
          {zones.map((z) => {
            const box = bounds(z);
            if (!box) return null;
            const { text, title, background, measured, onClick } = area(z);
            return (
              <div className={s.area} key={z.zoneId}>
                <button disabled={!onClick} data-measured={measured || undefined} title={title} aria-label={title} style={{ clipPath: box.shape, background }} onClick={onClick} />
                <span aria-hidden="true" style={{ left: box.x + '%', top: box.y + '%', maxWidth: box.width + '%' }}>
                  {z.name} <strong>{text}</strong>
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {zones.some((z) => !bounds(z)) && <p>Some zones have no map position. View them by Zone.</p>}
    </>
  );
}

/** Squares carry color only. The figure of the pointed or focused square floats beside it. */
function HeatGrid({ shown, scale, more, children }: { shown: number[]; scale: { label: string; background: string }[]; more?: ReactNode; children: ReactNode }) {
  const [tip, setTip] = useState<{ name: string; figure: string; style: CSSProperties }>();
  const hide = () => setTip(undefined);
  const show = (target: EventTarget, grid: HTMLElement) => {
    const cell = (target as Element).closest('[data-cell]');
    if (!cell) return hide();
    const [name, ...figure] = cell.getAttribute('aria-label')!.split(' · ');
    const box = cell.getBoundingClientRect(), frame = grid.getBoundingClientRect();
    // Stay inside the grid sideways, and go under the square when the page header is close above it.
    const left = Math.max(130, Math.min(box.left + box.width / 2 - frame.left, frame.width - 130));
    const below = box.top < 150;
    setTip({ name, figure: figure.join(' · '), style: { left, top: (below ? box.bottom + 8 : box.top - 8) - frame.top, transform: `translate(-50%, ${below ? '0' : '-100%'})` } });
  };
  return (
    <div className={s.matrix} onMouseOver={(e) => show(e.target, e.currentTarget)} onMouseLeave={hide}
      onFocus={(e) => show(e.target, e.currentTarget)} onBlur={hide}>
      <Legend scale={scale} />
      <div className={s.scroll} onScroll={hide}>
        <div className={s.grid} style={columns(shown)}>{children}</div>
      </div>
      {more}
      {tip && <div className={s.tip} style={tip.style} aria-hidden="true"><strong>{tip.name}</strong><span>{tip.figure}</span></div>}
    </div>
  );
}

function Legend({ scale }: { scale: { label: string; background: string }[] }) {
  return (
    <div className={s.legend}>
      {scale.map(({ label, background }) => (
        <span key={label}>
          <i style={{ background }} />
          {label}
        </span>
      ))}
    </div>
  );
}

/** Figures from the cameras. A zone or hour without measurements stays blank, never zero. */
function CustomerHeatmap({ traffic, measure, zones, floor, hour }: {
  traffic: ReturnType<typeof useCustomerTraffic>;
  measure: Exclude<Measure, 'records'>;
  zones: Zone[];
  floor?: string;
  hour: string;
}) {
  const { data, error, retry } = traffic;
  if (error) return <div role="alert">{error} <button onClick={retry}>Retry</button></div>;
  if (!data) return <p role="status">Loading heatmap…</p>;
  const { unit, starts, labels } = customerScales[measure];
  const scale = labels.map((text, i) => ({ label: text, background: levels[i + 1] }));
  const measured = new Map<string, CustomerTraffic['zones'][number]>(data.zones.filter((z) => trafficValue(z.figures, measure) !== null).map((z) => [z.zoneId, z]));
  const value = (z: Zone) => trafficValue(measured.get(z.zoneId)!.figures, measure)!;
  const rows = zones.filter((z) => measured.has(z.zoneId)).sort((a, b) => value(b) - value(a));
  const shown = shownHours(hours.filter((h) => rows.some((z) => trafficValue(measured.get(z.zoneId)!.hours[h].figures, measure) !== null)));
  if (!rows.length) return <p role="status">{measure === 'density' && data.zones.some((z) => z.figures.averagePeople !== null) ? 'No zone area entered' : 'No data'}</p>;
  // People are coloured by the whole number shown, so a square always matches the legend.
  const level = (value: number) => {
    const compared = measure === 'averagePeople' ? Math.round(value) : value;
    return scale[starts.filter((start) => compared >= start).length - 1].background;
  };
  const shownUnit = (value: number) => measure === 'averagePeople' && value > 0 && value < 1.5 ? 'person on average' : unit;
  const cell = (name: string, value: number | null) => ({
    measured: value !== null,
    text: value === null ? '' : trafficText(value, measure).replace(' min', ''),
    title: name + ' · ' + (value === null ? 'No data' : trafficText(value, measure) + ' ' + shownUnit(value)),
    background: value === null ? levels[0] : level(value),
  });
  return (
    <>
      {floor && <Legend scale={scale} />}
      {floor ? (
        <FloorMap floor={floor} zones={zones} area={(z) => {
          const zone = measured.get(z.zoneId);
          return cell(z.name, trafficValue(hour ? zone?.hours[Number(hour)].figures : zone?.figures, measure));
        }} />
      ) : (
        <HeatGrid shown={shown} scale={scale}>
            <span>Zone</span>
            {shown.map((h) => <span key={h}>{label(h)}</span>)}
            {rows.map((z) => (
              <div className={s.line} key={z.zoneId}>
                <strong>{z.name}</strong>
                {shown.map((h) => {
                  const { title, background } = cell(z.name + ' · ' + range(h), trafficValue(measured.get(z.zoneId)!.hours[h].figures, measure));
                  return <i key={h} data-cell role="img" aria-label={title} style={{ background }} />;
                })}
              </div>
            ))}
        </HeatGrid>
      )}
    </>
  );
}

function FiltersBar({ zones, filters, floor, map, span, dates, today, onPeriod, onChange }: {
  zones: Zone[];
  filters: Filters;
  floor: string;
  map: boolean;
  span: Span;
  dates: Dates;
  today: string;
  onPeriod: (span: Span, anchor?: string, custom?: Dates) => void;
  onChange: (next: Filters) => void;
}) {
  const floors = new Map(zones.map(z => [z.floorId, z.floor]));
  const current = dates.to >= today;
  const title = span === 'Month'
    ? parseDate(dates.from).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
    : periodLabel(dates);
  const shortcut = span === 'Day' ? 'Today' : span === '7 days' ? 'Last 7 days' : 'This month';
  return (
    <div className={s.toolbar}>
      <div className={s.modes} role="group" aria-label="Period">
        {(['Day', '7 days', 'Month', 'Custom'] as const).map(option => (
          <button key={option} aria-pressed={span === option} onClick={() => {
            if (option !== span) onPeriod(option, undefined, option === 'Custom' ? { from: dates.from, to: current ? today : dates.to } : undefined);
          }}>{option}</button>
        ))}
      </div>
      {span === 'Custom' ? (
        <CustomDates dates={dates} today={today} onValid={value => onPeriod('Custom', undefined, value)} />
      ) : (
        <div className={s.navigator}>
          <button aria-label={'Previous ' + span.toLowerCase()} disabled={dates.from <= '2000-01-01'}
            onClick={() => onPeriod(span, addDays(dates.from, -1))}>‹</button>
          <strong>{title}</strong>
          <button aria-label={'Next ' + span.toLowerCase()} disabled={current}
            onClick={() => onPeriod(span, addDays(dates.to, span === '7 days' ? 7 : 1))}>›</button>
          <button disabled={current} onClick={() => onPeriod(span)}>{shortcut}</button>
        </div>
      )}
      <div className={s.filters}>
        <select aria-label="Floor" value={floor} onChange={e => onChange({ ...filters, floor: e.target.value, zone: '' })}>
          {!map && <option value="">All floors</option>}
          {[...floors].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="Zone" value={filters.zone} onChange={e => onChange({ ...filters, zone: e.target.value, floor })}>
          <option value="">All zones</option>
          {zones.filter(z => !floor || floor === z.floorId).map(z => <option key={z.zoneId} value={z.zoneId}>{z.name}</option>)}
        </select>
      </div>
    </div>
  );
}

function CustomDates({ dates, today, onValid }: { dates: Dates; today: string; onValid: (dates: Dates) => void }) {
  const [draft, setDraft] = useState(dates);
  const valid = (d: Dates) => d.from >= '2000-01-01' && d.to <= today && d.from <= d.to
    && Date.parse(d.to) - Date.parse(d.from) < 93 * 86400000;
  function update(next: Dates) {
    setDraft(next);
    if (valid(next)) onValid(next);
  }
  return (
    <div className={s.navigator}>
      <label>From <input type="date" min="2000-01-01" max={today} value={draft.from}
        onChange={e => update({ ...draft, from: e.target.value })} /></label>
      <label>To <input type="date" min="2000-01-01" max={today} value={draft.to}
        onChange={e => update({ ...draft, to: e.target.value })} /></label>
      {!valid(draft) && <span role="alert">Choose 1–93 days through today.</span>}
    </div>
  );
}

function Breakdown({
  picked,
  source,
  period,
  close,
}: {
  picked: Picked;
  source: string;
  period: Period;
  close: () => void;
}) {
  const { zones, day, hour } = picked;
  const [zoneId, set] = useState(zones[0].zoneId);
  const { from, to, timeZone } = period;
  const params = new URLSearchParams({ from, to, source, zoneId });
  const records = new URLSearchParams(params);
  if (day) {
    records.set('from', day);
    records.set('to', day);
  }
  if (hour !== undefined) records.set('hour', String(hour));
  const { data, failed, reload } = useActivity<Details>('/api/manager/analytics/heatmap/records?' + records);
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <Dialog
      title={zones.length === 1 ? zones[0].name : 'Activity by zone'}
      busy={false}
      onClose={close}
      className={s.drawer}
    >
      <strong>
        {day ? rowFormat.format(new Date(day)) : periodLabel(period)} · {hour === undefined ? 'All hours' : range(hour)}
      </strong>
      {zones.length > 1 && (
        <select aria-label="Review zone" value={zoneId} onChange={(e) => set(e.target.value)}>
          {zones.map((z) => (
            <option key={z.zoneId} value={z.zoneId}>
              {z.name}
            </option>
          ))}
        </select>
      )}
      {failed ? (
        <button onClick={reload}>Retry</button>
      ) : !data ? (
        <p>Loading issues…</p>
      ) : (
        <>
          {Object.entries(data.counts)
            .sort((a, b) => b[1] - a[1])
            .map(([name, n]) => (
              <div key={name} className={s.item}>
                {name}
                <b>{n}</b>
              </div>
            ))}
          <details>
            <summary>
              View issues ({data.records.length}
              {Object.values(data.counts).reduce((a, b) => a + b, 0) > 100 ? ' latest' : ''})
            </summary>
            {data.records.map((r) => (
              <Link
                className={s.item}
                key={r.id}
                to={'/manager/' + (r.isEvent ? 'events' : 'incidents') + '/' + encodeURIComponent(r.id)}
              >
                {r.typeName}
                <span>{format.format(new Date(r.recordedAt))} →</span>
              </Link>
            ))}
          </details>
        </>
      )}
      <div className={s.ai}>
        <span>
          Full period · {from} – {to}
        </span>
        <Link className={dash.action} to={'/manager/recommendations?' + params}>
          Get AI recommendations →
        </Link>
      </div>
    </Dialog>
  );
}
