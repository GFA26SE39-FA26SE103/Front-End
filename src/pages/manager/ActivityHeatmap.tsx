import { observeRealtimeRefresh } from '../../realtime/refresh';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../api/client';
import { getFloorMap } from '../../api/floors';
import { PdfPage } from '../../components/FloorPlanSurface';
import { Button, Card } from '../../components/ui';
import dash from './Dashboard.module.css';
import { ManagerLayout } from '../../components/ManagerLayout';
import { Dialog } from '../../components/Dialog';
import s from './ActivityHeatmap.module.css';

type Zone = { zoneId: string; name: string; floorId: string; floor: string; polygon: string };
type Cell = { zoneId: string; weekday: number; hour: number; events: number; incidents: number };
type Activity = { period: Period; zones: Zone[]; cells: Cell[] };
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const hours = Array.from({ length: 24 }, (_, i) => i);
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
function periodLabel({ from, to }: Period) {
  return periodFormat.formatRange(new Date(from), new Date(to));
}

function datesByWeekday(period?: Period) {
  const days = weekdays.map(() => [] as string[]);
  if (!period) return days;
  const date = new Date(period.from);
  const last = Date.parse(period.to);
  while (date.getTime() <= last) {
    days[(date.getUTCDay() + 6) % 7].push(periodFormat.format(date));
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return days;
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
type Picked = { zones: Zone[]; hour?: number; day?: number };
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
  const query = filters.from ? '?' + new URLSearchParams({ from: filters.from, to: filters.to }) : '';
  const { data, failed, reload } = useActivity<Activity>('/api/manager/analytics/heatmap' + query);
  const [catalog, save] = useState<Activity>();
  const current = data ?? catalog;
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
    const key = map ? c.zoneId : (mode === 'day' ? c.weekday : c.zoneId) + '-' + c.hour;
    const n = total(c, filters.source);
    counts.set(key, (counts.get(key) ?? 0) + n);
    sums.set(c.zoneId, (sums.get(c.zoneId) ?? 0) + n);
  }
  const sum = (z: Zone) => sums.get(z.zoneId) ?? 0;
  const ranked = [...filtered].sort((a, b) => sum(b) - sum(a));
  const dates = datesByWeekday(current?.period);
  const rows =
    mode === 'day'
      ? weekdays.map((name, i) => ({ name, id: String(i) })).filter(row => dates[Number(row.id)].length)
      : (preview ? ranked.slice(0, 5) : filtered).map((z) => ({ name: z.name, id: z.zoneId }));
  const scale = heatScale(current?.period?.from ?? '2000-01-01', current?.period?.to ?? '2000-01-01');
  const color = (n: number) => scale.filter((band) => band.start <= n).at(-1)?.background;
  const count = [...sums.values()].reduce((a, b) => a + b, 0);
  const metric = filters.source === 'BOTH' ? 'records' : filters.source.toLowerCase();
  const unit = (n: number) => n + ' ' + (n === 1 ? metric.slice(0, -1) : metric);
  return (
    <div className={s.page}>
      {!preview && current && (
        <FiltersBar
          key={mode}
          map={map}
          zones={zones}
          period={current.period}
          initial={{ ...filters, floor, from: current.period.from, to: current.period.to }}
          onApply={(next) => {
            save(current);
            apply(next);
            setHour('');
            if (failed || (next.from === filters.from && next.to === filters.to)) reload();
          }}
        />
      )}
      <Card className={s.card}>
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
              <div className={s.modes}>
                {Object.entries({ zone: 'Zone × Hour', day: 'Weekday × Hour', map: 'Floor map' }).map(([key, name]) => (
                  <button key={key} aria-pressed={mode === key} onClick={() => change(key)}>
                    {name}
                  </button>
                ))}
              </div>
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
              {data && <span>{unit(count)} · {periodLabel(data.period)}
                {data.period.from !== data.period.to && (mode === 'day' ? ' · Totals by weekday' : ' · All days combined')}</span>}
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
        ) : (
          <>
            {map ? (
              <div className={s.scroll}>
                <div className={s.map}>
                  {floor && <FloorBackground key={floor} floorId={floor} />}
                  {filtered.map((z) => {
                    const box = bounds(z);
                    if (!box) return null;
                    const n = sum(z);
                    const title = z.name + ' · ' + unit(n);
                    return (
                      <div className={s.area} key={z.zoneId}>
                        <button
                          disabled={!n}
                          title={title}
                          aria-label={title}
                          style={{ clipPath: box.shape, background: color(n) }}
                          onClick={() => select({ zones: [z], hour: hour ? Number(hour) : undefined })}
                        />
                        <span aria-hidden="true" style={{ left: box.x + '%', top: box.y + '%', maxWidth: box.width + '%' }}>
                          {z.name} <strong>{n}</strong>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className={s.scroll}>
                <div className={s.grid}>
                  <span>{mode === 'day' ? 'Weekday' : 'Zone'}</span>
                  {hours.map((h) => (
                    <span key={h}>{label(h)}</span>
                  ))}
                  {rows.map((row) => (
                    <div className={s.line} key={row.id}>
                      <strong>
                        {row.name}
                        {mode === 'day' && <small title={dates[Number(row.id)].join(', ')}>
                          {dates[Number(row.id)].length === 1 ? dates[Number(row.id)][0].slice(0, -5) : dates[Number(row.id)].length + ' days'}
                        </small>}
                      </strong>
                      {hours.map((h) => {
                        const n = counts.get(row.id + '-' + h) ?? 0;
                        const title = row.name + ' · ' + range(h) + ' · ' + unit(n);
                        return (
                          <button
                            key={h}
                            disabled={!n}
                            aria-label={title}
                            title={title}
                            style={{ background: color(n) }}
                            onClick={() => {
                              const day = mode === 'day' ? Number(row.id) : undefined;
                              const matches = cells.filter(
                                (c) =>
                                  c.hour === h &&
                                  total(c, filters.source) > 0 &&
                                  (day === undefined ? c.zoneId === row.id : c.weekday === day),
                              );
                              select({
                                hour: h,
                                day,
                                zones: ranked.filter((z) => matches.some((c) => c.zoneId === z.zoneId)),
                              });
                            }}
                          >
                            {n || ''}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {map && filtered.some((z) => !bounds(z)) && <p>Some zones have no map position. Use Zone × Hour.</p>}
            {count > 0 && (
              <div className={s.legend}>
                {scale.map(({ label, background }) => (
                  <span key={label}>
                    <i style={{ background }} />
                    {label}
                  </span>
                ))}
              </div>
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

function FiltersBar({
  period,
  zones,
  initial,
  onApply,
  map,
}: {
  map: boolean;
  zones: Zone[];
  period: Period;
  initial: Filters;
  onApply: (value: Filters) => void;
}) {
  const [draft, set] = useState(initial);
  const [error, fail] = useState(false);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: period.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(period.generatedAt));
  const floors = new Map(zones.map((z) => [z.floorId, z.floor]));
  return (
    <Card>
      <form
        className={s.filters}
        onSubmit={(e) => {
          e.preventDefault();
          const days = (Date.parse(draft.to) - Date.parse(draft.from)) / 86400000;
          if (days < 0 || days >= 93) {
            fail(true);
            return;
          }
          fail(false);
          onApply(draft);
        }}
      >
        <label>
          From
          <input
            type="date"
            min="2000-01-01"
            required
            value={draft.from}
            onChange={(e) => set({ ...draft, from: e.target.value })}
          />
        </label>
        <label>
          To
          <input
            type="date"
            required
            max={today}
            value={draft.to}
            onChange={(e) => set({ ...draft, to: e.target.value })}
          />
        </label>
        <label>
          Floor
          <select value={draft.floor} onChange={(e) => set({ ...draft, floor: e.target.value, zone: '' })}>
            {!map && <option value="">All floors</option>}
            {[...floors].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Zone
          <select value={draft.zone} onChange={(e) => set({ ...draft, zone: e.target.value })}>
            <option value="">All zones</option>
            {zones
              .filter((z) => !draft.floor || draft.floor === z.floorId)
              .map((z) => (
                <option key={z.zoneId} value={z.zoneId}>
                  {z.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Record type
          <select value={draft.source} onChange={(e) => set({ ...draft, source: e.target.value })}>
            <option value="BOTH">All records</option>
            <option value="EVENTS">Events</option>
            <option value="INCIDENTS">Incidents</option>
          </select>
        </label>
        <Button type="submit">Apply filters</Button>
        {error && <span role="alert">Choose 1–93 days.</span>}
      </form>
    </Card>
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
  if (day !== undefined) records.set('weekday', String(day));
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
        {day !== undefined && weekdays[day] + ' · '}
        {periodLabel(period)} · {hour === undefined ? 'All hours' : range(hour)}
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
        <button onClick={reload}>Retry records</button>
      ) : !data ? (
        <p>Loading records…</p>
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
              View records ({data.records.length}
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
