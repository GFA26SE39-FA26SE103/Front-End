import { apiFetch } from './client';

export type TaskType = {
  taskTypeId: string;
  code: string;
  name: string;
  description: string | null;
  requiredSpecialtyId: string;
};

export const listTaskTypes = (signal?: AbortSignal) =>
  apiFetch<TaskType[]>('/api/task-types', { signal });

/** Which Staff specialties take a TaskType; usesDefault means the catalogue specialty applies. */
export type TaskTypeSpecialtyRule = {
  taskTypeId: string; code: string; name: string; requiredSpecialtyId: string;
  anySpecialty: boolean; specialtyIds: string[]; usesDefault: boolean; updatedAt: string | null;
};
export const listTaskTypeSpecialtyRules = (signal?: AbortSignal) =>
  apiFetch<TaskTypeSpecialtyRule[]>('/api/task-types/specialty-rules', { signal });
export const saveTaskTypeSpecialtyRule = (taskTypeId: string, body: { anySpecialty: boolean; specialtyIds: string[] }) =>
  apiFetch<TaskTypeSpecialtyRule>(`/api/task-types/${encodeURIComponent(taskTypeId)}/specialty-rule`, { method: 'PUT', body: JSON.stringify(body) });
