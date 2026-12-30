import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ScanFace,
  UserPlus,
  Upload,
  Camera,
  Trash2,
  Check,
  X,
  Search,
  Sparkles,
  Users,
  Edit3,
  Plus,
  Loader2,
  CheckSquare,
  Square,
  Eye,
  Cpu,
} from 'lucide-react';
import type {
  FaceEngineStatus,
  FacePerson,
  IntrusionAlertRecord,
  PersonBox,
  RoomConfig,
} from '../types';
import {
  addFaceSampleApi,
  captureRtspFacePreviewApi,
  convertImageFileToJpegDataUrl,
  deleteFacePersonApi,
  deleteFaceSampleApi,
  downloadDefaultFaceModelsApi,
  fetchFacePersonsApi,
  INITIAL_FACE_STATUS,
  registerFacePersonApi,
  removeFaceOnnxModelApi,
  updateFacePersonApi,
  uploadFaceOnnxModelApi,
} from '../services/faceApi';
import { detectPersonsOnly } from '../services/personDetector';

interface FaceRecognitionViewProps {
  rooms: RoomConfig[];
  alerts: IntrusionAlertRecord[];
  canEdit: boolean;
  onToggleRoomFaceRec: (roomId: string) => void;
  onOpenRoomLiveView: (roomId: string) => void;
  onDeleteEvents: (ids: string[]) => Promise<void>;
  onEventRegistered: (eventId: string, personId: string, personName: string) => void;
  initialEventToRegister?: IntrusionAlertRecord | null;
  onClearInitialEvent?: () => void;
}

export const FaceRecognitionView: React.FC<FaceRecognitionViewProps> = ({
  rooms,
  alerts,
  canEdit,
  onToggleRoomFaceRec,
  onOpenRoomLiveView,
  onDeleteEvents,
  onEventRegistered,
  initialEventToRegister,
  onClearInitialEvent,
}) => {
  const [subTab, setSubTab] = useState<'registry' | 'register' | 'unregistered'>('registry');
  const [persons, setPersons] = useState<FacePerson[]>([]);
  const [status, setStatus] = useState<FaceEngineStatus>(INITIAL_FACE_STATUS);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Registration form state
  const [captureMode, setCaptureMode] = useState<'upload' | 'cctv'>('upload');
  const [selectedRoomId, setSelectedRoomId] = useState<string>(() => rooms[0]?.id || '');
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [previewDims, setPreviewDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [detectedBoxes, setDetectedBoxes] = useState<PersonBox[]>([]);
  const [selectedBoxIdx, setSelectedBoxIdx] = useState<number>(-1); // -1 = full portrait crop
  const [capturing, setCapturing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [regTargetMode, setRegTargetMode] = useState<'new' | 'existing'>('new');
  const [targetPersonId, setTargetPersonId] = useState<string>('');
  const [regName, setRegName] = useState('');
  const [regDept, setRegDept] = useState('');
  const [regNotes, setRegNotes] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onnxInputRef = useRef<HTMLInputElement | null>(null);

  // Edit person modal
  const [editingPerson, setEditingPerson] = useState<FacePerson | null>(null);
  const [editName, setEditName] = useState('');
  const [editDept, setEditDept] = useState('');
  const [editNotes, setEditNotes] = useState('');

  // Quick-register from captured new_face event modal
  const [registeringEvent, setRegisteringEvent] = useState<IntrusionAlertRecord | null>(null);
  const [evTargetMode, setEvTargetMode] = useState<'new' | 'existing'>('new');
  const [evTargetPersonId, setEvTargetPersonId] = useState('');
  const [evName, setEvName] = useState('');
  const [evDept, setEvDept] = useState('');
  const [evNotes, setEvNotes] = useState('');
  const [evSubmitting, setEvSubmitting] = useState(false);

  // Multi-select for unregistered new_face events
  const [selectedEventIds, setSelectedEventIds] = useState<Record<string, boolean>>({});
  const [deletingEvents, setDeletingEvents] = useState(false);

  const newFaceEvents = useMemo(
    () => alerts.filter((a) => a.kind === 'new_face'),
    [alerts]
  );

  const unregisteredCount = useMemo(
    () => newFaceEvents.filter((e) => !e.registeredPersonId).length,
    [newFaceEvents]
  );

  const loadPersons = async () => {
    setLoading(true);
    const res = await fetchFacePersonsApi();
    if (res.ok) {
      setPersons(res.persons);
      setStatus(res.status);
    }
    setLoading(false);
  };

  useEffect(() => {
    loadPersons();
  }, []);

  // Poll while UltraFace + ArcFace ONNX models are downloading
  useEffect(() => {
    if (status.downloadState?.status !== 'downloading') return;
    const t = setInterval(() => {
      fetchFacePersonsApi().then((res) => {
        if (res.ok) {
          setPersons(res.persons);
          setStatus(res.status);
        }
      });
    }, 2000);
    return () => clearInterval(t);
  }, [status.downloadState?.status]);

  useEffect(() => {
    if (!selectedRoomId && rooms.length > 0) {
      setSelectedRoomId(rooms[0].id);
    }
  }, [rooms, selectedRoomId]);

  useEffect(() => {
    if (initialEventToRegister) {
      setRegisteringEvent(initialEventToRegister);
      setEvTargetMode('new');
      setEvName('');
      setEvDept('');
      setEvNotes(`Terdeteksi di ${initialEventToRegister.roomName}`);
      setSubTab('unregistered');
      onClearInitialEvent?.();
    }
  }, [initialEventToRegister, onClearInitialEvent]);

  const analyzePreviewImage = async (dataUrl: string) => {
    setPreviewDataUrl(dataUrl);
    setDetectedBoxes([]);
    setSelectedBoxIdx(-1);

    const img = new Image();
    img.onload = async () => {
      const w = img.naturalWidth || 640;
      const h = img.naturalHeight || 480;
      setPreviewDims({ w, h });
      try {
        const res = await detectPersonsOnly(img, 0.35, 'mobilenet_v2');
        if (res.persons.length > 0) {
          setDetectedBoxes(res.persons);
          // For CCTV wide frames, auto-select the largest detected person
          if (captureMode === 'cctv') {
            setSelectedBoxIdx(0);
          }
        }
      } catch {
        // AI detector may not be loaded yet; full portrait crop still works
      }
    };
    img.src = dataUrl;
  };

  const handleUploadPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    try {
      const dataUrl = await convertImageFileToJpegDataUrl(file, 960);
      await analyzePreviewImage(dataUrl);
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal membaca file foto.',
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCaptureFromCctv = async () => {
    const room = rooms.find((r) => r.id === selectedRoomId);
    if (!room) {
      setFeedback({ ok: false, text: 'Pilih kamera CCTV terlebih dahulu.' });
      return;
    }
    setFeedback(null);
    setCapturing(true);
    try {
      if (room.sourceType === 'rtsp' && room.rtspUrl.trim()) {
        const res = await captureRtspFacePreviewApi(room.rtspUrl.trim());
        if (!res.ok || !res.imageDataUrl) {
          setFeedback({ ok: false, text: res.error || 'Gagal mengambil frame dari kamera RTSP.' });
        } else {
          await analyzePreviewImage(res.imageDataUrl);
          setFeedback({
            ok: true,
            text: `Frame berhasil dicapture dari ${room.name}. Pilih kotak orang jika ada lebih dari 1 orang.`,
          });
        }
      } else if (room.sourceType === 'webcam') {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: room.webcamDeviceId ? { deviceId: { exact: room.webcamDeviceId } } : true,
          audio: false,
        });
        const video = document.createElement('video');
        video.srcObject = stream;
        video.muted = true;
        await video.play();
        await new Promise((r) => setTimeout(r, 350));
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth || 640;
        canvas.height = video.videoHeight || 480;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
        stream.getTracks().forEach((t) => t.stop());
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        await analyzePreviewImage(dataUrl);
        setFeedback({ ok: true, text: `Frame berhasil dicapture dari Webcam (${room.name}).` });
      } else {
        setFeedback({
          ok: false,
          text: `Kamera "${room.name}" bertipe ${room.sourceType.toUpperCase()}. Gunakan kamera RTSP/Webcam atau unggah foto langsung.`,
        });
      }
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal capture frame CCTV.',
      });
    } finally {
      setCapturing(false);
    }
  };

  const handleSubmitRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!previewDataUrl) {
      setFeedback({ ok: false, text: 'Unggah foto atau capture dari CCTV terlebih dahulu.' });
      return;
    }

    const chosenBox =
      selectedBoxIdx >= 0 && detectedBoxes[selectedBoxIdx]
        ? detectedBoxes[selectedBoxIdx].bbox
        : undefined;

    setSubmitting(true);
    setFeedback(null);
    try {
      if (regTargetMode === 'existing') {
        if (!targetPersonId) {
          setFeedback({ ok: false, text: 'Pilih orang yang ingin ditambahkan sample fotonya.' });
          return;
        }
        const res = await addFaceSampleApi(targetPersonId, {
          imageBase64: previewDataUrl,
          cropBox: chosenBox,
          srcW: previewDims.w,
          srcH: previewDims.h,
          isPersonBox: Boolean(chosenBox),
          source: captureMode,
        });
        if (!res.ok || !res.person) {
          setFeedback({ ok: false, text: res.error || 'Gagal menambah sample wajah.' });
          return;
        }
        setPersons((prev) => prev.map((p) => (p.id === res.person!.id ? res.person! : p)));
        if (res.status) setStatus(res.status);
        setFeedback({
          ok: true,
          text: `Sample wajah berhasil ditambahkan ke ${res.person.name}.`,
        });
        setPreviewDataUrl(null);
        setDetectedBoxes([]);
        setSelectedBoxIdx(-1);
        setSubTab('registry');
      } else {
        if (!regName.trim()) {
          setFeedback({ ok: false, text: 'Nama orang wajib diisi.' });
          return;
        }
        const res = await registerFacePersonApi({
          name: regName.trim(),
          department: regDept.trim(),
          notes: regNotes.trim(),
          imageBase64: previewDataUrl,
          cropBox: chosenBox,
          srcW: previewDims.w,
          srcH: previewDims.h,
          isPersonBox: Boolean(chosenBox),
          source: captureMode,
        });
        if (!res.ok || !res.person) {
          setFeedback({ ok: false, text: res.error || 'Gagal mendaftarkan wajah.' });
          return;
        }
        setPersons((prev) => [res.person!, ...prev]);
        if (res.status) setStatus(res.status);
        setFeedback({
          ok: true,
          text: `"${res.person.name}" berhasil didaftarkan ke database Face Recognition.`,
        });
        setRegName('');
        setRegDept('');
        setRegNotes('');
        setPreviewDataUrl(null);
        setDetectedBoxes([]);
        setSelectedBoxIdx(-1);
        setSubTab('registry');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEditPerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPerson || !editName.trim()) return;
    const res = await updateFacePersonApi(editingPerson.id, {
      name: editName.trim(),
      department: editDept.trim(),
      notes: editNotes.trim(),
    });
    if (res.ok && res.person) {
      setPersons((prev) => prev.map((p) => (p.id === res.person!.id ? res.person! : p)));
      setEditingPerson(null);
      setFeedback({ ok: true, text: `Data "${res.person.name}" diperbarui.` });
    } else {
      setFeedback({ ok: false, text: res.error || 'Gagal memperbarui data.' });
    }
  };

  const handleDeletePerson = async (person: FacePerson) => {
    if (!window.confirm(`Hapus "${person.name}" dan semua sample wajahnya?`)) return;
    const res = await deleteFacePersonApi(person.id);
    if (res.ok) {
      setPersons((prev) => prev.filter((p) => p.id !== person.id));
      if (res.status) setStatus(res.status);
      setFeedback({ ok: true, text: `"${person.name}" telah dihapus.` });
    }
  };

  const handleDeleteSample = async (personId: string, sampleId: string) => {
    const res = await deleteFaceSampleApi(personId, sampleId);
    if (res.ok && res.person) {
      setPersons((prev) => prev.map((p) => (p.id === res.person!.id ? res.person! : p)));
      if (res.status) setStatus(res.status);
    }
  };

  const handleRegisterFromEventSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!registeringEvent) return;
    const imgSrc = registeringEvent.faceCropDataUrl || registeringEvent.snapshotDataUrl;
    if (!imgSrc) {
      setFeedback({ ok: false, text: 'Foto wajah dari event tidak tersedia.' });
      return;
    }

    setEvSubmitting(true);
    try {
      if (evTargetMode === 'existing') {
        if (!evTargetPersonId) return;
        const res = await addFaceSampleApi(evTargetPersonId, {
          imageBase64: imgSrc,
          source: 'event',
          eventId: registeringEvent.id,
        });
        if (res.ok && res.person) {
          setPersons((prev) => prev.map((p) => (p.id === res.person!.id ? res.person! : p)));
          if (res.status) setStatus(res.status);
          onEventRegistered(registeringEvent.id, res.person.id, res.person.name);
          setFeedback({
            ok: true,
            text: `Wajah baru ditambahkan sebagai sample untuk ${res.person.name}.`,
          });
          setRegisteringEvent(null);
        } else {
          setFeedback({ ok: false, text: res.error || 'Gagal menyimpan sample.' });
        }
      } else {
        if (!evName.trim()) return;
        const res = await registerFacePersonApi({
          name: evName.trim(),
          department: evDept.trim(),
          notes: evNotes.trim(),
          imageBase64: imgSrc,
          source: 'event',
          eventId: registeringEvent.id,
        });
        if (res.ok && res.person) {
          setPersons((prev) => [res.person!, ...prev]);
          if (res.status) setStatus(res.status);
          onEventRegistered(registeringEvent.id, res.person.id, res.person.name);
          setFeedback({
            ok: true,
            text: `Wajah baru berhasil didaftarkan sebagai "${res.person.name}".`,
          });
          setRegisteringEvent(null);
        } else {
          setFeedback({ ok: false, text: res.error || 'Gagal mendaftarkan wajah baru.' });
        }
      }
    } finally {
      setEvSubmitting(false);
    }
  };

  const handleUploadOnnxModel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback({ ok: true, text: `Mengunggah model ${file.name}...` });
    const res = await uploadFaceOnnxModelApi(file);
    if (res.ok && res.status) {
      setStatus(res.status);
      setFeedback({ ok: true, text: `Model ONNX Face Recognition (${file.name}) aktif!` });
    } else {
      setFeedback({ ok: false, text: res.error || 'Gagal memuat model ONNX.' });
    }
    if (onnxInputRef.current) onnxInputRef.current.value = '';
  };

  const filteredPersons = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return persons;
    return persons.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.department || '').toLowerCase().includes(q) ||
        (p.notes || '').toLowerCase().includes(q)
    );
  }, [persons, searchQuery]);

  const selectedEventIdList = useMemo(
    () => newFaceEvents.filter((e) => selectedEventIds[e.id]).map((e) => e.id),
    [newFaceEvents, selectedEventIds]
  );

  const allNewFaceSelected =
    newFaceEvents.length > 0 && selectedEventIdList.length === newFaceEvents.length;

  const handleBulkDeleteNewFaces = async () => {
    if (selectedEventIdList.length === 0) return;
    if (!window.confirm(`Hapus ${selectedEventIdList.length} event wajah baru terpilih?`)) return;
    setDeletingEvents(true);
    try {
      await onDeleteEvents(selectedEventIdList);
      setSelectedEventIds({});
    } finally {
      setDeletingEvents(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top KPI & Engine Bar */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-400">Orang Terdaftar</p>
            <p className="text-2xl font-bold text-white mt-0.5 tabular-nums">
              {status.registeredCount}
            </p>
            <p className="text-[11px] text-cyan-400 mt-0.5">{status.totalSamples} total sample wajah</p>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-cyan-500/15 text-cyan-400 flex items-center justify-center">
            <Users className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-400">Wajah Baru (Belum Terdaftar)</p>
            <p className="text-2xl font-bold text-white mt-0.5 tabular-nums">{unregisteredCount}</p>
            <p className="text-[11px] text-violet-300 mt-0.5">
              {newFaceEvents.length} total event wajah baru tersimpan
            </p>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-violet-500/15 text-violet-400 flex items-center justify-center">
            <Sparkles className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs text-slate-400">Face AI Engine</p>
            <p className="text-sm font-bold text-white mt-0.5 truncate">
              {status.onnxModelLoaded && status.detectorLoaded
                ? 'UltraFace + ArcFace ONNX'
                : status.onnxModelLoaded
                ? `ArcFace ONNX`
                : 'Built-in Fallback'}
            </p>
            <p className="text-[11px] text-emerald-400 mt-0.5 truncate">
              {status.downloadState?.status === 'downloading'
                ? status.downloadState.step || 'Mengunduh model AI...'
                : status.onnxModelLoaded && status.detectorLoaded
                ? `Akurasi Tinggi · Ambang ${Math.round(status.defaultThreshold * 100)}%`
                : `Ambang ${Math.round(status.defaultThreshold * 100)}% · Klik Unduh AI`}
            </p>
            {canEdit &&
              (!status.onnxModelLoaded || !status.detectorLoaded) &&
              status.downloadState?.status !== 'downloading' && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await downloadDefaultFaceModelsApi();
                    if (res.ok && res.status) setStatus(res.status);
                  }}
                  className="mt-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/45 text-[10px] font-semibold text-emerald-200"
                >
                  Unduh UltraFace + ArcFace (~15 MB)
                </button>
              )}
          </div>
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
            {status.downloadState?.status === 'downloading' ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <ScanFace className="w-5 h-5" />
            )}
          </div>
        </div>
      </section>

      {/* Active Camera Face Recognition Toggles */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
              <Camera className="w-4 h-4 text-violet-400" />
              Kamera Aktif Face Recognition
            </h3>
            <p className="text-[11px] text-slate-400">
              Aktifkan Face Recognition per kamera CCTV agar sistem mengenali orang terdaftar & menangkap wajah baru secara otomatis.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {rooms.map((r) => {
            const active = Boolean(r.faceRecognitionEnabled);
            return (
              <button
                key={r.id}
                type="button"
                disabled={!canEdit}
                onClick={() => onToggleRoomFaceRec(r.id)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition ${
                  active
                    ? 'bg-violet-500/20 border-violet-500/50 text-violet-200'
                    : 'bg-surface-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${active ? 'bg-violet-400 animate-pulse' : 'bg-slate-600'}`}
                />
                <span>{r.name}</span>
                <span className="text-[10px] opacity-75">({r.floor})</span>
              </button>
            );
          })}
        </div>
      </section>

      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            feedback.ok
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 bg-surface-900/90 p-1 rounded-2xl border border-slate-800">
          <button
            type="button"
            onClick={() => setSubTab('registry')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
              subTab === 'registry'
                ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Terdaftar ({persons.length})
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => setSubTab('register')}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
                subTab === 'register'
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              Daftarkan Orang (Upload / CCTV)
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubTab('unregistered')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
              subTab === 'unregistered'
                ? 'bg-violet-500/20 text-violet-200 border border-violet-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Wajah Baru Terdeteksi ({unregisteredCount})
          </button>
        </div>

        {/* Optional ONNX Model Upgrade */}
        {canEdit && (
          <div className="flex items-center gap-2">
            <input
              ref={onnxInputRef}
              type="file"
              accept=".onnx"
              onChange={handleUploadOnnxModel}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => onnxInputRef.current?.click()}
              title="Opsional: Unggah model MobileFaceNet / ArcFace (.onnx 112x112) untuk akurasi tinggi"
              className="px-2.5 py-1.5 rounded-xl bg-surface-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300 flex items-center gap-1.5"
            >
              <Cpu className="w-3.5 h-3.5 text-cyan-400" />
              {status.onnxModelLoaded ? 'Ganti Model ONNX' : 'Upload Model ONNX (Opsional)'}
            </button>
            {status.onnxModelLoaded && (
              <button
                type="button"
                onClick={async () => {
                  const res = await removeFaceOnnxModelApi();
                  if (res.ok && res.status) {
                    setStatus(res.status);
                    setFeedback({ ok: true, text: 'Kembali ke Built-in Offline Descriptor.' });
                  }
                }}
                className="px-2 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/35 text-[11px] text-rose-300"
              >
                Reset Model
              </button>
            )}
          </div>
        )}
      </div>

      {/* TAB 1: REGISTERED PERSONS */}
      {subTab === 'registry' && (
        <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama / departemen..."
                className="pl-8 pr-3 py-1.5 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500 w-60"
              />
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setRegTargetMode('new');
                  setSubTab('register');
                }}
                className="px-3 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Daftarkan Orang Baru
              </button>
            )}
          </div>

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
              Memuat database wajah...
            </div>
          ) : filteredPersons.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <ScanFace className="w-9 h-9 text-slate-600 mx-auto" />
              <p className="text-xs text-slate-400">
                Belum ada orang terdaftar. Klik <strong>Daftarkan Orang</strong> untuk upload foto atau capture dari CCTV.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {filteredPersons.map((p) => (
                <div
                  key={p.id}
                  className="bg-surface-950/80 border border-slate-800 rounded-xl p-3.5 space-y-3"
                >
                  <div className="flex items-start gap-3">
                    {p.samples[0]?.thumbnailDataUrl ? (
                      <img
                        src={p.samples[0].thumbnailDataUrl}
                        alt={p.name}
                        className="w-16 h-16 rounded-xl object-cover border border-cyan-500/40 shrink-0 bg-black"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-xl bg-slate-800 flex items-center justify-center text-slate-500 shrink-0">
                        <ScanFace className="w-7 h-7" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-white truncate">{p.name}</p>
                      {p.department && (
                        <p className="text-xs text-cyan-300 truncate">{p.department}</p>
                      )}
                      {p.notes && (
                        <p className="text-[11px] text-slate-400 line-clamp-2 mt-0.5">{p.notes}</p>
                      )}
                      <p className="text-[10px] text-slate-500 mt-1">
                        {p.samples.length} sample wajah · Terdaftar{' '}
                        {new Date(p.createdAt).toLocaleDateString('id-ID')}
                      </p>
                    </div>
                  </div>

                  {/* Sample Thumbnails */}
                  {p.samples.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {p.samples.map((s) => (
                        <div key={s.id} className="relative group">
                          <img
                            src={s.thumbnailDataUrl}
                            alt="Sample"
                            className="w-10 h-10 rounded-lg object-cover border border-slate-700"
                          />
                          <span className="absolute bottom-0 left-0 right-0 bg-black/70 text-[8px] text-center text-slate-200 rounded-b-lg uppercase">
                            {s.source}
                          </span>
                          {canEdit && p.samples.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteSample(p.id, s.id)}
                              title="Hapus sample ini"
                              className="opacity-0 group-hover:opacity-100 absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center transition"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {canEdit && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-800/80">
                      <button
                        type="button"
                        onClick={() => {
                          setRegTargetMode('existing');
                          setTargetPersonId(p.id);
                          setSubTab('register');
                        }}
                        className="px-2 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-[11px] text-cyan-200 flex items-center gap-1"
                      >
                        <Plus className="w-3 h-3" />
                        Tambah Sample
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPerson(p);
                          setEditName(p.name);
                          setEditDept(p.department);
                          setEditNotes(p.notes);
                        }}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-200 flex items-center gap-1"
                      >
                        <Edit3 className="w-3 h-3" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePerson(p)}
                        className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-[11px] text-rose-300 flex items-center gap-1 ml-auto"
                      >
                        <Trash2 className="w-3 h-3" />
                        Hapus
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: REGISTER PERSON (UPLOAD PHOTO OR CAPTURE FROM CCTV) */}
      {subTab === 'register' && canEdit && (
        <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Left: Photo Source (Upload vs CCTV Capture) */}
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCaptureMode('upload')}
                  className={`flex-1 py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                    captureMode === 'upload'
                      ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                      : 'bg-surface-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Upload className="w-4 h-4" />
                  Upload Foto
                </button>
                <button
                  type="button"
                  onClick={() => setCaptureMode('cctv')}
                  className={`flex-1 py-2 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                    captureMode === 'cctv'
                      ? 'bg-violet-500/20 border-violet-500/50 text-violet-200'
                      : 'bg-surface-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Camera className="w-4 h-4" />
                  Capture dari CCTV
                </button>
              </div>

              {captureMode === 'upload' ? (
                <div className="space-y-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleUploadPhotoChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-6 px-4 rounded-xl border-2 border-dashed border-slate-700 hover:border-cyan-500/60 bg-surface-950/70 text-center space-y-1.5 transition"
                  >
                    <Upload className="w-6 h-6 text-cyan-400 mx-auto" />
                    <p className="text-xs font-semibold text-slate-200">
                      Klik untuk pilih foto wajah (JPG / PNG / WebP)
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Disarankan foto wajah menghadap depan dengan pencahayaan jelas.
                    </p>
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5 bg-surface-950/70 border border-slate-800 rounded-xl p-3">
                  <label className="block text-[11px] text-slate-400">Pilih Kamera CCTV</label>
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={selectedRoomId}
                      onChange={(e) => setSelectedRoomId(e.target.value)}
                      className="flex-1 min-w-[180px] px-3 py-2 rounded-xl bg-surface-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-violet-500"
                    >
                      {rooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} ({r.floor}) — {r.sourceType.toUpperCase()}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={capturing}
                      onClick={handleCaptureFromCctv}
                      className="px-3.5 py-2 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      {capturing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Camera className="w-3.5 h-3.5" />
                      )}
                      Ambil Capture
                    </button>
                  </div>
                </div>
              )}

              {/* Preview with Detected Person Selector */}
              {previewDataUrl && (
                <div className="space-y-2">
                  <div className="relative rounded-xl overflow-hidden border border-slate-700 bg-black">
                    <img
                      src={previewDataUrl}
                      alt="Preview wajah"
                      className="w-full max-h-72 object-contain mx-auto"
                    />
                  </div>
                  {detectedBoxes.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-400">Pilih area crop:</span>
                      <button
                        type="button"
                        onClick={() => setSelectedBoxIdx(-1)}
                        className={`px-2 py-1 rounded-lg text-[11px] border ${
                          selectedBoxIdx === -1
                            ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                            : 'bg-surface-950 border-slate-800 text-slate-400'
                        }`}
                      >
                        Foto Penuh (Portrait)
                      </button>
                      {detectedBoxes.map((b, idx) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => setSelectedBoxIdx(idx)}
                          className={`px-2 py-1 rounded-lg text-[11px] border ${
                            selectedBoxIdx === idx
                              ? 'bg-violet-500/25 border-violet-400 text-violet-100 font-semibold'
                              : 'bg-surface-950 border-slate-800 text-slate-400'
                          }`}
                        >
                          Orang #{idx + 1} ({Math.round(b.score * 100)}%)
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right: Person Details Form */}
            <form onSubmit={handleSubmitRegistration} className="space-y-3.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRegTargetMode('new')}
                  className={`flex-1 py-1.5 px-3 rounded-xl border text-xs font-medium ${
                    regTargetMode === 'new'
                      ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-200'
                      : 'bg-surface-950 border-slate-800 text-slate-400'
                  }`}
                >
                  Orang Baru
                </button>
                <button
                  type="button"
                  disabled={persons.length === 0}
                  onClick={() => {
                    setRegTargetMode('existing');
                    if (!targetPersonId && persons[0]) setTargetPersonId(persons[0].id);
                  }}
                  className={`flex-1 py-1.5 px-3 rounded-xl border text-xs font-medium disabled:opacity-40 ${
                    regTargetMode === 'existing'
                      ? 'bg-cyan-500/20 border-cyan-500/45 text-cyan-200'
                      : 'bg-surface-950 border-slate-800 text-slate-400'
                  }`}
                >
                  Tambah Sample ke Orang Lama
                </button>
              </div>

              {regTargetMode === 'existing' ? (
                <div className="space-y-1.5">
                  <label className="text-xs text-slate-300 font-medium">Pilih Orang Terdaftar</label>
                  <select
                    value={targetPersonId}
                    onChange={(e) => setTargetPersonId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
                  >
                    {persons.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.department ? `(${p.department})` : ''} — {p.samples.length} sample
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <>
                  <div className="space-y-1">
                    <label className="text-xs text-slate-300 font-medium">Nama Lengkap *</label>
                    <input
                      type="text"
                      required
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      placeholder="Contoh: Budi Santoso"
                      className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-slate-300 font-medium">Departemen / Jabatan</label>
                    <input
                      type="text"
                      value={regDept}
                      onChange={(e) => setRegDept(e.target.value)}
                      placeholder="Contoh: HSE / Operator / Tamu VIP"
                      className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-slate-300 font-medium">Catatan</label>
                    <textarea
                      rows={2}
                      value={regNotes}
                      onChange={(e) => setRegNotes(e.target.value)}
                      placeholder="Keterangan tambahan (opsional)"
                      className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={submitting || !previewDataUrl}
                className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-slate-950 text-xs font-bold flex items-center justify-center gap-2 transition"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                {regTargetMode === 'existing' ? 'Simpan Sample Wajah' : 'Daftarkan ke Face Recognition'}
              </button>
            </form>
          </div>
        </section>
      )}

      {/* TAB 3: UNREGISTERED / NEW FACES DETECTED */}
      {subTab === 'unregistered' && (
        <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Wajah Baru Terdeteksi ({newFaceEvents.length})
              </h3>
              <p className="text-[11px] text-slate-400">
                Wajah belum terdaftar yang tertangkap kamera CCTV otomatis disimpan di sini agar bisa langsung didaftarkan atau dihapus.
              </p>
            </div>

            {canEdit && newFaceEvents.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (allNewFaceSelected) {
                      setSelectedEventIds({});
                    } else {
                      const next: Record<string, boolean> = {};
                      newFaceEvents.forEach((e) => {
                        next[e.id] = true;
                      });
                      setSelectedEventIds(next);
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-xl bg-surface-950 border border-slate-700 text-xs text-slate-200 flex items-center gap-1.5"
                >
                  {allNewFaceSelected ? (
                    <CheckSquare className="w-3.5 h-3.5 text-cyan-400" />
                  ) : (
                    <Square className="w-3.5 h-3.5 text-slate-500" />
                  )}
                  Pilih Semua
                </button>
                {selectedEventIdList.length > 0 && (
                  <button
                    type="button"
                    disabled={deletingEvents}
                    onClick={handleBulkDeleteNewFaces}
                    className="px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/45 text-xs text-rose-200 font-semibold flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Hapus Terpilih ({selectedEventIdList.length})
                  </button>
                )}
              </div>
            )}
          </div>

          {newFaceEvents.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <Sparkles className="w-8 h-8 text-violet-400/60 mx-auto" />
              <p className="text-xs text-slate-400">
                Belum ada wajah baru yang tertangkap. Aktifkan Face Recognition pada salah satu kamera di atas.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {newFaceEvents.map((ev) => {
                const isSelected = Boolean(selectedEventIds[ev.id]);
                return (
                  <div
                    key={ev.id}
                    className={`rounded-xl border p-3 space-y-2.5 transition ${
                      isSelected
                        ? 'bg-violet-950/35 border-violet-400'
                        : 'bg-surface-950/80 border-slate-800'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedEventIds((prev) => ({ ...prev, [ev.id]: !prev[ev.id] }))
                          }
                          className="mt-0.5 text-slate-400 hover:text-cyan-300"
                          title="Pilih event ini"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-cyan-400" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      )}
                      <img
                        src={ev.faceCropDataUrl || ev.snapshotDataUrl}
                        alt="Wajah baru"
                        className="w-16 h-16 rounded-xl object-cover border border-violet-500/40 bg-black shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-bold text-white truncate">
                            {ev.roomName}
                          </span>
                          {ev.registeredPersonName ? (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-semibold">
                              Terdaftar: {ev.registeredPersonName}
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 text-[10px] font-semibold">
                              Belum Terdaftar
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">{ev.floor}</p>
                        <p className="text-[10px] font-mono text-slate-500 mt-0.5">
                          {new Date(ev.timestamp).toLocaleString('id-ID')}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-800/80">
                      {canEdit && !ev.registeredPersonId && (
                        <button
                          type="button"
                          onClick={() => {
                            setRegisteringEvent(ev);
                            setEvTargetMode('new');
                            setEvName('');
                            setEvDept('');
                            setEvNotes(`Captured dari ${ev.roomName}`);
                            if (persons[0]) setEvTargetPersonId(persons[0].id);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-violet-500 hover:bg-violet-400 text-white text-[11px] font-semibold flex items-center gap-1"
                        >
                          <UserPlus className="w-3 h-3" />
                          Daftarkan Wajah
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenRoomLiveView(ev.roomId)}
                        className="px-2 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-[11px] text-cyan-200 flex items-center gap-1"
                      >
                        <Eye className="w-3 h-3" />
                        Live
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => onDeleteEvents([ev.id])}
                          className="px-2 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-[11px] text-rose-300 flex items-center gap-1 ml-auto"
                        >
                          <Trash2 className="w-3 h-3" />
                          Hapus
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Edit Person Modal */}
      {editingPerson && (
        <div
          onClick={() => setEditingPerson(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveEditPerson}
            className="w-full max-w-md bg-surface-900 border border-slate-700 rounded-2xl p-5 space-y-3.5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Edit Data Orang</h3>
              <button
                type="button"
                onClick={() => setEditingPerson(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-slate-300">Nama Lengkap</label>
              <input
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-slate-300">Departemen / Jabatan</label>
              <input
                type="text"
                value={editDept}
                onChange={(e) => setEditDept(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-slate-300">Catatan</label>
              <textarea
                rows={2}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingPerson(null)}
                className="px-3 py-1.5 rounded-xl bg-slate-800 text-xs text-slate-300"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-xl bg-cyan-500 text-slate-950 text-xs font-bold"
              >
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Register New Face from Event Modal */}
      {registeringEvent && (
        <div
          onClick={() => setRegisteringEvent(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleRegisterFromEventSubmit}
            className="w-full max-w-md bg-surface-900 border border-violet-500/50 rounded-2xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-violet-400" />
                Daftarkan Wajah Baru dari CCTV
              </h3>
              <button
                type="button"
                onClick={() => setRegisteringEvent(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3 bg-surface-950 p-3 rounded-xl border border-slate-800">
              <img
                src={registeringEvent.faceCropDataUrl || registeringEvent.snapshotDataUrl}
                alt="Wajah baru"
                className="w-16 h-16 rounded-xl object-cover border border-violet-500/40 bg-black"
              />
              <div className="text-xs">
                <p className="font-semibold text-white">{registeringEvent.roomName}</p>
                <p className="text-slate-400">{registeringEvent.floor}</p>
                <p className="text-[11px] font-mono text-slate-500">
                  {new Date(registeringEvent.timestamp).toLocaleString('id-ID')}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setEvTargetMode('new')}
                className={`flex-1 py-1.5 rounded-xl border text-xs font-medium ${
                  evTargetMode === 'new'
                    ? 'bg-violet-500/20 border-violet-500/50 text-violet-200'
                    : 'bg-surface-950 border-slate-800 text-slate-400'
                }`}
              >
                Orang Baru
              </button>
              <button
                type="button"
                disabled={persons.length === 0}
                onClick={() => {
                  setEvTargetMode('existing');
                  if (!evTargetPersonId && persons[0]) setEvTargetPersonId(persons[0].id);
                }}
                className={`flex-1 py-1.5 rounded-xl border text-xs font-medium disabled:opacity-40 ${
                  evTargetMode === 'existing'
                    ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                    : 'bg-surface-950 border-slate-800 text-slate-400'
                }`}
              >
                Gabung ke Orang Lama
              </button>
            </div>

            {evTargetMode === 'existing' ? (
              <div className="space-y-1">
                <label className="text-xs text-slate-300">Pilih Orang Terdaftar</label>
                <select
                  value={evTargetPersonId}
                  onChange={(e) => setEvTargetPersonId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white"
                >
                  {persons.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.department ? `(${p.department})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  <label className="text-xs text-slate-300">Nama Lengkap *</label>
                  <input
                    type="text"
                    required
                    value={evName}
                    onChange={(e) => setEvName(e.target.value)}
                    placeholder="Masukkan nama..."
                    className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-slate-300">Departemen / Jabatan</label>
                  <input
                    type="text"
                    value={evDept}
                    onChange={(e) => setEvDept(e.target.value)}
                    placeholder="Opsional"
                    className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-slate-300">Catatan</label>
                  <input
                    type="text"
                    value={evNotes}
                    onChange={(e) => setEvNotes(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white"
                  />
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setRegisteringEvent(null)}
                className="px-3 py-1.5 rounded-xl bg-slate-800 text-xs text-slate-300"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={evSubmitting}
                className="px-4 py-1.5 rounded-xl bg-violet-500 hover:bg-violet-400 text-white text-xs font-bold flex items-center gap-1.5"
              >
                {evSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Simpan & Daftarkan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
