import { apiFetch } from './client';

export type CrowdLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'VERY_HIGH';
/** Averaging window and the density (people per m²) from which each colour level starts. */
export type CrowdHeatmapParameters = { windowSeconds: number; mediumDensity: number; highDensity: number; veryHighDensity: number };
export type CrowdHeatmapSettings = { values: CrowdHeatmapParameters | null; updatedAt: string | null };
/** peopleCount is null when no camera measures the Zone now; zero is a measured zero. */
export type CrowdHeatmapZone = {
  zoneId: string; peopleCount: number | null; averagePeople: number | null; density: number | null; level: CrowdLevel | null;
};
export type CrowdHeatmap = { generatedAt: string; settings: CrowdHeatmapParameters | null; zones: CrowdHeatmapZone[] };

const settingsPath = '/api/admin/settings/crowd-heatmap';
export const getCrowdHeatmap = (floorId: string, signal?: AbortSignal) =>
  apiFetch<CrowdHeatmap>(`/api/floors/${encodeURIComponent(floorId)}/crowd-heatmap`, { signal });
export const getCrowdHeatmapSettings = (signal?: AbortSignal) => apiFetch<CrowdHeatmapSettings>(settingsPath, { signal });
export const updateCrowdHeatmapSettings = (request: CrowdHeatmapParameters & { expectedUpdatedAt: string | null }) =>
  apiFetch<CrowdHeatmapSettings>(settingsPath, { method: 'PUT', body: JSON.stringify(request) });
