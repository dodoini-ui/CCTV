import type { AlertDeliveryStatus, IntrusionAlertRecord } from '../types';
import { getStoredToken } from './authApi';

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getStoredToken();
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

export async function fetchEventsApi(): Promise<{ ok: boolean; events: IntrusionAlertRecord[] }> {
  try {
    const res = await fetch('/api/events', { headers: authHeaders() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return { ok: false, events: [] };
    return { ok: true, events: Array.isArray(data.events) ? data.events : [] };
  } catch {
    return { ok: false, events: [] };
  }
}

export async function saveEventApi(event: IntrusionAlertRecord): Promise<boolean> {
  try {
    const res = await fetch('/api/events', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(event),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function patchEventApi(
  eventId: string,
  patch: {
    acknowledged?: boolean;
    deliveryStatus?: AlertDeliveryStatus;
    registeredPersonId?: string;
    registeredPersonName?: string;
  }
): Promise<boolean> {
  try {
    const res = await fetch(`/api/events/${encodeURIComponent(eventId)}`, {
      method: 'PATCH',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(patch),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function acknowledgeAllEventsApi(): Promise<boolean> {
  try {
    const res = await fetch('/api/events/acknowledge-all', {
      method: 'POST',
      headers: authHeaders(),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function bulkDeleteEventsApi(
  ids: string[]
): Promise<{ ok: boolean; deletedCount?: number; error?: string }> {
  try {
    const res = await fetch('/api/events/bulk-delete', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ ids }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return { ok: false, error: data.error || `HTTP ${res.status}` };
    return { ok: true, deletedCount: data.deletedCount };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Gagal menghapus event.' };
  }
}

export async function deleteEventApi(eventId: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/events/${encodeURIComponent(eventId)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function clearEventsApi(kind?: string): Promise<boolean> {
  try {
    const q = kind ? `?kind=${encodeURIComponent(kind)}` : '';
    const res = await fetch(`/api/events${q}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    return res.ok;
  } catch {
    return false;
  }
}
