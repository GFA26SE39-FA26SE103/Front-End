import { apiFetch } from './client';

export type DashboardCamera = { cameraId: string; code: string; name: string; floorId: string; floorName: string;
  healthStatus: string; lastSeenAt: string | null; isPlaced: boolean; status?: string };

export type ManagerDashboard = {
  asOf: string; timeZone: string;
  summary: { activeEvents: number; criticalEvents: number; openIncidents: number; activeTasks: number;
    awaitingAcceptance: number; awaitingVerification: number; overdueTasks: number; tasksNeedingAttention: number };
  cameraSummary: { active: number; online: number; offline: number; degraded: number; unavailable: number; inactive: number };
  attentionTasks: { taskId: string; title: string; zoneName: string; status: string; assigneeName: string | null;
    createdAt: string; responseOverdue: boolean; resolutionOverdue: boolean }[];
  openIssues: { id: string; kind: 'EVENT' | 'INCIDENT'; title: string; zoneName: string; status: string;
    alertLevel: string | null; since: string }[];
  cameraAttention: DashboardCamera[];
  cameras?: DashboardCamera[];
};

export const getManagerDashboard = (signal?: AbortSignal) => apiFetch<ManagerDashboard>('/api/manager/dashboard', { signal });
