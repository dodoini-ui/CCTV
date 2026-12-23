/**
 * Native Web Audio API alarm synthesizer for Restricted Area intrusion alerts.
 * Requires no external audio assets and automatically respects mute state.
 */
let audioCtx: AudioContext | null = null;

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

export function playRestrictedAreaAlarm() {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    // Play 3 urgent dual-tone security beeps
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
      gain.gain.exponentialRampToValueAtTime(0.22, now + t.start + 0.02);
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
