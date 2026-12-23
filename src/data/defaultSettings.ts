import type { AlertReportSettings, BrandColorId, GeneralSettings } from '../types';

export const GENERAL_SETTINGS_STORAGE_KEY = 'roomsight_general_settings_v1';
export const ALERT_REPORT_STORAGE_KEY = 'roomsight_alert_report_v1';

export const DEFAULT_ALERT_REPORT_SETTINGS: AlertReportSettings = {
  autoSendEnabled: false,
  defaultTelegramEnabled: true,
  defaultWhatsAppEnabled: false,
  telegramBotToken: '',
  telegramChatId: '',
  waProvider: 'fonnte',
  waToken: '',
  waTarget: '',
  waPhoneNumberId: '',
  waWebhookUrl: '',
  alarmSoundMode: 'default',
  customAlarmDataUrl: null,
  customAlarmFileName: null,
  alarmVolume: 0.85,
};

export function loadSavedAlertReportSettings(): AlertReportSettings {
  try {
    const raw = localStorage.getItem(ALERT_REPORT_STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_ALERT_REPORT_SETTINGS, ...JSON.parse(raw) };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_ALERT_REPORT_SETTINGS };
}

export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
  appTitle: 'RoomSight Occupancy',
  appSubtitle:
    'Pemantauan okupansi ruangan real-time berbasis deteksi AI kamera (RTSP, Webcam, Video/Foto)',
  headerBadgeText: 'Hanya Hitung Orang (person)',
  logoType: 'icon',
  logoIcon: 'video',
  logoColor: 'cyan',
  customLogoDataUrl: null,

  navDashboardLabel: 'Dashboard',
  navLiveViewLabel: 'Live View',
  navAlertsLabel: 'Peringatan',
  navSettingsLabel: 'Setting',

  kpiTotalPersonsLabel: 'Total Orang (Seluruh Gedung)',
  kpiBuildingOccupancyLabel: 'Okupansi Total Gedung',
  kpiActiveCamerasLabel: 'Kamera Ruangan Aktif',
  kpiCapacityAlertsLabel: 'Peringatan Kapasitas',
  roomSummaryTitle: 'Okupansi per Ruangan',
  cameraGridTitle: 'Kamera Ruangan',
  trendChartTitle: 'Tren Okupansi Real-Time (Gedung & per Ruangan)',
  activityLogTitle: 'Log Aktivitas & Peringatan Okupansi',
  restrictedAlertTitle: 'Peringatan Restricted Area',

  unitPersonLabel: 'orang',
  roomItemLabel: 'Ruangan',
  floorItemLabel: 'Lantai',
  addRoomButtonLabel: 'Tambah Ruangan',
  statusEmptyLabel: 'Kosong',
  statusNormalLabel: 'Normal',
  statusBusyLabel: 'Ramai',
  statusFullLabel: 'Penuh',
  statusOverLabel: 'Melebihi Kapasitas',

  cyberPrimaryNeon: '#f3e600',
  cyberSecondaryNeon: '#04daf6',
  cyberAlertNeon: '#ff003c',
  cyberNeonIntensity: 1.0,
  cyberBgImageDataUrl: null,
  cyberBgOpacity: 0.45,
  cyberBgBlur: 2,
  cyberScanlines: true,
};

export const CYBERPUNK_NEON_PRESETS: {
  id: string;
  label: string;
  primary: string;
  secondary: string;
  alert: string;
}[] = [
  {
    id: 'nightcity',
    label: 'Night City 2077',
    primary: '#f3e600',
    secondary: '#04daf6',
    alert: '#ff003c',
  },
  {
    id: 'synthwave',
    label: 'Synthwave Magenta',
    primary: '#ff2a85',
    secondary: '#00f0ff',
    alert: '#ff003c',
  },
  {
    id: 'matrix',
    label: 'Toxic Matrix',
    primary: '#00ff66',
    secondary: '#00e5ff',
    alert: '#ff2a55',
  },
  {
    id: 'bladerunner',
    label: 'Blade Amber',
    primary: '#ff9e00',
    secondary: '#00d4ff',
    alert: '#ff1e56',
  },
  {
    id: 'tokyo',
    label: 'Neo Tokyo Violet',
    primary: '#d946ef',
    secondary: '#38bdf8',
    alert: '#fb7185',
  },
];

export function hexToRgbTriplet(hex: string, fallback = '243 230 0'): string {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return fallback;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `${r} ${g} ${b}`;
}

export const BRAND_COLOR_CLASSES: Record<
  BrandColorId,
  { label: string; boxClass: string; swatchClass: string }
> = {
  cyan: {
    label: 'Cyan / Biru',
    boxClass: 'from-cyan-400 to-blue-600 shadow-cyan-950/50 text-slate-950',
    swatchClass: 'bg-gradient-to-br from-cyan-400 to-blue-600',
  },
  emerald: {
    label: 'Hijau Emerald',
    boxClass: 'from-emerald-400 to-teal-600 shadow-emerald-950/50 text-slate-950',
    swatchClass: 'bg-gradient-to-br from-emerald-400 to-teal-600',
  },
  violet: {
    label: 'Ungu Violet',
    boxClass: 'from-violet-400 to-indigo-600 shadow-violet-950/50 text-white',
    swatchClass: 'bg-gradient-to-br from-violet-400 to-indigo-600',
  },
  amber: {
    label: 'Oranye / Amber',
    boxClass: 'from-amber-400 to-orange-600 shadow-amber-950/50 text-slate-950',
    swatchClass: 'bg-gradient-to-br from-amber-400 to-orange-600',
  },
  rose: {
    label: 'Merah Rose',
    boxClass: 'from-rose-400 to-red-600 shadow-rose-950/50 text-white',
    swatchClass: 'bg-gradient-to-br from-rose-400 to-red-600',
  },
  slate: {
    label: 'Abu Gelap',
    boxClass: 'from-slate-300 to-slate-500 shadow-slate-950/50 text-slate-950',
    swatchClass: 'bg-gradient-to-br from-slate-300 to-slate-500',
  },
};

export function loadSavedGeneralSettings(): GeneralSettings {
  try {
    const raw = localStorage.getItem(GENERAL_SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const merged = { ...DEFAULT_GENERAL_SETTINGS, ...parsed };
      if (merged.navSettingsLabel === 'General Setting') {
        merged.navSettingsLabel = 'Setting';
      }
      return merged;
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_GENERAL_SETTINGS };
}
