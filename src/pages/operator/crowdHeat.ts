import { useEffect, useState } from 'react';
import { getCrowdHeatmap, type CrowdHeatmap, type CrowdHeatmapParameters, type CrowdHeatmapZone, type CrowdLevel } from '../../api/crowdHeatmap';
import { messageOf } from './operatorData';

export const CROWD_HEATMAP_POLL_MS = 2_000;
export const CROWD_LEVEL_LABEL: Record<CrowdLevel, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', VERY_HIGH: 'Very high' };
export const formatDensity = (value: number) => `${value.toFixed(2)} people/m²`;
export const formatWindow = (seconds: number) => (seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`);

export function crowdSummary(zone?: CrowdHeatmapZone) {
  if (!zone || zone.peopleCount === null) return 'No data';
  const people = `${zone.peopleCount} ${zone.peopleCount === 1 ? 'person' : 'people'}`;
  return zone.level ? `${people} · ${CROWD_LEVEL_LABEL[zone.level]}` : people;
}

export function crowdRanges(settings: CrowdHeatmapParameters): { level: CrowdLevel; label: string }[] {
  const [medium, high, veryHigh] = [settings.mediumDensity, settings.highDensity, settings.veryHighDensity].map((value) => value.toFixed(2));
  return [
    { level: 'LOW', label: `${CROWD_LEVEL_LABEL.LOW} < ${medium}` },
    { level: 'MEDIUM', label: `${CROWD_LEVEL_LABEL.MEDIUM} ≥ ${medium}` },
    { level: 'HIGH', label: `${CROWD_LEVEL_LABEL.HIGH} ≥ ${high}` },
    { level: 'VERY_HIGH', label: `${CROWD_LEVEL_LABEL.VERY_HIGH} ≥ ${veryHigh}` },
  ];
}

/** Polls the live counts of one floor while the heatmap is shown. A failed read hides the old counts instead of showing them as current. */
export function useCrowdHeatmap(floorId: string | null, enabled: boolean) {
  const [state, setState] = useState<{ floorId: string; data: CrowdHeatmap | null; error: string } | null>(null);
  useEffect(() => {
    if (!floorId || !enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      if (!document.hidden) {
        try {
          const data = await getCrowdHeatmap(floorId, controller.signal);
          if (!controller.signal.aborted) setState({ floorId, data, error: '' });
        } catch (reason) {
          if (!controller.signal.aborted) setState({ floorId, data: null, error: messageOf(reason, 'Could not load the heatmap.') });
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void read(), CROWD_HEATMAP_POLL_MS);
    };
    void read();
    return () => { controller.abort(); clearTimeout(timer); setState(null); };
  }, [floorId, enabled]);
  return state?.floorId === floorId ? state : null;
}
