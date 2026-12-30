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
  ScanFace,
  UserPlus,
  CheckSquare,
  Square,
} from 'lucide-react';
import type { IntrusionAlertRecord } from '../types';
import type { DispatchChannel } from '../services/reportDispatcher';

interface AlertsCenterProps {
  alerts: IntrusionAlertRecord[];
  canDelete?: boolean;
  onManualSendReport: (alert: IntrusionAlertRecord, channel: DispatchChannel) => Promise<void>;
  onOpenRoomLiveView: (roomId: string) => void;
  onRegisterFaceFromEvent?: (alert: IntrusionAlertRecord) => void;
  onAcknowledgeAlert: (alertId: string) => void;
  onAcknowledgeAll: () => void;
  onDeleteSelectedAlerts: (ids: string[]) => Promise<void>;
  onClearAlerts: () => void;
}

export const AlertsCenter: React.FC<AlertsCenterProps> = ({
  alerts,
  canDelete = true,
  onManualSendReport,
  onOpenRoomLiveView,
  onRegisterFaceFromEvent,
  onAcknowledgeAlert,
  onAcknowledgeAll,
  onDeleteSelectedAlerts,
  onClearAlerts,
}) => {
  const [filterKind, setFilterKind] = useState<
    'all' | 'restricted' | 'helmet' | 'new_face' | 'motion' | 'capacity' | 'unread'
  >('all');
  const [zoomSnapshot, setZoomSnapshot] = useState<IntrusionAlertRecord | null>(null);
  const [sendingAlertKey, setSendingAlertKey] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [deleting, setDeleting] = useState(false);

  const unreadCount = useMemo(() => alerts.filter((a) => !a.acknowledged).length, [alerts]);

  const filteredAlerts = useMemo(() => {
    return alerts.filter((a) => {
      if (filterKind === 'restricted') return a.kind === 'restricted';
      if (filterKind === 'helmet') return a.kind === 'helmet' || a.kind === 'ppe';
      if (filterKind === 'new_face') return a.kind === 'new_face';
      if (filterKind === 'motion') return a.kind === 'motion';
      if (filterKind === 'capacity') return a.kind === 'capacity';
      if (filterKind === 'unread') return !a.acknowledged;
      return true;
    });
  }, [alerts, filterKind]);

  const selectedVisibleIds = useMemo(
    () => filteredAlerts.filter((a) => selectedIds[a.id]).map((a) => a.id),
    [filteredAlerts, selectedIds]
  );

  const allSelectedIds = useMemo(
    () => alerts.filter((a) => selectedIds[a.id]).map((a) => a.id),
    [alerts, selectedIds]
  );

  const allFilteredSelected =
    filteredAlerts.length > 0 && selectedVisibleIds.length === filteredAlerts.length;

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedIds((prev) => {
        const next = { ...prev };
        filteredAlerts.forEach((a) => delete next[a.id]);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = { ...prev };
        filteredAlerts.forEach((a) => {
          next[a.id] = true;
        });
        return next;
      });
    }
  };

  const handleBulkDelete = async () => {
    const ids = allSelectedIds;
    if (ids.length === 0) return;
    if (!window.confirm(`Hapus ${ids.length} event yang dipilih secara permanen?`)) return;
    setDeleting(true);
    try {
      await onDeleteSelectedAlerts(ids);
      setSelectedIds({});
    } finally {
      setDeleting(false);
    }
  };

  const handleSingleDelete = async (id: string) => {
    setDeleting(true);
    try {
      await onDeleteSelectedAlerts([id]);
      setSelectedIds((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleExportAlertsCsv = () => {
    const headers = ['Waktu', 'Jenis', 'Ruangan', 'Lantai', 'Jumlah Orang', 'Kemiripan Maks (%)', 'Status', 'Pesan'];
    const rows = alerts.map((a) =>
      [
        new Date(a.timestamp).toISOString(),
        a.kind === 'restricted'
          ? 'RESTRICTED_AREA'
          : a.kind === 'ppe' || a.kind === 'helmet'
          ? 'WAJIB_APD_K3'
          : a.kind === 'new_face'
          ? 'NEW_FACE'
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
    link.download = `cctv-events-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Alert History with Persistent Storage & Multi-Select Delete */}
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
                  id: 'new_face',
                  label: `Wajah Baru (${alerts.filter((a) => a.kind === 'new_face').length})`,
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
                    ? tab.id === 'new_face'
                      ? 'bg-violet-500/20 border-violet-500/45 text-violet-200'
                      : 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                    : 'bg-surface-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canDelete && filteredAlerts.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectAllFiltered}
                className="px-2.5 py-1.5 rounded-xl bg-surface-950 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 flex items-center gap-1.5"
              >
                {allFilteredSelected ? (
                  <CheckSquare className="w-3.5 h-3.5 text-cyan-400" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-slate-500" />
                )}
                {allFilteredSelected ? 'Batal Pilih' : 'Pilih Semua'}
              </button>
            )}
            {canDelete && allSelectedIds.length > 0 && (
              <button
                type="button"
                disabled={deleting}
                onClick={handleBulkDelete}
                className="px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/50 text-xs text-rose-200 font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Hapus Terpilih ({allSelectedIds.length})
              </button>
            )}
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
            {canDelete && alerts.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`Hapus semua ${alerts.length} event yang tersimpan?`)) {
                    setSelectedIds({});
                    onClearAlerts();
                  }
                }}
                className="px-2.5 py-1.5 rounded-xl bg-surface-950 hover:bg-rose-500/15 border border-slate-800 hover:border-rose-500/35 text-xs text-slate-400 hover:text-rose-300 flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Bersihkan Semua
              </button>
            )}
          </div>
        </div>

        {filteredAlerts.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <ShieldCheck className="w-8 h-8 text-emerald-400/70 mx-auto" />
            <p className="text-xs text-slate-400">
              Belum ada event tersimpan pada filter ini. Semua event APD, Wajah Baru, & Restricted Area otomatis tersimpan di server.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[560px] overflow-y-auto pr-1">
            {filteredAlerts.map((alert) => {
              const isSelected = Boolean(selectedIds[alert.id]);
              const thumbSrc = alert.faceCropDataUrl || alert.snapshotDataUrl;
              return (
                <div
                  key={alert.id}
                  className={`p-3 rounded-xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 transition ${
                    isSelected
                      ? 'bg-cyan-950/35 border-cyan-400/70'
                      : !alert.acknowledged
                      ? alert.kind === 'restricted'
                        ? 'bg-rose-950/25 border-rose-500/50'
                        : alert.kind === 'new_face'
                        ? 'bg-violet-950/25 border-violet-500/50'
                        : alert.kind === 'motion'
                        ? 'bg-orange-950/25 border-orange-500/50'
                        : 'bg-amber-950/20 border-amber-500/40'
                      : 'bg-surface-950/70 border-slate-800/90 opacity-85'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => toggleSelectOne(alert.id)}
                        className="mt-1 text-slate-400 hover:text-cyan-300 shrink-0"
                        title="Pilih event untuk dihapus"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4 text-cyan-400" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                    )}

                    {thumbSrc ? (
                      <button
                        type="button"
                        onClick={() => setZoomSnapshot(alert)}
                        className={`${
                          alert.kind === 'new_face' ? 'w-16 h-16' : 'w-28 aspect-video'
                        } rounded-lg overflow-hidden border bg-black shrink-0 hover:opacity-90 transition ${
                          alert.kind === 'new_face'
                            ? 'border-violet-500/50'
                            : alert.kind === 'motion'
                            ? 'border-orange-500/50'
                            : 'border-rose-500/40'
                        }`}
                        title="Klik untuk memperbesar foto bukti"
                      >
                        <img
                          src={thumbSrc}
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
                            : alert.kind === 'new_face'
                            ? 'bg-violet-500/20 text-violet-400'
                            : alert.kind === 'motion'
                            ? 'bg-orange-500/20 text-orange-400'
                            : 'bg-amber-500/20 text-amber-400'
                        }`}
                      >
                        {alert.kind === 'restricted' ? (
                          <ShieldAlert className="w-5 h-5" />
                        ) : alert.kind === 'new_face' ? (
                          <ScanFace className="w-5 h-5" />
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
                              : alert.kind === 'new_face'
                              ? 'bg-violet-500/25 text-violet-200 border border-violet-500/45'
                              : alert.kind === 'helmet' || alert.kind === 'ppe'
                              ? 'bg-amber-500/25 text-amber-200 border border-amber-400/50'
                              : alert.kind === 'motion'
                              ? 'bg-orange-500/25 text-orange-200 border border-orange-500/40'
                              : 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                          }`}
                        >
                          {alert.kind === 'restricted'
                            ? 'Restricted Area'
                            : alert.kind === 'new_face'
                            ? 'Wajah Baru'
                            : alert.kind === 'helmet' || alert.kind === 'ppe'
                            ? 'Wajib APD / K3'
                            : alert.kind === 'motion'
                            ? 'Deteksi Gerakan'
                            : 'Kapasitas'}
                        </span>
                        <span className="text-xs font-semibold text-white">{alert.roomName}</span>
                        <span className="text-[11px] text-slate-500">({alert.floor})</span>
                        {alert.registeredPersonName && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-semibold">
                            Terdaftar: {alert.registeredPersonName}
                          </span>
                        )}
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
                    {alert.kind === 'new_face' &&
                      !alert.registeredPersonId &&
                      onRegisterFaceFromEvent &&
                      canDelete && (
                        <button
                          type="button"
                          onClick={() => onRegisterFaceFromEvent(alert)}
                          className="px-2.5 py-1.5 rounded-lg bg-violet-500 hover:bg-violet-400 text-white text-xs font-semibold flex items-center gap-1"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          Daftarkan Wajah
                        </button>
                      )}
                    {(alert.kind === 'restricted' ||
                      alert.kind === 'ppe' ||
                      alert.kind === 'helmet' ||
                      alert.kind === 'new_face') && (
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
                        Ditinjau
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => handleSingleDelete(alert.id)}
                        title="Hapus event ini"
                        className="p-1.5 rounded-lg bg-surface-950 hover:bg-rose-500/20 border border-slate-800 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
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
                  Bukti Event — {zoomSnapshot.roomName}
                </h3>
                <p className="text-xs text-slate-400">
                  {new Date(zoomSnapshot.timestamp).toLocaleString('id-ID')} · {zoomSnapshot.message}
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
            <div className="bg-black p-2 flex flex-col sm:flex-row items-center justify-center gap-3">
              {zoomSnapshot.faceCropDataUrl && (
                <img
                  src={zoomSnapshot.faceCropDataUrl}
                  alt="Crop wajah"
                  className="w-36 h-36 object-cover rounded-xl border border-violet-500/50 shrink-0"
                />
              )}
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
