import React, { useMemo, useState } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  CheckCheck,
  Trash2,
  Download,
  Eye,
  X,
  AlertTriangle,
  Activity,
  Send,
  MessageCircle,
  HardHat,
} from 'lucide-react';
import type { IntrusionAlertRecord } from '../types';
import type { DispatchChannel } from '../services/reportDispatcher';

interface AlertsCenterProps {
  alerts: IntrusionAlertRecord[];
  onManualSendReport: (alert: IntrusionAlertRecord, channel: DispatchChannel) => Promise<void>;
  onOpenRoomLiveView: (roomId: string) => void;
  onAcknowledgeAlert: (alertId: string) => void;
  onAcknowledgeAll: () => void;
  onClearAlerts: () => void;
}

export const AlertsCenter: React.FC<AlertsCenterProps> = ({
  alerts,
  onManualSendReport,
  onOpenRoomLiveView,
  onAcknowledgeAlert,
  onAcknowledgeAll,
  onClearAlerts,
}) => {
  const [filterKind, setFilterKind] = useState<'all' | 'restricted' | 'helmet' | 'motion' | 'capacity' | 'unread'>('all');
  const [zoomSnapshot, setZoomSnapshot] = useState<IntrusionAlertRecord | null>(null);
  const [sendingAlertKey, setSendingAlertKey] = useState<string | null>(null);

  const unreadCount = useMemo(() => alerts.filter((a) => !a.acknowledged).length, [alerts]);

  const filteredAlerts = useMemo(() => {
    return alerts.filter((a) => {
      if (filterKind === 'restricted') return a.kind === 'restricted';
      if (filterKind === 'helmet') return a.kind === 'helmet' || a.kind === 'ppe';
      if (filterKind === 'motion') return a.kind === 'motion';
      if (filterKind === 'capacity') return a.kind === 'capacity';
      if (filterKind === 'unread') return !a.acknowledged;
      return true;
    });
  }, [alerts, filterKind]);

  const handleExportAlertsCsv = () => {
    const headers = ['Waktu', 'Jenis', 'Ruangan', 'Lantai', 'Jumlah Orang', 'Kemiripan Maks (%)', 'Status', 'Pesan'];
    const rows = alerts.map((a) =>
      [
        new Date(a.timestamp).toISOString(),
        a.kind === 'restricted'
          ? 'RESTRICTED_AREA'
          : a.kind === 'ppe' || a.kind === 'helmet'
          ? 'WAJIB_APD_K3'
          : a.kind === 'motion'
          ? 'MOTION_DETECTION'
          : 'CAPACITY',
        `"${a.roomName.replace(/"/g, '""')}"`,
        `"${a.floor.replace(/"/g, '""')}"`,
        a.personCount,
        Math.round(a.maxConfidence * 100),
        a.acknowledged ? 'DITINJAU' : 'BELUM_DITINJAU',
        `"${a.message.replace(/"/g, '""')}"`,
      ].join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `restricted-alerts-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Alert History with Evidence Snapshots */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `Semua (${alerts.length})` },
                {
                  id: 'restricted',
                  label: `Restricted Area (${alerts.filter((a) => a.kind === 'restricted').length})`,
                },
                {
                  id: 'helmet',
                  label: `Wajib APD (${alerts.filter((a) => a.kind === 'helmet' || a.kind === 'ppe').length})`,
                },
                {
                  id: 'motion',
                  label: `Deteksi Gerakan (${alerts.filter((a) => a.kind === 'motion').length})`,
                },
                {
                  id: 'capacity',
                  label: `Kapasitas (${alerts.filter((a) => a.kind === 'capacity').length})`,
                },
                { id: 'unread', label: `Belum Ditinjau (${unreadCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterKind(tab.id)}
                className={`px-2.5 py-1 rounded-xl text-xs font-medium border transition ${
                  filterKind === tab.id
                    ? 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                    : 'bg-surface-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onAcknowledgeAll}
                className="px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs text-emerald-200 flex items-center gap-1.5"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Tandai Semua Ditinjau
              </button>
            )}
            <button
              type="button"
              onClick={handleExportAlertsCsv}
              disabled={alerts.length === 0}
              className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-xs text-slate-200 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            {alerts.length > 0 && (
              <button
                type="button"
                onClick={onClearAlerts}
                className="px-2.5 py-1.5 rounded-xl bg-surface-950 hover:bg-rose-500/15 border border-slate-800 hover:border-rose-500/35 text-xs text-slate-400 hover:text-rose-300 flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Bersihkan
              </button>
            )}
          </div>
        </div>

        {filteredAlerts.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <ShieldCheck className="w-8 h-8 text-emerald-400/70 mx-auto" />
            <p className="text-xs text-slate-400">
              Belum ada peringatan pada filter ini. Kamera Restricted Area sedang memantau di latar belakang.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
            {filteredAlerts.map((alert) => (
              <div
                key={alert.id}
                className={`p-3 rounded-xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 transition ${
                  !alert.acknowledged
                    ? alert.kind === 'restricted'
                      ? 'bg-rose-950/25 border-rose-500/50'
                      : alert.kind === 'motion'
                      ? 'bg-orange-950/25 border-orange-500/50'
                      : 'bg-amber-950/20 border-amber-500/40'
                    : 'bg-surface-950/70 border-slate-800/90 opacity-80'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  {alert.snapshotDataUrl ? (
                    <button
                      type="button"
                      onClick={() => setZoomSnapshot(alert)}
                      className={`w-28 aspect-video rounded-lg overflow-hidden border bg-black shrink-0 hover:opacity-90 transition ${
                        alert.kind === 'motion' ? 'border-orange-500/50' : 'border-rose-500/40'
                      }`}
                      title="Klik untuk memperbesar foto bukti"
                    >
                      <img
                        src={alert.snapshotDataUrl}
                        alt={`Bukti ${alert.roomName}`}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ) : (
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        alert.kind === 'restricted'
                          ? 'bg-rose-500/20 text-rose-400'
                          : alert.kind === 'motion'
                          ? 'bg-orange-500/20 text-orange-400'
                          : 'bg-amber-500/20 text-amber-400'
                      }`}
                    >
                      {alert.kind === 'restricted' ? (
                        <ShieldAlert className="w-5 h-5" />
                      ) : alert.kind === 'helmet' || alert.kind === 'ppe' ? (
                        <HardHat className="w-5 h-5" />
                      ) : alert.kind === 'motion' ? (
                        <Activity className="w-5 h-5" />
                      ) : (
                        <AlertTriangle className="w-5 h-5" />
                      )}
                    </div>
                  )}

                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          alert.kind === 'restricted'
                            ? 'bg-rose-500/25 text-rose-200 border border-rose-500/40'
                            : alert.kind === 'helmet' || alert.kind === 'ppe'
                            ? 'bg-amber-500/25 text-amber-200 border border-amber-400/50'
                            : alert.kind === 'motion'
                            ? 'bg-orange-500/25 text-orange-200 border border-orange-500/40'
                            : 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                        }`}
                      >
                        {alert.kind === 'restricted'
                          ? 'Restricted Area'
                          : alert.kind === 'helmet' || alert.kind === 'ppe'
                          ? 'Wajib APD / K3'
                          : alert.kind === 'motion'
                          ? 'Deteksi Gerakan'
                          : 'Kapasitas'}
                      </span>
                      <span className="text-xs font-semibold text-white">{alert.roomName}</span>
                      <span className="text-[11px] text-slate-500">({alert.floor})</span>
                      {!alert.acknowledged && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-600 text-[9px] font-bold text-white uppercase">
                          Baru
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-300">{alert.message}</p>
                    <p className="text-[11px] text-slate-500 font-mono">
                      {new Date(alert.timestamp).toLocaleString('id-ID')}
                      {alert.maxConfidence > 0
                        ? ` · Kemiripan maks: ${Math.round(alert.maxConfidence * 100)}%`
                        : ''}
                    </p>
                    {alert.deliveryStatus && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {alert.deliveryStatus.telegram && (
                          <span
                            title={alert.deliveryStatus.telegram.message}
                            className={`px-1.5 py-0.5 rounded text-[10px] border ${
                              alert.deliveryStatus.telegram.ok
                                ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                                : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                            }`}
                          >
                            Telegram {alert.deliveryStatus.telegram.ok ? '✓' : '✗'}
                          </span>
                        )}
                        {alert.deliveryStatus.whatsapp && (
                          <span
                            title={alert.deliveryStatus.whatsapp.message}
                            className={`px-1.5 py-0.5 rounded text-[10px] border ${
                              alert.deliveryStatus.whatsapp.ok
                                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                            }`}
                          >
                            WA {alert.deliveryStatus.whatsapp.ok ? '✓' : '✗'}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0 self-end sm:self-center">
                  {alert.kind === 'restricted' && (
                    <>
                      <button
                        type="button"
                        disabled={sendingAlertKey === `${alert.id}-telegram`}
                        onClick={async () => {
                          setSendingAlertKey(`${alert.id}-telegram`);
                          await onManualSendReport(alert, 'telegram');
                          setSendingAlertKey(null);
                        }}
                        title="Kirim screenshot ini ke Telegram"
                        className="px-2 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-[11px] text-sky-200 flex items-center gap-1 disabled:opacity-50"
                      >
                        <Send className="w-3 h-3" />
                        Telegram
                      </button>
                      <button
                        type="button"
                        disabled={sendingAlertKey === `${alert.id}-whatsapp`}
                        onClick={async () => {
                          setSendingAlertKey(`${alert.id}-whatsapp`);
                          await onManualSendReport(alert, 'whatsapp');
                          setSendingAlertKey(null);
                        }}
                        title="Kirim screenshot ini ke WhatsApp"
                        className="px-2 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[11px] text-emerald-200 flex items-center gap-1 disabled:opacity-50"
                      >
                        <MessageCircle className="w-3 h-3" />
                        WA
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenRoomLiveView(alert.roomId)}
                    className="px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-xs text-cyan-200 flex items-center gap-1"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Live View
                  </button>
                  {!alert.acknowledged && (
                    <button
                      type="button"
                      onClick={() => onAcknowledgeAlert(alert.id)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200"
                    >
                      Tandai Ditinjau
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Evidence Snapshot Lightbox */}
      {zoomSnapshot && (
        <div
          onClick={() => setZoomSnapshot(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-surface-900 border border-rose-500/40 rounded-2xl overflow-hidden shadow-2xl"
          >
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Bukti Deteksi Restricted Area — {zoomSnapshot.roomName}
                </h3>
                <p className="text-xs text-slate-400">
                  {new Date(zoomSnapshot.timestamp).toLocaleString('id-ID')} · {zoomSnapshot.personCount} orang terdeteksi
                </p>
              </div>
              <button
                type="button"
                onClick={() => setZoomSnapshot(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-black p-2">
              {zoomSnapshot.snapshotDataUrl && (
                <img
                  src={zoomSnapshot.snapshotDataUrl}
                  alt={zoomSnapshot.roomName}
                  decoding="async"
                  className="w-full max-h-[65vh] object-contain rounded"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
