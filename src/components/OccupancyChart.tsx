import React from 'react';
import { TrendingUp, BarChart3 } from 'lucide-react';
import type { GeneralSettings, OccupancyHistoryPoint, RoomConfig, RoomTelemetry } from '../types';
import { getOccupancyLevel } from '../data/defaultRooms';

interface OccupancyChartProps {
  history: OccupancyHistoryPoint[];
  rooms: RoomConfig[];
  telemetryMap: Record<string, RoomTelemetry>;
  selectedRoomId: string | null;
  generalSettings: GeneralSettings;
  onSelectRoom: (roomId: string | null) => void;
}

const ROOM_LINE_COLORS = [
  '#34d399', // emerald
  '#a78bfa', // violet
  '#fbbf24', // amber
  '#f472b6', // pink
  '#60a5fa', // blue
  '#fb923c', // orange
  '#2dd4bf', // teal
  '#e879f9', // fuchsia
];

export const OccupancyChart: React.FC<OccupancyChartProps> = ({
  history,
  rooms,
  telemetryMap,
  selectedRoomId,
  generalSettings,
  onSelectRoom,
}) => {
  const unitLabel = generalSettings.unitPersonLabel || 'orang';
  const roomLabel = generalSettings.roomItemLabel || 'Ruangan';
  const width = 560;
  const height = 195;
  const padLeft = 36;
  const padRight = 14;
  const padTop = 18;
  const padBottom = 26;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const selectedRoom = selectedRoomId ? rooms.find((r) => r.id === selectedRoomId) ?? null : null;

  // Determine Y-axis ceiling depending on whether viewing a specific room or all rooms + building
  const maxVal = selectedRoom
    ? Math.max(
        selectedRoom.capacity,
        5,
        ...history.map((h) => h.byRoom[selectedRoom.id] ?? 0),
        telemetryMap[selectedRoom.id]?.personCount ?? 0
      )
    : Math.max(
        5,
        ...history.map((h) => h.total),
        rooms.reduce((sum, r) => sum + (telemetryMap[r.id]?.personCount ?? 0), 0)
      );
  const yCeiling = Math.ceil(maxVal / 5) * 5;

  const xForIndex = (idx: number) =>
    history.length <= 1 ? padLeft + innerW : padLeft + (idx / (history.length - 1)) * innerW;
  const yForValue = (val: number) => padTop + innerH - (val / yCeiling) * innerH;

  // Main highlighted series (selected room OR building total)
  const mainPoints = history.map((pt, idx) => {
    const value = selectedRoom ? pt.byRoom[selectedRoom.id] ?? 0 : pt.total;
    return { x: xForIndex(idx), y: yForValue(value), value, pt };
  });

  const mainLinePath =
    mainPoints.length > 0
      ? mainPoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
      : '';

  const mainAreaPath =
    mainPoints.length > 1
      ? `${mainLinePath} L ${mainPoints[mainPoints.length - 1].x.toFixed(1)} ${(padTop + innerH).toFixed(1)} L ${mainPoints[0].x.toFixed(1)} ${(padTop + innerH).toFixed(1)} Z`
      : '';

  // Per-room overlay lines when viewing "Semua (Gedung + Ruangan)"
  const roomLines = !selectedRoom
    ? rooms.map((room, rIdx) => {
        const color = ROOM_LINE_COLORS[rIdx % ROOM_LINE_COLORS.length];
        const pts = history.map((pt, idx) => {
          const val = pt.byRoom[room.id] ?? 0;
          return { x: xForIndex(idx), y: yForValue(val) };
        });
        const path =
          pts.length > 0
            ? pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
            : '';
        return { room, color, path };
      })
    : [];

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    value: Math.round(yCeiling * t),
    y: padTop + innerH - t * innerH,
  }));

  const selectedRoomColor = selectedRoom
    ? ROOM_LINE_COLORS[
        Math.max(0, rooms.findIndex((r) => r.id === selectedRoom.id)) % ROOM_LINE_COLORS.length
      ]
    : '#22d3ee';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Real-time Trend Line (Building + Per Room) */}
      <div className="lg:col-span-7 bg-surface-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-slate-100">
              {selectedRoom
                ? `Tren Okupansi: ${selectedRoom.name}`
                : generalSettings.trendChartTitle || 'Tren Okupansi Real-Time (Gedung & per Ruangan)'}
            </h3>
          </div>
          <span className="text-xs text-slate-400">
            {selectedRoom
              ? `Kapasitas maks: ${selectedRoom.capacity} ${unitLabel}`
              : `${history.length} sampel terakhir`}
          </span>
        </div>

        {/* Scope Selector Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSelectRoom(null)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition flex items-center gap-1.5 ${
              selectedRoom === null
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                : 'bg-surface-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-cyan-400" />
            Semua (Total Gedung + Ruangan)
          </button>

          {rooms.map((room, rIdx) => {
            const color = ROOM_LINE_COLORS[rIdx % ROOM_LINE_COLORS.length];
            const active = selectedRoomId === room.id;
            const count = room.enabled ? telemetryMap[room.id]?.personCount ?? 0 : 0;
            return (
              <button
                key={room.id}
                type="button"
                onClick={() => onSelectRoom(active ? null : room.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition flex items-center gap-1.5 ${
                  active
                    ? 'bg-slate-800 border-slate-500 text-white'
                    : 'bg-surface-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                <span className="truncate max-w-[130px]">{room.name}</span>
                <span className="font-mono text-[10px] opacity-80">({count})</span>
              </button>
            );
          })}
        </div>

        <div className="w-full overflow-hidden">
          <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-48 select-none">
            <defs>
              <linearGradient id="occGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={selectedRoomColor} stopOpacity="0.32" />
                <stop offset="100%" stopColor={selectedRoomColor} stopOpacity="0.0" />
              </linearGradient>
            </defs>

            {yTicks.map((tick) => (
              <g key={tick.value}>
                <line
                  x1={padLeft}
                  y1={tick.y}
                  x2={width - padRight}
                  y2={tick.y}
                  stroke="#1e293b"
                  strokeDasharray="3 3"
                />
                <text
                  x={padLeft - 8}
                  y={tick.y + 4}
                  textAnchor="end"
                  className="fill-slate-500 text-[10px]"
                >
                  {tick.value}
                </text>
              </g>
            ))}

            {/* Capacity Reference Line when inspecting a specific room */}
            {selectedRoom && (
              <g>
                <line
                  x1={padLeft}
                  y1={yForValue(selectedRoom.capacity)}
                  x2={width - padRight}
                  y2={yForValue(selectedRoom.capacity)}
                  stroke="#fb7185"
                  strokeWidth="1.5"
                  strokeDasharray="5 4"
                />
                <text
                  x={width - padRight - 4}
                  y={Math.max(12, yForValue(selectedRoom.capacity) - 5)}
                  textAnchor="end"
                  className="fill-rose-400 text-[10px] font-semibold"
                >
                  Batas Kapasitas ({selectedRoom.capacity} org)
                </text>
              </g>
            )}

            {mainAreaPath && <path d={mainAreaPath} fill="url(#occGrad)" />}

            {/* Per-room lines overlay when in "All" mode */}
            {roomLines.map(
              ({ room, color, path }) =>
                path && (
                  <path
                    key={room.id}
                    d={path}
                    fill="none"
                    stroke={color}
                    strokeWidth="1.75"
                    strokeOpacity="0.85"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )
            )}

            {/* Main Line (Total Gedung or Selected Room) */}
            {mainLinePath && (
              <path
                d={mainLinePath}
                fill="none"
                stroke={selectedRoomColor}
                strokeWidth="2.5"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}

            {mainPoints.length > 0 && (
              <circle
                cx={mainPoints[mainPoints.length - 1].x}
                cy={mainPoints[mainPoints.length - 1].y}
                r="4"
                fill={selectedRoomColor}
                stroke="#090d16"
                strokeWidth="2"
              />
            )}

            {mainPoints
              .filter((_, idx) => {
                if (mainPoints.length <= 6) return true;
                const step = Math.ceil(mainPoints.length / 5);
                return idx === 0 || idx === mainPoints.length - 1 || idx % step === 0;
              })
              .map((p, idx) => (
                <text
                  key={`${p.pt.timestamp}-${idx}`}
                  x={p.x}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-slate-500 text-[10px]"
                >
                  {p.pt.label}
                </text>
              ))}
          </svg>
        </div>
      </div>

      {/* Per-room Occupancy Breakdown */}
      <div className="lg:col-span-5 bg-surface-900/90 border border-slate-800 rounded-2xl p-4 flex flex-col">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-slate-100">
              Perbandingan Okupansi per {roomLabel}
            </h3>
          </div>
          <span className="text-xs text-slate-400">Klik {roomLabel.toLowerCase()} untuk fokus tren</span>
        </div>

        <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1 flex-1">
          {rooms.map((room, rIdx) => {
            const tele = telemetryMap[room.id];
            const count = room.enabled ? tele?.personCount ?? 0 : 0;
            const info = getOccupancyLevel(count, room.capacity, generalSettings);
            const barWidth = Math.min(100, Math.round((count / Math.max(1, room.capacity)) * 100));
            const color = ROOM_LINE_COLORS[rIdx % ROOM_LINE_COLORS.length];
            const isSelected = selectedRoomId === room.id;

            return (
              <button
                key={room.id}
                type="button"
                onClick={() => onSelectRoom(isSelected ? null : room.id)}
                className={`w-full text-left p-2 rounded-xl border transition space-y-1.5 ${
                  isSelected
                    ? 'bg-cyan-950/30 border-cyan-500/50'
                    : 'bg-surface-950/60 border-slate-800/80 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="text-slate-200 font-medium truncate flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <span className="truncate">{room.name}</span>
                    <span className="text-slate-500 font-normal">({room.floor})</span>
                  </span>
                  <span className="font-mono text-slate-300 shrink-0">
                    <strong className="text-white">{count}</strong>/{room.capacity} org ·{' '}
                    <strong className="text-cyan-300">{info.percent}%</strong>
                  </span>
                </div>
                <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${info.barClass}`}
                    style={{ width: `${barWidth}%` }}
                  />
                </div>
              </button>
            );
          })}
          {rooms.length === 0 && (
            <p className="text-xs text-slate-500 text-center py-8">
              Belum ada ruangan ditambahkan.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
