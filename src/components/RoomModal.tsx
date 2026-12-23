import React, { useEffect, useState } from 'react';
import {
  X,
  Video,
  Camera,
  Upload,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Radio,
  SlidersHorizontal,
  ShieldAlert,
  Activity,
  HardHat,
} from 'lucide-react';
import type {
  CameraSourceType,
  DetectorModelBase,
  PpeItemId,
  ReportChannelMode,
  RestrictedScheduleMode,
  RoomConfig,
  RtspHealth,
} from '../types';
import { getSensitivityMeta } from '../services/personDetector';
import { getMotionSensitivityMeta } from '../services/motionDetector';
import { getHelmetSensitivityMeta } from '../services/helmetDetector';
import { ALL_PPE_ITEMS, getRoomRequiredPpe, PPE_ITEM_META } from '../services/ppeApi';

interface RoomModalProps {
  isOpen: boolean;
  initialRoom: RoomConfig | null;
  globalThreshold: number;
  restrictedDefaultModel: DetectorModelBase;
  rtspHealth: RtspHealth;
  onClose: () => void;
  onSave: (room: RoomConfig) => void;
}

export const RoomModal: React.FC<RoomModalProps> = ({
  isOpen,
  initialRoom,
  globalThreshold,
  restrictedDefaultModel,
  rtspHealth,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState('');
  const [floor, setFloor] = useState('Lantai 1');
  const [capacity, setCapacity] = useState(10);
  const [sourceType, setSourceType] = useState<CameraSourceType>('rtsp');
  const [rtspUrl, setRtspUrl] = useState('');
  const [rtspFps, setRtspFps] = useState(5);
  const [webcamDeviceId, setWebcamDeviceId] = useState('');
  const [useCustomSensitivity, setUseCustomSensitivity] = useState(false);
  const [customThreshold, setCustomThreshold] = useState(0.5);
  const [isRestrictedArea, setIsRestrictedArea] = useState(false);
  const [alertSoundEnabled, setAlertSoundEnabled] = useState(true);
  const [restrictedSchedule, setRestrictedSchedule] = useState<RestrictedScheduleMode>('always');
  const [restrictedStartTime, setRestrictedStartTime] = useState('18:00');
  const [restrictedEndTime, setRestrictedEndTime] = useState('07:00');
  const [alertCooldownSec, setAlertCooldownSec] = useState(15);
  const [restrictedModelBase, setRestrictedModelBase] = useState<DetectorModelBase | 'inherit'>('inherit');
  const [motionDetectionEnabled, setMotionDetectionEnabled] = useState(true);
  const [motionSensitivity, setMotionSensitivity] = useState(0.5);
  const [reportChannelMode, setReportChannelMode] = useState<ReportChannelMode>('inherit');
  const [helmetAlertEnabled, setHelmetAlertEnabled] = useState(true);
  const [helmetSensitivity, setHelmetSensitivity] = useState(0.5);
  const [ppeRequiredItems, setPpeRequiredItems] = useState<PpeItemId[]>([]);
  const [ppeConfidence, setPpeConfidence] = useState(0.4);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);

  const [testingRtsp, setTestingRtsp] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    preview?: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (initialRoom) {
      setName(initialRoom.name);
      setFloor(initialRoom.floor);
      setCapacity(initialRoom.capacity);
      setSourceType(initialRoom.sourceType);
      setRtspUrl(initialRoom.rtspUrl);
      setRtspFps(initialRoom.rtspFps || 3);
      setWebcamDeviceId(initialRoom.webcamDeviceId);
      const hasCustom = typeof initialRoom.customSimilarityThreshold === 'number';
      setUseCustomSensitivity(hasCustom);
      setCustomThreshold(hasCustom ? initialRoom.customSimilarityThreshold! : globalThreshold);
      setIsRestrictedArea(Boolean(initialRoom.isRestrictedArea));
      setAlertSoundEnabled(initialRoom.alertSoundEnabled ?? true);
      setRestrictedSchedule(initialRoom.restrictedSchedule ?? 'always');
      setRestrictedStartTime(initialRoom.restrictedStartTime ?? '18:00');
      setRestrictedEndTime(initialRoom.restrictedEndTime ?? '07:00');
      setAlertCooldownSec(initialRoom.alertCooldownSec ?? 15);
      setRestrictedModelBase(initialRoom.restrictedModelBase ?? 'inherit');
      setMotionDetectionEnabled(initialRoom.motionDetectionEnabled ?? true);
      setMotionSensitivity(initialRoom.motionSensitivity ?? 0.5);
      setReportChannelMode(initialRoom.reportChannelMode ?? 'inherit');
      const initialPpe = getRoomRequiredPpe(initialRoom);
      setPpeRequiredItems(initialPpe);
      setHelmetAlertEnabled(initialRoom.ppeAlertEnabled ?? initialRoom.helmetAlertEnabled ?? true);
      setHelmetSensitivity(initialRoom.helmetSensitivity ?? 0.5);
      setPpeConfidence(initialRoom.ppeConfidence ?? 0.4);
    } else {
      setName('');
      setFloor('Lantai 1');
      setCapacity(12);
      setSourceType('rtsp');
      setRtspUrl('');
      setRtspFps(3);
      setWebcamDeviceId('');
      setUseCustomSensitivity(false);
      setCustomThreshold(globalThreshold);
      setIsRestrictedArea(false);
      setAlertSoundEnabled(true);
      setRestrictedSchedule('always');
      setRestrictedStartTime('18:00');
      setRestrictedEndTime('07:00');
      setAlertCooldownSec(15);
      setRestrictedModelBase('inherit');
      setMotionDetectionEnabled(true);
      setMotionSensitivity(0.5);
      setReportChannelMode('inherit');
      setPpeRequiredItems([]);
      setHelmetAlertEnabled(true);
      setHelmetSensitivity(0.5);
      setPpeConfidence(0.4);
    }
    setTestResult(null);

    if (navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          setVideoDevices(devices.filter((d) => d.kind === 'videoinput'));
        })
        .catch(() => setVideoDevices([]));
    }
  }, [isOpen, initialRoom, globalThreshold]);

  if (!isOpen) return null;

  const handleTestRtsp = async () => {
    if (!rtspUrl.trim()) {
      setTestResult({ ok: false, message: 'Masukkan URL RTSP atau HTTP kamera terlebih dahulu.' });
      return;
    }
    setTestingRtsp(true);
    setTestResult(null);
    try {
      const resp = await fetch(`/api/rtsp/test?url=${encodeURIComponent(rtspUrl.trim())}`);
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setTestResult({
          ok: true,
          message: `Koneksi berhasil! Frame diterima (${Math.round(data.bytes / 1024)} KB).`,
          preview: data.previewDataUrl,
        });
      } else {
        setTestResult({
          ok: false,
          message: data.error || 'Gagal terhubung ke kamera RTSP.',
        });
      }
    } catch {
      setTestResult({
        ok: false,
        message: 'Server RTSP Bridge (port 3888) tidak aktif. Jalankan dengan perintah: npm run dev atau RoomSight-Standalone.exe',
      });
    } finally {
      setTestingRtsp(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) return;

    const room: RoomConfig = {
      id: initialRoom?.id ?? `room-${Date.now()}`,
      name: trimmedName,
      floor: floor.trim() || 'Lantai 1',
      capacity: Math.max(1, Number(capacity) || 1),
      sourceType,
      rtspUrl: rtspUrl.trim(),
      rtspFps: Math.min(12, Math.max(1, Number(rtspFps) || 5)),
      webcamDeviceId,
      enabled: initialRoom?.enabled ?? true,
      demoSeed: initialRoom?.demoSeed ?? Math.floor(Math.random() * 100) + 1,
      customSimilarityThreshold: useCustomSensitivity ? customThreshold : null,
      detectionZone: initialRoom?.detectionZone,
      isRestrictedArea,
      alertSoundEnabled,
      restrictedSchedule,
      restrictedStartTime,
      restrictedEndTime,
      alertCooldownSec: Math.max(5, Math.min(300, Number(alertCooldownSec) || 15)),
      restrictedModelBase,
      motionDetectionEnabled: isRestrictedArea ? motionDetectionEnabled : false,
      motionSensitivity,
      reportChannelMode: isRestrictedArea || ppeRequiredItems.length > 0 ? reportChannelMode : 'inherit',
      helmetRequired: ppeRequiredItems.includes('helmet'),
      helmetAlertEnabled,
      helmetSensitivity,
      ppeRequiredItems,
      ppeAlertEnabled: helmetAlertEnabled,
      ppeConfidence,
    };

    onSave(room);
    onClose();
  };

  const sourceOptions: { id: CameraSourceType; label: string; desc: string; icon: React.ReactNode }[] = [
    {
      id: 'rtsp',
      label: 'RTSP / IP CCTV',
      desc: 'Stream CCTV via bridge',
      icon: <Radio className="w-4 h-4" />,
    },
    {
      id: 'webcam',
      label: 'Webcam',
      desc: 'Kamera USB/laptop',
      icon: <Camera className="w-4 h-4" />,
    },
    {
      id: 'upload',
      label: 'Video / Foto',
      desc: 'Upload rekaman lokal',
      icon: <Upload className="w-4 h-4" />,
    },
    {
      id: 'demo',
      label: 'Mode Demo',
      desc: 'Simulasi deteksi',
      icon: <Sparkles className="w-4 h-4" />,
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-xl bg-surface-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-400">
              <Video className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                {initialRoom ? 'Edit Konfigurasi Ruangan & Kamera' : 'Tambah Ruangan Baru'}
              </h2>
              <p className="text-xs text-slate-400">
                Hanya objek kelas <code className="text-cyan-300">person</code> yang akan dihitung sebagai okupansi
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Nama Ruangan *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Ruang Rapat Direksi"
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Kapasitas Maks *
              </label>
              <input
                type="number"
                min={1}
                max={500}
                required
                value={capacity}
                onChange={(e) => setCapacity(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Lantai / Zona
            </label>
            <input
              type="text"
              value={floor}
              onChange={(e) => setFloor(e.target.value)}
              placeholder="Contoh: Lantai 1, Gedung B"
              className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-2">
              Sumber Kamera
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {sourceOptions.map((opt) => {
                const active = sourceType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSourceType(opt.id)}
                    className={`flex flex-col items-start gap-1 p-2.5 rounded-xl border text-left transition ${
                      active
                        ? 'bg-cyan-500/15 border-cyan-400 text-cyan-200'
                        : 'bg-surface-950 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    <div className={active ? 'text-cyan-400' : 'text-slate-500'}>{opt.icon}</div>
                    <span className="text-xs font-semibold">{opt.label}</span>
                    <span className="text-[10px] opacity-75 leading-tight">{opt.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {sourceType === 'rtsp' && (
            <div className="p-3.5 rounded-xl bg-surface-950 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-200">
                  URL Stream RTSP / IP Camera
                </label>
                <span
                  className={`text-[11px] px-2 py-0.5 rounded-full border ${
                    rtspHealth.ok && rtspHealth.ffmpegAvailable
                      ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                      : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                  }`}
                >
                  {rtspHealth.ok && rtspHealth.ffmpegAvailable
                    ? 'RTSP Bridge & FFmpeg Siap'
                    : 'RTSP Bridge / FFmpeg Offline'}
                </span>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={rtspUrl}
                  onChange={(e) => setRtspUrl(e.target.value)}
                  placeholder="rtsp://admin:password@192.168.1.100:554/stream1"
                  className="flex-1 px-3 py-2 rounded-lg bg-surface-900 border border-slate-700 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                />
                <button
                  type="button"
                  onClick={handleTestRtsp}
                  disabled={testingRtsp}
                  className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-cyan-300 border border-slate-700 disabled:opacity-50 flex items-center gap-1.5 shrink-0"
                >
                  {testingRtsp ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Radio className="w-3.5 h-3.5" />
                  )}
                  Tes Stream
                </button>
              </div>

              <div className="flex items-center justify-between gap-4">
                <label className="text-xs text-slate-400">
                  Frame Rate Stream RTSP: <strong className="text-slate-200">{rtspFps} FPS</strong>
                </label>
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={rtspFps}
                  onChange={(e) => setRtspFps(Number(e.target.value))}
                  className="w-36 accent-cyan-400"
                />
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Mendukung protokol <code className="text-slate-400">rtsp://</code>,{' '}
                <code className="text-slate-400">rtsps://</code>, maupun HTTP MJPEG kamera IP.
                Stream didekode oleh RTSP Bridge lokal dan dideteksi real-time oleh AI di browser.
              </p>

              {testResult && (
                <div
                  className={`p-2.5 rounded-lg border text-xs space-y-2 ${
                    testResult.ok
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {testResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                    )}
                    <span className="break-all">{testResult.message}</span>
                  </div>
                  {testResult.preview && (
                    <img
                      src={testResult.preview}
                      alt="Preview kamera RTSP"
                      className="w-full max-h-36 object-contain rounded border border-emerald-500/30 bg-black"
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {sourceType === 'webcam' && (
            <div className="p-3.5 rounded-xl bg-surface-950 border border-slate-800 space-y-2">
              <label className="block text-xs font-medium text-slate-200">
                Pilih Perangkat Webcam
              </label>
              <select
                value={webcamDeviceId}
                onChange={(e) => setWebcamDeviceId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-surface-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
              >
                <option value="">Kamera Default Sistem</option>
                {videoDevices.map((dev, idx) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.label || `Kamera #${idx + 1}`}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500">
                Browser akan meminta izin kamera saat kartu ruangan aktif.
              </p>
            </div>
          )}

          {sourceType === 'upload' && (
            <div className="p-3.5 rounded-xl bg-surface-950 border border-slate-800 text-xs text-slate-400">
              Setelah disimpan, Anda dapat memilih file video (MP4/WebM) atau gambar (JPG/PNG)
              langsung pada kartu kamera ruangan ini untuk menjalankan deteksi orang berbasis AI.
            </div>
          )}

          {sourceType === 'demo' && (
            <div className="p-3.5 rounded-xl bg-surface-950 border border-slate-800 text-xs text-slate-400">
              Mode Demo mensimulasikan feed CCTV ruangan dengan pergerakan orang dan objek ruangan
              (meja/kursi/laptop) yang diabaikan dari perhitungan okupansi.
            </div>
          )}

          {/* Per-Room Human Similarity Sensitivity Override */}
          <div className="p-3.5 rounded-xl bg-surface-950 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-cyan-400" />
                <div>
                  <p className="text-xs font-medium text-slate-200">
                    Sensitivitas Kemiripan Manusia (Khusus Ruangan Ini)
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {useCustomSensitivity
                      ? 'Menggunakan ambang kemiripan khusus ruangan ini'
                      : `Mengikuti pengaturan global (${Math.round(globalThreshold * 100)}%)`}
                  </p>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-slate-300 shrink-0">
                <input
                  type="checkbox"
                  checked={useCustomSensitivity}
                  onChange={(e) => setUseCustomSensitivity(e.target.checked)}
                  className="rounded accent-cyan-400"
                />
                Atur Khusus
              </label>
            </div>

            {useCustomSensitivity && (() => {
              const meta = getSensitivityMeta(customThreshold);
              return (
                <div className="space-y-2.5 pt-2 border-t border-slate-800/80">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">
                      Ambang Kemiripan Minimum:{' '}
                      <strong className="text-cyan-300 font-mono">
                        {Math.round(customThreshold * 100)}%
                      </strong>
                    </span>
                    <span className={`px-2 py-0.5 rounded-full border text-[10px] font-medium ${meta.badgeClass}`}>
                      {meta.level}
                    </span>
                  </div>

                  <input
                    type="range"
                    min={0.15}
                    max={0.95}
                    step={0.05}
                    value={customThreshold}
                    onChange={(e) => setCustomThreshold(Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />

                  <div className="flex items-center justify-between text-[10px] text-slate-500">
                    <span>15% (Sangat Sensitif)</span>
                    <span>50% (Seimbang)</span>
                    <span>95% (Sangat Ketat)</span>
                  </div>

                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {[
                      { label: 'Sensitif (30%)', val: 0.3 },
                      { label: 'Seimbang (50%)', val: 0.5 },
                      { label: 'Ketat (70%)', val: 0.7 },
                      { label: 'Sangat Ketat (85%)', val: 0.85 },
                    ].map((preset) => (
                      <button
                        key={preset.val}
                        type="button"
                        onClick={() => setCustomThreshold(preset.val)}
                        className={`px-2 py-1 rounded-lg text-[11px] border transition ${
                          Math.abs(customThreshold - preset.val) < 0.01
                            ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                            : 'bg-surface-900 border-slate-700 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <p className="text-[11px] text-slate-400">{meta.description}</p>
                </div>
              );
            })()}
          </div>

          {/* Restricted Area / Human Intrusion Alert Settings */}
          <div
            className={`p-3.5 rounded-xl border space-y-3 transition ${
              isRestrictedArea
                ? 'bg-rose-950/20 border-rose-500/40'
                : 'bg-surface-950 border-slate-800'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert
                  className={`w-4 h-4 ${isRestrictedArea ? 'text-rose-400' : 'text-slate-400'}`}
                />
                <div>
                  <p className="text-xs font-medium text-slate-200">
                    Area Terlarang (Restricted Area · Logika: Kemiripan Manusia + Bergerak)
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Hanya memicu alert jika objek mirip manusia DAN terdeteksi bergerak (objek diam atau gerakan non-manusia diabaikan)
                  </p>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-slate-200 shrink-0">
                <input
                  type="checkbox"
                  checked={isRestrictedArea}
                  onChange={(e) => setIsRestrictedArea(e.target.checked)}
                  className="rounded accent-rose-500"
                />
                Aktifkan
              </label>
            </div>

            {isRestrictedArea && (
              <div className="space-y-3 pt-2 border-t border-rose-500/20 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-300">Jadwal Pengawasan:</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRestrictedSchedule('always')}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] ${
                        restrictedSchedule === 'always'
                          ? 'bg-rose-500/20 border-rose-500/40 text-rose-200 font-medium'
                          : 'bg-surface-900 border-slate-700 text-slate-400'
                      }`}
                    >
                      24 Jam (Selalu Aktif)
                    </button>
                    <button
                      type="button"
                      onClick={() => setRestrictedSchedule('scheduled')}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] ${
                        restrictedSchedule === 'scheduled'
                          ? 'bg-rose-500/20 border-rose-500/40 text-rose-200 font-medium'
                          : 'bg-surface-900 border-slate-700 text-slate-400'
                      }`}
                    >
                      Jadwal Jam Tertentu
                    </button>
                  </div>
                </div>

                {restrictedSchedule === 'scheduled' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Mulai Pukul</label>
                      <input
                        type="time"
                        value={restrictedStartTime}
                        onChange={(e) => setRestrictedStartTime(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-surface-900 border border-slate-700 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Sampai Pukul</label>
                      <input
                        type="time"
                        value={restrictedEndTime}
                        onChange={(e) => setRestrictedEndTime(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-surface-900 border border-slate-700 text-xs text-white"
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={alertSoundEnabled}
                      onChange={(e) => setAlertSoundEnabled(e.target.checked)}
                      className="rounded accent-rose-500"
                    />
                    Bunyikan Alarm Suara saat Intrusi
                  </label>

                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-slate-400">Jeda Alert:</span>
                    <input
                      type="number"
                      min={5}
                      max={300}
                      value={alertCooldownSec}
                      onChange={(e) => setAlertCooldownSec(Number(e.target.value))}
                      className="w-16 px-2 py-1 rounded-lg bg-surface-900 border border-slate-700 text-xs text-white"
                    />
                    <span className="text-[11px] text-slate-500">dtk</span>
                  </div>
                </div>

                {/* Per-room AI Model Accuracy Selector for Restricted Area */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-rose-500/15">
                  <span className="text-slate-300">Akurasi Model AI (Restricted):</span>
                  <select
                    value={restrictedModelBase}
                    onChange={(e) =>
                      setRestrictedModelBase(e.target.value as DetectorModelBase | 'inherit')
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-surface-900 border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-rose-400"
                  >
                    <option value="inherit">
                      Ikuti Default Restricted (
                      {restrictedDefaultModel === 'mobilenet_v2' ? 'Akurat · MobileNetV2' : 'Ringan · Lite'})
                    </option>
                    <option value="mobilenet_v2">Akurat (MobileNetV2 · Disarankan)</option>
                    <option value="lite_mobilenet_v2">Ringan (Lite · Hemat CPU)</option>
                  </select>
                </div>

                {/* Screenshot Report Channel (WA / Telegram) for this Restricted Area */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-rose-500/15">
                  <span className="text-slate-300">Kirim Screenshot Laporan:</span>
                  <select
                    value={reportChannelMode}
                    onChange={(e) => setReportChannelMode(e.target.value as ReportChannelMode)}
                    className="px-2.5 py-1.5 rounded-lg bg-surface-900 border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-rose-400"
                  >
                    <option value="inherit">Ikuti Default (Menu Peringatan)</option>
                    <option value="telegram">Telegram Saja</option>
                    <option value="whatsapp">WhatsApp (WA) Saja</option>
                    <option value="both">WhatsApp + Telegram</option>
                    <option value="none">Jangan Kirim Otomatis</option>
                  </select>
                </div>

                {/* Motion Detection Filter strictly inside Restricted Area */}
                <div className="space-y-2.5 pt-2.5 border-t border-rose-500/20">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Activity
                        className={`w-4 h-4 ${motionDetectionEnabled ? 'text-orange-400' : 'text-slate-500'}`}
                      />
                      <div>
                        <p className="text-xs font-medium text-slate-200">
                          Deteksi Gerakan (Syarat Kemiripan + Bergerak)
                        </p>
                        <p className="text-[11px] text-slate-400">
                          Hanya aktif di Restricted Area: objek diam atau gerakan non-manusia diabaikan
                        </p>
                      </div>
                    </div>
                    <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-slate-200 shrink-0">
                      <input
                        type="checkbox"
                        checked={motionDetectionEnabled}
                        onChange={(e) => setMotionDetectionEnabled(e.target.checked)}
                        className="rounded accent-orange-500"
                      />
                      Aktif
                    </label>
                  </div>

                  {motionDetectionEnabled && (() => {
                    const mMeta = getMotionSensitivityMeta(motionSensitivity);
                    return (
                      <div className="space-y-1.5 pl-6">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-300">
                            Sensitivitas Gerakan:{' '}
                            <strong className="text-orange-300 font-mono">
                              {Math.round(motionSensitivity * 100)}%
                            </strong>
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-orange-500/15 border border-orange-500/35 text-orange-200 text-[10px] font-medium">
                            {mMeta.label}
                          </span>
                        </div>

                        <input
                          type="range"
                          min={0.15}
                          max={0.9}
                          step={0.05}
                          value={motionSensitivity}
                          onChange={(e) => setMotionSensitivity(Number(e.target.value))}
                          className="w-full accent-orange-500"
                        />

                        <p className="text-[11px] text-slate-400">{mMeta.description}</p>
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}
          </div>

          {/* Modular Mandatory PPE / APD Area Configuration (Selectable Items per Area) */}
          <div
            className={`p-3.5 rounded-xl border space-y-3 transition ${
              ppeRequiredItems.length > 0
                ? 'bg-amber-950/20 border-amber-500/45'
                : 'bg-surface-950 border-slate-800'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardHat
                  className={`w-4 h-4 shrink-0 ${
                    ppeRequiredItems.length > 0 ? 'text-amber-400' : 'text-slate-400'
                  }`}
                />
                <div>
                  <label className="text-xs font-semibold text-slate-200 block">
                    Area Wajib APD / K3 (Pilih APD Sesuai Kebutuhan)
                  </label>
                  <p className="text-[11px] text-slate-400">
                    Centang APD yang wajib dipakai di area ini (memakai model AI ONNX YOLO di server untuk Kacamata, Rompi, Masker, Sarung Tangan & Helm)
                  </p>
                </div>
              </div>
              {ppeRequiredItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setPpeRequiredItems([]);
                  }}
                  className="px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 shrink-0"
                >
                  Matikan Semua
                </button>
              )}
            </div>

            {/* Selectable PPE Chips */}
            <div className="flex flex-wrap gap-1.5">
              {ALL_PPE_ITEMS.map((itemId) => {
                const meta = PPE_ITEM_META[itemId];
                const checked = ppeRequiredItems.includes(itemId);
                return (
                  <button
                    key={itemId}
                    type="button"
                    onClick={() => {
                      const next = checked
                        ? ppeRequiredItems.filter((x) => x !== itemId)
                        : [...ppeRequiredItems, itemId];
                      setPpeRequiredItems(next);
                    }}
                    className={`px-2.5 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition ${
                      checked
                        ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                        : 'bg-surface-900 border-slate-700 text-slate-400 hover:text-white hover:border-slate-600'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: checked ? meta.color : '#64748b' }}
                    />
                    {meta.label}
                  </button>
                );
              })}
            </div>

            {ppeRequiredItems.length > 0 && (() => {
              const hMeta = getHelmetSensitivityMeta(helmetSensitivity);
              return (
                <div className="space-y-2.5 pt-2 border-t border-amber-500/20 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 cursor-pointer text-slate-200">
                      <input
                        type="checkbox"
                        checked={helmetAlertEnabled}
                        onChange={(e) => setHelmetAlertEnabled(e.target.checked)}
                        className="rounded accent-amber-500"
                      />
                      Bunyikan Alarm, Pop-up & Kirim Screenshot saat Pelanggaran APD
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300">
                        Ambang Akurasi AI ONNX APD:{' '}
                        <strong className="text-amber-300 font-mono">
                          ≥{Math.round(ppeConfidence * 100)}%
                        </strong>
                      </span>
                      <span className="text-[10px] text-slate-400">
                        Turunkan jika APD jarak jauh / cahaya redup
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={0.8}
                      step={0.05}
                      value={ppeConfidence}
                      onChange={(e) => setPpeConfidence(Number(e.target.value))}
                      className="w-full accent-amber-500"
                    />
                  </div>

                  {ppeRequiredItems.includes('helmet') && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400 text-[11px]">
                          Sensitivitas Fallback Helm (jika model ONNX belum diunduh):{' '}
                          <strong className="text-amber-300 font-mono">
                            {Math.round(helmetSensitivity * 100)}%
                          </strong>
                        </span>
                        <span className="text-[10px] text-amber-200">{hMeta.label}</span>
                      </div>
                      <input
                        type="range"
                        min={0.2}
                        max={0.8}
                        step={0.05}
                        value={helmetSensitivity}
                        onChange={(e) => setHelmetSensitivity(Number(e.target.value))}
                        className="w-full accent-amber-500"
                      />
                    </div>
                  )}

                  {!isRestrictedArea && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-amber-500/15">
                      <span className="text-slate-300">Kirim Screenshot Laporan Pelanggaran APD:</span>
                      <select
                        value={reportChannelMode}
                        onChange={(e) => setReportChannelMode(e.target.value as ReportChannelMode)}
                        className="px-2.5 py-1.5 rounded-lg bg-surface-900 border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-amber-400"
                      >
                        <option value="inherit">Ikuti Default (Menu Peringatan)</option>
                        <option value="telegram">Telegram Saja</option>
                        <option value="whatsapp">WhatsApp (WA) Saja</option>
                        <option value="both">WhatsApp + Telegram</option>
                        <option value="none">Jangan Kirim Otomatis</option>
                      </select>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition"
            >
              {initialRoom ? 'Simpan Perubahan' : 'Tambahkan Ruangan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
