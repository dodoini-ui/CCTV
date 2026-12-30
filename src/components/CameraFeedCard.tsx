import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Radio,
  Upload,
  Settings2,
  Trash2,
  Maximize2,
  Maximize,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Users,
  Eye,
  EyeOff,
  AlertTriangle,
  ShieldAlert,
  ShieldCheck,
  GripVertical,
  Scan,
  Check,
  Activity,
  Ban,
  ChevronDown,
  Pencil,
  HardHat,
  ScanFace,
} from 'lucide-react';
import type {
  CameraSourceType,
  DetectionZone,
  DetectorModelBase,
  FaceMatchResult,
  GeneralSettings,
  MotionBox,
  PersonBox,
  PpeDetectionBox,
  PpeItemId,
  RoomConfig,
  RoomTelemetry,
  StabilizationLevel,
} from '../types';
import { detectPersonsOnly } from '../services/personDetector';
import { RoomOccupancyStabilizer } from '../services/occupancyStabilizer';
import { RoomMotionDetector } from '../services/motionDetector';
import { evaluateHelmetsForPersons } from '../services/helmetDetector';
import {
  ALL_PPE_ITEMS,
  detectPpeOnServerApi,
  encodeFrameToJpegBase64,
  getRoomRequiredPpe,
  PPE_ITEM_META,
} from '../services/ppeApi';
import { recognizeFacesOnServerApi } from '../services/faceApi';
import { scheduleRtspFrameFetch } from '../services/rtspFrameScheduler';
import { getOccupancyLevel, isRestrictedScheduleActive } from '../data/defaultRooms';
import {
  DEFAULT_ZONE_POINTS,
  ZONE_PRESETS,
  filterPersonsByZone,
  type ZonePresetId,
} from '../services/zoneGeometry';
import { ZoneOverlayEditor } from './ZoneOverlayEditor';

interface CameraFeedCardProps {
  room: RoomConfig;
  telemetry?: RoomTelemetry;
  minConfidence: number;
  detectionIntervalMs: number;
  stabilizationLevel: StabilizationLevel;
  modelBase: DetectorModelBase;
  restrictedModelBase: DetectorModelBase;
  showBoxes: boolean;
  showBelowThreshold: boolean;
  liveViewOpen: boolean;
  compactHeader?: boolean;
  videoWallMode?: boolean;
  videoWallFocused?: boolean;
  onToggleVideoWallFocus?: (roomId: string) => void;
  generalSettings?: GeneralSettings;
  modelReady: boolean;
  ppeModelLoaded?: boolean;
  isDragging?: boolean;
  isDropTarget?: boolean;
  onDragStartCard?: (roomId: string) => void;
  onDragOverCard?: (roomId: string) => void;
  onDropCard?: (targetRoomId: string) => void;
  onDragEndCard?: () => void;
  onUpdateZone: (roomId: string, zone: DetectionZone) => void;
  onToggleRestricted: (roomId: string) => void;
  onToggleMotion: (roomId: string) => void;
  onToggleFaceRec?: (roomId: string) => void;
  onUpdateRoomPpe: (roomId: string, items: PpeItemId[]) => void;
  onOpenPpeModelManager?: () => void;
  onTelemetry: (roomId: string, update: Partial<RoomTelemetry>) => void;
  onIntrusionAlert: (payload: {
    room: RoomConfig;
    personCount: number;
    maxConfidence: number;
    snapshotDataUrl?: string;
  }) => void;
  onPpeViolationAlert: (payload: {
    room: RoomConfig;
    missingCount: number;
    missingItems: PpeItemId[];
    maxConfidence: number;
    snapshotDataUrl?: string;
  }) => void;
  onNewFaceAlert?: (payload: {
    room: RoomConfig;
    unknownCount: number;
    maxConfidence: number;
    faceCropDataUrl?: string;
    snapshotDataUrl?: string;
  }) => void;
  onToggleLiveView: (roomId: string) => void;
  onQuickSourceChange: (roomId: string, sourceType: CameraSourceType) => void;
  onToggleEnabled: (roomId: string) => void;
  onEdit: (room: RoomConfig) => void;
  onDelete: (roomId: string) => void;
  onInspect: (room: RoomConfig) => void;
}

interface DemoPerson {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  score: number;
  present: boolean;
  toggleAt: number;
  shirtColor: string;
  hasHelmet?: boolean;
  helmetColorHex?: string;
  helmetColorName?: string;
}

interface DemoStaticObj {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function drawPersonOverlay(
  canvas: HTMLCanvasElement,
  detections: PersonBox[],
  outsideZoneDetections: PersonBox[],
  belowThresholdDetections: PersonBox[],
  motionBoxes: MotionBox[],
  ppeBoxes: PpeDetectionBox[],
  srcW: number,
  srcH: number,
  strokeColor: string,
  showBoxes: boolean,
  showBelowThreshold: boolean,
  isIntrusion: boolean,
  zone: DetectionZone | undefined,
  editingZone: boolean,
  isRestricted: boolean
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const cw = canvas.clientWidth || 640;
  const ch = canvas.clientHeight || 360;
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  ctx.clearRect(0, 0, cw, ch);

  const safeSrcW = srcW > 0 ? srcW : 640;
  const safeSrcH = srcH > 0 ? srcH : 360;
  const scale = Math.min(cw / safeSrcW, ch / safeSrcH);
  const drawW = safeSrcW * scale;
  const drawH = safeSrcH * scale;
  const offsetX = (cw - drawW) / 2;
  const offsetY = (ch - drawH) / 2;

  // Draw Detection Zone (ROI) mask & boundary when enabled
  if (zone?.enabled && zone.points.length >= 3) {
    ctx.save();
    // Dim outside area using even-odd fill rule so the active zone stands out
    ctx.beginPath();
    ctx.rect(offsetX, offsetY, drawW, drawH);
    zone.points.forEach((pt, idx) => {
      const px = offsetX + pt.x * drawW;
      const py = offsetY + pt.y * drawH;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(2, 6, 23, 0.48)';
    ctx.fill('evenodd');

    // Draw zone outline (skipped when ZoneOverlayEditor SVG is already rendering dashed outline)
    if (!editingZone) {
      ctx.beginPath();
      zone.points.forEach((pt, idx) => {
        const px = offsetX + pt.x * drawW;
        const py = offsetY + pt.y * drawH;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.strokeStyle = isRestricted ? 'rgba(244, 63, 94, 0.85)' : 'rgba(34, 211, 238, 0.8)';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 4]);
      ctx.stroke();

      // Subtle zone tag near first vertex
      const tagX = offsetX + zone.points[0].x * drawW + 6;
      const tagY = offsetY + zone.points[0].y * drawH + 14;
      ctx.setLineDash([]);
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      ctx.fillStyle = isRestricted ? 'rgba(253, 164, 175, 0.95)' : 'rgba(165, 243, 252, 0.95)';
      ctx.fillText(isRestricted ? 'ZONA RESTRICTED' : 'ZONA DETEKSI', tagX, tagY);
    }
    ctx.restore();
  }

  if (!showBoxes || srcW <= 0 || srcH <= 0) return;

  // Draw Motion Detection boxes (orange dashed, works for ANY moving object inside ROI)
  if (motionBoxes.length > 0) {
    motionBoxes.forEach((mb, idx) => {
      const [bx, by, bw, bh] = mb.bbox;
      const x = offsetX + bx * scale;
      const y = offsetY + by * scale;
      const w = bw * scale;
      const h = bh * scale;

      ctx.save();
      ctx.fillStyle = 'rgba(249, 115, 22, 0.14)';
      ctx.fillRect(x, y, w, h);
      ctx.setLineDash([6, 3]);
      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, h);

      const label = `Gerakan #${idx + 1}`;
      ctx.setLineDash([]);
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      const tw = ctx.measureText(label).width + 10;
      const px = Math.max(2, Math.min(cw - tw - 2, x));
      const py = y >= 20 ? y - 18 : y + 4;
      ctx.fillStyle = 'rgba(124, 45, 18, 0.9)';
      ctx.beginPath();
      ctx.roundRect(px, py, tw, 17, 4);
      ctx.fill();
      ctx.fillStyle = '#ffedd5';
      ctx.fillText(label, px + 5, py + 11.5);
      ctx.restore();
    });
  }

  // Draw people detected OUTSIDE the detection zone (dimmed gray, excluded from count)
  if (outsideZoneDetections.length > 0) {
    outsideZoneDetections.forEach((det) => {
      const [bx, by, bw, bh] = det.bbox;
      const x = offsetX + bx * scale;
      const y = offsetY + by * scale;
      const w = bw * scale;
      const h = bh * scale;

      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, y, w, h);

      const label = 'Di luar zona';
      ctx.font = '500 10px Inter, system-ui, sans-serif';
      const tw = ctx.measureText(label).width + 10;
      const px = Math.max(2, Math.min(cw - tw - 2, x));
      const py = y >= 20 ? y - 18 : y + 4;
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
      ctx.fillRect(px, py, tw, 16);
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(label, px + 5, py + 11);
      ctx.restore();
    });
  }

  // Draw server-side ONNX YOLO PPE item boxes (glasses, helmet, vest, mask, gloves, or NO-* violations)
  if (ppeBoxes.length > 0) {
    ppeBoxes.forEach((pb) => {
      const [bx, by, bw, bh] = pb.bbox;
      const x = offsetX + bx * scale;
      const y = offsetY + by * scale;
      const w = bw * scale;
      const h = bh * scale;
      const meta = PPE_ITEM_META[pb.item];
      const color = pb.isViolation ? '#f59e0b' : meta?.color || '#10b981';

      ctx.save();
      ctx.setLineDash(pb.isViolation ? [5, 3] : [3, 2]);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, h);

      const lbl = pb.isViolation
        ? `TANPA ${(meta?.shortLabel || pb.item).toUpperCase()} ${Math.round(pb.score * 100)}%`
        : `${meta?.shortLabel || pb.item} ${Math.round(pb.score * 100)}%`;
      ctx.setLineDash([]);
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      const tw = ctx.measureText(lbl).width + 8;
      const px = Math.max(2, Math.min(cw - tw - 2, x));
      const py = y >= 18 ? y - 16 : y + h + 2;
      ctx.fillStyle = pb.isViolation ? 'rgba(146, 64, 14, 0.92)' : 'rgba(6, 78, 59, 0.88)';
      ctx.beginPath();
      ctx.roundRect(px, py, tw, 15, 3);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(lbl, px + 4, py + 10.5);
      ctx.restore();
    });
  }

  if (detections.length === 0 && (!showBelowThreshold || belowThresholdDetections.length === 0)) return;

  if (showBelowThreshold && belowThresholdDetections.length > 0) {
    belowThresholdDetections.forEach((det) => {
      const [bx, by, bw, bh] = det.bbox;
      const x = offsetX + bx * scale;
      const y = offsetY + by * scale;
      const w = bw * scale;
      const h = bh * scale;

      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.7)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, y, w, h);

      const label = `Kemiripan ${Math.round(det.score * 100)}% (diabaikan)`;
      ctx.font = '500 10px Inter, system-ui, sans-serif';
      const textW = ctx.measureText(label).width;
      const pillW = textW + 10;
      const pillH = 18;
      const pillX = Math.max(2, Math.min(cw - pillW - 2, x));
      const pillY = y >= pillH + 4 ? y - pillH - 2 : y + 4;

      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 4);
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = '#fde68a';
      ctx.fillText(label, pillX + 5, pillY + 12);
      ctx.restore();
    });
  }

  const defaultBoxColor = isIntrusion ? '#f43f5e' : strokeColor;

  detections.forEach((det, index) => {
    const [bx, by, bw, bh] = det.bbox;
    const x = offsetX + bx * scale;
    const y = offsetY + by * scale;
    const w = bw * scale;
    const h = bh * scale;

    const missingPpe = det.ppeMissing && det.ppeMissing.length > 0
      ? det.ppeMissing
      : det.helmetStatus === 'missing'
      ? (['helmet'] as PpeItemId[])
      : [];
    const wearingPpe = det.ppeWearing && det.ppeWearing.length > 0
      ? det.ppeWearing
      : det.helmetStatus === 'wearing'
      ? (['helmet'] as PpeItemId[])
      : [];
    const isPpeMissing = missingPpe.length > 0;
    const isPpeWearing = !isPpeMissing && wearingPpe.length > 0;
    const boxColor = isIntrusion
      ? '#f43f5e'
      : isPpeMissing
      ? '#f59e0b'
      : isPpeWearing
      ? '#10b981'
      : defaultBoxColor;

    ctx.fillStyle = `${boxColor}1f`;
    ctx.fillRect(x, y, w, h);

    ctx.strokeStyle = boxColor;
    ctx.lineWidth = isPpeMissing ? 2.5 : 2;
    ctx.strokeRect(x, y, w, h);

    // Highlight head zone clearly when helmet/glasses/mask check is active
    if ((isPpeMissing || isPpeWearing) && (missingPpe.includes('helmet') || missingPpe.includes('glasses') || wearingPpe.includes('helmet'))) {
      const hx = x + w * 0.2;
      const hy = y;
      const hw = w * 0.6;
      const hh = Math.max(10, h * 0.22);
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = isPpeMissing ? '#ef4444' : '#34d399';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(hx, hy, hw, hh);
      ctx.restore();
    }

    const corner = Math.min(14, w * 0.25, h * 0.25);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, y + corner);
    ctx.lineTo(x, y);
    ctx.lineTo(x + corner, y);
    ctx.moveTo(x + w - corner, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + corner);
    ctx.moveTo(x, y + h - corner);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x + corner, y + h);
    ctx.moveTo(x + w - corner, y + h);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x + w, y + h - corner);
    ctx.stroke();

    // Highlight face box if Face Recognition matched or detected a new face
    if (det.faceMatch?.faceBox) {
      const [fx, fy, fw, fh] = det.faceMatch.faceBox;
      ctx.save();
      ctx.strokeStyle = det.faceMatch.matched ? '#34d399' : '#a78bfa';
      ctx.lineWidth = 2;
      ctx.strokeRect(offsetX + fx * scale, offsetY + fy * scale, fw * scale, fh * scale);
      ctx.restore();
    }

    let label: string;
    if (isIntrusion) {
      label = det.held
        ? `INTRUSI #${index + 1} · stabil`
        : `INTRUSI #${index + 1} · ${Math.round(det.score * 100)}%`;
    } else if (isPpeMissing) {
      const missingTxt = missingPpe.map((i) => PPE_ITEM_META[i].shortLabel.toUpperCase()).join(', ');
      label = `TANPA ${missingTxt} #${index + 1}`;
    } else if (det.faceMatch?.matched && det.faceMatch.personName) {
      label = `${det.faceMatch.personName} · ${Math.round(det.faceMatch.similarity * 100)}%`;
    } else if (det.faceMatch && !det.faceMatch.matched) {
      label = `Wajah Baru #${index + 1}`;
    } else if (isPpeWearing) {
      const okTxt =
        wearingPpe.length === 1 && wearingPpe[0] === 'helmet' && det.helmetColor
          ? `HELM (${det.helmetColor})`
          : wearingPpe.map((i) => PPE_ITEM_META[i].shortLabel).join('+');
      label = `APD OK: ${okTxt} #${index + 1}`;
    } else {
      label = det.held
        ? `Orang #${index + 1} · stabil`
        : `Orang #${index + 1} · ${Math.round(det.score * 100)}%`;
    }
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    const textW = ctx.measureText(label).width;
    const pillW = textW + 12;
    const pillH = 20;
    const pillX = Math.max(2, Math.min(cw - pillW - 2, x));
    const pillY = y >= pillH + 4 ? y - pillH - 2 : y + 4;

    ctx.fillStyle = isIntrusion
      ? 'rgba(136, 19, 55, 0.92)'
      : isPpeMissing
      ? 'rgba(146, 64, 14, 0.94)'
      : isPpeWearing
      ? 'rgba(6, 78, 59, 0.9)'
      : 'rgba(9, 13, 22, 0.88)';
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, 5);
    ctx.fill();
    ctx.strokeStyle = boxColor;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.fillText(label, pillX + 6, pillY + 13.5);
  });
}

function captureSnapshotWithBoxes(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | ImageBitmap,
  srcW: number,
  srcH: number,
  detections: PersonBox[],
  zone?: DetectionZone,
  motionBoxes?: MotionBox[],
  alertKind: 'restricted' | 'helmet' = 'restricted'
): string | undefined {
  if (srcW <= 0 || srcH <= 0) return undefined;
  try {
    const targetW = Math.min(440, srcW);
    const scale = targetW / srcW;
    const targetH = Math.max(120, Math.round(srcH * scale));

    const c = document.createElement('canvas');
    c.width = targetW;
    c.height = targetH;
    const ctx = c.getContext('2d');
    if (!ctx) return undefined;

    ctx.drawImage(source, 0, 0, targetW, targetH);

    // Draw zone polygon onto evidence thumbnail if configured
    if (zone?.enabled && zone.points.length >= 3) {
      ctx.save();
      ctx.beginPath();
      zone.points.forEach((pt, idx) => {
        const px = pt.x * targetW;
        const py = pt.y * targetH;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.strokeStyle =
        motionBoxes && motionBoxes.length > 0 && detections.length === 0
          ? 'rgba(249, 115, 22, 0.9)'
          : 'rgba(244, 63, 94, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 3]);
      ctx.stroke();
      ctx.restore();
    }

    // Draw orange motion boxes if this is a motion alert snapshot
    if (motionBoxes && motionBoxes.length > 0) {
      ctx.save();
      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = 2;
      ctx.font = '600 10px Inter, sans-serif';
      motionBoxes.forEach((m, i) => {
        const x = m.bbox[0] * scale;
        const y = m.bbox[1] * scale;
        const w = m.bbox[2] * scale;
        const h = m.bbox[3] * scale;
        ctx.strokeRect(x, y, w, h);
        ctx.fillStyle = 'rgba(154, 52, 18, 0.9)';
        const lbl = `GERAKAN #${i + 1}`;
        const tw = ctx.measureText(lbl).width + 8;
        ctx.fillRect(x, Math.max(0, y - 15), tw, 15);
        ctx.fillStyle = '#ffedd5';
        ctx.fillText(lbl, x + 4, Math.max(11, y - 4));
      });
      ctx.restore();
    }

    // Draw alert boxes onto evidence thumbnail (red for Restricted Area, amber for No-Helmet K3)
    const isHelmet = alertKind === 'helmet';
    ctx.strokeStyle = isHelmet ? '#f59e0b' : '#f43f5e';
    ctx.lineWidth = 2;
    ctx.font = '600 10px Inter, sans-serif';
    detections.forEach((d, i) => {
      const x = d.bbox[0] * scale;
      const y = d.bbox[1] * scale;
      const w = d.bbox[2] * scale;
      const h = d.bbox[3] * scale;
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = isHelmet ? 'rgba(146, 64, 14, 0.92)' : 'rgba(159, 18, 57, 0.88)';
      const missingTxt =
        d.ppeMissing && d.ppeMissing.length > 0
          ? d.ppeMissing.map((it) => PPE_ITEM_META[it].shortLabel.toUpperCase()).join(', ')
          : 'APD';
      const lbl = isHelmet
        ? `TANPA ${missingTxt} #${i + 1}`
        : `INTRUSI #${i + 1} ${Math.round(d.score * 100)}%`;
      const tw = ctx.measureText(lbl).width + 8;
      ctx.fillRect(x, Math.max(0, y - 15), tw, 15);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(lbl, x + 4, Math.max(11, y - 4));
    });

    return c.toDataURL('image/jpeg', 0.72);
  } catch {
    return undefined;
  }
}

const CompactTip: React.FC<{
  label: string;
  align?: 'left' | 'right';
  children: React.ReactNode;
}> = ({ label, align = 'right', children }) => (
  <span className="relative inline-flex group/tip">
    {children}
    <span
      role="tooltip"
      className={`theme-keep-dark pointer-events-none opacity-0 group-hover/tip:opacity-100 transition-opacity duration-150 absolute top-full mt-1.5 z-[90] px-2 py-1 rounded-lg border text-[10px] font-medium whitespace-nowrap shadow-xl ${
        align === 'left' ? 'left-0' : 'right-0'
      }`}
    >
      {label}
    </span>
  </span>
);

const CameraFeedCardInner: React.FC<CameraFeedCardProps> = ({
  room,
  telemetry,
  minConfidence,
  detectionIntervalMs,
  stabilizationLevel,
  modelBase,
  restrictedModelBase,
  showBoxes,
  showBelowThreshold,
  liveViewOpen,
  compactHeader = false,
  videoWallMode = false,
  videoWallFocused = false,
  onToggleVideoWallFocus,
  generalSettings,
  modelReady,
  ppeModelLoaded = false,
  isDragging = false,
  isDropTarget = false,
  onDragStartCard,
  onDragOverCard,
  onDropCard,
  onDragEndCard,
  onUpdateZone,
  onToggleRestricted,
  onToggleMotion,
  onToggleFaceRec,
  onUpdateRoomPpe,
  onOpenPpeModelManager,
  onTelemetry,
  onIntrusionAlert,
  onPpeViolationAlert,
  onNewFaceAlert,
  onToggleLiveView,
  onQuickSourceChange,
  onToggleEnabled,
  onEdit,
  onDelete,
  onInspect,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const uploadImgRef = useRef<HTMLImageElement | null>(null);
  const rtspDisplayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const demoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveViewportRef = useRef<HTMLDivElement | null>(null);
  const cardRootRef = useRef<HTMLDivElement | null>(null);
  const isInViewRef = useRef<boolean>(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stabilizerRef = useRef<RoomOccupancyStabilizer>(new RoomOccupancyStabilizer());
  const motionDetectorRef = useRef<RoomMotionDetector>(new RoomMotionDetector());
  const lastAlertAtRef = useRef<number>(0);
  const lastHelmetAlertAtRef = useRef<number>(0);
  const helmetViolationStreakRef = useRef<number>(0);

  const [uploadUrl, setUploadUrl] = useState<string | null>(null);
  const [uploadKind, setUploadKind] = useState<'video' | 'image' | null>(null);
  const [uploadName, setUploadName] = useState<string>('');
  const [rtspNonce, setRtspNonce] = useState(0);
  const [editingZone, setEditingZone] = useState(false);
  const [zoneMenuOpen, setZoneMenuOpen] = useState(false);
  const [ppeMenuOpen, setPpeMenuOpen] = useState(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isFallbackFullscreen, setIsFallbackFullscreen] = useState(false);
  const [viewportResizeTick, setViewportResizeTick] = useState(0);
  const zoneMenuRef = useRef<HTMLDivElement | null>(null);
  const ppeMenuRef = useRef<HTMLDivElement | null>(null);
  const isSingleFullscreen = isNativeFullscreen || isFallbackFullscreen;

  const count = telemetry?.personCount ?? 0;
  const ignoredCount = telemetry?.ignoredNonPersonCount ?? 0;
  const outsideZoneCount = telemetry?.outsideZoneCount ?? 0;
  const belowCount = telemetry?.belowThresholdDetections?.length ?? 0;
  const hasCustomThreshold = typeof room.customSimilarityThreshold === 'number';
  const effectiveThreshold = hasCustomThreshold
    ? room.customSimilarityThreshold!
    : minConfidence;
  const effectiveModelBase: DetectorModelBase = room.isRestrictedArea
    ? room.restrictedModelBase === 'mobilenet_v2' || room.restrictedModelBase === 'lite_mobilenet_v2'
      ? room.restrictedModelBase
      : restrictedModelBase
    : modelBase;
  const occ = getOccupancyLevel(count, room.capacity, generalSettings);
  const unitLabel = generalSettings?.unitPersonLabel || 'orang';
  const zoneEnabled = Boolean(room.detectionZone?.enabled && (room.detectionZone?.points?.length ?? 0) >= 3);
  const activeZone: DetectionZone = room.detectionZone?.points?.length
    ? room.detectionZone
    : { enabled: false, points: DEFAULT_ZONE_POINTS };

  const restrictedArmed = isRestrictedScheduleActive(room);
  // Motion detection is strictly ONLY for Restricted Area rooms (enabled by default when Restricted Area is ON)
  const motionEnabled = Boolean(room.isRestrictedArea && (room.motionDetectionEnabled ?? true));
  const restrictedMovingCount = telemetry?.restrictedMovingCount ?? 0;
  // When motion is enabled on Restricted Area: strictly requires BOTH human similarity AND movement!
  const isIntrusionActive = room.enabled && restrictedArmed && restrictedMovingCount > 0;
  const isMotionActive = room.enabled && restrictedArmed && motionEnabled && Boolean(telemetry?.motionDetected);
  const motionPercent = telemetry?.motionPercent ?? 0;
  const requiredPpe = getRoomRequiredPpe(room);
  const ppeActive = requiredPpe.length > 0;
  const helmetMissingCount = telemetry?.ppeViolationCount ?? telemetry?.helmetMissingCount ?? 0;
  const isHelmetViolationActive = room.enabled && ppeActive && helmetMissingCount > 0;
  const missingPpeSummaryEntries = Object.entries(telemetry?.ppeMissingSummary ?? {}).filter(
    ([, v]) => typeof v === 'number' && v > 0
  ) as [PpeItemId, number][];

  // Exit zone edit & single fullscreen automatically if Live View closes
  useEffect(() => {
    if (!liveViewOpen && editingZone) {
      setEditingZone(false);
    }
    if (!liveViewOpen && isFallbackFullscreen) {
      setIsFallbackFullscreen(false);
    }
  }, [liveViewOpen, editingZone, isFallbackFullscreen]);

  // Track native Fullscreen API changes and ESC key for fallback fullscreen
  useEffect(() => {
    const onFsChange = () => {
      const el = liveViewportRef.current;
      const active = Boolean(el && document.fullscreenElement === el);
      setIsNativeFullscreen(active);
      setViewportResizeTick((t) => t + 1);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFallbackFullscreen) {
        setIsFallbackFullscreen(false);
        setViewportResizeTick((t) => t + 1);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isFallbackFullscreen]);

  // Re-scale person/zone overlay immediately whenever Live View container resizes (fullscreen / video wall)
  useEffect(() => {
    if (!liveViewOpen) return;
    const el = liveViewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setViewportResizeTick((t) => t + 1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [liveViewOpen, videoWallMode, videoWallFocused, isSingleFullscreen]);

  const handleToggleSingleFullscreen = useCallback(async () => {
    if (videoWallMode && onToggleVideoWallFocus) {
      onToggleVideoWallFocus(room.id);
      return;
    }
    const el = liveViewportRef.current;
    if (!el) return;

    if (document.fullscreenElement === el) {
      try {
        await document.exitFullscreen();
      } catch {
        setIsNativeFullscreen(false);
      }
      return;
    }
    if (isFallbackFullscreen) {
      setIsFallbackFullscreen(false);
      setViewportResizeTick((t) => t + 1);
      return;
    }

    if (typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen();
        return;
      } catch {
        // Fallback to full-viewport fixed overlay if browser blocks native fullscreen
      }
    }
    setIsFallbackFullscreen(true);
    setViewportResizeTick((t) => t + 1);
  }, [videoWallMode, onToggleVideoWallFocus, room.id, isFallbackFullscreen]);

  const handleViewportDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (editingZone) return;
    // Ignore double clicks directly on buttons/controls inside the viewport
    if ((e.target as HTMLElement)?.closest('button, select, input, a')) return;
    e.preventDefault();
    e.stopPropagation();
    void handleToggleSingleFullscreen();
  };

  // Close Zone & PPE dropdown menus on outside click or Escape
  useEffect(() => {
    if (!zoneMenuOpen && !ppeMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (zoneMenuRef.current && !zoneMenuRef.current.contains(e.target as Node)) {
        setZoneMenuOpen(false);
      }
      if (ppeMenuRef.current && !ppeMenuRef.current.contains(e.target as Node)) {
        setPpeMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setZoneMenuOpen(false);
        setPpeMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [zoneMenuOpen, ppeMenuOpen]);

  // Clean up object URLs on unmount or change
  useEffect(() => {
    return () => {
      if (uploadUrl) URL.revokeObjectURL(uploadUrl);
    };
  }, [uploadUrl]);

  // Reset temporal stabilizer, motion background & helmet streak when camera source/config changes
  useEffect(() => {
    stabilizerRef.current.reset();
    motionDetectorRef.current.reset();
    helmetViolationStreakRef.current = 0;
  }, [
    room.sourceType,
    room.rtspUrl,
    room.webcamDeviceId,
    room.enabled,
    room.isRestrictedArea,
    room.motionDetectionEnabled,
    room.helmetRequired,
    uploadUrl,
  ]);

  // Stop backend RTSP FFmpeg worker immediately when paused or switched away from RTSP
  useEffect(() => {
    if (room.sourceType === 'rtsp' && !room.enabled && room.rtspUrl.trim()) {
      fetch('/api/rtsp/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: room.rtspUrl.trim() }),
      }).catch(() => undefined);
    }
  }, [room.enabled, room.sourceType, room.rtspUrl]);

  // Sync bounding box + motion + detection zone overlay whenever Live View is open
  useEffect(() => {
    if (!liveViewOpen || !overlayCanvasRef.current) return;
    drawPersonOverlay(
      overlayCanvasRef.current,
      telemetry?.detections ?? [],
      telemetry?.outsideZoneDetections ?? [],
      telemetry?.belowThresholdDetections ?? [],
      motionEnabled ? telemetry?.motionBoxes ?? [] : [],
      ppeActive ? telemetry?.ppeBoxes ?? [] : [],
      telemetry?.sourceWidth ?? 640,
      telemetry?.sourceHeight ?? 360,
      occ.strokeColor,
      showBoxes && room.enabled,
      showBelowThreshold,
      isIntrusionActive,
      room.detectionZone,
      editingZone,
      Boolean(room.isRestrictedArea)
    );
  }, [
    liveViewOpen,
    telemetry?.detections,
    telemetry?.outsideZoneDetections,
    telemetry?.belowThresholdDetections,
    telemetry?.motionBoxes,
    telemetry?.ppeBoxes,
    ppeActive,
    motionEnabled,
    telemetry?.sourceWidth,
    telemetry?.sourceHeight,
    occ.strokeColor,
    showBoxes,
    showBelowThreshold,
    room.enabled,
    isIntrusionActive,
    room.detectionZone,
    editingZone,
    room.isRestrictedArea,
    viewportResizeTick,
    videoWallMode,
    videoWallFocused,
  ]);

  // Trigger Restricted Area alert with cooldown + evidence snapshot
  const maybeEmitRestrictedAlert = useCallback(
    (
      personCount: number,
      detections: PersonBox[],
      sourceForSnapshot?: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | ImageBitmap,
      srcW = 0,
      srcH = 0
    ) => {
      if (!room.enabled || personCount <= 0) return;
      if (!isRestrictedScheduleActive(room)) return;

      const cooldownMs = Math.max(5, Number(room.alertCooldownSec) || 15) * 1000;
      const now = Date.now();
      if (now - lastAlertAtRef.current < cooldownMs) return;
      lastAlertAtRef.current = now;

      const maxConfidence =
        detections.length > 0 ? Math.max(...detections.map((d) => d.score)) : 0;
      const snapshotDataUrl = sourceForSnapshot
        ? captureSnapshotWithBoxes(sourceForSnapshot, srcW, srcH, detections, room.detectionZone)
        : undefined;

      onIntrusionAlert({
        room,
        personCount,
        maxConfidence,
        snapshotDataUrl,
      });
    },
    [room, onIntrusionAlert]
  );

  // Trigger Mandatory PPE / APD violation alert with 2-frame anti-flicker & cooldown
  const maybeEmitHelmetViolationAlert = useCallback(
    (
      missingDetections: PersonBox[],
      missingItems: PpeItemId[],
      sourceForSnapshot?: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | ImageBitmap,
      srcW = 0,
      srcH = 0,
      isStaticImage = false
    ) => {
      const reqPpe = getRoomRequiredPpe(room);
      const alertAllowed = room.ppeAlertEnabled ?? room.helmetAlertEnabled ?? true;
      if (!room.enabled || reqPpe.length === 0 || !alertAllowed) {
        helmetViolationStreakRef.current = 0;
        return;
      }
      if (missingDetections.length === 0 && missingItems.length === 0) {
        helmetViolationStreakRef.current = 0;
        return;
      }

      helmetViolationStreakRef.current += 1;
      const requiredFrames = isStaticImage ? 1 : 2;
      if (helmetViolationStreakRef.current < requiredFrames) return;

      const cooldownMs = Math.max(5, Number(room.alertCooldownSec) || 15) * 1000;
      const now = Date.now();
      if (now - lastHelmetAlertAtRef.current < cooldownMs) return;
      lastHelmetAlertAtRef.current = now;

      const maxConfidence = Math.max(...missingDetections.map((d) => d.score), 0);
      const snapshotDataUrl = sourceForSnapshot
        ? captureSnapshotWithBoxes(
            sourceForSnapshot,
            srcW,
            srcH,
            missingDetections,
            room.detectionZone,
            undefined,
            'helmet'
          )
        : undefined;

      onPpeViolationAlert({
        room,
        missingCount: Math.max(1, missingDetections.length),
        missingItems: missingItems.length > 0 ? missingItems : reqPpe,
        maxConfidence,
        snapshotDataUrl,
      });
    },
    [room, onPpeViolationAlert]
  );

  const lastFaceCheckAtRef = useRef<number>(0);
  const lastNewFaceAlertAtRef = useRef<number>(0);
  const lastFaceMatchesRef = useRef<FaceMatchResult[]>([]);

  const evaluateFacesForFrame = useCallback(
    async (
      detections: PersonBox[],
      srcW: number,
      srcH: number,
      sourceForSnapshot: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | ImageBitmap | null,
      rtspUrl?: string
    ): Promise<{ persons: PersonBox[]; matches: FaceMatchResult[] }> => {
      if (!room.faceRecognitionEnabled || detections.length === 0) {
        lastFaceMatchesRef.current = [];
        return { persons: detections, matches: [] };
      }

      const now = Date.now();
      // Reuse recent face matches between throttled 2s server checks so labels stay smooth
      if (now - lastFaceCheckAtRef.current < 2000 && lastFaceMatchesRef.current.length > 0) {
        const byId = new Map(lastFaceMatchesRef.current.map((m) => [m.personBoxId, m]));
        return {
          persons: detections.map((p) => (byId.has(p.id) ? { ...p, faceMatch: byId.get(p.id) } : p)),
          matches: lastFaceMatchesRef.current,
        };
      }

      lastFaceCheckAtRef.current = now;
      let imgB64: string | undefined;
      if (!rtspUrl && sourceForSnapshot) {
        imgB64 = encodeFrameToJpegBase64(sourceForSnapshot, srcW, srcH, false) || undefined;
      }

      const res = await recognizeFacesOnServerApi({
        rtspUrl,
        imageBase64: imgB64,
        persons: detections.map((p) => ({ id: p.id, bbox: p.bbox })),
        threshold: room.faceSimilarityThreshold,
        srcW,
        srcH,
      });

      if (!res.ok) {
        return { persons: detections, matches: lastFaceMatchesRef.current };
      }

      lastFaceMatchesRef.current = res.matches;
      const byId = new Map(res.matches.map((m) => [m.personBoxId, m]));
      const enriched = detections.map((p) =>
        byId.has(p.id) ? { ...p, faceMatch: byId.get(p.id) } : p
      );

      // Trigger New Face captured event when unknown face is detected (respecting cooldown)
      const unknownMatches = res.matches.filter((m) => !m.matched && m.faceCropDataUrl);
      if (unknownMatches.length > 0 && onNewFaceAlert && (room.faceAlertEnabled ?? true)) {
        const cooldownMs = Math.max(8, Number(room.faceAlertCooldownSec) || 20) * 1000;
        if (now - lastNewFaceAlertAtRef.current >= cooldownMs) {
          lastNewFaceAlertAtRef.current = now;
          const snapshotDataUrl = sourceForSnapshot
            ? captureSnapshotWithBoxes(sourceForSnapshot, srcW, srcH, enriched, room.detectionZone)
            : undefined;
          const maxConfidence = Math.max(...enriched.map((d) => d.score), 0);
          onNewFaceAlert({
            room,
            unknownCount: unknownMatches.length,
            maxConfidence,
            faceCropDataUrl: unknownMatches[0].faceCropDataUrl,
            snapshotDataUrl,
          });
        }
      }

      return { persons: enriched, matches: res.matches };
    },
    [room, onNewFaceAlert]
  );

  // Viewport-based IntersectionObserver so off-screen cameras throttle frame polling cleanly
  useEffect(() => {
    const el = cardRootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        isInViewRef.current = Boolean(entries[0]?.isIntersecting);
      },
      { threshold: 0.05 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // 1. WEBCAM SOURCE (stays active in background even when Live View is closed)
  useEffect(() => {
    if (!room.enabled || room.sourceType !== 'webcam') return;
    let active = true;
    let stream: MediaStream | null = null;

    onTelemetry(room.id, { status: 'connecting', statusMessage: 'Menghubungkan webcam...' });

    const startWebcam = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Browser tidak mendukung akses kamera.');
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: room.webcamDeviceId
            ? { deviceId: { exact: room.webcamDeviceId }, width: { ideal: 960 }, height: { ideal: 540 } }
            : { width: { ideal: 960 }, height: { ideal: 540 } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        onTelemetry(room.id, { status: 'live', statusMessage: 'Webcam aktif (AI Deteksi Orang)' });
      } catch (err) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : 'Izin webcam ditolak atau kamera tidak ditemukan.';
        onTelemetry(room.id, {
          status: 'error',
          statusMessage: msg,
          personCount: 0,
          detections: [],
        });
      }
    };

    startWebcam();

    return () => {
      active = false;
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };
  }, [room.id, room.enabled, room.sourceType, room.webcamDeviceId, onTelemetry]);

  // 2. PAUSED STATE
  useEffect(() => {
    if (room.enabled) return;
    onTelemetry(room.id, {
      status: 'paused',
      statusMessage: 'Kamera dijeda',
    });
  }, [room.id, room.enabled, onTelemetry]);

  // 3. POOLED RTSP BACKGROUND DETECTION + ON-DEMAND LIVE VIEW PAINTING
  // Uses short-lived `/api/rtsp/frame` fetches -> ZERO persistent HTTP connections (fixes 5+ camera lag!)
  useEffect(() => {
    if (!room.enabled || room.sourceType !== 'rtsp') return;
    const url = room.rtspUrl.trim();
    if (!url) {
      onTelemetry(room.id, {
        status: 'idle',
        statusMessage: 'URL RTSP belum dikonfigurasi.',
        personCount: 0,
        detections: [],
      });
      return;
    }
    if (!modelReady) return;

    let cancelled = false;
    let inFlight = false;
    let controller: AbortController | null = null;
    let lastAiAt = 0;
    let lastFrameSeq = 0;
    let nextOverrideDelayMs: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    // Deterministic per-camera startup stagger (250ms-1150ms) so multiple cameras never burst on initial load
    let idHash = 0;
    for (let i = 0; i < room.id.length; i++) {
      idHash = (idHash * 31 + room.id.charCodeAt(i)) >>> 0;
    }
    const initialStaggerMs = liveViewOpen ? 100 + (idHash % 250) : 400 + (idHash % 900);

    onTelemetry(room.id, {
      status: 'connecting',
      statusMessage: 'Menghubungkan ke RTSP Worker Pool...',
    });

    const paintBitmapToDisplay = (bitmap: ImageBitmap) => {
      if (!liveViewOpen || !isInViewRef.current || !rtspDisplayCanvasRef.current) return;
      const canvas = rtspDisplayCanvasRef.current;
      if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
      }
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
      }
    };

    const scheduleNextTick = () => {
      if (cancelled) return;
      if (nextOverrideDelayMs !== null) {
        const override = nextOverrideDelayMs;
        nextOverrideDelayMs = null;
        timerId = setTimeout(tick, override);
        return;
      }
      const visibleLive = liveViewOpen && isInViewRef.current;
      // When Live View is open AND visible in viewport -> smooth FPS; otherwise -> background AI interval only
      const nextDelayMs = visibleLive
        ? Math.max(350, Math.round(1000 / Math.min(3, room.rtspFps || 2)))
        : Math.max(1200, detectionIntervalMs);
      timerId = setTimeout(tick, nextDelayMs);
    };

    const tick = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      controller = new AbortController();

      try {
        const visibleLive = liveViewOpen && isInViewRef.current;
        const fps = room.rtspFps || 3;
        const width = visibleLive ? 640 : 512;
        const sinceParam = lastFrameSeq > 0 ? `&since=${lastFrameSeq}` : '';
        const endpoint = `/api/rtsp/frame?url=${encodeURIComponent(url)}&fps=${fps}&width=${width}${sinceParam}`;
        const resp = await scheduleRtspFrameFetch(endpoint, {
          priority: visibleLive ? 'high' : 'low',
          signal: controller.signal,
        });

        // 204 No Content: camera hasn't produced a newer frame since lastFrameSeq (0 bytes transferred!)
        if (resp.status === 204) {
          return;
        }

        // 202 Accepted: FFmpeg worker is handshaking in background (socket freed immediately, no 8.5s hang!)
        if (resp.status === 202) {
          onTelemetry(room.id, {
            status: 'connecting',
            statusMessage: 'Menghubungkan stream RTSP (handshake)...',
          });
          nextOverrideDelayMs = 1400;
          return;
        }

        // 503 Service Unavailable with server-side backoff: camera is offline, wait calmly without storming FFmpeg
        if (resp.status === 503) {
          const retrySec = Number(resp.headers.get('Retry-After') || 5);
          let errMsg = `Kamera tidak merespons (coba lagi ${retrySec} dtk)`;
          try {
            const data = await resp.json();
            if (data?.error) errMsg = data.error;
          } catch {
            // ignore
          }
          onTelemetry(room.id, {
            status: 'error',
            statusMessage: errMsg,
            personCount: 0,
            detections: [],
          });
          nextOverrideDelayMs = Math.max(3000, retrySec * 1000);
          return;
        }

        if (!resp.ok) {
          let errMsg = `HTTP ${resp.status}`;
          try {
            const data = await resp.json();
            if (data?.error) errMsg = data.error;
          } catch {
            // ignore
          }
          throw new Error(errMsg);
        }

        const seqHeader = Number(resp.headers.get('X-Frame-Seq') || 0);
        if (seqHeader > 0) lastFrameSeq = seqHeader;

        const blob = await resp.blob();
        if (cancelled) return;

        const bitmap = await createImageBitmap(blob);
        try {
          // Paint live canvas ONLY when the user explicitly opened Live View AND card is in viewport
          paintBitmapToDisplay(bitmap);

          const now = Date.now();
          if (now - lastAiAt >= detectionIntervalMs) {
            lastAiAt = now;
            const result = await detectPersonsOnly(bitmap, effectiveThreshold, effectiveModelBase);
            if (cancelled) return;

            const isArmedRestricted = isRestrictedScheduleActive(room);
            const requireMotion = Boolean(room.motionDetectionEnabled ?? true);
            const needsMotionCheck = isArmedRestricted && requireMotion;
            const motionRes = needsMotionCheck
              ? motionDetectorRef.current.detect(
                  bitmap,
                  bitmap.width,
                  bitmap.height,
                  room.motionSensitivity ?? 0.5,
                  room.detectionZone
                )
              : {
                  motionDetected: false,
                  motionPercent: 0,
                  boxes: [],
                  getBoxMotionPercent: () => 0,
                };

            const zonedAbove = filterPersonsByZone(
              result.persons,
              bitmap.width,
              bitmap.height,
              room.detectionZone
            );
            const zonedBelow = filterPersonsByZone(
              result.belowThresholdPersons,
              bitmap.width,
              bitmap.height,
              room.detectionZone
            );

            const stabilized = stabilizerRef.current.update(
              zonedAbove.inside,
              zonedBelow.inside,
              effectiveThreshold,
              stabilizationLevel
            );

            // Modular PPE / APD evaluation: Server ONNX YOLO (only when at least 1 person is detected!)
            const reqPpe = getRoomRequiredPpe(room);
            let finalDetections: PersonBox[] = stabilized.detections;
            let ppeBoxes: PpeDetectionBox[] = [];
            let ppeMissingSummary: Partial<Record<PpeItemId, number>> = {};
            let ppeViolationCount = 0;
            let ppeEngineMode: RoomTelemetry['ppeEngineMode'] = 'none';
            let helmetWearing = 0;
            let helmetMissing = 0;

            if (reqPpe.length > 0 && stabilized.detections.length > 0) {
              if (ppeModelLoaded) {
                const srvPpe = await detectPpeOnServerApi({
                  roomId: room.id,
                  rtspUrl: url,
                  requiredItems: reqPpe,
                  persons: stabilized.detections,
                  confidence: room.ppeConfidence ?? 0.4,
                  srcW: bitmap.width,
                  srcH: bitmap.height,
                });
                if (!cancelled && srvPpe.ok && srvPpe.persons) {
                  finalDetections = srvPpe.persons;
                  ppeBoxes = srvPpe.ppeBoxes || [];
                  ppeMissingSummary = srvPpe.missingSummary || {};
                  ppeViolationCount = srvPpe.totalViolations || 0;
                  ppeEngineMode = 'onnx-yolo';
                  helmetWearing = finalDetections.filter((p) => p.helmetStatus === 'wearing').length;
                  helmetMissing = finalDetections.filter((p) => p.helmetStatus === 'missing').length;
                }
              } else if (reqPpe.includes('helmet')) {
                const helmetRes = evaluateHelmetsForPersons(
                  bitmap,
                  bitmap.width,
                  bitmap.height,
                  stabilized.detections,
                  room.helmetSensitivity ?? 0.5
                );
                finalDetections = helmetRes.persons.map((p) => ({
                  ...p,
                  ppeWearing: p.helmetStatus === 'wearing' ? (['helmet'] as PpeItemId[]) : [],
                  ppeMissing: p.helmetStatus === 'missing' ? (['helmet'] as PpeItemId[]) : [],
                }));
                helmetWearing = helmetRes.wearingCount;
                helmetMissing = helmetRes.missingCount;
                ppeViolationCount = helmetRes.missingCount;
                if (helmetRes.missingCount > 0) ppeMissingSummary = { helmet: helmetRes.missingCount };
                ppeEngineMode = 'fallback-color';
              }
            }

            // Face Recognition check (RTSP zero-upload fast path)
            let faceMatches: FaceMatchResult[] = [];
            if (room.faceRecognitionEnabled && finalDetections.length > 0) {
              const faceRes = await evaluateFacesForFrame(
                finalDetections,
                bitmap.width,
                bitmap.height,
                bitmap,
                url
              );
              if (!cancelled) {
                finalDetections = faceRes.persons;
                faceMatches = faceRes.matches;
              }
            }

            // Restricted Area logic: when motion is ON -> strictly requires BOTH human similarity AND movement!
            const minBoxMotionPct = Math.max(
              2.0,
              Number((7.5 - (room.motionSensitivity ?? 0.5) * 5.5).toFixed(1))
            );
            const qualifiedIntruders = isArmedRestricted
              ? requireMotion
                ? finalDetections.filter(
                    (p) => motionRes.getBoxMotionPercent(p.bbox) >= minBoxMotionPct
                  )
                : finalDetections
              : [];

            const avgConf =
              finalDetections.length > 0
                ? finalDetections.reduce((acc, p) => acc + p.score, 0) /
                  finalDetections.length
                : 0;

            onTelemetry(room.id, {
              personCount: stabilized.stableCount,
              rawPersonCount: stabilized.rawCount,
              outsideZoneCount: zonedAbove.outside.length,
              outsideZoneDetections: zonedAbove.outside,
              ignoredNonPersonCount: result.ignoredNonPersonCount,
              detections: finalDetections,
              faceMatches,
              belowThresholdDetections: stabilized.belowThresholdDetections,
              motionDetected: needsMotionCheck ? motionRes.motionDetected : false,
              motionPercent: needsMotionCheck ? motionRes.motionPercent : 0,
              motionBoxes: needsMotionCheck ? motionRes.boxes : [],
              restrictedMovingCount: qualifiedIntruders.length,
              helmetWearingCount: helmetWearing,
              helmetMissingCount: helmetMissing,
              ppeBoxes,
              ppeViolationCount,
              ppeMissingSummary,
              ppeEngineMode,
              effectiveThreshold,
              sourceWidth: bitmap.width,
              sourceHeight: bitmap.height,
              avgConfidence: avgConf,
              status: 'live',
              statusMessage: `${liveViewOpen ? 'Live View' : 'Deteksi Latar'} (${result.inferenceMs} ms) · Ambang ≥${Math.round(effectiveThreshold * 100)}%`,
              lastUpdated: Date.now(),
            });

            if (qualifiedIntruders.length > 0) {
              maybeEmitRestrictedAlert(
                qualifiedIntruders.length,
                qualifiedIntruders,
                bitmap,
                bitmap.width,
                bitmap.height
              );
            }

            if (reqPpe.length > 0) {
              const violators = finalDetections.filter(
                (p) => (p.ppeMissing && p.ppeMissing.length > 0) || p.helmetStatus === 'missing'
              );
              const missingKeys = Object.keys(ppeMissingSummary) as PpeItemId[];
              maybeEmitHelmetViolationAlert(
                violators,
                missingKeys,
                bitmap,
                bitmap.width,
                bitmap.height,
                false
              );
            }
          }
        } finally {
          bitmap.close();
        }
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Gagal memuat frame RTSP. Pastikan RTSP Bridge aktif.';
        onTelemetry(room.id, {
          status: 'error',
          statusMessage: msg,
          personCount: 0,
          detections: [],
        });
      } finally {
        inFlight = false;
        scheduleNextTick();
      }
    };

    // Staggered sequential timer (never overlaps with itself, adapts smoothly to viewport visibility)
    timerId = setTimeout(tick, initialStaggerMs);

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
      controller?.abort();
    };
  }, [
    room.id,
    room.enabled,
    room.sourceType,
    room.rtspUrl,
    room.rtspFps,
    rtspNonce,
    modelReady,
    liveViewOpen,
    detectionIntervalMs,
    effectiveThreshold,
    effectiveModelBase,
    stabilizationLevel,
    room.detectionZone,
    room.isRestrictedArea,
    room.restrictedSchedule,
    room.restrictedStartTime,
    room.restrictedEndTime,
    room.motionDetectionEnabled,
    room.motionSensitivity,
    room.helmetRequired,
    room.helmetAlertEnabled,
    room.helmetSensitivity,
    room.ppeRequiredItems,
    room.ppeAlertEnabled,
    room.ppeConfidence,
    ppeModelLoaded,
    onTelemetry,
    maybeEmitRestrictedAlert,
    maybeEmitHelmetViolationAlert,
  ]);

  // 4. WEBCAM & UPLOADED VIDEO/IMAGE DETECTION LOOP
  const runMediaDetection = useCallback(async () => {
    if (!room.enabled || !modelReady) return;
    if (room.sourceType !== 'webcam' && room.sourceType !== 'upload') return;

    let inputEl: HTMLVideoElement | HTMLImageElement | null = null;
    let srcW = 0;
    let srcH = 0;

    if (room.sourceType === 'webcam' || (room.sourceType === 'upload' && uploadKind === 'video')) {
      const vid = videoRef.current;
      if (!vid || vid.readyState < 2 || vid.videoWidth === 0) return;
      inputEl = vid;
      srcW = vid.videoWidth;
      srcH = vid.videoHeight;
    } else if (room.sourceType === 'upload' && uploadKind === 'image') {
      const img = uploadImgRef.current;
      if (!img || !img.complete || img.naturalWidth === 0) return;
      inputEl = img;
      srcW = img.naturalWidth;
      srcH = img.naturalHeight;
    }

    if (!inputEl) return;

    try {
      const result = await detectPersonsOnly(inputEl, effectiveThreshold, effectiveModelBase);
      const isStaticImage = room.sourceType === 'upload' && uploadKind === 'image';
      const isArmedRestricted = isRestrictedScheduleActive(room);
      const requireMotion = Boolean(room.motionDetectionEnabled ?? true);
      const needsMotionCheck = !isStaticImage && isArmedRestricted && requireMotion;
      const motionRes = needsMotionCheck
        ? motionDetectorRef.current.detect(
            inputEl,
            srcW,
            srcH,
            room.motionSensitivity ?? 0.5,
            room.detectionZone
          )
        : {
            motionDetected: false,
            motionPercent: 0,
            boxes: [],
            getBoxMotionPercent: () => 0,
          };
      const zonedAbove = filterPersonsByZone(result.persons, srcW, srcH, room.detectionZone);
      const zonedBelow = filterPersonsByZone(
        result.belowThresholdPersons,
        srcW,
        srcH,
        room.detectionZone
      );
      const stabilized = isStaticImage
        ? {
            stableCount: zonedAbove.inside.length,
            rawCount: zonedAbove.inside.length,
            detections: zonedAbove.inside,
            belowThresholdDetections: zonedBelow.inside,
          }
        : stabilizerRef.current.update(
            zonedAbove.inside,
            zonedBelow.inside,
            effectiveThreshold,
            stabilizationLevel
          );

      // Modular PPE / APD evaluation for Webcam & Upload Video/Image
      const reqPpe = getRoomRequiredPpe(room);
      let finalDetections: PersonBox[] = stabilized.detections;
      let ppeBoxes: PpeDetectionBox[] = [];
      let ppeMissingSummary: Partial<Record<PpeItemId, number>> = {};
      let ppeViolationCount = 0;
      let ppeEngineMode: RoomTelemetry['ppeEngineMode'] = 'none';
      let helmetWearing = 0;
      let helmetMissing = 0;

      if (reqPpe.length > 0 && stabilized.detections.length > 0) {
        if (ppeModelLoaded) {
          const imgB64 = encodeFrameToJpegBase64(
            inputEl,
            srcW,
            srcH,
            reqPpe.includes('glasses')
          );
          if (imgB64) {
            const srvPpe = await detectPpeOnServerApi({
              roomId: room.id,
              imageBase64: imgB64,
              requiredItems: reqPpe,
              persons: stabilized.detections,
              confidence: room.ppeConfidence ?? 0.4,
              srcW,
              srcH,
            });
            if (srvPpe.ok && srvPpe.persons) {
              finalDetections = srvPpe.persons;
              ppeBoxes = srvPpe.ppeBoxes || [];
              ppeMissingSummary = srvPpe.missingSummary || {};
              ppeViolationCount = srvPpe.totalViolations || 0;
              ppeEngineMode = 'onnx-yolo';
              helmetWearing = finalDetections.filter((p) => p.helmetStatus === 'wearing').length;
              helmetMissing = finalDetections.filter((p) => p.helmetStatus === 'missing').length;
            }
          }
        } else if (reqPpe.includes('helmet')) {
          const helmetRes = evaluateHelmetsForPersons(
            inputEl,
            srcW,
            srcH,
            stabilized.detections,
            room.helmetSensitivity ?? 0.5
          );
          finalDetections = helmetRes.persons.map((p) => ({
            ...p,
            ppeWearing: p.helmetStatus === 'wearing' ? (['helmet'] as PpeItemId[]) : [],
            ppeMissing: p.helmetStatus === 'missing' ? (['helmet'] as PpeItemId[]) : [],
          }));
          helmetWearing = helmetRes.wearingCount;
          helmetMissing = helmetRes.missingCount;
          ppeViolationCount = helmetRes.missingCount;
          if (helmetRes.missingCount > 0) ppeMissingSummary = { helmet: helmetRes.missingCount };
          ppeEngineMode = 'fallback-color';
        }
      }

      // Face Recognition check (Webcam / Upload)
      if (room.faceRecognitionEnabled && finalDetections.length > 0) {
        const faceRes = await evaluateFacesForFrame(finalDetections, srcW, srcH, inputEl);
        finalDetections = faceRes.persons;
      }

      // Restricted Area logic: when motion is ON -> strictly requires BOTH human similarity AND movement!
      const minBoxMotionPct = Math.max(
        2.0,
        Number((7.5 - (room.motionSensitivity ?? 0.5) * 5.5).toFixed(1))
      );
      const qualifiedIntruders = isArmedRestricted
        ? requireMotion
          ? isStaticImage
            ? []
            : finalDetections.filter(
                (p) => motionRes.getBoxMotionPercent(p.bbox) >= minBoxMotionPct
              )
          : finalDetections
        : [];

      const avgConf =
        finalDetections.length > 0
          ? finalDetections.reduce((acc, p) => acc + p.score, 0) /
            finalDetections.length
          : 0;

      onTelemetry(room.id, {
        personCount: stabilized.stableCount,
        rawPersonCount: stabilized.rawCount,
        outsideZoneCount: zonedAbove.outside.length,
        outsideZoneDetections: zonedAbove.outside,
        ignoredNonPersonCount: result.ignoredNonPersonCount,
        detections: finalDetections,
        belowThresholdDetections: stabilized.belowThresholdDetections,
        motionDetected: needsMotionCheck ? motionRes.motionDetected : false,
        motionPercent: needsMotionCheck ? motionRes.motionPercent : 0,
        motionBoxes: needsMotionCheck ? motionRes.boxes : [],
        restrictedMovingCount: qualifiedIntruders.length,
        helmetWearingCount: helmetWearing,
        helmetMissingCount: helmetMissing,
        ppeBoxes,
        ppeViolationCount,
        ppeMissingSummary,
        ppeEngineMode,
        effectiveThreshold,
        sourceWidth: srcW,
        sourceHeight: srcH,
        avgConfidence: avgConf,
        status: 'live',
        statusMessage: `AI aktif (${result.inferenceMs} ms) · Ambang ≥${Math.round(effectiveThreshold * 100)}%`,
        lastUpdated: Date.now(),
      });

      if (qualifiedIntruders.length > 0) {
        maybeEmitRestrictedAlert(
          qualifiedIntruders.length,
          qualifiedIntruders,
          inputEl,
          srcW,
          srcH
        );
      }

      if (reqPpe.length > 0) {
        const violators = finalDetections.filter(
          (p) => (p.ppeMissing && p.ppeMissing.length > 0) || p.helmetStatus === 'missing'
        );
        const missingKeys = Object.keys(ppeMissingSummary) as PpeItemId[];
        maybeEmitHelmetViolationAlert(violators, missingKeys, inputEl, srcW, srcH, isStaticImage);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menjalankan deteksi AI';
      onTelemetry(room.id, { status: 'error', statusMessage: msg });
    }
  }, [
    room.id,
    room.enabled,
    room.sourceType,
    modelReady,
    uploadKind,
    effectiveThreshold,
    effectiveModelBase,
    stabilizationLevel,
    room.detectionZone,
    room.isRestrictedArea,
    room.restrictedSchedule,
    room.restrictedStartTime,
    room.restrictedEndTime,
    room.motionDetectionEnabled,
    room.motionSensitivity,
    room.helmetRequired,
    room.helmetAlertEnabled,
    room.helmetSensitivity,
    room.ppeRequiredItems,
    room.ppeAlertEnabled,
    room.ppeConfidence,
    ppeModelLoaded,
    onTelemetry,
    maybeEmitRestrictedAlert,
    maybeEmitHelmetViolationAlert,
  ]);

  useEffect(() => {
    if (!room.enabled || !modelReady) return;
    if (room.sourceType !== 'webcam' && room.sourceType !== 'upload') return;

    if (room.sourceType === 'upload' && uploadKind === 'image') {
      const timer = setTimeout(() => {
        runMediaDetection();
      }, 120);
      return () => clearTimeout(timer);
    }

    if (room.sourceType === 'upload' && !uploadKind) {
      onTelemetry(room.id, {
        status: 'idle',
        statusMessage: 'Pilih file video/foto untuk mulai deteksi orang',
        personCount: 0,
        detections: [],
      });
      return;
    }

    let cancelled = false;
    let inFlight = false;

    const tick = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      await runMediaDetection();
      inFlight = false;
    };

    const interval = setInterval(tick, detectionIntervalMs);
    tick();

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [
    room.id,
    room.enabled,
    room.sourceType,
    modelReady,
    uploadKind,
    uploadUrl,
    detectionIntervalMs,
    runMediaDetection,
    onTelemetry,
  ]);

  // 5. DEMO SIMULATION MODE (Runs lightweight headless ticks when Live View is closed; full canvas when open)
  useEffect(() => {
    if (!room.enabled || room.sourceType !== 'demo') return;

    const W = 640;
    const H = 360;
    const seed = room.demoSeed || 1;
    const maxDemoPeople = room.isRestrictedArea ? 2 : Math.min(Math.max(3, room.capacity + 1), 10);
    const palette = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#60a5fa'];
    const scoreSpread = [0.94, 0.87, 0.78, 0.66, 0.57, 0.46, 0.37, 0.28, 0.82, 0.61];

    const staticObjects: DemoStaticObj[] = [
      { label: 'meja', x: 95, y: 175, w: 120, h: 52 },
      { label: 'kursi', x: 112, y: 152, w: 32, h: 24 },
      { label: 'laptop', x: 148, y: 185, w: 30, h: 18 },
      { label: 'kursi', x: 430, y: 205, w: 36, h: 28 },
      { label: 'monitor', x: 485, y: 130, w: 58, h: 38 },
    ];

    const people: DemoPerson[] = Array.from({ length: maxDemoPeople }, (_, i) => {
      const pseudo = Math.sin((seed * 19 + i * 37) * 1.7);
      // Restricted area demo starts empty and occasionally gets an intruder so alerts can be tested
      const startPresent = room.isRestrictedArea
        ? false
        : i < Math.max(2, Math.min(maxDemoPeople - 1, ((seed + i) % 5) + 2));
      return {
        id: i + 1,
        x: 70 + ((i * 83 + seed * 41) % (W - 160)),
        y: 125 + ((i * 47 + seed * 29) % (H - 220)),
        vx: (pseudo >= 0 ? 1 : -1) * (0.45 + (i % 3) * 0.28),
        vy: (i % 2 === 0 ? 1 : -1) * (0.22 + (i % 2) * 0.16),
        w: 44,
        h: 98,
        score: scoreSpread[(i + seed) % scoreSpread.length],
        present: startPresent,
        toggleAt:
          Date.now() +
          (room.isRestrictedArea ? 7000 + i * 9000 : 4500 + ((i * 2300 + seed * 1700) % 11000)),
        shirtColor: palette[(i + seed) % palette.length],
        hasHelmet: (i + seed) % 3 !== 0,
        helmetColorHex:
          (i + seed) % 3 === 1 ? '#facc15' : (i + seed) % 2 === 0 ? '#f8fafc' : '#38bdf8',
        helmetColorName:
          (i + seed) % 3 === 1 ? 'Kuning' : (i + seed) % 2 === 0 ? 'Putih' : 'Biru',
      };
    });

    const stepSimulation = (wallNow: number, nowPerf: number, drawCanvas: HTMLCanvasElement | null) => {
      const ctx = drawCanvas?.getContext('2d') ?? null;
      if (drawCanvas && ctx) {
        if (drawCanvas.width !== W || drawCanvas.height !== H) {
          drawCanvas.width = W;
          drawCanvas.height = H;
        }
        const bg = ctx.createLinearGradient(0, 0, 0, H);
        bg.addColorStop(0, '#0f172a');
        bg.addColorStop(0.38, '#131f36');
        bg.addColorStop(0.39, '#0c1424');
        bg.addColorStop(1, '#09101d');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, W, H);

        ctx.strokeStyle = room.isRestrictedArea
          ? 'rgba(244, 63, 94, 0.14)'
          : 'rgba(56, 189, 248, 0.08)';
        ctx.lineWidth = 1;
        for (let gx = 0; gx < W; gx += 48) {
          ctx.beginPath();
          ctx.moveTo(gx, 140);
          ctx.lineTo(gx + (gx - W / 2) * 0.35, H);
          ctx.stroke();
        }
        for (let gy = 140; gy < H; gy += 36) {
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.lineTo(W, gy);
          ctx.stroke();
        }

        for (const obj of staticObjects) {
          ctx.fillStyle = 'rgba(51, 65, 85, 0.55)';
          ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(obj.x, obj.y, obj.w, obj.h, 6);
          ctx.fill();
          ctx.stroke();

          if (showBoxes) {
            ctx.save();
            ctx.setLineDash([4, 3]);
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
            ctx.strokeRect(obj.x - 2, obj.y - 2, obj.w + 4, obj.h + 4);
            ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
            ctx.font = '10px Inter, sans-serif';
            ctx.fillText(`${obj.label} (diabaikan)`, obj.x, obj.y - 5);
            ctx.restore();
          }
        }
      }

      const activeBoxes: PersonBox[] = [];
      const belowBoxes: PersonBox[] = [];

      for (const p of people) {
        if (wallNow > p.toggleAt) {
          p.present = !p.present;
          p.toggleAt =
            wallNow +
            (room.isRestrictedArea
              ? p.present
                ? 5500
                : 14000 + Math.random() * 10000
              : 5500 + Math.random() * 9000);
        }
        if (!p.present) continue;

        p.x += p.vx;
        p.y += p.vy;
        if (p.x < 30 || p.x + p.w > W - 30) p.vx *= -1;
        if (p.y < 105 || p.y + p.h > H - 22) p.vy *= -1;

        const bob = Math.sin(nowPerf / 260 + p.id) * 2.2;
        if (ctx) {
          const cx = p.x + p.w / 2;
          const headY = p.y + 15 + bob;

          ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
          ctx.beginPath();
          ctx.ellipse(cx, p.y + p.h - 2, 16, 5, 0, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 5;
          ctx.lineCap = 'round';
          const stride = Math.sin(nowPerf / 180 + p.id) * 5;
          ctx.beginPath();
          ctx.moveTo(cx - 5, p.y + 62 + bob);
          ctx.lineTo(cx - 6 - stride, p.y + p.h - 5);
          ctx.moveTo(cx + 5, p.y + 62 + bob);
          ctx.lineTo(cx + 6 + stride, p.y + p.h - 5);
          ctx.stroke();

          ctx.fillStyle = p.shirtColor;
          ctx.beginPath();
          ctx.roundRect(cx - 12, p.y + 28 + bob, 24, 38, 8);
          ctx.fill();

          const demoReqPpe = getRoomRequiredPpe(room);
          // Draw safety hard-hat, goggles, hi-vis vest, mask in Demo mode when selected
          if (demoReqPpe.includes('vest') && p.hasHelmet) {
            ctx.fillStyle = '#a3e635';
            ctx.fillRect(cx - 12, p.y + 30 + bob, 24, 34);
            ctx.fillStyle = '#e2e8f0';
            ctx.fillRect(cx - 12, p.y + 42 + bob, 24, 4);
            ctx.fillRect(cx - 12, p.y + 52 + bob, 24, 4);
          }

          ctx.fillStyle = '#e2e8f0';
          ctx.beginPath();
          ctx.arc(cx, headY, 10, 0, Math.PI * 2);
          ctx.fill();

          if (demoReqPpe.includes('glasses') && p.hasHelmet) {
            ctx.fillStyle = '#38bdf8';
            ctx.fillRect(cx - 8, headY - 2, 16, 4.5);
          }
          if (demoReqPpe.includes('mask') && p.hasHelmet) {
            ctx.fillStyle = '#f8fafc';
            ctx.fillRect(cx - 6, headY + 3, 12, 5);
          }
          if (demoReqPpe.includes('helmet') && p.hasHelmet) {
            ctx.fillStyle = p.helmetColorHex || '#facc15';
            ctx.beginPath();
            ctx.arc(cx, headY - 2, 11.5, Math.PI, 0);
            ctx.closePath();
            ctx.fill();
            ctx.fillRect(cx - 14, headY - 3, 28, 3.5);
          }
        }

        const demoReqPpeForBox = getRoomRequiredPpe(room);
        if (p.score >= effectiveThreshold) {
          activeBoxes.push({
            id: activeBoxes.length + 1,
            bbox: [p.x - 4, p.y + bob, p.w + 8, p.h + 4],
            score: p.score,
            ...(demoReqPpeForBox.length > 0
              ? {
                  ppeWearing: p.hasHelmet ? demoReqPpeForBox : [],
                  ppeMissing: p.hasHelmet ? [] : demoReqPpeForBox,
                  ...(demoReqPpeForBox.includes('helmet')
                    ? {
                        helmetStatus: p.hasHelmet ? 'wearing' : 'missing',
                        helmetColor: p.hasHelmet ? p.helmetColorName || 'Kuning' : undefined,
                        helmetScore: p.hasHelmet ? 0.92 : 0.08,
                      }
                    : {}),
                }
              : {}),
          });
        } else {
          belowBoxes.push({
            id: belowBoxes.length + 1,
            bbox: [p.x - 4, p.y + bob, p.w + 8, p.h + 4],
            score: p.score,
          });
        }
      }

      if (ctx) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.fillRect(10, 10, 225, 22);
        ctx.fillStyle = room.isRestrictedArea ? '#fda4af' : '#94a3b8';
        ctx.font = '600 11px ui-monospace, monospace';
        ctx.fillText(
          `${room.isRestrictedArea ? 'RESTRICTED' : 'SIM-CAM'} · ${new Date().toLocaleTimeString('id-ID')}`,
          18,
          25
        );
      }

      return { activeBoxes, belowBoxes };
    };

    const reportDemo = (activeBoxes: PersonBox[], belowBoxes: PersonBox[], wallNow: number) => {
      const zonedAbove = filterPersonsByZone(activeBoxes, W, H, room.detectionZone);
      const zonedBelow = filterPersonsByZone(belowBoxes, W, H, room.detectionZone);
      const avgConf =
        zonedAbove.inside.length > 0
          ? zonedAbove.inside.reduce((a, b) => a + b.score, 0) / zonedAbove.inside.length
          : 0;

      const isArmedRestricted = isRestrictedScheduleActive(room);
      const requireMotion = Boolean(room.motionDetectionEnabled ?? true);
      // Motion detection runs ONLY on Restricted Area cameras
      const demoMotionBoxes: MotionBox[] =
        isArmedRestricted && requireMotion
          ? zonedAbove.inside.map((p, idx) => ({
              id: idx + 1,
              bbox: p.bbox,
              intensity: 0.72,
            }))
          : [];
      const demoMotionDetected = demoMotionBoxes.length > 0;
      const demoMotionPercent = demoMotionDetected
        ? Number(Math.min(45, demoMotionBoxes.length * 4.8).toFixed(1))
        : 0;

      const demoReqPpe = getRoomRequiredPpe(room);
      const demoHelmetWearing = demoReqPpe.length > 0
        ? zonedAbove.inside.filter((p) => (p.ppeMissing?.length ?? 0) === 0).length
        : 0;
      const demoHelmetMissingList = demoReqPpe.length > 0
        ? zonedAbove.inside.filter((p) => (p.ppeMissing?.length ?? 0) > 0)
        : [];
      const demoMissingSummary: Partial<Record<PpeItemId, number>> = {};
      for (const viol of demoHelmetMissingList) {
        for (const it of viol.ppeMissing ?? []) {
          demoMissingSummary[it] = (demoMissingSummary[it] || 0) + 1;
        }
      }

      onTelemetry(room.id, {
        personCount: zonedAbove.inside.length,
        rawPersonCount: zonedAbove.inside.length,
        outsideZoneCount: zonedAbove.outside.length,
        outsideZoneDetections: zonedAbove.outside,
        ignoredNonPersonCount: staticObjects.length,
        detections: zonedAbove.inside,
        belowThresholdDetections: zonedBelow.inside,
        motionDetected: demoMotionDetected,
        motionPercent: demoMotionPercent,
        motionBoxes: demoMotionBoxes,
        restrictedMovingCount: isArmedRestricted ? zonedAbove.inside.length : 0,
        helmetWearingCount: demoHelmetWearing,
        helmetMissingCount: demoHelmetMissingList.length,
        ppeBoxes: [],
        ppeViolationCount: demoHelmetMissingList.length,
        ppeMissingSummary: demoMissingSummary,
        ppeEngineMode: demoReqPpe.length > 0 ? 'demo' : 'none',
        effectiveThreshold,
        sourceWidth: W,
        sourceHeight: H,
        avgConfidence: avgConf,
        status: 'live',
        statusMessage: `Simulasi (${liveViewOpen ? 'Live View' : 'Deteksi Latar'}) · Ambang ≥${Math.round(effectiveThreshold * 100)}%`,
        lastUpdated: wallNow,
      });

      if (zonedAbove.inside.length > 0 && isArmedRestricted) {
        let snapCanvas = demoCanvasRef.current;
        if (!liveViewOpen) {
          snapCanvas = document.createElement('canvas');
          stepSimulation(wallNow, performance.now(), snapCanvas);
        }
        maybeEmitRestrictedAlert(
          zonedAbove.inside.length,
          zonedAbove.inside,
          snapCanvas ?? undefined,
          W,
          H
        );
      }

      if (demoReqPpe.length > 0) {
        let snapCanvas = demoCanvasRef.current;
        if (!liveViewOpen && demoHelmetMissingList.length > 0) {
          snapCanvas = document.createElement('canvas');
          stepSimulation(wallNow, performance.now(), snapCanvas);
        }
        maybeEmitHelmetViolationAlert(
          demoHelmetMissingList,
          Object.keys(demoMissingSummary) as PpeItemId[],
          snapCanvas ?? undefined,
          W,
          H,
          false
        );
      }
    };

    if (!liveViewOpen) {
      // Lightweight headless interval when Live View is closed (0 GPU canvas rendering!)
      const tickHeadless = () => {
        const wallNow = Date.now();
        const { activeBoxes, belowBoxes } = stepSimulation(wallNow, performance.now(), null);
        reportDemo(activeBoxes, belowBoxes, wallNow);
      };
      tickHeadless();
      const timer = setInterval(tickHeadless, Math.max(500, detectionIntervalMs));
      return () => clearInterval(timer);
    }

    let rafId = 0;
    let lastReport = 0;
    const render = (nowPerf: number) => {
      const wallNow = Date.now();
      const { activeBoxes, belowBoxes } = stepSimulation(wallNow, nowPerf, demoCanvasRef.current);
      if (wallNow - lastReport >= Math.max(300, detectionIntervalMs)) {
        lastReport = wallNow;
        reportDemo(activeBoxes, belowBoxes, wallNow);
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [
    room,
    liveViewOpen,
    effectiveThreshold,
    detectionIntervalMs,
    showBoxes,
    onTelemetry,
    maybeEmitRestrictedAlert,
    maybeEmitHelmetViolationAlert,
  ]);

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (uploadUrl) URL.revokeObjectURL(uploadUrl);
    const nextUrl = URL.createObjectURL(file);
    const isVideo = file.type.startsWith('video/');
    setUploadUrl(nextUrl);
    setUploadKind(isVideo ? 'video' : 'image');
    setUploadName(file.name);
    onTelemetry(room.id, {
      status: 'connecting',
      statusMessage: `Memuat ${file.name}...`,
    });
  };

  const sourceLabel = {
    rtsp: 'RTSP CCTV',
    webcam: 'WEBCAM',
    upload: 'VIDEO/FOTO',
    demo: 'DEMO',
  }[room.sourceType];

  const handleOpenZoneEditor = () => {
    setZoneMenuOpen(false);
    if (!liveViewOpen) {
      onToggleLiveView(room.id);
    }
    if (!zoneEnabled) {
      onUpdateZone(room.id, {
        enabled: true,
        points: activeZone.points.length >= 3 ? activeZone.points : DEFAULT_ZONE_POINTS,
      });
    }
    setEditingZone(true);
  };

  const handleDisableZone = () => {
    setZoneMenuOpen(false);
    setEditingZone(false);
    onUpdateZone(room.id, {
      ...activeZone,
      enabled: false,
    });
  };

  const handleEnableZone = () => {
    setZoneMenuOpen(false);
    onUpdateZone(room.id, {
      enabled: true,
      points: activeZone.points.length >= 3 ? activeZone.points : DEFAULT_ZONE_POINTS,
    });
  };

  const handleZoneButtonClick = () => {
    if (editingZone) {
      setEditingZone(false);
      return;
    }
    setZoneMenuOpen((prev) => !prev);
  };

  const handleApplyZonePreset = (presetId: ZonePresetId) => {
    onUpdateZone(room.id, {
      enabled: true,
      points: ZONE_PRESETS[presetId].points.map((p) => ({ ...p })),
    });
  };

  return (
    <div
      ref={cardRootRef}
      draggable={!editingZone && !videoWallMode && !isSingleFullscreen}
      onDragStart={(e) => {
        if (editingZone || videoWallMode || isSingleFullscreen) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', room.id);
        onDragStartCard?.(room.id);
      }}
      onDragOver={(e) => {
        if (editingZone || videoWallMode || isSingleFullscreen) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        onDragOverCard?.(room.id);
      }}
      onDrop={(e) => {
        if (editingZone || videoWallMode || isSingleFullscreen) return;
        e.preventDefault();
        onDropCard?.(room.id);
      }}
      onDragEnd={() => onDragEndCard?.()}
      className={`group flex flex-col bg-surface-900/95 border transition ${
        videoWallMode
          ? 'h-full w-full rounded-none overflow-hidden'
          : 'relative rounded-2xl hover:z-30 focus-within:z-30'
      } ${
        isDragging ? 'opacity-50 scale-[0.98]' : ''
      } ${
        isDropTarget
          ? 'border-cyan-400 ring-2 ring-cyan-400/60 shadow-lg shadow-cyan-950/40'
          : isIntrusionActive
          ? 'border-rose-500 ring-2 ring-rose-500/40 shadow-lg shadow-rose-950/50'
          : isHelmetViolationActive
          ? 'border-amber-500 ring-2 ring-amber-500/45 shadow-lg shadow-amber-950/50'
          : isMotionActive
          ? 'border-orange-500 ring-2 ring-orange-500/35 shadow-lg shadow-orange-950/40'
          : occ.level === 'full'
          ? 'border-rose-500/60 shadow-lg shadow-rose-950/30'
          : 'border-slate-800 hover:border-slate-700'
      }`}
    >
      {/* Card Header (hidden in All-Cameras Video Wall mode so feeds fill 100% of screen) */}
      {!videoWallMode && (
      <div
        className={`${
          compactHeader ? 'px-2.5 py-2' : 'px-3.5 py-2.5'
        } flex items-center justify-between gap-2 border-b border-slate-800/80`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <CompactTip label="Seret (drag & drop) untuk pindahkan posisi jendela" align="left">
            <div className="p-0.5 rounded text-slate-600 hover:text-slate-300 cursor-grab active:cursor-grabbing shrink-0">
              <GripVertical className="w-4 h-4" />
            </div>
          </CompactTip>
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              !room.enabled
                ? 'bg-slate-500'
                : isIntrusionActive
                ? 'bg-rose-500 animate-ping'
                : telemetry?.status === 'live'
                ? 'bg-emerald-400 animate-pulse'
                : telemetry?.status === 'error'
                ? 'bg-rose-500'
                : 'bg-amber-400'
            }`}
          />
          <h3
            title={`${room.name} · ${room.floor} · ${sourceLabel} · Ambang ≥${Math.round(effectiveThreshold * 100)}%${
              room.isRestrictedArea ? ' · Restricted Area' : ''
            }`}
            className={`${compactHeader ? 'text-xs' : 'text-sm'} font-semibold text-white truncate`}
          >
            {room.name}
          </h3>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div ref={ppeMenuRef} className="relative inline-flex">
            <CompactTip
              label={
                ppeActive
                  ? `Wajib APD Aktif (${requiredPpe.map((i) => PPE_ITEM_META[i].shortLabel).join(', ')}) — klik untuk pilih/disable`
                  : 'Pilih Wajib APD / K3 (Helm, Kacamata, Rompi, Masker, Sarung Tangan)'
              }
            >
              <button
                type="button"
                onClick={() => {
                  setZoneMenuOpen(false);
                  setPpeMenuOpen((v) => !v);
                }}
                className={`${
                  compactHeader ? 'p-1.5' : 'px-2 py-1'
                } rounded-lg text-[11px] font-medium flex items-center gap-1 border transition ${
                  isHelmetViolationActive
                    ? 'bg-amber-500/25 text-amber-200 border-amber-400/70 animate-pulse'
                    : ppeActive
                    ? 'bg-amber-500/15 text-amber-200 border-amber-500/40 hover:bg-amber-500/25'
                    : 'bg-slate-800/90 text-slate-400 border-slate-700 hover:text-white hover:bg-slate-700'
                }`}
              >
                <HardHat className="w-3.5 h-3.5" />
                {!compactHeader && (
                  <>
                    <span>{ppeActive ? `APD (${requiredPpe.length})` : 'APD'}</span>
                    <ChevronDown className="w-3 h-3 opacity-75" />
                  </>
                )}
              </button>
            </CompactTip>

            {ppeMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-1.5 w-56 rounded-xl bg-surface-950 border border-slate-700 shadow-2xl z-40 overflow-hidden text-xs"
              >
                <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-200">Wajib APD Area Ini</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold border ${
                      ppeModelLoaded
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {ppeModelLoaded ? 'ONNX AI' : 'Fallback'}
                  </span>
                </div>

                <div className="p-1.5 space-y-1">
                  {ALL_PPE_ITEMS.map((itemId) => {
                    const meta = PPE_ITEM_META[itemId];
                    const checked = requiredPpe.includes(itemId);
                    return (
                      <button
                        key={itemId}
                        type="button"
                        onClick={() => {
                          const next = checked
                            ? requiredPpe.filter((x) => x !== itemId)
                            : [...requiredPpe, itemId];
                          onUpdateRoomPpe(room.id, next);
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-left text-[11px] font-medium flex items-center justify-between gap-2 transition ${
                          checked
                            ? 'bg-amber-500/15 text-amber-200'
                            : 'text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: checked ? meta.color : '#64748b' }}
                          />
                          {meta.label}
                        </span>
                        {checked && <Check className="w-3.5 h-3.5 text-amber-300 shrink-0" />}
                      </button>
                    );
                  })}
                </div>

                {!ppeModelLoaded && requiredPpe.some((i) => i !== 'helmet') && (
                  <div className="px-2.5 py-2 border-t border-amber-500/25 bg-amber-950/30 space-y-1.5">
                    <p className="text-[10px] text-amber-200 leading-snug">
                      Kacamata, Rompi, Masker & Sarung Tangan butuh model AI ONNX di server (belum diunduh).
                    </p>
                    {onOpenPpeModelManager && (
                      <button
                        type="button"
                        onClick={() => {
                          setPpeMenuOpen(false);
                          onOpenPpeModelManager();
                        }}
                        className="w-full py-1 px-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[10px] font-bold transition"
                      >
                        Download Model ONNX →
                      </button>
                    )}
                  </div>
                )}

                {ppeActive && (
                  <div className="p-1.5 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateRoomPpe(room.id, []);
                        setPpeMenuOpen(false);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-[11px] font-semibold text-rose-300 hover:bg-rose-500/15 flex items-center gap-2 transition"
                    >
                      <Ban className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      <span>Disable Semua APD</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {onToggleFaceRec && (
            <CompactTip
              label={
                room.faceRecognitionEnabled
                  ? 'Face Recognition: AKTIF (kenali wajah & deteksi wajah baru — klik untuk nonaktifkan)'
                  : 'Aktifkan Face Recognition (Kenali Orang & Deteksi Wajah Baru)'
              }
            >
              <button
                type="button"
                onClick={() => {
                  setZoneMenuOpen(false);
                  setPpeMenuOpen(false);
                  onToggleFaceRec(room.id);
                }}
                className={`${
                  compactHeader ? 'p-1.5' : 'px-2 py-1'
                } rounded-lg text-[11px] font-medium flex items-center gap-1 border transition ${
                  room.faceRecognitionEnabled
                    ? 'bg-violet-500/20 text-violet-200 border-violet-500/50 hover:bg-violet-500/30'
                    : 'bg-slate-800/90 text-slate-400 border-slate-700 hover:text-white hover:bg-slate-700'
                }`}
              >
                <ScanFace className="w-3.5 h-3.5" />
                {!compactHeader && <span>Face ID</span>}
              </button>
            </CompactTip>
          )}

          <CompactTip
            label={
              room.isRestrictedArea
                ? 'Mode Restricted Area: AKTIF (Manusia + Gerak — klik untuk nonaktifkan)'
                : 'Aktifkan Mode Restricted Area (Peringatan Manusia + Gerak)'
            }
          >
            <button
              type="button"
              onClick={() => {
                setZoneMenuOpen(false);
                setPpeMenuOpen(false);
                onToggleRestricted(room.id);
              }}
              className={`${
                compactHeader ? 'p-1.5' : 'px-2 py-1'
              } rounded-lg text-[11px] font-medium flex items-center gap-1 border transition ${
                isIntrusionActive
                  ? 'bg-rose-500/25 text-rose-200 border-rose-400/70 animate-pulse'
                  : room.isRestrictedArea
                  ? 'bg-rose-500/15 text-rose-200 border-rose-500/45 hover:bg-rose-500/25'
                  : 'bg-slate-800/90 text-slate-400 border-slate-700 hover:text-white hover:bg-slate-700'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              {!compactHeader && <span>Restricted</span>}
            </button>
          </CompactTip>

          {room.isRestrictedArea && (
            <CompactTip
              label={
                motionEnabled
                  ? 'Deteksi Gerak Restricted: AKTIF (klik untuk matikan)'
                  : 'Deteksi Gerak Restricted: MATI (klik untuk hidupkan)'
              }
            >
              <button
                type="button"
                onClick={() => onToggleMotion(room.id)}
                className={`${
                  compactHeader ? 'p-1.5' : 'px-2 py-1'
                } rounded-lg text-[11px] font-medium flex items-center gap-1 border transition ${
                  motionEnabled
                    ? 'bg-orange-500/20 text-orange-200 border-orange-500/45'
                    : 'bg-slate-800/90 text-slate-400 border-slate-700 hover:text-white hover:bg-slate-700'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                {!compactHeader && 'Gerak'}
              </button>
            </CompactTip>
          )}

          <div ref={zoneMenuRef} className="relative inline-flex">
            <CompactTip
              label={
                editingZone
                  ? 'Selesai Edit Zona ROI'
                  : zoneEnabled
                  ? 'Menu Pembatasan Zona (Aktif — klik untuk Edit / Disable)'
                  : 'Menu Pembatasan Zona (Nonaktif — klik untuk Atur)'
              }
            >
              <button
                type="button"
                onClick={handleZoneButtonClick}
                className={`${
                  compactHeader ? 'p-1.5' : 'px-2 py-1'
                } rounded-lg text-[11px] font-medium flex items-center gap-1 border transition ${
                  editingZone
                    ? 'bg-amber-500/25 text-amber-200 border-amber-500/50'
                    : zoneEnabled
                    ? 'bg-cyan-500/15 text-cyan-200 border-cyan-500/35 hover:bg-cyan-500/25'
                    : 'bg-slate-800/90 text-slate-300 border-slate-700 hover:text-white hover:bg-slate-700'
                }`}
              >
                <Scan className="w-3.5 h-3.5" />
                {!compactHeader && (
                  <>
                    <span>Zona</span>
                    {!editingZone && <ChevronDown className="w-3 h-3 opacity-75" />}
                  </>
                )}
              </button>
            </CompactTip>

            {zoneMenuOpen && !editingZone && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-1.5 w-52 rounded-xl bg-surface-950 border border-slate-700 shadow-2xl z-40 overflow-hidden text-xs"
              >
                <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-300">Pembatasan Zona</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold border ${
                      zoneEnabled
                        ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {zoneEnabled ? `Aktif · ${activeZone.points.length} titik` : 'Disable'}
                  </span>
                </div>

                <div className="p-1.5 space-y-1">
                  <button
                    type="button"
                    onClick={handleOpenZoneEditor}
                    className="w-full px-2.5 py-1.5 rounded-lg text-left text-[11px] font-medium text-slate-200 hover:bg-slate-800 flex items-center gap-2 transition"
                  >
                    <Pencil className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span>{zoneEnabled ? 'Edit Area Zona (ROI)' : 'Atur & Aktifkan Zona'}</span>
                  </button>

                  {zoneEnabled ? (
                    <button
                      type="button"
                      onClick={handleDisableZone}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-[11px] font-semibold text-rose-300 hover:bg-rose-500/15 flex items-center gap-2 transition"
                    >
                      <Ban className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      <span>Disable Zona</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleEnableZone}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/15 flex items-center gap-2 transition"
                    >
                      <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>Aktifkan Zona Tersimpan</span>
                    </button>
                  )}
                </div>

                <div className="px-2.5 py-2 border-t border-slate-800 bg-surface-900/60">
                  <p className="text-[10px] text-slate-400 mb-1.5">Preset Cepat:</p>
                  <div className="flex flex-wrap gap-1">
                    {(['center', 'left', 'right', 'bottom', 'full'] as ZonePresetId[]).map((pid) => (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => {
                          handleApplyZonePreset(pid);
                          setZoneMenuOpen(false);
                        }}
                        className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] text-slate-200 transition"
                      >
                        {ZONE_PRESETS[pid].label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <CompactTip label={liveViewOpen ? 'Tutup Live View (deteksi tetap jalan)' : 'Buka Live View'}>
            <button
              type="button"
              onClick={() => onToggleLiveView(room.id)}
              className={`${
                compactHeader ? 'p-1.5' : 'px-2 py-1'
              } rounded-lg text-[11px] font-medium flex items-center gap-1 border transition ${
                liveViewOpen
                  ? 'bg-cyan-500/20 text-cyan-200 border-cyan-500/40'
                  : 'bg-slate-800/90 text-slate-300 border-slate-700 hover:text-white hover:bg-slate-700'
              }`}
            >
              {liveViewOpen ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {!compactHeader && (liveViewOpen ? 'Tutup' : 'Live')}
            </button>
          </CompactTip>

          <CompactTip label={room.enabled ? 'Jeda deteksi kamera' : 'Aktifkan deteksi kamera'}>
            <button
              type="button"
              onClick={() => onToggleEnabled(room.id)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
            >
              {room.enabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
          </CompactTip>

          <CompactTip label="Detail deteksi ruangan">
            <button
              type="button"
              onClick={() => onInspect(room)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-300 hover:bg-slate-800 transition"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </CompactTip>

          <CompactTip label="Pengaturan kamera, RTSP, & Restricted Area">
            <button
              type="button"
              onClick={() => onEdit(room)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
            >
              <Settings2 className="w-3.5 h-3.5" />
            </button>
          </CompactTip>

          <CompactTip label="Hapus ruangan">
            <button
              type="button"
              onClick={() => onDelete(room.id)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </CompactTip>
        </div>
      </div>
      )}

      {/* Hidden Media Element for Webcam / Upload when Live View is CLOSED so background AI keeps decoding */}
      {!liveViewOpen && room.sourceType === 'webcam' && (
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          className="w-1 h-1 opacity-0 pointer-events-none fixed -left-[9999px]"
        />
      )}
      {!liveViewOpen && room.sourceType === 'upload' && uploadUrl && uploadKind === 'video' && (
        <video
          ref={videoRef}
          src={uploadUrl}
          muted
          loop
          playsInline
          autoPlay
          className="w-1 h-1 opacity-0 pointer-events-none fixed -left-[9999px]"
        />
      )}
      {!liveViewOpen && room.sourceType === 'upload' && uploadUrl && uploadKind === 'image' && (
        <img
          ref={uploadImgRef}
          src={uploadUrl}
          alt={room.name}
          onLoad={() => runMediaDetection()}
          className="w-1 h-1 opacity-0 pointer-events-none fixed -left-[9999px]"
        />
      )}

      {/* Viewport: Either Compact Click-to-Open Monitoring Tile OR Full Live View */}
      {!liveViewOpen ? (
        <div
          onClick={() => {
            if (room.sourceType === 'upload' && !uploadUrl) {
              fileInputRef.current?.click();
            } else if (room.sourceType === 'rtsp' && !room.rtspUrl.trim()) {
              onEdit(room);
            } else {
              onToggleLiveView(room.id);
            }
          }}
          className={`relative px-4 py-5 cursor-pointer transition flex flex-col items-center justify-center text-center gap-2 select-none ${
            isIntrusionActive
              ? 'bg-gradient-to-b from-rose-950/60 to-surface-950 hover:from-rose-950/80'
              : 'bg-gradient-to-b from-surface-950/90 to-slate-950 hover:from-surface-900/90'
          }`}
        >
          {!room.enabled ? (
            <>
              <Pause className="w-6 h-6 text-slate-600" />
              <p className="text-xs text-slate-400">Deteksi dijeda</p>
            </>
          ) : room.sourceType === 'rtsp' && !room.rtspUrl.trim() ? (
            <>
              <Radio className="w-6 h-6 text-violet-400" />
              <p className="text-xs font-medium text-slate-200">URL RTSP Belum Diatur</p>
              <span className="text-[11px] text-violet-300">Klik untuk mengisi alamat RTSP</span>
            </>
          ) : room.sourceType === 'upload' && !uploadUrl ? (
            <>
              <Upload className="w-6 h-6 text-cyan-400" />
              <p className="text-xs font-medium text-slate-200">Pilih Video / Foto Ruangan</p>
              <span className="text-[11px] text-cyan-300">Klik untuk upload media</span>
            </>
          ) : telemetry?.status === 'error' ? (
            <>
              <AlertTriangle className="w-6 h-6 text-rose-400" />
              <p className="text-xs font-semibold text-rose-200">Kamera Tidak Terhubung</p>
              <p className="text-[11px] text-slate-400 line-clamp-2 max-w-xs">
                {telemetry.statusMessage}
              </p>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setRtspNonce((n) => n + 1);
                }}
                className="mt-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-cyan-300 border border-slate-700 inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                Hubungkan Ulang
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2 flex-wrap justify-center">
                {isIntrusionActive ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-500/25 border border-rose-500/60 text-rose-200 text-xs font-bold animate-pulse">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    INTRUSI TERDETEKSI ({restrictedMovingCount} ORANG BERGERAK)
                  </span>
                ) : isHelmetViolationActive ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/25 border border-amber-400/65 text-amber-200 text-xs font-bold animate-pulse">
                    <HardHat className="w-3.5 h-3.5" />
                    PELANGGARAN APD ({helmetMissingCount} ORANG)
                  </span>
                ) : isMotionActive ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-orange-500/25 border border-orange-500/60 text-orange-200 text-xs font-bold animate-pulse">
                    <Activity className="w-3.5 h-3.5" />
                    PERGERAKAN TERDETEKSI ({motionPercent}%)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[11px] font-medium">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    AI Deteksi Latar Aktif{motionEnabled ? ' + Gerakan' : ''}{ppeActive ? ` + Wajib APD (${requiredPpe.length})` : ''}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
                <span>Live View tertutup untuk menjaga performa multi-kamera</span>
              </div>

              <span className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800/90 group-hover:bg-cyan-500 group-hover:text-slate-950 border border-slate-700 group-hover:border-cyan-400 text-xs font-semibold text-cyan-300 transition">
                <Eye className="w-3.5 h-3.5" />
                Klik untuk Buka Live View
              </span>
            </>
          )}
        </div>
      ) : (
        <div
          ref={liveViewportRef}
          onDoubleClick={handleViewportDoubleClick}
          title={
            editingZone
              ? undefined
              : isSingleFullscreen || videoWallFocused
              ? 'Klik 2x untuk keluar Full Screen'
              : 'Klik 2x untuk Full Screen'
          }
          className={`relative bg-black overflow-hidden select-none ${
            isFallbackFullscreen
              ? 'fixed inset-0 z-[70] w-screen h-screen'
              : isNativeFullscreen || videoWallMode
              ? 'w-full h-full flex-1'
              : 'aspect-video cursor-zoom-in'
          }`}
        >
          {room.sourceType === 'demo' && (
            <canvas ref={demoCanvasRef} className="w-full h-full object-contain" />
          )}

          {room.sourceType === 'webcam' && (
            <video
              ref={videoRef}
              muted
              playsInline
              autoPlay
              className="w-full h-full object-contain bg-black"
            />
          )}

          {room.sourceType === 'upload' && uploadUrl && uploadKind === 'video' && (
            <video
              ref={videoRef}
              src={uploadUrl}
              muted
              loop
              playsInline
              autoPlay
              onLoadedData={() =>
                onTelemetry(room.id, { status: 'live', statusMessage: `Video: ${uploadName}` })
              }
              className="w-full h-full object-contain bg-black"
            />
          )}

          {room.sourceType === 'upload' && uploadUrl && uploadKind === 'image' && (
            <img
              ref={uploadImgRef}
              src={uploadUrl}
              alt={room.name}
              onLoad={() => runMediaDetection()}
              className="w-full h-full object-contain bg-black"
            />
          )}

          {room.sourceType === 'rtsp' && (
            <canvas
              ref={rtspDisplayCanvasRef}
              className="w-full h-full object-contain bg-black"
            />
          )}

          {/* Person-Only Bounding Box + Zone Mask Overlay */}
          <canvas
            ref={overlayCanvasRef}
            className="absolute inset-0 w-full h-full pointer-events-none"
          />

          {/* Interactive Draggable Polygon Zone Editor */}
          {editingZone && (
            <ZoneOverlayEditor
              zone={activeZone}
              srcW={telemetry?.sourceWidth ?? 640}
              srcH={telemetry?.sourceHeight ?? 360}
              isRestricted={Boolean(room.isRestrictedArea)}
              onChange={(nextZone) => onUpdateZone(room.id, nextZone)}
            />
          )}

          {/* Intrusion, Helmet Violation, or Motion Flashing Banner inside Live View */}
          {isIntrusionActive ? (
            <div className="theme-keep-dark absolute top-2.5 left-2.5 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-600/95 text-white text-[11px] font-bold shadow-lg animate-pulse">
              <ShieldAlert className="w-3.5 h-3.5" />
              AREA TERLARANG · {restrictedMovingCount} ORANG BERGERAK
            </div>
          ) : isHelmetViolationActive ? (
            <div className="theme-keep-dark absolute top-2.5 left-2.5 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-600/95 text-white text-[11px] font-bold shadow-lg animate-pulse">
              <HardHat className="w-3.5 h-3.5" />
              WAJIB APD ·{' '}
              {missingPpeSummaryEntries.length > 0
                ? missingPpeSummaryEntries
                    .map(([k, n]) => `${n} TANPA ${PPE_ITEM_META[k].shortLabel.toUpperCase()}`)
                    .join(' · ')
                : `${helmetMissingCount} PELANGGARAN`}
            </div>
          ) : isMotionActive ? (
            <div className="theme-keep-dark absolute top-2.5 left-2.5 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-orange-600/95 text-white text-[11px] font-bold shadow-lg animate-pulse">
              <Activity className="w-3.5 h-3.5" />
              GERAKAN TERDETEKSI · {motionPercent}%
            </div>
          ) : null}

          {/* Upload Placeholder */}
          {room.sourceType === 'upload' && !uploadUrl && room.enabled && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-surface-950/90 p-4 text-center">
              <Upload className="w-7 h-7 text-cyan-400 mb-2" />
              <p className="text-xs font-medium text-slate-200 mb-2">
                Upload Video CCTV atau Foto Ruangan
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold transition"
              >
                Pilih Video / Foto
              </button>
            </div>
          )}

          {/* RTSP Unconfigured Placeholder */}
          {room.sourceType === 'rtsp' && !room.rtspUrl.trim() && room.enabled && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-surface-950/95 p-4 text-center">
              <Radio className="w-7 h-7 text-violet-400 mb-2" />
              <p className="text-xs font-medium text-slate-200 mb-2">URL RTSP Belum Diatur</p>
              {motionEnabled && (
                <button
                  type="button"
                  onClick={() => onToggleMotion(room.id)}
                  title="Deteksi pergerakan aktif untuk area ini (klik untuk mematikan)"
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-semibold transition ${
                    isMotionActive
                      ? 'bg-orange-500/25 text-orange-200 border-orange-500/60 animate-pulse'
                      : 'bg-orange-500/15 text-orange-300 border-orange-500/35 hover:bg-orange-500/25'
                  }`}
                >
                  <Activity className="w-3 h-3" />
                  {isMotionActive ? `GERAKAN ${motionPercent}%` : 'Gerakan ON'}
                </button>
              )}
              <button
                type="button"
                onClick={() => onEdit(room)}
                className="px-3 py-1.5 rounded-lg bg-violet-500 hover:bg-violet-400 text-white text-xs font-semibold transition"
              >
                Atur URL RTSP
              </button>
            </div>
          )}

          {/* Error Overlay */}
          {room.enabled && telemetry?.status === 'error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-surface-950/90 p-4 text-center">
              <AlertTriangle className="w-7 h-7 text-rose-400 mb-2" />
              <p className="text-xs font-semibold text-rose-200 mb-1">Kamera Tidak Terhubung</p>
              <p className="text-[11px] text-slate-400 mb-3 max-w-xs line-clamp-3">
                {telemetry.statusMessage}
              </p>
              <div className="flex items-center gap-2">
                {room.sourceType === 'rtsp' && (
                  <button
                    type="button"
                    onClick={() => setRtspNonce((n) => n + 1)}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-cyan-300 border border-slate-700 flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Coba Lagi
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onEdit(room)}
                  className="px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-xs text-cyan-200 border border-cyan-500/40"
                >
                  Ubah Sumber
                </button>
              </div>
            </div>
          )}

          {/* Paused Overlay */}
          {!room.enabled && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-surface-950/85 backdrop-blur-[2px]">
              <Pause className="w-7 h-7 text-slate-500 mb-2" />
              <p className="text-xs text-slate-400 mb-2">Deteksi kamera dijeda</p>
              <button
                type="button"
                onClick={() => onToggleEnabled(room.id)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-white"
              >
                Lanjutkan
              </button>
            </div>
          )}

          {/* Camera Name & Status Overlay in Fullscreen or Video Wall Mode */}
          {(isSingleFullscreen || videoWallMode) && !isIntrusionActive && !isHelmetViolationActive && !isMotionActive && (
            <div className="theme-keep-dark absolute top-2.5 left-2.5 flex items-center gap-2 px-2.5 py-1 rounded-full bg-surface-950/85 border border-slate-700/80 backdrop-blur-sm max-w-[65%]">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  !room.enabled
                    ? 'bg-slate-500'
                    : telemetry?.status === 'live'
                    ? 'bg-emerald-400 animate-pulse'
                    : telemetry?.status === 'error'
                    ? 'bg-rose-500'
                    : 'bg-amber-400'
                }`}
              />
              <span className="text-xs font-semibold text-white truncate">{room.name}</span>
              <span className="text-[10px] text-slate-400 hidden sm:inline shrink-0">
                · {room.floor}
              </span>
            </div>
          )}

          {/* Floating Person Count HUD (Top Right) */}
          <div className="theme-keep-dark absolute top-2.5 right-2.5 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-950/85 border border-slate-700/80 backdrop-blur-sm">
            <Users className="w-3.5 h-3.5 text-cyan-400" />
            <span className="text-xs font-bold text-white tabular-nums">{count}</span>
            <span className="text-[10px] text-slate-400">
              {videoWallMode ? `/ ${room.capacity}` : unitLabel}
            </span>
          </div>

          {/* Bottom-Left Controls */}
          {!videoWallMode && !isSingleFullscreen && (
            <button
              type="button"
              onClick={() => onToggleLiveView(room.id)}
              className="theme-keep-dark absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-surface-950/85 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-200 flex items-center gap-1"
            >
              <EyeOff className="w-3 h-3" />
              Tutup Live View
            </button>
          )}

          {/* Bottom-Right Controls: Full Screen Toggle (also triggered by Double-Click) + Upload Change */}
          <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
            {room.sourceType === 'upload' && uploadUrl && !videoWallMode && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="theme-keep-dark px-2.5 py-1 rounded-lg bg-surface-950/85 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-200 flex items-center gap-1"
              >
                <Upload className="w-3 h-3" />
                Ganti File
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleToggleSingleFullscreen()}
              title={
                isSingleFullscreen || videoWallFocused
                  ? 'Keluar Full Screen (atau klik 2x)'
                  : 'Full Screen kamera ini (atau klik 2x)'
              }
              className={`theme-keep-dark px-2 py-1 rounded-lg bg-surface-950/85 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-200 flex items-center gap-1 transition ${
                videoWallMode && !videoWallFocused ? 'opacity-0 group-hover:opacity-100' : ''
              }`}
            >
              {isSingleFullscreen || videoWallFocused ? (
                <>
                  <Minimize2 className="w-3 h-3 text-cyan-400" />
                  <span>{videoWallFocused ? 'Kembali Semua Kamera' : 'Keluar Full Screen'}</span>
                </>
              ) : (
                <Maximize className="w-3 h-3 text-cyan-400" />
              )}
            </button>
          </div>
        </div>
      )}

      {/* Interactive Zone Controls Strip when editing ROI */}
      {!videoWallMode && liveViewOpen && editingZone && (
        <div className="px-3.5 py-2.5 bg-surface-950 border-t border-b border-cyan-500/30 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-cyan-300 font-semibold mr-1">Preset Zona:</span>
            {(['center', 'left', 'right', 'bottom', 'full'] as ZonePresetId[]).map((pid) => (
              <button
                key={pid}
                type="button"
                onClick={() => handleApplyZonePreset(pid)}
                className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
              >
                {ZONE_PRESETS[pid].label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleDisableZone}
              className="px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 inline-flex items-center gap-1"
            >
              <Ban className="w-3 h-3" />
              Disable Zona
            </button>
            <button
              type="button"
              onClick={() => setEditingZone(false)}
              className="px-2.5 py-0.5 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold flex items-center gap-1"
            >
              <Check className="w-3 h-3" />
              Selesai
            </button>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,image/*"
        onChange={handleFileSelected}
        className="hidden"
      />

      {/* Card Footer Telemetry (hidden in Video Wall mode for 100% full-screen video tiles) */}
      {!videoWallMode && (
      <div className="p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white tabular-nums leading-none">
              {occ.percent}%
            </span>
            <span className="text-xs text-slate-300 font-mono">
              <strong className={isIntrusionActive ? 'text-rose-400' : 'text-cyan-300'}>
                {count}
              </strong>{' '}
              / {room.capacity} {unitLabel}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-slate-400">
              {room.capacity - count < 0
                ? `+${count - room.capacity} penuh`
                : `Sisa ${room.capacity - count}`}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${
                isIntrusionActive
                  ? 'bg-rose-500/20 text-rose-200 border-rose-500/50'
                  : isHelmetViolationActive
                  ? 'bg-amber-500/20 text-amber-200 border-amber-500/50'
                  : occ.badgeClass
              }`}
            >
              {isIntrusionActive
                ? 'INTRUSI'
                : isHelmetViolationActive
                ? `${helmetMissingCount} TANPA APD`
                : occ.label}
            </span>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              isIntrusionActive ? 'bg-rose-500' : occ.barClass
            }`}
            style={{ width: `${Math.min(100, occ.percent)}%` }}
          />
        </div>

        {/* Ignored non-person info + Quick Source Switcher */}
        <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
          <div className="flex items-center gap-1.5 text-slate-400 min-w-0">
            <EyeOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span className="truncate">
              {ppeActive && !ppeModelLoaded && requiredPpe.some((i) => i !== 'helmet')
                ? 'Model ONNX belum diunduh (buka tab Setting untuk download)'
                : ppeActive && count > 0
                ? isHelmetViolationActive
                  ? `Pelanggaran APD: ${missingPpeSummaryEntries
                      .map(([k, n]) => `${n} tanpa ${PPE_ITEM_META[k].shortLabel}`)
                      .join(', ')}`
                  : `Wajib APD (${requiredPpe.map((i) => PPE_ITEM_META[i].shortLabel).join(', ')}) · Lengkap`
                : outsideZoneCount > 0
                ? `${outsideZoneCount} di luar zona · ${ignoredCount} non-orang`
                : belowCount > 0
                ? `${belowCount} di bawah ambang · ${ignoredCount} non-orang`
                : ignoredCount > 0
                ? `${ignoredCount} objek non-orang diabaikan`
                : ppeActive
                ? `Wajib APD: ${requiredPpe.map((i) => PPE_ITEM_META[i].shortLabel).join(', ')}`
                : 'Filter aktif: hanya orang'}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {(['rtsp', 'webcam', 'upload', 'demo'] as CameraSourceType[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  if (mode === 'rtsp' && !room.rtspUrl.trim()) {
                    onEdit({ ...room, sourceType: 'rtsp' });
                  } else {
                    onQuickSourceChange(room.id, mode);
                  }
                }}
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium uppercase transition ${
                  room.sourceType === mode
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'text-slate-500 hover:text-slate-200 hover:bg-slate-800'
                }`}
              >
                {mode === 'upload' ? 'File' : mode}
              </button>
            ))}
          </div>
        </div>
      </div>
      )}
    </div>
  );
};

export const CameraFeedCard = React.memo(CameraFeedCardInner);
