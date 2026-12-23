import type { DetectionZone, MotionBox } from '../types';
import { isPointInPolygon } from './zoneGeometry';

const GRID_W = 160;
const GRID_H = 90;
const CELL_SIZE = 10; // 16x9 coarse blocks for clean motion bounding boxes
const COLS = GRID_W / CELL_SIZE;
const ROWS = GRID_H / CELL_SIZE;

export interface MotionResult {
  motionDetected: boolean;
  motionPercent: number; // 0..100 percentage of ROI pixels with movement
  boxes: MotionBox[];
  /** Check what percentage (0..100) of pixels inside a specific bounding box are currently moving */
  getBoxMotionPercent: (bbox: [number, number, number, number]) => number;
}

export function getMotionSensitivityMeta(sensitivity: number): {
  label: string;
  description: string;
} {
  if (sensitivity >= 0.75) {
    return {
      label: 'Tinggi (Sensitif)',
      description: 'Mendeteksi gerakan kecil seperti pintu dibuka atau tangan masuk area.',
    };
  }
  if (sensitivity >= 0.4) {
    return {
      label: 'Sedang (Seimbang)',
      description: 'Seimbang untuk meredam noise RTSP sambil menangkap gerakan objek nyata.',
    };
  }
  return {
    label: 'Rendah (Anti-Noise)',
    description: 'Hanya memicu pada pergerakan besar (kendaraan, orang berjalan, objek besar).',
  };
}

/**
 * Lightweight per-room pixel-differencing motion detector that strictly respects
 * the room's Detection Zone (ROI). Detects ANY moving object (vehicles, doors,
 * packages, animals, dark silhouettes) independent of COCO-SSD human classification.
 */
export class RoomMotionDetector {
  private scratchCanvas: HTMLCanvasElement | null = null;
  private background: Float32Array | null = null;
  private roiMask: Uint8Array | null = null;
  private roiMaskKey = '';
  private roiPixelCount = GRID_W * GRID_H;
  private warmupFrames = 0;
  private streakFrames = 0;

  reset() {
    this.background = null;
    this.warmupFrames = 0;
    this.streakFrames = 0;
  }

  private ensureRoiMask(zone?: DetectionZone) {
    const enabled = Boolean(zone?.enabled && zone.points && zone.points.length >= 3);
    const key = enabled
      ? zone!.points.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join('|')
      : 'FULL';

    if (this.roiMask && this.roiMaskKey === key) return;
    this.roiMaskKey = key;

    const mask = new Uint8Array(GRID_W * GRID_H);
    if (!enabled) {
      mask.fill(1);
      this.roiMask = mask;
      this.roiPixelCount = GRID_W * GRID_H;
      return;
    }

    let count = 0;
    for (let y = 0; y < GRID_H; y++) {
      const ny = (y + 0.5) / GRID_H;
      for (let x = 0; x < GRID_W; x++) {
        const nx = (x + 0.5) / GRID_W;
        if (isPointInPolygon(nx, ny, zone!.points)) {
          mask[y * GRID_W + x] = 1;
          count += 1;
        }
      }
    }
    this.roiMask = mask;
    this.roiPixelCount = Math.max(1, count);
  }

  detect(
    input: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | ImageBitmap,
    origW: number,
    origH: number,
    sensitivity: number = 0.5,
    zone?: DetectionZone
  ): MotionResult {
    if (origW <= 0 || origH <= 0) {
      return {
        motionDetected: false,
        motionPercent: 0,
        boxes: [],
        getBoxMotionPercent: () => 0,
      };
    }

    if (!this.scratchCanvas) {
      this.scratchCanvas = document.createElement('canvas');
      this.scratchCanvas.width = GRID_W;
      this.scratchCanvas.height = GRID_H;
    }
    const ctx = this.scratchCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return {
        motionDetected: false,
        motionPercent: 0,
        boxes: [],
        getBoxMotionPercent: () => 0,
      };
    }

    this.ensureRoiMask(zone);
    ctx.drawImage(input, 0, 0, GRID_W, GRID_H);
    const imgData = ctx.getImageData(0, 0, GRID_W, GRID_H).data;

    // First frame initializes the running background reference
    if (!this.background) {
      this.background = new Float32Array(GRID_W * GRID_H);
      for (let i = 0; i < GRID_W * GRID_H; i++) {
        const idx = i * 4;
        this.background[i] =
          imgData[idx] * 0.299 + imgData[idx + 1] * 0.587 + imgData[idx + 2] * 0.114;
      }
      this.warmupFrames = 1;
      return {
        motionDetected: false,
        motionPercent: 0,
        boxes: [],
        getBoxMotionPercent: () => 0,
      };
    }

    const clampedSens = Math.max(0.1, Math.min(0.95, sensitivity));
    // Higher sensitivity -> lower luminance delta & smaller changed area needed
    const pixelDiffThreshold = Math.round(46 - clampedSens * 28); // 43 (low) -> 19 (high)
    const areaPercentThreshold = Math.max(0.6, Number((4.8 - clampedSens * 4.0).toFixed(2))); // 4.4% -> 1.0%

    const bg = this.background;
    const mask = this.roiMask!;
    const changedGrid = new Uint8Array(GRID_W * GRID_H);
    const cellHits = new Uint16Array(COLS * ROWS);
    let totalChangedInRoi = 0;

    for (let y = 0; y < GRID_H; y++) {
      const cellRow = Math.floor(y / CELL_SIZE);
      const rowOffset = y * GRID_W;
      for (let x = 0; x < GRID_W; x++) {
        const i = rowOffset + x;
        const pIdx = i * 4;
        const lum = imgData[pIdx] * 0.299 + imgData[pIdx + 1] * 0.587 + imgData[pIdx + 2] * 0.114;
        const diff = Math.abs(lum - bg[i]);

        // Slowly adapt running background so lighting changes don't get stuck as motion
        bg[i] = bg[i] * 0.72 + lum * 0.28;

        if (mask[i] === 1 && diff >= pixelDiffThreshold) {
          changedGrid[i] = 1;
          totalChangedInRoi += 1;
          const cellCol = Math.floor(x / CELL_SIZE);
          cellHits[cellRow * COLS + cellCol] += 1;
        }
      }
    }

    // Skip very first transition frame after reset/startup so camera exposure settles
    if (this.warmupFrames < 2) {
      this.warmupFrames += 1;
      return {
        motionDetected: false,
        motionPercent: 0,
        boxes: [],
        getBoxMotionPercent: () => 0,
      };
    }

    const getBoxMotionPercent = (bbox: [number, number, number, number]): number => {
      const x1 = Math.max(0, Math.floor((bbox[0] / origW) * GRID_W));
      const y1 = Math.max(0, Math.floor((bbox[1] / origH) * GRID_H));
      const x2 = Math.min(GRID_W - 1, Math.ceil(((bbox[0] + bbox[2]) / origW) * GRID_W));
      const y2 = Math.min(GRID_H - 1, Math.ceil(((bbox[1] + bbox[3]) / origH) * GRID_H));

      let total = 0;
      let moved = 0;
      for (let gy = y1; gy <= y2; gy++) {
        const rowOff = gy * GRID_W;
        for (let gx = x1; gx <= x2; gx++) {
          const idx = rowOff + gx;
          if (mask[idx] === 1) {
            total += 1;
            if (changedGrid[idx] === 1) moved += 1;
          }
        }
      }
      if (total === 0) return 0;
      return Number(((moved / total) * 100).toFixed(1));
    };

    const motionPercent = Number(((totalChangedInRoi / this.roiPixelCount) * 100).toFixed(1));

    // Identify active coarse cells (>= 16% of pixels inside the 10x10 block moved)
    const activeCells = new Uint8Array(COLS * ROWS);
    const minHitsPerCell = Math.max(10, Math.round(22 - clampedSens * 12));
    for (let idx = 0; idx < COLS * ROWS; idx++) {
      if (cellHits[idx] >= minHitsPerCell) {
        activeCells[idx] = 1;
      }
    }

    // Connected-component flood fill on 16x9 coarse grid to produce clean motion bounding boxes
    const visited = new Uint8Array(COLS * ROWS);
    const rawBoxes: MotionBox[] = [];
    const scaleX = origW / GRID_W;
    const scaleY = origH / GRID_H;

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const startIdx = r * COLS + c;
        if (!activeCells[startIdx] || visited[startIdx]) continue;

        const queue: [number, number][] = [[r, c]];
        visited[startIdx] = 1;
        let minR = r;
        let maxR = r;
        let minC = c;
        let maxC = c;
        let cellCount = 0;
        let hitsSum = 0;

        while (queue.length > 0) {
          const [cr, cc] = queue.shift()!;
          cellCount += 1;
          hitsSum += cellHits[cr * COLS + cc];
          if (cr < minR) minR = cr;
          if (cr > maxR) maxR = cr;
          if (cc < minC) minC = cc;
          if (cc > maxC) maxC = cc;

          // 8-neighbor connectivity
          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              if (dr === 0 && dc === 0) continue;
              const nr = cr + dr;
              const nc = cc + dc;
              if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
              const nIdx = nr * COLS + nc;
              if (activeCells[nIdx] && !visited[nIdx]) {
                visited[nIdx] = 1;
                queue.push([nr, nc]);
              }
            }
          }
        }

        // Ignore single tiny isolated block unless sensitivity is very high
        if (cellCount === 1 && clampedSens < 0.75) continue;

        const bx = minC * CELL_SIZE * scaleX;
        const by = minR * CELL_SIZE * scaleY;
        const bw = (maxC - minC + 1) * CELL_SIZE * scaleX;
        const bh = (maxR - minR + 1) * CELL_SIZE * scaleY;
        const avgDensity = Math.min(1, hitsSum / (cellCount * CELL_SIZE * CELL_SIZE));

        rawBoxes.push({
          id: rawBoxes.length + 1,
          bbox: [bx, by, bw, bh],
          intensity: avgDensity,
        });
      }
    }

    const rawTriggered = motionPercent >= areaPercentThreshold && rawBoxes.length > 0;
    if (rawTriggered) {
      this.streakFrames += 1;
    } else {
      this.streakFrames = 0;
    }

    // Confirm motion on 2 consecutive ticks OR immediately on strong motion (>2x threshold)
    const confirmed =
      rawTriggered &&
      (this.streakFrames >= 2 || motionPercent >= areaPercentThreshold * 2.2);

    return {
      motionDetected: confirmed,
      motionPercent,
      boxes: confirmed ? rawBoxes.slice(0, 6) : [],
      getBoxMotionPercent,
    };
  }
}
