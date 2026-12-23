import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const PPE_ITEMS = ['helmet', 'glasses', 'vest', 'mask', 'gloves'];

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
    return relY >= -0.15 && relY <= 0.45;
  }
  if (item === 'vest') {
    return relY >= 0.1 && relY <= 0.85;
  }
  return true; // gloves can appear anywhere along body height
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
    supportedItems = Array.from(itemSet);
    hasExplicitViolationClasses = negSet;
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

  // Auto-load previously installed model on server startup
  async function init() {
    const ok = await ensureRuntime();
    if (!ok) return;
    try {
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
      classes: classNames,
      supportedItems,
      explicitViolationItems: Array.from(hasExplicitViolationClasses),
      presets: PPE_MODEL_PRESETS,
      downloadState,
    };
  }

  /**
   * Runs YOLOv8 ONNX PPE inference on a JPEG Buffer and evaluates compliance for requested PPE items.
   */
  async function detectJpeg(jpegBuffer, { requiredItems = [], persons = [], confidence = 0.4, targetSrcW = 0, targetSrcH = 0 } = {}) {
    if (!session || !ort || !jpegJs) {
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

      // Letterbox resize into [1, 3, inputH, inputW] NCHW Float32
      const scale = Math.min(inputW / imgW, inputH / imgH);
      const newW = Math.round(imgW * scale);
      const newH = Math.round(imgH * scale);
      const padX = Math.floor((inputW - newW) / 2);
      const padY = Math.floor((inputH - newH) / 2);

      const planeSize = inputW * inputH;
      const inputTensorData = new Float32Array(3 * planeSize);
      // Fill letterbox padding with standard YOLO gray (114 / 255)
      inputTensorData.fill(114 / 255);

      for (let y = 0; y < newH; y++) {
        const sy = Math.min(imgH - 1, Math.floor(y / scale));
        const dstRow = (y + padY) * inputW;
        const srcRow = sy * imgW;
        for (let x = 0; x < newW; x++) {
          const sx = Math.min(imgW - 1, Math.floor(x / scale));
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

      const minConf = Math.min(0.85, Math.max(0.15, Number(confidence) || 0.4));
      const scaleToTargetX = targetSrcW > 0 ? targetSrcW / imgW : 1;
      const scaleToTargetY = targetSrcH > 0 ? targetSrcH / imgH : 1;

      const rawCandidates = [];

      if (dims.length === 3 && dims[2] === 6) {
        // End-to-end NMS output: [1, N, 6] => [x1, y1, x2, y2, score, classId]
        const numDet = dims[1];
        for (let i = 0; i < numDet; i++) {
          const off = i * 6;
          const score = data[off + 4];
          if (score < minConf) continue;
          const classId = Math.round(data[off + 5]);
          const x1 = ((data[off] - padX) / scale) * scaleToTargetX;
          const y1 = ((data[off + 1] - padY) / scale) * scaleToTargetY;
          const x2 = ((data[off + 2] - padX) / scale) * scaleToTargetX;
          const y2 = ((data[off + 3] - padY) / scale) * scaleToTargetY;
          if (x2 > x1 + 2 && y2 > y1 + 2) {
            rawCandidates.push({
              classId,
              score,
              bbox: [Math.max(0, x1), Math.max(0, y1), x2 - x1, y2 - y1],
            });
          }
        }
      } else if (dims.length === 3) {
        // Standard YOLOv8 raw output: either [1, 4+C, N] or [1, N, 4+C]
        const channelsFirst = dims[1] < dims[2];
        const numCh = channelsFirst ? dims[1] : dims[2];
        const numBoxes = channelsFirst ? dims[2] : dims[1];
        const numClasses = numCh - 4;

        for (let i = 0; i < numBoxes; i++) {
          let bestClass = -1;
          let bestScore = minConf;

          for (let c = 0; c < numClasses; c++) {
            const val = channelsFirst ? data[(4 + c) * numBoxes + i] : data[i * numCh + 4 + c];
            if (val > bestScore) {
              bestScore = val;
              bestClass = c;
            }
          }
          if (bestClass === -1) continue;

          const cx = channelsFirst ? data[0 * numBoxes + i] : data[i * numCh + 0];
          const cy = channelsFirst ? data[1 * numBoxes + i] : data[i * numCh + 1];
          const bw = channelsFirst ? data[2 * numBoxes + i] : data[i * numCh + 2];
          const bh = channelsFirst ? data[3 * numBoxes + i] : data[i * numCh + 3];

          const x1 = ((cx - bw / 2 - padX) / scale) * scaleToTargetX;
          const y1 = ((cy - bh / 2 - padY) / scale) * scaleToTargetY;
          const w = (bw / scale) * scaleToTargetX;
          const h = (bh / scale) * scaleToTargetY;

          if (w > 2 && h > 2) {
            rawCandidates.push({
              classId: bestClass,
              score: bestScore,
              bbox: [Math.max(0, x1), Math.max(0, y1), w, h],
            });
          }
        }
      }

      const kept = applyClassNms(rawCandidates, 0.45);
      const reqSet = new Set(requiredItems.filter((it) => PPE_ITEMS.includes(it)));

      const ppeBoxes = [];
      let nextId = 1;
      for (const det of kept) {
        const rawLabel = classNames[det.classId] || `class_${det.classId}`;
        const mapped = mapRawLabelToPpe(rawLabel);
        if (!mapped) continue;
        // Filter strictly to the PPE items requested by the user for this area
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

      // Associate PPE boxes with each COCO-SSD person box to produce clear per-person compliance
      const missingSummary = {};
      let totalViolations = 0;

      const annotatedPersons = persons.map((person) => {
        const wearing = new Set();
        const missing = new Set();

        for (const reqItem of reqSet) {
          const itemSupported = supportedItems.includes(reqItem);
          if (!itemSupported) continue;

          const matchedPos = ppeBoxes.some(
            (b) => !b.isViolation && b.item === reqItem && boxBelongsToPerson(b.bbox, person.bbox, reqItem)
          );
          const matchedNeg = ppeBoxes.some(
            (b) => b.isViolation && b.item === reqItem && boxBelongsToPerson(b.bbox, person.bbox, reqItem)
          );

          if (matchedPos && !matchedNeg) {
            wearing.add(reqItem);
          } else if (matchedNeg) {
            missing.add(reqItem);
          } else if (!hasExplicitViolationClasses.has(reqItem)) {
            // Positive-only model: if required PPE item wasn't detected on this person, mark missing
            missing.add(reqItem);
          } else if (person.bbox[3] >= 55) {
            // Required item was not detected on a clearly visible person -> flag as missing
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
