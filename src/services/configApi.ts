import type {
  GeneralSettings,
  GlobalServerConfig,
  UserLayoutPreferences,
} from '../types';
import { getStoredToken } from './authApi';

function authHeaders(): Record<string, string> {
  const tok = getStoredToken();
  return tok
    ? { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }
    : { 'Content-Type': 'application/json' };
}

export async function fetchPublicBrandingApi(): Promise<Partial<GeneralSettings> | null> {
  try {
    const resp = await fetch('/api/config/branding', { cache: 'no-store' });
    if (!resp.ok) return null;
    const data = await resp.json().catch(() => null);
    return data?.ok && data.branding ? data.branding : null;
  } catch {
    return null;
  }
}

export async function fetchGlobalConfigApi(lite = true): Promise<{
  ok: boolean;
  config: GlobalServerConfig | null;
}> {
  try {
    const resp = await fetch(lite ? '/api/config/global?lite=1' : '/api/config/global', {
      headers: authHeaders(),
      cache: 'no-store',
    });
    if (!resp.ok) return { ok: false, config: null };
    const data = await resp.json().catch(() => null);
    return data?.ok ? { ok: true, config: data.config ?? null } : { ok: false, config: null };
  } catch {
    return { ok: false, config: null };
  }
}

export async function fetchGlobalConfigVersionApi(): Promise<number | null> {
  try {
    const resp = await fetch('/api/config/global/version', {
      headers: authHeaders(),
      cache: 'no-store',
    });
    if (!resp.ok) return null;
    const data = await resp.json().catch(() => null);
    return data?.ok && typeof data.updatedAt === 'number' ? data.updatedAt : null;
  } catch {
    return null;
  }
}

export async function fetchCustomAlarmAudioApi(): Promise<{
  customAlarmDataUrl: string | null;
  customAlarmFileName: string | null;
} | null> {
  try {
    const resp = await fetch('/api/config/alarm-audio', {
      headers: authHeaders(),
      cache: 'no-store',
    });
    if (!resp.ok) return null;
    const data = await resp.json().catch(() => null);
    if (!data?.ok) return null;
    return {
      customAlarmDataUrl: data.customAlarmDataUrl ?? null,
      customAlarmFileName: data.customAlarmFileName ?? null,
    };
  } catch {
    return null;
  }
}

export async function saveGlobalConfigApi(
  config: Partial<GlobalServerConfig>
): Promise<{ ok: boolean; config?: GlobalServerConfig; error?: string }> {
  try {
    const resp = await fetch('/api/config/global', {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify(config),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${resp.status}` };
    }
    return { ok: true, config: data.config };
  } catch {
    return { ok: false, error: 'Gagal menyimpan konfigurasi global ke server.' };
  }
}

export async function fetchUserPreferencesApi(): Promise<{
  ok: boolean;
  prefs: UserLayoutPreferences | null;
}> {
  try {
    const resp = await fetch('/api/preferences/me', {
      headers: authHeaders(),
      cache: 'no-store',
    });
    if (!resp.ok) return { ok: false, prefs: null };
    const data = await resp.json().catch(() => null);
    return data?.ok ? { ok: true, prefs: data.prefs ?? null } : { ok: false, prefs: null };
  } catch {
    return { ok: false, prefs: null };
  }
}

export async function saveUserPreferencesApi(
  prefs: Partial<UserLayoutPreferences>
): Promise<{ ok: boolean; prefs?: UserLayoutPreferences; error?: string }> {
  try {
    const resp = await fetch('/api/preferences/me', {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify(prefs),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${resp.status}` };
    }
    return { ok: true, prefs: data.prefs };
  } catch {
    return { ok: false, error: 'Gagal menyimpan preferensi tata letak profil ke server.' };
  }
}
