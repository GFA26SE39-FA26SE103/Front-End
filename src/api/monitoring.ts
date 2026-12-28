import { apiFetch } from './client';
import type { MapPoint, ZoneRecord } from './floors';

export type IncidentType = {
  incidentTypeId: string; code: string; name: string; description: string | null;
  sourceType: string; measurementType: string | null; status: string; supported: boolean;
  thresholdUnit: string | null; defaultWarningThreshold: number | null;
  defaultCriticalThreshold: number | null; unsupportedReason: string | null;
  measurementOptions?: { mode: string; unit: string; supported: boolean; reason: string | null; defaultWarning?: number | null; defaultCritical?: number | null }[];
  requiresBeforePhoto?: boolean;
};
export type MonitoringEventType = Omit<IncidentType, 'incidentTypeId' | 'sourceType' | 'requiresBeforePhoto'> & { eventTypeId: string };
export type MonitoringRule = {
  outcomeType?: 'OPERATIONAL_EVENT' | 'INCIDENT'; incidentTypeId?: string;
  eventTypeId?: string; warningThreshold: number | null; criticalThreshold: number | null;
  thresholdUnit: string | null; sustainSec: number; cooldownSec: number; enabled: boolean;
  clearDurationSec?: number;
  parametersJson: string | null; ruleId?: string; eventCode?: string; eventName?: string;
  /** Dual threshold: the level is held until the value drops below this (null = same as the enter threshold). */
  warningExitThreshold?: number | null; criticalExitThreshold?: number | null;
};
/** EventCode/EventName on incident rules carry the incident type code/name. */
export type MonitoringRuleRequest = MonitoringRule & { warningExitThreshold: number | null; criticalExitThreshold: number | null };
export type MonitoringRequest = {
  name: string; confidenceThreshold: number;
  rules: MonitoringRuleRequest[];
  expectedUpdatedAt?: string;
};
export type MonitoringConfiguration = {
  configId: string; zoneId: string; name: string; confidenceThreshold: number; status: string;
  createdByUserId: string; createdAt: string; updatedAt: string; rules: MonitoringRule[];
};
export type MonitoringIssue = { code: string; message: string };
export type MonitoringReview = {
  configuration: MonitoringConfiguration; zone: ZoneRecord;
  cameras: { cameraId: string; code: string; name: string; status: string; mappingStatus: string;
    roiPolygon: MapPoint[]; sourceType: string | null; protocol: string | null; isEnabled: boolean;
    lastTestResult: string | null; lastTestedAt: string | null; ready: boolean; issues: MonitoringIssue[] }[];
  issues: MonitoringIssue[]; warnings: string[]; canActivate: boolean;
};
const path = (zoneId: string) => `/api/zones/${encodeURIComponent(zoneId)}/monitoring`;
export const listMonitoringEventTypes = (signal?: AbortSignal) => apiFetch<MonitoringEventType[]>('/api/operational-event-types/monitoring', { signal });
export const listIncidentTypes = (signal?: AbortSignal) => apiFetch<IncidentType[]>('/api/incident-types', { signal });
export type IncidentTypeCreate = { code: string; name: string; description: string | null; requiresBeforePhoto: boolean; status: 'ACTIVE' | 'INACTIVE' };
export type IncidentTypeUpdate = Omit<IncidentTypeCreate, 'code'>;
type SavedIncidentType = Pick<IncidentType, 'incidentTypeId' | 'code' | 'name' | 'description' | 'requiresBeforePhoto' | 'status'>;
export const createIncidentType = (body: IncidentTypeCreate) => apiFetch<SavedIncidentType>('/api/incident-types', { method: 'POST', body: JSON.stringify(body) });
export const updateIncidentType = (id: string, body: IncidentTypeUpdate) =>
  apiFetch<SavedIncidentType>(`/api/incident-types/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) });
export const getMonitoring = (zoneId: string, signal?: AbortSignal) => apiFetch<MonitoringConfiguration>(path(zoneId), { signal });
export const saveMonitoring = (zoneId: string, body: MonitoringRequest) => apiFetch<MonitoringConfiguration>(path(zoneId), { method: 'PUT', body: JSON.stringify(body) });
export const deleteMonitoring = (zoneId: string, config: MonitoringConfiguration) => apiFetch<void>(path(zoneId), { method: 'DELETE', body: JSON.stringify({ configId: config.configId, expectedUpdatedAt: config.updatedAt }) });
export const reviewMonitoring = (zoneId: string) => apiFetch<MonitoringReview>(`${path(zoneId)}/review`);
export const setMonitoringActive = (zoneId: string, active: boolean, expectedUpdatedAt: string) => apiFetch<MonitoringConfiguration>(`${path(zoneId)}/${active ? 'activate' : 'deactivate'}`, { method: 'POST', body: JSON.stringify({ expectedUpdatedAt }) });
