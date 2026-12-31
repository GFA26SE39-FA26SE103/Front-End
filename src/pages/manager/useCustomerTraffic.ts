import { useEffect, useState } from 'react';
import { ApiError } from '../../api/client';
import { getCustomerTraffic, type CustomerTraffic, type TrafficFigures, type TrafficSource } from '../../api/analytics';
import { observeRealtimeRefresh } from '../../realtime/refresh';

type Result = { key: string; data?: CustomerTraffic; error?: string };

/** Loads apart from the other figures, so a failure here leaves them visible. */
export function useCustomerTraffic(period?: { from: string; to: string; zoneId?: string | null }) {
  const [source, setSource] = useState<TrafficSource>('LIVE');
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const { from, to, zoneId } = period ?? {};
  const key = JSON.stringify([from, to, zoneId, source, revision]);
  const current = result?.key === key ? result : null;

  useEffect(() => {
    if (!from || !to) return;
    const controller = new AbortController();
    const refresh = () => getCustomerTraffic({ from, to, ...(zoneId ? { zoneId } : {}) }, source, controller.signal).then(value => {
      if (!controller.signal.aborted) setResult({ key, data: value });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setResult({ key, error: reason instanceof ApiError ? reason.message : 'Could not load customer data. Check your connection and try again.' });
    });
    const stop = observeRealtimeRefresh(refresh, ['manager'], 30000);
    return () => { stop(); controller.abort(); };
  }, [key, from, to, zoneId, source]);

  return { source, setSource, data: current?.data, error: current?.error, retry: () => setRevision(value => value + 1) };
}

const clock = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
export const hourRange = (hour: number | null) => hour === null ? '—' : `${clock(hour)}–${clock(hour + 1)}`;
export type TrafficMetric = 'averagePeople' | 'density' | 'averageQueue' | 'longestWait';
/** The heatmap has no scale for finished waits, so they are separate from its metrics. */
export type TrafficFigure = TrafficMetric | 'averageWait' | 'leftQueue';
/** Waits are shown in minutes. */
export const trafficValue = (figures: TrafficFigures | undefined, metric: TrafficFigure) => {
  if (metric === 'longestWait' || metric === 'averageWait') {
    const seconds = metric === 'longestWait' ? figures?.longestWaitSeconds : figures?.averageWaitSeconds;
    return seconds == null ? null : Math.round(seconds / 6) / 10;
  }
  return figures?.[metric] ?? null;
};
/** People are shown whole; a small average must not read as an empty Zone. */
export const trafficText = (value: number | null, metric: TrafficFigure) => value === null ? '—'
  : metric === 'averagePeople' ? value > 0 && value < 0.5 ? 'Under 1' : Math.round(value).toLocaleString('en-GB')
  : metric === 'leftQueue' ? value.toLocaleString('en-GB')
    : metric === 'density' ? value.toFixed(2) : value.toFixed(1) + (metric === 'longestWait' || metric === 'averageWait' ? ' min' : '');
