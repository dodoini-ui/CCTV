import type { GeneralSettings, RoomConfig } from '../types';

export const DEFAULT_ROOMS: RoomConfig[] = [
  {
    id: 'room-meeting-a',
    name: 'Ruang Meeting A',
    floor: 'Lantai 1',
    capacity: 10,
    sourceType: 'demo',
    rtspUrl: '',
    rtspFps: 3,
    webcamDeviceId: '',
    enabled: true,
    demoSeed: 1,
    isRestrictedArea: false,
    alertSoundEnabled: true,
    restrictedSchedule: 'always',
    restrictedStartTime: '18:00',
    restrictedEndTime: '07:00',
    alertCooldownSec: 15,
  },
  {
    id: 'room-lobby',
    name: 'Lobby Utama',
    floor: 'Lantai 1',
    capacity: 20,
    sourceType: 'demo',
    rtspUrl: '',
    rtspFps: 3,
    webcamDeviceId: '',
    enabled: true,
    demoSeed: 2,
    isRestrictedArea: false,
    alertSoundEnabled: true,
    restrictedSchedule: 'always',
    restrictedStartTime: '18:00',
    restrictedEndTime: '07:00',
    alertCooldownSec: 15,
  },
  {
    id: 'room-openspace',
    name: 'Open Space Kerja',
    floor: 'Lantai 2',
    capacity: 16,
    sourceType: 'demo',
    rtspUrl: '',
    rtspFps: 3,
    webcamDeviceId: '',
    enabled: true,
    demoSeed: 3,
    isRestrictedArea: false,
    alertSoundEnabled: true,
    restrictedSchedule: 'always',
    restrictedStartTime: '18:00',
    restrictedEndTime: '07:00',
    alertCooldownSec: 15,
  },
  {
    id: 'room-pantry',
    name: 'Ruang Server (Restricted)',
    floor: 'Lantai 2',
    capacity: 4,
    sourceType: 'demo',
    rtspUrl: '',
    rtspFps: 3,
    webcamDeviceId: '',
    enabled: true,
    demoSeed: 4,
    isRestrictedArea: true,
    alertSoundEnabled: true,
    restrictedSchedule: 'always',
    restrictedStartTime: '18:00',
    restrictedEndTime: '07:00',
    alertCooldownSec: 15,
  },
];

/**
 * Checks whether a room's Restricted Area rule is currently armed based on its schedule.
 * Supports overnight ranges like 18:00 -> 07:00 cleanly.
 */
export function isRestrictedScheduleActive(room: RoomConfig, now: Date = new Date()): boolean {
  if (!room.isRestrictedArea) return false;
  if (room.restrictedSchedule !== 'scheduled') return true;

  const parseMinutes = (hhmm: string | undefined, fallback: number) => {
    if (!hhmm) return fallback;
    const [h, m] = hhmm.split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return fallback;
    return h * 60 + m;
  };

  const startMin = parseMinutes(room.restrictedStartTime, 18 * 60);
  const endMin = parseMinutes(room.restrictedEndTime, 7 * 60);
  const curMin = now.getHours() * 60 + now.getMinutes();

  if (startMin <= endMin) {
    return curMin >= startMin && curMin < endMin;
  }
  // Overnight window (e.g. 18:00 to 07:00 next day)
  return curMin >= startMin || curMin < endMin;
}

export type OccupancyLevel = 'empty' | 'normal' | 'busy' | 'full';

export function getOccupancyLevel(
  count: number,
  capacity: number,
  labels?: Partial<
    Pick<
      GeneralSettings,
      | 'statusEmptyLabel'
      | 'statusNormalLabel'
      | 'statusBusyLabel'
      | 'statusFullLabel'
      | 'statusOverLabel'
    >
  >
): {
  level: OccupancyLevel;
  label: string;
  ratio: number;
  percent: number;
  badgeClass: string;
  barClass: string;
  strokeColor: string;
} {
  const safeCap = Math.max(1, capacity);
  const ratio = count / safeCap;
  const percent = Math.round(ratio * 100);

  if (count === 0) {
    return {
      level: 'empty',
      label: labels?.statusEmptyLabel || 'Kosong',
      ratio,
      percent,
      badgeClass: 'bg-slate-800 text-slate-300 border-slate-700',
      barClass: 'bg-slate-500',
      strokeColor: '#94a3b8',
    };
  }
  if (ratio >= 1) {
    return {
      level: 'full',
      label:
        count > safeCap
          ? labels?.statusOverLabel || 'Melebihi Kapasitas'
          : labels?.statusFullLabel || 'Penuh',
      ratio,
      percent,
      badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
      barClass: 'bg-rose-500',
      strokeColor: '#fb7185',
    };
  }
  if (ratio >= 0.75) {
    return {
      level: 'busy',
      label: labels?.statusBusyLabel || 'Ramai',
      ratio,
      percent,
      badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
      barClass: 'bg-amber-400',
      strokeColor: '#fbbf24',
    };
  }
  return {
    level: 'normal',
    label: labels?.statusNormalLabel || 'Normal',
    ratio,
    percent,
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    barClass: 'bg-emerald-400',
    strokeColor: '#34d399',
  };
}
