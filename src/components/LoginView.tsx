import React, { useState } from 'react';
import { Lock, User, Eye, EyeOff, LogIn, Loader2, AlertCircle, ShieldCheck } from 'lucide-react';
import type { AuthUser, GeneralSettings } from '../types';
import { loginApi, setStoredToken } from '../services/authApi';
import { BrandLogo } from './BrandLogo';

interface LoginViewProps {
  generalSettings: GeneralSettings;
  onLoginSuccess: (user: AuthUser) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({ generalSettings, onLoginSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError('Masukkan username dan password.');
      return;
    }

    setSubmitting(true);
    const res = await loginApi(username.trim(), password);
    setSubmitting(false);

    if (res.ok && res.token && res.user) {
      setStoredToken(res.token);
      onLoginSuccess(res.user);
    } else {
      setError(res.error || 'Login gagal.');
    }
  };

  return (
    <div className="min-h-screen bg-surface-950 text-slate-100 flex items-center justify-center p-4 relative z-10">
      <div className="w-full max-w-md bg-surface-900/95 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        <div className="p-6 border-b border-slate-800/80 flex flex-col items-center text-center gap-3">
          <BrandLogo settings={generalSettings} size="lg" />
          <div>
            <h1 className="text-xl font-bold text-white tracking-tight">
              {generalSettings.appTitle || 'RoomSight Occupancy'}
            </h1>
            <p className="text-xs text-slate-400 mt-1 max-w-xs">
              {generalSettings.appSubtitle ||
                'Masuk untuk mengakses dashboard pemantauan okupansi & CCTV AI'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Username</label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoFocus
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Masukkan username"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-surface-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan password"
                className="w-full pl-9 pr-10 py-2.5 rounded-xl bg-surface-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200"
                title={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 text-sm font-bold flex items-center justify-center gap-2 transition shadow-lg shadow-cyan-950/40"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
            {submitting ? 'Memverifikasi...' : 'Masuk ke Dashboard'}
          </button>

          <div className="pt-2 border-t border-slate-800/80 flex items-center gap-2 text-[11px] text-slate-400">
            <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
            <span>
              Login bawaan pertama kali: <code className="text-cyan-300 font-mono">admin</code> /{' '}
              <code className="text-cyan-300 font-mono">admin123</code> (segera ubah di menu Manajemen User).
            </span>
          </div>
        </form>
      </div>
    </div>
  );
};
