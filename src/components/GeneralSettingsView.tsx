import React, { useMemo, useRef, useState } from 'react';
import {
  Settings,
  Upload,
  Trash2,
  RotateCcw,
  Type,
  Tag,
  Layout,
  Palette,
  ShieldCheck,
  ShieldAlert,
  Check,
  Download,
  HardDrive,
  Cpu,
  Volume2,
  VolumeX,
  Bell,
  Send,
  MessageCircle,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Music,
  Square,
  HardHat,
  X,
} from 'lucide-react';
import type {
  AlarmSoundMode,
  AlertReportSettings,
  BrandColorId,
  DetectorModelBase,
  GeneralSettings,
  IntrusionAlertRecord,
  RoomConfig,
  WhatsAppProvider,
} from '../types';
import {
  BRAND_COLOR_CLASSES,
  DEFAULT_GENERAL_SETTINGS,
} from '../data/defaultSettings';
import { BRAND_ICON_OPTIONS, BrandLogo } from './BrandLogo';
import { playRestrictedAreaAlarm, stopRestrictedAreaAlarm } from '../services/alertAudio';
import {
  createTestReportSnapshot,
  sendAlertScreenshotReport,
  type DispatchChannel,
} from '../services/reportDispatcher';
import {
  deletePpeModelApi,
  downloadPpePresetApi,
  getRoomRequiredPpe,
  PPE_ITEM_META,
  uploadPpeModelApi,
  type PpeEngineStatus,
} from '../services/ppeApi';

interface GeneralSettingsViewProps {
  settings: GeneralSettings;
  rooms: RoomConfig[];
  alerts: IntrusionAlertRecord[];
  globalAlarmMuted: boolean;
  restrictedModelBase: DetectorModelBase;
  ppeStatus: PpeEngineStatus;
  onRefreshPpeStatus: () => void;
  reportSettings: AlertReportSettings;
  onChangeReportSettings: (next: AlertReportSettings) => void;
  onChangeRestrictedModelBase: (model: DetectorModelBase) => void;
  onToggleGlobalMute: () => void;
  onChange: (next: GeneralSettings) => void;
  onReset: () => void;
  onExportFullBackup: () => void;
  onImportFullBackup: (jsonText: string) => { ok: boolean; message: string };
}

function resizeLogoFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    // Keep SVG crisp as direct Data URL
    if (file.type === 'image/svg+xml') {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Gagal membaca file SVG.'));
      reader.readAsDataURL(file);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(32, Math.round(img.width * scale));
        const h = Math.max(32, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('Format gambar logo tidak valid.'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });
}

export const GeneralSettingsView: React.FC<GeneralSettingsViewProps> = ({
  settings,
  rooms,
  alerts,
  globalAlarmMuted,
  restrictedModelBase,
  ppeStatus,
  onRefreshPpeStatus,
  reportSettings,
  onChangeReportSettings,
  onChangeRestrictedModelBase,
  onToggleGlobalMute,
  onChange,
  onReset,
  onExportFullBackup,
  onImportFullBackup,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [backupFeedback, setBackupFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [savedPulse, setSavedPulse] = useState(false);
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [testingChannel, setTestingChannel] = useState<DispatchChannel | null>(null);
  const [testFeedback, setTestFeedback] = useState<{
    channel: DispatchChannel;
    ok: boolean;
    message: string;
  } | null>(null);
  const [alarmUploadError, setAlarmUploadError] = useState<string | null>(null);
  const alarmFileInputRef = useRef<HTMLInputElement | null>(null);
  const onnxFileInputRef = useRef<HTMLInputElement | null>(null);
  const [ppeActionBusy, setPpeActionBusy] = useState(false);
  const [ppeActionError, setPpeActionError] = useState<string | null>(null);

  const alarmMode: AlarmSoundMode = reportSettings.alarmSoundMode ?? 'default';
  const alarmVolume = typeof reportSettings.alarmVolume === 'number' ? reportSettings.alarmVolume : 0.85;

  const handleDownloadPresetModel = async (presetId: string) => {
    setPpeActionError(null);
    setPpeActionBusy(true);
    const res = await downloadPpePresetApi({ presetId });
    setPpeActionBusy(false);
    if (!res.ok) {
      setPpeActionError(res.error || 'Gagal mengunduh model ONNX.');
    }
    onRefreshPpeStatus();
  };

  const handleUploadOnnxModel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPpeActionError(null);
    if (!file.name.toLowerCase().endsWith('.onnx')) {
      setPpeActionError('Pilih file model YOLO berformat .onnx');
      e.target.value = '';
      return;
    }
    setPpeActionBusy(true);
    const res = await uploadPpeModelApi(file);
    setPpeActionBusy(false);
    e.target.value = '';
    if (!res.ok) {
      setPpeActionError(res.error || 'Gagal mengunggah file .onnx ke server.');
    } else {
      onRefreshPpeStatus();
    }
  };

  const handleDeleteOnnxModel = async () => {
    setPpeActionError(null);
    setPpeActionBusy(true);
    const res = await deletePpeModelApi();
    setPpeActionBusy(false);
    if (!res.ok) {
      setPpeActionError(res.error || 'Gagal menghapus model ONNX.');
    }
    onRefreshPpeStatus();
  };

  const handleUploadAlarmSound = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAlarmUploadError(null);

    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|ogg|m4a|webm|aac)$/i.test(file.name)) {
      setAlarmUploadError('Pilih file audio yang valid (MP3, WAV, OGG, M4A, atau WebM).');
      e.target.value = '';
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setAlarmUploadError('Ukuran file audio maksimal 4 MB agar cepat tersinkron ke server.');
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : null;
      if (!dataUrl) {
        setAlarmUploadError('Gagal membaca file audio.');
        return;
      }
      onChangeReportSettings({
        ...reportSettings,
        alarmSoundMode: 'custom',
        customAlarmDataUrl: dataUrl,
        customAlarmFileName: file.name,
      });
    };
    reader.onerror = () => {
      setAlarmUploadError('Gagal membaca file audio dari perangkat.');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRemoveCustomAlarm = () => {
    stopRestrictedAreaAlarm();
    onChangeReportSettings({
      ...reportSettings,
      alarmSoundMode: 'default',
      customAlarmDataUrl: null,
      customAlarmFileName: null,
    });
  };

  const restrictedRoomsCount = useMemo(() => rooms.filter((r) => r.isRestrictedArea).length, [rooms]);
  const ppeRoomsCount = useMemo(() => rooms.filter((r) => getRoomRequiredPpe(r).length > 0).length, [rooms]);
  const unreadCount = useMemo(() => alerts.filter((a) => !a.acknowledged).length, [alerts]);

  const updateReport = <K extends keyof AlertReportSettings>(
    key: K,
    value: AlertReportSettings[K]
  ) => {
    onChangeReportSettings({ ...reportSettings, [key]: value });
  };

  const handleRequestNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const res = await Notification.requestPermission();
    setNotifPerm(res);
  };

  const handleTestChannel = async (channel: DispatchChannel) => {
    setTestingChannel(channel);
    setTestFeedback(null);
    const snap = createTestReportSnapshot();
    const res = await sendAlertScreenshotReport([channel], reportSettings, {
      roomName: 'Tes Koneksi Laporan Peringatan',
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

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = onImportFullBackup(text);
      setBackupFeedback(res);
    } catch {
      setBackupFeedback({ ok: false, message: 'Gagal membaca file backup JSON.' });
    } finally {
      e.target.value = '';
    }
  };

  const updateField = <K extends keyof GeneralSettings>(key: K, value: GeneralSettings[K]) => {
    onChange({ ...settings, [key]: value });
    setSavedPulse(true);
    setTimeout(() => setSavedPulse(false), 1200);
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    if (!file.type.startsWith('image/')) {
      setUploadError('Pilih file gambar (PNG, JPG, SVG, atau WebP).');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setUploadError('Ukuran file maksimal 4 MB.');
      return;
    }
    try {
      const dataUrl = await resizeLogoFileToDataUrl(file);
      onChange({
        ...settings,
        logoType: 'custom',
        customLogoDataUrl: dataUrl,
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Gagal memuat logo.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Header & Live Branding Preview */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-cyan-500/15 text-cyan-400 flex items-center justify-center">
            <Settings className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">Setting</h2>
            <p className="text-xs text-slate-400">
              Atur peringatan & area terlarang, suara alarm, model AI APD, laporan Telegram/WhatsApp, logo, serta penamaan label dashboard
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {savedPulse && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-xs">
              <Check className="w-3.5 h-3.5" />
              Tersimpan otomatis
            </span>
          )}
          <button
            type="button"
            onClick={onReset}
            className="px-3 py-1.5 rounded-xl bg-surface-950 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300 hover:text-white flex items-center gap-1.5 transition"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset ke Default
          </button>
        </div>
      </section>

      {/* Moved from Peringatan: Menu Peringatan & Area Terlarang (Restricted Area) */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-rose-500/15 text-rose-400 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white">
              Menu Peringatan & Area Terlarang (Restricted Area)
            </h3>
            <p className="text-xs text-slate-400">
              {restrictedRoomsCount} CCTV Restricted Area · {ppeRoomsCount} CCTV Wajib APD/K3 ·{' '}
              <span className={unreadCount > 0 ? 'text-rose-300 font-semibold' : 'text-emerald-300'}>
                {unreadCount} peringatan belum ditinjau
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
            onClick={() => playRestrictedAreaAlarm(reportSettings)}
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

      {/* Moved from Peringatan: Custom Alarm Sound Configuration (Upload Own Audio + Built-in Presets) */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400">
              <Music className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                Suara Alarm Peringatan (Bisa Upload Suara Sendiri)
              </h3>
              <p className="text-xs text-slate-400">
                Pilih nada alarm bawaan atau upload file audio sendiri (MP3 / WAV / OGG / M4A, maks 4 MB) — otomatis tersimpan global di server
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => playRestrictedAreaAlarm(reportSettings)}
              className="px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <Volume2 className="w-3.5 h-3.5" />
              Putar Tes
            </button>
            <button
              type="button"
              onClick={() => stopRestrictedAreaAlarm()}
              className="px-2.5 py-1.5 rounded-xl bg-surface-950 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-medium flex items-center gap-1 transition"
            >
              <Square className="w-3 h-3" />
              Stop
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
          <div className="lg:col-span-5 flex flex-wrap gap-1.5">
            {(
              [
                { id: 'default', label: 'Beep Standar' },
                { id: 'siren', label: 'Sirine Darurat' },
                { id: 'bell', label: 'Bel Peringatan' },
                { id: 'custom', label: 'Suara Upload Sendiri' },
              ] as { id: AlarmSoundMode; label: string }[]
            ).map((opt) => {
              const disabled = opt.id === 'custom' && !reportSettings.customAlarmDataUrl;
              const active = alarmMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => updateReport('alarmSoundMode', opt.id)}
                  className={`px-2.5 py-1.5 rounded-xl border text-xs font-medium transition ${
                    active
                      ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                      : disabled
                      ? 'bg-surface-950/60 border-slate-800 text-slate-600 cursor-not-allowed'
                      : 'bg-surface-950 border-slate-700 text-slate-300 hover:text-white hover:border-slate-600'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-4 flex flex-wrap items-center gap-2">
            <input
              ref={alarmFileInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.ogg,.m4a,.webm"
              onChange={handleUploadAlarmSound}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => alarmFileInputRef.current?.click()}
              className="px-3 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <Upload className="w-3.5 h-3.5" />
              {reportSettings.customAlarmDataUrl ? 'Ganti File Audio' : 'Upload Suara Alarm'}
            </button>

            {reportSettings.customAlarmDataUrl && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-950 border border-slate-800 text-[11px] text-slate-300 max-w-[190px]">
                <Music className="w-3 h-3 text-cyan-400 shrink-0" />
                <span className="truncate" title={reportSettings.customAlarmFileName || 'Suara kustom'}>
                  {reportSettings.customAlarmFileName || 'custom-alarm.mp3'}
                </span>
                <button
                  type="button"
                  onClick={handleRemoveCustomAlarm}
                  title="Hapus suara kustom"
                  className="text-slate-500 hover:text-rose-400 ml-0.5 shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>

          <div className="lg:col-span-3 flex items-center gap-2.5 bg-surface-950 px-3 py-1.5 rounded-xl border border-slate-800">
            <Volume2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="text-[11px] text-slate-400 shrink-0">Volume</span>
            <input
              type="range"
              min={10}
              max={100}
              step={5}
              value={Math.round(alarmVolume * 100)}
              onChange={(e) => updateReport('alarmVolume', Number(e.target.value) / 100)}
              className="flex-1 accent-amber-400"
            />
            <span className="text-[11px] font-mono text-amber-300 w-8 text-right">
              {Math.round(alarmVolume * 100)}%
            </span>
          </div>
        </div>

        {alarmUploadError && (
          <p className="text-xs text-rose-300 flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            {alarmUploadError}
          </p>
        )}
      </section>

      {/* Moved from Peringatan: Server-Side ONNX YOLO PPE / APD Model Manager */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400">
              <HardHat className="w-4 h-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-white">
                  Model AI Deteksi APD / K3 (ONNX YOLO di Server)
                </h3>
                <span
                  className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${
                    ppeStatus.modelLoaded
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : ppeStatus.downloadState.status === 'downloading'
                      ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300 animate-pulse'
                      : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  }`}
                >
                  {ppeStatus.modelLoaded
                    ? `ONNX Aktif · ${ppeStatus.modelSizeMb} MB`
                    : ppeStatus.downloadState.status === 'downloading'
                    ? `Mengunduh ${ppeStatus.downloadState.percent}%...`
                    : 'Belum Terpasang (Fallback Helm Saja)'}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Pasang model YOLOv8 ONNX di server untuk deteksi akurat <strong className="text-slate-200">Kacamata Kerja, Helm, Rompi Safety, Masker, & Sarung Tangan</strong> (pilih APD wajib per kamera di tab Live View)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={onnxFileInputRef}
              type="file"
              accept=".onnx"
              onChange={handleUploadOnnxModel}
              className="hidden"
            />
            <button
              type="button"
              disabled={ppeActionBusy || ppeStatus.downloadState.status === 'downloading'}
              onClick={() => onnxFileInputRef.current?.click()}
              className="px-3 py-1.5 rounded-xl bg-surface-950 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 font-medium flex items-center gap-1.5 disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5 text-cyan-400" />
              Upload .onnx Sendiri
            </button>
            {ppeStatus.modelLoaded && (
              <button
                type="button"
                disabled={ppeActionBusy}
                onClick={handleDeleteOnnxModel}
                className="px-2.5 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 text-xs font-medium flex items-center gap-1 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Hapus Model
              </button>
            )}
          </div>
        </div>

        {ppeStatus.modelLoaded && (
          <div className="p-3 rounded-xl bg-emerald-950/20 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="space-y-0.5">
              <p className="text-emerald-200 font-semibold">
                {ppeStatus.modelName} ({ppeStatus.inputSize})
              </p>
              <p className="text-[11px] text-slate-400">
                Kelas terbaca otomatis: {Object.values(ppeStatus.classes).join(', ')}
              </p>
              {ppeStatus.faceAttribLoaded && (
                <p className="text-[11px] text-cyan-300 font-medium">
                  ✓ FaceAttribNet Aktif ({ppeStatus.faceAttribSizeMb} MB) — Deteksi Kacamata Safety Bening, Kacamata Biasa &amp; Kacamata Gelap + Zoom Kepala
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {ppeStatus.supportedItems.map((it) => (
                <span
                  key={it}
                  className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-200 text-[10px] font-semibold"
                >
                  ✓ {PPE_ITEM_META[it]?.label || it}
                </span>
              ))}
            </div>
          </div>
        )}

        {ppeStatus.downloadState.status === 'downloading' && (
          <div className="p-3 rounded-xl bg-cyan-950/25 border border-cyan-500/35 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-cyan-200">
              <span className="flex items-center gap-1.5 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Mengunduh {ppeStatus.downloadState.modelName}...
              </span>
              <span className="font-mono">
                {ppeStatus.downloadState.downloadedMb} MB
                {ppeStatus.downloadState.totalMb > 0 ? ` / ${ppeStatus.downloadState.totalMb} MB` : ''} ({ppeStatus.downloadState.percent}%)
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-cyan-400 transition-all duration-300"
                style={{ width: `${Math.max(4, ppeStatus.downloadState.percent)}%` }}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {ppeStatus.presets.map((preset) => {
            const isActive = ppeStatus.modelFile === preset.fileName && ppeStatus.modelLoaded;
            const isDownloadingThis =
              ppeStatus.downloadState.status === 'downloading' &&
              ppeStatus.downloadState.presetId === preset.id;
            return (
              <div
                key={preset.id}
                className={`p-3 rounded-xl border flex flex-col justify-between gap-2.5 ${
                  isActive
                    ? 'bg-emerald-950/15 border-emerald-500/40'
                    : 'bg-surface-950 border-slate-800'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-white">{preset.name}</p>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      ~{preset.approxSizeMb} MB
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">{preset.description}</p>
                  <div className="flex flex-wrap gap-1 mt-2">
                    {preset.supportedItems.map((it) => (
                      <span
                        key={it}
                        className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] text-slate-200"
                      >
                        {PPE_ITEM_META[it]?.label || it}
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={
                    isActive ||
                    ppeActionBusy ||
                    !ppeStatus.runtimeAvailable ||
                    ppeStatus.downloadState.status === 'downloading'
                  }
                  onClick={() => handleDownloadPresetModel(preset.id)}
                  className={`w-full py-1.5 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                    isActive
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 cursor-default'
                      : 'bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-50'
                  }`}
                >
                  {isActive ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Model Aktif di Server
                    </>
                  ) : isDownloadingThis ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Mengunduh ({ppeStatus.downloadState.percent}%)...
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      Download & Aktifkan ke Server
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {!ppeStatus.runtimeAvailable && ppeStatus.checked && (
          <p className="text-xs text-rose-300 flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            Runtime ONNX belum siap di server ({ppeStatus.runtimeError || 'jalankan npm install di server'}).
          </p>
        )}
        {(ppeActionError || ppeStatus.downloadState.error) && (
          <p className="text-xs text-rose-300 flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            {ppeActionError || ppeStatus.downloadState.error}
          </p>
        )}
      </section>

      {/* Moved from Peringatan: Screenshot Report Dispatch Config (WhatsApp & Telegram) */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400">
              <Send className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                Pengiriman Laporan Screenshot (WhatsApp / Telegram)
              </h3>
              <p className="text-xs text-slate-400">
                Kirim foto bukti otomatis saat terjadi intrusi Restricted Area atau pelanggaran APD — bisa pilih Telegram, WA, atau keduanya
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
            Kirim Otomatis Saat Peringatan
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

      {/* Live Preview Bar */}
      <section className="bg-surface-900/80 border border-cyan-500/30 rounded-2xl p-4 space-y-2.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
          Pratinjau Header Judul (Real-Time)
        </span>
        <div className="p-3.5 rounded-xl bg-surface-950 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BrandLogo settings={settings} size="md" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-bold text-white">
                  {settings.appTitle || DEFAULT_GENERAL_SETTINGS.appTitle}
                </span>
                {settings.headerBadgeText.trim() && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-[11px] font-medium text-cyan-300">
                    <ShieldCheck className="w-3 h-3" />
                    {settings.headerBadgeText}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">{settings.appSubtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-1 bg-surface-900 p-1 rounded-xl border border-slate-800 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-cyan-500/20 text-cyan-200 font-semibold">
              {settings.navDashboardLabel || 'Dashboard'}
            </span>
            <span className="px-2.5 py-1 rounded-lg text-slate-400">
              {settings.navAlertsLabel || 'Peringatan'}
            </span>
            <span className="px-2.5 py-1 rounded-lg text-slate-400">
              {settings.navSettingsLabel || 'General Setting'}
            </span>
          </div>
        </div>
      </section>

      {/* Section 1: Logo / Icon & Header Identity */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Palette className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-white">Logo / Ikon & Identitas Judul</h3>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Logo Selector */}
          <div className="lg:col-span-5 space-y-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => updateField('logoType', 'icon')}
                className={`px-3 py-1.5 rounded-xl border text-xs font-medium transition ${
                  settings.logoType === 'icon'
                    ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                    : 'bg-surface-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                Gunakan Ikon Bawaan
              </button>
              <button
                type="button"
                onClick={() => {
                  if (settings.customLogoDataUrl) {
                    updateField('logoType', 'custom');
                  } else {
                    fileInputRef.current?.click();
                  }
                }}
                className={`px-3 py-1.5 rounded-xl border text-xs font-medium transition flex items-center gap-1.5 ${
                  settings.logoType === 'custom'
                    ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                    : 'bg-surface-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                Upload Logo Gambar
              </button>
            </div>

            {settings.logoType === 'icon' ? (
              <div className="space-y-3 p-3.5 rounded-xl bg-surface-950 border border-slate-800">
                <div>
                  <p className="text-[11px] font-medium text-slate-400 mb-2">Pilih Ikon Judul</p>
                  <div className="grid grid-cols-4 gap-2">
                    {BRAND_ICON_OPTIONS.map((opt) => {
                      const active = settings.logoIcon === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateField('logoIcon', opt.id)}
                          className={`p-2 rounded-xl border flex flex-col items-center gap-1 text-[10px] transition ${
                            active
                              ? 'bg-cyan-500/15 border-cyan-400 text-cyan-200'
                              : 'bg-surface-900 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                          }`}
                        >
                          {opt.render('w-4 h-4')}
                          <span className="truncate w-full text-center">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <p className="text-[11px] font-medium text-slate-400 mb-2">Warna Latar Ikon</p>
                  <div className="flex flex-wrap items-center gap-2">
                    {(Object.keys(BRAND_COLOR_CLASSES) as BrandColorId[]).map((cid) => {
                      const cfg = BRAND_COLOR_CLASSES[cid];
                      const active = settings.logoColor === cid;
                      return (
                        <button
                          key={cid}
                          type="button"
                          title={cfg.label}
                          onClick={() => updateField('logoColor', cid)}
                          className={`w-7 h-7 rounded-lg ${cfg.swatchClass} transition ${
                            active ? 'ring-2 ring-white ring-offset-2 ring-offset-surface-950 scale-105' : 'opacity-75 hover:opacity-100'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-surface-950 border border-slate-800 flex items-center gap-4">
                <BrandLogo settings={settings} size="lg" />
                <div className="space-y-2 flex-1">
                  <p className="text-xs text-slate-300">
                    Mendukung PNG transparan, SVG, JPG, atau WebP (maks. 4 MB).
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {settings.customLogoDataUrl ? 'Ganti Logo' : 'Pilih File Logo'}
                    </button>
                    {settings.customLogoDataUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          onChange({
                            ...settings,
                            logoType: 'icon',
                            customLogoDataUrl: null,
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 text-xs flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Hapus Logo
                      </button>
                    )}
                  </div>
                  {uploadError && <p className="text-[11px] text-rose-400">{uploadError}</p>}
                </div>
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleLogoUpload}
              className="hidden"
            />
          </div>

          {/* Title, Subtitle, Badge */}
          <div className="lg:col-span-7 space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Judul Utama Aplikasi (juga tampil di Tab Browser)
              </label>
              <input
                type="text"
                value={settings.appTitle}
                onChange={(e) => updateField('appTitle', e.target.value)}
                placeholder="Contoh: Smart Office Monitoring"
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Subjudul / Keterangan Header
              </label>
              <input
                type="text"
                value={settings.appSubtitle}
                onChange={(e) => updateField('appSubtitle', e.target.value)}
                placeholder="Deskripsi singkat di bawah judul..."
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Lencana Header (kosongkan untuk menyembunyikan)
              </label>
              <input
                type="text"
                value={settings.headerBadgeText}
                onChange={(e) => updateField('headerBadgeText', e.target.value)}
                placeholder="Contoh: Hanya Hitung Orang (person)"
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Page Menu & Section Titles */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Layout className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-white">Penamaan Menu & Judul Bagian Halaman</h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {(
            [
              { key: 'navDashboardLabel', label: 'Menu Tab 1 (Dashboard)' },
              { key: 'navLiveViewLabel', label: 'Menu Tab 2 (Live View)' },
              { key: 'navAlertsLabel', label: 'Menu Tab 3 (Peringatan)' },
              { key: 'navSettingsLabel', label: 'Menu Tab 4 (Setting)' },
              { key: 'kpiTotalPersonsLabel', label: 'Kartu KPI 1 (Total Orang)' },
              { key: 'kpiBuildingOccupancyLabel', label: 'Kartu KPI 2 (Okupansi Gedung)' },
              { key: 'kpiActiveCamerasLabel', label: 'Kartu KPI 3 (Kamera Aktif)' },
              { key: 'kpiCapacityAlertsLabel', label: 'Kartu KPI 4 (Peringatan Kapasitas)' },
              { key: 'roomSummaryTitle', label: 'Judul Panel Okupansi per Ruangan' },
              { key: 'cameraGridTitle', label: 'Judul Bagian Grid Kamera' },
              { key: 'trendChartTitle', label: 'Judul Grafik Tren Real-Time' },
              { key: 'activityLogTitle', label: 'Judul Log Aktivitas' },
              { key: 'restrictedAlertTitle', label: 'Judul Pop-up Restricted Area' },
            ] as { key: keyof GeneralSettings; label: string }[]
          ).map((item) => (
            <div key={item.key}>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                {item.label}
              </label>
              <input
                type="text"
                value={String(settings[item.key] ?? '')}
                onChange={(e) => updateField(item.key, e.target.value as never)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700/90 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
          ))}
        </div>
      </section>

      {/* Section 3: General Terms & Occupancy Status Labels */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-surface-900/90 border border-slate-800 rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center gap-2">
            <Type className="w-4 h-4 text-violet-400" />
            <h3 className="text-sm font-semibold text-white">Penamaan Item & Satuan</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Satuan Orang (mis. orang, karyawan, tamu)
              </label>
              <input
                type="text"
                value={settings.unitPersonLabel}
                onChange={(e) => updateField('unitPersonLabel', e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Label Item Ruangan (mis. Ruangan, Area, Kelas)
              </label>
              <input
                type="text"
                value={settings.roomItemLabel}
                onChange={(e) => updateField('roomItemLabel', e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Label Pengelompokan (mis. Lantai, Gedung, Zona)
              </label>
              <input
                type="text"
                value={settings.floorItemLabel}
                onChange={(e) => updateField('floorItemLabel', e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Label Tombol Tambah
              </label>
              <input
                type="text"
                value={settings.addRoomButtonLabel}
                onChange={(e) => updateField('addRoomButtonLabel', e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>
        </div>

        <div className="bg-surface-900/90 border border-slate-800 rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center gap-2">
            <Tag className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-white">Label Status Okupansi</h3>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Status 0% (Kosong)
              </label>
              <input
                type="text"
                value={settings.statusEmptyLabel}
                onChange={(e) => updateField('statusEmptyLabel', e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-emerald-400 mb-1">
                Status &lt;75% (Normal)
              </label>
              <input
                type="text"
                value={settings.statusNormalLabel}
                onChange={(e) => updateField('statusNormalLabel', e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-amber-400 mb-1">
                Status 75–99% (Ramai)
              </label>
              <input
                type="text"
                value={settings.statusBusyLabel}
                onChange={(e) => updateField('statusBusyLabel', e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-rose-400 mb-1">
                Status 100% (Penuh)
              </label>
              <input
                type="text"
                value={settings.statusFullLabel}
                onChange={(e) => updateField('statusFullLabel', e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-[11px] font-medium text-rose-400 mb-1">
                Status &gt;100% (Melebihi Kapasitas)
              </label>
              <input
                type="text"
                value={settings.statusOverLabel}
                onChange={(e) => updateField('statusOverLabel', e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Full Configuration Backup & Restore (for Standalone / PC Migration) */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-400">
              <HardDrive className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                Backup & Restore Seluruh Konfigurasi (Mode Standalone / Pindah PC)
              </h3>
              <p className="text-xs text-slate-400">
                Ekspor/impor 1 file JSON berisi daftar CCTV RTSP, Zona ROI, Restricted Area, Tema, Logo, Sensitivitas, serta pengaturan WA/Telegram
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onExportFullBackup}
              className="px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <Download className="w-3.5 h-3.5" />
              Export Backup (.json)
            </button>
            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              className="px-3.5 py-2 rounded-xl bg-surface-950 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition"
            >
              <Upload className="w-3.5 h-3.5" />
              Import / Restore (.json)
            </button>
            <input
              ref={backupInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleBackupFileSelected}
              className="hidden"
            />
          </div>
        </div>

        {backupFeedback && (
          <div
            className={`p-2.5 rounded-xl border text-xs ${
              backupFeedback.ok
                ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
            }`}
          >
            {backupFeedback.message}
          </div>
        )}
      </section>
    </div>
  );
};
