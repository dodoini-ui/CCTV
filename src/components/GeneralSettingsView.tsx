import React, { useRef, useState } from 'react';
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
  Check,
  Zap,
  Image as ImageIcon,
  Download,
  HardDrive,
} from 'lucide-react';
import type { AppTheme, BrandColorId, GeneralSettings } from '../types';
import {
  BRAND_COLOR_CLASSES,
  CYBERPUNK_NEON_PRESETS,
  DEFAULT_GENERAL_SETTINGS,
} from '../data/defaultSettings';
import { BRAND_ICON_OPTIONS, BrandLogo } from './BrandLogo';

interface GeneralSettingsViewProps {
  settings: GeneralSettings;
  currentTheme: AppTheme;
  onSelectTheme: (theme: AppTheme) => void;
  onChange: (next: GeneralSettings) => void;
  onReset: () => void;
  onExportFullBackup: () => void;
  onImportFullBackup: (jsonText: string) => { ok: boolean; message: string };
}

function resizeBackgroundFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 1600;
        const scale = Math.min(1, maxW / Math.max(img.width, img.height));
        const w = Math.max(320, Math.round(img.width * scale));
        const h = Math.max(180, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = () => reject(new Error('Format gambar background tidak valid.'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('Gagal membaca file background.'));
    reader.readAsDataURL(file);
  });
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
  currentTheme,
  onSelectTheme,
  onChange,
  onReset,
  onExportFullBackup,
  onImportFullBackup,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cyberBgInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [cyberBgError, setCyberBgError] = useState<string | null>(null);
  const [backupFeedback, setBackupFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [savedPulse, setSavedPulse] = useState(false);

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

  const handleCyberBgUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCyberBgError(null);
    if (!file.type.startsWith('image/')) {
      setCyberBgError('Pilih file gambar (JPG, PNG, WebP).');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setCyberBgError('Ukuran gambar maksimal 10 MB.');
      return;
    }
    try {
      const dataUrl = await resizeBackgroundFileToDataUrl(file);
      onChange({ ...settings, cyberBgImageDataUrl: dataUrl });
      if (currentTheme !== 'cyberpunk') {
        onSelectTheme('cyberpunk');
      }
    } catch (err) {
      setCyberBgError(err instanceof Error ? err.message : 'Gagal memuat gambar background.');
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
            <h2 className="text-base font-bold text-white">General Setting</h2>
            <p className="text-xs text-slate-400">
              Atur logo/ikon judul, penamaan halaman, judul bagian, serta label istilah di seluruh dashboard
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

      {/* Section 1B: Cyberpunk Theme Customizer (Custom Background + Neon Intensity & Colors) */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-yellow-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                Kustomisasi Tema Cyberpunk (Background & Lampu Neon)
              </h3>
              <p className="text-[11px] text-slate-400">
                Pasang wallpaper sendiri, atur intensitas cahaya neon, dan ganti palet warna lampu neon sesuka hati
              </p>
            </div>
          </div>

          {currentTheme !== 'cyberpunk' ? (
            <button
              type="button"
              onClick={() => onSelectTheme('cyberpunk')}
              className="px-3 py-1.5 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 transition"
            >
              <Zap className="w-3.5 h-3.5" />
              Aktifkan Tema Cyberpunk
            </button>
          ) : (
            <span className="px-2.5 py-1 rounded-xl bg-cyan-500/15 border border-cyan-500/40 text-xs font-semibold text-cyan-200">
              Tema Cyberpunk Sedang Aktif
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Custom Wallpaper Background */}
          <div className="lg:col-span-5 p-4 rounded-xl bg-surface-950 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-cyan-400" />
                Background Tema Cyberpunk
              </span>
              {settings.cyberBgImageDataUrl && (
                <button
                  type="button"
                  onClick={() => updateField('cyberBgImageDataUrl', null)}
                  className="text-[11px] text-rose-400 hover:text-rose-300 flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  Hapus
                </button>
              )}
            </div>

            {settings.cyberBgImageDataUrl ? (
              <div className="relative aspect-video rounded-lg overflow-hidden border border-slate-700 bg-black">
                <img
                  src={settings.cyberBgImageDataUrl}
                  alt="Preview Cyberpunk Background"
                  className="w-full h-full object-cover"
                  style={{
                    opacity: settings.cyberBgOpacity,
                    filter: settings.cyberBgBlur > 0 ? `blur(${settings.cyberBgBlur}px)` : undefined,
                  }}
                />
                <button
                  type="button"
                  onClick={() => cyberBgInputRef.current?.click()}
                  className="absolute bottom-2 right-2 px-2.5 py-1 rounded-lg bg-slate-950/90 hover:bg-slate-800 border border-slate-600 text-[11px] text-white flex items-center gap-1"
                >
                  <Upload className="w-3 h-3" />
                  Ganti Gambar
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => cyberBgInputRef.current?.click()}
                className="w-full py-6 px-4 rounded-xl border border-dashed border-slate-700 hover:border-cyan-400 bg-surface-900/50 flex flex-col items-center justify-center gap-1.5 text-center transition"
              >
                <Upload className="w-5 h-5 text-cyan-400" />
                <span className="text-xs font-medium text-slate-200">
                  Upload Background Sendiri (JPG / PNG / WebP)
                </span>
                <span className="text-[11px] text-slate-500">
                  Otomatis dioptimalkan agar ringan di browser
                </span>
              </button>
            )}

            {cyberBgError && <p className="text-[11px] text-rose-400">{cyberBgError}</p>}

            <input
              ref={cyberBgInputRef}
              type="file"
              accept="image/*"
              onChange={handleCyberBgUpload}
              className="hidden"
            />

            <div className="space-y-2.5 pt-1 text-xs">
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-slate-400">Opasitas / Kecerahan Background</span>
                  <span className="font-mono text-cyan-300">
                    {Math.round(settings.cyberBgOpacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={settings.cyberBgOpacity}
                  onChange={(e) => updateField('cyberBgOpacity', Number(e.target.value))}
                  className="w-full accent-cyan-400"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-slate-400">Efek Blur Background</span>
                  <span className="font-mono text-cyan-300">{settings.cyberBgBlur}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={12}
                  step={1}
                  value={settings.cyberBgBlur}
                  onChange={(e) => updateField('cyberBgBlur', Number(e.target.value))}
                  className="w-full accent-cyan-400"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={settings.cyberScanlines}
                  onChange={(e) => updateField('cyberScanlines', e.target.checked)}
                  className="rounded accent-cyan-400"
                />
                Aktifkan Garis Scanline CRT Cyberpunk
              </label>
            </div>
          </div>

          {/* Neon Intensity & Colors */}
          <div className="lg:col-span-7 p-4 rounded-xl bg-surface-950 border border-slate-800 space-y-4">
            {/* Neon Intensity Slider */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">Intensitas Cahaya Lampu Neon</span>
                <span className="px-2 py-0.5 rounded bg-surface-900 border border-slate-700 font-mono text-cyan-300">
                  {Math.round(settings.cyberNeonIntensity * 100)}%
                  {settings.cyberNeonIntensity === 0
                    ? ' (Mati)'
                    : settings.cyberNeonIntensity >= 1.5
                    ? ' (Overdrive)'
                    : ''}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={settings.cyberNeonIntensity}
                onChange={(e) => updateField('cyberNeonIntensity', Number(e.target.value))}
                className="w-full accent-cyan-400"
              />
              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <span>0% (Minimal)</span>
                <span>100% (Standar HUD)</span>
                <span>200% (Neon Maksimal)</span>
              </div>
            </div>

            {/* 3 Custom Neon Color Pickers */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(
                [
                  {
                    key: 'cyberPrimaryNeon',
                    label: 'Neon Utama',
                    hint: 'Header, tombol, aksen',
                  },
                  {
                    key: 'cyberSecondaryNeon',
                    label: 'Neon Sekunder',
                    hint: 'Angka KPI, bingkai',
                  },
                  {
                    key: 'cyberAlertNeon',
                    label: 'Neon Peringatan',
                    hint: 'Restricted & alert',
                  },
                ] as {
                  key: 'cyberPrimaryNeon' | 'cyberSecondaryNeon' | 'cyberAlertNeon';
                  label: string;
                  hint: string;
                }[]
              ).map((c) => (
                <div
                  key={c.key}
                  className="p-2.5 rounded-xl bg-surface-900 border border-slate-800 space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">{c.label}</span>
                    <span
                      className="w-3 h-3 rounded-full border border-white/30"
                      style={{
                        backgroundColor: settings[c.key],
                        boxShadow: `0 0 ${Math.round(10 * settings.cyberNeonIntensity)}px ${settings[c.key]}`,
                      }}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={settings[c.key]}
                      onChange={(e) => updateField(c.key, e.target.value)}
                      className="w-8 h-7 rounded cursor-pointer bg-transparent border border-slate-700"
                    />
                    <input
                      type="text"
                      value={settings[c.key]}
                      onChange={(e) => updateField(c.key, e.target.value)}
                      className="flex-1 px-2 py-1 rounded-lg bg-surface-950 border border-slate-700 font-mono text-[11px] text-slate-200 uppercase"
                    />
                  </div>
                  <p className="text-[10px] text-slate-500">{c.hint}</p>
                </div>
              ))}
            </div>

            {/* 1-Click Cyberpunk Neon Color Presets */}
            <div className="space-y-2 pt-1">
              <span className="text-[11px] font-medium text-slate-400">Preset Palet Lampu Neon</span>
              <div className="flex flex-wrap gap-2">
                {CYBERPUNK_NEON_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...settings,
                        cyberPrimaryNeon: preset.primary,
                        cyberSecondaryNeon: preset.secondary,
                        cyberAlertNeon: preset.alert,
                      })
                    }
                    className="px-2.5 py-1.5 rounded-xl bg-surface-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 flex items-center gap-2 transition"
                  >
                    <span className="flex items-center -space-x-1">
                      <span
                        className="w-3 h-3 rounded-full border border-black"
                        style={{ backgroundColor: preset.primary }}
                      />
                      <span
                        className="w-3 h-3 rounded-full border border-black"
                        style={{ backgroundColor: preset.secondary }}
                      />
                      <span
                        className="w-3 h-3 rounded-full border border-black"
                        style={{ backgroundColor: preset.alert }}
                      />
                    </span>
                    <span>{preset.label}</span>
                  </button>
                ))}
              </div>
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
              { key: 'navSettingsLabel', label: 'Menu Tab 4 (General Setting)' },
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
