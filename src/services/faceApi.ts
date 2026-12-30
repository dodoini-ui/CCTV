import type { FaceEngineStatus, FaceMatchResult, FacePerson, PersonBox } from '../types';
import { getStoredToken } from './authApi';

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getStoredToken();
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

export const INITIAL_FACE_STATUS: FaceEngineStatus = {
  engine: 'builtin-hog',
  detectorLoaded: false,
  detectorName: null,
  onnxModelLoaded: false,
  onnxMeta: null,
  downloadState: { status: 'idle', step: '', error: null },
  registeredCount: 0,
  totalSamples: 0,
  defaultThreshold: 0.44,
};

export async function downloadDefaultFaceModelsApi(): Promise<{
  ok: boolean;
  status?: FaceEngineStatus;
  error?: string;
}> {
  try {
    const res = await fetch('/api/faces/download-models', {
      method: 'POST',
      headers: authHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return { ok: false, error: data.error || `HTTP ${res.status}` };
    return { ok: true, status: data.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Gagal memulai unduhan.' };
  }
}

export async function fetchFacePersonsApi(): Promise<{
  ok: boolean;
  persons: FacePerson[];
  status: FaceEngineStatus;
  error?: string;
}> {
  try {
    const res = await fetch('/api/faces/persons', { headers: authHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        persons: [],
        status: INITIAL_FACE_STATUS,
        error: data.error || `HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      persons: Array.isArray(data.persons) ? data.persons : [],
      status: data.status || INITIAL_FACE_STATUS,
    };
  } catch (err) {
    return {
      ok: false,
      persons: [],
      status: INITIAL_FACE_STATUS,
      error: err instanceof Error ? err.message : 'Gagal memuat daftar wajah.',
    };
  }
}

export async function registerFacePersonApi(payload: {
  name: string;
  department?: string;
  notes?: string;
  imageBase64?: string;
  rtspUrl?: string;
  cropBox?: [number, number, number, number];
  srcW?: number;
  srcH?: number;
  isPersonBox?: boolean;
  source?: 'upload' | 'cctv' | 'event';
  eventId?: string;
}): Promise<{ ok: boolean; person?: FacePerson; status?: FaceEngineStatus; error?: string }> {
  try {
    const res = await fetch('/api/faces/persons', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, person: data.person, status: data.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Gagal mendaftarkan wajah.' };
  }
}

export async function addFaceSampleApi(
  personId: string,
  payload: {
    imageBase64?: string;
    rtspUrl?: string;
    cropBox?: [number, number, number, number];
    srcW?: number;
    srcH?: number;
    isPersonBox?: boolean;
    source?: 'upload' | 'cctv' | 'event';
    eventId?: string;
  }
): Promise<{ ok: boolean; person?: FacePerson; status?: FaceEngineStatus; error?: string }> {
  try {
    const res = await fetch(`/api/faces/persons/${encodeURIComponent(personId)}/samples`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, person: data.person, status: data.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Gagal menambah sample.' };
  }
}

export async function updateFacePersonApi(
  personId: string,
  payload: { name?: string; department?: string; notes?: string }
): Promise<{ ok: boolean; person?: FacePerson; error?: string }> {
  try {
    const res = await fetch(`/api/faces/persons/${encodeURIComponent(personId)}`, {
      method: 'PATCH',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return { ok: false, error: data.error || `HTTP ${res.status}` };
    return { ok: true, person: data.person };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Gagal memperbarui data.' };
  }
}

export async function deleteFacePersonApi(
  personId: string
): Promise<{ ok: boolean; status?: FaceEngineStatus; error?: string }> {
  try {
    const res = await fetch(`/api/faces/persons/${encodeURIComponent(personId)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return { ok: false, error: data.error || `HTTP ${res.status}` };
    return { ok: true, status: data.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Gagal menghapus orang.' };
  }
}

export async function deleteFaceSampleApi(
  personId: string,
  sampleId: string
): Promise<{ ok: boolean; person?: FacePerson; status?: FaceEngineStatus; error?: string }> {
  try {
    const res = await fetch(
      `/api/faces/persons/${encodeURIComponent(personId)}/samples/${encodeURIComponent(sampleId)}`,
      {
        method: 'DELETE',
        headers: authHeaders(),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return { ok: false, error: data.error || `HTTP ${res.status}` };
    return { ok: true, person: data.person, status: data.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Gagal menghapus sample.' };
  }
}

export async function captureRtspFacePreviewApi(
  rtspUrl: string
): Promise<{ ok: boolean; imageDataUrl?: string; error?: string }> {
  try {
    const res = await fetch('/api/faces/capture-preview', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ rtspUrl }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return { ok: false, error: data.error || `HTTP ${res.status}` };
    return { ok: true, imageDataUrl: data.imageDataUrl };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Gagal capture CCTV.' };
  }
}

export async function recognizeFacesOnServerApi(payload: {
  rtspUrl?: string;
  imageBase64?: string;
  persons: Pick<PersonBox, 'id' | 'bbox'>[];
  threshold?: number;
  srcW: number;
  srcH: number;
}): Promise<{ ok: boolean; engine?: string; matches: FaceMatchResult[]; error?: string }> {
  try {
    const res = await fetch('/api/faces/recognize', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { ok: false, matches: [], error: data.error || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      engine: data.engine,
      matches: Array.isArray(data.matches) ? data.matches : [],
    };
  } catch (err) {
    return {
      ok: false,
      matches: [],
      error: err instanceof Error ? err.message : 'Gagal mengenali wajah.',
    };
  }
}

export async function uploadFaceOnnxModelApi(
  file: File
): Promise<{ ok: boolean; status?: FaceEngineStatus; error?: string }> {
  try {
    const buf = await file.arrayBuffer();
    const res = await fetch('/api/faces/upload-model', {
      method: 'POST',
      headers: authHeaders({
        'Content-Type': 'application/octet-stream',
        'X-Model-Name': encodeURIComponent(file.name),
      }),
      body: buf,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return { ok: false, error: data.error || `HTTP ${res.status}` };
    return { ok: true, status: data.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Gagal mengunggah model ONNX.' };
  }
}

export async function removeFaceOnnxModelApi(): Promise<{ ok: boolean; status?: FaceEngineStatus }> {
  try {
    const res = await fetch('/api/faces/model', {
      method: 'DELETE',
      headers: authHeaders(),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: Boolean(res.ok && data.ok), status: data.status };
  } catch {
    return { ok: false };
  }
}

/**
 * Convert an uploaded image File (PNG/WebP/JPEG) into a clean JPEG Data URL
 * so the server jpeg-js decoder can process any browser-supported image format.
 */
export function convertImageFileToJpegDataUrl(file: File, maxDim = 960): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak didukung.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const w = Math.max(1, Math.round((img.naturalWidth || 640) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || 480) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas tidak tersedia.'));
          return;
        }
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.9));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}
