import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  DoorOpen,
  LayoutGrid,
  Table as TableIcon,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  TrendingUp,
  Users,
  Settings2,
  GripVertical,
} from 'lucide-react';
import type {
  GeneralSettings,
  OccupancyHistoryPoint,
  RoomConfig,
  RoomTelemetry,
  SummarySortDir,
  SummarySortKey,
} from '../types';
import { getOccupancyLevel } from '../data/defaultRooms';

interface RoomOccupancySummaryProps {
  rooms: RoomConfig[];
  telemetryMap: Record<string, RoomTelemetry>;
  history: OccupancyHistoryPoint[];
  selectedRoomId: string | null;
  generalSettings: GeneralSettings;
  viewMode?: 'cards' | 'table';
  sortBy?: SummarySortKey;
  sortDir?: SummarySortDir;
  onChangeSummaryPrefs?: (next: {
    viewMode: 'cards' | 'table';
    sortBy: SummarySortKey;
    sortDir: SummarySortDir;
  }) => void;
  onSelectRoom: (roomId: string | null) => void;
  onInspectRoom: (room: RoomConfig) => void;
  onEditRoom: (room: RoomConfig) => void;
  onReorderRooms: (orderedVisibleIds: string[]) => void;
}

type SortKey = SummarySortKey;
type SortDir = SummarySortDir;

const SUMMARY_PREF_KEY = 'roomsight_summary_pref_v1';

const STATUS_RANK: Record<string, number> = {
  empty: 0,
  normal: 1,
  busy: 2,
  full: 3,
};

function loadSummaryPrefs(): {
  viewMode: 'cards' | 'table';
  sortBy: SortKey;
  sortDir: SortDir;
} {
  try {
    const raw = localStorage.getItem(SUMMARY_PREF_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      const validKeys: SortKey[] = [
        'custom',
        'name',
        'floor',
        'count',
        'capacity',
        'remaining',
        'percent',
        'peak',
        'status',
      ];
      return {
        viewMode: p.viewMode === 'table' ? 'table' : 'cards',
        sortBy: validKeys.includes(p.sortBy) ? p.sortBy : 'custom',
        sortDir: p.sortDir === 'asc' ? 'asc' : 'desc',
      };
    }
  } catch {
    // ignore
  }
  return { viewMode: 'cards', sortBy: 'custom', sortDir: 'desc' };
}

export const RoomOccupancySummary: React.FC<RoomOccupancySummaryProps> = ({
  rooms,
  telemetryMap,
  history,
  selectedRoomId,
  generalSettings,
  viewMode: controlledViewMode,
  sortBy: controlledSortBy,
  sortDir: controlledSortDir,
  onChangeSummaryPrefs,
  onSelectRoom,
  onInspectRoom,
  onEditRoom,
  onReorderRooms,
}) => {
  const initialPref = useMemo(loadSummaryPrefs, []);
  const [localViewMode, setLocalViewMode] = useState<'cards' | 'table'>(initialPref.viewMode);
  const [localSortBy, setLocalSortBy] = useState<SortKey>(initialPref.sortBy);
  const [localSortDir, setLocalSortDir] = useState<SortDir>(initialPref.sortDir);

  const viewMode = controlledViewMode ?? localViewMode;
  const sortBy = controlledSortBy ?? localSortBy;
  const sortDir = controlledSortDir ?? localSortDir;

  const updateSummaryPrefs = (next: Partial<{ viewMode: 'cards' | 'table'; sortBy: SortKey; sortDir: SortDir }>) => {
    const merged = {
      viewMode: next.viewMode ?? viewMode,
      sortBy: next.sortBy ?? sortBy,
      sortDir: next.sortDir ?? sortDir,
    };
    setLocalViewMode(merged.viewMode);
    setLocalSortBy(merged.sortBy);
    setLocalSortDir(merged.sortDir);
    onChangeSummaryPrefs?.(merged);
  };

  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SUMMARY_PREF_KEY, JSON.stringify({ viewMode, sortBy, sortDir }));
    } catch {
      // ignore
    }
  }, [viewMode, sortBy, sortDir]);

  // Compute per-room stats including average occupancy over recorded history
  const roomRows = useMemo(() => {
    const rows = rooms.map((room) => {
      const tele = telemetryMap[room.id];
      const count = room.enabled ? tele?.personCount ?? 0 : 0;
      const occ = getOccupancyLevel(count, room.capacity, generalSettings);
      const remaining = room.capacity - count;
      const peak = Math.max(tele?.peakToday ?? 0, count);

      let avgCount = count;
      if (history.length > 0) {
        let sum = 0;
        let samples = 0;
        for (const h of history) {
          if (typeof h.byRoom[room.id] === 'number') {
            sum += h.byRoom[room.id];
            samples += 1;
          }
        }
        if (samples > 0) avgCount = sum / samples;
      }
      const avgPercent = Math.round((avgCount / Math.max(1, room.capacity)) * 100);

      return {
        room,
        tele,
        count,
        occ,
        remaining,
        peak,
        avgCount,
        avgPercent,
      };
    });

    if (sortBy === 'custom') {
      return rows;
    }

    const dir = sortDir === 'asc' ? 1 : -1;
    return rows.sort((a, b) => {
      let cmp = 0;
      switch (sortBy) {
        case 'name':
          cmp = a.room.name.localeCompare(b.room.name);
          break;
        case 'floor':
          cmp = a.room.floor.localeCompare(b.room.floor) || a.room.name.localeCompare(b.room.name);
          break;
        case 'count':
          cmp = a.count - b.count || a.occ.percent - b.occ.percent;
          break;
        case 'capacity':
          cmp = a.room.capacity - b.room.capacity;
          break;
        case 'remaining':
          cmp = a.remaining - b.remaining;
          break;
        case 'percent':
          cmp = a.occ.percent - b.occ.percent || a.count - b.count;
          break;
        case 'peak':
          cmp = a.peak - b.peak || a.avgPercent - b.avgPercent;
          break;
        case 'status':
          cmp = (STATUS_RANK[a.occ.level] ?? 0) - (STATUS_RANK[b.occ.level] ?? 0) || a.occ.percent - b.occ.percent;
          break;
      }
      return cmp * dir;
    });
  }, [rooms, telemetryMap, history, sortBy, sortDir, generalSettings]);

  // Compute per-floor summary so hierarchy Gedung -> Lantai -> Ruangan is clear
  const floorSummaries = useMemo(() => {
    const map = new Map<string, { floor: string; count: number; capacity: number; roomCount: number }>();
    for (const row of roomRows) {
      const key = row.room.floor || 'Lainnya';
      const cur = map.get(key) ?? { floor: key, count: 0, capacity: 0, roomCount: 0 };
      cur.count += row.count;
      cur.capacity += row.room.capacity;
      cur.roomCount += 1;
      map.set(key, cur);
    }
    return Array.from(map.values());
  }, [roomRows]);

  const handleHeaderSort = (key: Exclude<SortKey, 'custom'>) => {
    if (sortBy === key) {
      updateSummaryPrefs({ sortDir: sortDir === 'asc' ? 'desc' : 'asc' });
    } else {
      // Sensible default direction: text A-Z ascending, numeric metrics highest-first descending
      updateSummaryPrefs({
        sortBy: key,
        sortDir: key === 'name' || key === 'floor' ? 'asc' : 'desc',
      });
    }
  };

  const handleDropOnItem = (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      setDropTargetId(null);
      return;
    }

    // Reorder starting from the current displayed order so what the user drags matches visually
    const currentOrder = roomRows.map((r) => r.room.id);
    const fromIdx = currentOrder.indexOf(draggedId);
    const toIdx = currentOrder.indexOf(targetId);
    if (fromIdx !== -1 && toIdx !== -1) {
      const nextOrder = [...currentOrder];
      const [moved] = nextOrder.splice(fromIdx, 1);
      nextOrder.splice(toIdx, 0, moved);
      updateSummaryPrefs({ sortBy: 'custom' });
      onReorderRooms(nextOrder);
    }
    setDraggedId(null);
    setDropTargetId(null);
  };

  const renderSortIcon = (key: Exclude<SortKey, 'custom'>) => {
    if (sortBy !== key) {
      return <ArrowUpDown className="w-3 h-3 text-slate-600 group-hover/th:text-slate-300" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-cyan-400" />
    ) : (
      <ArrowDown className="w-3 h-3 text-cyan-400" />
    );
  };

  const unitLabel = generalSettings.unitPersonLabel || 'orang';
  const roomLabel = generalSettings.roomItemLabel || 'Ruangan';
  const floorLabel = generalSettings.floorItemLabel || 'Lantai';

  if (rooms.length === 0) return null;

  return (
    <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-400">
            <DoorOpen className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">
              {generalSettings.roomSummaryTitle || 'Okupansi per Ruangan'} ({rooms.length} {roomLabel})
            </h2>
            <p className="text-xs text-slate-400">
              {viewMode === 'cards'
                ? 'Seret (drag & drop) kartu untuk mengatur urutan sesuai keinginan, atau pilih urutan otomatis'
                : 'Klik judul kolom tabel untuk mengurutkan (A–Z / naik-turun), atau seret baris untuk urutan kustom'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Sort Selector */}
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-surface-950 border border-slate-800 text-xs">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
            <select
              value={sortBy}
              onChange={(e) => {
                const nextKey = e.target.value as SortKey;
                const nextDir: SortDir =
                  nextKey === 'name' || nextKey === 'floor'
                    ? 'asc'
                    : nextKey !== 'custom'
                    ? 'desc'
                    : sortDir;
                updateSummaryPrefs({ sortBy: nextKey, sortDir: nextDir });
              }}
              className="bg-transparent text-slate-200 text-xs focus:outline-none"
            >
              <option value="custom" className="bg-surface-900">Urut: Kustom (Drag & Drop)</option>
              <option value="percent" className="bg-surface-900">Urut: Okupansi %</option>
              <option value="count" className="bg-surface-900">Urut: Jumlah Orang</option>
              <option value="remaining" className="bg-surface-900">Urut: Sisa Slot</option>
              <option value="capacity" className="bg-surface-900">Urut: Kapasitas</option>
              <option value="peak" className="bg-surface-900">Urut: Puncak Hari Ini</option>
              <option value="status" className="bg-surface-900">Urut: Status</option>
              <option value="floor" className="bg-surface-900">Urut: Lantai</option>
              <option value="name" className="bg-surface-900">Urut: Nama Ruangan</option>
            </select>

            {sortBy !== 'custom' && (
              <button
                type="button"
                onClick={() => updateSummaryPrefs({ sortDir: sortDir === 'asc' ? 'desc' : 'asc' })}
                title={sortDir === 'asc' ? 'Urutan naik (klik untuk balik)' : 'Urutan turun (klik untuk balik)'}
                className="p-0.5 rounded hover:bg-slate-800 text-cyan-400"
              >
                {sortDir === 'asc' ? <ArrowUp className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>

          {/* View Mode Toggle */}
          <div className="flex items-center bg-surface-950 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => updateSummaryPrefs({ viewMode: 'cards' })}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
                viewMode === 'cards'
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Kartu
            </button>
            <button
              type="button"
              onClick={() => updateSummaryPrefs({ viewMode: 'table' })}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
                viewMode === 'table'
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <TableIcon className="w-3.5 h-3.5" />
              Tabel
            </button>
          </div>
        </div>
      </div>

      {/* Per-Floor Quick Strip */}
      {floorSummaries.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 mr-1">
            <Building2 className="w-3.5 h-3.5 text-slate-500" />
            Per {floorLabel}:
          </span>
          {floorSummaries.map((fl) => {
            const flOcc = getOccupancyLevel(fl.count, fl.capacity, generalSettings);
            return (
              <div
                key={fl.floor}
                className="inline-flex items-center gap-2 px-2.5 py-1 rounded-xl bg-surface-950 border border-slate-800 text-xs"
              >
                <span className="text-slate-300 font-medium">{fl.floor}</span>
                <span className="text-slate-500">({fl.roomCount} {roomLabel.toLowerCase()})</span>
                <span className="font-mono font-semibold text-white">
                  {fl.count}/{fl.capacity}
                </span>
                <span className={`px-1.5 py-0.5 rounded-md border text-[10px] font-semibold ${flOcc.badgeClass}`}>
                  {flOcc.percent}%
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Cards View (Draggable to reorder) */}
      {viewMode === 'cards' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {roomRows.map(({ room, tele, count, occ, remaining, peak, avgPercent }) => {
            const isSelected = selectedRoomId === room.id;
            const isDragging = draggedId === room.id;
            const isDropTarget = dropTargetId === room.id && draggedId !== room.id;

            return (
              <div
                key={room.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', room.id);
                  setDraggedId(room.id);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dropTargetId !== room.id) setDropTargetId(room.id);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  handleDropOnItem(room.id);
                }}
                onDragEnd={() => {
                  setDraggedId(null);
                  setDropTargetId(null);
                }}
                onClick={() => onSelectRoom(isSelected ? null : room.id)}
                className={`cursor-pointer rounded-xl p-3.5 border transition flex flex-col justify-between gap-2.5 ${
                  isDragging ? 'opacity-50 scale-[0.98]' : ''
                } ${
                  isDropTarget
                    ? 'bg-cyan-950/35 border-cyan-400 ring-2 ring-cyan-400/60'
                    : isSelected
                    ? 'bg-cyan-950/25 border-cyan-500/60 ring-1 ring-cyan-500/30'
                    : occ.level === 'full'
                    ? 'bg-rose-950/15 border-rose-500/40 hover:border-rose-500/70'
                    : 'bg-surface-950/90 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-1.5 min-w-0">
                    <span
                      title="Seret (drag & drop) untuk memindahkan urutan kartu"
                      className="mt-0.5 text-slate-600 hover:text-slate-300 cursor-grab active:cursor-grabbing shrink-0"
                    >
                      <GripVertical className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            !room.enabled
                              ? 'bg-slate-600'
                              : tele?.status === 'live'
                              ? 'bg-emerald-400'
                              : tele?.status === 'error'
                              ? 'bg-rose-500'
                              : 'bg-amber-400'
                          }`}
                        />
                        <h3 className="text-xs font-semibold text-white truncate">{room.name}</h3>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">{room.floor}</p>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold shrink-0 ${occ.badgeClass}`}
                  >
                    {occ.label}
                  </span>
                </div>

                {/* Big Occupancy % + Count */}
                <div className="flex items-end justify-between gap-2">
                  <div>
                    <div className="flex items-baseline gap-1">
                      <span className="text-2xl font-bold text-white tabular-nums leading-none">
                        {occ.percent}%
                      </span>
                      <span className="text-[11px] text-slate-400">terisi</span>
                    </div>
                    <p className="text-xs text-slate-300 mt-1 font-mono">
                      <strong className="text-cyan-300">{count}</strong> / {room.capacity} {unitLabel}
                    </p>
                  </div>

                  <div className="text-right text-[11px]">
                    <p
                      className={
                        remaining < 0
                          ? 'text-rose-400 font-semibold'
                          : remaining === 0
                          ? 'text-amber-300 font-medium'
                          : 'text-emerald-300'
                      }
                    >
                      {remaining < 0
                        ? `Lebih ${Math.abs(remaining)} org`
                        : remaining === 0
                        ? 'Slot habis'
                        : `Sisa ${remaining} slot`}
                    </p>
                    <p className="text-slate-500 mt-0.5">
                      Puncak: <span className="text-slate-300 font-mono">{peak}</span> · Rata²:{' '}
                      <span className="text-slate-300 font-mono">{avgPercent}%</span>
                    </p>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${occ.barClass}`}
                    style={{ width: `${Math.min(100, occ.percent)}%` }}
                  />
                </div>

                {/* Quick Actions */}
                <div className="flex items-center justify-between pt-1 border-t border-slate-800/80 text-[11px]">
                  <span className="text-slate-500">
                    {isSelected ? 'Ditampilkan di grafik tren' : 'Klik untuk lihat tren'}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectRoom(room);
                      }}
                      className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                    >
                      Detail
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditRoom(room);
                      }}
                      title="Pengaturan ruangan"
                      className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800"
                    >
                      <Settings2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Table View (Clickable Sortable Columns + Draggable Rows) */
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-950 text-slate-400 border-b border-slate-800 select-none">
              <tr>
                <th className="py-2.5 pl-2.5 pr-1 w-7" title="Seret baris untuk urutan kustom" />
                {(
                  [
                    { key: 'name', label: roomLabel },
                    { key: 'floor', label: floorLabel },
                    { key: 'count', label: 'Terdeteksi' },
                    { key: 'capacity', label: 'Kapasitas' },
                    { key: 'remaining', label: 'Sisa Slot' },
                    { key: 'percent', label: 'Okupansi (%)', extraClass: 'min-w-[160px]' },
                    { key: 'peak', label: 'Puncak / Rata²' },
                    { key: 'status', label: 'Status' },
                  ] as { key: Exclude<SortKey, 'custom'>; label: string; extraClass?: string }[]
                ).map((col) => (
                  <th
                    key={col.key}
                    onClick={() => handleHeaderSort(col.key)}
                    className={`py-2.5 px-3 font-medium cursor-pointer group/th hover:text-white transition ${
                      sortBy === col.key ? 'text-cyan-300' : ''
                    } ${col.extraClass ?? ''}`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {col.label}
                      {renderSortIcon(col.key)}
                    </span>
                  </th>
                ))}
                <th className="py-2.5 px-3 font-medium text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 bg-surface-950/50">
              {roomRows.map(({ room, count, occ, remaining, peak, avgPercent }) => {
                const isSelected = selectedRoomId === room.id;
                const isDragging = draggedId === room.id;
                const isDropTarget = dropTargetId === room.id && draggedId !== room.id;

                return (
                  <tr
                    key={room.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', room.id);
                      setDraggedId(room.id);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dropTargetId !== room.id) setDropTargetId(room.id);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleDropOnItem(room.id);
                    }}
                    onDragEnd={() => {
                      setDraggedId(null);
                      setDropTargetId(null);
                    }}
                    onClick={() => onSelectRoom(isSelected ? null : room.id)}
                    className={`cursor-pointer transition ${
                      isDragging ? 'opacity-40' : ''
                    } ${
                      isDropTarget
                        ? 'bg-cyan-500/20 outline outline-1 outline-cyan-400'
                        : isSelected
                        ? 'bg-cyan-950/30'
                        : 'hover:bg-slate-900/70'
                    }`}
                  >
                    <td
                      className="py-2.5 pl-2.5 pr-1 text-slate-600 hover:text-slate-300 cursor-grab active:cursor-grabbing"
                      title="Seret untuk mengubah urutan baris"
                    >
                      <GripVertical className="w-3.5 h-3.5" />
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-white">
                      <div className="flex items-center gap-2">
                        <Users className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                        <span>{room.name}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-400">{room.floor}</td>
                    <td className="py-2.5 px-3 font-mono font-bold text-white">{count} {unitLabel}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-300">{room.capacity} {unitLabel}</td>
                    <td className="py-2.5 px-3 font-mono">
                      <span
                        className={
                          remaining < 0
                            ? 'text-rose-400 font-semibold'
                            : remaining === 0
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                        }
                      >
                        {remaining < 0 ? `${remaining} (penuh)` : `${remaining} slot`}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${occ.barClass}`}
                            style={{ width: `${Math.min(100, occ.percent)}%` }}
                          />
                        </div>
                        <span className="font-mono font-semibold text-slate-200 w-10 text-right">
                          {occ.percent}%
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-300">
                      <span className="inline-flex items-center gap-1">
                        <TrendingUp className="w-3 h-3 text-slate-500" />
                        {peak} org
                      </span>
                      <span className="text-slate-500 ml-1.5">({avgPercent}%)</span>
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${occ.badgeClass}`}
                      >
                        {occ.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onInspectRoom(room);
                        }}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px]"
                      >
                        Detail
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
