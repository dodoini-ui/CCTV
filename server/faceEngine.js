import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import path from 'node:path';

const ONNX_INTRA_THREADS = Math.max(1, Math.min(4, Math.floor(cpus().length / 2) || 2));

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
 * Built-in zero-download face descriptor (illumination-normalized HOG + Spatial LBP + Chrominance).
 * Produces a 256-dim L2-normalized embedding that works completely offline out-of-the-box.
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

  // 1. 4x4 grid x 8 orientation bins HOG = 128 dims
  const hogCells = 4;
  const cellSize = W / hogCells; // 16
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

  // 2. 4x4 grid spatial luminance & chrominance stats (mean Y, std Y, mean Cb, mean Cr) = 64 dims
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

  // 3. 8x8 central facial structure downsampled luminance = 64 dims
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

/**
 * Estimate head/face square crop from a COCO-SSD person bounding box [px, py, pw, ph] in image pixels.
 */
function buildFaceCropFromPersonBox(personBox, imgW, imgH) {
  const [px, py, pw, ph] = personBox;
  const aspect = ph / Math.max(1, pw);
  const cx = px + pw * 0.5;
  let size;
  let topY;

  if (aspect < 1.35) {
    // Close-up / head-and-shoulders / webcam
    size = Math.min(pw * 0.62, ph * 0.58);
    topY = py + ph * 0.05;
  } else {
    // Standing / full-body CCTV
    size = Math.max(pw * 0.55, ph * 0.22);
    topY = py + ph * 0.01;
  }

  size = Math.max(28, Math.min(size, imgW, imgH));
  const x = Math.max(0, Math.min(imgW - size, cx - size / 2));
  const y = Math.max(0, Math.min(imgH - size, topY));
  return { x, y, w: size, h: size };
}

/**
 * Estimate face crop for an uploaded portrait photo (centered upper-middle square).
 */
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

export function createFaceEngine(dataDir) {
  const facesDir = path.join(dataDir, 'faces');
  const registryFile = path.join(facesDir, 'registry.json');
  const modelFile = path.join(facesDir, 'face_recognition.onnx');
  const modelMetaFile = path.join(facesDir, 'face_model_meta.json');
  mkdirSync(facesDir, { recursive: true });

  let ort = null;
  let jpegJs = null;
  let onnxSession = null;
  let onnxInputName = 'input.1';
  let onnxOutputName = 'output';
  let onnxInputSize = 112;
  let onnxMeta = null;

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
        name: meta.name || 'face_recognition.onnx',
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

  async function init() {
    await ensureRuntime();
    await loadOnnxModelIfPresent();
  }

  function decodeImageBuffer(buf) {
    if (!jpegJs) throw new Error('jpeg-js runtime belum siap.');
    const decoded = jpegJs.decode(buf, { useTArray: true, formatAsRGBA: true });
    if (!decoded || !decoded.width || !decoded.height) {
      throw new Error('Gagal mendekode gambar JPEG.');
    }
    return decoded;
  }

  function encodeRgbaToDataUrl(rgba, width, height, quality = 82) {
    const encoded = jpegJs.encode({ data: rgba, width, height }, quality);
    return `data:image/jpeg;base64,${Buffer.from(encoded.data).toString('base64')}`;
  }

  async function computeEmbeddingForCrop(rgba, imgW, imgH, crop) {
    // Prefer ONNX Face Recognition model when loaded
    if (onnxSession && ort) {
      try {
        const size = onnxInputSize;
        const resized = cropAndResizeRgba(rgba, imgW, imgH, crop, size, size);
        const plane = size * size;
        const input = new Float32Array(3 * plane);
        for (let i = 0; i < plane; i++) {
          input[i] = (resized[i * 4] - 127.5) / 128.0;
          input[i + plane] = (resized[i * 4 + 1] - 127.5) / 128.0;
          input[i + 2 * plane] = (resized[i * 4 + 2] - 127.5) / 128.0;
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

    // Built-in illumination-normalized HOG + LBP + Spatial descriptor (256-dim)
    const rgba64 = cropAndResizeRgba(rgba, imgW, imgH, crop, 64, 64);
    return {
      engine: 'builtin-hog',
      embedding: computeBuiltinFaceEmbedding(rgba64),
    };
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
      onnxModelLoaded: Boolean(onnxSession),
      onnxMeta,
      registeredCount: persons.length,
      totalSamples,
      defaultThreshold: onnxSession ? 0.55 : 0.78,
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

    let crop;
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
      crop = options.isPersonBox
        ? buildFaceCropFromPersonBox(imgBox, imgW, imgH)
        : {
            x: Math.max(0, Math.min(imgW - 16, imgBox[0])),
            y: Math.max(0, Math.min(imgH - 16, imgBox[1])),
            w: Math.max(16, Math.min(imgW - Math.max(0, imgBox[0]), imgBox[2])),
            h: Math.max(16, Math.min(imgH - Math.max(0, imgBox[1]), imgBox[3])),
          };
    } else {
      crop = buildDefaultPortraitCrop(imgW, imgH);
    }

    const thumbRgba = cropAndResizeRgba(rgba, imgW, imgH, crop, 160, 160);
    const thumbnailDataUrl = encodeRgbaToDataUrl(thumbRgba, 160, 160, 84);
    const { engine, embedding } = await computeEmbeddingForCrop(rgba, imgW, imgH, crop);

    return {
      id: `smp-${Date.now()}-${randomBytes(3).toString('hex')}`,
      thumbnailDataUrl,
      embedding,
      engine,
      source: options.source || 'upload',
      createdAt: Date.now(),
    };
  }

  async function registerPerson({ name, department = '', notes = '', jpegBuffer, cropBox, srcW, srcH, isPersonBox, source = 'upload' }) {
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

  async function addSampleToPerson(personId, { jpegBuffer, cropBox, srcW, srcH, isPersonBox, source = 'upload' }) {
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

  function matchEmbedding(embedding, engine, threshold) {
    let bestPerson = null;
    let bestScore = 0;

    for (const p of persons) {
      if (!Array.isArray(p.samples) || p.samples.length === 0) continue;
      for (const s of p.samples) {
        if (!Array.isArray(s.embedding) || s.embedding.length !== embedding.length) continue;
        if ((s.engine || 'builtin-hog') !== engine) continue;
        const sim = cosineSimilarity(embedding, s.embedding);
        if (sim > bestScore) {
          bestScore = sim;
          bestPerson = p;
        }
      }
    }

    if (bestPerson && bestScore >= threshold) {
      return {
        matched: true,
        personId: bestPerson.id,
        personName: bestPerson.name,
        personDepartment: bestPerson.department || '',
        similarity: Number(bestScore.toFixed(3)),
      };
    }

    return {
      matched: false,
      personId: null,
      personName: null,
      personDepartment: null,
      similarity: Number(bestScore.toFixed(3)),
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
    const defaultThreshold = activeEngine === 'onnx' ? 0.55 : 0.78;
    const threshold =
      typeof options.threshold === 'number' && options.threshold > 0.1 && options.threshold < 0.99
        ? options.threshold
        : defaultThreshold;

    const inputPersons = Array.isArray(options.persons) ? options.persons : [];
    const results = [];

    for (const p of inputPersons.slice(0, 12)) {
      if (!p || !Array.isArray(p.bbox) || p.bbox.length !== 4) continue;
      const [bx, by, bw, bh] = p.bbox;
      const imgBox = [bx * sx, by * sy, bw * sx, bh * sy];
      // Skip tiny distant person boxes where face is too small to distinguish
      if (imgBox[2] < 24 || imgBox[3] < 36) continue;

      const crop = buildFaceCropFromPersonBox(imgBox, imgW, imgH);
      const { engine, embedding } = await computeEmbeddingForCrop(rgba, imgW, imgH, crop);
      const match = matchEmbedding(embedding, engine, threshold);

      const thumbRgba = cropAndResizeRgba(rgba, imgW, imgH, crop, 160, 160);
      const faceCropDataUrl = encodeRgbaToDataUrl(thumbRgba, 160, 160, 82);

      results.push({
        personBoxId: p.id,
        matched: match.matched,
        personId: match.personId,
        personName: match.personName,
        personDepartment: match.personDepartment,
        similarity: match.similarity,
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
