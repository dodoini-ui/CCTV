import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ONNX_INTRA_THREADS = Math.max(1, Math.min(4, Math.floor(cpus().length / 2) || 2));

export const PPE_ITEMS = ['helmet', 'glasses', 'vest', 'mask', 'gloves'];

export const FACE_ATTRIB_MODEL_URL =
  'https://github.com/yakhyo/face-attribute/releases/download/weights/face_attrib_net.onnx';
export const FACE_ATTRIB_FILE_NAME = 'face_attrib_net.onnx';

const VYRA_14_CLASSES = {
  0: 'Fall-Detected',
  1: 'Gloves',
  2: 'Goggles',
  3: 'Hardhat',
  4: 'Ladder',
  5: 'Mask',
  6: 'NO-Gloves',
  7: 'NO-Goggles',
  8: 'NO-Hardhat',
  9: 'NO-Mask',
  10: 'NO-Safety Vest',
  11: 'Person',
  12: 'Safety Cone',
  13: 'Safety Vest',
};

// Standard fallback Ultralytics PPE class map if an ONNX file has no embedded `names` metadata
const FALLBACK_10_CLASSES = {
  0: 'Hardhat',
  1: 'Mask',
  2: 'NO-Hardhat',
  3: 'NO-Mask',
  4: 'NO-Safety Vest',
  5: 'Person',
  6: 'Safety Cone',
  7: 'Safety Vest',
  8: 'machinery',
  9: 'vehicle',
};

export const PPE_MODEL_PRESETS = [
  {
    id: 'vyra-ppe-full',
    name: 'YOLOv8m PPE Lengkap (Helm, Kacamata, Rompi, Masker, Sarung Tangan)',
    description:
      'Model 14 kelas lengkap dengan deteksi langsung kacamata/goggles, helm, rompi, masker, sarung tangan & pelanggaran (NO-*).',
    url: 'https://huggingface.co/Hexmon/vyra-yolo-ppe-detection/resolve/main/best.onnx',
    fileName: 'vyra-ppe-full.onnx',
    approxSizeMb: 104,
    supportedItems: ['helmet', 'glasses', 'vest', 'mask', 'gloves'],
    defaultClasses: VYRA_14_CLASSES,
  },
  {
    id: 'construction-ppe-lite',
    name: 'YOLOv8n PPE Ringan & Cepat (Helm, Masker, Rompi)',
    description:
      'Model Nano ringan (~12 MB) untuk CPU hemat; fokus deteksi helm kerja, masker, dan rompi safety.',
    url: 'https://huggingface.co/mancalazure/construction-ppe-safety/resolve/main/best.onnx',
    fileName: 'construction-ppe-lite.onnx',
    approxSizeMb: 12,
    supportedItems: ['helmet', 'mask', 'vest'],
    defaultClasses: FALLBACK_10_CLASSES,
  },
];

/**
 * Maps any model class label string to one of our 5 canonical PPE categories
 * and determines whether the class represents wearing the item or a violation (missing).
 */
export function mapRawLabelToPpe(rawLabel) {
  if (!rawLabel || typeof rawLabel !== 'string') return null;
  const s = rawLabel.trim().toLowerCase().replace(/[\s_]+/g, '-');

  const isNeg =
    s.startsWith('no-') ||
    s.startsWith('without-') ||
    s.startsWith('missing-') ||
    s.includes('-no-') ||
    s === 'head' ||
    s === 'bare-head' ||
    s === 'barehead' ||
    s === 'nohardhat' ||
    s === 'nohelmet' ||
    s === 'nogoggles' ||
    s === 'noglasses' ||
    s === 'nomask' ||
    s === 'novest' ||
    s === 'nogloves';

  if (
    s.includes('hardhat') ||
    s.includes('hard-hat') ||
    s.includes('helmet') ||
    s === 'head' ||
    s === 'bare-head' ||
    s === 'barehead'
  ) {
    return { item: 'helmet', isViolation: isNeg };
  }

  if (
    s.includes('goggle') ||
    s.includes('glass') ||
    s.includes('eyewear') ||
    s.includes('eye-protection') ||
    s.includes('face-shield') ||
    s.includes('faceshield') ||
    s.includes('kacamata')
  ) {
    return { item: 'glasses', isViolation: isNeg };
  }

  if (
    s.includes('vest') ||
    s.includes('hi-vis') ||
    s.includes('hivis') ||
    s.includes('high-vis') ||
    s.includes('rompi') ||
    s.includes('safety-suit') ||
    s.includes('reflective')
  ) {
    return { item: 'vest', isViolation: isNeg };
  }

  if (
    s.includes('mask') ||
    s.includes('respirator') ||
    s.includes('masker')
  ) {
    return { item: 'mask', isViolation: isNeg };
  }

  if (s.includes('glove') || s.includes('sarung-tangan')) {
    return { item: 'gloves', isViolation: isNeg };
  }

  return null;
}

/**
 * Extracts Ultralytics YOLOv8 `names` class dictionary embedded in `.onnx` metadata_props.
 * Ultralytics writes `{0: 'Hardhat', 1: 'Mask', ...}` as UTF-8 text in protobuf metadata_props.
 */
function extractOnnxNamesFromFile(filePath) {
  try {
    const stat = statSync(filePath);
    const tailLen = Math.min(stat.size, 256 * 1024);
    const full = readFileSync(filePath);
    const chunks = [full.subarray(0, Math.min(full.length, 128 * 1024)), full.subarray(full.length - tailLen)];

    for (const buf of chunks) {
      const text = buf.toString('latin1');
      // Find dictionary pattern like {0: 'Hardhat', 1: 'Mask', ...}
      const match = text.match(/\{0:\s*['"][^}]{4,4000}\}/);
      if (match) {
        const dictStr = match[0];
        const names = {};
        const pairRe = /(\d+)\s*:\s*['"]([^'"]+)['"]/g;
        let m;
        while ((m = pairRe.exec(dictStr)) !== null) {
          names[Number(m[1])] = m[2].trim();
        }
        if (Object.keys(names).length >= 2) {
          return names;
        }
      }
    }
  } catch {
    // ignore metadata scan errors
  }
  return null;
}

function computeIoU(a, b) {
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

function applyClassNms(boxes, iouThreshold = 0.45) {
  const sorted = [...boxes].sort((a, b) => b.score - a.score);
  const kept = [];
  for (const cand of sorted) {
    let dup = false;
    for (const k of kept) {
      if (k.classId === cand.classId && computeIoU(k.bbox, cand.bbox) > iouThreshold) {
        dup = true;
        break;
      }
    }
    if (!dup) kept.push(cand);
  }
  return kept;
}

/**
 * Determines whether a PPE box spatially belongs to a person box (considering item body region).
 */
function boxBelongsToPerson(ppeBox, personBox, item) {
  const [px, py, pw, ph] = personBox;
  const [bx, by, bw, bh] = ppeBox;
  const cx = bx + bw / 2;
  const cy = by + bh / 2;

  // Slightly expand horizontal margin so side-view helmets/gloves still associate cleanly
  const marginX = pw * 0.18;
  const marginTop = ph * 0.14;
  if (cx < px - marginX || cx > px + pw + marginX) return false;
  if (cy < py - marginTop || cy > py + ph + ph * 0.08) return false;

  // Region sanity check per PPE type
  const relY = (cy - py) / Math.max(1, ph);
  if (item === 'helmet' || item === 'glasses' || item === 'mask') {
    // Allow slightly deeper relY (0.62) for close-up webcam head-and-shoulders framing
    const maxRelY = ph / Math.max(1, pw) < 1.35 ? 0.68 : 0.48;
    return relY >= -0.15 && relY <= maxRelY;
  }
  if (item === 'vest') {
    return relY >= 0.1 && relY <= 0.85;
  }
  return true; // gloves can appear anywhere along body height
}

/**
 * Bilinear sample of a square face crop from RGBA buffer into a [3, 128, 128] RGB [0..1] slice.
 */
function writeFaceCropToTensor(rgba, imgW, imgH, crop, dstArray, batchOffset) {
  const dstSize = 128;
  const planeSize = dstSize * dstSize;
  const cx0 = crop.x;
  const cy0 = crop.y;
  const scale = crop.size / dstSize;

  for (let y = 0; y < dstSize; y++) {
    const sy = cy0 + (y + 0.5) * scale - 0.5;
    const y0 = Math.max(0, Math.min(imgH - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(imgH - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));
    const fy0 = 1 - fy;
    const row0 = y0 * imgW;
    const row1 = y1 * imgW;
    const dstRow = y * dstSize;

    for (let x = 0; x < dstSize; x++) {
      const sx = cx0 + (x + 0.5) * scale - 0.5;
      const x0 = Math.max(0, Math.min(imgW - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(imgW - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));
      const fx0 = 1 - fx;

      const w00 = fx0 * fy0;
      const w10 = fx * fy0;
      const w01 = fx0 * fy;
      const w11 = fx * fy;

      const i00 = (row0 + x0) * 4;
      const i10 = (row0 + x1) * 4;
      const i01 = (row1 + x0) * 4;
      const i11 = (row1 + x1) * 4;

      const r = rgba[i00] * w00 + rgba[i10] * w10 + rgba[i01] * w01 + rgba[i11] * w11;
      const g = rgba[i00 + 1] * w00 + rgba[i10 + 1] * w10 + rgba[i01 + 1] * w01 + rgba[i11 + 1] * w11;
      const b = rgba[i00 + 2] * w00 + rgba[i10 + 2] * w10 + rgba[i01 + 2] * w01 + rgba[i11 + 2] * w11;

      const dIdx = batchOffset + dstRow + x;
      dstArray[dIdx] = r / 255;
      dstArray[dIdx + planeSize] = g / 255;
      dstArray[dIdx + 2 * planeSize] = b / 255;
    }
  }
}

/**
 * Build prioritized candidate square face crops (in decoded image pixels) for a person.
 * Uses YOLO head/eyes/helmet/mask anchors when available, plus adaptive aspect-ratio fallbacks.
 */
function buildCandidateFaceCrops(personImgBox, imgW, imgH, anchorBoxes = []) {
  const [px, py, pw, ph] = personImgBox;
  const crops = [];

  const pushSquare = (cx, topY, rawSize, source) => {
    const size = Math.max(32, Math.min(Math.max(imgW, imgH), rawSize));
    const x = Math.max(0, Math.min(Math.max(0, imgW - size), cx - size / 2));
    const y = Math.max(0, Math.min(Math.max(0, imgH - size), topY));
    const clampedSize = Math.max(24, Math.min(size, imgW - x, imgH - y));
    crops.push({ x, y, size: clampedSize, source });
  };

  // Priority 1: Anchor directly on YOLO eye/goggles detection box (highest face alignment accuracy!)
  const eyeAnchor = anchorBoxes.find((a) => a.item === 'glasses');
  if (eyeAnchor) {
    const [gx, gy, gw, gh] = eyeAnchor.imgBox;
    const size = Math.max(gw * 1.65, gh * 2.6, pw * 0.34);
    pushSquare(gx + gw / 2, gy + gh * 0.55 - size * 0.42, size, 'eye-anchor');
  }

  // Priority 2: Anchor on YOLO mask or helmet box
  const maskAnchor = anchorBoxes.find((a) => a.item === 'mask');
  if (maskAnchor) {
    const [mx, my, mw, mh] = maskAnchor.imgBox;
    const size = Math.max(mw * 1.75, mh * 1.9);
    pushSquare(mx + mw / 2, my - size * 0.45, size, 'mask-anchor');
  }

  const helmetAnchor = anchorBoxes.find((a) => a.item === 'helmet');
  if (helmetAnchor) {
    const [hx, hy, hw, hh] = helmetAnchor.imgBox;
    const size = Math.max(hw * 1.25, hh * 1.35);
    pushSquare(hx + hw / 2, hy + hh * 0.22, size, 'helmet-anchor');
  }

  // Priority 3: Adaptive person-box framing (handles both close-up webcam & full-body CCTV)
  const aspect = ph / Math.max(1, pw);
  const centerX = px + pw * 0.5;
  if (aspect < 1.35) {
    // Close-up / seated / webcam head-and-shoulders
    const s1 = Math.min(pw * 0.68, ph * 0.64);
    pushSquare(centerX, py + ph * 0.04, s1, 'closeup-wide');
    const s2 = Math.min(pw * 0.5, ph * 0.48);
    pushSquare(centerX, py + ph * 0.09, s2, 'closeup-tight');
  } else {
    // Standing / full-body CCTV
    const s1 = Math.max(pw * 0.54, ph * 0.21);
    pushSquare(centerX, py + ph * 0.01, s1, 'fullbody-head');
    const s2 = Math.max(pw * 0.72, ph * 0.27);
    pushSquare(centerX, Math.max(0, py - ph * 0.02), s2, 'fullbody-wide');
  }

  // Cap to 3 best crops per person so batched FaceAttribNet stays ultra-fast (<25ms)
  return crops.slice(0, 3);
}

export function createPpeEngine(dataDir) {
  const modelsDir = path.join(dataDir, 'models');
  const metaFile = path.join(modelsDir, 'active-model.json');
  mkdirSync(modelsDir, { recursive: true });

  let ort = null;
  let jpegJs = null;
  let runtimeError = null;
  let session = null;
  let inputName = 'images';
  let outputName = 'output0';
  let inputW = 640;
  let inputH = 640;
  let activeMeta = null;
  let classNames = {};
  let supportedItems = [];
  let hasExplicitViolationClasses = new Set();
  let busy = false;

  // Dedicated FaceAttribNet companion model for Clear Safety Glasses & Regular Eyeglasses
  let faceAttribSession = null;
  let faceAttribInputName = 'image';
  let faceAttribOutputName = 'probability';
  let faceAttribSizeMb = 0;
  let faceAttribDownloading = false;

  let downloadState = {
    status: 'idle', // 'idle' | 'downloading' | 'ready' | 'error'
    presetId: null,
    modelName: null,
    percent: 0,
    downloadedMb: 0,
    totalMb: 0,
    error: null,
  };

  async function ensureRuntime() {
    if (ort && jpegJs) return true;
    try {
      const ortMod = await import('onnxruntime-node');
      ort = ortMod.default || ortMod;
      const jpegMod = await import('jpeg-js');
      jpegJs = jpegMod.default || jpegMod;
      runtimeError = null;
      return true;
    } catch (err) {
      runtimeError =
        err instanceof Error
          ? err.message
          : 'onnxruntime-node atau jpeg-js belum terinstall. Jalankan: npm install';
      return false;
    }
  }

  function refreshSupportedCapabilities() {
    const itemSet = new Set();
    const negSet = new Set();
    for (const raw of Object.values(classNames)) {
      const mapped = mapRawLabelToPpe(raw);
      if (mapped) {
        itemSet.add(mapped.item);
        if (mapped.isViolation) negSet.add(mapped.item);
      }
    }
    if (faceAttribSession) {
      itemSet.add('glasses');
      itemSet.add('mask');
    }
    supportedItems = Array.from(itemSet);
    hasExplicitViolationClasses = negSet;
  }

  async function loadFaceAttribModelIfExists() {
    const ok = await ensureRuntime();
    if (!ok) return false;
    const facePath = path.join(modelsDir, FACE_ATTRIB_FILE_NAME);
    if (!existsSync(facePath)) return false;
    try {
      const s = await ort.InferenceSession.create(facePath, {
        executionProviders: ['cpu'],
        graphOptimizationLevel: 'all',
        intraOpNumThreads: ONNX_INTRA_THREADS,
        interOpNumThreads: 1,
      });
      faceAttribSession = s;
      faceAttribInputName = s.inputNames?.[0] || 'image';
      faceAttribOutputName = s.outputNames?.[0] || 'probability';
      const st = statSync(facePath);
      faceAttribSizeMb = Number((st.size / (1024 * 1024)).toFixed(1));
      refreshSupportedCapabilities();
      console.log(
        `  [PPE FaceAI] Loaded: FaceAttribNet Kacamata Bening/Biasa (${faceAttribSizeMb} MB, 128x128)`
      );
      return true;
    } catch (err) {
      console.warn(
        '[PPE FaceAI] Gagal memuat face_attrib_net.onnx:',
        err instanceof Error ? err.message : err
      );
      return false;
    }
  }

  async function ensureFaceAttribModelInBackground() {
    if (faceAttribSession || faceAttribDownloading) return;
    const loaded = await loadFaceAttribModelIfExists();
    if (loaded) return;
    const ok = await ensureRuntime();
    if (!ok) return;

    faceAttribDownloading = true;
    const facePath = path.join(modelsDir, FACE_ATTRIB_FILE_NAME);
    const tmpPath = `${facePath}.downloading`;
    try {
      const resp = await fetch(FACE_ATTRIB_MODEL_URL, { redirect: 'follow' });
      if (!resp.ok || !resp.body) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const writer = createWriteStream(tmpPath);
      const nodeStream = Readable.fromWeb(resp.body);
      await pipeline(nodeStream, writer);
      if (existsSync(facePath)) unlinkSync(facePath);
      const { renameSync } = await import('node:fs');
      renameSync(tmpPath, facePath);
      await loadFaceAttribModelIfExists();
    } catch (err) {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      console.warn(
        '[PPE FaceAI] Unduh otomatis FaceAttribNet dilewati (offline/gagal):',
        err instanceof Error ? err.message : err
      );
    } finally {
      faceAttribDownloading = false;
    }
  }

  async function loadModelFile(filePath, displayName, customLabels = null) {
    const ok = await ensureRuntime();
    if (!ok) {
      throw new Error(`ONNX Runtime tidak tersedia: ${runtimeError}`);
    }
    if (!existsSync(filePath)) {
      throw new Error('File model ONNX tidak ditemukan.');
    }

    const nextSession = await ort.InferenceSession.create(filePath, {
      executionProviders: ['cpu'],
      graphOptimizationLevel: 'all',
      intraOpNumThreads: ONNX_INTRA_THREADS,
      interOpNumThreads: 1,
    });

    const inName = nextSession.inputNames?.[0] || 'images';
    const outName = nextSession.outputNames?.[0] || 'output0';

    // Detect input resolution from ONNX metadata (defaults to 640x640)
    let w = 640;
    let h = 640;
    try {
      const inMeta = nextSession.inputMetadata?.[0];
      const dims = inMeta?.dimensions;
      if (Array.isArray(dims) && dims.length === 4) {
        const dh = Number(dims[2]);
        const dw = Number(dims[3]);
        if (Number.isFinite(dh) && dh >= 160 && dh <= 1280) h = dh;
        if (Number.isFinite(dw) && dw >= 160 && dw <= 1280) w = dw;
      }
    } catch {
      // use 640x640 default
    }

    const presetMatch = PPE_MODEL_PRESETS.find((p) => p.fileName === path.basename(filePath));
    const extracted =
      customLabels ||
      extractOnnxNamesFromFile(filePath) ||
      presetMatch?.defaultClasses ||
      FALLBACK_10_CLASSES;
    const stat = statSync(filePath);

    session = nextSession;
    inputName = inName;
    outputName = outName;
    inputW = w;
    inputH = h;
    classNames = extracted;
    refreshSupportedCapabilities();

    activeMeta = {
      fileName: path.basename(filePath),
      displayName: displayName || path.basename(filePath),
      sizeMb: Number((stat.size / (1024 * 1024)).toFixed(1)),
      inputSize: `${w}×${h}`,
      classes: classNames,
      loadedAt: Date.now(),
    };
    writeFileSync(metaFile, JSON.stringify(activeMeta, null, 2), 'utf8');
    return activeMeta;
  }

  // Auto-load previously installed models on server startup (+ companion FaceAttribNet for clear/regular glasses)
  async function init() {
    const ok = await ensureRuntime();
    if (!ok) return;
    try {
      await loadFaceAttribModelIfExists();
      if (existsSync(metaFile)) {
        const saved = JSON.parse(readFileSync(metaFile, 'utf8'));
        if (saved?.fileName) {
          const fullPath = path.join(modelsDir, saved.fileName);
          if (existsSync(fullPath)) {
            await loadModelFile(fullPath, saved.displayName, saved.classes || null);
            console.log(
              `  [PPE ONNX] Loaded: ${saved.displayName} (${activeMeta.sizeMb} MB, classes: ${Object.keys(classNames).length})`
            );
          }
        }
      }
      // If main PPE model is installed on a Linux/Windows server but FaceAttribNet isn't yet, fetch it silently in background
      if (session && !faceAttribSession) {
        ensureFaceAttribModelInBackground().catch(() => undefined);
      }
    } catch (err) {
      console.warn('[PPE ONNX] Gagal memuat model tersimpan:', err instanceof Error ? err.message : err);
    }
  }

  async function downloadModel(url, fileName, displayName, presetId = null) {
    if (downloadState.status === 'downloading') {
      throw new Error('Proses unduhan model ONNX lainnya sedang berjalan.');
    }
    const ok = await ensureRuntime();
    if (!ok) {
      throw new Error(`ONNX Runtime tidak tersedia di server: ${runtimeError}`);
    }

    const safeFile = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const finalPath = path.join(modelsDir, safeFile.endsWith('.onnx') ? safeFile : `${safeFile}.onnx`);
    const tmpPath = `${finalPath}.downloading`;

    downloadState = {
      status: 'downloading',
      presetId,
      modelName: displayName,
      percent: 0,
      downloadedMb: 0,
      totalMb: 0,
      error: null,
    };

    try {
      const resp = await fetch(url, { redirect: 'follow' });
      if (!resp.ok || !resp.body) {
        throw new Error(`Gagal mengunduh model (HTTP ${resp.status})`);
      }
      const totalBytes = Number(resp.headers.get('content-length') || 0);
      downloadState.totalMb = totalBytes > 0 ? Number((totalBytes / (1024 * 1024)).toFixed(1)) : 0;

      let downloadedBytes = 0;
      const writer = createWriteStream(tmpPath);
      const nodeStream = Readable.fromWeb(resp.body);
      nodeStream.on('data', (chunk) => {
        downloadedBytes += chunk.length;
        downloadState.downloadedMb = Number((downloadedBytes / (1024 * 1024)).toFixed(1));
        if (totalBytes > 0) {
          downloadState.percent = Math.min(99, Math.round((downloadedBytes / totalBytes) * 100));
        }
      });

      await pipeline(nodeStream, writer);
      if (existsSync(finalPath)) unlinkSync(finalPath);
      // Rename atomically
      const { renameSync } = await import('node:fs');
      renameSync(tmpPath, finalPath);

      await loadModelFile(finalPath, displayName);
      if (!faceAttribSession) {
        ensureFaceAttribModelInBackground().catch(() => undefined);
      }
      downloadState = {
        status: 'ready',
        presetId,
        modelName: displayName,
        percent: 100,
        downloadedMb: activeMeta.sizeMb,
        totalMb: activeMeta.sizeMb,
        error: null,
      };
      return activeMeta;
    } catch (err) {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      downloadState = {
        status: 'error',
        presetId,
        modelName: displayName,
        percent: 0,
        downloadedMb: 0,
        totalMb: 0,
        error: err instanceof Error ? err.message : 'Gagal mengunduh model ONNX.',
      };
      throw err;
    }
  }

  async function saveUploadedModel(buffer, rawName) {
    const ok = await ensureRuntime();
    if (!ok) {
      throw new Error(`ONNX Runtime tidak tersedia: ${runtimeError}`);
    }
    const base = path.basename(rawName || 'custom-ppe.onnx').replace(/[^a-zA-Z0-9._-]/g, '_');
    const safeFile = base.endsWith('.onnx') ? base : `${base}.onnx`;
    const finalPath = path.join(modelsDir, safeFile);
    writeFileSync(finalPath, buffer);
    return loadModelFile(finalPath, rawName || safeFile);
  }

  function removeActiveModel() {
    if (activeMeta?.fileName) {
      const fullPath = path.join(modelsDir, activeMeta.fileName);
      try {
        if (existsSync(fullPath)) unlinkSync(fullPath);
      } catch {
        // ignore
      }
    }
    try {
      if (existsSync(metaFile)) unlinkSync(metaFile);
    } catch {
      // ignore
    }
    session = null;
    activeMeta = null;
    classNames = {};
    supportedItems = [];
    hasExplicitViolationClasses = new Set();
    downloadState = {
      status: 'idle',
      presetId: null,
      modelName: null,
      percent: 0,
      downloadedMb: 0,
      totalMb: 0,
      error: null,
    };
  }

  function getStatus() {
    return {
      runtimeAvailable: Boolean(ort && jpegJs),
      runtimeError,
      modelLoaded: Boolean(session && activeMeta),
      modelName: activeMeta?.displayName || null,
      modelFile: activeMeta?.fileName || null,
      modelSizeMb: activeMeta?.sizeMb || 0,
      inputSize: activeMeta?.inputSize || `${inputW}×${inputH}`,
      faceAttribLoaded: Boolean(faceAttribSession),
      faceAttribSizeMb: faceAttribSizeMb,
      classes: classNames,
      supportedItems,
      explicitViolationItems: Array.from(hasExplicitViolationClasses),
      presets: PPE_MODEL_PRESETS,
      downloadState,
    };
  }

  /**
   * Runs the active YOLOv8 ONNX model on an arbitrary crop region of the decoded RGBA image.
   * Uses a sensitive positive threshold for `glasses` so clear safety glasses aren't filtered out early.
   */
  async function runYoloOnCrop(rgba, imgW, imgH, crop, minConf, glassesPosConf) {
    const cropX = crop.x;
    const cropY = crop.y;
    const cropW = crop.w;
    const cropH = crop.h;

    const scale = Math.min(inputW / cropW, inputH / cropH);
    const newW = Math.round(cropW * scale);
    const newH = Math.round(cropH * scale);
    const padX = Math.floor((inputW - newW) / 2);
    const padY = Math.floor((inputH - newH) / 2);

    const planeSize = inputW * inputH;
    const inputTensorData = new Float32Array(3 * planeSize);
    inputTensorData.fill(114 / 255);

    for (let y = 0; y < newH; y++) {
      const sy = Math.min(imgH - 1, cropY + Math.floor(y / scale));
      const dstRow = (y + padY) * inputW;
      const srcRow = sy * imgW;
      for (let x = 0; x < newW; x++) {
        const sx = Math.min(imgW - 1, cropX + Math.floor(x / scale));
        const sIdx = (srcRow + sx) * 4;
        const dIdx = dstRow + (x + padX);
        inputTensorData[dIdx] = rgba[sIdx] / 255;
        inputTensorData[planeSize + dIdx] = rgba[sIdx + 1] / 255;
        inputTensorData[2 * planeSize + dIdx] = rgba[sIdx + 2] / 255;
      }
    }

    const tensor = new ort.Tensor('float32', inputTensorData, [1, 3, inputH, inputW]);
    const outputs = await session.run({ [inputName]: tensor });
    const outTensor = outputs[outputName] || outputs[Object.keys(outputs)[0]];
    const data = outTensor.data;
    const dims = outTensor.dims;

    // Precompute per-class confidence thresholds (lower floor for positive `glasses` class)
    const floorConf = Math.min(minConf, glassesPosConf);
    const rawCandidates = [];

    const getClassThreshold = (classId) => {
      const rawLabel = classNames[classId];
      const mapped = mapRawLabelToPpe(rawLabel);
      if (mapped && mapped.item === 'glasses' && !mapped.isViolation) {
        return glassesPosConf;
      }
      return minConf;
    };

    if (dims.length === 3 && dims[2] === 6) {
      const numDet = dims[1];
      for (let i = 0; i < numDet; i++) {
        const off = i * 6;
        const score = data[off + 4];
        if (score < floorConf) continue;
        const classId = Math.round(data[off + 5]);
        if (score < getClassThreshold(classId)) continue;
        const x1 = cropX + (data[off] - padX) / scale;
        const y1 = cropY + (data[off + 1] - padY) / scale;
        const x2 = cropX + (data[off + 2] - padX) / scale;
        const y2 = cropY + (data[off + 3] - padY) / scale;
        if (x2 > x1 + 2 && y2 > y1 + 2) {
          rawCandidates.push({
            classId,
            score,
            bboxImg: [Math.max(0, x1), Math.max(0, y1), x2 - x1, y2 - y1],
          });
        }
      }
    } else if (dims.length === 3) {
      const channelsFirst = dims[1] < dims[2];
      const numCh = channelsFirst ? dims[1] : dims[2];
      const numBoxes = channelsFirst ? dims[2] : dims[1];
      const numClasses = numCh - 4;

      for (let i = 0; i < numBoxes; i++) {
        let bestClass = -1;
        let bestScore = floorConf;

        for (let c = 0; c < numClasses; c++) {
          const val = channelsFirst ? data[(4 + c) * numBoxes + i] : data[i * numCh + 4 + c];
          if (val > bestScore) {
            bestScore = val;
            bestClass = c;
          }
        }
        if (bestClass === -1) continue;
        if (bestScore < getClassThreshold(bestClass)) continue;

        const cx = channelsFirst ? data[0 * numBoxes + i] : data[i * numCh + 0];
        const cy = channelsFirst ? data[1 * numBoxes + i] : data[i * numCh + 1];
        const bw = channelsFirst ? data[2 * numBoxes + i] : data[i * numCh + 2];
        const bh = channelsFirst ? data[3 * numBoxes + i] : data[i * numCh + 3];

        const x1 = cropX + (cx - bw / 2 - padX) / scale;
        const y1 = cropY + (cy - bh / 2 - padY) / scale;
        const w = bw / scale;
        const h = bh / scale;

        if (w > 2 && h > 2) {
          rawCandidates.push({
            classId: bestClass,
            score: bestScore,
            bboxImg: [Math.max(0, x1), Math.max(0, y1), w, h],
          });
        }
      }
    }

    return rawCandidates;
  }

  /**
   * Batched FaceAttribNet (Qualcomm AI Hub) inference on square 128x128 face crops.
   * Detects clear safety glasses, regular eyeglasses, sunglasses, and face masks.
   */
  async function runFaceAttribBatch(rgba, imgW, imgH, crops) {
    if (!faceAttribSession || crops.length === 0) return [];
    const batch = crops.length;
    const stride = 3 * 128 * 128;
    const tensorData = new Float32Array(batch * stride);

    for (let i = 0; i < batch; i++) {
      writeFaceCropToTensor(rgba, imgW, imgH, crops[i], tensorData, i * stride);
    }

    const inputTensor = new ort.Tensor('float32', tensorData, [batch, 3, 128, 128]);
    const outputs = await faceAttribSession.run({ [faceAttribInputName]: inputTensor });
    const out = outputs[faceAttribOutputName] || outputs[Object.keys(outputs)[0]];
    const vals = out.data;

    const results = [];
    for (let i = 0; i < batch; i++) {
      const off = i * 5;
      results.push({
        crop: crops[i],
        leftEyeOpen: Number(vals[off] || 0),
        rightEyeOpen: Number(vals[off + 1] || 0),
        eyeglasses: Number(vals[off + 2] || 0),
        mask: Number(vals[off + 3] || 0),
        sunglasses: Number(vals[off + 4] || 0),
      });
    }
    return results;
  }

  /**
   * Runs YOLOv8 ONNX PPE inference (+ 2nd-stage head zoom & FaceAttribNet for clear/regular glasses)
   * on a JPEG Buffer and evaluates compliance for requested PPE items.
   */
  async function detectJpeg(jpegBuffer, { requiredItems = [], persons = [], confidence = 0.4, targetSrcW = 0, targetSrcH = 0 } = {}) {
    if ((!session && !faceAttribSession) || !ort || !jpegJs) {
      return { ok: false, engine: 'none', error: 'Model ONNX PPE belum terpasang.' };
    }
    if (busy) {
      return { ok: false, busy: true, engine: 'onnx-yolo' };
    }

    busy = true;
    const t0 = Date.now();
    try {
      const decoded = jpegJs.decode(jpegBuffer, { useTArray: true, formatAsRGBA: true });
      const imgW = decoded.width;
      const imgH = decoded.height;
      const rgba = decoded.data;

      const minConf = Math.min(0.85, Math.max(0.15, Number(confidence) || 0.4));
      // Sensitive threshold for clear safety glasses / regular eyeglasses
      const glassesPosConf = Math.max(0.16, Number((minConf * 0.45).toFixed(2)));
      const scaleToTargetX = targetSrcW > 0 ? targetSrcW / imgW : 1;
      const scaleToTargetY = targetSrcH > 0 ? targetSrcH / imgH : 1;
      const reqSet = new Set(requiredItems.filter((it) => PPE_ITEMS.includes(it)));
      const needGlasses = reqSet.has('glasses');
      const needMask = reqSet.has('mask');

      // 60x Fast-Path: If room ONLY requires glasses/mask AND FaceAttribNet is loaded AND persons are already localized,
      // skip the heavy ~1450ms full-frame YOLOv8m pass and run only the ~20ms FaceAttribNet batched classifier!
      const canUseFaceFastPath =
        Boolean(faceAttribSession) &&
        persons.length > 0 &&
        reqSet.size > 0 &&
        Array.from(reqSet).every((it) => it === 'glasses' || it === 'mask');

      // Stage 1: Full-frame YOLOv8 PPE pass (skipped on FaceAttribNet fast-path!)
      let allRawImgCandidates = [];
      if (session && !canUseFaceFastPath) {
        allRawImgCandidates = await runYoloOnCrop(
          rgba,
          imgW,
          imgH,
          { x: 0, y: 0, w: imgW, h: imgH },
          minConf,
          glassesPosConf
        );
      }

      // Convert initial candidates to target coords for NMS & anchor association
      const toTargetCand = (c) => ({
        classId: c.classId,
        score: c.score,
        bboxImg: c.bboxImg,
        bbox: [
          c.bboxImg[0] * scaleToTargetX,
          c.bboxImg[1] * scaleToTargetY,
          c.bboxImg[2] * scaleToTargetX,
          c.bboxImg[3] * scaleToTargetY,
        ],
      });

      let kept = applyClassNms(allRawImgCandidates.map(toTargetCand), 0.45);

      // Extract YOLO anchor boxes (head/helmet/eyes/mask) in image coordinates to guide Stage 2
      const buildMappedAnchors = (detList) =>
        detList
          .map((d) => {
            const rawLabel = classNames[d.classId] || `class_${d.classId}`;
            const mapped = mapRawLabelToPpe(rawLabel);
            if (!mapped) return null;
            return {
              item: mapped.item,
              isViolation: mapped.isViolation,
              score: d.score,
              bbox: d.bbox,
              imgBox: d.bboxImg,
              rawLabel,
            };
          })
          .filter(Boolean);

      let mappedAnchors = buildMappedAnchors(kept);

      // Stage 1B: Zoomed Head/Upper-Body YOLO pass as fallback when FaceAttribNet isn't loaded yet
      if (session && !faceAttribSession && needGlasses && persons.length > 0) {
        // Limit zoomed YOLO pass to top 2 largest persons needing glasses check to stay fast on CPU
        const personsNeedingZoom = persons
          .filter((p) => {
            const hasStrongGlasses = mappedAnchors.some(
              (a) =>
                a.item === 'glasses' &&
                !a.isViolation &&
                a.score >= 0.35 &&
                boxBelongsToPerson(a.bbox, p.bbox, 'glasses')
            );
            return !hasStrongGlasses;
          })
          .sort((a, b) => b.bbox[2] * b.bbox[3] - a.bbox[2] * a.bbox[3])
          .slice(0, 2);

        for (const p of personsNeedingZoom) {
          const pxImg = p.bbox[0] / scaleToTargetX;
          const pyImg = p.bbox[1] / scaleToTargetY;
          const pwImg = p.bbox[2] / scaleToTargetX;
          const phImg = p.bbox[3] / scaleToTargetY;
          const aspect = phImg / Math.max(1, pwImg);

          // Only run zoomed YOLO crop if the person's head isn't already filling most of the frame
          const headHFrac = aspect < 1.35 ? 0.68 : 0.44;
          const cropW = Math.min(imgW, Math.max(96, Math.round(pwImg * 1.25)));
          const cropH = Math.min(imgH, Math.max(96, Math.round(phImg * headHFrac)));
          if (cropW < imgW * 0.78 || cropH < imgH * 0.78) {
            const cropX = Math.max(0, Math.min(imgW - cropW, Math.round(pxImg - (cropW - pwImg) / 2)));
            const cropY = Math.max(0, Math.min(imgH - cropH, Math.round(pyImg - phImg * 0.08)));
            const zoomCands = await runYoloOnCrop(
              rgba,
              imgW,
              imgH,
              { x: cropX, y: cropY, w: cropW, h: cropH },
              minConf,
              glassesPosConf
            );
            // Keep only head-area PPE detections (glasses/mask/helmet) from the head zoom pass
            for (const zc of zoomCands) {
              const mapped = mapRawLabelToPpe(classNames[zc.classId]);
              if (mapped && (mapped.item === 'glasses' || mapped.item === 'mask' || mapped.item === 'helmet')) {
                allRawImgCandidates.push(zc);
              }
            }
          }
        }
        kept = applyClassNms(allRawImgCandidates.map(toTargetCand), 0.45);
        mappedAnchors = buildMappedAnchors(kept);
      }

      // Build initial ppeBoxes filtered to requested items
      let ppeBoxes = [];
      let nextId = 1;
      for (const det of kept) {
        const rawLabel = classNames[det.classId] || `class_${det.classId}`;
        const mapped = mapRawLabelToPpe(rawLabel);
        if (!mapped) continue;
        if (reqSet.size > 0 && !reqSet.has(mapped.item)) continue;
        ppeBoxes.push({
          id: nextId++,
          bbox: det.bbox.map((v) => Math.round(v)),
          score: Number(det.score.toFixed(3)),
          item: mapped.item,
          isViolation: mapped.isViolation,
          rawLabel,
        });
      }

      // Stage 2: Dedicated FaceAttribNet (Clear Safety Glasses + Regular Eyeglasses + Sunglasses + Mask)
      // Runs in a single fast ~15-25ms batched pass for all detected persons!
      const faceGlassesByPersonIdx = new Map();
      const faceMaskByPersonIdx = new Map();
      const faceGlassesThreshold = Math.min(0.55, Math.max(0.32, Number((minConf - 0.04).toFixed(2))));
      const faceMaskThreshold = Math.min(0.65, Math.max(0.45, minConf));

      if (faceAttribSession && (needGlasses || needMask) && persons.length > 0) {
        const allCrops = [];
        const cropOwnerIdx = [];

        persons.forEach((person, pIdx) => {
          const personImgBox = [
            person.bbox[0] / scaleToTargetX,
            person.bbox[1] / scaleToTargetY,
            person.bbox[2] / scaleToTargetX,
            person.bbox[3] / scaleToTargetY,
          ];
          const personAnchors = mappedAnchors.filter((a) =>
            boxBelongsToPerson(a.bbox, person.bbox, a.item)
          );
          const candidateCrops = buildCandidateFaceCrops(personImgBox, imgW, imgH, personAnchors);
          for (const crop of candidateCrops) {
            allCrops.push(crop);
            cropOwnerIdx.push(pIdx);
          }
        });

        if (allCrops.length > 0) {
          const faceResults = await runFaceAttribBatch(rgba, imgW, imgH, allCrops);
          for (let i = 0; i < faceResults.length; i++) {
            const res = faceResults[i];
            const pIdx = cropOwnerIdx[i];

            if (needGlasses) {
              const gScore = Math.max(res.eyeglasses, res.sunglasses);
              const prev = faceGlassesByPersonIdx.get(pIdx);
              if (!prev || gScore > prev.score) {
                faceGlassesByPersonIdx.set(pIdx, {
                  score: gScore,
                  eyeglasses: res.eyeglasses,
                  sunglasses: res.sunglasses,
                  crop: res.crop,
                });
              }
            }

            if (needMask) {
              const prevM = faceMaskByPersonIdx.get(pIdx);
              if (!prevM || res.mask > prevM.score) {
                faceMaskByPersonIdx.set(pIdx, {
                  score: res.mask,
                  crop: res.crop,
                });
              }
            }
          }
        }

        // Inject positive FaceAttribNet glasses boxes and suppress conflicting false NO-Goggles boxes
        persons.forEach((person, pIdx) => {
          const gRes = faceGlassesByPersonIdx.get(pIdx);
          if (gRes && gRes.score >= faceGlassesThreshold) {
            // Remove conflicting false NO-Goggles on this person (happens on clear safety glasses!)
            ppeBoxes = ppeBoxes.filter(
              (b) =>
                !(
                  b.item === 'glasses' &&
                  b.isViolation &&
                  boxBelongsToPerson(b.bbox, person.bbox, 'glasses')
                )
            );
            // Add a clean positive glasses box right across the eye band if YOLO didn't draw one
            const hasPosBox = ppeBoxes.some(
              (b) =>
                b.item === 'glasses' &&
                !b.isViolation &&
                boxBelongsToPerson(b.bbox, person.bbox, 'glasses')
            );
            if (!hasPosBox) {
              const c = gRes.crop;
              const eyeX = (c.x + c.size * 0.14) * scaleToTargetX;
              const eyeY = (c.y + c.size * 0.28) * scaleToTargetY;
              const eyeW = c.size * 0.72 * scaleToTargetX;
              const eyeH = c.size * 0.28 * scaleToTargetY;
              ppeBoxes.push({
                id: nextId++,
                bbox: [Math.round(eyeX), Math.round(eyeY), Math.round(eyeW), Math.round(eyeH)],
                score: Number(gRes.score.toFixed(3)),
                item: 'glasses',
                isViolation: false,
                rawLabel:
                  gRes.sunglasses > gRes.eyeglasses
                    ? 'Kacamata Gelap / Safety'
                    : 'Kacamata / Safety Bening',
              });
            }
          }

          const mRes = faceMaskByPersonIdx.get(pIdx);
          if (mRes && mRes.score >= faceMaskThreshold) {
            ppeBoxes = ppeBoxes.filter(
              (b) =>
                !(
                  b.item === 'mask' &&
                  b.isViolation &&
                  boxBelongsToPerson(b.bbox, person.bbox, 'mask')
                )
            );
            const hasPosMask = ppeBoxes.some(
              (b) =>
                b.item === 'mask' &&
                !b.isViolation &&
                boxBelongsToPerson(b.bbox, person.bbox, 'mask')
            );
            if (!hasPosMask) {
              const c = mRes.crop;
              ppeBoxes.push({
                id: nextId++,
                bbox: [
                  Math.round((c.x + c.size * 0.2) * scaleToTargetX),
                  Math.round((c.y + c.size * 0.52) * scaleToTargetY),
                  Math.round(c.size * 0.6 * scaleToTargetX),
                  Math.round(c.size * 0.36 * scaleToTargetY),
                ],
                score: Number(mRes.score.toFixed(3)),
                item: 'mask',
                isViolation: false,
                rawLabel: 'Masker (FaceAI)',
              });
            }
          }
        });
      }

      // Associate PPE boxes with each COCO-SSD person box using score-aware arbitration
      const missingSummary = {};
      let totalViolations = 0;

      const annotatedPersons = persons.map((person, pIdx) => {
        const wearing = new Set();
        const missing = new Set();

        for (const reqItem of reqSet) {
          const itemSupported = supportedItems.includes(reqItem);
          if (!itemSupported) continue;

          let bestPosScore = 0;
          let bestNegScore = 0;
          for (const b of ppeBoxes) {
            if (b.item !== reqItem) continue;
            if (!boxBelongsToPerson(b.bbox, person.bbox, reqItem)) continue;
            if (!b.isViolation && b.score > bestPosScore) bestPosScore = b.score;
            if (b.isViolation && b.score > bestNegScore) bestNegScore = b.score;
          }

          if (reqItem === 'glasses') {
            const faceG = faceGlassesByPersonIdx.get(pIdx);
            const faceConfirmed = Boolean(faceG && faceG.score >= faceGlassesThreshold);
            // Clear safety glasses & regular eyeglasses let bare eyes show through, so favor positive detection
            if (
              faceConfirmed ||
              (bestPosScore > 0 &&
                (bestNegScore === 0 || bestPosScore >= bestNegScore * 0.65 || bestPosScore >= 0.3))
            ) {
              wearing.add('glasses');
            } else if (bestNegScore > 0 || person.bbox[3] >= 55) {
              missing.add('glasses');
            }
          } else if (bestPosScore > 0 && bestPosScore >= bestNegScore) {
            wearing.add(reqItem);
          } else if (bestNegScore > 0) {
            missing.add(reqItem);
          } else if (!hasExplicitViolationClasses.has(reqItem)) {
            missing.add(reqItem);
          } else if (person.bbox[3] >= 55) {
            missing.add(reqItem);
          }
        }

        const missingArr = Array.from(missing);
        const wearingArr = Array.from(wearing);
        if (missingArr.length > 0) {
          totalViolations += 1;
          for (const it of missingArr) {
            missingSummary[it] = (missingSummary[it] || 0) + 1;
          }
        }

        return {
          ...person,
          ppeWearing: wearingArr,
          ppeMissing: missingArr,
          ...(reqSet.has('helmet') && supportedItems.includes('helmet')
            ? {
                helmetStatus: wearing.has('helmet')
                  ? 'wearing'
                  : missing.has('helmet')
                  ? 'missing'
                  : person.helmetStatus,
              }
            : {}),
        };
      });

      // Also catch standalone violation boxes even if COCO-SSD missed the full person box
      if (annotatedPersons.length === 0) {
        const standaloneViolations = ppeBoxes.filter((b) => b.isViolation);
        for (const v of standaloneViolations) {
          missingSummary[v.item] = (missingSummary[v.item] || 0) + 1;
          totalViolations += 1;
        }
      }

      return {
        ok: true,
        engine: 'onnx-yolo',
        inferenceMs: Date.now() - t0,
        ppeBoxes,
        persons: annotatedPersons,
        missingSummary,
        totalViolations,
        supportedItems,
      };
    } catch (err) {
      return {
        ok: false,
        engine: 'onnx-yolo',
        error: err instanceof Error ? err.message : 'Gagal menjalankan inferensi ONNX PPE.',
      };
    } finally {
      busy = false;
    }
  }

  return {
    init,
    getStatus,
    downloadModel,
    saveUploadedModel,
    removeActiveModel,
    detectJpeg,
  };
}
