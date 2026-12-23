import type { PersonBox, StabilizationLevel } from '../types';

interface Track {
  id: number;
  bbox: [number, number, number, number];
  score: number;
  hits: number;
  confirmed: boolean;
  lastSeenAt: number;
  missedFrames: number;
}

interface StabilizerProfile {
  confirmFrames: number;
  holdMs: number;
  medianWindow: number;
  bboxAlpha: number;
  hysteresisRatio: number; // Sustain existing tracks down to threshold * ratio
}

export const STABILIZATION_PROFILES: Record<
  StabilizationLevel,
  { label: string; shortLabel: string; description: string; profile: StabilizerProfile }
> = {
  off: {
    label: 'Mati (Mentah per Frame)',
    shortLabel: 'Mati',
    description: 'Menampilkan hasil deteksi langsung tiap frame tanpa peredaman fluktuasi.',
    profile: {
      confirmFrames: 1,
      holdMs: 0,
      medianWindow: 1,
      bboxAlpha: 1,
      hysteresisRatio: 1,
    },
  },
  light: {
    label: 'Ringan (~1.5 detik)',
    shortLabel: 'Ringan',
    description: 'Respons cepat, meredam kedipan deteksi 1–2 frame.',
    profile: {
      confirmFrames: 2,
      holdMs: 1500,
      medianWindow: 3,
      bboxAlpha: 0.6,
      hysteresisRatio: 0.72,
    },
  },
  balanced: {
    label: 'Seimbang (~3.5 detik · Disarankan RTSP)',
    shortLabel: 'Seimbang (RTSP)',
    description: 'Histeresis & penahanan track untuk menghilangkan fluktuasi kamera RTSP/CCTV.',
    profile: {
      confirmFrames: 2,
      holdMs: 3500,
      medianWindow: 5,
      bboxAlpha: 0.45,
      hysteresisRatio: 0.62,
    },
  },
  strong: {
    label: 'Sangat Stabil (~6.5 detik · Anti-Fluktuasi)',
    shortLabel: 'Sangat Stabil',
    description: 'Sangat cocok untuk ruang meeting/duduk atau CCTV dengan banyak halangan/blur.',
    profile: {
      confirmFrames: 3,
      holdMs: 6500,
      medianWindow: 7,
      bboxAlpha: 0.35,
      hysteresisRatio: 0.55,
    },
  },
};

function computeIoU(
  a: [number, number, number, number],
  b: [number, number, number, number]
): number {
  const ax1 = a[0];
  const ay1 = a[1];
  const ax2 = a[0] + a[2];
  const ay2 = a[1] + a[3];

  const bx1 = b[0];
  const by1 = b[1];
  const bx2 = b[0] + b[2];
  const by2 = b[1] + b[3];

  const ix1 = Math.max(ax1, bx1);
  const iy1 = Math.max(ay1, by1);
  const ix2 = Math.min(ax2, bx2);
  const iy2 = Math.min(ay2, by2);

  const iw = Math.max(0, ix2 - ix1);
  const ih = Math.max(0, iy2 - iy1);
  const inter = iw * ih;
  if (inter <= 0) return 0;

  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

function normalizedCenterDistance(
  a: [number, number, number, number],
  b: [number, number, number, number]
): number {
  const acx = a[0] + a[2] / 2;
  const acy = a[1] + a[3] / 2;
  const bcx = b[0] + b[2] / 2;
  const bcy = b[1] + b[3] / 2;
  const dist = Math.hypot(acx - bcx, acy - bcy);
  const refSize = Math.max(20, (Math.max(a[2], a[3]) + Math.max(b[2], b[3])) / 2);
  return dist / refSize;
}

function medianInt(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted[mid];
}

export interface StabilizedOutput {
  stableCount: number;
  rawCount: number;
  detections: PersonBox[];
  belowThresholdDetections: PersonBox[];
}

/**
 * Temporal stabilizer for per-room person detection:
 * 1. Dual-threshold hysteresis: requires `threshold` to confirm a new person,
 *    but sustains an existing person track down to `threshold * hysteresisRatio`.
 * 2. Multi-frame entry confirmation: ignores 1-frame phantom spikes.
 * 3. Occlusion grace period (`holdMs`): retains confirmed tracks briefly if RTSP frame
 *    drops/blurs or someone turns sideways.
 * 4. Rolling median smoothing on confirmed track count.
 * 5. EMA smoothing on bounding box coordinates to stop box jitter.
 */
export class RoomOccupancyStabilizer {
  private tracks: Track[] = [];
  private nextTrackId = 1;
  private countWindow: number[] = [];

  reset() {
    this.tracks = [];
    this.countWindow = [];
  }

  update(
    aboveThreshold: PersonBox[],
    belowThreshold: PersonBox[],
    threshold: number,
    level: StabilizationLevel,
    now: number = Date.now()
  ): StabilizedOutput {
    if (level === 'off') {
      this.reset();
      return {
        stableCount: aboveThreshold.length,
        rawCount: aboveThreshold.length,
        detections: aboveThreshold,
        belowThresholdDetections: belowThreshold,
      };
    }

    const { confirmFrames, holdMs, medianWindow, bboxAlpha, hysteresisRatio } =
      STABILIZATION_PROFILES[level].profile;

    const sustainThreshold = Math.max(0.16, threshold * hysteresisRatio);

    // Candidate pool: all above-threshold detections + below-threshold ones that qualify for hysteresis sustain
    const sustainCandidates = belowThreshold.filter((d) => d.score >= sustainThreshold);
    const remainingBelow: PersonBox[] = belowThreshold.filter((d) => d.score < sustainThreshold);

    const usedAbove = new Set<number>();
    const usedSustain = new Set<number>();
    const matchedTracks = new Set<number>();

    const tryMatchPool = (pool: PersonBox[], usedSet: Set<number>, onlyConfirmedTracks: boolean) => {
      // Greedy best-match by IoU + center proximity
      const pairs: { trackIdx: number; detIdx: number; score: number }[] = [];

      this.tracks.forEach((track, tIdx) => {
        if (matchedTracks.has(tIdx)) return;
        if (onlyConfirmedTracks && !track.confirmed) return;

        pool.forEach((det, dIdx) => {
          if (usedSet.has(dIdx)) return;
          const iou = computeIoU(track.bbox, det.bbox);
          const normDist = normalizedCenterDistance(track.bbox, det.bbox);
          if (iou >= 0.18 || normDist <= 0.65) {
            const matchScore = iou * 2 + Math.max(0, 1 - normDist);
            pairs.push({ trackIdx: tIdx, detIdx: dIdx, score: matchScore });
          }
        });
      });

      pairs.sort((a, b) => b.score - a.score);

      for (const pair of pairs) {
        if (matchedTracks.has(pair.trackIdx) || usedSet.has(pair.detIdx)) continue;
        matchedTracks.add(pair.trackIdx);
        usedSet.add(pair.detIdx);

        const track = this.tracks[pair.trackIdx];
        const det = pool[pair.detIdx];

        // Smooth bounding box coordinates (EMA)
        track.bbox = [
          track.bbox[0] * (1 - bboxAlpha) + det.bbox[0] * bboxAlpha,
          track.bbox[1] * (1 - bboxAlpha) + det.bbox[1] * bboxAlpha,
          track.bbox[2] * (1 - bboxAlpha) + det.bbox[2] * bboxAlpha,
          track.bbox[3] * (1 - bboxAlpha) + det.bbox[3] * bboxAlpha,
        ];
        track.score = track.score * 0.4 + det.score * 0.6;
        track.hits += 1;
        if (track.hits >= confirmFrames) {
          track.confirmed = true;
        }
        track.lastSeenAt = now;
        track.missedFrames = 0;
      }
    };

    // Pass 1: Match existing tracks against strong (above-threshold) detections
    tryMatchPool(aboveThreshold, usedAbove, false);

    // Pass 2: Match still-unmatched CONFIRMED tracks against hysteresis-eligible candidates
    tryMatchPool(sustainCandidates, usedSustain, true);

    // Unmatched sustain candidates stay in below-threshold list (not counted)
    sustainCandidates.forEach((det, idx) => {
      if (!usedSustain.has(idx)) {
        remainingBelow.push(det);
      }
    });

    // Update unmatched existing tracks (hold during brief occlusion, expire after holdMs)
    const survivingTracks: Track[] = [];
    for (let i = 0; i < this.tracks.length; i++) {
      const t = this.tracks[i];
      if (matchedTracks.has(i)) {
        survivingTracks.push(t);
      } else {
        t.missedFrames += 1;
        const ageSinceSeen = now - t.lastSeenAt;
        // Confirmed tracks get the full holdMs grace period; unconfirmed tracks expire quickly
        if (t.confirmed && ageSinceSeen <= holdMs) {
          survivingTracks.push(t);
        } else if (!t.confirmed && ageSinceSeen <= Math.min(800, holdMs)) {
          survivingTracks.push(t);
        }
      }
    }

    // Spawn new tracks for unmatched above-threshold detections
    aboveThreshold.forEach((det, idx) => {
      if (usedAbove.has(idx)) return;
      survivingTracks.push({
        id: this.nextTrackId++,
        bbox: [...det.bbox],
        score: det.score,
        hits: 1,
        confirmed: confirmFrames <= 1,
        lastSeenAt: now,
        missedFrames: 0,
      });
    });

    this.tracks = survivingTracks;

    const confirmedTracks = this.tracks.filter((t) => t.confirmed);
    const activeBoxes: PersonBox[] = confirmedTracks.map((t) => ({
      id: t.id,
      bbox: t.bbox,
      score: t.score,
      held: t.missedFrames > 0,
    }));

    // Rolling median smoothing on confirmed track count
    this.countWindow.push(confirmedTracks.length);
    if (this.countWindow.length > medianWindow) {
      this.countWindow.shift();
    }
    const stableCount = medianInt(this.countWindow);

    return {
      stableCount,
      rawCount: aboveThreshold.length,
      detections: activeBoxes,
      belowThresholdDetections: remainingBelow,
    };
  }
}
