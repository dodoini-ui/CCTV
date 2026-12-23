import React, { useCallback, useEffect, useState } from 'react';
import {
  Users,
  UserPlus,
  Shield,
  KeyRound,
  Trash2,
  Edit3,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Eye,
  EyeOff,
  Power,
  X,
} from 'lucide-react';
import type { AuthUser, UserRole } from '../types';
import {
  changeOwnPasswordApi,
  createUserApi,
  deleteUserApi,
  listUsersApi,
  updateUserApi,
} from '../services/authApi';

interface UsersViewProps {
  currentUser: AuthUser;
}

const ROLE_META: Record<UserRole, { label: string; desc: string; badgeCls: string }> = {
  admin: {
    label: 'Administrator',
    desc: 'Akses penuh: kelola user, kamera, zona, pengaturan & laporan',
    badgeCls: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
  },
  operator: {
    label: 'Operator Security',
    desc: 'Pantau CCTV, Live View, Zona ROI, tinjau alert & kirim WA/Telegram',
    badgeCls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40',
  },
  viewer: {
    label: 'Viewer (Pantau)',
    desc: 'Hanya melihat dashboard okupansi, grafik tren & Live View',
    badgeCls: 'bg-slate-700/70 text-slate-300 border-slate-600',
  },
};

export const UsersView: React.FC<UsersViewProps> = ({ currentUser }) => {
  const isAdmin = currentUser.role === 'admin';

  const [users, setUsers] = useState<AuthUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  // Add new user form state
  const [newName, setNewName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('operator');
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [creating, setCreating] = useState(false);

  // Edit user modal state
  const [editingUser, setEditingUser] = useState<AuthUser | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('operator');
  const [editPassword, setEditPassword] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Change own password state
  const [curPwd, setCurPwd] = useState('');
  const [ownNewPwd, setOwnNewPwd] = useState('');
  const [ownConfirmPwd, setOwnConfirmPwd] = useState('');
  const [changingPwd, setChangingPwd] = useState(false);
  const [pwdFeedback, setPwdFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    const res = await listUsersApi();
    setLoading(false);
    if (res.ok) {
      setUsers(res.users);
    } else if (res.error) {
      setFeedback({ ok: false, message: res.error });
    }
  }, [isAdmin]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setCreating(true);
    const res = await createUserApi({
      name: newName.trim(),
      username: newUsername.trim().toLowerCase(),
      password: newPassword,
      role: newRole,
    });
    setCreating(false);

    if (res.ok && res.user) {
      setFeedback({
        ok: true,
        message: `User "${res.user.name}" (@${res.user.username}) berhasil ditambahkan.`,
      });
      setNewName('');
      setNewUsername('');
      setNewPassword('');
      setNewRole('operator');
      loadUsers();
    } else {
      setFeedback({ ok: false, message: res.error || 'Gagal menambahkan user.' });
    }
  };

  const openEditUser = (u: AuthUser) => {
    setEditingUser(u);
    setEditName(u.name);
    setEditRole(u.role);
    setEditPassword('');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setSavingEdit(true);
    setFeedback(null);
    const res = await updateUserApi(editingUser.id, {
      name: editName.trim(),
      role: editRole,
      ...(editPassword.trim() ? { password: editPassword } : {}),
    });
    setSavingEdit(false);

    if (res.ok) {
      setFeedback({ ok: true, message: `Data user @${editingUser.username} berhasil diperbarui.` });
      setEditingUser(null);
      loadUsers();
    } else {
      setFeedback({ ok: false, message: res.error || 'Gagal memperbarui user.' });
    }
  };

  const handleToggleActive = async (u: AuthUser) => {
    setFeedback(null);
    const res = await updateUserApi(u.id, { active: !u.active });
    if (res.ok) {
      setFeedback({
        ok: true,
        message: `User @${u.username} sekarang ${!u.active ? 'Aktif' : 'Nonaktif'}.`,
      });
      loadUsers();
    } else {
      setFeedback({ ok: false, message: res.error || 'Gagal mengubah status user.' });
    }
  };

  const handleDeleteUser = async (u: AuthUser) => {
    setFeedback(null);
    const res = await deleteUserApi(u.id);
    if (res.ok) {
      setFeedback({ ok: true, message: `User @${u.username} berhasil dihapus.` });
      loadUsers();
    } else {
      setFeedback({ ok: false, message: res.error || 'Gagal menghapus user.' });
    }
  };

  const handleChangeOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdFeedback(null);
    if (ownNewPwd !== ownConfirmPwd) {
      setPwdFeedback({ ok: false, message: 'Konfirmasi password baru tidak cocok.' });
      return;
    }
    setChangingPwd(true);
    const res = await changeOwnPasswordApi(curPwd, ownNewPwd);
    setChangingPwd(false);
    if (res.ok) {
      setPwdFeedback({ ok: true, message: res.message || 'Password berhasil diubah.' });
      setCurPwd('');
      setOwnNewPwd('');
      setOwnConfirmPwd('');
    } else {
      setPwdFeedback({ ok: false, message: res.error || 'Gagal mengubah password.' });
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-cyan-500/15 text-cyan-400 flex items-center justify-center">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">Manajemen User & Akses Akun</h2>
            <p className="text-xs text-slate-400">
              Login sebagai <strong className="text-white">{currentUser.name}</strong> (@
              {currentUser.username}) ·{' '}
              <span className="text-cyan-300 font-medium">{ROLE_META[currentUser.role].label}</span>
            </p>
          </div>
        </div>
        {isAdmin && (
          <span className="text-xs text-slate-400">
            Total akun terdaftar: <strong className="text-white">{users.length} user</strong>
          </span>
        )}
      </section>

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
            feedback.ok
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
              : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Form Tambah User Baru */}
          <section className="lg:col-span-4 bg-surface-900/90 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">Tambah User Baru</h3>
            </div>

            <form onSubmit={handleCreateUser} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Nama Lengkap *
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Contoh: Budi Santoso"
                  className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Username *
                </label>
                <input
                  type="text"
                  required
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="Contoh: budi.security"
                  className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Password * (minimal 4 karakter)
                </label>
                <div className="relative">
                  <input
                    type={showNewPwd ? 'text' : 'password'}
                    required
                    minLength={4}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Password login user"
                    className="w-full px-3 pr-9 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPwd((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                  >
                    {showNewPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Hak Akses (Role)
                </label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
                >
                  <option value="operator">Operator Security</option>
                  <option value="viewer">Viewer (Pantau Saja)</option>
                  <option value="admin">Administrator (Akses Penuh)</option>
                </select>
                <p className="text-[11px] text-slate-500 mt-1">{ROLE_META[newRole].desc}</p>
              </div>

              <button
                type="submit"
                disabled={creating}
                className="w-full py-2.5 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 transition"
              >
                {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
                Tambahkan User
              </button>
            </form>
          </section>

          {/* Daftar User Terdaftar */}
          <section className="lg:col-span-8 bg-surface-900/90 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">Daftar Akun Pengguna</h3>
              </div>
              {loading && <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />}
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-950 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Pengguna</th>
                    <th className="py-2.5 px-3 font-medium">Role</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium">Login Terakhir</th>
                    <th className="py-2.5 px-3 font-medium text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 bg-surface-950/50">
                  {users.map((u) => {
                    const isSelf = u.id === currentUser.id;
                    const rMeta = ROLE_META[u.role];
                    return (
                      <tr key={u.id} className="hover:bg-slate-900/60 transition">
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 font-bold text-xs flex items-center justify-center shrink-0">
                              {u.name.slice(0, 2).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-white truncate">
                                {u.name}
                                {isSelf && (
                                  <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300">
                                    Anda
                                  </span>
                                )}
                              </p>
                              <p className="text-[11px] font-mono text-slate-400">@{u.username}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${rMeta.badgeCls}`}
                          >
                            {rMeta.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${
                              u.active
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                                : 'bg-slate-800 text-slate-400 border-slate-700'
                            }`}
                          >
                            {u.active ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400">
                          {u.lastLoginAt
                            ? new Date(u.lastLoginAt).toLocaleString('id-ID')
                            : 'Belum pernah'}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditUser(u)}
                              title="Edit nama, role, atau reset password"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            {!isSelf && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleActive(u)}
                                  title={u.active ? 'Nonaktifkan user' : 'Aktifkan user'}
                                  className={`p-1.5 rounded-lg transition ${
                                    u.active
                                      ? 'bg-slate-800 hover:bg-amber-500/20 text-amber-300'
                                      : 'bg-slate-800 hover:bg-emerald-500/20 text-emerald-300'
                                  }`}
                                >
                                  <Power className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUser(u)}
                                  title="Hapus user"
                                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-rose-400 transition"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Ubah Password Sendiri (Tersedia untuk semua role) */}
      <section className="bg-surface-900/90 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-amber-400" />
          <h3 className="text-sm font-semibold text-white">Ubah Password Akun Saya</h3>
        </div>

        <form onSubmit={handleChangeOwnPassword} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Password Saat Ini</label>
            <input
              type="password"
              required
              value={curPwd}
              onChange={(e) => setCurPwd(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Password Baru</label>
            <input
              type="password"
              required
              minLength={4}
              value={ownNewPwd}
              onChange={(e) => setOwnNewPwd(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Konfirmasi Password Baru</label>
            <input
              type="password"
              required
              minLength={4}
              value={ownConfirmPwd}
              onChange={(e) => setOwnConfirmPwd(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
            />
          </div>
          <button
            type="submit"
            disabled={changingPwd}
            className="py-2 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white flex items-center justify-center gap-1.5"
          >
            {changingPwd ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
            Simpan Password
          </button>
        </form>

        {pwdFeedback && (
          <p className={`text-xs ${pwdFeedback.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
            {pwdFeedback.message}
          </p>
        )}
      </section>

      {/* Edit User Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-surface-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                Edit User @{editingUser.username}
              </h3>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="p-5 space-y-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Nama Lengkap</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Hak Akses (Role)</label>
                <select
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white"
                >
                  <option value="admin">Administrator</option>
                  <option value="operator">Operator Security</option>
                  <option value="viewer">Viewer (Pantau Saja)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Reset Password (kosongkan jika tidak ingin mengubah)
                </label>
                <input
                  type="password"
                  minLength={4}
                  value={editPassword}
                  onChange={(e) => setEditPassword(e.target.value)}
                  placeholder="Password baru..."
                  className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-slate-700 text-xs text-white"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-3.5 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold"
                >
                  {savingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
