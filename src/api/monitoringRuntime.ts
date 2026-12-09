import { apiFetch } from './client';

export type MonitoringRuleRuntime = {
  ruleId: string; incidentCode: string; incidentName: string; mode: string; unit: string;
  warningThreshold: number; criticalThreshold: number; sustainSec: number; cooldownSec: number;
  metricValue: number | null; warningProgressMs: number; criticalProgressMs: number;
  cooldownRemainingSec: number; reason: string; incidentId: string | null; operationalEventPriority?: string | null;
  /** Effective exit thresholds (equal to the enter thresholds when no dead band is configured). */
  warningExitThreshold?: number | null; criticalExitThreshold?: number | null;
  /** Level currently held after sustain and dead band; the event priority itself never decreases. */
  currentLevel?: 'WARNING' | 'CRITICAL' | null;
};
export type MonitoringZoneRuntime = {
  zoneId: string; zoneName: string; configId: string | null; configVersion: string | null;
  configurationStatus: string; confidence: number; peopleCount: number | null; queueCount: number | null;
  lanePeopleCount?: number | null;
  areaM2?: number | null;
  rules: MonitoringRuleRuntime[]; issueCode: string | null;
};
export type CameraMonitoringRuntime = {
  cameraId: string; state: string; reason: string; errorCode: string | null; videoSourceType: string | null;
  sessionId: string | null; sourceElapsedMs: number | null; observedAt: string | null;
  isStale: boolean; annotationContext: string | null; zones: MonitoringZoneRuntime[];
};
export type IncidentFeedItem = {
  incidentId: string; zoneId: string; zoneName: string; incidentCode: string; incidentName: string;
  triggerCameraId: string | null; triggerCameraName: string | null; status: string;
  title: string; createdAt: string; updatedAt: string; closedAt: string | null;
  slaPolicyId: string | null; slaPriorityCode: string | null; slaPolicyVersion: number | null;
  responseDeadlineAt: string | null; resolutionDeadlineAt: string | null; mitigatedAt: string | null;
  metricValue: number | null; measurementMode: string | null; thresholdUnit: string | null;
  videoSourceType: string; isDemo: boolean;
};
export type IncidentFeed = { items: IncidentFeedItem[]; hasMore: boolean; nextCreatedAt: string | null; nextIncidentId: string | null };
export type IncidentFeedQuery = { limit?: number; afterCreatedAt?: string; afterIncidentId?: string; includeEnded?: boolean };
const path = (cameraId: string) => `/api/cameras/${encodeURIComponent(cameraId)}`;
export const getCameraMonitoringRuntime = (cameraId: string, signal?: AbortSignal) => apiFetch<CameraMonitoringRuntime>(`${path(cameraId)}/monitoring-runtime`, { signal });
export const replayRecordedMonitoring = (cameraId: string, sessionId: string) =>
  apiFetch<void>(`${path(cameraId)}/monitoring-runtime/replay`, { method: 'POST', body: JSON.stringify({ sessionId }) });
export const getCameraIncidents = (cameraId: string, query: IncidentFeedQuery = {}, signal?: AbortSignal) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
  return apiFetch<IncidentFeed>(`${path(cameraId)}/incidents${params.size ? '?' + params : ''}`, { signal });
};

/** Runtime switch for the Fallen Person AI across every monitored Zone; the pose model runs only while it is on. */
export type FallDetectionParameters = { sustainSeconds: number; clearSeconds: number; minConfidencePercent: number };
export type FallDetectionStatus = { enabled: boolean } & Partial<FallDetectionParameters>;
export const getFallDetection = (signal?: AbortSignal) => apiFetch<FallDetectionStatus>('/api/monitoring/fall-detection', { signal });
export const setFallDetection = (enabled: boolean) =>
  apiFetch<FallDetectionStatus>('/api/monitoring/fall-detection', { method: 'PUT', body: JSON.stringify({ enabled }) });
/** Saved on the server; running monitoring sessions restart with the new criteria on the next worker tick. */
export const setFallDetectionParameters = (parameters: FallDetectionParameters) =>
  apiFetch<FallDetectionStatus>('/api/monitoring/fall-detection/parameters', { method: 'PUT', body: JSON.stringify(parameters) });
