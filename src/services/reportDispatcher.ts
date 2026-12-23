import type {
  AlertDeliveryStatus,
  AlertReportSettings,
  IntrusionAlertRecord,
  RoomConfig,
} from '../types';

export type DispatchChannel = 'telegram' | 'whatsapp';

/**
 * Resolve which channels (Telegram and/or WhatsApp) should receive the screenshot report
 * for a given Restricted Area room based on per-room override and global report settings.
 */
export function resolveReportChannels(
  room: RoomConfig,
  settings: AlertReportSettings
): DispatchChannel[] {
  const mode = room.reportChannelMode ?? 'inherit';
  if (mode === 'none') return [];
  if (mode === 'telegram') return ['telegram'];
  if (mode === 'whatsapp') return ['whatsapp'];
  if (mode === 'both') return ['telegram', 'whatsapp'];

  // 'inherit' -> use global default channels when autoSendEnabled is true
  if (!settings.autoSendEnabled) return [];
  const channels: DispatchChannel[] = [];
  if (settings.defaultTelegramEnabled) channels.push('telegram');
  if (settings.defaultWhatsAppEnabled) channels.push('whatsapp');
  return channels;
}

export async function sendAlertScreenshotReport(
  channels: DispatchChannel[],
  settings: AlertReportSettings,
  alert: Pick<
    IntrusionAlertRecord,
    'roomName' | 'floor' | 'personCount' | 'maxConfidence' | 'timestamp' | 'snapshotDataUrl'
  > & { caption?: string; kind?: IntrusionAlertRecord['kind']; missingPpeItems?: string[] }
): Promise<{ ok: boolean; results: AlertDeliveryStatus; error?: string }> {
  try {
    const resp = await fetch('/api/alerts/send-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channels,
        config: settings,
        alert,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    return {
      ok: Boolean(data.ok),
      results: (data.results as AlertDeliveryStatus) ?? {},
      error: data.error,
    };
  } catch (err) {
    return {
      ok: false,
      results: {},
      error:
        err instanceof Error
          ? err.message
          : 'Server backend (port 3888) tidak aktif. Pastikan aplikasi RoomSight berjalan.',
    };
  }
}

/**
 * Generates a lightweight sample test screenshot canvas so users can verify real photo delivery
 * to Telegram / WhatsApp directly from the settings panel.
 */
export function createTestReportSnapshot(): string {
  const c = document.createElement('canvas');
  c.width = 480;
  c.height = 270;
  const ctx = c.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, 480, 270);
  ctx.strokeStyle = '#f43f5e';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, 460, 250);

  ctx.fillStyle = '#f43f5e';
  ctx.font = 'bold 18px Inter, sans-serif';
  ctx.fillText('TEST LAPORAN RESTRICTED AREA', 28, 60);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '14px Inter, sans-serif';
  ctx.fillText('RoomSight Occupancy — Uji Kirim Screenshot', 28, 95);
  ctx.fillStyle = '#38bdf8';
  ctx.font = '13px monospace';
  ctx.fillText(`Waktu: ${new Date().toLocaleString('id-ID')}`, 28, 130);
  ctx.fillText('Status: Koneksi Bot / Gateway Berhasil!', 28, 158);

  return c.toDataURL('image/jpeg', 0.8);
}
