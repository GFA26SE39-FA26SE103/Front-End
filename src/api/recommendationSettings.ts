import { apiFetch } from './client';

export type RecommendationSettings = {
  revision: string;
  model: string | null;
  defaultModel: string | null;
  reasoningEffort: string | null;
  keySource: 'custom' | 'default' | 'unreadable';
  hasDefaultKey: boolean;
  updatedAt: string | null;
};

export type RecommendationChange = Pick<RecommendationSettings, 'revision' | 'model' | 'reasoningEffort'> & {
  apiKey?: string;
  useDefaultKey: boolean;
};

const path = '/api/admin/settings/recommendations';
export const loadAiSettings = (signal?: AbortSignal) => apiFetch<RecommendationSettings>(path, { signal });
export const loadTextModels = (apiKey: string | undefined, useDefaultKey: boolean, signal: AbortSignal) =>
  apiFetch<string[]>(path + '/models', { method: 'POST', body: JSON.stringify({ apiKey, useDefaultKey }), signal, timeoutMs: 15000 });
export const testAiSettings = (change: RecommendationChange) =>
  apiFetch<void>(path + '/test', { method: 'POST', body: JSON.stringify(change), responseType: 'text', timeoutMs: 130000 });
export const saveAiSettings = (change: RecommendationChange) =>
  apiFetch<RecommendationSettings>(path, { method: 'PUT', body: JSON.stringify(change), timeoutMs: 130000 });
