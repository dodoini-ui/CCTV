import type * as cocoSsdTypes from '@tensorflow-models/coco-ssd';
import type { DetectorModelBase, PersonBox } from '../types';

export interface DetectionResult {
  persons: PersonBox[];
  belowThresholdPersons: PersonBox[];
  ignoredNonPersonCount: number;
  inferenceMs: number;
}

export interface SensitivityMeta {
  level: string;
  description: string;
  badgeClass: string;
}

export function getSensitivityMeta(threshold: number): SensitivityMeta {
  if (threshold <= 0.3) {
    return {
      level: 'Sangat Sensitif',
      description: 'Menangkap orang yang jauh/buram, namun lebih rentan false positive.',
      badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    };
  }
  if (threshold <= 0.45) {
    return {
      level: 'Sensitif',
      description: 'Cocok untuk kamera CCTV sudut lebar atau pencahayaan redup.',
      badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    };
  }
  if (threshold <= 0.6) {
    return {
      level: 'Seimbang',
      description: 'Keseimbangan terbaik antara akurasi dan jangkauan deteksi.',
      badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    };
  }
  if (threshold <= 0.75) {
    return {
      level: 'Ketat',
      description: 'Hanya menghitung objek dengan kemiripan manusia tinggi.',
      badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    };
  }
  return {
    level: 'Sangat Ketat',
    description: 'Meminimalkan false positive, cocok untuk kamera jarak dekat.',
    badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  };
}

export interface DetectorStatus {
  state: 'idle' | 'loading' | 'ready' | 'error';
  backend: string;
  modelBase: DetectorModelBase;
  error?: string;
}

const modelCache = new Map<DetectorModelBase, cocoSsdTypes.ObjectDetection>();
const loadingPromises = new Map<DetectorModelBase, Promise<cocoSsdTypes.ObjectDetection>>();
let tfModulePromise:
  | Promise<[typeof import('@tensorflow/tfjs'), typeof import('@tensorflow-models/coco-ssd')]>
  | null = null;
let activeModelBase: DetectorModelBase = 'mobilenet_v2';
let currentBackend = 'initializing';

function loadTfModules() {
  if (!tfModulePromise) {
    tfModulePromise = Promise.all([
      import('@tensorflow/tfjs'),
      import('@tensorflow-models/coco-ssd'),
    ]);
  }
  return tfModulePromise;
}

// Serialize TF.js inference calls so multiple camera feeds don't contend for WebGL textures simultaneously
let inferenceQueue: Promise<unknown> = Promise.resolve();
let aiScratchCanvas: HTMLCanvasElement | null = null;
const MAX_AI_INPUT_WIDTH = 480;

function getScaledInputForAi(
  input: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | ImageBitmap
): {
  target: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;
  origW: number;
  origH: number;
  scaleX: number;
  scaleY: number;
} {
  const origW =
    input instanceof HTMLVideoElement
      ? input.videoWidth
      : input instanceof HTMLImageElement
      ? input.naturalWidth
      : input.width;
  const origH =
    input instanceof HTMLVideoElement
      ? input.videoHeight
      : input instanceof HTMLImageElement
      ? input.naturalHeight
      : input.height;

  // Always draw ImageBitmap or oversized frames (>480px) onto a compact scratch canvas.
  // COCO-SSD internally resizes to ~300px, so 480px preserves full accuracy while cutting
  // WebGL texture upload bandwidth by ~4x for multi-camera setups (5-16+ cameras).
  const needsCanvas = input instanceof ImageBitmap || origW > MAX_AI_INPUT_WIDTH;
  if (!needsCanvas) {
    return { target: input, origW, origH, scaleX: 1, scaleY: 1 };
  }

  if (!aiScratchCanvas) {
    aiScratchCanvas = document.createElement('canvas');
  }
  const ratio = origW > MAX_AI_INPUT_WIDTH ? MAX_AI_INPUT_WIDTH / origW : 1;
  const dstW = Math.max(160, Math.round(origW * ratio));
  const dstH = Math.max(90, Math.round(origH * ratio));
  if (aiScratchCanvas.width !== dstW || aiScratchCanvas.height !== dstH) {
    aiScratchCanvas.width = dstW;
    aiScratchCanvas.height = dstH;
  }
  const ctx = aiScratchCanvas.getContext('2d');
  if (ctx) {
    ctx.drawImage(input, 0, 0, dstW, dstH);
  }
  return {
    target: aiScratchCanvas,
    origW,
    origH,
    scaleX: origW / dstW,
    scaleY: origH / dstH,
  };
}

export async function loadPersonDetector(
  base: DetectorModelBase = activeModelBase
): Promise<{
  model: cocoSsdTypes.ObjectDetection;
  backend: string;
  modelBase: DetectorModelBase;
}> {
  activeModelBase = base;
  const cached = modelCache.get(base);
  if (cached) {
    return { model: cached, backend: currentBackend, modelBase: base };
  }

  let promise = loadingPromises.get(base);
  if (!promise) {
    promise = (async () => {
      const [tf, cocoSsd] = await loadTfModules();
      await tf.ready();
      try {
        if (tf.getBackend() !== 'webgl') {
          await tf.setBackend('webgl');
        }
      } catch {
        await tf.setBackend('cpu');
      }
      currentBackend = tf.getBackend() || 'cpu';
      const model = await cocoSsd.load({ base });
      modelCache.set(base, model);
      return model;
    })();
    loadingPromises.set(base, promise);
  }

  try {
    const model = await promise;
    return { model, backend: currentBackend, modelBase: base };
  } catch (err) {
    loadingPromises.delete(base);
    throw err;
  }
}

function boxIoU(a: [number, number, number, number], b: [number, number, number, number]): number {
  const ix1 = Math.max(a[0], b[0]);
  const iy1 = Math.max(a[1], b[1]);
  const ix2 = Math.min(a[0] + a[2], b[0] + b[2]);
  const iy2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
  if (inter <= 0) return 0;
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Deduplicate overlapping person boxes on the same individual (IoU > 0.55)
 * so COCO-SSD doesn't double-count upper-body + full-body as 2 people.
 */
function nmsPersonBoxes(boxes: PersonBox[], iouThreshold = 0.55): PersonBox[] {
  const sorted = [...boxes].sort((a, b) => b.score - a.score);
  const kept: PersonBox[] = [];
  for (const box of sorted) {
    const overlaps = kept.some((k) => boxIoU(k.bbox, box.bbox) > iouThreshold);
    if (!overlaps) {
      kept.push({ ...box, id: kept.length + 1 });
    }
  }
  return kept;
}

/**
 * Detect ONLY people (`class === 'person'`) from a video, image, or canvas frame.
 * Every other COCO-SSD class (chair, laptop, backpack, bottle, cat, dog, etc.) is explicitly
 * excluded from occupancy count and reported solely in `ignoredNonPersonCount`.
 * Person candidates with similarity score between 15% and `minConfidence` are returned in
 * `belowThresholdPersons` (not counted in occupancy) so operators & the stabilizer can use them.
 */
export function detectPersonsOnly(
  input: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | ImageBitmap,
  minConfidence: number,
  modelBase: DetectorModelBase = activeModelBase
): Promise<DetectionResult> {
  const run = async (): Promise<DetectionResult> => {
    const { model } = await loadPersonDetector(modelBase);
    const { target, origW, origH, scaleX, scaleY } = getScaledInputForAi(input);
    const t0 = performance.now();
    // Keep internal floor low (0.15) so high-sensitivity settings & hysteresis tracking work
    const rawPredictions = await model.detect(target, 40, 0.15);
    const inferenceMs = Math.round(performance.now() - t0);

    const minArea = Math.max(180, origW * origH * 0.0012);

    const rawPersons: PersonBox[] = [];
    let ignoredNonPersonCount = 0;

    for (const pred of rawPredictions) {
      if (pred.class === 'person') {
        const bx = pred.bbox[0] * scaleX;
        const by = pred.bbox[1] * scaleY;
        const bw = pred.bbox[2] * scaleX;
        const bh = pred.bbox[3] * scaleY;
        const area = bw * bh;
        if (area < minArea) continue; // Ignore tiny CCTV compression noise specks
        rawPersons.push({
          id: rawPersons.length + 1,
          bbox: [bx, by, bw, bh],
          score: pred.score,
        });
      } else if (pred.score >= Math.max(0.25, minConfidence)) {
        ignoredNonPersonCount += 1;
      }
    }

    // Deduplicate overlapping person boxes before splitting by threshold
    const deduped = nmsPersonBoxes(rawPersons, 0.55);
    const persons: PersonBox[] = [];
    const belowThresholdPersons: PersonBox[] = [];

    for (const p of deduped) {
      if (p.score >= minConfidence) {
        persons.push({ ...p, id: persons.length + 1 });
      } else {
        belowThresholdPersons.push({ ...p, id: belowThresholdPersons.length + 1 });
      }
    }

    // Yield briefly so UI clicks/scrolling stay smooth even with 5-16 cameras queued
    await new Promise((r) => setTimeout(r, 12));

    return { persons, belowThresholdPersons, ignoredNonPersonCount, inferenceMs };
  };

  const next = inferenceQueue.then(run, run);
  inferenceQueue = next.catch(() => undefined);
  return next;
}
