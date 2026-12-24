import type { AlertReportSettings } from '../types';

/**
 * Alarm audio player supporting:
 * - Built-in synthesized security sounds ('default' dual-tone beep, 'siren', 'bell')
 * - User-uploaded custom audio files ('custom' via Data URL: MP3, WAV, OGG, M4A, WebM)
 * Automatically respects volume and allows stopping long custom audio clips.
 */
let audioCtx: AudioContext | null = null;
let activeCustomAudio: HTMLAudioElement | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => undefined);
  }
  return audioCtx;
}

export function stopRestrictedAreaAlarm() {
  if (activeCustomAudio) {
    try {
      activeCustomAudio.pause();
      activeCustomAudio.currentTime = 0;
    } catch {
      // ignore
    }
    activeCustomAudio = null;
  }
}

function playSynthesizedAlarm(mode: 'default' | 'siren' | 'bell', volume: number) {
  const ctx = getAudioContext();
  if (!ctx) return;

  const vol = Math.min(1, Math.max(0.05, volume));

  try {
    const now = ctx.currentTime;

    if (mode === 'siren') {
      // Sweeping urgent security siren (2 cycles)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(620, now);
      osc.frequency.linearRampToValueAtTime(1280, now + 0.35);
      osc.frequency.linearRampToValueAtTime(620, now + 0.7);
      osc.frequency.linearRampToValueAtTime(1280, now + 1.05);
      osc.frequency.linearRampToValueAtTime(620, now + 1.4);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.2 * vol, now + 0.04);
      gain.gain.setValueAtTime(0.2 * vol, now + 1.32);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.42);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 1.45);
      return;
    }

    if (mode === 'bell') {
      // Clear metallic repeating alert chime
      const strikes = [0, 0.28, 0.56];
      for (const offset of strikes) {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();
        osc1.type = 'sine';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(1318.5, now + offset); // E6
        osc2.frequency.setValueAtTime(1975.5, now + offset); // B6

        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.24 * vol, now + offset + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.25);

        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(ctx.destination);
        osc1.start(now + offset);
        osc2.start(now + offset);
        osc1.stop(now + offset + 0.27);
        osc2.stop(now + offset + 0.27);
      }
      return;
    }

    // Default: 3 urgent dual-tone security beeps
    const tones = [
      { start: 0, freq: 880, dur: 0.14 },
      { start: 0.17, freq: 1175, dur: 0.14 },
      { start: 0.36, freq: 880, dur: 0.18 },
    ];

    for (const t of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(t.freq, now + t.start);

      gain.gain.setValueAtTime(0.001, now + t.start);
      gain.gain.exponentialRampToValueAtTime(0.26 * vol, now + t.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + t.start + t.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + t.start);
      osc.stop(now + t.start + t.dur + 0.02);
    }
  } catch {
    // Browser autoplay policy may block audio until first user click
  }
}

export function playRestrictedAreaAlarm(settings?: Partial<AlertReportSettings> | null) {
  const mode = settings?.alarmSoundMode ?? 'default';
  const volume = typeof settings?.alarmVolume === 'number' ? settings.alarmVolume : 0.85;
  const customDataUrl = settings?.customAlarmDataUrl;

  stopRestrictedAreaAlarm();

  if (mode === 'custom' && customDataUrl && customDataUrl.startsWith('data:')) {
    try {
      const audio = new Audio(customDataUrl);
      audio.volume = Math.min(1, Math.max(0.05, volume));
      activeCustomAudio = audio;
      audio.onended = () => {
        if (activeCustomAudio === audio) activeCustomAudio = null;
      };
      audio.play().catch(() => {
        // Fallback to built-in alarm if custom audio fails to decode or play
        if (activeCustomAudio === audio) activeCustomAudio = null;
        playSynthesizedAlarm('default', volume);
      });
      return;
    } catch {
      // Fallback below
    }
  }

  const synthMode = mode === 'siren' || mode === 'bell' ? mode : 'default';
  playSynthesizedAlarm(synthMode, volume);
}

export function sendBrowserIntrusionNotification(roomName: string, personCount: number) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    new Notification(`⚠️ INTRUSI AREA TERLARANG: ${roomName}`, {
      body: `Terdeteksi ${personCount} orang masuk ke area terlarang (${new Date().toLocaleTimeString('id-ID')}).`,
      tag: `restricted-${roomName}`,
    });
  } catch {
    // ignore notification errors
  }
}
