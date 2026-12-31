import { apiFetch } from './client';

export type AnalyticsQuery = { from?: string; to?: string; zoneId?: string };
export type AnalyticsPeriod = {
  from: string; to: string; timeZone: string; fromUtc: string; toUtcExclusive: string;
  generatedAt: string; zoneId: string | null;
};
export type AnalyticsDuration = { samples: number; averageSeconds: number | null };
export type AnalyticsSla = { evaluated: number; met: number; breached: number; pending: number; unavailable: number; metPercent: number | null };
export type AnalyticsSummary = {
  events: { total: number; active: number; cleared: number; latestCritical: number; clearTime: AnalyticsDuration };
  incidents: { recorded: number; total: number; open: number; closed: number; dismissed: number; resolutionTime: AnalyticsDuration };
  tasks: {
    total: number; byStatus: Record<string, number>; responseTime: AnalyticsDuration; completionTime: AnalyticsDuration;
    responseSla: AnalyticsSla; resolutionSla: AnalyticsSla;
  };
};
export type AnalyticsOverview = { period: AnalyticsPeriod; summary: AnalyticsSummary };
export type AnalyticsTrends = { period: AnalyticsPeriod; days: { date: string; summary: AnalyticsSummary }[] };
export type AnalyticsZones = { period: AnalyticsPeriod; zones: { zoneId: string; zoneName: string; summary: AnalyticsSummary }[] };
export type TrafficSource = 'LIVE' | 'RECORDED';
/** Null when nothing was measured; zero is a measured zero. Density is people per m², for single zones with an area only. */
export type TrafficFigures = { observedSeconds: number; averagePeople: number | null; averageQueue: number | null; longestWaitSeconds: number | null; density: number | null;
  /** From people followed from the lane to the cashier; absent on a Backend or Database without finished waits. */
  averageWaitSeconds?: number | null; finishedWaits?: number | null; leftQueue?: number | null; lostByCamera?: number | null };
export type CustomerTraffic = {
  period: AnalyticsPeriod; source: TrafficSource; summary: TrafficFigures; busiestHour: number | null;
  hours: { hour: number; figures: TrafficFigures }[];
  zones: { zoneId: string; zoneName: string; figures: TrafficFigures; busiestHour: number | null; hours: { hour: number; figures: TrafficFigures }[] }[];
};
export type AnalyticsStaff = {
  period: AnalyticsPeriod;
  staff: { staffUserId: string; name: string; specialty: string | null; completedTasks: number; onTimePercent: number | null; responseTime: AnalyticsDuration }[];
};
export type AnalyticsExportFormat = 'csv' | 'xlsx' | 'pdf';

function read<T>(path: string, query: AnalyticsQuery, signal?: AbortSignal, extra: Record<string, string> = {}) {
  const params = new URLSearchParams(extra);
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  if (query.zoneId) params.set('zoneId', query.zoneId);
  return apiFetch<T>(`/api/manager/analytics/${path}${params.size ? `?${params}` : ''}`, { signal });
}

export const getAnalyticsOverview = (query: AnalyticsQuery = {}, signal?: AbortSignal) => read<AnalyticsOverview>('overview', query, signal);
export const getAnalyticsTrends = (query: AnalyticsQuery = {}, signal?: AbortSignal) => read<AnalyticsTrends>('trends', query, signal);
export const getAnalyticsZones = (query: AnalyticsQuery = {}, signal?: AbortSignal) => read<AnalyticsZones>('zones', query, signal);
export const getAnalyticsStaff = (query: AnalyticsQuery, signal?: AbortSignal) => read<AnalyticsStaff>('staff', query, signal);
export const getCustomerTraffic = (query: AnalyticsQuery, source: TrafficSource, signal?: AbortSignal) => read<CustomerTraffic>('traffic', query, signal, { source });

export async function exportAnalyticsReport(query: AnalyticsQuery, format: AnalyticsExportFormat): Promise<{ blob: Blob; fileName: string }> {
  const params = new URLSearchParams({ format });
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  if (query.zoneId) params.set('zoneId', query.zoneId);
  const blob = await apiFetch<Blob>(`/api/manager/analytics/export?${params}`, { responseType: 'blob', timeoutMs: 60000 });
  const from = query.from ?? 'start';
  const to = query.to ?? 'today';
  return { blob, fileName: `operational-analytics-${from}-to-${to}.${format}` };
}
