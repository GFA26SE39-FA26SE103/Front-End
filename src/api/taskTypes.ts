import { apiFetch } from './client';

export type TaskType = {
  taskTypeId: string;
  code: string;
  name: string;
  description: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  requiredSpecialtyId: string | null;
};

export const listTaskTypes = (signal?: AbortSignal) =>
  apiFetch<TaskType[]>('/api/task-types', { signal });

export type MappingScope = 'incident-types' | 'operational-event-types';
const mappingPath = (scope: MappingScope, id: string) => `/api/${scope}/${encodeURIComponent(id)}/task-types`;
export const getTaskTypeMapping = (scope: MappingScope, id: string, signal?: AbortSignal) =>
  apiFetch<{ taskTypeIds: string[] }>(mappingPath(scope, id), { signal });
export const saveTaskTypeMapping = (scope: MappingScope, id: string, taskTypeIds: string[]) =>
  apiFetch<{ taskTypeIds: string[] }>(mappingPath(scope, id), { method: 'PUT', body: JSON.stringify({ taskTypeIds }) });

export type TaskTypeWrite = Omit<TaskType, 'code' | 'taskTypeId'>;
export const saveTaskType = (id: string | undefined, body: TaskTypeWrite) =>
  apiFetch<TaskType>(id ? `/api/task-types/${encodeURIComponent(id)}` : '/api/task-types',
    { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });

export type TaskTypeSpecialtyRule = {
  taskTypeId: string; code: string; name: string; requiredSpecialtyId: string | null;
  anySpecialty: boolean; specialtyIds: string[]; usesDefault: boolean; updatedAt: string | null;
};
export const listTaskTypeSpecialtyRules = (signal?: AbortSignal) =>
  apiFetch<TaskTypeSpecialtyRule[]>('/api/task-types/specialty-rules', { signal });
export const saveTaskTypeSpecialtyRule = (taskTypeId: string, body: { anySpecialty: boolean; specialtyIds: string[] }) =>
  apiFetch<TaskTypeSpecialtyRule>(`/api/task-types/${encodeURIComponent(taskTypeId)}/specialty-rule`, { method: 'PUT', body: JSON.stringify(body) });
