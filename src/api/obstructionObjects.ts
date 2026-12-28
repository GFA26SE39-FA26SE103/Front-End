import { apiFetch } from './client';

export type ObstructionObject = {
  obstructionObjectId: string;
  name: string;
  /** English object description the AI searches for. */
  prompt: string;
  status: 'ACTIVE' | 'INACTIVE';
};
export type ObstructionObjectWrite = Omit<ObstructionObject, 'obstructionObjectId'>;

export const listObstructionObjects = (signal?: AbortSignal) =>
  apiFetch<ObstructionObject[]>('/api/obstruction-objects', { signal });
export const saveObstructionObject = (id: string | undefined, body: ObstructionObjectWrite) =>
  apiFetch<ObstructionObject>(id ? `/api/obstruction-objects/${encodeURIComponent(id)}` : '/api/obstruction-objects',
    { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
