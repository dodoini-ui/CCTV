import type { PersonBox } from '../types';

export type HelmetSource =
  | HTMLVideoElement
  | HTMLImageElement
  | HTMLCanvasElement
  | ImageBitmap;

export interface HelmetAnalysisResult {
  persons: PersonBox[];
  wearingCount: number;
  missingCount: number;
}

let sharedScratchCanvas: HTMLCanvasElement | null = null;

function getScratchCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!sharedScratchCanvas) {
    sharedScratchCanvas = document.createElement('canvas');
  }
  if (sharedScratchCanvas.width !== w || sharedScratchCanvas.height !== h) {
    sharedScratchCanvas.width = w;
    sharedScratchCanvas.height = h;
  }
  return sharedScratchCanvas;
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === rn) {
      h = 60 * (((gn - bn) / d) % 6);
    } else if (max === gn) {
      h = 60 * ((bn - rn) / d + 2);
    } else {
      h = 60 * ((rn - gn) / d + 4);
    }
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return [h, s, max];
}

type HelmetColorKey = 'Kuning' | 'Putih' | 'Merah' | 'Oranye' | 'Biru' | 'Hijau';

/**
 * Classifies a pixel in HSV space against standard K3 / OSHA / ANSI safety helmet colors.
 * Excludes typical human skin tones and dark hair.
 */
function classifyHelmetPixel(
  r: number,
  g: number,
  b: number,
  sensitivity: number
): HelmetColorKey | null {
  const [h, s, v] = rgbToHsv(r, g, b);

  // Relax saturation/value slightly at higher sensitivity (0.2 = strict, 0.8 = sensitive)
  const satBoost = (0.5 - sensitivity) * 0.16; // -0.05..+0.05
  const valBoost = (0.5 - sensitivity) * 0.12;

  // Reject dark pixels (hair, shadows)
  if (v < 0.26 + valBoost) return null;

  // 1. Yellow hard-hat (pekerja umum — most common K3 helmet)
  if (h >= 38 && h <= 70 && s >= 0.34 + satBoost && v >= 0.38 + valBoost) {
    return 'Kuning';
  }

  // 2. Orange hard-hat (tamu / rigger / keselamatan)
  // Guard against human skin tones (skin is typically low-mid sat 0.18-0.45, H 10-32, mid V)
  if (h >= 14 && h < 38 && s >= 0.54 + satBoost && v >= 0.42 + valBoost) {
    return 'Oranye';
  }

  // 3. Red hard-hat (safety / fire)
  if ((h < 14 || h >= 342) && s >= 0.46 + satBoost && v >= 0.34 + valBoost) {
    return 'Merah';
  }

  // 4. Blue hard-hat (teknisi / elektrikal / operator)
  if (h >= 190 && h <= 252 && s >= 0.36 + satBoost && v >= 0.28 + valBoost) {
    return 'Biru';
  }

  // 5. Green hard-hat (HSE / pengawas lingkungan)
  if (h > 70 && h <= 168 && s >= 0.34 + satBoost && v >= 0.28 + valBoost) {
    return 'Hijau';
  }

  // 6. White hard-hat (supervisor / engineer / manajer)
  if (s <= 0.17 - satBoost * 0.3 && v >= 0.78 + valBoost) {
    return 'Putih';
  }

  return null;
}

function isLikelySkinOrHair(r: number, g: number, b: number): boolean {
  const [h, s, v] = rgbToHsv(r, g, b);
  // Dark hair
  if (v < 0.25) return true;
  // Brownish hair
  if (h >= 10 && h <= 40 && s >= 0.15 && s <= 0.55 && v < 0.42) return true;
  // Typical skin tone range
  if (h >= 5 && h <= 36 && s >= 0.16 && s <= 0.50 && v >= 0.35 && v <= 0.88) return true;
  return false;
}

/**
 * Inspects the head/crown region of each detected human (`PersonBox`) to determine
 * whether they are wearing an industrial safety helmet (hard-hat).
 *
 * Uses elliptical crown masking + background contrast verification (to reject white walls)
 * so it runs in <1 ms per frame across multiple CCTV cameras.
 */
export function evaluateHelmetsForPersons(
  source: HelmetSource,
  srcW: number,
  srcH: number,
  persons: PersonBox[],
  sensitivity = 0.5
): HelmetAnalysisResult {
  if (persons.length === 0 || srcW <= 0 || srcH <= 0) {
    return { persons, wearingCount: 0, missingCount: 0 };
  }

  const sens = Math.min(0.85, Math.max(0.15, sensitivity));
  // Downscale frame once to a compact working canvas (max 384px wide) for ultra-fast pixel sampling
  const maxW = 384;
  const scale = srcW > maxW ? maxW / srcW : 1;
  const cw = Math.max(32, Math.round(srcW * scale));
  const ch = Math.max(32, Math.round(srcH * scale));

  const canvas = getScratchCanvas(cw, ch);
  if (!canvas) {
    return { persons, wearingCount: 0, missingCount: 0 };
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { persons, wearingCount: 0, missingCount: 0 };
  }

  try {
    ctx.drawImage(source, 0, 0, cw, ch);
  } catch {
    return { persons, wearingCount: 0, missingCount: 0 };
  }

  let frameData: Uint8ClampedArray;
  try {
    frameData = ctx.getImageData(0, 0, cw, ch).data;
  } catch {
    return { persons, wearingCount: 0, missingCount: 0 };
  }

  // Required helmet pixel coverage ratio inside the elliptical crown dome
  // Higher sensitivity -> lower threshold needed to recognize a helmet
  const minColorCoverage = 0.34 - (sens - 0.5) * 0.22; // ~0.26..0.41
  const minWhiteCoverage = 0.44 - (sens - 0.5) * 0.18;

  let wearingCount = 0;
  let missingCount = 0;

  const annotated: PersonBox[] = persons.map((person) => {
    const [bx, by, bw, bh] = person.bbox;
    const x0 = Math.max(0, Math.floor(bx * scale));
    const y0 = Math.max(0, Math.floor(by * scale));
    const w = Math.max(4, Math.floor(bw * scale));
    const h = Math.max(6, Math.floor(bh * scale));

    // Skip extremely tiny / distant detections where head is < 5px tall
    if (h < 18 || w < 8) {
      return { ...person, helmetStatus: 'unknown', helmetScore: 0 };
    }

    // Crown / helmet dome ROI: top 18% of person height, centered 56% of width
    const headX = Math.max(0, Math.min(cw - 2, Math.floor(x0 + w * 0.22)));
    const headY = Math.max(0, Math.min(ch - 2, Math.floor(y0 + h * 0.01)));
    const headW = Math.max(4, Math.min(cw - headX, Math.ceil(w * 0.56)));
    const headH = Math.max(4, Math.min(ch - headY, Math.ceil(h * 0.18)));

    const cx = headX + headW / 2;
    const cy = headY + headH / 2;
    const rx = Math.max(2, headW / 2);
    const ry = Math.max(2, headH / 2);

    const colorCounts: Record<HelmetColorKey, number> = {
      Kuning: 0,
      Putih: 0,
      Merah: 0,
      Oranye: 0,
      Biru: 0,
      Hijau: 0,
    };

    let totalCrownPx = 0;
    let hairOrSkinPx = 0;

    for (let py = headY; py < headY + headH; py++) {
      for (let px = headX; px < headX + headW; px++) {
        // Elliptical mask focuses strictly on the curved top of the head, excluding background corners
        const dx = (px - cx) / rx;
        const dy = (py - cy) / ry;
        if (dx * dx + dy * dy > 1.0) continue;

        totalCrownPx += 1;
        const idx = (py * cw + px) * 4;
        const r = frameData[idx];
        const g = frameData[idx + 1];
        const b = frameData[idx + 2];

        const hit = classifyHelmetPixel(r, g, b, sens);
        if (hit) {
          colorCounts[hit] += 1;
        } else if (isLikelySkinOrHair(r, g, b)) {
          hairOrSkinPx += 1;
        }
      }
    }

    if (totalCrownPx < 8) {
      return { ...person, helmetStatus: 'unknown', helmetScore: 0 };
    }

    // Sample left & right background strips beside the head to guard against white walls/sky
    let bgWhitePx = 0;
    let bgTotalPx = 0;
    const sampleBgStrip = (sx: number, sy: number, sw: number, sh: number) => {
      const clampedX = Math.max(0, sx);
      const clampedY = Math.max(0, sy);
      const endX = Math.min(cw, sx + sw);
      const endY = Math.min(ch, sy + sh);
      for (let py = clampedY; py < endY; py++) {
        for (let px = clampedX; px < endX; px++) {
          bgTotalPx += 1;
          const idx = (py * cw + px) * 4;
          const [, s, v] = rgbToHsv(frameData[idx], frameData[idx + 1], frameData[idx + 2]);
          if (s <= 0.18 && v >= 0.76) bgWhitePx += 1;
        }
      }
    };
    const stripW = Math.max(2, Math.round(headW * 0.25));
    sampleBgStrip(headX - stripW - 1, headY, stripW, headH);
    sampleBgStrip(headX + headW + 1, headY, stripW, headH);
    const bgWhiteRatio = bgTotalPx > 0 ? bgWhitePx / bgTotalPx : 0;

    // Pick dominant helmet color
    let bestColor: HelmetColorKey = 'Kuning';
    let bestCount = 0;
    for (const k of Object.keys(colorCounts) as HelmetColorKey[]) {
      if (colorCounts[k] > bestCount) {
        bestCount = colorCounts[k];
        bestColor = k;
      }
    }

    const bestRatio = bestCount / totalCrownPx;
    const hairRatio = hairOrSkinPx / totalCrownPx;

    let isWearing = false;
    if (bestColor === 'Putih') {
      // For white helmets, reject if the surrounding background itself is bright white (>60%)
      const whiteContrastOk = bgWhiteRatio < 0.62 || bestRatio - bgWhiteRatio > 0.18;
      isWearing = bestRatio >= minWhiteCoverage && whiteContrastOk && hairRatio < 0.45;
    } else {
      isWearing = bestRatio >= minColorCoverage && hairRatio < 0.55;
    }

    if (isWearing) {
      wearingCount += 1;
      return {
        ...person,
        helmetStatus: 'wearing',
        helmetColor: bestColor,
        helmetScore: Number(Math.min(0.99, bestRatio * 1.45).toFixed(2)),
      };
    }

    missingCount += 1;
    return {
      ...person,
      helmetStatus: 'missing',
      helmetColor: undefined,
      helmetScore: Number(Math.max(0, bestRatio).toFixed(2)),
    };
  });

  return {
    persons: annotated,
    wearingCount,
    missingCount,
  };
}

export function getHelmetSensitivityMeta(sensitivity: number): {
  label: string;
  description: string;
} {
  if (sensitivity <= 0.35) {
    return {
      label: 'Ketat (Minim False Positive)',
      description: 'Hanya menganggap pakai helm jika warna helm terlihat sangat jelas & dominan.',
    };
  }
  if (sensitivity >= 0.65) {
    return {
      label: 'Sensitif (Cahaya Redup)',
      description: 'Lebih toleran untuk CCTV gelap/berbayang agar helm tetap terbaca.',
    };
  }
  return {
    label: 'Seimbang (Rekomendasi)',
    description: 'Cocok untuk sebagian besar kamera indoor & outdoor proyek / pabrik.',
  };
}
