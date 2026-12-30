import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Users,
  Video,
  Plus,
  Download,
  ShieldCheck,
  AlertTriangle,
  SlidersHorizontal,
  Search,
  Radio,
  Cpu,
  Eye,
  EyeOff,
  Clock,
  Activity,
  RotateCcw,
  ShieldAlert,
  Volume2,
  VolumeX,
  LayoutDashboard,
  LayoutGrid,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Settings,
  Sun,
  Moon,
  MonitorDown,
  Maximize,
  Minimize2,
  HardHat,
  LogOut,
  Loader2,
  ScanFace,
} from 'lucide-react';
import type {
  ActivityEvent,
  AlertReportSettings,
  AppTheme,
  AuthUser,
  CameraSourceType,
  DetectionZone,
  DetectorModelBase,
  GeneralSettings,
  IntrusionAlertRecord,
  OccupancyHistoryPoint,
  PpeItemId,
  RoomConfig,
  RoomTelemetry,
  RtspHealth,
  StabilizationLevel,
  SummarySortDir,
  SummarySortKey,
} from './types';
import { DEFAULT_ROOMS, getOccupancyLevel, isRestrictedScheduleActive } from './data/defaultRooms';
import {
  ALERT_REPORT_STORAGE_KEY,
  DEFAULT_ALERT_REPORT_SETTINGS,
  DEFAULT_GENERAL_SETTINGS,
  GENERAL_SETTINGS_STORAGE_KEY,
  loadSavedAlertReportSettings,
  loadSavedGeneralSettings,
} from './data/defaultSettings';
import { getSensitivityMeta, loadPersonDetector, type DetectorStatus } from './services/personDetector';
import { STABILIZATION_PROFILES } from './services/occupancyStabilizer';
import {
  playRestrictedAreaAlarm,
  sendBrowserIntrusionNotification,
  stopRestrictedAreaAlarm,
} from './services/alertAudio';
import {
  resolveReportChannels,
  sendAlertScreenshotReport,
  type DispatchChannel,
} from './services/reportDispatcher';
import { fetchCurrentUser, logoutApi } from './services/authApi';
import {
  fetchCustomAlarmAudioApi,
  fetchGlobalConfigApi,
  fetchGlobalConfigVersionApi,
  fetchPublicBrandingApi,
  fetchUserPreferencesApi,
  saveGlobalConfigApi,
  saveUserPreferencesApi,
} from './services/configApi';
import {
  fetchPpeStatusApi,
  INITIAL_PPE_STATUS,
  PPE_ITEM_META,
  type PpeEngineStatus,
} from './services/ppeApi';
import {
  acknowledgeAllEventsApi,
  bulkDeleteEventsApi,
  clearEventsApi,
  fetchEventsApi,
  patchEventApi,
  saveEventApi,
} from './services/eventsApi';
import { CameraFeedCard } from './components/CameraFeedCard';
import { RoomOccupancySummary } from './components/RoomOccupancySummary';
import { LoginView } from './components/LoginView';
import { BrandLogo } from './components/BrandLogo';

const OccupancyChart = lazy(() =>
  import('./components/OccupancyChart').then((m) => ({ default: m.OccupancyChart }))
);
const AlertsCenter = lazy(() =>
  import('./components/AlertsCenter').then((m) => ({ default: m.AlertsCenter }))
);
const FaceRecognitionView = lazy(() =>
  import('./components/FaceRecognitionView').then((m) => ({ default: m.FaceRecognitionView }))
);
const GeneralSettingsView = lazy(() =>
  import('./components/GeneralSettingsView').then((m) => ({ default: m.GeneralSettingsView }))
);
const UsersView = lazy(() =>
  import('./components/UsersView').then((m) => ({ default: m.UsersView }))
);
const RoomModal = lazy(() =>
  import('./components/RoomModal').then((m) => ({ default: m.RoomModal }))
);
const SpotlightModal = lazy(() =>
  import('./components/SpotlightModal').then((m) => ({ default: m.SpotlightModal }))
);

function LazyViewFallback({ label = 'Memuat modul...' }: { label?: string }) {
  return (
    <div className="bg-surface-900/90 border border-slate-800 rounded-2xl p-6 flex items-center justify-center gap-2.5 text-xs text-slate-400">
      <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
      <span>{label}</span>
    </div>
  );
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const STORAGE_KEY = 'roomsight_rooms_v1';
const SETTINGS_STORAGE_KEY = 'roomsight_sensitivity_v1';
const GRID_STORAGE_KEY = 'roomsight_grid_layout_v1';
const THEME_STORAGE_KEY = 'roomsight_theme_v1';

function loadSavedTheme(): AppTheme {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'atmosphere' || raw === 'atmosphere-dark') return raw;
    if (raw === 'light') return 'atmosphere';
    if (raw === 'dark' || raw === 'cyberpunk') return 'atmosphere-dark';
  } catch {
    // ignore
  }
  return 'atmosphere-dark';
}

function HeaderIconTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="relative inline-flex group/htip">
      {children}
      <span
        role="tooltip"
        className="theme-keep-dark pointer-events-none opacity-0 group-hover/htip:opacity-100 transition-opacity duration-150 absolute top-full right-0 mt-1.5 z-[90] px-2.5 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap shadow-xl"
      >
        {label}
      </span>
    </span>
  );
}

interface GridLayoutPref {
  windowCount: number; // 0 = Semua, or 1, 2, 4, 6, 9, 12
  gridCols: 1 | 2 | 3 | 4;
}

function loadSavedGridLayout(): GridLayoutPref {
  try {
    const raw = localStorage.getItem(GRID_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const wc = Number(parsed.windowCount);
      const cols = Number(parsed.gridCols);
      return {
        windowCount: [0, 1, 2, 4, 6, 9, 12].includes(wc) ? wc : 4,
        gridCols: cols === 1 || cols === 2 || cols === 3 || cols === 4 ? cols : 2,
      };
    }
  } catch {
    // ignore
  }
  return { windowCount: 4, gridCols: 2 };
}

function loadSavedSensitivity(): {
  minConfidence: number;
  showBelowThreshold: boolean;
  stabilizationLevel: StabilizationLevel;
  modelBase: DetectorModelBase;
  restrictedModelBase: DetectorModelBase;
} {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const val = Number(parsed.minConfidence);
      const stab = parsed.stabilizationLevel;
      const validStab: StabilizationLevel =
        stab === 'off' || stab === 'light' || stab === 'balanced' || stab === 'strong'
          ? stab
          : 'balanced';
      const validModel: DetectorModelBase =
        parsed.modelBase === 'lite_mobilenet_v2' ? 'lite_mobilenet_v2' : 'mobilenet_v2';
      const validRestrictedModel: DetectorModelBase =
        parsed.restrictedModelBase === 'lite_mobilenet_v2' ? 'lite_mobilenet_v2' : 'mobilenet_v2';
      return {
        minConfidence: Number.isFinite(val) ? Math.min(0.95, Math.max(0.15, val)) : 0.45,
        showBelowThreshold:
          typeof parsed.showBelowThreshold === 'boolean' ? parsed.showBelowThreshold : true,
        stabilizationLevel: validStab,
        modelBase: validModel,
        restrictedModelBase: validRestrictedModel,
      };
    }
  } catch {
    // ignore
  }
  return {
    minConfidence: 0.45,
    showBelowThreshold: true,
    stabilizationLevel: 'balanced',
    modelBase: 'mobilenet_v2',
    restrictedModelBase: 'mobilenet_v2',
  };
}

function loadSavedRooms(): RoomConfig[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_ROOMS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_ROOMS;
}

export default function App() {
  const [rooms, setRooms] = useState<RoomConfig[]>(loadSavedRooms);
  const [telemetryMap, setTelemetryMap] = useState<Record<string, RoomTelemetry>>({});
  const [history, setHistory] = useState<OccupancyHistoryPoint[]>([]);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [alerts, setAlerts] = useState<IntrusionAlertRecord[]>([]);
  /** Persistent dashboard popups per roomId — NEVER auto-dismiss; only dismissed when Open View is clicked */
  const [pendingPopups, setPendingPopups] = useState<Record<string, IntrusionAlertRecord>>({});

  // Authentication state
  const [authChecked, setAuthChecked] = useState<boolean>(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);

  // Navigation, Theme, General Settings, On-Demand Live View, Video Wall, Grid Layout & Drag-and-Drop state
  const [activeTab, setActiveTab] = useState<'dashboard' | 'liveview' | 'faces' | 'alerts' | 'users' | 'settings'>('dashboard');
  const [pendingRegisterFaceEvent, setPendingRegisterFaceEvent] = useState<IntrusionAlertRecord | null>(null);
  const [videoWallActive, setVideoWallActive] = useState<boolean>(false);
  const [videoWallFocusRoomId, setVideoWallFocusRoomId] = useState<string | null>(null);
  const videoWallContainerRef = useRef<HTMLDivElement | null>(null);
  const [theme, setTheme] = useState<AppTheme>(loadSavedTheme);
  const [generalSettings, setGeneralSettings] = useState<GeneralSettings>(loadSavedGeneralSettings);
  const [alertReportSettings, setAlertReportSettings] = useState<AlertReportSettings>(
    loadSavedAlertReportSettings
  );
  const [openLiveViewIds, setOpenLiveViewIds] = useState<Record<string, boolean>>({});
  const [globalAlarmMuted, setGlobalAlarmMuted] = useState<boolean>(false);
  const [installPromptEvent, setInstallPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isPwaInstalled, setIsPwaInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  });
  const savedGrid = useMemo(loadSavedGridLayout, []);
  const [windowCount, setWindowCount] = useState<number>(savedGrid.windowCount);
  const [gridCols, setGridCols] = useState<1 | 2 | 3 | 4>(savedGrid.gridCols);
  const [roomOrder, setRoomOrder] = useState<string[]>([]);
  const [summaryViewMode, setSummaryViewMode] = useState<'cards' | 'table'>('cards');
  const [summarySortBy, setSummarySortBy] = useState<SummarySortKey>('custom');
  const [summarySortDir, setSummarySortDir] = useState<SummarySortDir>('desc');
  const [cameraPage, setCameraPage] = useState<number>(1);
  const [draggedRoomId, setDraggedRoomId] = useState<string | null>(null);
  const [dropTargetRoomId, setDropTargetRoomId] = useState<string | null>(null);

  // AI & Detection controls
  const savedSens = useMemo(loadSavedSensitivity, []);
  const [minConfidence, setMinConfidence] = useState<number>(savedSens.minConfidence);
  const [showBelowThreshold, setShowBelowThreshold] = useState<boolean>(savedSens.showBelowThreshold);
  const [stabilizationLevel, setStabilizationLevel] = useState<StabilizationLevel>(
    savedSens.stabilizationLevel
  );
  const [modelBase, setModelBase] = useState<DetectorModelBase>(savedSens.modelBase);
  const [restrictedModelBase, setRestrictedModelBase] = useState<DetectorModelBase>(
    savedSens.restrictedModelBase
  );
  const [detectorStatus, setDetectorStatus] = useState<DetectorStatus>({
    state: 'loading',
    backend: 'initializing',
    modelBase: savedSens.modelBase,
  });
  const [detectionIntervalMs, setDetectionIntervalMs] = useState<number>(800);
  const [showBoxes, setShowBoxes] = useState<boolean>(true);

  // Filters & Modals
  const [searchQuery, setSearchQuery] = useState('');
  const [floorFilter, setFloorFilter] = useState('ALL');
  const [selectedChartRoomId, setSelectedChartRoomId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<RoomConfig | null>(null);
  const [inspectedRoomId, setInspectedRoomId] = useState<string | null>(null);

  // RTSP Bridge Server Health
  const [rtspHealth, setRtspHealth] = useState<RtspHealth>({
    checked: false,
    ok: false,
    ffmpegAvailable: false,
    ffmpegSource: null,
    activeStreams: 0,
  });
  const [ppeStatus, setPpeStatus] = useState<PpeEngineStatus>(INITIAL_PPE_STATUS);

  const refreshPpeStatus = useCallback(() => {
    fetchPpeStatusApi().then((st) => {
      if (st) setPpeStatus(st);
    });
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    refreshPpeStatus();
    // Hydrate persisted captured events (APD, New Face, Restricted Area, Motion, Capacity)
    fetchEventsApi().then((res) => {
      if (res.ok) setAlerts(res.events);
    });
  }, [currentUser?.id, refreshPpeStatus]);

  useEffect(() => {
    if (!currentUser || ppeStatus.downloadState.status !== 'downloading') return;
    const timer = setInterval(refreshPpeStatus, 1500);
    return () => clearInterval(timer);
  }, [currentUser, ppeStatus.downloadState.status, refreshPpeStatus]);

  const prevOverCapRef = useRef<Record<string, boolean>>({});
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const orderedRoomsRef = useRef<RoomConfig[]>(rooms);
  const telemetryRef = useRef(telemetryMap);
  telemetryRef.current = telemetryMap;
  const globalAlarmMutedRef = useRef(globalAlarmMuted);
  globalAlarmMutedRef.current = globalAlarmMuted;
  const alertReportSettingsRef = useRef(alertReportSettings);
  alertReportSettingsRef.current = alertReportSettings;

  // Server sync guards (Global Config on Server + Per-Profile Layout Preferences)
  const serverHydratedRef = useRef<boolean>(false);
  const isApplyingServerRef = useRef<boolean>(false);
  const pendingGlobalSaveRef = useRef<boolean>(false);
  const lastGlobalUpdatedAtRef = useRef<number>(0);

  // Check existing login session & public branding on startup
  useEffect(() => {
    let mounted = true;
    fetchPublicBrandingApi().then((branding) => {
      if (!mounted || !branding) return;
      setGeneralSettings((prev) => ({ ...prev, ...branding }));
    });
    fetchCurrentUser()
      .then((user) => {
        if (!mounted) return;
        setCurrentUser(user);
        setAuthChecked(true);
      })
      .catch(() => {
        if (!mounted) return;
        setCurrentUser(null);
        setAuthChecked(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Hydrate Global Server Config + Per-User Profile Layout whenever a user logs in
  useEffect(() => {
    if (!currentUser) {
      serverHydratedRef.current = false;
      isApplyingServerRef.current = false;
      lastGlobalUpdatedAtRef.current = 0;
      return;
    }

    let cancelled = false;
    serverHydratedRef.current = false;

    const hydrateFromServer = async () => {
      const [globalRes, prefsRes] = await Promise.all([
        fetchGlobalConfigApi(true),
        fetchUserPreferencesApi(),
      ]);
      if (cancelled) return;

      isApplyingServerRef.current = true;

      // 1. Global Server Config (rooms, sensitivity, generalSettings, WA/Telegram)
      if (globalRes.ok && globalRes.config) {
        const cfg = globalRes.config;
        if (Array.isArray(cfg.rooms) && cfg.rooms.length > 0) {
          setRooms(cfg.rooms);
        }
        if (cfg.sensitivity && typeof cfg.sensitivity === 'object') {
          const s = cfg.sensitivity;
          if (typeof s.minConfidence === 'number') setMinConfidence(s.minConfidence);
          if (typeof s.showBelowThreshold === 'boolean') setShowBelowThreshold(s.showBelowThreshold);
          if (
            s.stabilizationLevel === 'off' ||
            s.stabilizationLevel === 'light' ||
            s.stabilizationLevel === 'balanced' ||
            s.stabilizationLevel === 'strong'
          ) {
            setStabilizationLevel(s.stabilizationLevel);
          }
          if (s.modelBase === 'mobilenet_v2' || s.modelBase === 'lite_mobilenet_v2') {
            setModelBase(s.modelBase);
          }
          if (
            s.restrictedModelBase === 'mobilenet_v2' ||
            s.restrictedModelBase === 'lite_mobilenet_v2'
          ) {
            setRestrictedModelBase(s.restrictedModelBase);
          }
          if (typeof s.detectionIntervalMs === 'number') {
            setDetectionIntervalMs(s.detectionIntervalMs);
          }
        }
        if (cfg.generalSettings && typeof cfg.generalSettings === 'object') {
          const nextGs = { ...DEFAULT_GENERAL_SETTINGS, ...cfg.generalSettings };
          if (nextGs.navSettingsLabel === 'General Setting') {
            nextGs.navSettingsLabel = 'Setting';
          }
          setGeneralSettings(nextGs);
        }
        if (cfg.alertReportSettings && typeof cfg.alertReportSettings === 'object') {
          const nextAr = { ...DEFAULT_ALERT_REPORT_SETTINGS, ...cfg.alertReportSettings };
          setAlertReportSettings(nextAr);

          // Lazily hydrate heavy custom alarm audio blob AFTER initial render so startup stays tiny (~3 KB)
          if (nextAr.customAlarmDataUrl === '__KEEP_SERVER_AUDIO__') {
            setTimeout(async () => {
              if (cancelled) return;
              const audioRes = await fetchCustomAlarmAudioApi();
              if (cancelled || !audioRes?.customAlarmDataUrl) return;
              isApplyingServerRef.current = true;
              setAlertReportSettings((prev) =>
                prev.customAlarmDataUrl === '__KEEP_SERVER_AUDIO__'
                  ? {
                      ...prev,
                      customAlarmDataUrl: audioRes.customAlarmDataUrl,
                      customAlarmFileName:
                        audioRes.customAlarmFileName ?? prev.customAlarmFileName,
                    }
                  : prev
              );
              setTimeout(() => {
                isApplyingServerRef.current = false;
              }, 50);
            }, 900);
          }
        }
        lastGlobalUpdatedAtRef.current = cfg.updatedAt || Date.now();
      } else if (globalRes.ok && !globalRes.config && currentUser.role !== 'viewer') {
        // First-time migration: seed global server config from current browser state
        const seeded = await saveGlobalConfigApi({
          rooms: roomsRef.current,
          sensitivity: {
            minConfidence,
            showBelowThreshold,
            stabilizationLevel,
            modelBase,
            restrictedModelBase,
            detectionIntervalMs,
          },
          generalSettings,
          alertReportSettings: alertReportSettingsRef.current,
        });
        if (!cancelled && seeded.ok && seeded.config?.updatedAt) {
          lastGlobalUpdatedAtRef.current = seeded.config.updatedAt;
        }
      }

      // 2. Per-Profile Layout Preferences (theme, grid, windowCount, drag-and-drop roomOrder, summary view/sort)
      if (prefsRes.ok && prefsRes.prefs) {
        const p = prefsRes.prefs;
        if (p.theme === 'atmosphere' || p.theme === 'atmosphere-dark') {
          setTheme(p.theme);
        } else if ((p.theme as string) === 'light') {
          setTheme('atmosphere');
        } else if ((p.theme as string) === 'dark' || (p.theme as string) === 'cyberpunk') {
          setTheme('atmosphere-dark');
        }
        if ([0, 1, 2, 4, 6, 9, 12].includes(p.windowCount)) {
          setWindowCount(p.windowCount);
        }
        if (p.gridCols === 1 || p.gridCols === 2 || p.gridCols === 3 || p.gridCols === 4) {
          setGridCols(p.gridCols);
        }
        if (Array.isArray(p.roomOrder)) {
          setRoomOrder(p.roomOrder);
        }
        if (p.summaryViewMode === 'cards' || p.summaryViewMode === 'table') {
          setSummaryViewMode(p.summaryViewMode);
        }
        if (p.summarySortBy) {
          setSummarySortBy(p.summarySortBy);
        }
        if (p.summarySortDir === 'asc' || p.summarySortDir === 'desc') {
          setSummarySortDir(p.summarySortDir);
        }
        if (typeof p.showBoxes === 'boolean') {
          setShowBoxes(p.showBoxes);
        }
      } else if (prefsRes.ok && !prefsRes.prefs) {
        // Brand-new profile: initialize with clean default order and save to this user's profile
        setRoomOrder([]);
        saveUserPreferencesApi({
          theme,
          windowCount,
          gridCols,
          roomOrder: [],
          summaryViewMode,
          summarySortBy,
          summarySortDir,
          showBoxes,
        }).catch(() => undefined);
      }

      setTimeout(() => {
        if (cancelled) return;
        isApplyingServerRef.current = false;
        serverHydratedRef.current = true;
      }, 50);
    };

    hydrateFromServer();

    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  // Periodically check for global config updates made by another admin/operator (every 15s)
  useEffect(() => {
    if (!currentUser) return;
    const timer = setInterval(async () => {
      if (!serverHydratedRef.current || pendingGlobalSaveRef.current || isApplyingServerRef.current) {
        return;
      }
      const serverUpdatedAt = await fetchGlobalConfigVersionApi();
      if (!serverUpdatedAt || serverUpdatedAt <= lastGlobalUpdatedAtRef.current) return;

      const res = await fetchGlobalConfigApi(true);
      if (!res.ok || !res.config?.updatedAt) return;
      if (res.config.updatedAt <= lastGlobalUpdatedAtRef.current) return;

      isApplyingServerRef.current = true;
      lastGlobalUpdatedAtRef.current = res.config.updatedAt;
      const cfg = res.config;
      if (Array.isArray(cfg.rooms) && cfg.rooms.length > 0) setRooms(cfg.rooms);
      if (cfg.sensitivity) {
        const s = cfg.sensitivity;
        if (typeof s.minConfidence === 'number') setMinConfidence(s.minConfidence);
        if (typeof s.showBelowThreshold === 'boolean') setShowBelowThreshold(s.showBelowThreshold);
        if (s.stabilizationLevel) setStabilizationLevel(s.stabilizationLevel);
        if (s.modelBase) setModelBase(s.modelBase);
        if (s.restrictedModelBase) setRestrictedModelBase(s.restrictedModelBase);
        if (typeof s.detectionIntervalMs === 'number') setDetectionIntervalMs(s.detectionIntervalMs);
      }
      if (cfg.generalSettings) {
        const nextGs = { ...DEFAULT_GENERAL_SETTINGS, ...cfg.generalSettings };
        if (nextGs.navSettingsLabel === 'General Setting') {
          nextGs.navSettingsLabel = 'Setting';
        }
        setGeneralSettings(nextGs);
      }
      if (cfg.alertReportSettings) {
        const nextAr = { ...DEFAULT_ALERT_REPORT_SETTINGS, ...cfg.alertReportSettings };
        setAlertReportSettings((prev) => ({
          ...nextAr,
          customAlarmDataUrl:
            nextAr.customAlarmDataUrl === '__KEEP_SERVER_AUDIO__'
              ? prev.customAlarmDataUrl
              : nextAr.customAlarmDataUrl,
        }));
      }
      setTimeout(() => {
        isApplyingServerRef.current = false;
      }, 50);
    }, 15000);
    return () => clearInterval(timer);
  }, [currentUser]);

  // Debounced auto-save of GLOBAL config to server (admin & operator only)
  useEffect(() => {
    if (!currentUser || currentUser.role === 'viewer') return;
    if (!serverHydratedRef.current || isApplyingServerRef.current) return;

    pendingGlobalSaveRef.current = true;
    const timer = setTimeout(async () => {
      const res = await saveGlobalConfigApi({
        rooms,
        sensitivity: {
          minConfidence,
          showBelowThreshold,
          stabilizationLevel,
          modelBase,
          restrictedModelBase,
          detectionIntervalMs,
        },
        generalSettings,
        alertReportSettings,
      });
      if (res.ok && res.config?.updatedAt) {
        lastGlobalUpdatedAtRef.current = res.config.updatedAt;
      }
      pendingGlobalSaveRef.current = false;
    }, 450);

    return () => {
      clearTimeout(timer);
    };
  }, [
    currentUser,
    rooms,
    minConfidence,
    showBelowThreshold,
    stabilizationLevel,
    modelBase,
    restrictedModelBase,
    detectionIntervalMs,
    generalSettings,
    alertReportSettings,
  ]);

  // Debounced auto-save of PER-PROFILE layout preferences to server (all logged-in roles)
  useEffect(() => {
    if (!currentUser) return;
    if (!serverHydratedRef.current || isApplyingServerRef.current) return;

    const timer = setTimeout(() => {
      saveUserPreferencesApi({
        theme,
        windowCount,
        gridCols,
        roomOrder,
        summaryViewMode,
        summarySortBy,
        summarySortDir,
        showBoxes,
      }).catch(() => undefined);
    }, 350);

    return () => clearTimeout(timer);
  }, [
    currentUser,
    theme,
    windowCount,
    gridCols,
    roomOrder,
    summaryViewMode,
    summarySortBy,
    summarySortDir,
    showBoxes,
  ]);

  const handleLogout = async () => {
    serverHydratedRef.current = false;
    setVideoWallActive(false);
    setVideoWallFocusRoomId(null);
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => undefined);
    }
    await logoutApi();
    setCurrentUser(null);
    setActiveTab('dashboard');
    setOpenLiveViewIds({});
    setRoomOrder([]);
  };

  const handleEnterVideoWall = useCallback(async () => {
    setActiveTab('liveview');
    setVideoWallFocusRoomId(null);
    setVideoWallActive(true);
    // Request browser native fullscreen on the Video Wall container (falls back cleanly to fixed inset-0)
    setTimeout(() => {
      const el = videoWallContainerRef.current;
      if (el && typeof el.requestFullscreen === 'function' && !document.fullscreenElement) {
        el.requestFullscreen().catch(() => undefined);
      }
    }, 30);
  }, []);

  const handleExitVideoWall = useCallback(async () => {
    setVideoWallFocusRoomId(null);
    setVideoWallActive(false);
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
    }
  }, []);

  const handleToggleVideoWallFocus = useCallback((roomId: string) => {
    setVideoWallFocusRoomId((prev) => (prev === roomId ? null : roomId));
  }, []);

  // Sync Video Wall state when user presses ESC or exits browser native fullscreen
  useEffect(() => {
    if (!videoWallActive) return;
    let enteredNative = false;
    const onFsChange = () => {
      if (document.fullscreenElement === videoWallContainerRef.current) {
        enteredNative = true;
      } else if (enteredNative && !document.fullscreenElement) {
        setVideoWallFocusRoomId(null);
        setVideoWallActive(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (videoWallFocusRoomId) {
          setVideoWallFocusRoomId(null);
        } else {
          setVideoWallActive(false);
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [videoWallActive, videoWallFocusRoomId]);

  // Save rooms to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(rooms));
    } catch {
      // ignore
    }
  }, [rooms]);

  // Sync theme attribute on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'atmosphere' ? '#dfe5ec' : '#1e222a');
    }

    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Listen for browser PWA install prompt
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsPwaInstalled(true);
      setInstallPromptEvent(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstallPwa = async () => {
    if (!installPromptEvent) return;
    await installPromptEvent.prompt();
    const choice = await installPromptEvent.userChoice.catch(() => null);
    if (choice?.outcome === 'accepted') {
      setIsPwaInstalled(true);
    }
    setInstallPromptEvent(null);
  };

  // Save general settings to localStorage & sync document title
  useEffect(() => {
    try {
      localStorage.setItem(GENERAL_SETTINGS_STORAGE_KEY, JSON.stringify(generalSettings));
    } catch {
      // ignore
    }
    if (generalSettings.appTitle.trim()) {
      document.title = generalSettings.appTitle.trim();
    }
  }, [generalSettings]);

  // Save WA / Telegram alert report settings to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(ALERT_REPORT_STORAGE_KEY, JSON.stringify(alertReportSettings));
    } catch {
      // ignore
    }
  }, [alertReportSettings]);

  // Save grid layout preferences to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(GRID_STORAGE_KEY, JSON.stringify({ windowCount, gridCols }));
    } catch {
      // ignore
    }
  }, [windowCount, gridCols]);

  // Save sensitivity & stabilization preferences to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({
          minConfidence,
          showBelowThreshold,
          stabilizationLevel,
          modelBase,
          restrictedModelBase,
        })
      );
    } catch {
      // ignore
    }
  }, [minConfidence, showBelowThreshold, stabilizationLevel, modelBase, restrictedModelBase]);

  // Preload Restricted Area model in the background if different from global model (after login)
  useEffect(() => {
    if (!currentUser) return;
    const hasRestricted = rooms.some((r) => r.isRestrictedArea);
    if (!hasRestricted) return;
    if (restrictedModelBase !== modelBase) {
      loadPersonDetector(restrictedModelBase).catch(() => undefined);
    }
  }, [currentUser, rooms, restrictedModelBase, modelBase]);

  // Lazy-load TensorFlow.js COCO-SSD model only AFTER login + initial dashboard paint settles
  // Prevents 1.9MB TF.js + WebGL shader compilation from blocking First Paint & config hydration
  useEffect(() => {
    if (!currentUser) return;
    let mounted = true;
    setDetectorStatus({ state: 'loading', backend: 'initializing', modelBase });

    const startLoad = () => {
      if (!mounted) return;
      loadPersonDetector(modelBase)
        .then(({ backend, modelBase: loadedBase }) => {
          if (!mounted) return;
          setDetectorStatus({ state: 'ready', backend, modelBase: loadedBase });
          setEvents((prev) => [
            {
              id: `sys-${Date.now()}`,
              timestamp: Date.now(),
              roomId: 'system',
              roomName: 'AI Engine',
              type: 'system',
              message: `Model ${loadedBase === 'mobilenet_v2' ? 'Akurat (MobileNetV2)' : 'Ringan (Lite)'} · ${backend.toUpperCase()} siap. Hanya menghitung objek person.`,
            },
            ...prev.slice(0, 49),
          ]);
        })
        .catch((err) => {
          if (!mounted) return;
          setDetectorStatus({
            state: 'error',
            backend: 'none',
            modelBase,
            error: err instanceof Error ? err.message : 'Gagal memuat model AI',
          });
        });
    };

    const deferTimer = setTimeout(startLoad, 650);

    return () => {
      mounted = false;
      clearTimeout(deferTimer);
    };
  }, [currentUser, modelBase]);

  // Poll RTSP Bridge server health
  useEffect(() => {
    const checkHealth = async () => {
      try {
        const res = await fetch('/api/health');
        if (!res.ok) throw new Error('HTTP error');
        const data = await res.json();
        setRtspHealth({
          checked: true,
          ok: Boolean(data.ok),
          ffmpegAvailable: Boolean(data.ffmpegAvailable),
          ffmpegSource: data.ffmpegSource ?? null,
          activeStreams: Number(data.activeStreams) || 0,
          system: data.system ?? null,
        });
      } catch {
        setRtspHealth({
          checked: true,
          ok: false,
          ffmpegAvailable: false,
          ffmpegSource: null,
          activeStreams: 0,
        });
      }
    };

    checkHealth();
    const timer = setInterval(checkHealth, 8000);
    return () => clearInterval(timer);
  }, []);

  // Handle per-room telemetry updates
  const handleTelemetry = useCallback((roomId: string, update: Partial<RoomTelemetry>) => {
    setTelemetryMap((prev) => {
      const existing = prev[roomId];
      const nextCount = update.personCount ?? existing?.personCount ?? 0;
      const nextPeak = Math.max(existing?.peakToday ?? 0, nextCount);

      const merged: RoomTelemetry = {
        roomId,
        personCount: nextCount,
        rawPersonCount: update.rawPersonCount ?? existing?.rawPersonCount,
        outsideZoneCount: update.outsideZoneCount ?? existing?.outsideZoneCount ?? 0,
        outsideZoneDetections:
          update.outsideZoneDetections ?? existing?.outsideZoneDetections ?? [],
        ignoredNonPersonCount: update.ignoredNonPersonCount ?? existing?.ignoredNonPersonCount ?? 0,
        detections: update.detections ?? existing?.detections ?? [],
        belowThresholdDetections:
          update.belowThresholdDetections ?? existing?.belowThresholdDetections ?? [],
        motionDetected: update.motionDetected ?? existing?.motionDetected ?? false,
        motionPercent: update.motionPercent ?? existing?.motionPercent ?? 0,
        motionBoxes: update.motionBoxes ?? existing?.motionBoxes ?? [],
        restrictedMovingCount: update.restrictedMovingCount ?? existing?.restrictedMovingCount ?? 0,
        effectiveThreshold: update.effectiveThreshold ?? existing?.effectiveThreshold ?? minConfidence,
        sourceWidth: update.sourceWidth ?? existing?.sourceWidth ?? 640,
        sourceHeight: update.sourceHeight ?? existing?.sourceHeight ?? 360,
        status: update.status ?? existing?.status ?? 'idle',
        statusMessage: update.statusMessage ?? existing?.statusMessage,
        lastUpdated: update.lastUpdated ?? Date.now(),
        avgConfidence: update.avgConfidence ?? existing?.avgConfidence ?? 0,
        peakToday: nextPeak,
      };

      // Check capacity alert transitions
      const room = roomsRef.current.find((r) => r.id === roomId);
      if (room) {
        const isFull = nextCount >= room.capacity && room.capacity > 0;
        const wasFull = Boolean(prevOverCapRef.current[roomId]);
        if (isFull && !wasFull) {
          prevOverCapRef.current[roomId] = true;
          const capMsg =
            nextCount > room.capacity
              ? `Melebihi kapasitas! ${nextCount} orang terdeteksi (maks ${room.capacity}).`
              : `Ruangan penuh: ${nextCount}/${room.capacity} orang terdeteksi.`;
          setEvents((ev) => [
            {
              id: `alert-${roomId}-${Date.now()}`,
              timestamp: Date.now(),
              roomId,
              roomName: room.name,
              type: 'alert',
              message: capMsg,
              personCount: nextCount,
              capacity: room.capacity,
            },
            ...ev.slice(0, 49),
          ]);
          const capRecord: IntrusionAlertRecord = {
            id: `cap-${roomId}-${Date.now()}`,
            timestamp: Date.now(),
            roomId,
            roomName: room.name,
            floor: room.floor,
            personCount: nextCount,
            maxConfidence: merged.avgConfidence,
            acknowledged: false,
            kind: 'capacity',
            message: capMsg,
          };
          setAlerts((prevAlerts) => [capRecord, ...prevAlerts.slice(0, 599)]);
          saveEventApi(capRecord).catch(() => undefined);
        } else if (!isFull && wasFull) {
          prevOverCapRef.current[roomId] = false;
          setEvents((ev) => [
            {
              id: `norm-${roomId}-${Date.now()}`,
              timestamp: Date.now(),
              roomId,
              roomName: room.name,
              type: 'update',
              message: `Okupansi kembali normal (${nextCount}/${room.capacity} orang).`,
              personCount: nextCount,
              capacity: room.capacity,
            },
            ...ev.slice(0, 49),
          ]);
        }
      }

      return { ...prev, [roomId]: merged };
    });
  }, []);

  // Record occupancy history every 3 seconds
  useEffect(() => {
    const sample = () => {
      const currentRooms = roomsRef.current;
      const currentTele = telemetryRef.current;
      const byRoom: Record<string, number> = {};
      let total = 0;

      for (const r of currentRooms) {
        const count = r.enabled ? currentTele[r.id]?.personCount ?? 0 : 0;
        byRoom[r.id] = count;
        total += count;
      }

      const now = Date.now();
      const label = new Date(now).toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      setHistory((prev) => [...prev.slice(-29), { timestamp: now, label, total, byRoom }]);
    };

    const initial = setTimeout(sample, 1000);
    const interval = setInterval(sample, 3000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, []);

  // Derived KPI metrics
  const metrics = useMemo(() => {
    let totalPersons = 0;
    let totalCapacity = 0;
    let activeCameras = 0;
    let alertRooms = 0;
    let totalIgnored = 0;

    for (const r of rooms) {
      totalCapacity += r.capacity;
      const tele = telemetryMap[r.id];
      const count = r.enabled ? tele?.personCount ?? 0 : 0;
      totalPersons += count;
      totalIgnored += r.enabled ? tele?.ignoredNonPersonCount ?? 0 : 0;
      if (r.enabled && tele?.status === 'live') activeCameras += 1;
      if (r.enabled && count >= r.capacity) alertRooms += 1;
    }

    const overallPercent = totalCapacity > 0 ? Math.round((totalPersons / totalCapacity) * 100) : 0;
    return { totalPersons, totalCapacity, activeCameras, alertRooms, overallPercent, totalIgnored };
  }, [rooms, telemetryMap]);

  // Apply current user's personal drag-and-drop room ordering without mutating global server order
  const orderedRooms = useMemo(() => {
    if (!roomOrder.length) return rooms;
    const byId = new Map(rooms.map((r) => [r.id, r]));
    const seen = new Set<string>();
    const ordered: RoomConfig[] = [];
    for (const id of roomOrder) {
      const r = byId.get(id);
      if (r && !seen.has(id)) {
        seen.add(id);
        ordered.push(r);
      }
    }
    for (const r of rooms) {
      if (!seen.has(r.id)) ordered.push(r);
    }
    return ordered;
  }, [rooms, roomOrder]);
  orderedRoomsRef.current = orderedRooms;

  const floors = useMemo(() => {
    const set = new Set(orderedRooms.map((r) => r.floor));
    return ['ALL', ...Array.from(set)];
  }, [orderedRooms]);

  const filteredRooms = useMemo(() => {
    return orderedRooms.filter((r) => {
      const matchFloor = floorFilter === 'ALL' || r.floor === floorFilter;
      const q = searchQuery.trim().toLowerCase();
      const matchSearch =
        !q || r.name.toLowerCase().includes(q) || r.floor.toLowerCase().includes(q);
      return matchFloor && matchSearch;
    });
  }, [orderedRooms, floorFilter, searchQuery]);

  const handleIntrusionAlert = useCallback(
    (payload: {
      room: RoomConfig;
      personCount: number;
      maxConfidence: number;
      snapshotDataUrl?: string;
    }) => {
      const { room, personCount, maxConfidence, snapshotDataUrl } = payload;
      const now = Date.now();
      const msg = `INTRUSI AREA TERLARANG! Terdeteksi ${personCount} orang bergerak di ${room.name} (Kemiripan + Gerak terpenuhi).`;
      const record: IntrusionAlertRecord = {
        id: `intr-${room.id}-${now}`,
        timestamp: now,
        roomId: room.id,
        roomName: room.name,
        floor: room.floor,
        personCount,
        maxConfidence,
        snapshotDataUrl,
        acknowledged: false,
        kind: 'restricted',
        message: msg,
      };

      setAlerts((prev) => [record, ...prev.slice(0, 599)]);
      saveEventApi(record).catch(() => undefined);

      // Pin persistent popup on dashboard until operator explicitly clicks "Open View"
      setPendingPopups((prev) => ({
        ...prev,
        [room.id]: record,
      }));

      setEvents((ev) => [
        {
          id: `ev-intr-${room.id}-${now}`,
          timestamp: now,
          roomId: room.id,
          roomName: room.name,
          type: 'alert',
          message: msg,
          personCount,
          capacity: room.capacity,
        },
        ...ev.slice(0, 49),
      ]);

      if (!globalAlarmMutedRef.current && (room.alertSoundEnabled ?? true)) {
        playRestrictedAreaAlarm(alertReportSettingsRef.current);
      }
      sendBrowserIntrusionNotification(room.name, personCount);

      // Automatically dispatch screenshot report to Telegram and/or WhatsApp if configured
      const reportCfg = alertReportSettingsRef.current;
      const targetChannels = resolveReportChannels(room, reportCfg);
      if (targetChannels.length > 0) {
        sendAlertScreenshotReport(targetChannels, reportCfg, {
          roomName: room.name,
          floor: room.floor,
          personCount,
          maxConfidence,
          timestamp: now,
          snapshotDataUrl,
        }).then((res) => {
          setAlerts((prev) =>
            prev.map((a) =>
              a.id === record.id
                ? { ...a, deliveryStatus: { ...a.deliveryStatus, ...res.results } }
                : a
            )
          );
          patchEventApi(record.id, { deliveryStatus: res.results }).catch(() => undefined);
        });
      }
    },
    []
  );

  const handlePpeViolationAlert = useCallback(
    (payload: {
      room: RoomConfig;
      missingCount: number;
      missingItems: PpeItemId[];
      maxConfidence: number;
      snapshotDataUrl?: string;
    }) => {
      const { room, missingCount, missingItems, maxConfidence, snapshotDataUrl } = payload;
      const now = Date.now();
      const missingText =
        missingItems.length > 0
          ? missingItems.map((i) => PPE_ITEM_META[i].label.toUpperCase()).join(', ')
          : 'APD WAJIB';
      const msg = `PELANGGARAN WAJIB APD (K3)! Terdeteksi ${missingCount} orang TANPA ${missingText} di ${room.name}.`;
      const record: IntrusionAlertRecord = {
        id: `ppe-${room.id}-${now}`,
        timestamp: now,
        roomId: room.id,
        roomName: room.name,
        floor: room.floor,
        personCount: missingCount,
        maxConfidence,
        snapshotDataUrl,
        acknowledged: false,
        kind: 'ppe',
        missingPpeItems: missingItems,
        message: msg,
      };

      setAlerts((prev) => [record, ...prev.slice(0, 599)]);
      saveEventApi(record).catch(() => undefined);

      setPendingPopups((prev) => ({
        ...prev,
        [room.id]: record,
      }));

      setEvents((ev) => [
        {
          id: `ev-ppe-${room.id}-${now}`,
          timestamp: now,
          roomId: room.id,
          roomName: room.name,
          type: 'alert',
          message: msg,
          personCount: missingCount,
          capacity: room.capacity,
        },
        ...ev.slice(0, 49),
      ]);

      if (!globalAlarmMutedRef.current && (room.ppeAlertEnabled ?? room.helmetAlertEnabled ?? true)) {
        playRestrictedAreaAlarm(alertReportSettingsRef.current);
      }

      const reportCfg = alertReportSettingsRef.current;
      const targetChannels = resolveReportChannels(room, reportCfg);
      if (targetChannels.length > 0) {
        sendAlertScreenshotReport(targetChannels, reportCfg, {
          roomName: room.name,
          floor: room.floor,
          personCount: missingCount,
          maxConfidence,
          timestamp: now,
          snapshotDataUrl,
          kind: 'ppe',
          missingPpeItems: missingItems.map((i) => PPE_ITEM_META[i].label),
        }).then((res) => {
          setAlerts((prev) =>
            prev.map((a) =>
              a.id === record.id
                ? { ...a, deliveryStatus: { ...a.deliveryStatus, ...res.results } }
                : a
            )
          );
          patchEventApi(record.id, { deliveryStatus: res.results }).catch(() => undefined);
        });
      }
    },
    []
  );

  const handleManualSendReport = useCallback(
    async (alert: IntrusionAlertRecord, channel: DispatchChannel) => {
      const cfg = alertReportSettingsRef.current;
      const res = await sendAlertScreenshotReport([channel], cfg, {
        roomName: alert.roomName,
        floor: alert.floor,
        personCount: alert.personCount,
        maxConfidence: alert.maxConfidence,
        timestamp: alert.timestamp,
        snapshotDataUrl: alert.snapshotDataUrl,
        kind: alert.kind,
      });
      const fallbackStatus =
        res.results[channel] ?? {
          ok: res.ok,
          message: res.error || (res.ok ? 'Terkirim' : 'Gagal mengirim'),
        };
      setAlerts((prev) =>
        prev.map((a) =>
          a.id === alert.id
            ? {
                ...a,
                deliveryStatus: {
                  ...a.deliveryStatus,
                  [channel]: fallbackStatus,
                },
              }
            : a
        )
      );
      patchEventApi(alert.id, { deliveryStatus: { [channel]: fallbackStatus } }).catch(
        () => undefined
      );
    },
    []
  );

  const handleNewFaceAlert = useCallback(
    (payload: {
      room: RoomConfig;
      unknownCount: number;
      maxConfidence: number;
      faceCropDataUrl?: string;
      snapshotDataUrl?: string;
    }) => {
      const { room, unknownCount, maxConfidence, faceCropDataUrl, snapshotDataUrl } = payload;
      const now = Date.now();
      const msg = `Wajah baru (belum terdaftar) terdeteksi di ${room.name} (${unknownCount} wajah). Klik "Daftarkan Wajah" untuk menyimpan ke database.`;
      const record: IntrusionAlertRecord = {
        id: `face-${room.id}-${now}`,
        timestamp: now,
        roomId: room.id,
        roomName: room.name,
        floor: room.floor,
        personCount: unknownCount,
        maxConfidence,
        faceCropDataUrl,
        snapshotDataUrl,
        acknowledged: false,
        kind: 'new_face',
        message: msg,
      };
      setAlerts((prev) => [record, ...prev.slice(0, 599)]);
      saveEventApi(record).catch(() => undefined);
      setEvents((ev) => [
        {
          id: `ev-face-${room.id}-${now}`,
          timestamp: now,
          roomId: room.id,
          roomName: room.name,
          type: 'alert',
          message: msg,
          personCount: unknownCount,
          capacity: room.capacity,
        },
        ...ev.slice(0, 49),
      ]);
    },
    []
  );

  const handleToggleFaceRec = useCallback((roomId: string) => {
    setRooms((prev) =>
      prev.map((r) =>
        r.id === roomId
          ? {
              ...r,
              faceRecognitionEnabled: !r.faceRecognitionEnabled,
              faceAlertEnabled: r.faceAlertEnabled ?? true,
              faceAlertCooldownSec: r.faceAlertCooldownSec ?? 20,
            }
          : r
      )
    );
  }, []);

  const handleDeleteSelectedAlerts = useCallback(async (ids: string[]) => {
    if (!ids.length) return;
    const idSet = new Set(ids);
    setAlerts((prev) => prev.filter((a) => !idSet.has(a.id)));
    await bulkDeleteEventsApi(ids);
  }, []);

  const handleClearAllAlerts = useCallback(async () => {
    setAlerts([]);
    await clearEventsApi();
  }, []);

  const handleAcknowledgeAlert = useCallback((id: string) => {
    setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, acknowledged: true } : a)));
    patchEventApi(id, { acknowledged: true }).catch(() => undefined);
  }, []);

  const handleAcknowledgeAllAlerts = useCallback(() => {
    setAlerts((prev) => prev.map((a) => ({ ...a, acknowledged: true })));
    acknowledgeAllEventsApi().catch(() => undefined);
  }, []);

  const handleEventFaceRegistered = useCallback(
    (eventId: string, personId: string, personName: string) => {
      setAlerts((prev) =>
        prev.map((a) =>
          a.id === eventId
            ? {
                ...a,
                acknowledged: true,
                registeredPersonId: personId,
                registeredPersonName: personName,
              }
            : a
        )
      );
      patchEventApi(eventId, {
        acknowledged: true,
        registeredPersonId: personId,
        registeredPersonName: personName,
      }).catch(() => undefined);
    },
    []
  );

  const handleToggleRestricted = useCallback((roomId: string) => {
    setRooms((prev) =>
      prev.map((r) => {
        if (r.id !== roomId) return r;
        const nextRestricted = !r.isRestrictedArea;
        return {
          ...r,
          isRestrictedArea: nextRestricted,
          motionDetectionEnabled: nextRestricted
            ? r.motionDetectionEnabled ?? true
            : r.motionDetectionEnabled,
          motionSensitivity: r.motionSensitivity ?? 0.5,
          alertCooldownSec: r.alertCooldownSec ?? 15,
          alertSoundEnabled: r.alertSoundEnabled ?? true,
        };
      })
    );
  }, []);

  const handleToggleMotion = useCallback((roomId: string) => {
    setRooms((prev) =>
      prev.map((r) =>
        r.id === roomId && r.isRestrictedArea
          ? {
              ...r,
              motionDetectionEnabled: !(r.motionDetectionEnabled ?? true),
              motionSensitivity: r.motionSensitivity ?? 0.5,
            }
          : r
      )
    );
  }, []);

  const handleUpdateRoomPpe = useCallback((roomId: string, items: PpeItemId[]) => {
    setRooms((prev) =>
      prev.map((r) =>
        r.id === roomId
          ? {
              ...r,
              ppeRequiredItems: items,
              helmetRequired: items.includes('helmet'),
              ppeAlertEnabled: r.ppeAlertEnabled ?? r.helmetAlertEnabled ?? true,
              helmetAlertEnabled: r.ppeAlertEnabled ?? r.helmetAlertEnabled ?? true,
              ppeConfidence: r.ppeConfidence ?? 0.4,
            }
          : r
      )
    );
  }, []);

  const handleToggleLiveView = useCallback((roomId: string) => {
    setOpenLiveViewIds((prev) => {
      const willOpen = !prev[roomId];
      if (willOpen) {
        setPendingPopups((p) => {
          if (!p[roomId]) return p;
          const next = { ...p };
          delete next[roomId];
          return next;
        });
      }
      return { ...prev, [roomId]: willOpen };
    });
  }, []);

  const handleOpenRoomLiveView = useCallback((roomId: string) => {
    stopRestrictedAreaAlarm();
    setActiveTab('liveview');
    setOpenLiveViewIds((prev) => ({ ...prev, [roomId]: true }));
    if (videoWallActive) {
      setVideoWallFocusRoomId(roomId);
    }
    // Dismiss persistent popup ONLY when Open View is clicked, and mark alerts for this room as viewed
    setPendingPopups((prev) => {
      if (!prev[roomId]) return prev;
      const next = { ...prev };
      delete next[roomId];
      return next;
    });
    setAlerts((prev) =>
      prev.map((a) =>
        a.roomId === roomId &&
        (a.kind === 'restricted' || a.kind === 'motion' || a.kind === 'helmet' || a.kind === 'ppe')
          ? { ...a, acknowledged: true }
          : a
      )
    );
    // Jump automatically to the page that contains this camera when paginated
    if (windowCount > 0) {
      const idx = orderedRoomsRef.current.findIndex((r) => r.id === roomId);
      if (idx >= 0) {
        setCameraPage(Math.floor(idx / windowCount) + 1);
      }
    }
    // Smoothly scroll the target camera card into view
    setTimeout(() => {
      document.getElementById(`room-card-${roomId}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 80);
  }, [windowCount, videoWallActive]);

  const handleUpdateZone = useCallback((roomId: string, zone: DetectionZone) => {
    setRooms((prev) =>
      prev.map((r) => (r.id === roomId ? { ...r, detectionZone: zone } : r))
    );
  }, []);

  const handleDragStartCard = useCallback((roomId: string) => {
    setDraggedRoomId(roomId);
  }, []);

  const handleDragOverCard = useCallback((roomId: string) => {
    setDropTargetRoomId((prev) => (prev === roomId ? prev : roomId));
  }, []);

  const handleDropCard = useCallback(
    (targetRoomId: string) => {
      setDraggedRoomId((srcId) => {
        if (srcId && srcId !== targetRoomId) {
          const currentIds = orderedRoomsRef.current.map((r) => r.id);
          const fromIdx = currentIds.indexOf(srcId);
          const toIdx = currentIds.indexOf(targetRoomId);
          if (fromIdx !== -1 && toIdx !== -1) {
            const next = [...currentIds];
            const [moved] = next.splice(fromIdx, 1);
            next.splice(toIdx, 0, moved);
            setRoomOrder(next);
          }
        }
        return null;
      });
      setDropTargetRoomId(null);
    },
    []
  );

  const handleDragEndCard = useCallback(() => {
    setDraggedRoomId(null);
    setDropTargetRoomId(null);
  }, []);

  const handleReorderRooms = useCallback((orderedVisibleIds: string[]) => {
    const currentIds = orderedRoomsRef.current.map((r) => r.id);
    const visibleSet = new Set(orderedVisibleIds);
    let visCursor = 0;
    const nextOrder = currentIds.map((id) =>
      visibleSet.has(id) ? orderedVisibleIds[visCursor++] : id
    );
    setRoomOrder(nextOrder);
  }, []);

  const handleSelectWindowPreset = (count: number) => {
    setWindowCount(count);
    setCameraPage(1);
    if (count === 1) setGridCols(1);
    else if (count === 2 || count === 4) setGridCols(2);
    else if (count === 6 || count === 9) setGridCols(3);
    else if (count === 12) setGridCols(4);
  };

  const totalCameraPages = useMemo(() => {
    if (windowCount <= 0) return 1;
    return Math.max(1, Math.ceil(filteredRooms.length / windowCount));
  }, [filteredRooms.length, windowCount]);

  const safeCameraPage = Math.min(cameraPage, totalCameraPages);

  useEffect(() => {
    if (cameraPage > totalCameraPages) {
      setCameraPage(totalCameraPages);
    }
  }, [cameraPage, totalCameraPages]);

  const visibleRoomIdSet = useMemo(() => {
    if (windowCount <= 0) {
      return new Set(filteredRooms.map((r) => r.id));
    }
    const start = (safeCameraPage - 1) * windowCount;
    const end = start + windowCount;
    return new Set(filteredRooms.slice(start, end).map((r) => r.id));
  }, [filteredRooms, windowCount, safeCameraPage]);

  const gridColsClass =
    gridCols === 1
      ? 'grid-cols-1'
      : gridCols === 2
      ? 'grid-cols-1 md:grid-cols-2'
      : gridCols === 3
      ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
      : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';

  const handleSaveRoom = useCallback((room: RoomConfig) => {
    setRooms((prev) => {
      const exists = prev.some((r) => r.id === room.id);
      if (exists) {
        return prev.map((r) => (r.id === room.id ? room : r));
      }
      return [...prev, room];
    });
    setEvents((ev) => [
      {
        id: `cam-${Date.now()}`,
        timestamp: Date.now(),
        roomId: room.id,
        roomName: room.name,
        type: 'camera',
        message: `Konfigurasi ruangan diperbarui (sumber: ${room.sourceType.toUpperCase()}${
          room.isRestrictedArea ? ', Restricted Area AKTIF' : ''
        }).`,
      },
      ...ev.slice(0, 49),
    ]);
  }, []);

  const handleQuickSourceChange = useCallback((roomId: string, sourceType: CameraSourceType) => {
    setRooms((prev) =>
      prev.map((r) => (r.id === roomId ? { ...r, sourceType, enabled: true } : r))
    );
  }, []);

  const handleToggleEnabled = useCallback((roomId: string) => {
    setRooms((prev) => prev.map((r) => (r.id === roomId ? { ...r, enabled: !r.enabled } : r)));
  }, []);

  const handleDeleteRoom = useCallback((roomId: string) => {
    setRooms((prev) => {
      const target = prev.find((r) => r.id === roomId);
      if (target?.sourceType === 'rtsp' && target.rtspUrl.trim()) {
        fetch('/api/rtsp/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: target.rtspUrl.trim() }),
        }).catch(() => undefined);
      }
      return prev.filter((r) => r.id !== roomId);
    });
    setTelemetryMap((prev) => {
      const next = { ...prev };
      delete next[roomId];
      return next;
    });
    setOpenLiveViewIds((prev) => {
      const next = { ...prev };
      delete next[roomId];
      return next;
    });
    setPendingPopups((prev) => {
      if (!prev[roomId]) return prev;
      const next = { ...prev };
      delete next[roomId];
      return next;
    });
  }, []);

  const handleEditRoomClick = useCallback((r: RoomConfig) => {
    setEditingRoom(r);
    setModalOpen(true);
  }, []);

  const handleInspectRoomClick = useCallback((r: RoomConfig) => {
    setInspectedRoomId(r.id);
  }, []);

  const activeIntrusionRooms = useMemo(() => {
    return rooms.filter((r) => {
      if (!r.enabled || !isRestrictedScheduleActive(r)) return false;
      const movingCnt = telemetryMap[r.id]?.restrictedMovingCount ?? 0;
      return movingCnt > 0;
    });
  }, [rooms, telemetryMap]);

  const pendingPopupList = useMemo(
    () => Object.values(pendingPopups).sort((a, b) => b.timestamp - a.timestamp),
    [pendingPopups]
  );

  const unreadAlertsCount = useMemo(
    () => alerts.filter((a) => !a.acknowledged).length,
    [alerts]
  );

  const unregisteredNewFacesCount = useMemo(
    () => alerts.filter((a) => a.kind === 'new_face' && !a.registeredPersonId).length,
    [alerts]
  );

  const openLiveCount = useMemo(
    () => rooms.filter((r) => Boolean(openLiveViewIds[r.id])).length,
    [rooms, openLiveViewIds]
  );

  const handleExportFullBackup = useCallback(() => {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      rooms,
      generalSettings,
      alertReportSettings,
      theme,
      detection: {
        minConfidence,
        showBelowThreshold,
        stabilizationLevel,
        modelBase,
        restrictedModelBase,
        detectionIntervalMs,
      },
      grid: {
        windowCount,
        gridCols,
        roomOrder,
        summaryViewMode,
        summarySortBy,
        summarySortDir,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `roomsight-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [
    rooms,
    generalSettings,
    alertReportSettings,
    theme,
    minConfidence,
    showBelowThreshold,
    stabilizationLevel,
    modelBase,
    restrictedModelBase,
    detectionIntervalMs,
    windowCount,
    gridCols,
    roomOrder,
    summaryViewMode,
    summarySortBy,
    summarySortDir,
  ]);

  const handleImportFullBackup = useCallback((jsonText: string) => {
    try {
      const data = JSON.parse(jsonText);
      if (!data || typeof data !== 'object') {
        return { ok: false, message: 'Format file backup JSON tidak valid.' };
      }
      if (Array.isArray(data.rooms) && data.rooms.length > 0) {
        setRooms(data.rooms);
      }
      if (data.generalSettings && typeof data.generalSettings === 'object') {
        setGeneralSettings({ ...DEFAULT_GENERAL_SETTINGS, ...data.generalSettings });
      }
      if (data.alertReportSettings && typeof data.alertReportSettings === 'object') {
        setAlertReportSettings((prev) => ({ ...prev, ...data.alertReportSettings }));
      }
      if (data.theme === 'atmosphere' || data.theme === 'atmosphere-dark') {
        setTheme(data.theme);
      } else if (data.theme === 'light') {
        setTheme('atmosphere');
      } else if (data.theme === 'dark' || data.theme === 'cyberpunk') {
        setTheme('atmosphere-dark');
      }
      if (data.detection && typeof data.detection === 'object') {
        const d = data.detection;
        if (typeof d.minConfidence === 'number') setMinConfidence(d.minConfidence);
        if (typeof d.showBelowThreshold === 'boolean') setShowBelowThreshold(d.showBelowThreshold);
        if (
          d.stabilizationLevel === 'off' ||
          d.stabilizationLevel === 'light' ||
          d.stabilizationLevel === 'balanced' ||
          d.stabilizationLevel === 'strong'
        ) {
          setStabilizationLevel(d.stabilizationLevel);
        }
        if (d.modelBase === 'mobilenet_v2' || d.modelBase === 'lite_mobilenet_v2') {
          setModelBase(d.modelBase);
        }
        if (
          d.restrictedModelBase === 'mobilenet_v2' ||
          d.restrictedModelBase === 'lite_mobilenet_v2'
        ) {
          setRestrictedModelBase(d.restrictedModelBase);
        }
        if (typeof d.detectionIntervalMs === 'number') {
          setDetectionIntervalMs(d.detectionIntervalMs);
        }
      }
      if (data.grid && typeof data.grid === 'object') {
        if (typeof data.grid.windowCount === 'number') setWindowCount(data.grid.windowCount);
        if ([1, 2, 3, 4].includes(data.grid.gridCols)) setGridCols(data.grid.gridCols);
        if (Array.isArray(data.grid.roomOrder)) setRoomOrder(data.grid.roomOrder);
        if (data.grid.summaryViewMode === 'cards' || data.grid.summaryViewMode === 'table') {
          setSummaryViewMode(data.grid.summaryViewMode);
        }
        if (data.grid.summarySortBy) setSummarySortBy(data.grid.summarySortBy);
        if (data.grid.summarySortDir === 'asc' || data.grid.summarySortDir === 'desc') {
          setSummarySortDir(data.grid.summarySortDir);
        }
      }
      return {
        ok: true,
        message: `Konfigurasi berhasil dipulihkan (${Array.isArray(data.rooms) ? data.rooms.length : 0} ruangan/CCTV, tema, zona, dan pengaturan laporan).`,
      };
    } catch {
      return { ok: false, message: 'File JSON rusak atau bukan file backup RoomSight.' };
    }
  }, []);

  const handleResetDemo = () => {
    setRooms(DEFAULT_ROOMS);
    setFloorFilter('ALL');
    setSearchQuery('');
  };

  const handleExportCsv = () => {
    const headers = [
      'Waktu',
      'Ruangan',
      'Lantai',
      'Sumber Kamera',
      'Orang Terdeteksi',
      'Kapasitas',
      'Okupansi (%)',
      'Status',
      'Objek Non-Orang Diabaikan',
      'Puncak Hari Ini',
    ];

    const timestamp = new Date().toISOString();
    const rows = rooms.map((r) => {
      const tele = telemetryMap[r.id];
      const count = r.enabled ? tele?.personCount ?? 0 : 0;
      const occ = getOccupancyLevel(count, r.capacity);
      return [
        timestamp,
        `"${r.name.replace(/"/g, '""')}"`,
        `"${r.floor.replace(/"/g, '""')}"`,
        r.sourceType.toUpperCase(),
        count,
        r.capacity,
        occ.percent,
        occ.label,
        tele?.ignoredNonPersonCount ?? 0,
        tele?.peakToday ?? count,
      ].join(',');
    });

    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `occupancy-report-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const inspectedRoom = rooms.find((r) => r.id === inspectedRoomId) ?? null;
  const globalSensMeta = getSensitivityMeta(minConfidence);

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-surface-950 text-slate-200 flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-7 h-7 animate-spin text-cyan-400" />
        <p className="text-xs text-slate-400">Memeriksa sesi login...</p>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <LoginView
        generalSettings={generalSettings}
        onLoginSuccess={(user) => {
          setCurrentUser(user);
          setActiveTab('dashboard');
        }}
      />
    );
  }

  const canManageRooms = currentUser.role === 'admin' || currentUser.role === 'operator';
  const canOpenSettings = currentUser.role === 'admin';

  const themeOptions: { id: AppTheme; label: string; icon: ReactNode; activeCls: string }[] = [
    { id: 'atmosphere', label: 'Tema: UI Light (Atmosphere Clay)', icon: <Sun className="w-3.5 h-3.5" />, activeCls: 'bg-orange-500/25 text-orange-400' },
    { id: 'atmosphere-dark', label: 'Tema: UI Dark (Atmosphere Graphite)', icon: <Moon className="w-3.5 h-3.5" />, activeCls: 'bg-orange-500/25 text-orange-300' },
  ];

  const activePageTitle =
    activeTab === 'dashboard'
      ? generalSettings.navDashboardLabel || 'Dashboard'
      : activeTab === 'liveview'
      ? generalSettings.navLiveViewLabel || 'Live View'
      : activeTab === 'faces'
      ? 'Face Recognition'
      : activeTab === 'alerts'
      ? generalSettings.navAlertsLabel || 'Peringatan'
      : activeTab === 'users'
      ? currentUser.role === 'admin'
        ? 'Manajemen User'
        : 'Akun Saya'
      : generalSettings.navSettingsLabel === 'General Setting'
      ? 'Setting'
      : generalSettings.navSettingsLabel || 'Setting';

  const renderHeaderUtilityControls = () => (
    <>
      {/* 2-Theme Switcher (Icon-Only + Hover Tooltips: UI Light & UI Dark Atmosphere) */}
      <div className="flex items-center gap-0.5 bg-surface-900 p-1 rounded-xl border border-slate-800">
        {themeOptions.map((t) => (
          <HeaderIconTip key={t.id} label={t.label}>
            <button
              type="button"
              aria-label={t.label}
              onClick={() => setTheme(t.id)}
              className={`p-1.5 rounded-lg transition ${
                theme === t.id
                  ? t.activeCls
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70'
              }`}
            >
              {t.icon}
            </button>
          </HeaderIconTip>
        ))}
      </div>

      {/* Global Alarm Mute Quick Toggle */}
      <HeaderIconTip
        label={
          globalAlarmMuted
            ? 'Alarm Suara Dibungkam (klik untuk aktifkan)'
            : 'Alarm Suara Aktif (klik untuk bungkam)'
        }
      >
        <button
          type="button"
          aria-label="Toggle alarm suara"
          onClick={() =>
            setGlobalAlarmMuted((m) => {
              if (!m) stopRestrictedAreaAlarm();
              return !m;
            })
          }
          className={`p-2 rounded-xl border transition ${
            globalAlarmMuted
              ? 'bg-slate-800 border-slate-700 text-slate-400'
              : 'bg-surface-900 border-slate-700 text-rose-400 hover:border-rose-500/50'
          }`}
        >
          {globalAlarmMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
      </HeaderIconTip>

      {/* AI Engine Status */}
      <HeaderIconTip
        label={
          detectorStatus.state === 'ready'
            ? `AI ${detectorStatus.modelBase === 'mobilenet_v2' ? 'Akurat (MobileNetV2)' : 'Ringan (Lite)'} · ${detectorStatus.backend.toUpperCase()} Siap`
            : detectorStatus.state === 'error'
            ? `AI Error: ${detectorStatus.error || 'Gagal memuat model'}`
            : 'Memuat Model AI TensorFlow.js...'
        }
      >
        <div
          aria-label="Status AI Engine"
          className={`relative p-2 rounded-xl border cursor-default transition ${
            detectorStatus.state === 'ready'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-400'
              : detectorStatus.state === 'error'
              ? 'bg-rose-500/10 border-rose-500/35 text-rose-400'
              : 'bg-amber-500/10 border-amber-500/35 text-amber-400'
          }`}
        >
          <Cpu className="w-4 h-4" />
          <span
            className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${
              detectorStatus.state === 'ready'
                ? 'bg-emerald-400'
                : detectorStatus.state === 'error'
                ? 'bg-rose-500'
                : 'bg-amber-400 animate-pulse'
            }`}
          />
        </div>
      </HeaderIconTip>

      {/* RTSP Bridge Status */}
      <HeaderIconTip
        label={
          rtspHealth.ok && rtspHealth.ffmpegAvailable
            ? `RTSP Bridge Siap (${rtspHealth.ffmpegSource} · ${rtspHealth.activeStreams} stream aktif)`
            : 'RTSP Bridge Offline — jalankan npm.cmd run dev'
        }
      >
        <div
          aria-label="Status RTSP Bridge"
          className={`relative p-2 rounded-xl border cursor-default transition ${
            rtspHealth.ok && rtspHealth.ffmpegAvailable
              ? 'bg-violet-500/10 border-violet-500/35 text-violet-400'
              : 'bg-slate-800/80 border-slate-700 text-slate-400'
          }`}
        >
          <Radio className="w-4 h-4" />
          <span
            className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${
              rtspHealth.ok && rtspHealth.ffmpegAvailable ? 'bg-emerald-400' : 'bg-slate-500'
            }`}
          />
        </div>
      </HeaderIconTip>

      {/* PWA Install App Icon Button */}
      {installPromptEvent && !isPwaInstalled && (
        <HeaderIconTip label="Install sebagai Aplikasi Desktop / HP (PWA)">
          <button
            type="button"
            aria-label="Install Aplikasi PWA"
            onClick={handleInstallPwa}
            className="p-2 rounded-xl border bg-cyan-500/15 border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/25 transition"
          >
            <MonitorDown className="w-4 h-4" />
          </button>
        </HeaderIconTip>
      )}

      <button
        type="button"
        onClick={handleExportCsv}
        className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 transition"
      >
        <Download className="w-3.5 h-3.5" />
        Export CSV
      </button>

      {canManageRooms && (
        <button
          type="button"
          onClick={() => {
            setEditingRoom(null);
            setModalOpen(true);
          }}
          className="px-3.5 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 transition shadow-md shadow-cyan-950/40"
        >
          <Plus className="w-4 h-4" />
          {generalSettings.addRoomButtonLabel || 'Tambah Ruangan'}
        </button>
      )}
    </>
  );

  return (
    <div className="min-h-screen bg-surface-950 text-slate-100 flex flex-col relative">
      <div className="am-shell">
        {/* 88px Tactile Left Keypad Rail (UI Light & UI Dark Atmosphere) */}
        <aside className="am-keypad" aria-label="Navigasi Utama">
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            title={generalSettings.appTitle || DEFAULT_GENERAL_SETTINGS.appTitle}
            className="am-navkey am-navkey--accent am-keypad-logo"
          >
            <BrandLogo settings={generalSettings} size="sm" />
          </button>

          <nav className="am-keypad-nav">
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className={`am-navkey ${activeTab === 'dashboard' ? 'is-on' : ''}`}
            >
              <LayoutDashboard className="w-5 h-5" />
              <span>{generalSettings.navDashboardLabel || 'Dashboard'}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('liveview')}
              className={`am-navkey ${activeTab === 'liveview' ? 'is-on' : ''}`}
            >
              <Video className="w-5 h-5" />
              <span>{generalSettings.navLiveViewLabel || 'Live View'}</span>
              {openLiveCount > 0 && (
                <span className="am-navkey__badge am-navkey__badge--info">{openLiveCount}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('faces')}
              className={`am-navkey ${activeTab === 'faces' ? 'is-on' : ''}`}
            >
              <ScanFace className="w-5 h-5" />
              <span>Face ID</span>
              {unregisteredNewFacesCount > 0 && (
                <span className="am-navkey__badge">{unregisteredNewFacesCount}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('alerts')}
              className={`am-navkey ${activeTab === 'alerts' ? 'is-on' : ''}`}
            >
              <ShieldAlert className="w-5 h-5" />
              <span>{generalSettings.navAlertsLabel || 'Peringatan'}</span>
              {(unreadAlertsCount > 0 || activeIntrusionRooms.length > 0) && (
                <span className="am-navkey__badge">
                  {unreadAlertsCount || activeIntrusionRooms.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={`am-navkey ${activeTab === 'users' ? 'is-on' : ''}`}
            >
              <Users className="w-5 h-5" />
              <span>{currentUser.role === 'admin' ? 'User' : 'Akun'}</span>
            </button>

            {canOpenSettings && (
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className={`am-navkey ${activeTab === 'settings' ? 'is-on' : ''}`}
              >
                <Settings className="w-5 h-5" />
                <span>
                  {generalSettings.navSettingsLabel === 'General Setting'
                    ? 'Setting'
                    : generalSettings.navSettingsLabel || 'Setting'}
                </span>
              </button>
            )}
          </nav>

          <div className="am-keypad-foot">
            {/* Compact Server CPU / RAM / Disk Usage Box */}
            <div
              className="am-sysbox"
              title={
                rtspHealth.system
                  ? `Server Resources — CPU: ${rtspHealth.system.cpuPercent}% (${rtspHealth.system.cpuCores} core) | RAM: ${rtspHealth.system.memoryUsedGb}/${rtspHealth.system.memoryTotalGb} GB (${rtspHealth.system.memoryPercent}%) | Disk: ${rtspHealth.system.diskUsedGb}/${rtspHealth.system.diskTotalGb} GB (${rtspHealth.system.diskPercent}%)`
                  : 'Memuat status CPU, RAM & Disk server...'
              }
            >
              {(
                [
                  { label: 'CPU', pct: rtspHealth.system?.cpuPercent ?? 0 },
                  { label: 'RAM', pct: rtspHealth.system?.memoryPercent ?? 0 },
                  { label: 'DSK', pct: rtspHealth.system?.diskPercent ?? 0 },
                ] as const
              ).map((m) => {
                const barCls =
                  m.pct >= 85
                    ? 'bg-rose-500'
                    : m.pct >= 70
                    ? 'bg-amber-400'
                    : 'bg-emerald-400';
                return (
                  <div key={m.label} className="am-sysbox__row">
                    <div className="am-sysbox__head">
                      <span>{m.label}</span>
                      <span className="tabular-nums">{rtspHealth.system ? `${m.pct}%` : '--'}</span>
                    </div>
                    <div className="am-sysbox__track">
                      <div
                        className={`am-sysbox__fill ${barCls}`}
                        style={{ width: `${Math.min(100, Math.max(0, m.pct))}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleLogout}
              title={`Keluar (${currentUser.name} · @${currentUser.username})`}
              className="am-navkey am-navkey--sm"
            >
              <LogOut className="w-4 h-4" />
              <span>Keluar</span>
            </button>
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="am-shell-main">
          <div className="am-page-head">
            <div>
              <div className="am-page-head__eyebrow">
                <ShieldCheck className="w-3.5 h-3.5 text-orange-500" />
                <span>{generalSettings.appTitle || DEFAULT_GENERAL_SETTINGS.appTitle}</span>
                {generalSettings.headerBadgeText.trim() && (
                  <span>· {generalSettings.headerBadgeText}</span>
                )}
              </div>
              <h1 className="am-page-head__title">{activePageTitle}</h1>
              <p className="am-page-head__sub">{generalSettings.appSubtitle}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {renderHeaderUtilityControls()}
            </div>
          </div>

          <main className="flex-1 w-full space-y-5">
        {/* Persistent Restricted Area Intrusion Banner (stays until Open View is clicked) */}
        {pendingPopupList.length > 0 && (
          <div className="bg-rose-950/65 border border-rose-500/80 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-lg shadow-rose-950/50">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-rose-500 text-white flex items-center justify-center animate-pulse shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs sm:text-sm font-bold text-rose-100">
                  PERINGATAN KEAMANAN AKTIF ({pendingPopupList.length} Menunggu Ditinjau)
                </p>
                <p className="text-xs text-rose-200/90">
                  Klik <strong className="text-white">Open View</strong> untuk membuka kamera dan menutup peringatan:{' '}
                  {pendingPopupList
                    .map((p) =>
                      p.kind === 'motion'
                        ? `${p.roomName} (Gerakan ${p.motionPercent ?? 0}% · ${new Date(p.timestamp).toLocaleTimeString('id-ID')})`
                        : `${p.roomName} (${p.personCount} org · ${new Date(p.timestamp).toLocaleTimeString('id-ID')})`
                    )
                    .join(', ')}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {pendingPopupList.slice(0, 3).map((p) => (
                <button
                  key={p.roomId}
                  type="button"
                  onClick={() => handleOpenRoomLiveView(p.roomId)}
                  className="px-3 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-semibold flex items-center gap-1.5 transition shadow-md"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Open View: {p.roomName}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setActiveTab('alerts')}
                className="px-3 py-1.5 rounded-xl bg-surface-950/80 hover:bg-slate-900 border border-rose-500/40 text-xs text-rose-200 font-medium"
              >
                Menu Peringatan
              </button>
            </div>
          </div>
        )}

        {/* Face Recognition Menu (Lazy Loaded) */}
        {activeTab === 'faces' && (
          <Suspense fallback={<LazyViewFallback label="Memuat modul Face Recognition..." />}>
            <FaceRecognitionView
              rooms={rooms}
              alerts={alerts}
              canEdit={canManageRooms}
              onToggleRoomFaceRec={handleToggleFaceRec}
              onOpenRoomLiveView={handleOpenRoomLiveView}
              onDeleteEvents={handleDeleteSelectedAlerts}
              onEventRegistered={handleEventFaceRegistered}
              initialEventToRegister={pendingRegisterFaceEvent}
              onClearInitialEvent={() => setPendingRegisterFaceEvent(null)}
            />
          </Suspense>
        )}

        {/* Alerts History & Evidence Snapshots (Lazy Loaded) */}
        {activeTab === 'alerts' && (
          <Suspense fallback={<LazyViewFallback label="Memuat riwayat peringatan..." />}>
            <AlertsCenter
              alerts={alerts}
              canDelete={canManageRooms}
              onManualSendReport={handleManualSendReport}
              onOpenRoomLiveView={handleOpenRoomLiveView}
              onRegisterFaceFromEvent={(ev) => {
                setPendingRegisterFaceEvent(ev);
                setActiveTab('faces');
              }}
              onAcknowledgeAlert={handleAcknowledgeAlert}
              onAcknowledgeAll={handleAcknowledgeAllAlerts}
              onDeleteSelectedAlerts={handleDeleteSelectedAlerts}
              onClearAlerts={handleClearAllAlerts}
            />
          </Suspense>
        )}

        {/* Users Management & Account View (Lazy Loaded) */}
        {activeTab === 'users' && (
          <Suspense fallback={<LazyViewFallback label="Memuat manajemen user..." />}>
            <UsersView currentUser={currentUser} />
          </Suspense>
        )}

        {/* Setting View (Lazy Loaded: Restricted Area controls, Alarm Sound, ONNX PPE Models, Telegram/WA report config, Branding & Backup) */}
        {activeTab === 'settings' && canOpenSettings && (
          <Suspense fallback={<LazyViewFallback label="Memuat halaman setting..." />}>
            <GeneralSettingsView
              settings={generalSettings}
              rooms={rooms}
              alerts={alerts}
              globalAlarmMuted={globalAlarmMuted}
              restrictedModelBase={restrictedModelBase}
              ppeStatus={ppeStatus}
              onRefreshPpeStatus={refreshPpeStatus}
              reportSettings={alertReportSettings}
              onChangeReportSettings={setAlertReportSettings}
              onChangeRestrictedModelBase={setRestrictedModelBase}
              onToggleGlobalMute={() =>
                setGlobalAlarmMuted((m) => {
                  if (!m) stopRestrictedAreaAlarm();
                  return !m;
                })
              }
              onChange={setGeneralSettings}
              onReset={() => setGeneralSettings({ ...DEFAULT_GENERAL_SETTINGS })}
              onExportFullBackup={handleExportFullBackup}
              onImportFullBackup={handleImportFullBackup}
            />
          </Suspense>
        )}

        {/* Dashboard View: Overview KPI, Per-Room Summary, Real-Time Chart & Activity Log */}
        <div className={activeTab === 'dashboard' && !videoWallActive ? 'space-y-5' : 'hidden'}>
        {/* KPI Summary Cards */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                {generalSettings.kpiTotalPersonsLabel || 'Total Orang (Seluruh Gedung)'}
              </p>
              <p className="text-3xl font-bold text-white mt-1 tabular-nums">
                {metrics.totalPersons}
              </p>
              <p className="text-[11px] text-cyan-400 mt-1">
                {metrics.totalIgnored} objek non-{generalSettings.unitPersonLabel || 'orang'} diabaikan
              </p>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-cyan-500/15 text-cyan-400 flex items-center justify-center">
              <Users className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                {generalSettings.kpiBuildingOccupancyLabel || 'Okupansi Total Gedung'}
              </p>
              <p className="text-3xl font-bold text-white mt-1 tabular-nums">
                {metrics.overallPercent}%
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                Kapasitas total: {metrics.totalCapacity} {generalSettings.unitPersonLabel || 'orang'} ({rooms.length}{' '}
                {(generalSettings.roomItemLabel || 'Ruangan').toLowerCase()})
              </p>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
              <Activity className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-slate-400 font-medium">
                {generalSettings.kpiActiveCamerasLabel || 'Kamera Ruangan Aktif'}
              </p>
              <p className="text-3xl font-bold text-white mt-1 tabular-nums">
                {metrics.activeCameras}
                <span className="text-base font-normal text-slate-500"> / {rooms.length}</span>
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                RTSP, Webcam, File, & Demo
              </p>
            </div>
            <div className="w-12 h-12 rounded-2xl bg-violet-500/15 text-violet-400 flex items-center justify-center">
              <Video className="w-6 h-6" />
            </div>
          </div>

          <div
            className={`border rounded-2xl p-4 flex items-center justify-between ${
              metrics.alertRooms > 0
                ? 'bg-rose-950/25 border-rose-500/40'
                : 'bg-surface-900/90 border-slate-800'
            }`}
          >
            <div>
              <p className="text-xs text-slate-400 font-medium">
                {generalSettings.kpiCapacityAlertsLabel || 'Peringatan Kapasitas'}
              </p>
              <p className="text-3xl font-bold text-white mt-1 tabular-nums">
                {metrics.alertRooms}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">
                {metrics.alertRooms > 0
                  ? `${generalSettings.roomItemLabel || 'Ruangan'} penuh / melebihi kapasitas`
                  : `Semua ${(generalSettings.roomItemLabel || 'Ruangan').toLowerCase()} dalam batas aman`}
              </p>
            </div>
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                metrics.alertRooms > 0
                  ? 'bg-rose-500/20 text-rose-400'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              <AlertTriangle className="w-6 h-6" />
            </div>
          </div>
        </section>

        {/* Dedicated Per-Room & Per-Floor Occupancy Summary */}
        <RoomOccupancySummary
          rooms={orderedRooms}
          telemetryMap={telemetryMap}
          history={history}
          selectedRoomId={selectedChartRoomId}
          generalSettings={generalSettings}
          viewMode={summaryViewMode}
          sortBy={summarySortBy}
          sortDir={summarySortDir}
          onChangeSummaryPrefs={(next) => {
            setSummaryViewMode(next.viewMode);
            setSummarySortBy(next.sortBy);
            setSummarySortDir(next.sortDir);
          }}
          onSelectRoom={setSelectedChartRoomId}
          onInspectRoom={(r) => setInspectedRoomId(r.id)}
          onEditRoom={(r) => {
            setEditingRoom(r);
            setModalOpen(true);
          }}
          onReorderRooms={handleReorderRooms}
        />

        {/* Analytics Charts (Building + Per Room — Lazy Loaded with Recharts chunk) */}
        <Suspense fallback={<LazyViewFallback label="Memuat grafik tren okupansi..." />}>
          <OccupancyChart
            history={history}
            rooms={rooms}
            telemetryMap={telemetryMap}
            selectedRoomId={selectedChartRoomId}
            generalSettings={generalSettings}
            onSelectRoom={setSelectedChartRoomId}
          />
        </Suspense>

        {/* Live Activity & Alert Log */}
        <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-100">
              {generalSettings.activityLogTitle || 'Log Aktivitas & Peringatan Okupansi'}
            </h3>
            <span className="text-xs text-slate-500">{events.length} catatan terbaru</span>
          </div>

          {events.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              Menunggu aktivitas kamera & deteksi orang...
            </p>
          ) : (
            <div className="divide-y divide-slate-800/70 max-h-52 overflow-y-auto pr-1">
              {events.map((ev) => (
                <div key={ev.id} className="py-2 flex items-start justify-between gap-3 text-xs">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                        ev.type === 'alert'
                          ? 'bg-rose-500'
                          : ev.type === 'system'
                          ? 'bg-cyan-400'
                          : ev.type === 'camera'
                          ? 'bg-violet-400'
                          : 'bg-emerald-400'
                      }`}
                    />
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-200 mr-2">{ev.roomName}</span>
                      <span className="text-slate-400">{ev.message}</span>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 shrink-0">
                    {new Date(ev.timestamp).toLocaleTimeString('id-ID')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
        </div>

        {/* Dedicated Live View Tab (ALWAYS kept mounted in DOM so background AI detection & Restricted Area alerts NEVER pause when viewing other tabs!) */}
        <div className={activeTab === 'liveview' || videoWallActive ? 'space-y-5' : 'hidden'}>
        {/* Controls & Human Similarity Sensitivity Panel */}
        {!videoWallActive && (
        <section className="bg-surface-900/85 border border-slate-800 rounded-2xl p-4 space-y-3.5">
          {/* Row 1: Search, Floor Filter, Interval, Box toggles */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari ruangan..."
                  className="pl-8 pr-3 py-1.5 rounded-xl bg-surface-950 border border-slate-700/80 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500 w-44 sm:w-52"
                />
              </div>

              <div className="flex items-center gap-1 bg-surface-950 p-1 rounded-xl border border-slate-800">
                {floors.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFloorFilter(f)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                      floorFilter === f
                        ? 'bg-cyan-500/20 text-cyan-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {f === 'ALL' ? 'Semua Lantai' : f}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <div className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                <select
                  value={detectionIntervalMs}
                  onChange={(e) => setDetectionIntervalMs(Number(e.target.value))}
                  className="px-2 py-1.5 rounded-xl bg-surface-950 border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                >
                  <option value={500}>Cepat (500ms)</option>
                  <option value={800}>Seimbang Multi-Cam (800ms)</option>
                  <option value={1200}>Hemat CPU 5+ Cam (1200ms)</option>
                  <option value={2000}>Ultra Hemat 10+ Cam (2000ms)</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => setShowBoxes((v) => !v)}
                className={`px-2.5 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition ${
                  showBoxes
                    ? 'bg-cyan-500/15 border-cyan-500/30 text-cyan-300'
                    : 'bg-surface-950 border-slate-700 text-slate-400'
                }`}
              >
                {showBoxes ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                Bounding Box
              </button>

              <button
                type="button"
                onClick={() => setShowBelowThreshold((v) => !v)}
                title="Tampilkan kotak putus-putus kuning untuk objek mirip manusia di bawah ambang batas agar mudah menyetel sensitivitas"
                className={`px-2.5 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition ${
                  showBelowThreshold
                    ? 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                    : 'bg-surface-950 border-slate-700 text-slate-400'
                }`}
              >
                Preview di Bawah Ambang
              </button>

              <button
                type="button"
                onClick={handleResetDemo}
                title="Kembalikan daftar ruangan default"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Row 2: Dedicated Human Similarity Sensitivity Control */}
          <div className="pt-3 border-t border-slate-800/90 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-2.5">
              <div className="p-2 rounded-xl bg-cyan-500/10 text-cyan-400 shrink-0">
                <SlidersHorizontal className="w-4 h-4" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-100">
                    Sensitivitas Kemiripan Manusia (Global)
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-surface-950 border border-slate-700 font-mono text-xs text-cyan-300 font-semibold">
                    Ambang ≥{Math.round(minConfidence * 100)}%
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${globalSensMeta.badgeClass}`}
                  >
                    {globalSensMeta.level}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {globalSensMeta.description}{' '}
                  <span className="text-slate-500">
                    (Bisa juga diatur khusus per ruangan lewat ikon ⚙️ di tiap kartu)
                  </span>
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-amber-300/80 whitespace-nowrap">Sensitif 15%</span>
                <input
                  type="range"
                  min={0.15}
                  max={0.95}
                  step={0.05}
                  value={minConfidence}
                  onChange={(e) => setMinConfidence(Number(e.target.value))}
                  className="w-40 sm:w-44 accent-cyan-400"
                />
                <span className="text-[10px] text-violet-300/80 whitespace-nowrap">Ketat 95%</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { label: 'Sensitif (30%)', val: 0.3 },
                  { label: 'Seimbang (50%)', val: 0.5 },
                  { label: 'Ketat (70%)', val: 0.7 },
                  { label: 'Sangat Ketat (85%)', val: 0.85 },
                ].map((preset) => (
                  <button
                    key={preset.val}
                    type="button"
                    onClick={() => setMinConfidence(preset.val)}
                    className={`px-2 py-1 rounded-lg text-[11px] border transition ${
                      Math.abs(minConfidence - preset.val) < 0.01
                        ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200 font-medium'
                        : 'bg-surface-950 border-slate-700/80 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Row 3: Anti-Fluctuation Temporal Stabilization & AI Model Accuracy */}
          <div className="pt-3 border-t border-slate-800/90 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-2.5">
              <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 shrink-0">
                <Activity className="w-4 h-4" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-100">
                    Stabilisasi Anti-Fluktuasi (RTSP / CCTV)
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-medium text-emerald-300">
                    {STABILIZATION_PROFILES[stabilizationLevel].shortLabel}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {STABILIZATION_PROFILES[stabilizationLevel].description}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex flex-wrap items-center gap-1 bg-surface-950 p-1 rounded-xl border border-slate-800">
                {(['off', 'light', 'balanced', 'strong'] as StabilizationLevel[]).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setStabilizationLevel(lvl)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${
                      stabilizationLevel === lvl
                        ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/35'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    {STABILIZATION_PROFILES[lvl].shortLabel}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-slate-400" />
                  <select
                    value={modelBase}
                    onChange={(e) => setModelBase(e.target.value as DetectorModelBase)}
                    title="Pilih model AI untuk ruangan okupansi umum"
                    className="px-2.5 py-1.5 rounded-xl bg-surface-950 border border-slate-700 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                  >
                    <option value="mobilenet_v2">Model Umum: Akurat (MobileNetV2)</option>
                    <option value="lite_mobilenet_v2">Model Umum: Ringan (Lite · Cepat)</option>
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                  <select
                    value={restrictedModelBase}
                    onChange={(e) => setRestrictedModelBase(e.target.value as DetectorModelBase)}
                    title="Pilih akurasi model AI khusus untuk kamera Restricted Area"
                    className="px-2.5 py-1.5 rounded-xl bg-surface-950 border border-rose-500/40 text-xs text-rose-200 focus:outline-none focus:border-rose-400"
                  >
                    <option value="mobilenet_v2">Restricted: Akurat (MobileNetV2)</option>
                    <option value="lite_mobilenet_v2">Restricted: Ringan (Lite · Cepat)</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        </section>
        )}

        {/* Live Camera Grid per Room (with Drag & Drop, Double-Click Fullscreen, & All-Cameras Video Wall) */}
        <section className="space-y-3">
          {!videoWallActive && (
          <div className="bg-surface-900/80 border border-slate-800 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                <span>
                  {generalSettings.cameraGridTitle || 'Kamera Ruangan'} ({filteredRooms.length})
                </span>
                <span className="text-xs font-normal text-cyan-400">
                  · {openLiveCount} Live View terbuka
                </span>
              </h2>
              <p className="text-[11px] text-slate-400 flex items-center gap-1 mt-0.5">
                <GripVertical className="w-3 h-3 text-slate-500" />
                Seret kartu untuk ubah urutan · <strong className="text-slate-300">Klik 2x</strong> pada video untuk Full Screen · Klik <strong className="text-slate-300">Zona</strong> untuk atur/disable ROI
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {/* Window Count Preset Selector */}
              <div className="flex items-center gap-1.5 bg-surface-950 p-1 rounded-xl border border-slate-800">
                <span className="text-[11px] text-slate-400 pl-2 pr-1 flex items-center gap-1">
                  <LayoutGrid className="w-3.5 h-3.5 text-cyan-400" />
                  Jendela:
                </span>
                {[
                  { val: 1, label: '1' },
                  { val: 2, label: '2' },
                  { val: 4, label: '4 (2×2)' },
                  { val: 6, label: '6 (3×2)' },
                  { val: 9, label: '9 (3×3)' },
                  { val: 12, label: '12' },
                  { val: 0, label: 'Semua' },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => handleSelectWindowPreset(opt.val)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-medium transition ${
                      windowCount === opt.val
                        ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Column Count Fine-Tune */}
              <div className="flex items-center gap-1 bg-surface-950 p-1 rounded-xl border border-slate-800 text-[11px]">
                <span className="text-slate-500 pl-1.5 pr-1">Kolom:</span>
                {([1, 2, 3, 4] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setGridCols(c)}
                    className={`w-6 h-6 rounded-lg font-mono font-semibold transition ${
                      gridCols === c
                        ? 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>

              {/* Pagination Controls when windowCount < total filtered rooms */}
              {totalCameraPages > 1 && (
                <div className="flex items-center gap-1 bg-surface-950 p-1 rounded-xl border border-slate-800 text-xs">
                  <button
                    type="button"
                    disabled={safeCameraPage <= 1}
                    onClick={() => setCameraPage((p) => Math.max(1, p - 1))}
                    className="p-1 rounded-lg text-slate-300 hover:bg-slate-800 disabled:opacity-35"
                    title="Halaman sebelumnya"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="px-1.5 font-mono text-[11px] text-slate-300">
                    {safeCameraPage} / {totalCameraPages}
                  </span>
                  <button
                    type="button"
                    disabled={safeCameraPage >= totalCameraPages}
                    onClick={() => setCameraPage((p) => Math.min(totalCameraPages, p + 1))}
                    className="p-1 rounded-lg text-slate-300 hover:bg-slate-800 disabled:opacity-35"
                    title="Halaman berikutnya"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Open / Close All Visible Live Views */}
              {openLiveCount > 0 && (
                <button
                  type="button"
                  onClick={() => setOpenLiveViewIds({})}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 flex items-center gap-1.5"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  Tutup Semua
                </button>
              )}
              {openLiveCount < visibleRoomIdSet.size && (
                <button
                  type="button"
                  onClick={() => {
                    const next: Record<string, boolean> = { ...openLiveViewIds };
                    visibleRoomIdSet.forEach((id) => {
                      next[id] = true;
                    });
                    setOpenLiveViewIds(next);
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-surface-950 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300 flex items-center gap-1.5"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Buka Live ({visibleRoomIdSet.size})
                </button>
              )}

              {/* All-Cameras Full Screen Video Wall Mode */}
              {filteredRooms.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleEnterVideoWall()}
                  title="Tampilkan seluruh kamera memenuhi layar penuh (Video Wall)"
                  className="px-3 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs flex items-center gap-1.5 shadow-lg shadow-cyan-950/40 transition"
                >
                  <Maximize className="w-3.5 h-3.5" />
                  Semua Kamera Full Screen
                </button>
              )}
            </div>
          </div>
          )}

          {filteredRooms.length === 0 ? (
            <div className="bg-surface-900/80 border border-dashed border-slate-700 rounded-2xl p-10 text-center">
              <p className="text-sm text-slate-300 mb-3">
                Tidak ada ruangan yang cocok dengan filter saat ini.
              </p>
              <button
                type="button"
                onClick={() => {
                  setEditingRoom(null);
                  setModalOpen(true);
                }}
                className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold"
              >
                + Tambah Ruangan
              </button>
            </div>
          ) : (() => {
            const wallFilteredSet = new Set(filteredRooms.map((r) => r.id));
            const wallCount = videoWallFocusRoomId ? 1 : Math.max(1, filteredRooms.length);
            const wallCols =
              wallCount <= 1
                ? 1
                : wallCount <= 2
                ? 2
                : wallCount <= 4
                ? 2
                : wallCount <= 6
                ? 3
                : wallCount <= 9
                ? 3
                : wallCount <= 12
                ? 4
                : wallCount <= 16
                ? 4
                : Math.ceil(Math.sqrt(wallCount));
            const wallRows = Math.max(1, Math.ceil(wallCount / wallCols));

            return (
              <div
                ref={videoWallContainerRef}
                className={
                  videoWallActive
                    ? 'fixed inset-0 z-50 w-screen h-screen bg-black flex flex-col overflow-hidden'
                    : ''
                }
              >
                {/* Slim Video Wall Top Control Bar */}
                {videoWallActive && (
                  <div className="theme-keep-dark shrink-0 px-3 py-1.5 bg-surface-950/95 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <BrandLogo settings={generalSettings} size="sm" />
                      <span className="font-bold text-white truncate">
                        {generalSettings.appTitle || DEFAULT_GENERAL_SETTINGS.appTitle}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 text-[11px] font-semibold">
                        {videoWallFocusRoomId
                          ? 'Mode Fokus 1 Kamera'
                          : `Semua Kamera (${filteredRooms.length} · ${wallCols}×${wallRows})`}
                      </span>
                      <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-slate-300">
                        <Users className="w-3.5 h-3.5 text-cyan-400" />
                        Total: <strong className="text-white">{metrics.totalPersons}</strong>{' '}
                        {generalSettings.unitPersonLabel || 'orang'}
                      </span>
                      {activeIntrusionRooms.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setVideoWallFocusRoomId(activeIntrusionRooms[0].id)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600 text-white text-[11px] font-bold animate-pulse"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                          INTRUSI: {activeIntrusionRooms[0].name}
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="hidden md:inline text-[11px] text-slate-400">
                        Klik 2x kamera untuk zoom · ESC keluar
                      </span>
                      {videoWallFocusRoomId && (
                        <button
                          type="button"
                          onClick={() => setVideoWallFocusRoomId(null)}
                          className="px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-200 text-[11px] font-semibold flex items-center gap-1"
                        >
                          <LayoutGrid className="w-3.5 h-3.5" />
                          Tampilkan Semua ({filteredRooms.length})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowBoxes((v) => !v)}
                        className={`px-2 py-1 rounded-lg border text-[11px] flex items-center gap-1 ${
                          showBoxes
                            ? 'bg-cyan-500/15 border-cyan-500/35 text-cyan-200'
                            : 'bg-slate-900 border-slate-700 text-slate-400'
                        }`}
                      >
                        {showBoxes ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                        Box
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleExitVideoWall()}
                        className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/45 text-rose-200 text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Minimize2 className="w-3.5 h-3.5" />
                        Keluar Layar Penuh
                      </button>
                    </div>
                  </div>
                )}

                <div
                  className={
                    videoWallActive
                      ? 'flex-1 min-h-0 w-full grid gap-1 p-1 bg-black'
                      : `grid ${gridColsClass} gap-4`
                  }
                  style={
                    videoWallActive
                      ? {
                          gridTemplateColumns: `repeat(${wallCols}, minmax(0, 1fr))`,
                          gridTemplateRows: `repeat(${wallRows}, minmax(0, 1fr))`,
                        }
                      : undefined
                  }
                >
                  {/* Render ALL rooms in the current user's personal order so background AI detection & Restricted Area alerts keep running across pages/tabs/video wall without ever reconnecting RTSP */}
                  {orderedRooms.map((room) => {
                    const isVisible = videoWallActive
                      ? videoWallFocusRoomId
                        ? room.id === videoWallFocusRoomId
                        : wallFilteredSet.has(room.id)
                      : visibleRoomIdSet.has(room.id);
                    return (
                      <div
                        key={room.id}
                        id={`room-card-${room.id}`}
                        className={
                          isVisible
                            ? videoWallActive
                              ? 'min-h-0 min-w-0 h-full w-full'
                              : ''
                            : 'hidden'
                        }
                      >
                        <CameraFeedCard
                          room={room}
                          telemetry={telemetryMap[room.id]}
                          minConfidence={minConfidence}
                          detectionIntervalMs={detectionIntervalMs}
                          stabilizationLevel={stabilizationLevel}
                          modelBase={modelBase}
                          restrictedModelBase={restrictedModelBase}
                          showBoxes={showBoxes}
                          showBelowThreshold={showBelowThreshold}
                          liveViewOpen={videoWallActive ? true : Boolean(openLiveViewIds[room.id])}
                          compactHeader={visibleRoomIdSet.size > 3}
                          videoWallMode={videoWallActive}
                          videoWallFocused={videoWallActive && videoWallFocusRoomId === room.id}
                          onToggleVideoWallFocus={handleToggleVideoWallFocus}
                          generalSettings={generalSettings}
                          modelReady={detectorStatus.state === 'ready'}
                          ppeModelLoaded={ppeStatus.modelLoaded}
                          isDragging={draggedRoomId === room.id}
                          isDropTarget={dropTargetRoomId === room.id && draggedRoomId !== room.id}
                          onDragStartCard={handleDragStartCard}
                          onDragOverCard={handleDragOverCard}
                          onDropCard={handleDropCard}
                          onDragEndCard={handleDragEndCard}
                          onUpdateZone={handleUpdateZone}
                          onToggleRestricted={handleToggleRestricted}
                          onToggleMotion={handleToggleMotion}
                          onToggleFaceRec={canManageRooms ? handleToggleFaceRec : undefined}
                          onUpdateRoomPpe={handleUpdateRoomPpe}
                          onOpenPpeModelManager={() => setActiveTab(canOpenSettings ? 'settings' : 'alerts')}
                          onTelemetry={handleTelemetry}
                          onIntrusionAlert={handleIntrusionAlert}
                          onPpeViolationAlert={handlePpeViolationAlert}
                          onNewFaceAlert={handleNewFaceAlert}
                          onToggleLiveView={handleToggleLiveView}
                          onQuickSourceChange={handleQuickSourceChange}
                          onToggleEnabled={handleToggleEnabled}
                          onEdit={handleEditRoomClick}
                          onDelete={handleDeleteRoom}
                          onInspect={handleInspectRoomClick}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </section>
        </div>
          </main>
        </div>
      </div>

      {/* Persistent Floating Alert Pop-ups (stay pinned on dashboard until Open View is clicked) */}
      {pendingPopupList.length > 0 && (
        <div className="fixed bottom-4 right-4 z-40 w-[calc(100vw-2rem)] max-w-sm space-y-2.5 max-h-[75vh] overflow-y-auto pr-0.5">
          {pendingPopupList.map((popup) => {
            const isMotionPopup = popup.kind === 'motion';
            const isHelmetPopup = popup.kind === 'helmet' || popup.kind === 'ppe';
            const liveCountNow = telemetryMap[popup.roomId]?.personCount ?? 0;
            const liveMissingHelmetNow =
              telemetryMap[popup.roomId]?.ppeViolationCount ??
              telemetryMap[popup.roomId]?.helmetMissingCount ??
              0;
            const liveMotionNow = Boolean(telemetryMap[popup.roomId]?.motionDetected);
            return (
              <div
                key={popup.roomId}
                className={`bg-surface-900/95 backdrop-blur-md border-2 rounded-2xl shadow-2xl overflow-hidden ${
                  isHelmetPopup
                    ? 'border-amber-500 shadow-amber-950/70'
                    : isMotionPopup
                    ? 'border-orange-500 shadow-orange-950/70'
                    : 'border-rose-500 shadow-rose-950/70'
                }`}
              >
                <div
                  className={`px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                    isHelmetPopup
                      ? 'bg-amber-600/95'
                      : isMotionPopup
                      ? 'bg-orange-600/95'
                      : 'bg-rose-600/95'
                  }`}
                >
                  <div className="flex items-center gap-2 text-white">
                    {isHelmetPopup ? (
                      <HardHat className="w-4 h-4 animate-pulse shrink-0" />
                    ) : isMotionPopup ? (
                      <Activity className="w-4 h-4 animate-pulse shrink-0" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 animate-pulse shrink-0" />
                    )}
                    <span className="text-xs font-bold tracking-wide uppercase">
                      {isHelmetPopup
                        ? 'Peringatan Wajib APD / K3'
                        : isMotionPopup
                        ? 'Peringatan Deteksi Gerakan'
                        : generalSettings.restrictedAlertTitle || 'Peringatan Restricted Area'}
                    </span>
                  </div>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded-full ${
                      isHelmetPopup
                        ? 'bg-amber-950/60 text-amber-100'
                        : isMotionPopup
                        ? 'bg-orange-950/60 text-orange-100'
                        : 'bg-rose-950/60 text-rose-100'
                    }`}
                  >
                    {new Date(popup.timestamp).toLocaleTimeString('id-ID')}
                  </span>
                </div>

                <div className="p-3.5 space-y-2.5">
                  <div className="flex items-start gap-3">
                    {popup.snapshotDataUrl && (
                      <img
                        src={popup.snapshotDataUrl}
                        alt={`Peringatan ${popup.roomName}`}
                        loading="lazy"
                        decoding="async"
                        className={`w-24 aspect-video rounded-lg object-cover border bg-black shrink-0 ${
                          isHelmetPopup
                            ? 'border-amber-500/40'
                            : isMotionPopup
                            ? 'border-orange-500/40'
                            : 'border-rose-500/40'
                        }`}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-white truncate">{popup.roomName}</p>
                      <p className="text-[11px] text-slate-400">{popup.floor}</p>
                      {isHelmetPopup ? (
                        <>
                          <p className="text-xs text-amber-200 mt-1 font-medium">
                            Terdeteksi {popup.personCount} orang TANPA{' '}
                            {popup.missingPpeItems && popup.missingPpeItems.length > 0
                              ? popup.missingPpeItems
                                  .map((i) => PPE_ITEM_META[i].shortLabel.toUpperCase())
                                  .join(', ')
                              : 'APD WAJIB'}
                          </p>
                          <p className="text-[10px] mt-0.5 text-slate-400">
                            {liveMissingHelmetNow > 0
                              ? `● Masih ada ${liveMissingHelmetNow} pelanggaran APD di kamera`
                              : '○ Pelanggaran sempat terdeteksi — belum ditinjau'}
                          </p>
                        </>
                      ) : isMotionPopup ? (
                        <>
                          <p className="text-xs text-orange-200 mt-1 font-medium">
                            Pergerakan objek terdeteksi ({popup.motionPercent ?? 0}% area)
                          </p>
                          <p className="text-[10px] mt-0.5 text-slate-400">
                            {liveMotionNow
                              ? '● Pergerakan masih berlangsung'
                              : '○ Pergerakan sempat terdeteksi — belum ditinjau'}
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="text-xs text-rose-200 mt-1 font-medium">
                            Terdeteksi {popup.personCount} orang
                            {popup.maxConfidence > 0
                              ? ` (${Math.round(popup.maxConfidence * 100)}%)`
                              : ''}
                          </p>
                          <p className="text-[10px] mt-0.5 text-slate-400">
                            {liveCountNow > 0
                              ? `● Masih terlihat di kamera (${liveCountNow} org)`
                              : '○ Orang sempat melintas — belum ditinjau'}
                          </p>
                        </>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleOpenRoomLiveView(popup.roomId)}
                    className={`w-full py-2 px-3 rounded-xl text-white text-xs font-bold flex items-center justify-center gap-1.5 transition shadow-md ${
                      isHelmetPopup
                        ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-950/50'
                        : isMotionPopup
                        ? 'bg-orange-500 hover:bg-orange-400 shadow-orange-950/50'
                        : 'bg-rose-500 hover:bg-rose-400 shadow-rose-950/50'
                    }`}
                  >
                    <Eye className="w-4 h-4" />
                    Open View ({popup.roomName})
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add/Edit Room Modal (Lazy Loaded on open) */}
      {modalOpen && (
        <Suspense fallback={null}>
          <RoomModal
            isOpen={modalOpen}
            initialRoom={editingRoom}
            globalThreshold={minConfidence}
            restrictedDefaultModel={restrictedModelBase}
            rtspHealth={rtspHealth}
            onClose={() => setModalOpen(false)}
            onSave={handleSaveRoom}
          />
        </Suspense>
      )}

      {/* Room Detail / Spotlight Modal (Lazy Loaded on open) */}
      {inspectedRoom && (
        <Suspense fallback={null}>
          <SpotlightModal
            room={inspectedRoom}
            telemetry={telemetryMap[inspectedRoom.id]}
            globalThreshold={minConfidence}
            onClose={() => setInspectedRoomId(null)}
            onEdit={(r) => {
              setEditingRoom(r);
              setModalOpen(true);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
