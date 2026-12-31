import type { CrowdHeatmapZone, CrowdLevel } from '../api/crowdHeatmap';
import type { ZoneRecord } from '../api/floors';
import s from './ZoneHeat.module.css';

type Point = { x: number; y: number };
export type ZoneHeatMap = ReadonlyMap<string, CrowdHeatmapZone>;

const LEVELS: readonly CrowdLevel[] = ['LOW', 'MEDIUM', 'HIGH', 'VERY_HIGH'];
const VIEW = 1000;
/** Share of the spot that keeps the Zone's own colour before it starts to cool down. */
const CORE = 0.3;

/** Colour spots inside the 1000×1000 zone layer. Each level cools down through the lower ones towards the Zone edge. */
export function ZoneHeatLayer({ zones, heat }: { zones: ZoneRecord[]; heat: ZoneHeatMap }) {
  return <g className={s.layer}>
    {zones.map((zone) => {
      const level = heat.get(zone.zoneId)?.level;
      const center = labelPoint(zone.mapPolygon);
      if (!level || !center) return null;
      const points = zone.mapPolygon.map((p) => `${p.x * VIEW},${p.y * VIEW}`).join(' ');
      const radius = Math.max(...zone.mapPolygon.map((p) => Math.hypot(p.x - center.x, p.y - center.y))) * VIEW;
      const colours = LEVELS.slice(0, LEVELS.indexOf(level) + 1).reverse();
      return <g key={zone.zoneId} data-heat-level={level} data-zone-id={zone.zoneId}>
        <clipPath id={`heat-clip-${zone.zoneId}`}><polygon points={points} /></clipPath>
        <radialGradient id={`heat-${zone.zoneId}`} gradientUnits="userSpaceOnUse" cx={center.x * VIEW} cy={center.y * VIEW} r={radius}>
          <stop className={s[`stop-${level}`]} offset="0" stopOpacity="0.9" />
          {colours.map((colour, index) => {
            const offset = CORE + (1 - CORE) * (index / colours.length);
            return <stop key={colour} className={s[`stop-${colour}`]} offset={offset} stopOpacity={0.9 - 0.4 * offset} />;
          })}
          <stop className={s[`stop-${colours[colours.length - 1]}`]} offset="1" stopOpacity="0.25" />
        </radialGradient>
        <circle cx={center.x * VIEW} cy={center.y * VIEW} r={radius} fill={`url(#heat-${zone.zoneId})`} clipPath={`url(#heat-clip-${zone.zoneId})`} />
      </g>;
    })}
  </g>;
}

/** People counted in each Zone now; a dash means no camera is measuring it. */
export function ZoneHeatCounts({ zones, heat }: { zones: ZoneRecord[]; heat: ZoneHeatMap }) {
  return <>{zones.map((zone) => {
    const center = labelPoint(zone.mapPolygon);
    if (!center) return null;
    const people = heat.get(zone.zoneId)?.peopleCount ?? null;
    const text = `${zone.name}: ${people === null ? 'No data' : `${people} ${people === 1 ? 'person' : 'people'}`}`;
    return <span key={zone.zoneId} role="img" aria-label={text} className={`${s.count} ${people === null ? s.noData : ''}`}
      style={{ left: `${center.x * 100}%`, top: `${center.y * 100}%` }}>{people ?? '–'}</span>;
  })}</>;
}

export function ZoneHeatSwatch({ level }: { level: CrowdLevel | null }) {
  return <span aria-hidden="true" className={`${s.swatch} ${level ? s[`swatch-${level}`] : ''}`} />;
}

/** The middle of the widest horizontal span at the polygon's centre height, so the label stays inside L-shaped Zones. */
function labelPoint(polygon: readonly Point[]): Point | null {
  if (polygon.length < 3) return null;
  const ys = polygon.map((p) => p.y);
  const y = (Math.min(...ys) + Math.max(...ys)) / 2;
  const crossings = polygon.flatMap((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    return (a.y <= y) === (b.y <= y) ? [] : [a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)];
  }).sort((a, b) => a - b);
  let best: [number, number] | null = null;
  for (let i = 0; i + 1 < crossings.length; i += 2)
    if (!best || crossings[i + 1] - crossings[i] > best[1] - best[0]) best = [crossings[i], crossings[i + 1]];
  return best && { x: (best[0] + best[1]) / 2, y };
}
