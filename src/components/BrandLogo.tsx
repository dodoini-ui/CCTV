import React from 'react';
import {
  Video,
  Building2,
  ShieldCheck,
  Camera,
  Eye,
  Activity,
  Users,
  Radar,
} from 'lucide-react';
import type { BrandIconId, GeneralSettings } from '../types';
import { BRAND_COLOR_CLASSES } from '../data/defaultSettings';

export const BRAND_ICON_OPTIONS: {
  id: BrandIconId;
  label: string;
  render: (cls: string) => React.ReactNode;
}[] = [
  { id: 'video', label: 'Kamera Video', render: (cls) => <Video className={cls} /> },
  { id: 'building', label: 'Gedung', render: (cls) => <Building2 className={cls} /> },
  { id: 'shield', label: 'Keamanan', render: (cls) => <ShieldCheck className={cls} /> },
  { id: 'camera', label: 'CCTV / Foto', render: (cls) => <Camera className={cls} /> },
  { id: 'eye', label: 'Monitoring', render: (cls) => <Eye className={cls} /> },
  { id: 'activity', label: 'Aktivitas', render: (cls) => <Activity className={cls} /> },
  { id: 'users', label: 'Okupansi', render: (cls) => <Users className={cls} /> },
  { id: 'radar', label: 'Detektor', render: (cls) => <Radar className={cls} /> },
];

interface BrandLogoProps {
  settings: GeneralSettings;
  size?: 'sm' | 'md' | 'lg';
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ settings, size = 'md' }) => {
  const boxDim =
    size === 'sm' ? 'w-8 h-8 rounded-lg' : size === 'lg' ? 'w-14 h-14 rounded-2xl' : 'w-10 h-10 rounded-xl';
  const iconDim = size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-7 h-7' : 'w-5 h-5';

  if (settings.logoType === 'custom' && settings.customLogoDataUrl) {
    return (
      <div
        className={`${boxDim} bg-surface-900 border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0 shadow-lg`}
      >
        <img
          src={settings.customLogoDataUrl}
          alt={settings.appTitle}
          className="w-full h-full object-contain p-1"
        />
      </div>
    );
  }

  const colorCfg = BRAND_COLOR_CLASSES[settings.logoColor] ?? BRAND_COLOR_CLASSES.cyan;
  const iconOpt =
    BRAND_ICON_OPTIONS.find((opt) => opt.id === settings.logoIcon) ?? BRAND_ICON_OPTIONS[0];

  return (
    <div
      className={`${boxDim} bg-gradient-to-br ${colorCfg.boxClass} flex items-center justify-center shadow-lg shrink-0`}
    >
      {iconOpt.render(iconDim)}
    </div>
  );
};
