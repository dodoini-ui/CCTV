import React from 'react';
import { X, Users, EyeOff, ShieldCheck, Activity, Settings2 } from 'lucide-react';
import type { RoomConfig, RoomTelemetry } from '../types';
import { getOccupancyLevel } from '../data/defaultRooms';
import { getSensitivityMeta } from '../services/personDetector';

interface SpotlightModalProps {
  room: RoomConfig | null;
  telemetry?: RoomTelemetry;
  globalThreshold: number;
  onClose: () => void;
  onEdit: (room: RoomConfig) => void;
}

export const SpotlightModal: React.FC<SpotlightModalProps> = ({
  room,
  telemetry,
  globalThreshold,
  onClose,
  onEdit,
}) => {
  if (!room) return null;

  const count = telemetry?.personCount ?? 0;
  const occ = getOccupancyLevel(count, room.capacity);
  const detections = telemetry?.detections ?? [];
  const belowDetections = telemetry?.belowThresholdDetections ?? [];
  const effectiveThreshold =
    typeof room.customSimilarityThreshold === 'number'
      ? room.customSimilarityThreshold
      : telemetry?.effectiveThreshold ?? globalThreshold;
  const sensMeta = getSensitivityMeta(effectiveThreshold);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl bg-surface-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              {room.name}
              <span className={`px-2 py-0.5 rounded-full border text-[11px] ${occ.badgeClass}`}>
                {occ.label}
              </span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {room.floor} · Sumber: <strong className="uppercase text-slate-300">{room.sourceType}</strong>
              {room.sourceType === 'rtsp' && room.rtspUrl ? ` (${room.rtspUrl})` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onEdit(room);
              }}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1.5"
            >
              <Settings2 className="w-3.5 h-3.5" />
              Edit Kamera
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-xl bg-surface-950 border border-slate-800">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <Users className="w-3.5 h-3.5 text-cyan-400" />
                Orang Terdeteksi
              </div>
              <p className="text-2xl font-bold text-white mt-1 tabular-nums">
                {count} <span className="text-xs font-normal text-slate-500">/ {room.capacity}</span>
              </p>
            </div>

            <div className="p-3 rounded-xl bg-surface-950 border border-slate-800">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <Activity className="w-3.5 h-3.5 text-amber-400" />
                Puncak Hari Ini
              </div>
              <p className="text-2xl font-bold text-white mt-1 tabular-nums">
                {telemetry?.peakToday ?? count}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-surface-950 border border-slate-800">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                Rata-rata Akurasi
              </div>
              <p className="text-2xl font-bold text-white mt-1 tabular-nums">
                {detections.length > 0 ? `${Math.round((telemetry?.avgConfidence ?? 0) * 100)}%` : '—'}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-surface-950 border border-slate-800">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                Non-Orang Diabaikan
              </div>
              <p className="text-2xl font-bold text-slate-300 mt-1 tabular-nums">
                {telemetry?.ignoredNonPersonCount ?? 0}
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-surface-950 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="space-y-0.5">
              <span className="text-slate-300">
                Ambang Kemiripan Manusia:{' '}
                <strong className="text-cyan-300 font-mono">
                  ≥{Math.round(effectiveThreshold * 100)}%
                </strong>{' '}
                ({typeof room.customSimilarityThreshold === 'number' ? 'Khusus ruangan ini' : 'Global'})
              </span>
              {typeof telemetry?.rawPersonCount === 'number' &&
                telemetry.rawPersonCount !== count && (
                  <p className="text-[11px] text-cyan-300/90">
                    Stabilisasi aktif: ditampilkan <strong>{count} orang</strong> (deteksi mentah frame ini:{' '}
                    {telemetry.rawPersonCount})
                  </p>
                )}
              <p className="text-[11px] text-slate-500">{sensMeta.description}</p>
            </div>
            <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-medium ${sensMeta.badgeClass}`}>
              {sensMeta.level}
            </span>
          </div>

          <div className="bg-surface-950 border border-slate-800 rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                Terdeteksi & Dihitung sebagai Okupansi (≥{Math.round(effectiveThreshold * 100)}%)
              </h3>
              <span className="text-[11px] text-slate-500">
                Resolusi: {telemetry?.sourceWidth ?? 0} × {telemetry?.sourceHeight ?? 0}px
              </span>
            </div>

            {detections.length === 0 ? (
              <p className="text-xs text-slate-500 py-5 text-center">
                Tidak ada objek dengan kemiripan manusia ≥{Math.round(effectiveThreshold * 100)}% pada frame saat ini.
              </p>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {detections.map((d, i) => (
                  <div key={d.id} className="py-2 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2.5">
                      <span className="w-6 h-6 rounded-lg bg-cyan-500/15 text-cyan-300 font-mono text-[11px] flex items-center justify-center">
                        #{i + 1}
                      </span>
                      <div>
                        <span className="font-medium text-slate-100">person</span>
                        <span className="text-slate-500 ml-2 font-mono text-[11px]">
                          x:{Math.round(d.bbox[0])}, y:{Math.round(d.bbox[1])}, w:{Math.round(d.bbox[2])}, h:{Math.round(d.bbox[3])}
                        </span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 font-mono text-[11px]">
                      Kemiripan {Math.round(d.score * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {belowDetections.length > 0 && (
            <div className="bg-surface-950 border border-amber-500/25 rounded-xl p-4">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold text-amber-300 uppercase tracking-wider">
                  Kandidat di Bawah Ambang — Tidak Dihitung ({belowDetections.length})
                </h3>
                <span className="text-[11px] text-slate-500">
                  Turunkan ambang jika ini orang asli
                </span>
              </div>
              <div className="divide-y divide-slate-800/80">
                {belowDetections.map((d, i) => (
                  <div key={d.id} className="py-1.5 flex items-center justify-between text-xs">
                    <span className="text-slate-400">
                      Kandidat #{i + 1} ·{' '}
                      <span className="font-mono text-[11px] text-slate-500">
                        x:{Math.round(d.bbox[0])}, y:{Math.round(d.bbox[1])}
                      </span>
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 font-mono text-[11px]">
                      Kemiripan {Math.round(d.score * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="text-[11px] text-slate-400">
            Status kamera: <span className="text-slate-200">{telemetry?.statusMessage || 'Siap'}</span>
          </p>
        </div>
      </div>
    </div>
  );
};
