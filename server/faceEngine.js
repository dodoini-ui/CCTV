import { randomBytes } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { cpus } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ONNX_INTRA_THREADS = Math.max(1, Math.min(4, Math.floor(cpus().length / 2) || 2));

export const ULTRAFACE_MODEL_URL =
  'https://github.com/Linzaer/Ultra-Light-Fast-Generic-Face-Detector-1MB/raw/master/models/onnx/version-RFB-320.onnx';
export const ULTRAFACE_FILE_NAME = 'ultraface_rfb_320.onnx';

export const ARCFACE_MODEL_URL =
  'https://huggingface.co/immich-app/buffalo_s/resolve/main/recognition/model.onnx';
export const ARCFACE_FILE_NAME = 'face_recognition.onnx';

function l2Normalize(vec) {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i];
  const norm = Math.sqrt(sumSq);
  if (norm < 1e-8) return vec;
  const out = new Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / norm;
  return out;
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) {
    return 0;
  }
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

function computeIoU(a, b) {
  const ix1 = Math.max(a.x, b.x);
  const iy1 = Math.max(a.y, b.y);
  const ix2 = Math.min(a.x + a.w, b.x + b.w);
  const iy2 = Math.min(a.y + a.h, b.y + b.h);
  const iw = Math.max(0, ix2 - ix1);
  const ih = Math.max(0, iy2 - iy1);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function applyBoxNms(boxes, iouThresh = 0.35) {
  const sorted = [...boxes].sort((a, b) => b.score - a.score);
  const kept = [];
  for (const cand of sorted) {
    let dup = false;
    for (const k of kept) {
      if (computeIoU(k, cand) > iouThresh) {
        dup = true;
        break;
      }
    }
    if (!dup) kept.push(cand);
  }
  return kept;
}

/**
 * Bilinear resize of a crop region from RGBA buffer into a target width x height RGBA buffer.
 */
function cropAndResizeRgba(rgba, imgW, imgH, crop, dstW, dstH) {
  const out = new Uint8Array(dstW * dstH * 4);
  const scaleX = crop.w / dstW;
  const scaleY = crop.h / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = crop.y + (y + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.min(imgH - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(imgH - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));
    const fy0 = 1 - fy;
    const row0 = y0 * imgW;
    const row1 = y1 * imgW;

    for (let x = 0; x < dstW; x++) {
      const sx = crop.x + (x + 0.5) * scaleX - 0.5;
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

      const dIdx = (y * dstW + x) * 4;
      out[dIdx] = Math.round(rgba[i00] * w00 + rgba[i10] * w10 + rgba[i01] * w01 + rgba[i11] * w11);
      out[dIdx + 1] = Math.round(
        rgba[i00 + 1] * w00 + rgba[i10 + 1] * w10 + rgba[i01 + 1] * w01 + rgba[i11 + 1] * w11
      );
      out[dIdx + 2] = Math.round(
        rgba[i00 + 2] * w00 + rgba[i10 + 2] * w10 + rgba[i01 + 2] * w01 + rgba[i11 + 2] * w11
      );
      out[dIdx + 3] = 255;
    }
  }
  return out;
}

/**
 * Expand a tight detected face rectangle into a clean square crop suitable for ArcFace 112x112.
 */
function expandFaceToSquareCrop(faceBox, imgW, imgH, padRatio = 0.16) {
  const cx = faceBox.x + faceBox.w / 2;
  const cy = faceBox.y + faceBox.h / 2;
  const side = Math.max(faceBox.w, faceBox.h) * (1 + padRatio * 2);
  const clampedSide = Math.max(24, Math.min(side, imgW, imgH));
  const x = Math.max(0, Math.min(imgW - clampedSide, cx - clampedSide / 2));
  const y = Math.max(0, Math.min(imgH - clampedSide, cy - clampedSide / 2));
  return { x, y, w: clampedSide, h: clampedSide };
}

/**
 * Built-in zero-download face descriptor fallback (illumination-normalized HOG + Spatial).
 */
function computeBuiltinFaceEmbedding(rgba64) {
  const W = 64;
  const H = 64;
  const gray = new Float32Array(W * H);
  const cb = new Float32Array(W * H);
  const cr = new Float32Array(W * H);

  let meanG = 0;
  for (let i = 0; i < W * H; i++) {
    const r = rgba64[i * 4];
    const g = rgba64[i * 4 + 1];
    const b = rgba64[i * 4 + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = y;
    cb[i] = -0.1687 * r - 0.3313 * g + 0.5 * b;
    cr[i] = 0.5 * r - 0.4187 * g - 0.0813 * b;
    meanG += y;
  }
  meanG /= W * H;
  let varG = 0;
  for (let i = 0; i < W * H; i++) {
    const d = gray[i] - meanG;
    varG += d * d;
  }
  const stdG = Math.sqrt(varG / (W * H)) || 1;
  for (let i = 0; i < W * H; i++) {
    gray[i] = (gray[i] - meanG) / stdG;
  }

  const features = [];
  const hogCells = 4;
  const cellSize = W / hogCells;
  for (let cy = 0; cy < hogCells; cy++) {
    for (let cx = 0; cx < hogCells; cx++) {
      const bins = new Float32Array(8);
      const yStart = Math.max(1, cy * cellSize);
      const yEnd = Math.min(H - 1, (cy + 1) * cellSize);
      const xStart = Math.max(1, cx * cellSize);
      const xEnd = Math.min(W - 1, (cx + 1) * cellSize);
      for (let y = yStart; y < yEnd; y++) {
        for (let x = xStart; x < xEnd; x++) {
          const gx = gray[y * W + (x + 1)] - gray[y * W + (x - 1)];
          const gy = gray[(y + 1) * W + x] - gray[(y - 1) * W + x];
          const mag = Math.sqrt(gx * gx + gy * gy);
          let ang = Math.atan2(gy, gx);
          if (ang < 0) ang += Math.PI;
          const bin = Math.min(7, Math.floor((ang / Math.PI) * 8));
          bins[bin] += mag;
        }
      }
      let norm = 0;
      for (let b = 0; b < 8; b++) norm += bins[b] * bins[b];
      norm = Math.sqrt(norm) + 1e-6;
      for (let b = 0; b < 8; b++) features.push((bins[b] / norm) * 1.15);
    }
  }

  for (let cy = 0; cy < 4; cy++) {
    for (let cx = 0; cx < 4; cx++) {
      let sY = 0;
      let sY2 = 0;
      let sCb = 0;
      let sCr = 0;
      const n = cellSize * cellSize;
      for (let y = cy * cellSize; y < (cy + 1) * cellSize; y++) {
        for (let x = cx * cellSize; x < (cx + 1) * cellSize; x++) {
          const idx = y * W + x;
          sY += gray[idx];
          sY2 += gray[idx] * gray[idx];
          sCb += cb[idx];
          sCr += cr[idx];
        }
      }
      const mY = sY / n;
      const stdCell = Math.sqrt(Math.max(0, sY2 / n - mY * mY));
      features.push(mY * 0.65, stdCell * 0.55, (sCb / n) / 64, (sCr / n) / 64);
    }
  }

  const block = 8;
  for (let by = 0; by < 8; by++) {
    for (let bx = 0; bx < 8; bx++) {
      let sum = 0;
      for (let y = by * block; y < (by + 1) * block; y++) {
        for (let x = bx * block; x < (bx + 1) * block; x++) {
          sum += gray[y * W + x];
        }
      }
      features.push((sum / (block * block)) * 0.75);
    }
  }

  return l2Normalize(features);
}

function buildFaceCropFromPersonBox(personBox, imgW, imgH) {
  const [px, py, pw, ph] = personBox;
  const aspect = ph / Math.max(1, pw);
  const cx = px + pw * 0.5;
  let size;
  let topY;

  if (aspect < 1.35) {
    size = Math.min(pw * 0.62, ph * 0.58);
    topY = py + ph * 0.05;
  } else {
    size = Math.max(pw * 0.55, ph * 0.22);
    topY = py + ph * 0.01;
  }

  size = Math.max(28, Math.min(size, imgW, imgH));
  const x = Math.max(0, Math.min(imgW - size, cx - size / 2));
  const y = Math.max(0, Math.min(imgH - size, topY));
  return { x, y, w: size, h: size };
}

function buildDefaultPortraitCrop(imgW, imgH) {
  const side = Math.min(imgW, imgH);
  const cropSide = Math.max(32, Math.round(side * 0.85));
  const x = Math.max(0, Math.round((imgW - cropSide) / 2));
  const y = Math.max(0, Math.round((imgH - cropSide) * 0.35));
  return {
    x,
    y,
    w: Math.min(cropSide, imgW - x),
    h: Math.min(cropSide, imgH - y),
  };
}

async function downloadFileTo(url, destPath) {
  const tmpPath = `${destPath}.downloading`;
  try {
    const resp = await fetch(url, { redirect: 'follow' });
    if (!resp.ok || !resp.body) {
      throw new Error(`HTTP ${resp.status} saat mengunduh ${path.basename(destPath)}`);
    }
    const writer = createWriteStream(tmpPath);
    const nodeStream = Readable.fromWeb(resp.body);
    await pipeline(nodeStream, writer);
    if (existsSync(destPath)) unlinkSync(destPath);
    renameSync(tmpPath, destPath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    throw err;
  }
}

export function createFaceEngine(dataDir) {
  const facesDir = path.join(dataDir, 'faces');
  const registryFile = path.join(facesDir, 'registry.json');
  const detectorFile = path.join(facesDir, ULTRAFACE_FILE_NAME);
  const modelFile = path.join(facesDir, ARCFACE_FILE_NAME);
  const modelMetaFile = path.join(facesDir, 'face_model_meta.json');
  mkdirSync(facesDir, { recursive: true });

  let ort = null;
  let jpegJs = null;

  // 1. UltraFace-RFB-320 ONNX Face Detector (320x240)
  let detectorSession = null;
  let detectorInputName = 'input';
  let detectorScoresName = 'scores';
  let detectorBoxesName = 'boxes';
  let detectorSizeMb = 0;

  // 2. ArcFace / MobileFaceNet ONNX Face Recognizer (112x112 -> 512-dim)
  let onnxSession = null;
  let onnxInputName = 'input.1';
  let onnxOutputName = 'output';
  let onnxInputSize = 112;
  let onnxMeta = null;

  let downloadState = {
    status: 'idle', // 'idle' | 'downloading' | 'ready' | 'error'
    step: '',
    error: null,
  };

  let persons = loadRegistry();

  function loadRegistry() {
    try {
      if (existsSync(registryFile)) {
        const parsed = JSON.parse(readFileSync(registryFile, 'utf8'));
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  }

  function saveRegistry() {
    mkdirSync(facesDir, { recursive: true });
    writeFileSync(registryFile, JSON.stringify(persons, null, 2), 'utf8');
  }

  async function ensureRuntime() {
    if (jpegJs && ort) return true;
    try {
      const jpegMod = await import('jpeg-js');
      jpegJs = jpegMod.default || jpegMod;
    } catch {
      return false;
    }
    try {
      const ortMod = await import('onnxruntime-node');
      ort = ortMod.default || ortMod;
    } catch {
      ort = null;
    }
    return Boolean(jpegJs);
  }

  async function loadDetectorIfPresent() {
    await ensureRuntime();
    if (!ort || !existsSync(detectorFile)) return false;
    try {
      const s = await ort.InferenceSession.create(detectorFile, {
        executionProviders: ['cpu'],
        graphOptimizationLevel: 'all',
        intraOpNumThreads: ONNX_INTRA_THREADS,
        interOpNumThreads: 1,
      });
      detectorSession = s;
      detectorInputName = s.inputNames?.[0] || 'input';
      detectorScoresName =
        s.outputNames?.find((n) => n.toLowerCase().includes('score')) || s.outputNames?.[0] || 'scores';
      detectorBoxesName =
        s.outputNames?.find((n) => n.toLowerCase().includes('box')) || s.outputNames?.[1] || 'boxes';
      const st = statSync(detectorFile);
      detectorSizeMb = Number((st.size / (1024 * 1024)).toFixed(1));
      console.log(`  [FaceDet ONNX] Loaded: UltraFace-RFB-320 (${detectorSizeMb} MB)`);
      return true;
    } catch (err) {
      console.warn('[FaceDet ONNX] Failed to load:', err instanceof Error ? err.message : err);
      detectorSession = null;
      return false;
    }
  }

  async function loadOnnxModelIfPresent() {
    await ensureRuntime();
    if (!ort || !existsSync(modelFile)) return false;
    try {
      const s = await ort.InferenceSession.create(modelFile, {
        executionProviders: ['cpu'],
        graphOptimizationLevel: 'all',
        intraOpNumThreads: ONNX_INTRA_THREADS,
        interOpNumThreads: 1,
      });
      onnxSession = s;
      onnxInputName = s.inputNames?.[0] || 'input.1';
      onnxOutputName = s.outputNames?.[0] || 'output';
      const meta = existsSync(modelMetaFile)
        ? JSON.parse(readFileSync(modelMetaFile, 'utf8'))
        : {};
      const st = statSync(modelFile);
      onnxMeta = {
        name: meta.name || 'InsightFace Buffalo_S (MobileFaceNet ArcFace)',
        sizeMb: Number((st.size / (1024 * 1024)).toFixed(1)),
        inputSize: Number(meta.inputSize) || 112,
        loadedAt: Date.now(),
      };
      onnxInputSize = onnxMeta.inputSize;
      console.log(`  [FaceRec ONNX] Loaded: ${onnxMeta.name} (${onnxMeta.sizeMb} MB)`);
      return true;
    } catch (err) {
      console.warn('[FaceRec ONNX] Failed to load model:', err instanceof Error ? err.message : err);
      onnxSession = null;
      onnxMeta = null;
      return false;
    }
  }

  function decodeImageBuffer(buf) {
    if (!jpegJs) throw new Error('jpeg-js runtime belum siap.');
    const decoded = jpegJs.decode(buf, { useTArray: true, formatAsRGBA: true });
    if (!decoded || !decoded.width || !decoded.height) {
      throw new Error('Gagal mendekode gambar JPEG.');
    }
    return decoded;
  }

  function encodeRgbaToDataUrl(rgba, width, height, quality = 84) {
    const encoded = jpegJs.encode({ data: rgba, width, height }, quality);
    return `data:image/jpeg;base64,${Buffer.from(encoded.data).toString('base64')}`;
  }

  /**
   * Run UltraFace-RFB-320 on a region of the RGBA image to find exact face bounding boxes.
   * Returns array of { x, y, w, h, score } in full image coordinates.
   */
  async function detectFacesInRegion(rgba, imgW, imgH, region, scoreThreshold = 0.62) {
    if (!detectorSession || !ort) return [];
    const detW = 320;
    const detH = 240;
    const resized = cropAndResizeRgba(rgba, imgW, imgH, region, detW, detH);
    const plane = detW * detH;
    const input = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) {
      input[i] = (resized[i * 4] - 127.0) / 128.0;
      input[i + plane] = (resized[i * 4 + 1] - 127.0) / 128.0;
      input[i + 2 * plane] = (resized[i * 4 + 2] - 127.0) / 128.0;
    }

    const tensor = new ort.Tensor('float32', input, [1, 3, detH, detW]);
    const outputs = await detectorSession.run({ [detectorInputName]: tensor });
    const scoresTensor = outputs[detectorScoresName];
    const boxesTensor = outputs[detectorBoxesName];
    if (!scoresTensor || !boxesTensor) return [];

    const scores = scoresTensor.data;
    const boxes = boxesTensor.data;
    const numBoxes = Math.floor(boxes.length / 4);
    const candidates = [];

    for (let i = 0; i < numBoxes; i++) {
      const faceScore = scores[i * 2 + 1];
      if (faceScore < scoreThreshold) continue;
      const x1 = Math.max(0, Math.min(1, boxes[i * 4]));
      const y1 = Math.max(0, Math.min(1, boxes[i * 4 + 1]));
      const x2 = Math.max(0, Math.min(1, boxes[i * 4 + 2]));
      const y2 = Math.max(0, Math.min(1, boxes[i * 4 + 3]));
      const bw = (x2 - x1) * region.w;
      const bh = (y2 - y1) * region.h;
      if (bw < 18 || bh < 18) continue;
      candidates.push({
        x: region.x + x1 * region.w,
        y: region.y + y1 * region.h,
        w: bw,
        h: bh,
        score: faceScore,
      });
    }

    return applyBoxNms(candidates, 0.35);
  }

  async function computeEmbeddingForCrop(rgba, imgW, imgH, crop) {
    if (onnxSession && ort) {
      try {
        const size = onnxInputSize;
        const resized = cropAndResizeRgba(rgba, imgW, imgH, crop, size, size);
        const plane = size * size;
        const input = new Float32Array(3 * plane);
        for (let i = 0; i < plane; i++) {
          input[i] = (resized[i * 4] - 127.5) / 127.5;
          input[i + plane] = (resized[i * 4 + 1] - 127.5) / 127.5;
          input[i + 2 * plane] = (resized[i * 4 + 2] - 127.5) / 127.5;
        }
        const tensor = new ort.Tensor('float32', input, [1, 3, size, size]);
        const outputs = await onnxSession.run({ [onnxInputName]: tensor });
        const outTensor = outputs[onnxOutputName] || Object.values(outputs)[0];
        if (outTensor && outTensor.data && outTensor.data.length >= 64) {
          return {
            engine: 'onnx',
            embedding: l2Normalize(Array.from(outTensor.data)),
          };
        }
      } catch (err) {
        console.warn('[FaceRec ONNX] Inference fallback:', err instanceof Error ? err.message : err);
      }
    }

    const rgba64 = cropAndResizeRgba(rgba, imgW, imgH, crop, 64, 64);
    return {
      engine: 'builtin-hog',
      embedding: computeBuiltinFaceEmbedding(rgba64),
    };
  }

  /**
   * Automatically re-embed any registered samples that were encoded with the older builtin-hog
   * once ArcFace ONNX becomes active!
   */
  async function reembedLegacySamplesIfNeeded() {
    if (!onnxSession || !jpegJs) return 0;
    let updated = 0;
    for (const p of persons) {
      if (!Array.isArray(p.samples)) continue;
      for (const s of p.samples) {
        if (s.engine === 'onnx' && Array.isArray(s.embedding) && s.embedding.length >= 128) continue;
        if (!s.thumbnailDataUrl || typeof s.thumbnailDataUrl !== 'string') continue;
        try {
          const clean = s.thumbnailDataUrl.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
          const buf = Buffer.from(clean, 'base64');
          const decoded = decodeImageBuffer(buf);
          let crop = { x: 0, y: 0, w: decoded.width, h: decoded.height };
          if (detectorSession) {
            const faces = await detectFacesInRegion(
              decoded.data,
              decoded.width,
              decoded.height,
              crop,
              0.5
            );
            if (faces.length > 0) {
              crop = expandFaceToSquareCrop(faces[0], decoded.width, decoded.height, 0.14);
            }
          }
          const { engine, embedding } = await computeEmbeddingForCrop(
            decoded.data,
            decoded.width,
            decoded.height,
            crop
          );
          if (engine === 'onnx') {
            s.engine = 'onnx';
            s.embedding = embedding;
            updated += 1;
          }
        } catch {
          // keep existing sample if decode fails
        }
      }
    }
    if (updated > 0) {
      saveRegistry();
      console.log(`  [FaceRec ONNX] Upgraded ${updated} existing face samples to ArcFace 512-dim`);
    }
    return updated;
  }

  async function downloadDefaultModels() {
    if (downloadState.status === 'downloading') return getStatus();
    await ensureRuntime();
    if (!ort) {
      downloadState = {
        status: 'error',
        step: '',
        error: 'onnxruntime-node tidak tersedia di server.',
      };
      return getStatus();
    }

    downloadState = { status: 'downloading', step: 'Mengunduh UltraFace-RFB-320 (1.3 MB)...', error: null };
    try {
      if (!existsSync(detectorFile)) {
        await downloadFileTo(ULTRAFACE_MODEL_URL, detectorFile);
      }
      await loadDetectorIfPresent();

      downloadState = {
        status: 'downloading',
        step: 'Mengunduh InsightFace MobileFaceNet ArcFace (13.6 MB)...',
        error: null,
      };
      if (!existsSync(modelFile)) {
        await downloadFileTo(ARCFACE_MODEL_URL, modelFile);
        writeFileSync(
          modelMetaFile,
          JSON.stringify(
            {
              name: 'InsightFace Buffalo_S (MobileFaceNet ArcFace)',
              inputSize: 112,
              uploadedAt: Date.now(),
            },
            null,
            2
          ),
          'utf8'
        );
      }
      await loadOnnxModelIfPresent();
      await reembedLegacySamplesIfNeeded();

      downloadState = { status: 'ready', step: 'UltraFace + ArcFace aktif', error: null };
    } catch (err) {
      downloadState = {
        status: 'error',
        step: '',
        error: err instanceof Error ? err.message : 'Gagal mengunduh model AI wajah.',
      };
      console.warn('[FaceRec] Auto-download skipped/failed:', downloadState.error);
    }
    return getStatus();
  }

  async function init() {
    await ensureRuntime();
    const hasDet = await loadDetectorIfPresent();
    const hasRec = await loadOnnxModelIfPresent();
    if (hasRec) {
      await reembedLegacySamplesIfNeeded();
    }
    // Auto-download UltraFace + ArcFace in the background on first boot (just like FaceAttribNet)
    if (ort && (!hasDet || !hasRec)) {
      downloadDefaultModels().catch(() => undefined);
    }
  }

  function sanitizePerson(p) {
    return {
      id: p.id,
      name: p.name,
      department: p.department || '',
      notes: p.notes || '',
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      sampleCount: Array.isArray(p.samples) ? p.samples.length : 0,
      samples: (p.samples || []).map((s) => ({
        id: s.id,
        thumbnailDataUrl: s.thumbnailDataUrl,
        source: s.source || 'upload',
        engine: s.engine || 'builtin-hog',
        createdAt: s.createdAt,
      })),
    };
  }

  function getStatus() {
    const totalSamples = persons.reduce((acc, p) => acc + (p.samples?.length || 0), 0);
    return {
      engine: onnxSession ? 'onnx' : 'builtin-hog',
      detectorLoaded: Boolean(detectorSession),
      detectorName: detectorSession ? `UltraFace-RFB-320 (${detectorSizeMb} MB)` : null,
      onnxModelLoaded: Boolean(onnxSession),
      onnxMeta,
      downloadState,
      registeredCount: persons.length,
      totalSamples,
      // InsightFace ArcFace standard cosine similarity threshold is ~0.42-0.46
      defaultThreshold: onnxSession ? 0.44 : 0.78,
    };
  }

  function listPersons() {
    return persons
      .slice()
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
      .map(sanitizePerson);
  }

  async function extractSampleFromJpeg(jpegBuffer, options = {}) {
    await ensureRuntime();
    const decoded = decodeImageBuffer(jpegBuffer);
    const { data: rgba, width: imgW, height: imgH } = decoded;

    let searchRegion = { x: 0, y: 0, w: imgW, h: imgH };
    let fallbackCrop = buildDefaultPortraitCrop(imgW, imgH);

    if (
      options.cropBox &&
      Array.isArray(options.cropBox) &&
      options.cropBox.length === 4 &&
      options.cropBox[2] > 10 &&
      options.cropBox[3] > 10
    ) {
      const [bx, by, bw, bh] = options.cropBox;
      const sx = options.srcW > 0 ? imgW / options.srcW : 1;
      const sy = options.srcH > 0 ? imgH / options.srcH : 1;
      const imgBox = [bx * sx, by * sy, bw * sx, bh * sy];
      if (options.isPersonBox) {
        // Search upper 65% of the selected person box with UltraFace
        searchRegion = {
          x: Math.max(0, imgBox[0] - imgBox[2] * 0.12),
          y: Math.max(0, imgBox[1] - imgBox[3] * 0.08),
          w: Math.min(imgW, imgBox[2] * 1.24),
          h: Math.min(imgH, imgBox[3] * 0.7),
        };
        searchRegion.w = Math.min(searchRegion.w, imgW - searchRegion.x);
        searchRegion.h = Math.min(searchRegion.h, imgH - searchRegion.y);
        fallbackCrop = buildFaceCropFromPersonBox(imgBox, imgW, imgH);
      } else {
        searchRegion = {
          x: Math.max(0, Math.min(imgW - 16, imgBox[0])),
          y: Math.max(0, Math.min(imgH - 16, imgBox[1])),
          w: Math.max(16, Math.min(imgW - Math.max(0, imgBox[0]), imgBox[2])),
          h: Math.max(16, Math.min(imgH - Math.max(0, imgBox[1]), imgBox[3])),
        };
        fallbackCrop = searchRegion;
      }
    }

    // Use UltraFace-RFB-320 to snap tightly to the actual face when available!
    let finalCrop = fallbackCrop;
    let faceDetectedByOnnx = false;
    if (detectorSession && searchRegion.w >= 24 && searchRegion.h >= 24) {
      const detected = await detectFacesInRegion(rgba, imgW, imgH, searchRegion, 0.55);
      if (detected.length > 0) {
        // Pick largest / highest-confidence face in region
        detected.sort((a, b) => b.w * b.h * b.score - a.w * a.h * a.score);
        finalCrop = expandFaceToSquareCrop(detected[0], imgW, imgH, 0.16);
        faceDetectedByOnnx = true;
      }
    }

    const thumbRgba = cropAndResizeRgba(rgba, imgW, imgH, finalCrop, 160, 160);
    const thumbnailDataUrl = encodeRgbaToDataUrl(thumbRgba, 160, 160, 86);
    const { engine, embedding } = await computeEmbeddingForCrop(rgba, imgW, imgH, finalCrop);

    return {
      id: `smp-${Date.now()}-${randomBytes(3).toString('hex')}`,
      thumbnailDataUrl,
      embedding,
      engine,
      faceDetectedByOnnx,
      source: options.source || 'upload',
      createdAt: Date.now(),
    };
  }

  async function registerPerson({
    name,
    department = '',
    notes = '',
    jpegBuffer,
    cropBox,
    srcW,
    srcH,
    isPersonBox,
    source = 'upload',
  }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Nama orang wajib diisi.');
    if (!jpegBuffer || jpegBuffer.length < 64) {
      throw new Error('Foto wajah belum tersedia.');
    }

    const sample = await extractSampleFromJpeg(jpegBuffer, {
      cropBox,
      srcW,
      srcH,
      isPersonBox,
      source,
    });

    const now = Date.now();
    const person = {
      id: `face-${now}-${randomBytes(3).toString('hex')}`,
      name: cleanName,
      department: String(department || '').trim(),
      notes: String(notes || '').trim(),
      createdAt: now,
      updatedAt: now,
      samples: [sample],
    };

    persons.push(person);
    saveRegistry();
    return sanitizePerson(person);
  }

  async function addSampleToPerson(
    personId,
    { jpegBuffer, cropBox, srcW, srcH, isPersonBox, source = 'upload' }
  ) {
    const target = persons.find((p) => p.id === personId);
    if (!target) throw new Error('Data orang tidak ditemukan.');
    const sample = await extractSampleFromJpeg(jpegBuffer, {
      cropBox,
      srcW,
      srcH,
      isPersonBox,
      source,
    });
    if (!Array.isArray(target.samples)) target.samples = [];
    target.samples.push(sample);
    target.updatedAt = Date.now();
    saveRegistry();
    return sanitizePerson(target);
  }

  function updatePerson(personId, { name, department, notes }) {
    const target = persons.find((p) => p.id === personId);
    if (!target) throw new Error('Data orang tidak ditemukan.');
    if (typeof name === 'string' && name.trim()) target.name = name.trim();
    if (typeof department === 'string') target.department = department.trim();
    if (typeof notes === 'string') target.notes = notes.trim();
    target.updatedAt = Date.now();
    saveRegistry();
    return sanitizePerson(target);
  }

  function deleteSample(personId, sampleId) {
    const target = persons.find((p) => p.id === personId);
    if (!target) throw new Error('Data orang tidak ditemukan.');
    target.samples = (target.samples || []).filter((s) => s.id !== sampleId);
    target.updatedAt = Date.now();
    saveRegistry();
    return sanitizePerson(target);
  }

  function deletePerson(personId) {
    const idx = persons.findIndex((p) => p.id === personId);
    if (idx === -1) return false;
    persons.splice(idx, 1);
    saveRegistry();
    return true;
  }

  /**
   * Match embedding against all registered persons using combined max-sample & centroid similarity.
   */
  function matchEmbedding(embedding, engine, threshold) {
    let bestPerson = null;
    let bestScore = 0;

    for (const p of persons) {
      if (!Array.isArray(p.samples) || p.samples.length === 0) continue;
      const validSamples = p.samples.filter(
        (s) =>
          Array.isArray(s.embedding) &&
          s.embedding.length === embedding.length &&
          (s.engine || 'builtin-hog') === engine
      );
      if (validSamples.length === 0) continue;

      let maxSim = 0;
      const centroid = new Array(embedding.length).fill(0);
      for (const s of validSamples) {
        const sim = cosineSimilarity(embedding, s.embedding);
        if (sim > maxSim) maxSim = sim;
        for (let i = 0; i < embedding.length; i++) centroid[i] += s.embedding[i];
      }

      let personScore = maxSim;
      if (validSamples.length >= 2) {
        const centroidSim = cosineSimilarity(embedding, l2Normalize(centroid));
        personScore = Math.max(maxSim, centroidSim * 1.03);
      }

      if (personScore > bestScore) {
        bestScore = personScore;
        bestPerson = p;
      }
    }

    const clamped = Math.max(0, Math.min(1, bestScore));
    if (bestPerson && clamped >= threshold) {
      return {
        matched: true,
        personId: bestPerson.id,
        personName: bestPerson.name,
        personDepartment: bestPerson.department || '',
        similarity: Number(clamped.toFixed(3)),
      };
    }

    return {
      matched: false,
      personId: null,
      personName: null,
      personDepartment: null,
      similarity: Number(clamped.toFixed(3)),
    };
  }

  async function recognizePersonsInJpeg(jpegBuffer, options = {}) {
    await ensureRuntime();
    const decoded = decodeImageBuffer(jpegBuffer);
    const { data: rgba, width: imgW, height: imgH } = decoded;

    const targetSrcW = Number(options.targetSrcW) || imgW;
    const targetSrcH = Number(options.targetSrcH) || imgH;
    const sx = imgW / Math.max(1, targetSrcW);
    const sy = imgH / Math.max(1, targetSrcH);
    const invSx = targetSrcW / Math.max(1, imgW);
    const invSy = targetSrcH / Math.max(1, imgH);

    const activeEngine = onnxSession ? 'onnx' : 'builtin-hog';
    const defaultThreshold = activeEngine === 'onnx' ? 0.44 : 0.78;
    const threshold =
      typeof options.threshold === 'number' && options.threshold > 0.1 && options.threshold < 0.99
        ? options.threshold
        : defaultThreshold;

    const inputPersons = Array.isArray(options.persons) ? options.persons : [];
    const results = [];

    for (const p of inputPersons.slice(0, 10)) {
      if (!p || !Array.isArray(p.bbox) || p.bbox.length !== 4) continue;
      const [bx, by, bw, bh] = p.bbox;
      const imgBox = [bx * sx, by * sy, bw * sx, bh * sy];
      if (imgBox[2] < 24 || imgBox[3] < 36) continue;

      let crop = null;
      let faceConfidence = 1;

      if (detectorSession) {
        // Run UltraFace-RFB-320 strictly on the person's head/upper-body region!
        // If NO real face is visible (e.g. back of head, turned away, blurry), skip so we NEVER emit false New Face alerts!
        const headRegion = {
          x: Math.max(0, imgBox[0] - imgBox[2] * 0.12),
          y: Math.max(0, imgBox[1] - imgBox[3] * 0.08),
          w: Math.min(imgW, imgBox[2] * 1.24),
          h: Math.min(imgH, imgBox[3] * 0.65),
        };
        headRegion.w = Math.max(1, Math.min(headRegion.w, imgW - headRegion.x));
        headRegion.h = Math.max(1, Math.min(headRegion.h, imgH - headRegion.y));

        const faces = await detectFacesInRegion(rgba, imgW, imgH, headRegion, 0.65);
        if (faces.length === 0) {
          continue;
        }
        faces.sort((a, b) => b.score * b.w * b.h - a.score * a.w * a.h);
        const bestFace = faces[0];
        if (bestFace.w < 22 || bestFace.h < 22) continue;
        faceConfidence = bestFace.score;
        crop = expandFaceToSquareCrop(bestFace, imgW, imgH, 0.16);
      } else {
        crop = buildFaceCropFromPersonBox(imgBox, imgW, imgH);
      }

      const { engine, embedding } = await computeEmbeddingForCrop(rgba, imgW, imgH, crop);
      const match = matchEmbedding(embedding, engine, threshold);

      const thumbRgba = cropAndResizeRgba(rgba, imgW, imgH, crop, 160, 160);
      const faceCropDataUrl = encodeRgbaToDataUrl(thumbRgba, 160, 160, 84);

      results.push({
        personBoxId: p.id,
        matched: match.matched,
        personId: match.personId,
        personName: match.personName,
        personDepartment: match.personDepartment,
        similarity: match.similarity,
        faceConfidence: Number(faceConfidence.toFixed(3)),
        faceCropDataUrl,
        faceBox: [
          Math.round(crop.x * invSx),
          Math.round(crop.y * invSy),
          Math.round(crop.w * invSx),
          Math.round(crop.h * invSy),
        ],
      });
    }

    return {
      ok: true,
      engine: activeEngine,
      detectorLoaded: Boolean(detectorSession),
      threshold,
      matches: results,
    };
  }

  async function saveUploadedOnnxModel(buf, rawName = 'face_recognition.onnx') {
    mkdirSync(facesDir, { recursive: true });
    writeFileSync(modelFile, buf);
    writeFileSync(
      modelMetaFile,
      JSON.stringify({ name: rawName, inputSize: 112, uploadedAt: Date.now() }, null, 2),
      'utf8'
    );
    const loaded = await loadOnnxModelIfPresent();
    if (!loaded) {
      throw new Error('File ONNX berhasil disimpan tetapi gagal dimuat oleh ONNX Runtime.');
    }
    await reembedLegacySamplesIfNeeded();
    return onnxMeta;
  }

  function removeOnnxModel() {
    onnxSession = null;
    onnxMeta = null;
    try {
      if (existsSync(modelFile)) unlinkSync(modelFile);
      if (existsSync(modelMetaFile)) unlinkSync(modelMetaFile);
    } catch {
      // ignore
    }
  }

  return {
    init,
    getStatus,
    downloadDefaultModels,
    listPersons,
    registerPerson,
    addSampleToPerson,
    updatePerson,
    deleteSample,
    deletePerson,
    recognizePersonsInJpeg,
    saveUploadedOnnxModel,
    removeOnnxModel,
  };
}
