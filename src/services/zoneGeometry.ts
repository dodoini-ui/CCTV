import type { DetectionZone, PersonBox, ZonePoint } from '../types';

export const DEFAULT_ZONE_POINTS: ZonePoint[] = [
  { x: 0.14, y: 0.16 },
  { x: 0.86, y: 0.16 },
  { x: 0.86, y: 0.88 },
  { x: 0.14, y: 0.88 },
];

export type ZonePresetId = 'center' | 'left' | 'right' | 'bottom' | 'full';

export const ZONE_PRESETS: Record<ZonePresetId, { label: string; points: ZonePoint[] }> = {
  center: {
    label: 'Tengah',
    points: [
      { x: 0.18, y: 0.18 },
      { x: 0.82, y: 0.18 },
      { x: 0.82, y: 0.86 },
      { x: 0.18, y: 0.86 },
    ],
  },
  left: {
    label: 'Sisi Kiri',
    points: [
      { x: 0.04, y: 0.1 },
      { x: 0.52, y: 0.1 },
      { x: 0.52, y: 0.92 },
      { x: 0.04, y: 0.92 },
    ],
  },
  right: {
    label: 'Sisi Kanan',
    points: [
      { x: 0.48, y: 0.1 },
      { x: 0.96, y: 0.1 },
      { x: 0.96, y: 0.92 },
      { x: 0.48, y: 0.92 },
    ],
  },
  bottom: {
    label: 'Area Lantai',
    points: [
      { x: 0.06, y: 0.42 },
      { x: 0.94, y: 0.42 },
      { x: 0.96, y: 0.95 },
      { x: 0.04, y: 0.95 },
    ],
  },
  full: {
    label: 'Penuh',
    points: [
      { x: 0.02, y: 0.02 },
      { x: 0.98, y: 0.02 },
      { x: 0.98, y: 0.98 },
      { x: 0.02, y: 0.98 },
    ],
  },
};

export function clamp01(val: number): number {
  return Math.max(0.01, Math.min(0.99, val));
}

/**
 * Ray-casting point-in-polygon test in normalized [0..1] coordinates.
 */
export function isPointInPolygon(px: number, py: number, polygon: ZonePoint[]): boolean {
  if (polygon.length < 3) return true;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Checks whether a person's bounding box lies inside the configured Detection Zone (ROI).
 * Evaluates both the standing/feet anchor (bottom 85%) and center point for CCTV accuracy.
 */
export function isPersonBoxInZone(
  bbox: [number, number, number, number],
  srcW: number,
  srcH: number,
  zone?: DetectionZone
): boolean {
  if (!zone || !zone.enabled || !zone.points || zone.points.length < 3) return true;
  if (srcW <= 0 || srcH <= 0) return true;

  const cx = (bbox[0] + bbox[2] / 2) / srcW;
  const cyCenter = (bbox[1] + bbox[3] / 2) / srcH;
  const cyFeet = (bbox[1] + bbox[3] * 0.85) / srcH;

  return (
    isPointInPolygon(cx, cyFeet, zone.points) ||
    isPointInPolygon(cx, cyCenter, zone.points)
  );
}

export function filterPersonsByZone(
  persons: PersonBox[],
  srcW: number,
  srcH: number,
  zone?: DetectionZone
): { inside: PersonBox[]; outside: PersonBox[] } {
  if (!zone || !zone.enabled || !zone.points || zone.points.length < 3) {
    return { inside: persons, outside: [] };
  }

  const inside: PersonBox[] = [];
  const outside: PersonBox[] = [];
  for (const p of persons) {
    if (isPersonBoxInZone(p.bbox, srcW, srcH, zone)) {
      inside.push({ ...p, id: inside.length + 1 });
    } else {
      outside.push({ ...p, id: outside.length + 1 });
    }
  }
  return { inside, outside };
}
