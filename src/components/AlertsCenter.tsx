import React, { useMemo, useState } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  Volume2,
  VolumeX,
  Bell,
  CheckCheck,
  Trash2,
  Download,
  Eye,
  Settings2,
  Clock,
  X,
  AlertTriangle,
  Cpu,
  Activity,
  Send,
  MessageCircle,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import type {
  AlertReportSettings,
  DetectorModelBase,
  IntrusionAlertRecord,
  ReportChannelMode,
  RoomConfig,
  RoomTelemetry,
  WhatsAppProvider,
} from '../types';
import { isRestrictedScheduleActive } from '../data/defaultRooms';
import { playRestrictedAreaAlarm } from '../services/alertAudio';
import {
  createTestReportSnapshot,
  sendAlertScreenshotReport,
  type DispatchChannel,
} from '../services/reportDispatcher';

interface AlertsCenterProps {
  rooms: RoomConfig[];
  telemetryMap: Record<string, RoomTelemetry>;
  alerts: IntrusionAlertRecord[];
  globalAlarmMuted: boolean;
  restrictedModelBase: DetectorModelBase;
  reportSettings: AlertReportSettings;
  onChangeReportSettings: (next: AlertReportSettings) => void;
  onManualSendReport: (alert: IntrusionAlertRecord, channel: DispatchChannel) => Promise<void>;
  onChangeRestrictedModelBase: (model: DetectorModelBase) => void;
  onToggleGlobalMute: () => void;
  onUpdateRoom: (room: RoomConfig) => void;
  onEditRoom: (room: RoomConfig) => void;
  onOpenRoomLiveView: (roomId: string) => void;
  onAcknowledgeAlert: (alertId: string) => void;
  onAcknowledgeAll: () => void;
  onClearAlerts: () => void;
}

export const AlertsCenter: React.FC<AlertsCenterProps> = ({
  rooms,
  telemetryMap,
  alerts,
  globalAlarmMuted,
  restrictedModelBase,
  reportSettings,
  onChangeReportSettings,
  onManualSendReport,
  onChangeRestrictedModelBase,
  onToggleGlobalMute,
  onUpdateRoom,
  onEditRoom,
  onOpenRoomLiveView,
  onAcknowledgeAlert,
  onAcknowledgeAll,
  onClearAlerts,
}) => {
  const [filterKind, setFilterKind] = useState<'all' | 'restricted' | 'motion' | 'capacity' | 'unread'>('all');
  const [zoomSnapshot, setZoomSnapshot] = useState<IntrusionAlertRecord | null>(null);
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [testingChannel, setTestingChannel] = useState<DispatchChannel | null>(null);
  const [testFeedback, setTestFeedback] = useState<{
    channel: DispatchChannel;
    ok: boolean;
    message: string;
  } | null>(null);
  const [sendingAlertKey, setSendingAlertKey] = useState<string | null>(null);

  const updateReport = <K extends keyof AlertReportSettings>(
    key: K,
    value: AlertReportSettings[K]
  ) => {
    onChangeReportSettings({ ...reportSettings, [key]: value });
  };

  const handleTestChannel = async (channel: DispatchChannel) => {
    setTestingChannel(channel);
    setTestFeedback(null);
    const snap = createTestReportSnapshot();
    const res = await sendAlertScreenshotReport([channel], reportSettings, {
      roomName: 'Tes Koneksi Restricted Area',
      floor: 'Sistem RoomSight',
      personCount: 1,
      maxConfidence: 0.96,
      timestamp: Date.now(),
      snapshotDataUrl: snap,
      caption: `✅ Tes Pengiriman Laporan Screenshot RoomSight (${channel === 'telegram' ? 'Telegram' : 'WhatsApp'})\nWaktu: ${new Date().toLocaleString('id-ID')}`,
    });
    const detail = res.results[channel];
    setTestFeedback({
      channel,
      ok: Boolean(detail?.ok ?? res.ok),
      message: detail?.message || res.error || (res.ok ? 'Berhasil terkirim!' : 'Gagal mengirim.'),
    });
    setTestingChannel(null);
  };

  const restrictedRooms = useMemo(() => rooms.filter((r) => r.isRestrictedArea), [rooms]);
  const motionRooms = useMemo(
    () => rooms.filter((r) => r.isRestrictedArea && (r.motionDetectionEnabled ?? true)),
    [rooms]
  );
  const unreadCount = useMemo(() => alerts.filter((a) => !a.acknowledged).length, [alerts]);

  const filteredAlerts = useMemo(() => {
    return alerts.filter((a) => {
      if (filterKind === 'restricted') return a.kind === 'restricted';
      if (filterKind === 'motion') return a.kind === 'motion';
      if (filterKind === 'capacity') return a.kind === 'capacity';
      if (filterKind === 'unread') return !a.acknowledged;
      return true;
    });
  }, [alerts, filterKind]);

  const handleRequestNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const res = await Notification.requestPermission();
    setNotifPerm(res);
  };

  const handleExportAlertsCsv = () => {
    const headers = ['Waktu', 'Jenis', 'Ruangan', 'Lantai', 'Jumlah Orang', 'Kemiripan Maks (%)', 'Status', 'Pesan'];
    const rows = alerts.map((a) =>
      [
        new Date(a.timestamp).toISOString(),
        a.kind === 'restricted'
          ? 'RESTRICTED_AREA'
          : a.kind === 'motion'
          ? 'MOTION_DETECTION'
          : 'CAPACITY',
        `"${a.roomName.replace(/"/g, '""')}"`,
        `"${a.floor.replace(/"/g, '""')}"`,
        a.personCount,
        Math.round(a.maxConfidence * 100),
        a.acknowledged ? 'DITINJAU' : 'BELUM_DITINJAU',
        `"${a.message.replace(/"/g, '""')}"`,
      ].join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `restricted-alerts-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Top Controls & Status Bar */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-rose-500/15 text-rose-400 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">
              Menu Peringatan & Area Terlarang (Restricted Area)
            </h2>
            <p className="text-xs text-slate-400">
              {restrictedRooms.length} CCTV Restricted Area · {motionRooms.length} CCTV Deteksi Pergerakan ·{' '}
              <span className={unreadCount > 0 ? 'text-rose-300 font-semibold' : 'text-emerald-300'}>
                {unreadCount} peringatan belum ditinjau
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Dedicated AI Model Accuracy Selector for Restricted Area */}
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-surface-950 border border-rose-500/35 text-xs">
            <Cpu className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span className="text-slate-400 hidden sm:inline">Model Restricted:</span>
            <select
              value={restrictedModelBase}
              onChange={(e) => onChangeRestrictedModelBase(e.target.value as DetectorModelBase)}
              title="Pilih akurasi model AI khusus untuk kamera Restricted Area"
              className="bg-transparent text-rose-200 font-medium text-xs focus:outline-none"
            >
              <option value="mobilenet_v2" className="bg-surface-900 text-white">
                Akurat (MobileNetV2)
              </option>
              <option value="lite_mobilenet_v2" className="bg-surface-900 text-white">
                Ringan (Lite · Cepat)
              </option>
            </select>
          </div>

          <button
            type="button"
            onClick={onToggleGlobalMute}
            className={`px-3 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition ${
              globalAlarmMuted
                ? 'bg-slate-800 border-slate-700 text-slate-400'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
            }`}
          >
            {globalAlarmMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            {globalAlarmMuted ? 'Alarm Dibungkam' : 'Alarm Suara Aktif'}
          </button>

          <button
            type="button"
            onClick={() => playRestrictedAreaAlarm()}
            className="px-3 py-1.5 rounded-xl bg-surface-950 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 transition"
          >
            Tes Suara Alarm
          </button>

          {notifPerm !== 'unsupported' && (
            <button
              type="button"
              onClick={handleRequestNotifications}
              disabled={notifPerm === 'granted'}
              className={`px-3 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition ${
                notifPerm === 'granted'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-surface-950 hover:bg-slate-800 border-slate-700 text-slate-200'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              {notifPerm === 'granted'
                ? 'Notifikasi Desktop Aktif'
                : notifPerm === 'denied'
                ? 'Notifikasi Diblokir Browser'
                : 'Aktifkan Notifikasi Desktop'}
            </button>
          )}
        </div>
      </section>

      {/* Screenshot Report Dispatch Config: WhatsApp (WA) & Telegram */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400">
              <Send className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                Pengiriman Laporan Screenshot Restricted Area (WhatsApp / Telegram)
              </h3>
              <p className="text-xs text-slate-400">
                Kirim foto bukti otomatis saat manusia bergerak terdeteksi di area Restricted — bisa pilih Telegram, WA, atau keduanya
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-surface-950 border border-slate-700 text-xs font-semibold text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={reportSettings.autoSendEnabled}
              onChange={(e) => updateReport('autoSendEnabled', e.target.checked)}
              className="rounded accent-cyan-400"
            />
            Kirim Otomatis Saat Intrusi
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Telegram Card */}
          <div
            className={`p-4 rounded-xl border space-y-3 transition ${
              reportSettings.defaultTelegramEnabled
                ? 'bg-sky-950/15 border-sky-500/40'
                : 'bg-surface-950/70 border-slate-800'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Send className="w-4 h-4 text-sky-400" />
                <span className="text-xs font-bold text-white">Telegram Bot (Gratis & Instan)</span>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={reportSettings.defaultTelegramEnabled}
                  onChange={(e) => updateReport('defaultTelegramEnabled', e.target.checked)}
                  className="rounded accent-sky-400"
                />
                Aktifkan
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Bot Token (dari @BotFather)
                </label>
                <input
                  type="password"
                  value={reportSettings.telegramBotToken}
                  onChange={(e) => updateReport('telegramBotToken', e.target.value)}
                  placeholder="123456789:AAH..."
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface-900 border border-slate-700 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Chat ID / Group ID (pisah koma jika &gt;1)
                </label>
                <input
                  type="text"
                  value={reportSettings.telegramChatId}
                  onChange={(e) => updateReport('telegramChatId', e.target.value)}
                  placeholder="-1001234567890"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface-900 border border-slate-700 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[10px] text-slate-500">
                Mengirim foto JPEG + caption lokasi & waktu via Telegram Bot API
              </span>
              <button
                type="button"
                disabled={testingChannel === 'telegram'}
                onClick={() => handleTestChannel('telegram')}
                className="px-2.5 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 text-[11px] font-semibold flex items-center gap-1.5 shrink-0 disabled:opacity-50"
              >
                {testingChannel === 'telegram' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3 h-3" />
                )}
                Tes Kirim Telegram
              </button>
            </div>
          </div>

          {/* WhatsApp Card */}
          <div
            className={`p-4 rounded-xl border space-y-3 transition ${
              reportSettings.defaultWhatsAppEnabled
                ? 'bg-emerald-950/15 border-emerald-500/40'
                : 'bg-surface-950/70 border-slate-800'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-emerald-400" />
                <span className="text-xs font-bold text-white">WhatsApp (WA) Gateway</span>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={reportSettings.defaultWhatsAppEnabled}
                  onChange={(e) => updateReport('defaultWhatsAppEnabled', e.target.checked)}
                  className="rounded accent-emerald-400"
                />
                Aktifkan
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Provider / Gateway WA</label>
                <select
                  value={reportSettings.waProvider}
                  onChange={(e) => updateReport('waProvider', e.target.value as WhatsAppProvider)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-400"
                >
                  <option value="fonnte">Fonnte API (api.fonnte.com)</option>
                  <option value="cloud_api">WhatsApp Cloud API (Meta)</option>
                  <option value="webhook">Webhook / WAHA / Custom Server</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Nomor / Group WA Tujuan
                </label>
                <input
                  type="text"
                  value={reportSettings.waTarget}
                  onChange={(e) => updateReport('waTarget', e.target.value)}
                  placeholder="6281234567890"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface-900 border border-slate-700 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  {reportSettings.waProvider === 'webhook'
                    ? 'API Key / Bearer Token (opsional)'
                    : 'API Token'}
                </label>
                <input
                  type="password"
                  value={reportSettings.waToken}
                  onChange={(e) => updateReport('waToken', e.target.value)}
                  placeholder="Token gateway WA..."
                  className="w-full px-2.5 py-1.5 rounded-lg bg-surface-900 border border-slate-700 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
                />
              </div>

              {reportSettings.waProvider === 'cloud_api' && (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Phone Number ID (Meta)
                  </label>
                  <input
                    type="text"
                    value={reportSettings.waPhoneNumberId}
                    onChange={(e) => updateReport('waPhoneNumberId', e.target.value)}
                    placeholder="1092837465..."
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface-900 border border-slate-700 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>
              )}

              {reportSettings.waProvider === 'webhook' && (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    URL Endpoint Webhook / WAHA
                  </label>
                  <input
                    type="text"
                    value={reportSettings.waWebhookUrl}
                    onChange={(e) => updateReport('waWebhookUrl', e.target.value)}
                    placeholder="http://localhost:3000/api/sendImage"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface-900 border border-slate-700 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[10px] text-slate-500">
                Screenshot dikirim sebagai lampiran gambar + detail lokasi
              </span>
              <button
                type="button"
                disabled={testingChannel === 'whatsapp'}
                onClick={() => handleTestChannel('whatsapp')}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold flex items-center gap-1.5 shrink-0 disabled:opacity-50"
              >
                {testingChannel === 'whatsapp' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <MessageCircle className="w-3 h-3" />
                )}
                Tes Kirim WA
              </button>
            </div>
          </div>
        </div>

        {testFeedback && (
          <div
            className={`p-2.5 rounded-xl border text-xs flex items-center gap-2 ${
              testFeedback.ok
                ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
            }`}
          >
            {testFeedback.ok ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>
              <strong className="uppercase mr-1">{testFeedback.channel}:</strong>
              {testFeedback.message}
            </span>
          </div>
        )}
      </section>

      {/* Quick Restricted Area Manager for All CCTVs */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Pilih CCTV Restricted Area (Logika: Kemiripan Manusia + Deteksi Gerakan)
            </h3>
            <p className="text-xs text-slate-400">
              Deteksi gerakan hanya berjalan pada kamera Restricted Area — jika objek diam atau bukan manusia, alert diabaikan
            </p>
          </div>
          <span className="text-xs text-slate-400">
            Restricted: <strong className="text-rose-300">{restrictedRooms.length}</strong> · Dengan Filter Gerak:{' '}
            <strong className="text-orange-300">{motionRooms.length}</strong>
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {rooms.map((room) => {
            const tele = telemetryMap[room.id];
            const count = room.enabled ? tele?.personCount ?? 0 : 0;
            const movingIntruderCount = room.enabled ? tele?.restrictedMovingCount ?? 0 : 0;
            const armed = isRestrictedScheduleActive(room);
            const intruding = room.enabled && armed && movingIntruderCount > 0;

            return (
              <div
                key={room.id}
                className={`p-3.5 rounded-xl border flex flex-col gap-3 transition ${
                  intruding
                    ? 'bg-rose-950/30 border-rose-500/70'
                    : room.isRestrictedArea
                    ? 'bg-rose-950/10 border-rose-500/30'
                    : 'bg-surface-950/80 border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          intruding
                            ? 'bg-rose-500 animate-ping'
                            : room.isRestrictedArea
                            ? 'bg-emerald-400'
                            : 'bg-slate-600'
                        }`}
                      />
                      <h4 className="text-xs font-semibold text-white truncate">{room.name}</h4>
                      <span className="text-[11px] text-slate-500">({room.floor})</span>
                    </div>
                    <div className="flex items-center gap-2 mt-1 text-[11px]">
                      <span className="uppercase font-mono text-slate-400">{room.sourceType}</span>
                      <span>·</span>
                      {intruding ? (
                        <span className="text-rose-300 font-semibold">
                          ⚠️ INTRUSI AKTIF: {movingIntruderCount} orang bergerak terdeteksi!
                        </span>
                      ) : room.isRestrictedArea ? (
                        <span className="text-emerald-300">
                          {armed
                            ? count > 0
                              ? `Aman (${count} objek statis — tidak bergerak, diabaikan)`
                              : 'Terjaga (Syarat: Kemiripan + Bergerak)'
                            : 'Di luar jam pengawasan'}
                        </span>
                      ) : (
                        <span className="text-slate-500">Mode okupansi normal ({count} org)</span>
                      )}
                    </div>
                  </div>

                  {/* Master Restricted Area Toggle (Motion toggle only shown when Restricted Area is ON) */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {room.isRestrictedArea && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateRoom({
                            ...room,
                            motionDetectionEnabled: !(room.motionDetectionEnabled ?? true),
                            motionSensitivity: room.motionSensitivity ?? 0.5,
                          })
                        }
                        className={`px-2 py-1 rounded-lg border text-[11px] font-semibold transition flex items-center gap-1 ${
                          room.motionDetectionEnabled ?? true
                            ? 'bg-orange-500/20 border-orange-500/50 text-orange-200'
                            : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                        }`}
                      >
                        <Activity className="w-3 h-3" />
                        {room.motionDetectionEnabled ?? true ? 'Gerak ON' : 'Gerak OFF'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        const nextRestricted = !room.isRestrictedArea;
                        onUpdateRoom({
                          ...room,
                          isRestrictedArea: nextRestricted,
                          motionDetectionEnabled: nextRestricted
                            ? room.motionDetectionEnabled ?? true
                            : false,
                          motionSensitivity: room.motionSensitivity ?? 0.5,
                          alertSoundEnabled: room.alertSoundEnabled ?? true,
                          restrictedSchedule: room.restrictedSchedule ?? 'always',
                          restrictedStartTime: room.restrictedStartTime ?? '18:00',
                          restrictedEndTime: room.restrictedEndTime ?? '07:00',
                          alertCooldownSec: room.alertCooldownSec ?? 15,
                        });
                      }}
                      className={`px-2 py-1 rounded-lg border text-[11px] font-semibold transition ${
                        room.isRestrictedArea
                          ? 'bg-rose-500/20 border-rose-500/50 text-rose-200'
                          : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                      }`}
                    >
                      {room.isRestrictedArea ? 'Restricted ON' : 'Restricted OFF'}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2">
                    {room.isRestrictedArea && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateRoom({
                              ...room,
                              restrictedSchedule:
                                room.restrictedSchedule === 'scheduled' ? 'always' : 'scheduled',
                            })
                          }
                          className="px-2 py-1 rounded-lg bg-surface-900 border border-slate-700 text-slate-300 hover:text-white flex items-center gap-1"
                        >
                          <Clock className="w-3 h-3 text-rose-400" />
                          {room.restrictedSchedule === 'scheduled'
                            ? `${room.restrictedStartTime || '18:00'}–${room.restrictedEndTime || '07:00'}`
                            : '24 Jam'}
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            onUpdateRoom({
                              ...room,
                              alertSoundEnabled: !(room.alertSoundEnabled ?? true),
                            })
                          }
                          className={`px-2 py-1 rounded-lg border flex items-center gap-1 ${
                            room.alertSoundEnabled ?? true
                              ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                              : 'bg-surface-900 border-slate-700 text-slate-500'
                          }`}
                        >
                          {room.alertSoundEnabled ?? true ? (
                            <Volume2 className="w-3 h-3" />
                          ) : (
                            <VolumeX className="w-3 h-3" />
                          )}
                          Suara
                        </button>

                        <select
                          value={room.restrictedModelBase ?? 'inherit'}
                          onChange={(e) =>
                            onUpdateRoom({
                              ...room,
                              restrictedModelBase: e.target.value as DetectorModelBase | 'inherit',
                            })
                          }
                          title="Pilih akurasi model AI khusus kamera Restricted Area ini"
                          className="px-2 py-1 rounded-lg bg-surface-900 border border-slate-700 text-slate-200 text-[11px] focus:outline-none focus:border-rose-400"
                        >
                          <option value="inherit">
                            AI: Default ({restrictedModelBase === 'mobilenet_v2' ? 'Akurat' : 'Ringan'})
                          </option>
                          <option value="mobilenet_v2">AI: Akurat (MobileNetV2)</option>
                          <option value="lite_mobilenet_v2">AI: Ringan (Lite)</option>
                        </select>
                      </>
                    )}

                    {room.isRestrictedArea && (room.motionDetectionEnabled ?? true) && (
                      <select
                        value={String(room.motionSensitivity ?? 0.5)}
                        onChange={(e) =>
                          onUpdateRoom({
                            ...room,
                            motionSensitivity: Number(e.target.value),
                          })
                        }
                        title="Sensitivitas deteksi pergerakan khusus Restricted Area"
                        className="px-2 py-1 rounded-lg bg-surface-900 border border-orange-500/40 text-orange-200 text-[11px] focus:outline-none focus:border-orange-400"
                      >
                        <option value="0.25">Gerak: Rendah (25%)</option>
                        <option value="0.5">Gerak: Sedang (50%)</option>
                        <option value="0.75">Gerak: Tinggi (75%)</option>
                        <option value="0.9">Gerak: Sangat Sensitif (90%)</option>
                      </select>
                    )}

                    {room.isRestrictedArea && (
                      <select
                        value={room.reportChannelMode ?? 'inherit'}
                        onChange={(e) =>
                          onUpdateRoom({
                            ...room,
                            reportChannelMode: e.target.value as ReportChannelMode,
                          })
                        }
                        title="Pilih tujuan pengiriman screenshot untuk area Restricted ini"
                        className="px-2 py-1 rounded-lg bg-surface-900 border border-sky-500/40 text-sky-200 text-[11px] focus:outline-none focus:border-sky-400"
                      >
                        <option value="inherit">Laporan: Default</option>
                        <option value="telegram">Laporan: Telegram</option>
                        <option value="whatsapp">Laporan: WA</option>
                        <option value="both">Laporan: WA + Telegram</option>
                        <option value="none">Laporan: Mati</option>
                      </select>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenRoomLiveView(room.id)}
                      className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-200 flex items-center gap-1 font-medium"
                    >
                      <Eye className="w-3 h-3" />
                      Buka Live View
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditRoom(room)}
                      className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                      title="Edit jadwal & pengaturan lengkap"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Alert History with Evidence Snapshots */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `Semua (${alerts.length})` },
                {
                  id: 'restricted',
                  label: `Restricted Area (${alerts.filter((a) => a.kind === 'restricted').length})`,
                },
                {
                  id: 'motion',
                  label: `Deteksi Gerakan (${alerts.filter((a) => a.kind === 'motion').length})`,
                },
                {
                  id: 'capacity',
                  label: `Kapasitas (${alerts.filter((a) => a.kind === 'capacity').length})`,
                },
                { id: 'unread', label: `Belum Ditinjau (${unreadCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterKind(tab.id)}
                className={`px-2.5 py-1 rounded-xl text-xs font-medium border transition ${
                  filterKind === tab.id
                    ? 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                    : 'bg-surface-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onAcknowledgeAll}
                className="px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs text-emerald-200 flex items-center gap-1.5"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Tandai Semua Ditinjau
              </button>
            )}
            <button
              type="button"
              onClick={handleExportAlertsCsv}
              disabled={alerts.length === 0}
              className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-xs text-slate-200 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            {alerts.length > 0 && (
              <button
                type="button"
                onClick={onClearAlerts}
                className="px-2.5 py-1.5 rounded-xl bg-surface-950 hover:bg-rose-500/15 border border-slate-800 hover:border-rose-500/35 text-xs text-slate-400 hover:text-rose-300 flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Bersihkan
              </button>
            )}
          </div>
        </div>

        {filteredAlerts.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <ShieldCheck className="w-8 h-8 text-emerald-400/70 mx-auto" />
            <p className="text-xs text-slate-400">
              Belum ada peringatan pada filter ini. Kamera Restricted Area sedang memantau di latar belakang.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
            {filteredAlerts.map((alert) => (
              <div
                key={alert.id}
                className={`p-3 rounded-xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 transition ${
                  !alert.acknowledged
                    ? alert.kind === 'restricted'
                      ? 'bg-rose-950/25 border-rose-500/50'
                      : alert.kind === 'motion'
                      ? 'bg-orange-950/25 border-orange-500/50'
                      : 'bg-amber-950/20 border-amber-500/40'
                    : 'bg-surface-950/70 border-slate-800/90 opacity-80'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  {alert.snapshotDataUrl ? (
                    <button
                      type="button"
                      onClick={() => setZoomSnapshot(alert)}
                      className={`w-28 aspect-video rounded-lg overflow-hidden border bg-black shrink-0 hover:opacity-90 transition ${
                        alert.kind === 'motion' ? 'border-orange-500/50' : 'border-rose-500/40'
                      }`}
                      title="Klik untuk memperbesar foto bukti"
                    >
                      <img
                        src={alert.snapshotDataUrl}
                        alt={`Bukti ${alert.roomName}`}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ) : (
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        alert.kind === 'restricted'
                          ? 'bg-rose-500/20 text-rose-400'
                          : alert.kind === 'motion'
                          ? 'bg-orange-500/20 text-orange-400'
                          : 'bg-amber-500/20 text-amber-400'
                      }`}
                    >
                      {alert.kind === 'restricted' ? (
                        <ShieldAlert className="w-5 h-5" />
                      ) : alert.kind === 'motion' ? (
                        <Activity className="w-5 h-5" />
                      ) : (
                        <AlertTriangle className="w-5 h-5" />
                      )}
                    </div>
                  )}

                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          alert.kind === 'restricted'
                            ? 'bg-rose-500/25 text-rose-200 border border-rose-500/40'
                            : alert.kind === 'motion'
                            ? 'bg-orange-500/25 text-orange-200 border border-orange-500/40'
                            : 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                        }`}
                      >
                        {alert.kind === 'restricted'
                          ? 'Restricted Area'
                          : alert.kind === 'motion'
                          ? 'Deteksi Gerakan'
                          : 'Kapasitas'}
                      </span>
                      <span className="text-xs font-semibold text-white">{alert.roomName}</span>
                      <span className="text-[11px] text-slate-500">({alert.floor})</span>
                      {!alert.acknowledged && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-600 text-[9px] font-bold text-white uppercase">
                          Baru
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-300">{alert.message}</p>
                    <p className="text-[11px] text-slate-500 font-mono">
                      {new Date(alert.timestamp).toLocaleString('id-ID')}
                      {alert.maxConfidence > 0
                        ? ` · Kemiripan maks: ${Math.round(alert.maxConfidence * 100)}%`
                        : ''}
                    </p>
                    {alert.deliveryStatus && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {alert.deliveryStatus.telegram && (
                          <span
                            title={alert.deliveryStatus.telegram.message}
                            className={`px-1.5 py-0.5 rounded text-[10px] border ${
                              alert.deliveryStatus.telegram.ok
                                ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                                : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                            }`}
                          >
                            Telegram {alert.deliveryStatus.telegram.ok ? '✓' : '✗'}
                          </span>
                        )}
                        {alert.deliveryStatus.whatsapp && (
                          <span
                            title={alert.deliveryStatus.whatsapp.message}
                            className={`px-1.5 py-0.5 rounded text-[10px] border ${
                              alert.deliveryStatus.whatsapp.ok
                                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                            }`}
                          >
                            WA {alert.deliveryStatus.whatsapp.ok ? '✓' : '✗'}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0 self-end sm:self-center">
                  {alert.kind === 'restricted' && (
                    <>
                      <button
                        type="button"
                        disabled={sendingAlertKey === `${alert.id}-telegram`}
                        onClick={async () => {
                          setSendingAlertKey(`${alert.id}-telegram`);
                          await onManualSendReport(alert, 'telegram');
                          setSendingAlertKey(null);
                        }}
                        title="Kirim screenshot ini ke Telegram"
                        className="px-2 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-[11px] text-sky-200 flex items-center gap-1 disabled:opacity-50"
                      >
                        <Send className="w-3 h-3" />
                        Telegram
                      </button>
                      <button
                        type="button"
                        disabled={sendingAlertKey === `${alert.id}-whatsapp`}
                        onClick={async () => {
                          setSendingAlertKey(`${alert.id}-whatsapp`);
                          await onManualSendReport(alert, 'whatsapp');
                          setSendingAlertKey(null);
                        }}
                        title="Kirim screenshot ini ke WhatsApp"
                        className="px-2 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[11px] text-emerald-200 flex items-center gap-1 disabled:opacity-50"
                      >
                        <MessageCircle className="w-3 h-3" />
                        WA
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenRoomLiveView(alert.roomId)}
                    className="px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-xs text-cyan-200 flex items-center gap-1"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Live View
                  </button>
                  {!alert.acknowledged && (
                    <button
                      type="button"
                      onClick={() => onAcknowledgeAlert(alert.id)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200"
                    >
                      Tandai Ditinjau
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Evidence Snapshot Lightbox */}
      {zoomSnapshot && (
        <div
          onClick={() => setZoomSnapshot(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-surface-900 border border-rose-500/40 rounded-2xl overflow-hidden shadow-2xl"
          >
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Bukti Deteksi Restricted Area — {zoomSnapshot.roomName}
                </h3>
                <p className="text-xs text-slate-400">
                  {new Date(zoomSnapshot.timestamp).toLocaleString('id-ID')} · {zoomSnapshot.personCount} orang terdeteksi
                </p>
              </div>
              <button
                type="button"
                onClick={() => setZoomSnapshot(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-black p-2">
              {zoomSnapshot.snapshotDataUrl && (
                <img
                  src={zoomSnapshot.snapshotDataUrl}
                  alt={zoomSnapshot.roomName}
                  className="w-full max-h-[65vh] object-contain rounded"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
