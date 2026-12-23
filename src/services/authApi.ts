import type { AuthUser, UserRole } from '../types';

export const AUTH_TOKEN_KEY = 'roomsight_auth_token_v1';

export function getStoredToken(): string {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(token: string) {
  try {
    if (token) localStorage.setItem(AUTH_TOKEN_KEY, token);
    else localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // ignore
  }
}

function authHeaders(): Record<string, string> {
  const tok = getStoredToken();
  return tok ? { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
}

export async function loginApi(
  username: string,
  password: string
): Promise<{ ok: boolean; token?: string; user?: AuthUser; error?: string }> {
  try {
    const resp = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      return { ok: false, error: data.error || `Gagal login (HTTP ${resp.status})` };
    }
    return { ok: true, token: data.token, user: data.user };
  } catch {
    return {
      ok: false,
      error: 'Tidak dapat terhubung ke server backend (port 3888). Pastikan aplikasi sedang berjalan.',
    };
  }
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const token = getStoredToken();
  if (!token) return null;
  try {
    const resp = await fetch('/api/auth/me', { headers: authHeaders() });
    if (!resp.ok) {
      if (resp.status === 401 || resp.status === 403) setStoredToken('');
      return null;
    }
    const data = await resp.json();
    return data.ok ? data.user : null;
  } catch {
    return null;
  }
}

export async function logoutApi(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST', headers: authHeaders() });
  } catch {
    // ignore
  } finally {
    setStoredToken('');
  }
}

export async function changeOwnPasswordApi(
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; message?: string; error?: string }> {
  try {
    const resp = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const data = await resp.json().catch(() => ({}));
    return resp.ok && data.ok
      ? { ok: true, message: data.message }
      : { ok: false, error: data.error || 'Gagal mengganti password.' };
  } catch {
    return { ok: false, error: 'Gagal menghubungi server.' };
  }
}

export async function listUsersApi(): Promise<{ ok: boolean; users: AuthUser[]; error?: string }> {
  try {
    const resp = await fetch('/api/users', { headers: authHeaders() });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      return { ok: false, users: [], error: data.error || 'Gagal memuat daftar user.' };
    }
    return { ok: true, users: data.users || [] };
  } catch {
    return { ok: false, users: [], error: 'Gagal menghubungi server.' };
  }
}

export async function createUserApi(payload: {
  username: string;
  name: string;
  password: string;
  role: UserRole;
}): Promise<{ ok: boolean; user?: AuthUser; error?: string }> {
  try {
    const resp = await fetch('/api/users', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    return resp.ok && data.ok
      ? { ok: true, user: data.user }
      : { ok: false, error: data.error || 'Gagal menambahkan user.' };
  } catch {
    return { ok: false, error: 'Gagal menghubungi server.' };
  }
}

export async function updateUserApi(
  id: string,
  payload: { name?: string; role?: UserRole; active?: boolean; password?: string }
): Promise<{ ok: boolean; user?: AuthUser; error?: string }> {
  try {
    const resp = await fetch(`/api/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    return resp.ok && data.ok
      ? { ok: true, user: data.user }
      : { ok: false, error: data.error || 'Gagal memperbarui user.' };
  } catch {
    return { ok: false, error: 'Gagal menghubungi server.' };
  }
}

export async function deleteUserApi(id: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const resp = await fetch(`/api/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    const data = await resp.json().catch(() => ({}));
    return resp.ok && data.ok
      ? { ok: true }
      : { ok: false, error: data.error || 'Gagal menghapus user.' };
  } catch {
    return { ok: false, error: 'Gagal menghubungi server.' };
  }
}
