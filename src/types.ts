export type CameraSourceType = 'demo' | 'webcam' | 'rtsp' | 'upload';
export type StabilizationLevel = 'off' | 'light' | 'balanced' | 'strong';
export type DetectorModelBase = 'mobilenet_v2' | 'lite_mobilenet_v2';
export type PpeItemId = 'helmet' | 'glasses' | 'vest' | 'mask' | 'gloves';

export interface PpeDetectionBox {
  id: number;
  bbox: [number, number, number, number]; // [x, y, width, height] in source pixel coordinates
  score: number;
  item: PpeItemId;
  isViolation: boolean;
  rawLabel: string;
}

export interface PersonBox {
  id: number;
  bbox: [number, number, number, number]; // [x, y, width, height] in source pixel coordinates
  score: number;
  /** True when the person track is temporarily held during brief occlusion/drop */
  held?: boolean;
  /** Hard-hat / safety helmet check when room.helmetRequired is enabled */
  helmetStatus?: 'wearing' | 'missing' | 'unknown';
  helmetColor?: string;
  helmetScore?: number;
  /** Modular PPE / APD compliance results for all selected required items */
  ppeWearing?: PpeItemId[];
  ppeMissing?: PpeItemId[];
  /** Face Recognition match result when room.faceRecognitionEnabled is active */
  faceMatch?: FaceMatchResult;
}

export interface FaceSample {
  id: string;
  thumbnailDataUrl: string;
  source: 'upload' | 'cctv' | 'event';
  engine?: string;
  createdAt: number;
}

export interface FacePerson {
  id: string;
  name: string;
  department: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
  sampleCount: number;
  samples: FaceSample[];
}

export interface FaceMatchResult {
  personBoxId: number;
  matched: boolean;
  personId: string | null;
  personName: string | null;
  personDepartment?: string | null;
  similarity: number;
  faceCropDataUrl?: string;
  faceBox?: [number, number, number, number];
}

export interface FaceEngineStatus {
  engine: 'onnx' | 'builtin-hog';
  detectorLoaded?: boolean;
  detectorName?: string | null;
  onnxModelLoaded: boolean;
  onnxMeta: { name: string; sizeMb: number; inputSize: number; loadedAt: number } | null;
  downloadState?: {
    status: 'idle' | 'downloading' | 'ready' | 'error';
    step: string;
    error: string | null;
  };
  registeredCount: number;
  totalSamples: number;
  defaultThreshold: number;
}

export type RestrictedScheduleMode = 'always' | 'scheduled';
export type ReportChannelMode = 'inherit' | 'none' | 'telegram' | 'whatsapp' | 'both';
export type WhatsAppProvider = 'fonnte' | 'cloud_api' | 'webhook';
export type AlarmSoundMode = 'default' | 'siren' | 'bell' | 'custom';

export interface AlertReportSettings {
  autoSendEnabled: boolean;
  defaultTelegramEnabled: boolean;
  defaultWhatsAppEnabled: boolean;
  // Telegram Bot API
  telegramBotToken: string;
  telegramChatId: string;
  // WhatsApp Gateway
  waProvider: WhatsAppProvider;
  waToken: string;
  waTarget: string;
  waPhoneNumberId: string;
  waWebhookUrl: string;
  // Custom Alarm Sound (synced globally on server)
  alarmSoundMode?: AlarmSoundMode;
  customAlarmDataUrl?: string | null;
  customAlarmFileName?: string | null;
  alarmVolume?: number; // 0.1 to 1.0
}

export interface MotionBox {
  id: number;
  bbox: [number, number, number, number]; // [x, y, width, height] in source pixel coordinates
  intensity: number; // 0..1 relative motion intensity in this region
}

export interface ZonePoint {
  x: number; // normalized 0..1 relative to source frame width
  y: number; // normalized 0..1 relative to source frame height
}

export interface DetectionZone {
  enabled: boolean;
  points: ZonePoint[]; // >= 3 polygon vertices
}

export interface RoomConfig {
  id: string;
  name: string;
  floor: string;
  capacity: number;
  sourceType: CameraSourceType;
  rtspUrl: string;
  rtspFps: number;
  webcamDeviceId: string;
  enabled: boolean;
  demoSeed: number;
  /** Optional per-room human similarity threshold (0.15 - 0.95). Null/undefined uses global setting. */
  customSimilarityThreshold?: number | null;
  /** Optional Region of Interest (ROI) polygon to restrict detection area */
  detectionZone?: DetectionZone;
  /** Restricted Area intrusion monitoring settings */
  isRestrictedArea?: boolean;
  alertSoundEnabled?: boolean;
  restrictedSchedule?: RestrictedScheduleMode;
  restrictedStartTime?: string; // HH:mm e.g. "18:00"
  restrictedEndTime?: string; // HH:mm e.g. "07:00"
  alertCooldownSec?: number; // seconds between repeated alerts
  /** Optional per-room AI model accuracy override for Restricted Area */
  restrictedModelBase?: DetectorModelBase | 'inherit';
  /** Per-room Motion Detection (detects ANY movement inside ROI, not just human-like objects) */
  motionDetectionEnabled?: boolean;
  motionSensitivity?: number; // 0.1 (Rendah) - 0.9 (Sangat Sensitif), default 0.5
  motionAlertEnabled?: boolean; // Trigger persistent alert popup & snapshot on motion
  /** Screenshot report channel override for this Restricted Area camera */
  reportChannelMode?: ReportChannelMode;
  /** Mandatory Safety Helmet (K3 / Hard-Hat) zone settings (legacy shorthand, synced with ppeRequiredItems) */
  helmetRequired?: boolean;
  helmetAlertEnabled?: boolean;
  helmetSensitivity?: number; // 0.2 (Ketat) - 0.8 (Sensitif), default 0.5
  /** Modular selectable Mandatory PPE / APD items per area (Helm, Kacamata, Rompi, Masker, Sarung Tangan) */
  ppeRequiredItems?: PpeItemId[];
  ppeAlertEnabled?: boolean;
  ppeConfidence?: number; // 0.25 - 0.80, default 0.40
  /** Face Recognition & New/Unknown Face detection per camera */
  faceRecognitionEnabled?: boolean;
  faceAlertEnabled?: boolean;
  faceSimilarityThreshold?: number;
  faceAlertCooldownSec?: number;
}

export interface AlertDeliveryStatus {
  telegram?: { ok: boolean; message: string };
  whatsapp?: { ok: boolean; message: string };
}

export interface IntrusionAlertRecord {
  id: string;
  timestamp: number;
  roomId: string;
  roomName: string;
  floor: string;
  personCount: number;
  maxConfidence: number;
  motionPercent?: number;
  snapshotDataUrl?: string;
  acknowledged: boolean;
  kind: 'restricted' | 'motion' | 'helmet' | 'ppe' | 'capacity' | 'new_face';
  message: string;
  missingPpeItems?: PpeItemId[];
  deliveryStatus?: AlertDeliveryStatus;
  /** Cropped face image when kind === 'new_face' */
  faceCropDataUrl?: string;
  /** Set once an unknown face event has been registered to a person */
  registeredPersonId?: string;
  registeredPersonName?: string;
}

export interface RoomTelemetry {
  roomId: string;
  personCount: number;
  rawPersonCount?: number;
  outsideZoneCount?: number;
  ignoredNonPersonCount: number;
  detections: PersonBox[];
  outsideZoneDetections?: PersonBox[];
  belowThresholdDetections: PersonBox[];
  motionDetected?: boolean;
  motionPercent?: number;
  motionBoxes?: MotionBox[];
  /** Number of humans in a Restricted Area that satisfied BOTH similarity AND motion */
  restrictedMovingCount?: number;
  /** Safety helmet counts when room.helmetRequired is enabled */
  helmetWearingCount?: number;
  helmetMissingCount?: number;
  /** Modular PPE / APD detection results (ONNX YOLO server engine + fallback) */
  ppeBoxes?: PpeDetectionBox[];
  ppeViolationCount?: number;
  ppeMissingSummary?: Partial<Record<PpeItemId, number>>;
  ppeEngineMode?: 'onnx-yolo' | 'fallback-color' | 'demo' | 'none';
  faceMatches?: FaceMatchResult[];
  effectiveThreshold: number;
  sourceWidth: number;
  sourceHeight: number;
  status: 'idle' | 'connecting' | 'live' | 'error' | 'paused';
  statusMessage?: string;
  lastUpdated: number;
  avgConfidence: number;
  peakToday: number;
}

export interface OccupancyHistoryPoint {
  timestamp: number;
  label: string;
  total: number;
  byRoom: Record<string, number>;
}

export interface ActivityEvent {
  id: string;
  timestamp: number;
  roomId: string;
  roomName: string;
  type: 'alert' | 'update' | 'camera' | 'system';
  message: string;
  personCount?: number;
  capacity?: number;
}

export interface ServerSystemStats {
  cpuPercent: number;
  cpuCores: number;
  memoryPercent: number;
  memoryUsedGb: number;
  memoryTotalGb: number;
  diskPercent: number;
  diskUsedGb: number;
  diskTotalGb: number;
}

export interface RtspHealth {
  checked: boolean;
  ok: boolean;
  ffmpegAvailable: boolean;
  ffmpegSource: string | null;
  activeStreams: number;
  system?: ServerSystemStats | null;
}

export type AppTheme = 'atmosphere' | 'atmosphere-dark';
export type UserRole = 'admin' | 'operator' | 'viewer';

export interface AuthUser {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  active: boolean;
  createdAt: number;
  lastLoginAt: number | null;
}

export type BrandIconId =
  | 'video'
  | 'building'
  | 'shield'
  | 'camera'
  | 'eye'
  | 'activity'
  | 'users'
  | 'radar';

export type BrandColorId = 'cyan' | 'emerald' | 'violet' | 'amber' | 'rose' | 'slate';

export interface GeneralSettings {
  // Branding & Header
  appTitle: string;
  appSubtitle: string;
  headerBadgeText: string;
  logoType: 'icon' | 'custom';
  logoIcon: BrandIconId;
  logoColor: BrandColorId;
  customLogoDataUrl: string | null;

  // Navigation menu labels
  navDashboardLabel: string;
  navLiveViewLabel?: string;
  navAlertsLabel: string;
  navSettingsLabel: string;

  // KPI & Section titles
  kpiTotalPersonsLabel: string;
  kpiBuildingOccupancyLabel: string;
  kpiActiveCamerasLabel: string;
  kpiCapacityAlertsLabel: string;
  roomSummaryTitle: string;
  cameraGridTitle: string;
  trendChartTitle: string;
  activityLogTitle: string;
  restrictedAlertTitle: string;

  // Domain terminology & status labels
  unitPersonLabel: string;
  roomItemLabel: string;
  floorItemLabel: string;
  addRoomButtonLabel: string;
  statusEmptyLabel: string;
  statusNormalLabel: string;
  statusBusyLabel: string;
  statusFullLabel: string;
  statusOverLabel: string;

  // Cyberpunk theme customization (custom background + neon colors & intensity)
  cyberPrimaryNeon: string;
  cyberSecondaryNeon: string;
  cyberAlertNeon: string;
  cyberNeonIntensity: number; // 0.0 to 2.0 (0% - 200%)
  cyberBgImageDataUrl: string | null;
  cyberBgOpacity: number; // 0.1 to 1.0
  cyberBgBlur: number; // 0 to 12 px
  cyberScanlines: boolean;
}

export type SummarySortKey =
  | 'custom'
  | 'name'
  | 'floor'
  | 'count'
  | 'capacity'
  | 'remaining'
  | 'percent'
  | 'peak'
  | 'status';

export type SummarySortDir = 'asc' | 'desc';

export interface GlobalSensitivityConfig {
  minConfidence: number;
  showBelowThreshold: boolean;
  stabilizationLevel: StabilizationLevel;
  modelBase: DetectorModelBase;
  restrictedModelBase: DetectorModelBase;
  detectionIntervalMs?: number;
}

export interface GlobalServerConfig {
  rooms: RoomConfig[];
  sensitivity: GlobalSensitivityConfig | null;
  generalSettings: GeneralSettings | null;
  alertReportSettings: AlertReportSettings | null;
  updatedAt?: number;
  updatedBy?: string;
}

export interface UserLayoutPreferences {
  theme: AppTheme;
  windowCount: number; // 0 = Semua, or 1, 2, 4, 6, 9, 12
  gridCols: 1 | 2 | 3 | 4;
  roomOrder: string[];
  summaryViewMode: 'cards' | 'table';
  summarySortBy: SummarySortKey;
  summarySortDir: SummarySortDir;
  showBoxes: boolean;
  updatedAt?: number;
}
