import React, { useRef, useState } from 'react';
import type { DetectionZone, ZonePoint } from '../types';
import { clamp01 } from '../services/zoneGeometry';

interface ZoneOverlayEditorProps {
  zone: DetectionZone;
  srcW: number;
  srcH: number;
  isRestricted: boolean;
  onChange: (zone: DetectionZone) => void;
}

/**
 * Interactive SVG overlay placed directly over a Live View viewport when editing
 * a camera's Detection Zone (ROI). Maps pointer coordinates cleanly into the exact
 * `object-contain` video rect so vertices match the video pixels accurately.
 */
export const ZoneOverlayEditor: React.FC<ZoneOverlayEditorProps> = ({
  zone,
  srcW,
  srcH,
  isRestricted,
  onChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);

  const getVideoRect = () => {
    const el = containerRef.current;
    if (!el) return null;
    const cw = el.clientWidth || 640;
    const ch = el.clientHeight || 360;
    const safeSrcW = srcW > 0 ? srcW : 640;
    const safeSrcH = srcH > 0 ? srcH : 360;
    const scale = Math.min(cw / safeSrcW, ch / safeSrcH);
    const drawW = safeSrcW * scale;
    const drawH = safeSrcH * scale;
    const offsetX = (cw - drawW) / 2;
    const offsetY = (ch - drawH) / 2;
    return { cw, ch, drawW, drawH, offsetX, offsetY, rect: el.getBoundingClientRect() };
  };

  const clientToNormalized = (clientX: number, clientY: number): ZonePoint | null => {
    const info = getVideoRect();
    if (!info) return null;
    const localX = clientX - info.rect.left;
    const localY = clientY - info.rect.top;
    const nx = clamp01((localX - info.offsetX) / Math.max(1, info.drawW));
    const ny = clamp01((localY - info.offsetY) / Math.max(1, info.drawH));
    return { x: nx, y: ny };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (draggingIdx === null) return;
    e.preventDefault();
    e.stopPropagation();
    const pt = clientToNormalized(e.clientX, e.clientY);
    if (!pt) return;
    const nextPoints = zone.points.map((p, idx) => (idx === draggingIdx ? pt : p));
    onChange({ ...zone, enabled: true, points: nextPoints });
  };

  const handlePointerUp = () => {
    setDraggingIdx(null);
  };

  const handleAddPointOnEdge = (edgeIdx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (zone.points.length >= 8) return;
    const pt = clientToNormalized(e.clientX, e.clientY);
    if (!pt) return;
    const next = [...zone.points];
    next.splice(edgeIdx + 1, 0, pt);
    onChange({ ...zone, enabled: true, points: next });
  };

  const handleRemovePoint = (idx: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (zone.points.length <= 3) return;
    const next = zone.points.filter((_, i) => i !== idx);
    onChange({ ...zone, enabled: true, points: next });
  };

  // Compute SVG percentages relative to container box accounting for aspect ratio
  const el = containerRef.current;
  const cw = el?.clientWidth || 640;
  const ch = el?.clientHeight || 360;
  const safeSrcW = srcW > 0 ? srcW : 640;
  const safeSrcH = srcH > 0 ? srcH : 360;
  const scale = Math.min(cw / safeSrcW, ch / safeSrcH);
  const drawW = safeSrcW * scale;
  const drawH = safeSrcH * scale;
  const offsetX = (cw - drawW) / 2;
  const offsetY = (ch - drawH) / 2;

  const toPx = (p: ZonePoint) => ({
    x: offsetX + p.x * drawW,
    y: offsetY + p.y * drawH,
  });

  const pxPoints = zone.points.map(toPx);
  const polygonStr = pxPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const accent = isRestricted ? '#f43f5e' : '#22d3ee';

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onClick={(e) => e.stopPropagation()}
      className="absolute inset-0 z-20 touch-none select-none"
    >
      <svg viewBox={`0 0 ${cw} ${ch}`} className="w-full h-full">
        {/* Polygon fill & outline */}
        <polygon
          points={polygonStr}
          fill={isRestricted ? 'rgba(244, 63, 94, 0.16)' : 'rgba(34, 211, 238, 0.14)'}
          stroke={accent}
          strokeWidth="2.5"
          strokeDasharray="6 4"
        />

        {/* Clickable edge midpoints to insert new polygon vertex (up to 8 points) */}
        {zone.points.length < 8 &&
          pxPoints.map((p1, idx) => {
            const p2 = pxPoints[(idx + 1) % pxPoints.length];
            const mx = (p1.x + p2.x) / 2;
            const my = (p1.y + p2.y) / 2;
            return (
              <g
                key={`mid-${idx}`}
                onClick={(e) => handleAddPointOnEdge(idx, e)}
                className="cursor-copy"
              >
                <circle
                  cx={mx}
                  cy={my}
                  r="6"
                  fill="#0f172a"
                  stroke={accent}
                  strokeWidth="1.5"
                  opacity="0.8"
                />
                <text
                  x={mx}
                  y={my + 3.5}
                  textAnchor="middle"
                  className="fill-white text-[10px] font-bold pointer-events-none"
                >
                  +
                </text>
              </g>
            );
          })}

        {/* Draggable corner handles */}
        {pxPoints.map((pt, idx) => (
          <g
            key={`pt-${idx}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
              setDraggingIdx(idx);
            }}
            onContextMenu={(e) => handleRemovePoint(idx, e)}
            className="cursor-grab active:cursor-grabbing"
          >
            <circle
              cx={pt.x}
              cy={pt.y}
              r="11"
              fill={draggingIdx === idx ? accent : 'rgba(15, 23, 42, 0.92)'}
              stroke={accent}
              strokeWidth="2.5"
            />
            <text
              x={pt.x}
              y={pt.y + 3.5}
              textAnchor="middle"
              className="fill-white text-[10px] font-bold pointer-events-none"
            >
              {idx + 1}
            </text>
          </g>
        ))}
      </svg>

      {/* Compact Instruction Pill */}
      <div className="absolute top-2.5 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-surface-950/90 border border-cyan-500/40 text-[11px] text-cyan-200 whitespace-nowrap pointer-events-none shadow-lg">
        Seret titik 1–{zone.points.length} · Klik (+) tambah sudut · Klik kanan hapus sudut
      </div>
    </div>
  );
};
