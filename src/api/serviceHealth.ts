import { apiFetch } from './client';

export type ServiceStatus = 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE' | 'UNKNOWN';
export type ServiceHealthView = {
  services: {
    service: string; status: ServiceStatus; checkedAt: string | null; responseMs: number | null;
    severity: string; summary: string; reference: string | null;
  }[];
  issues: {
    id: string; service: string; status: string; detectedAt: string; resolvedAt: string | null; summary: string;
  }[];
  historyAvailable: boolean;
};

export const readServiceHealth = (signal: AbortSignal) => apiFetch<ServiceHealthView>('/api/admin/service-health', { signal });
export const runServiceChecks = (signal: AbortSignal) =>
  apiFetch<ServiceHealthView>('/api/admin/service-health/check', { method: 'POST', signal, timeoutMs: 45000 });
