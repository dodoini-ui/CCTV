import type { PersonBox, PpeDetectionBox, PpeItemId, RoomConfig } from '../types';
import { getStoredToken } from './authApi';

export const PPE_ITEM_META: Record<
  PpeItemId,
  { id: PpeItemId; label: string; shortLabel: string; color: string }
> = {
  helmet: { id: 'helmet', label: 'Helm Kerja', shortLabel: 'Helm', color: '#f59e0b' },
  glasses: { id: 'glasses', label: 'Kacamata Kerja', shortLabel: 'Kacamata', color: '#38bdf8' },
  vest: { id: 'vest', label: 'Rompi Safety', shortLabel: 'Rompi', color: '#84cc16' },
  mask: { id: 'mask', label: 'Masker Kerja', shortLabel: 'Masker', color: '#a78bfa' },
  gloves: { id: 'gloves', label: 'Sarung Tangan', shortLabel: 'Sarung Tangan', color: '#fb7185' },
};

export const ALL_PPE_ITEMS: PpeItemId[] = ['helmet', 'glasses', 'vest', 'mask', 'gloves'];

export function getRoomRequiredPpe(room: RoomConfig): PpeItemId[] {
  if (Array.isArray(room.ppeRequiredItems)) {
    return room.ppeRequiredItems;
  }
  return room.helmetRequired ? ['helmet'] : [];
}

export interface PpeModelPreset {
  id: string;
  name: string;
  description: string;
  url: string;
  fileName: string;
  approxSizeMb: number;
  supportedItems: PpeItemId[];
}

export interface PpeDownloadState {
  status: 'idle' | 'downloading' | 'ready' | 'error';
  presetId: string | null;
  modelName: string | null;
  percent: number;
  downloadedMb: number;
  totalMb: number;
  error: string | null;
}

export interface PpeEngineStatus {
  checked: boolean;
  runtimeAvailable: boolean;
  runtimeError: string | null;
  modelLoaded: boolean;
  modelName: string | null;
  modelFile: string | null;
  modelSizeMb: number;
  inputSize: string;
  faceAttribLoaded?: boolean;
  faceAttribSizeMb?: number;
  classes: Record<string, string>;
  supportedItems: PpeItemId[];
  explicitViolationItems: PpeItemId[];
  presets: PpeModelPreset[];
  downloadState: PpeDownloadState;
}

export const INITIAL_PPE_STATUS: PpeEngineStatus = {
  checked: false,
  runtimeAvailable: false,
  runtimeError: null,
  modelLoaded: false,
  modelName: null,
  modelFile: null,
  modelSizeMb: 0,
  inputSize: '640×640',
  faceAttribLoaded: false,
  faceAttribSizeMb: 0,
  classes: {},
  supportedItems: [],
  explicitViolationItems: [],
  presets: [],
  downloadState: {
    status: 'idle',
    presetId: null,
    modelName: null,
    percent: 0,
    downloadedMb: 0,
    totalMb: 0,
    error: null,
  },
};

function authHeaders(contentType = 'application/json'): Record<string, string> {
  const tok = getStoredToken();
  const h: Record<string, string> = {};
  if (contentType) h['Content-Type'] = contentType;
  if (tok) h.Authorization = `Bearer ${tok}`;
  return h;
}

export async function fetchPpeStatusApi(): Promise<PpeEngineStatus | null> {
  try {
    const resp = await fetch('/api/ppe/status', {
      headers: authHeaders(''),
      cache: 'no-store',
    });
    if (!resp.ok) return null;
    const data = await resp.json().catch(() => null);
    if (!data?.ok) return null;
    return { ...INITIAL_PPE_STATUS, ...data, checked: true };
  } catch {
    return null;
  }
}

export async function downloadPpePresetApi(payload: {
  presetId?: string;
  customUrl?: string;
  modelName?: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const resp = await fetch('/api/ppe/download-preset', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    return resp.ok && data.ok
      ? { ok: true }
      : { ok: false, error: data.error || `Gagal memulai unduhan (HTTP ${resp.status})` };
  } catch {
    return { ok: false, error: 'Gagal menghubungi server backend.' };
  }
}

export async function uploadPpeModelApi(
  file: File
): Promise<{ ok: boolean; error?: string }> {
  try {
    const resp = await fetch('/api/ppe/upload-model', {
      method: 'POST',
      headers: {
        ...authHeaders('application/octet-stream'),
        'X-Model-Name': encodeURIComponent(file.name),
      },
      body: file,
    });
    const data = await resp.json().catch(() => ({}));
    return resp.ok && data.ok
      ? { ok: true }
      : { ok: false, error: data.error || `Gagal upload model (HTTP ${resp.status})` };
  } catch {
    return { ok: false, error: 'Gagal mengunggah file model ONNX ke server.' };
  }
}

export async function deletePpeModelApi(): Promise<{ ok: boolean; error?: string }> {
  try {
    const resp = await fetch('/api/ppe/model', {
      method: 'DELETE',
      headers: authHeaders(''),
    });
    const data = await resp.json().catch(() => ({}));
    return resp.ok && data.ok ? { ok: true } : { ok: false, error: data.error || 'Gagal menghapus model.' };
  } catch {
    return { ok: false, error: 'Gagal menghubungi server.' };
  }
}

let frameEncodeCanvas: HTMLCanvasElement | null = null;

export function encodeFrameToJpegBase64(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | ImageBitmap,
  srcW: number,
  srcH: number,
  highDetail = false
): string | null {
  if (typeof document === 'undefined' || srcW <= 0 || srcH <= 0) return null;
  const maxW = highDetail ? 960 : 640;
  const scale = srcW > maxW ? maxW / srcW : 1;
  const w = Math.max(64, Math.round(srcW * scale));
  const h = Math.max(64, Math.round(srcH * scale));
  if (!frameEncodeCanvas) frameEncodeCanvas = document.createElement('canvas');
  frameEncodeCanvas.width = w;
  frameEncodeCanvas.height = h;
  const ctx = frameEncodeCanvas.getContext('2d');
  if (!ctx) return null;
  try {
    ctx.drawImage(source, 0, 0, w, h);
    return frameEncodeCanvas.toDataURL('image/jpeg', highDetail ? 0.86 : 0.78);
  } catch {
    return null;
  }
}

export interface PpeDetectResponse {
  ok: boolean;
  busy?: boolean;
  cached?: boolean;
  engine: 'onnx-yolo' | 'none';
  inferenceMs?: number;
  ppeBoxes?: PpeDetectionBox[];
  persons?: PersonBox[];
  missingSummary?: Partial<Record<PpeItemId, number>>;
  totalViolations?: number;
  supportedItems?: PpeItemId[];
}

// Strict client-side single-flight serialization + per-room adaptive cooldown
// Prevents overlapping 760ms-3.5s `/api/ppe/detect` calls from piling up on CPU or saturating sockets
let ppeInFlight: Promise<unknown> = Promise.resolve();
let ppePendingCount = 0;
let lastObservedInferenceMs = 400;
const roomPpeCache = new Map<
  string,
  { timestamp: number; requiredKey: string; result: PpeDetectResponse }
>();

export async function detectPpeOnServerApi(payload: {
  roomId?: string;
  rtspUrl?: string;
  imageBase64?: string | null;
  requiredItems: PpeItemId[];
  persons: PersonBox[];
  confidence: number;
  srcW: number;
  srcH: number;
}): Promise<PpeDetectResponse> {
  const roomKey = payload.roomId || payload.rtspUrl || 'default';
  const reqKey = [...payload.requiredItems].sort().join(',');
  const now = Date.now();
  const cached = roomPpeCache.get(roomKey);

  // Adaptive per-room cooldown: scales gently with actual server inference time (min 2.2s, max 5s)
  const cooldownMs = Math.min(5000, Math.max(2200, Math.round(lastObservedInferenceMs * 1.45)));
  if (cached && cached.requiredKey === reqKey && now - cached.timestamp < cooldownMs) {
    return {
      ...cached.result,
      cached: true,
    };
  }

  // If queue already has waiting jobs, return cached result instead of piling up duplicate requests
  if (ppePendingCount >= 2 && cached && cached.requiredKey === reqKey) {
    return { ...cached.result, cached: true };
  }

  ppePendingCount += 1;
  const run = async (): Promise<PpeDetectResponse> => {
    try {
      const { roomId: _roomId, ...bodyPayload } = payload;
      const resp = await fetch('/api/ppe/detect', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(bodyPayload),
      });
      if (!resp.ok) return { ok: false, engine: 'none' };
      const data: PpeDetectResponse | null = await resp.json().catch(() => null);
      if (!data) return { ok: false, engine: 'none' };
      if (data.ok) {
        if (typeof data.inferenceMs === 'number' && data.inferenceMs > 0) {
          lastObservedInferenceMs = Math.round(
            lastObservedInferenceMs * 0.5 + data.inferenceMs * 0.5
          );
        }
        roomPpeCache.set(roomKey, {
          timestamp: Date.now(),
          requiredKey: reqKey,
          result: data,
        });
      }
      return data;
    } catch {
      return { ok: false, engine: 'none' };
    } finally {
      ppePendingCount = Math.max(0, ppePendingCount - 1);
    }
  };

  const next = ppeInFlight.then(run, run);
  ppeInFlight = next.catch(() => undefined);
  return next;
}
