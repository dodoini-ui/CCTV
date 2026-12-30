import express from 'express';
import cors from 'cors';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { cpus, freemem, homedir, networkInterfaces, totalmem } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createPpeEngine, PPE_MODEL_PRESETS } from './ppeEngine.js';
import { createFaceEngine } from './faceEngine.js';

// Works cleanly in both native ESM (`node server/index.js`) and esbuild CJS (`server.cjs`)
const ENTRY_DIR = process.env.ROOMSIGHT_APP_DIR
  ? path.resolve(process.env.ROOMSIGHT_APP_DIR)
  : process.argv[1]
  ? path.dirname(path.resolve(process.argv[1]))
  : process.cwd();

function resolveDistDir() {
  const candidates = [
    path.join(ENTRY_DIR, 'dist'),
    path.resolve(ENTRY_DIR, '..', 'dist'),
    path.join(process.cwd(), 'dist'),
  ];
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'index.html'))) return dir;
  }
  return path.resolve(ENTRY_DIR, '..', 'dist');
}

const DIST_DIR = resolveDistDir();
const DIST_INDEX = path.join(DIST_DIR, 'index.html');

function resolveFfmpegPath() {
  const binName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const candidates = [
    process.env.FFMPEG_PATH,
    path.join(ENTRY_DIR, binName),
    path.resolve(ENTRY_DIR, '..', binName),
    path.join(ENTRY_DIR, 'node_modules', 'ffmpeg-static', binName),
    path.resolve(ENTRY_DIR, '..', 'node_modules', 'ffmpeg-static', binName),
    path.join(process.cwd(), 'node_modules', 'ffmpeg-static', binName),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return { bin: candidate, source: 'bundled-ffmpeg' };
    }
  }

  const check = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  if (check.status === 0) return { bin: 'ffmpeg', source: 'system-path' };
  return { bin: null, source: null };
}

const FFMPEG_INFO = resolveFfmpegPath();
const FFMPEG_BIN = FFMPEG_INFO.bin;
const PORT = Number(process.env.PORT || 3888);

// ============================================================================
// Persistent User & Session Auth Store (works in Dev, Server, and Standalone EXE)
// ============================================================================
const DATA_DIR = process.env.ROOMSIGHT_DATA_DIR
  ? path.resolve(process.env.ROOMSIGHT_DATA_DIR)
  : path.join(process.env.LOCALAPPDATA || homedir(), 'RoomSight-Occupancy');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const GLOBAL_CONFIG_FILE = path.join(DATA_DIR, 'global-config.json');
const USER_PREFS_FILE = path.join(DATA_DIR, 'user-prefs.json');
const EVENTS_FILE = path.join(DATA_DIR, 'events.json');
const MAX_STORED_EVENTS = 600;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

mkdirSync(DATA_DIR, { recursive: true });

function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, expectedHash) {
  try {
    const derived = scryptSync(String(password), salt, 64);
    const expected = Buffer.from(expectedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function sanitizeUser(u) {
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    role: u.role,
    active: u.active !== false,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt || null,
  };
}

function loadUsers() {
  try {
    if (existsSync(USERS_FILE)) {
      const parsed = JSON.parse(readFileSync(USERS_FILE, 'utf8'));
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // recreate default admin below
  }
  const { salt, hash } = hashPassword('admin123');
  const seeded = [
    {
      id: 'usr-admin-default',
      username: 'admin',
      name: 'Administrator',
      role: 'admin',
      active: true,
      salt,
      passwordHash: hash,
      createdAt: Date.now(),
      lastLoginAt: null,
    },
  ];
  saveUsers(seeded);
  return seeded;
}

function saveUsers(users) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), 'utf8');
}

function loadSessions() {
  try {
    if (existsSync(SESSIONS_FILE)) {
      const parsed = JSON.parse(readFileSync(SESSIONS_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        const now = Date.now();
        const cleaned = {};
        for (const [tok, sess] of Object.entries(parsed)) {
          if (sess && sess.expiresAt > now) cleaned[tok] = sess;
        }
        return cleaned;
      }
    }
  } catch {
    // ignore
  }
  return {};
}

function saveSessions(sessions) {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

function loadGlobalConfig() {
  try {
    if (existsSync(GLOBAL_CONFIG_FILE)) {
      const parsed = JSON.parse(readFileSync(GLOBAL_CONFIG_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

function saveGlobalConfig(cfg) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(GLOBAL_CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}

function loadUserPrefs() {
  try {
    if (existsSync(USER_PREFS_FILE)) {
      const parsed = JSON.parse(readFileSync(USER_PREFS_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

function saveUserPrefs(prefsMap) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(USER_PREFS_FILE, JSON.stringify(prefsMap, null, 2), 'utf8');
}

function loadEventsStore() {
  try {
    if (existsSync(EVENTS_FILE)) {
      const parsed = JSON.parse(readFileSync(EVENTS_FILE, 'utf8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

function saveEventsStore(list) {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(EVENTS_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch (err) {
    console.warn('[Events Store] Failed to save events:', err instanceof Error ? err.message : err);
  }
}

let usersStore = loadUsers();
let sessionsStore = loadSessions();
let globalConfigStore = loadGlobalConfig();
let userPrefsStore = loadUserPrefs();
let eventsStore = loadEventsStore();
const ppeEngine = createPpeEngine(DATA_DIR);
ppeEngine.init().catch(() => undefined);
const faceEngine = createFaceEngine(DATA_DIR);
faceEngine.init().catch(() => undefined);

function extractToken(req) {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function getAuthenticatedUser(req) {
  const token = extractToken(req);
  if (!token) return null;
  const sess = sessionsStore[token];
  if (!sess) return null;
  if (sess.expiresAt <= Date.now()) {
    delete sessionsStore[token];
    saveSessions(sessionsStore);
    return null;
  }
  const user = usersStore.find((u) => u.id === sess.userId);
  if (!user || user.active === false) return null;
  return { user, token };
}

function requireAuth(req, res, next) {
  const auth = getAuthenticatedUser(req);
  if (!auth) {
    return res.status(401).json({ ok: false, error: 'Sesi tidak valid atau sudah berakhir. Silakan login kembali.' });
  }
  req.authUser = auth.user;
  req.authToken = auth.token;
  return next();
}

function requireAdmin(req, res, next) {
  return requireAuth(req, res, () => {
    if (req.authUser.role !== 'admin') {
      return res.status(403).json({ ok: false, error: 'Akses ditolak. Hanya Administrator yang dapat mengelola user.' });
    }
    return next();
  });
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '20mb' }));

// Zero-dependency Gzip compression for JSON API responses (> 1 KB)
app.use((req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip')) return next();
  const origJson = res.json.bind(res);
  res.json = (body) => {
    try {
      const jsonStr = JSON.stringify(body);
      if (jsonStr && jsonStr.length >= 1024 && !res.headersSent) {
        const gz = gzipSync(Buffer.from(jsonStr, 'utf8'), { level: 6 });
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Content-Length', String(gz.length));
        return res.end(gz);
      }
    } catch {
      // fall back to uncompressed json
    }
    return origJson(body);
  };
  return next();
});

const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);

/**
 * Shared RTSP Worker Pool:
 * Maintains at most ONE lightweight FFmpeg process per unique camera URL.
 * Decoded JPEG frames are cached in memory so:
 * - Background detection polls `/api/rtsp/frame` without holding persistent HTTP connections
 *   (completely avoids browser 6-connection HTTP/1.1 limit for 5–20+ cameras).
 * - Opening Live View reuses the exact same FFmpeg worker with zero extra CPU cost.
 * - Idle workers are automatically stopped after 25 seconds of inactivity.
 */
const workerPool = new Map();
// Exponential failure backoff per camera URL to prevent FFmpeg respawn storms on offline/broken RTSP cameras
const workerBackoff = new Map(); // url -> { failures, retryAfter, lastError }

function isValidStreamUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return ['rtsp:', 'rtsps:', 'http:', 'https:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function stopWorker(url) {
  const worker = workerPool.get(url);
  if (!worker) return;
  workerPool.delete(url);
  for (const w of worker.waiters) {
    clearTimeout(w.timer);
    w.reject(new Error(worker.lastError || 'Stream kamera dihentikan.'));
  }
  worker.waiters = [];
  for (const res of worker.subscribers) {
    if (!res.writableEnded) res.end();
  }
  worker.subscribers.clear();
  if (worker.proc && !worker.proc.killed) {
    worker.proc.kill('SIGTERM');
    setTimeout(() => {
      if (worker.proc && !worker.proc.killed) worker.proc.kill('SIGKILL');
    }, 1200);
  }
}

function getOrCreateWorker(url, fps = 3, width = 640) {
  const existing = workerPool.get(url);
  if (existing && !existing.exited) {
    existing.lastAccessedAt = Date.now();
    return existing;
  }
  if (existing) {
    stopWorker(url);
  }

  const safeFps = Math.min(10, Math.max(1, Number(fps) || 3));
  const safeWidth = Math.min(1280, Math.max(320, Number(width) || 640));

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    ...(url.startsWith('rtsp') ? ['-rtsp_transport', 'tcp', '-timeout', '7000000'] : []),
    '-fflags',
    'nobuffer+discardcorrupt',
    '-flags',
    'low_delay',
    '-i',
    url,
    '-vf',
    `fps=${safeFps},scale=${safeWidth}:-2`,
    '-f',
    'image2pipe',
    '-vcodec',
    'mjpeg',
    '-q:v',
    '8',
    'pipe:1',
  ];

  const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const worker = {
    url,
    fps: safeFps,
    width: safeWidth,
    proc,
    latestFrame: null,
    frameSeq: 0,
    updatedAt: 0,
    lastAccessedAt: Date.now(),
    startedAt: Date.now(),
    lastError: null,
    exited: false,
    waiters: [],
    subscribers: new Set(),
  };

  workerPool.set(url, worker);

  let buffer = Buffer.alloc(0);

  proc.stdout.on('data', (chunk) => {
    // Guard against runaway memory if a broken stream emits non-JPEG garbage
    if (buffer.length > 4 * 1024 * 1024) {
      buffer = Buffer.alloc(0);
    }
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const start = buffer.indexOf(SOI);
      if (start === -1) {
        buffer = Buffer.alloc(0);
        break;
      }
      const end = buffer.indexOf(EOI, start + 2);
      if (end === -1) {
        if (start > 0) buffer = buffer.subarray(start);
        break;
      }
      const frame = Buffer.from(buffer.subarray(start, end + 2));
      buffer = buffer.subarray(end + 2);

      worker.latestFrame = frame;
      worker.frameSeq += 1;
      worker.updatedAt = Date.now();
      worker.lastError = null;
      workerBackoff.delete(url);

      // Resolve any pending first-frame waiters
      if (worker.waiters.length > 0) {
        const pending = worker.waiters;
        worker.waiters = [];
        for (const w of pending) {
          clearTimeout(w.timer);
          w.resolve(frame);
        }
      }

      // Broadcast to optional MJPEG subscribers
      if (worker.subscribers.size > 0) {
        const header = `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`;
        for (const res of worker.subscribers) {
          if (res.writableEnded) {
            worker.subscribers.delete(res);
          } else {
            res.write(header);
            res.write(frame);
            res.write('\r\n');
          }
        }
      }
    }
  });

  proc.stderr.on('data', (data) => {
    const msg = data.toString().trim();
    if (msg) {
      worker.lastError = msg;
      console.error(`[RTSP Worker] ${msg}`);
    }
  });

  proc.on('close', (code) => {
    worker.exited = true;
    const hadError = Boolean(worker.lastError) || (code !== 0 && code !== null);
    if (!worker.lastError && code !== 0 && code !== null) {
      worker.lastError = `Stream terputus (FFmpeg exit code ${code}).`;
    }
    // Apply exponential backoff (5s -> 10s -> 20s -> 30s) when a camera disconnects or fails handshake
    if (hadError && !worker.stoppedManually) {
      const prev = workerBackoff.get(url) || { failures: 0, retryAfter: 0, lastError: null };
      const failures = Math.min(6, prev.failures + 1);
      const delayMs = Math.min(30000, 5000 * Math.pow(2, failures - 1));
      workerBackoff.set(url, {
        failures,
        retryAfter: Date.now() + delayMs,
        lastError: worker.lastError || 'Kamera tidak merespons.',
      });
    }
    if (workerPool.get(url) === worker) {
      stopWorker(url);
    }
  });

  return worker;
}

// Reap idle FFmpeg workers automatically so unused cameras consume 0 CPU
setInterval(() => {
  const now = Date.now();
  for (const [url, worker] of workerPool.entries()) {
    if (worker.subscribers.size === 0 && now - worker.lastAccessedAt > 25000) {
      console.log(`[RTSP Worker] Stopping idle camera worker: ${url.replace(/\/\/.*@/, '//***@')}`);
      worker.stoppedManually = true;
      stopWorker(url);
    }
  }
}, 8000);

// Lightweight real-time Server CPU / Memory / Disk sampler (zero external dependencies)
function snapshotCpuTotals() {
  const list = cpus();
  let idle = 0;
  let total = 0;
  for (const c of list) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
  }
  return { idle, total };
}

let prevCpuSnap = snapshotCpuTotals();
let latestCpuPercent = 0;

setInterval(() => {
  const cur = snapshotCpuTotals();
  const dTotal = cur.total - prevCpuSnap.total;
  const dIdle = cur.idle - prevCpuSnap.idle;
  prevCpuSnap = cur;
  if (dTotal > 0) {
    latestCpuPercent = Math.max(0, Math.min(100, Math.round(((dTotal - dIdle) / dTotal) * 100)));
  }
}, 2000);

function getServerSystemStats() {
  const totalMemBytes = totalmem();
  let availMemBytes = freemem();
  // On Linux, use MemAvailable from /proc/meminfo so page cache is not counted as used RAM
  if (process.platform === 'linux') {
    try {
      const meminfo = readFileSync('/proc/meminfo', 'utf8');
      const m = meminfo.match(/MemAvailable:\s+(\d+)\s+kB/);
      if (m) availMemBytes = Number(m[1]) * 1024;
    } catch {
      // fallback to os.freemem()
    }
  }
  const usedMemBytes = Math.max(0, totalMemBytes - availMemBytes);
  const memoryPercent =
    totalMemBytes > 0 ? Math.max(0, Math.min(100, Math.round((usedMemBytes / totalMemBytes) * 100))) : 0;

  let diskPercent = 0;
  let diskUsedGb = 0;
  let diskTotalGb = 0;
  try {
    const st = statfsSync(DATA_DIR);
    const bsize = Number(st.bsize) || 4096;
    const totalBytes = Number(st.blocks) * bsize;
    const availBytes = Number(st.bavail ?? st.bfree) * bsize;
    const usedBytes = Math.max(0, totalBytes - availBytes);
    if (totalBytes > 0) {
      diskPercent = Math.max(0, Math.min(100, Math.round((usedBytes / totalBytes) * 100)));
      diskUsedGb = Number((usedBytes / 1024 ** 3).toFixed(1));
      diskTotalGb = Number((totalBytes / 1024 ** 3).toFixed(1));
    }
  } catch {
    // ignore on platforms without statfsSync
  }

  return {
    cpuPercent: latestCpuPercent,
    cpuCores: cpus().length,
    memoryPercent,
    memoryUsedGb: Number((usedMemBytes / 1024 ** 3).toFixed(1)),
    memoryTotalGb: Number((totalMemBytes / 1024 ** 3).toFixed(1)),
    diskPercent,
    diskUsedGb,
    diskTotalGb,
  };
}

app.get('/api/health', (_req, res) => {
  const now = Date.now();
  let liveWorkers = 0;
  let warmingWorkers = 0;
  for (const w of workerPool.values()) {
    if (w.latestFrame && now - w.updatedAt < 15000) liveWorkers += 1;
    else warmingWorkers += 1;
  }
  const backoffCameras = Array.from(workerBackoff.values()).filter((b) => b.retryAfter > now).length;
  res.json({
    ok: true,
    port: PORT,
    ffmpegAvailable: Boolean(FFMPEG_BIN),
    ffmpegSource: FFMPEG_INFO.source,
    activeStreams: workerPool.size,
    liveStreams: liveWorkers,
    warmingStreams: warmingWorkers,
    backoffCameras,
    memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    standaloneReady: existsSync(DIST_INDEX),
    system: getServerSystemStats(),
  });
});

// ============================================================================
// Authentication & User Management Endpoints
// ============================================================================
app.post('/api/auth/login', (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!username || !password) {
    return res.status(400).json({ ok: false, error: 'Username dan password wajib diisi.' });
  }

  const user = usersStore.find((u) => u.username.toLowerCase() === username);
  if (!user || !verifyPassword(password, user.salt, user.passwordHash)) {
    return res.status(401).json({ ok: false, error: 'Username atau password salah.' });
  }
  if (user.active === false) {
    return res.status(403).json({ ok: false, error: 'Akun ini sedang dinonaktifkan oleh Administrator.' });
  }

  user.lastLoginAt = Date.now();
  saveUsers(usersStore);

  const token = randomBytes(32).toString('hex');
  sessionsStore[token] = {
    userId: user.id,
    createdAt: Date.now(),
    expiresAt: Date.now() + SESSION_TTL_MS,
  };
  saveSessions(sessionsStore);

  return res.json({
    ok: true,
    token,
    user: sanitizeUser(user),
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  return res.json({ ok: true, user: sanitizeUser(req.authUser) });
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractToken(req);
  if (token && sessionsStore[token]) {
    delete sessionsStore[token];
    saveSessions(sessionsStore);
  }
  return res.json({ ok: true });
});

app.post('/api/auth/change-password', requireAuth, (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (newPassword.length < 4) {
    return res.status(400).json({ ok: false, error: 'Password baru minimal 4 karakter.' });
  }
  if (!verifyPassword(currentPassword, req.authUser.salt, req.authUser.passwordHash)) {
    return res.status(400).json({ ok: false, error: 'Password saat ini tidak sesuai.' });
  }
  const { salt, hash } = hashPassword(newPassword);
  req.authUser.salt = salt;
  req.authUser.passwordHash = hash;
  saveUsers(usersStore);
  return res.json({ ok: true, message: 'Password berhasil diperbarui.' });
});

app.get('/api/users', requireAdmin, (_req, res) => {
  return res.json({
    ok: true,
    users: usersStore.map(sanitizeUser),
  });
});

app.post('/api/users', requireAdmin, (req, res) => {
  const rawUsername = String(req.body?.username || '').trim().toLowerCase();
  const name = String(req.body?.name || '').trim();
  const password = String(req.body?.password || '');
  const role = ['admin', 'operator', 'viewer'].includes(req.body?.role) ? req.body.role : 'operator';

  if (!/^[a-z0-9._-]{3,32}$/.test(rawUsername)) {
    return res.status(400).json({
      ok: false,
      error: 'Username harus 3–32 karakter (huruf kecil, angka, titik, garis bawah, atau strip).',
    });
  }
  if (!name) {
    return res.status(400).json({ ok: false, error: 'Nama lengkap wajib diisi.' });
  }
  if (password.length < 4) {
    return res.status(400).json({ ok: false, error: 'Password minimal 4 karakter.' });
  }
  if (usersStore.some((u) => u.username.toLowerCase() === rawUsername)) {
    return res.status(409).json({ ok: false, error: `Username "${rawUsername}" sudah digunakan.` });
  }

  const { salt, hash } = hashPassword(password);
  const newUser = {
    id: `usr-${Date.now()}-${randomBytes(3).toString('hex')}`,
    username: rawUsername,
    name,
    role,
    active: true,
    salt,
    passwordHash: hash,
    createdAt: Date.now(),
    lastLoginAt: null,
  };

  usersStore.push(newUser);
  saveUsers(usersStore);
  return res.status(201).json({ ok: true, user: sanitizeUser(newUser) });
});

app.patch('/api/users/:id', requireAdmin, (req, res) => {
  const target = usersStore.find((u) => u.id === req.params.id);
  if (!target) {
    return res.status(404).json({ ok: false, error: 'User tidak ditemukan.' });
  }

  const nextRole =
    req.body?.role && ['admin', 'operator', 'viewer'].includes(req.body.role)
      ? req.body.role
      : target.role;
  const nextActive = typeof req.body?.active === 'boolean' ? req.body.active : target.active;

  // Guard against demoting or disabling the last active admin
  if (target.role === 'admin' && (nextRole !== 'admin' || nextActive === false)) {
    const otherActiveAdmins = usersStore.filter(
      (u) => u.id !== target.id && u.role === 'admin' && u.active !== false
    );
    if (otherActiveAdmins.length === 0) {
      return res.status(400).json({
        ok: false,
        error: 'Minimal harus ada 1 Administrator yang aktif.',
      });
    }
  }

  if (typeof req.body?.name === 'string' && req.body.name.trim()) {
    target.name = req.body.name.trim();
  }
  target.role = nextRole;
  target.active = nextActive;

  if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
    if (req.body.password.length < 4) {
      return res.status(400).json({ ok: false, error: 'Password baru minimal 4 karakter.' });
    }
    const { salt, hash } = hashPassword(req.body.password);
    target.salt = salt;
    target.passwordHash = hash;
  }

  // Revoke active sessions if user is deactivated
  if (nextActive === false) {
    for (const [tok, sess] of Object.entries(sessionsStore)) {
      if (sess.userId === target.id) delete sessionsStore[tok];
    }
    saveSessions(sessionsStore);
  }

  saveUsers(usersStore);
  return res.json({ ok: true, user: sanitizeUser(target) });
});

app.delete('/api/users/:id', requireAdmin, (req, res) => {
  const idx = usersStore.findIndex((u) => u.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ ok: false, error: 'User tidak ditemukan.' });
  }
  const target = usersStore[idx];
  if (target.id === req.authUser.id) {
    return res.status(400).json({ ok: false, error: 'Anda tidak dapat menghapus akun yang sedang dipakai login.' });
  }
  if (target.role === 'admin') {
    const otherActiveAdmins = usersStore.filter(
      (u) => u.id !== target.id && u.role === 'admin' && u.active !== false
    );
    if (otherActiveAdmins.length === 0) {
      return res.status(400).json({ ok: false, error: 'Minimal harus tersisa 1 Administrator aktif.' });
    }
  }

  usersStore.splice(idx, 1);
  for (const [tok, sess] of Object.entries(sessionsStore)) {
    if (sess.userId === target.id) delete sessionsStore[tok];
  }
  if (userPrefsStore[target.id]) {
    delete userPrefsStore[target.id];
    saveUserPrefs(userPrefsStore);
  }
  saveUsers(usersStore);
  saveSessions(sessionsStore);
  return res.json({ ok: true });
});

// ============================================================================
// Global Server Config & Per-Profile Layout Preferences Endpoints
// ============================================================================
app.get('/api/config/branding', (_req, res) => {
  const gs = globalConfigStore?.generalSettings;
  if (!gs || typeof gs !== 'object') {
    return res.json({ ok: true, branding: null });
  }
  return res.json({
    ok: true,
    branding: {
      appTitle: gs.appTitle,
      appSubtitle: gs.appSubtitle,
      headerBadgeText: gs.headerBadgeText,
      logoType: gs.logoType,
      logoIcon: gs.logoIcon,
      logoColor: gs.logoColor,
      customLogoDataUrl: gs.customLogoDataUrl ?? null,
    },
  });
});

function stripHeavyBlobsFromConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return cfg;
  const next = { ...cfg };

  if (cfg.generalSettings && typeof cfg.generalSettings === 'object') {
    const { cyberBgImageDataUrl: _bg, ...liteGs } = cfg.generalSettings;
    next.generalSettings = {
      ...liteGs,
      cyberBgImageDataUrl: null,
    };
  }

  if (cfg.alertReportSettings && typeof cfg.alertReportSettings === 'object') {
    const hasCustomAlarm = Boolean(cfg.alertReportSettings.customAlarmDataUrl);
    next.alertReportSettings = {
      ...cfg.alertReportSettings,
      customAlarmDataUrl: hasCustomAlarm ? '__KEEP_SERVER_AUDIO__' : null,
    };
  }

  return next;
}

app.get('/api/config/global/version', requireAuth, (_req, res) => {
  return res.json({
    ok: true,
    updatedAt: globalConfigStore?.updatedAt || 0,
  });
});

app.get('/api/config/alarm-audio', requireAuth, (_req, res) => {
  const ar = globalConfigStore?.alertReportSettings;
  return res.json({
    ok: true,
    customAlarmDataUrl: ar?.customAlarmDataUrl || null,
    customAlarmFileName: ar?.customAlarmFileName || null,
  });
});

app.get('/api/config/global', requireAuth, (req, res) => {
  const isLite = req.query.lite === '1' || req.query.lite === 'true';
  return res.json({
    ok: true,
    config: isLite ? stripHeavyBlobsFromConfig(globalConfigStore) : globalConfigStore,
  });
});

app.put('/api/config/global', requireAuth, (req, res) => {
  if (req.authUser.role === 'viewer') {
    return res.status(403).json({
      ok: false,
      error: 'Role Viewer hanya dapat mengubah tata letak profil sendiri, bukan konfigurasi global server.',
    });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const prev = globalConfigStore && typeof globalConfigStore === 'object' ? globalConfigStore : {};

  const mergedGeneralSettings =
    req.authUser.role === 'admin' || !prev.generalSettings
      ? body.generalSettings && typeof body.generalSettings === 'object'
        ? body.generalSettings
        : prev.generalSettings || null
      : prev.generalSettings;

  let mergedAlertReport = prev.alertReportSettings || null;
  if (body.alertReportSettings && typeof body.alertReportSettings === 'object') {
    const incomingAr = { ...body.alertReportSettings };
    if (incomingAr.customAlarmDataUrl === '__KEEP_SERVER_AUDIO__') {
      incomingAr.customAlarmDataUrl = prev.alertReportSettings?.customAlarmDataUrl || null;
    }
    mergedAlertReport = incomingAr;
  }

  const next = {
    rooms: Array.isArray(body.rooms) ? body.rooms : prev.rooms || [],
    sensitivity:
      body.sensitivity && typeof body.sensitivity === 'object'
        ? body.sensitivity
        : prev.sensitivity || null,
    generalSettings: mergedGeneralSettings,
    alertReportSettings: mergedAlertReport,
    updatedAt: Date.now(),
    updatedBy: req.authUser.username,
  };

  globalConfigStore = next;
  saveGlobalConfig(globalConfigStore);
  return res.json({ ok: true, config: stripHeavyBlobsFromConfig(globalConfigStore) });
});

app.get('/api/preferences/me', requireAuth, (req, res) => {
  const prefs = userPrefsStore[req.authUser.id] || null;
  return res.json({ ok: true, prefs });
});

app.put('/api/preferences/me', requireAuth, (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const prev = userPrefsStore[req.authUser.id] || {};

  const validThemes = ['atmosphere', 'atmosphere-dark'];
  const normalizedTheme = validThemes.includes(body.theme)
    ? body.theme
    : body.theme === 'light'
    ? 'atmosphere'
    : body.theme === 'dark' || body.theme === 'cyberpunk'
    ? 'atmosphere-dark'
    : validThemes.includes(prev.theme)
    ? prev.theme
    : 'atmosphere-dark';
  const validWindows = [0, 1, 2, 4, 6, 9, 12];
  const validCols = [1, 2, 3, 4];
  const validSortKeys = [
    'custom',
    'name',
    'floor',
    'count',
    'capacity',
    'remaining',
    'percent',
    'peak',
    'status',
  ];

  const next = {
    theme: normalizedTheme,
    windowCount: validWindows.includes(Number(body.windowCount))
      ? Number(body.windowCount)
      : prev.windowCount ?? 4,
    gridCols: validCols.includes(Number(body.gridCols))
      ? Number(body.gridCols)
      : prev.gridCols ?? 2,
    roomOrder: Array.isArray(body.roomOrder)
      ? body.roomOrder.filter((id) => typeof id === 'string')
      : Array.isArray(prev.roomOrder)
      ? prev.roomOrder
      : [],
    summaryViewMode:
      body.summaryViewMode === 'table' || body.summaryViewMode === 'cards'
        ? body.summaryViewMode
        : prev.summaryViewMode || 'cards',
    summarySortBy: validSortKeys.includes(body.summarySortBy)
      ? body.summarySortBy
      : prev.summarySortBy || 'custom',
    summarySortDir:
      body.summarySortDir === 'asc' || body.summarySortDir === 'desc'
        ? body.summarySortDir
        : prev.summarySortDir || 'desc',
    showBoxes: typeof body.showBoxes === 'boolean' ? body.showBoxes : prev.showBoxes ?? true,
    updatedAt: Date.now(),
  };

  userPrefsStore[req.authUser.id] = next;
  saveUserPrefs(userPrefsStore);
  return res.json({ ok: true, prefs: next });
});

// ============================================================================
// Server-Side ONNX YOLO PPE / APD Detection Engine Endpoints
// ============================================================================
app.get('/api/ppe/status', requireAuth, (_req, res) => {
  return res.json({ ok: true, ...ppeEngine.getStatus() });
});

app.post('/api/ppe/download-preset', requireAuth, (req, res) => {
  if (req.authUser.role === 'viewer') {
    return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat mengunduh model AI server.' });
  }
  const { presetId, customUrl, modelName } = req.body || {};
  let url = '';
  let fileName = '';
  let displayName = '';

  if (presetId) {
    const found = PPE_MODEL_PRESETS.find((p) => p.id === presetId);
    if (!found) {
      return res.status(400).json({ ok: false, error: 'Preset model PPE tidak ditemukan.' });
    }
    url = found.url;
    fileName = found.fileName;
    displayName = found.name;
  } else if (typeof customUrl === 'string' && /^https?:\/\/.+/i.test(customUrl.trim())) {
    url = customUrl.trim();
    const urlBase = url.split('?')[0].split('/').pop() || 'custom-ppe.onnx';
    fileName = urlBase.endsWith('.onnx') ? urlBase : 'custom-ppe.onnx';
    displayName = (typeof modelName === 'string' && modelName.trim()) || fileName;
  } else {
    return res.status(400).json({ ok: false, error: 'Pilih preset model atau masukkan URL .onnx yang valid.' });
  }

  // Start async download so the client can poll live progress via /api/ppe/status
  ppeEngine.downloadModel(url, fileName, displayName, presetId || null).catch((err) => {
    console.warn('[PPE ONNX] Download failed:', err instanceof Error ? err.message : err);
  });

  return res.json({ ok: true, message: 'Unduhan model ONNX PPE dimulai.' });
});

app.post(
  '/api/ppe/upload-model',
  requireAuth,
  express.raw({ type: 'application/octet-stream', limit: '220mb' }),
  async (req, res) => {
    if (req.authUser.role === 'viewer') {
      return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat mengunggah model AI.' });
    }
    try {
      const buf = req.body;
      if (!Buffer.isBuffer(buf) || buf.length < 1024) {
        return res.status(400).json({ ok: false, error: 'File model ONNX kosong atau tidak valid.' });
      }
      const rawName = decodeURIComponent(String(req.headers['x-model-name'] || 'custom-ppe.onnx'));
      const meta = await ppeEngine.saveUploadedModel(buf, rawName);
      return res.json({ ok: true, meta, status: ppeEngine.getStatus() });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal memuat model ONNX yang diunggah.',
      });
    }
  }
);

app.delete('/api/ppe/model', requireAuth, (req, res) => {
  if (req.authUser.role === 'viewer') {
    return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat menghapus model AI.' });
  }
  ppeEngine.removeActiveModel();
  return res.json({ ok: true, status: ppeEngine.getStatus() });
});

app.post('/api/ppe/detect', requireAuth, async (req, res) => {
  try {
    const {
      rtspUrl,
      imageBase64,
      requiredItems = [],
      persons = [],
      confidence = 0.4,
      srcW = 0,
      srcH = 0,
    } = req.body || {};

    let jpegBuffer = null;

    // Zero-upload fast path: reuse latest in-memory JPEG frame directly from the RTSP Worker Pool!
    if (typeof rtspUrl === 'string' && rtspUrl.trim()) {
      const worker = workerPool.get(rtspUrl.trim());
      if (worker && worker.latestFrame) {
        jpegBuffer = worker.latestFrame;
      }
    }

    if (!jpegBuffer && typeof imageBase64 === 'string' && imageBase64.length > 32) {
      const clean = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      jpegBuffer = Buffer.from(clean, 'base64');
    }

    if (!jpegBuffer) {
      return res.status(400).json({ ok: false, engine: 'none', error: 'Frame gambar belum tersedia.' });
    }

    const result = await ppeEngine.detectJpeg(jpegBuffer, {
      requiredItems: Array.isArray(requiredItems) ? requiredItems : [],
      persons: Array.isArray(persons) ? persons : [],
      confidence: Number(confidence) || 0.4,
      targetSrcW: Number(srcW) || 0,
      targetSrcH: Number(srcH) || 0,
    });
    return res.json(result);
  } catch (err) {
    return res.status(500).json({
      ok: false,
      engine: 'none',
      error: err instanceof Error ? err.message : 'Terjadi kesalahan saat deteksi APD.',
    });
  }
});

// ============================================================================
// Persistent Captured Events Store (APD, New Face, Restricted Area, Motion, Capacity)
// ============================================================================
app.get('/api/events', requireAuth, (req, res) => {
  const kindFilter = typeof req.query.kind === 'string' ? req.query.kind.trim() : '';
  const list = kindFilter
    ? eventsStore.filter((e) => e.kind === kindFilter)
    : eventsStore;
  return res.json({ ok: true, events: list });
});

app.post('/api/events', requireAuth, (req, res) => {
  const ev = req.body && typeof req.body === 'object' ? req.body : null;
  if (!ev || !ev.id || !ev.roomId) {
    return res.status(400).json({ ok: false, error: 'Data event tidak valid.' });
  }
  const existingIdx = eventsStore.findIndex((item) => item.id === ev.id);
  if (existingIdx !== -1) {
    eventsStore[existingIdx] = { ...eventsStore[existingIdx], ...ev };
  } else {
    eventsStore.unshift(ev);
    if (eventsStore.length > MAX_STORED_EVENTS) {
      eventsStore = eventsStore.slice(0, MAX_STORED_EVENTS);
    }
  }
  saveEventsStore(eventsStore);
  return res.status(201).json({ ok: true, event: ev });
});

app.post('/api/events/acknowledge-all', requireAuth, (_req, res) => {
  eventsStore = eventsStore.map((e) => ({ ...e, acknowledged: true }));
  saveEventsStore(eventsStore);
  return res.json({ ok: true, count: eventsStore.length });
});

app.post('/api/events/bulk-delete', requireAuth, (req, res) => {
  if (req.authUser.role === 'viewer') {
    return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat menghapus event.' });
  }
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id) => typeof id === 'string') : [];
  if (ids.length === 0) {
    return res.status(400).json({ ok: false, error: 'Pilih minimal 1 event untuk dihapus.' });
  }
  const idSet = new Set(ids);
  const before = eventsStore.length;
  eventsStore = eventsStore.filter((e) => !idSet.has(e.id));
  const deletedCount = before - eventsStore.length;
  saveEventsStore(eventsStore);
  return res.json({ ok: true, deletedCount, remaining: eventsStore.length });
});

app.patch('/api/events/:id', requireAuth, (req, res) => {
  const target = eventsStore.find((e) => e.id === req.params.id);
  if (!target) {
    return res.status(404).json({ ok: false, error: 'Event tidak ditemukan.' });
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (typeof body.acknowledged === 'boolean') target.acknowledged = body.acknowledged;
  if (body.deliveryStatus && typeof body.deliveryStatus === 'object') {
    target.deliveryStatus = { ...(target.deliveryStatus || {}), ...body.deliveryStatus };
  }
  if (typeof body.registeredPersonId === 'string') target.registeredPersonId = body.registeredPersonId;
  if (typeof body.registeredPersonName === 'string') target.registeredPersonName = body.registeredPersonName;
  saveEventsStore(eventsStore);
  return res.json({ ok: true, event: target });
});

app.delete('/api/events/:id', requireAuth, (req, res) => {
  if (req.authUser.role === 'viewer') {
    return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat menghapus event.' });
  }
  const idx = eventsStore.findIndex((e) => e.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ ok: false, error: 'Event tidak ditemukan.' });
  }
  eventsStore.splice(idx, 1);
  saveEventsStore(eventsStore);
  return res.json({ ok: true, remaining: eventsStore.length });
});

app.delete('/api/events', requireAuth, (req, res) => {
  if (req.authUser.role === 'viewer') {
    return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat menghapus event.' });
  }
  const kindFilter = typeof req.query.kind === 'string' ? req.query.kind.trim() : '';
  if (kindFilter) {
    eventsStore = eventsStore.filter((e) => e.kind !== kindFilter);
  } else {
    eventsStore = [];
  }
  saveEventsStore(eventsStore);
  return res.json({ ok: true, remaining: eventsStore.length });
});

// ============================================================================
// Server-Side Face Recognition Engine Endpoints
// ============================================================================
async function resolveJpegBufferFromRequest(body) {
  const { rtspUrl, imageBase64 } = body || {};
  if (typeof imageBase64 === 'string' && imageBase64.length > 32) {
    const clean = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
    return Buffer.from(clean, 'base64');
  }
  if (typeof rtspUrl === 'string' && rtspUrl.trim()) {
    const worker = workerPool.get(rtspUrl.trim());
    if (worker && worker.latestFrame) {
      return worker.latestFrame;
    }
  }
  return null;
}

app.get('/api/faces/status', requireAuth, (_req, res) => {
  return res.json({ ok: true, ...faceEngine.getStatus() });
});

app.post('/api/faces/download-models', requireAuth, (req, res) => {
  if (req.authUser.role === 'viewer') {
    return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat mengunduh model AI.' });
  }
  faceEngine.downloadDefaultModels().catch(() => undefined);
  return res.json({ ok: true, status: faceEngine.getStatus() });
});

app.get('/api/faces/persons', requireAuth, (_req, res) => {
  return res.json({ ok: true, persons: faceEngine.listPersons(), status: faceEngine.getStatus() });
});

app.post('/api/faces/persons', requireAuth, async (req, res) => {
  if (req.authUser.role === 'viewer') {
    return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat mendaftarkan wajah.' });
  }
  try {
    const { name, department, notes, cropBox, srcW, srcH, isPersonBox, source, eventId } = req.body || {};
    const jpegBuffer = await resolveJpegBufferFromRequest(req.body);
    if (!jpegBuffer) {
      return res.status(400).json({ ok: false, error: 'Foto wajah atau frame CCTV tidak tersedia.' });
    }
    const person = await faceEngine.registerPerson({
      name,
      department,
      notes,
      jpegBuffer,
      cropBox,
      srcW: Number(srcW) || 0,
      srcH: Number(srcH) || 0,
      isPersonBox: Boolean(isPersonBox),
      source: source || 'upload',
    });

    // If registered directly from a captured new_face event, mark that event as registered
    if (typeof eventId === 'string' && eventId) {
      const ev = eventsStore.find((e) => e.id === eventId);
      if (ev) {
        ev.registeredPersonId = person.id;
        ev.registeredPersonName = person.name;
        ev.acknowledged = true;
        saveEventsStore(eventsStore);
      }
    }

    return res.status(201).json({ ok: true, person, status: faceEngine.getStatus() });
  } catch (err) {
    return res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal mendaftarkan wajah.',
    });
  }
});

app.patch('/api/faces/persons/:id', requireAuth, (req, res) => {
  if (req.authUser.role === 'viewer') {
    return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat mengubah data wajah.' });
  }
  try {
    const person = faceEngine.updatePerson(req.params.id, req.body || {});
    return res.json({ ok: true, person });
  } catch (err) {
    return res.status(404).json({ ok: false, error: err instanceof Error ? err.message : 'Gagal memperbarui data.' });
  }
});

app.post('/api/faces/persons/:id/samples', requireAuth, async (req, res) => {
  if (req.authUser.role === 'viewer') {
    return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat menambah sample wajah.' });
  }
  try {
    const { cropBox, srcW, srcH, isPersonBox, source, eventId } = req.body || {};
    const jpegBuffer = await resolveJpegBufferFromRequest(req.body);
    if (!jpegBuffer) {
      return res.status(400).json({ ok: false, error: 'Foto wajah atau frame CCTV tidak tersedia.' });
    }
    const person = await faceEngine.addSampleToPerson(req.params.id, {
      jpegBuffer,
      cropBox,
      srcW: Number(srcW) || 0,
      srcH: Number(srcH) || 0,
      isPersonBox: Boolean(isPersonBox),
      source: source || 'upload',
    });

    if (typeof eventId === 'string' && eventId) {
      const ev = eventsStore.find((e) => e.id === eventId);
      if (ev) {
        ev.registeredPersonId = person.id;
        ev.registeredPersonName = person.name;
        ev.acknowledged = true;
        saveEventsStore(eventsStore);
      }
    }

    return res.json({ ok: true, person, status: faceEngine.getStatus() });
  } catch (err) {
    return res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal menambah sample wajah.',
    });
  }
});

app.delete('/api/faces/persons/:id/samples/:sampleId', requireAuth, (req, res) => {
  if (req.authUser.role === 'viewer') {
    return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat menghapus sample.' });
  }
  try {
    const person = faceEngine.deleteSample(req.params.id, req.params.sampleId);
    return res.json({ ok: true, person, status: faceEngine.getStatus() });
  } catch (err) {
    return res.status(404).json({ ok: false, error: err instanceof Error ? err.message : 'Sample tidak ditemukan.' });
  }
});

app.delete('/api/faces/persons/:id', requireAuth, (req, res) => {
  if (req.authUser.role === 'viewer') {
    return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat menghapus data wajah.' });
  }
  const ok = faceEngine.deletePerson(req.params.id);
  if (!ok) {
    return res.status(404).json({ ok: false, error: 'Data orang tidak ditemukan.' });
  }
  return res.json({ ok: true, status: faceEngine.getStatus() });
});

app.post('/api/faces/recognize', requireAuth, async (req, res) => {
  try {
    const { persons = [], threshold, srcW = 0, srcH = 0 } = req.body || {};
    const jpegBuffer = await resolveJpegBufferFromRequest(req.body);
    if (!jpegBuffer) {
      return res.status(400).json({ ok: false, matches: [], error: 'Frame gambar belum tersedia.' });
    }
    const result = await faceEngine.recognizePersonsInJpeg(jpegBuffer, {
      persons: Array.isArray(persons) ? persons : [],
      threshold: typeof threshold === 'number' ? threshold : undefined,
      targetSrcW: Number(srcW) || 0,
      targetSrcH: Number(srcH) || 0,
    });
    return res.json(result);
  } catch (err) {
    return res.status(500).json({
      ok: false,
      matches: [],
      error: err instanceof Error ? err.message : 'Gagal menjalankan pengenalan wajah.',
    });
  }
});

app.post('/api/faces/capture-preview', requireAuth, async (req, res) => {
  const rtspUrl = typeof req.body?.rtspUrl === 'string' ? req.body.rtspUrl.trim() : '';
  if (!isValidStreamUrl(rtspUrl)) {
    return res.status(400).json({ ok: false, error: 'URL RTSP/stream kamera tidak valid.' });
  }
  if (!FFMPEG_BIN) {
    return res.status(503).json({ ok: false, error: 'FFmpeg tidak tersedia di server.' });
  }

  const existing = workerPool.get(rtspUrl);
  if (existing && existing.latestFrame && Date.now() - existing.updatedAt < 10000) {
    existing.lastAccessedAt = Date.now();
    return res.json({
      ok: true,
      imageDataUrl: `data:image/jpeg;base64,${existing.latestFrame.toString('base64')}`,
    });
  }

  const worker = getOrCreateWorker(rtspUrl, 3, 640);
  worker.lastAccessedAt = Date.now();
  try {
    const frame = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        worker.waiters = worker.waiters.filter((w) => w.resolve !== resolve);
        resolve(null);
      }, 6500);
      worker.waiters.push({ resolve, reject, timer });
    });
    if (!frame) {
      return res.status(504).json({ ok: false, error: 'Timeout mengambil frame dari kamera CCTV.' });
    }
    return res.json({
      ok: true,
      imageDataUrl: `data:image/jpeg;base64,${frame.toString('base64')}`,
    });
  } catch (err) {
    return res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal capture dari kamera CCTV.',
    });
  }
});

app.post(
  '/api/faces/upload-model',
  requireAuth,
  express.raw({ type: 'application/octet-stream', limit: '220mb' }),
  async (req, res) => {
    if (req.authUser.role === 'viewer') {
      return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat mengunggah model AI.' });
    }
    try {
      const buf = req.body;
      if (!Buffer.isBuffer(buf) || buf.length < 1024) {
        return res.status(400).json({ ok: false, error: 'File model ONNX tidak valid.' });
      }
      const rawName = decodeURIComponent(String(req.headers['x-model-name'] || 'face_recognition.onnx'));
      const meta = await faceEngine.saveUploadedOnnxModel(buf, rawName);
      return res.json({ ok: true, meta, status: faceEngine.getStatus() });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal memuat model Face Recognition ONNX.',
      });
    }
  }
);

app.delete('/api/faces/model', requireAuth, (req, res) => {
  if (req.authUser.role === 'viewer') {
    return res.status(403).json({ ok: false, error: 'Role Viewer tidak dapat menghapus model AI.' });
  }
  faceEngine.removeOnnxModel();
  return res.json({ ok: true, status: faceEngine.getStatus() });
});

/**
 * Stop an active RTSP worker immediately when a room camera is paused/deleted.
 */
app.post('/api/rtsp/stop', (req, res) => {
  const streamUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  if (streamUrl) {
    workerBackoff.delete(streamUrl);
    if (workerPool.has(streamUrl)) {
      const w = workerPool.get(streamUrl);
      if (w) w.stoppedManually = true;
      stopWorker(streamUrl);
    }
  }
  res.json({ ok: true, activeStreams: workerPool.size });
});

/**
 * Test RTSP / camera stream connectivity by grabbing a single frame.
 */
app.get('/api/rtsp/test', (req, res) => {
  const streamUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!isValidStreamUrl(streamUrl)) {
    return res
      .status(400)
      .json({ ok: false, error: 'URL stream tidak valid. Gunakan protokol rtsp://, http://, atau https://' });
  }
  if (!FFMPEG_BIN) {
    return res.status(503).json({
      ok: false,
      error: 'FFmpeg tidak tersedia di server. Jalankan npm install atau install FFmpeg di PATH.',
    });
  }

  // Fast path: if worker already has a fresh frame, return it immediately!
  const existing = workerPool.get(streamUrl);
  if (existing && existing.latestFrame && Date.now() - existing.updatedAt < 5000) {
    existing.lastAccessedAt = Date.now();
    return res.json({
      ok: true,
      bytes: existing.latestFrame.length,
      previewDataUrl: `data:image/jpeg;base64,${existing.latestFrame.toString('base64')}`,
    });
  }

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    ...(streamUrl.startsWith('rtsp') ? ['-rtsp_transport', 'tcp'] : []),
    '-i',
    streamUrl,
    '-frames:v',
    '1',
    '-f',
    'image2pipe',
    '-vcodec',
    'mjpeg',
    '-q:v',
    '5',
    'pipe:1',
  ];

  const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const chunks = [];
  let stderrText = '';
  let settled = false;

  const timer = setTimeout(() => {
    if (!settled) {
      settled = true;
      proc.kill('SIGKILL');
      res.status(504).json({
        ok: false,
        error: 'Timeout saat menghubungi kamera (10 detik). Periksa IP/port/kredensial RTSP.',
      });
    }
  }, 10000);

  proc.stdout.on('data', (chunk) => chunks.push(chunk));
  proc.stderr.on('data', (chunk) => {
    stderrText += chunk.toString();
  });

  proc.on('close', (code) => {
    clearTimeout(timer);
    if (settled) return;
    settled = true;
    const frame = Buffer.concat(chunks);
    if (code === 0 && frame.length > 0) {
      res.json({
        ok: true,
        bytes: frame.length,
        previewDataUrl: `data:image/jpeg;base64,${frame.toString('base64')}`,
      });
    } else {
      res.status(502).json({
        ok: false,
        error: stderrText.trim() || `Gagal membaca stream (exit code ${code}).`,
      });
    }
  });
});

/**
 * High-scalability snapshot endpoint backed by the shared RTSP worker pool.
 * Returns the latest decoded JPEG frame immediately and closes the HTTP request,
 * so 5–20+ RTSP cameras can run background AI detection & on-demand Live View
 * without ever hitting Chrome/Edge's 6-connection HTTP/1.1 limit.
 */
app.get('/api/rtsp/frame', async (req, res) => {
  const streamUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const fps = Math.min(10, Math.max(1, Number(req.query.fps) || 3));
  const width = Math.min(1280, Math.max(320, Number(req.query.width) || 640));
  const sinceSeq = Number(req.query.since || 0);

  if (!isValidStreamUrl(streamUrl)) {
    return res.status(400).json({ error: 'URL RTSP/stream tidak valid.' });
  }
  if (!FFMPEG_BIN) {
    return res.status(503).json({ error: 'FFmpeg tidak ditemukan untuk mendekode RTSP.' });
  }

  // Prevent FFmpeg respawn storms: if this camera recently failed, return fast 503 during cooldown
  const backoff = workerBackoff.get(streamUrl);
  if (backoff && backoff.retryAfter > Date.now() && !workerPool.has(streamUrl)) {
    const retryInSec = Math.max(1, Math.ceil((backoff.retryAfter - Date.now()) / 1000));
    res.set({
      'Cache-Control': 'no-store',
      'Retry-After': String(retryInSec),
      'Access-Control-Allow-Origin': '*',
    });
    return res.status(503).json({
      backoff: true,
      retryInSec,
      error: `${backoff.lastError} (coba lagi dalam ${retryInSec} dtk)`,
    });
  }

  const worker = getOrCreateWorker(streamUrl, fps, width);
  worker.lastAccessedAt = Date.now();

  try {
    let frame = worker.latestFrame;
    // Non-blocking warm-up: wait at most 1.2s for a brand-new FFmpeg handshake; if still connecting,
    // immediately return 202 Accepted so the browser's HTTP socket is NEVER held pending for 8.5s!
    if (!frame || Date.now() - worker.updatedAt > 15000) {
      frame = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          worker.waiters = worker.waiters.filter((w) => w.resolve !== resolve);
          resolve(null);
        }, 1200);
        worker.waiters.push({ resolve, reject, timer });
      });
    }

    if (!frame) {
      res.set({
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      return res.status(202).json({
        warming: true,
        message: 'Kamera RTSP sedang handshake di server...',
      });
    }

    // Zero-byte fast return if client already received this exact frame sequence
    if (sinceSeq > 0 && worker.frameSeq === sinceSeq) {
      res.set({
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'X-Frame-Seq': String(worker.frameSeq),
        'X-Frame-Age-Ms': String(Math.max(0, Date.now() - worker.updatedAt)),
        'Access-Control-Allow-Origin': '*',
      });
      return res.status(204).end();
    }

    res.set({
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Frame-Seq': String(worker.frameSeq),
      'X-Frame-Age-Ms': String(Math.max(0, Date.now() - worker.updatedAt)),
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    return res.send(frame);
  } catch (err) {
    return res.status(502).json({
      error: err instanceof Error ? err.message : 'Gagal mengambil frame dari kamera RTSP.',
    });
  }
});

/**
 * Optional MJPEG stream endpoint (also backed by the shared worker pool).
 */
app.get('/api/rtsp/stream', (req, res) => {
  const streamUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const fps = Math.min(10, Math.max(1, Number(req.query.fps) || 3));
  const width = Math.min(1280, Math.max(320, Number(req.query.width) || 768));

  if (!isValidStreamUrl(streamUrl)) {
    return res.status(400).json({ error: 'URL RTSP/stream tidak valid.' });
  }
  if (!FFMPEG_BIN) {
    return res.status(503).json({ error: 'FFmpeg tidak ditemukan untuk mendekode RTSP.' });
  }

  const worker = getOrCreateWorker(streamUrl, fps, width);
  worker.lastAccessedAt = Date.now();

  res.writeHead(200, {
    'Content-Type': 'multipart/x-mixed-replace; boundary=frame',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    Pragma: 'no-cache',
    Connection: 'keep-alive',
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  });

  worker.subscribers.add(res);
  if (worker.latestFrame) {
    res.write(
      `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${worker.latestFrame.length}\r\n\r\n`
    );
    res.write(worker.latestFrame);
    res.write('\r\n');
  }

  const cleanup = () => {
    worker.subscribers.delete(res);
    worker.lastAccessedAt = Date.now();
  };

  req.on('close', cleanup);
  req.on('aborted', cleanup);
});

function decodeDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  const mimeType = match[1];
  const base64 = match[2];
  const buffer = Buffer.from(base64, 'base64');
  const ext = mimeType.includes('png') ? 'png' : 'jpg';
  return { mimeType, base64, buffer, ext };
}

async function dispatchTelegram(cfg, caption, imageInfo) {
  const token = String(cfg?.telegramBotToken || '').trim();
  const rawChatIds = String(cfg?.telegramChatId || '').trim();
  if (!token || !rawChatIds) {
    return { ok: false, message: 'Bot Token atau Chat ID Telegram belum diisi.' };
  }

  const chatIds = rawChatIds
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const errors = [];
  let sentCount = 0;

  for (const chatId of chatIds) {
    try {
      let resp;
      if (imageInfo) {
        const form = new FormData();
        form.append('chat_id', chatId);
        form.append('caption', caption);
        const blob = new Blob([imageInfo.buffer], { type: imageInfo.mimeType });
        form.append('photo', blob, `restricted-alert.${imageInfo.ext}`);
        resp = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
          method: 'POST',
          body: form,
        });
      } else {
        resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text: caption }),
        });
      }

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || data.ok === false) {
        errors.push(`Chat ${chatId}: ${data.description || `HTTP ${resp.status}`}`);
      } else {
        sentCount += 1;
      }
    } catch (err) {
      errors.push(`Chat ${chatId}: ${err instanceof Error ? err.message : 'Network error'}`);
    }
  }

  if (sentCount > 0 && errors.length === 0) {
    return {
      ok: true,
      message: `Terkirim ke ${sentCount} tujuan Telegram${imageInfo ? ' (dengan screenshot)' : ''}.`,
    };
  }
  if (sentCount > 0) {
    return {
      ok: true,
      message: `Terkirim ke ${sentCount}/${chatIds.length} tujuan. Error: ${errors.join('; ')}`,
    };
  }
  return { ok: false, message: errors.join('; ') || 'Gagal mengirim ke Telegram.' };
}

async function dispatchWhatsApp(cfg, caption, alert, imageInfo) {
  const provider = String(cfg?.waProvider || 'fonnte');
  const token = String(cfg?.waToken || '').trim();
  const target = String(cfg?.waTarget || '').trim();
  const webhookUrl = String(cfg?.waWebhookUrl || '').trim();
  const phoneNumberId = String(cfg?.waPhoneNumberId || '').trim();

  if (provider === 'fonnte') {
    if (!token || !target) {
      return { ok: false, message: 'Token Fonnte atau Nomor/Group WA tujuan belum diisi.' };
    }
    try {
      const form = new FormData();
      form.append('target', target);
      form.append('message', caption);
      if (imageInfo) {
        const blob = new Blob([imageInfo.buffer], { type: imageInfo.mimeType });
        form.append('file', blob, `restricted-alert.${imageInfo.ext}`);
      }
      const resp = await fetch('https://api.fonnte.com/send', {
        method: 'POST',
        headers: { Authorization: token },
        body: form,
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || data.status === false) {
        return {
          ok: false,
          message: data.reason || data.detail || `Fonnte HTTP ${resp.status}`,
        };
      }
      return {
        ok: true,
        message: `Terkirim ke WhatsApp via Fonnte (${target})${imageInfo ? ' + screenshot' : ''}.`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Gagal menghubungi API Fonnte.',
      };
    }
  }

  if (provider === 'cloud_api') {
    if (!token || !phoneNumberId || !target) {
      return {
        ok: false,
        message: 'Access Token, Phone Number ID, atau Nomor Tujuan WA Cloud API belum diisi.',
      };
    }
    try {
      let mediaId = null;
      if (imageInfo) {
        const mediaForm = new FormData();
        mediaForm.append('messaging_product', 'whatsapp');
        mediaForm.append('type', imageInfo.mimeType);
        const blob = new Blob([imageInfo.buffer], { type: imageInfo.mimeType });
        mediaForm.append('file', blob, `restricted-alert.${imageInfo.ext}`);

        const upResp = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/media`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: mediaForm,
          }
        );
        const upData = await upResp.json().catch(() => ({}));
        if (!upResp.ok || !upData.id) {
          return {
            ok: false,
            message: upData?.error?.message || `Gagal upload media WA Cloud (HTTP ${upResp.status})`,
          };
        }
        mediaId = upData.id;
      }

      const payload = mediaId
        ? {
            messaging_product: 'whatsapp',
            to: target.replace(/[^\d]/g, ''),
            type: 'image',
            image: { id: mediaId, caption },
          }
        : {
            messaging_product: 'whatsapp',
            to: target.replace(/[^\d]/g, ''),
            type: 'text',
            text: { body: caption },
          };

      const msgResp = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        }
      );
      const msgData = await msgResp.json().catch(() => ({}));
      if (!msgResp.ok) {
        return {
          ok: false,
          message: msgData?.error?.message || `WA Cloud API HTTP ${msgResp.status}`,
        };
      }
      return {
        ok: true,
        message: `Terkirim via WhatsApp Cloud API ke ${target}${mediaId ? ' + screenshot' : ''}.`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Gagal menghubungi WhatsApp Cloud API.',
      };
    }
  }

  // Generic Webhook / WAHA / Go-WhatsApp / n8n endpoint
  if (!webhookUrl) {
    return { ok: false, message: 'URL Webhook / WAHA WhatsApp belum diisi.' };
  }
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
      headers['X-Api-Key'] = token;
    }
    const resp = await fetch(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        target,
        chatId: target,
        phone: target,
        caption,
        message: caption,
        roomName: alert?.roomName || 'Restricted Area',
        floor: alert?.floor || '',
        personCount: alert?.personCount ?? 0,
        maxConfidence: alert?.maxConfidence ?? 0,
        timestamp: alert?.timestamp || Date.now(),
        mimeType: imageInfo?.mimeType || null,
        imageBase64: imageInfo?.base64 || null,
        imageDataUrl: alert?.snapshotDataUrl || null,
      }),
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      return { ok: false, message: `Webhook HTTP ${resp.status}: ${txt.slice(0, 140)}` };
    }
    return {
      ok: true,
      message: `Terkirim ke Webhook WhatsApp${imageInfo ? ' (dengan screenshot)' : ''}.`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Gagal menghubungi URL Webhook WhatsApp.',
    };
  }
}

/**
 * Dispatch Restricted Area screenshot report to Telegram and/or WhatsApp.
 */
app.post('/api/alerts/send-report', async (req, res) => {
  try {
    const { channels = [], config = {}, alert = {} } = req.body || {};
    if (!Array.isArray(channels) || channels.length === 0) {
      return res.status(400).json({ ok: false, error: 'Pilih minimal 1 channel (telegram atau whatsapp).' });
    }

    const timeStr = new Date(alert.timestamp || Date.now()).toLocaleString('id-ID');
    const confStr =
      typeof alert.maxConfidence === 'number' && alert.maxConfidence > 0
        ? `${Math.round(alert.maxConfidence * 100)}%`
        : '-';
    const isHelmetAlert = alert.kind === 'helmet' || alert.kind === 'ppe';
    const isNewFaceAlert = alert.kind === 'new_face';
    const missingLabel =
      Array.isArray(alert.missingPpeItems) && alert.missingPpeItems.length > 0
        ? alert.missingPpeItems.join(', ').toUpperCase()
        : 'HELM KERJA';
    const caption =
      alert.caption ||
      (isNewFaceAlert
        ? [
            '👤 DETEKSI WAJAH BARU (BELUM TERDAFTAR)',
            `Lokasi: ${alert.roomName || 'Kamera CCTV'}${alert.floor ? ` (${alert.floor})` : ''}`,
            `Keterangan: ${alert.message || 'Wajah belum terdaftar terdeteksi di kamera.'}`,
            `Waktu: ${timeStr}`,
          ].join('\n')
        : isHelmetAlert
        ? [
            '🦺 PERINGATAN WAJIB APD / K3',
            `Lokasi: ${alert.roomName || 'Area Wajib APD'}${alert.floor ? ` (${alert.floor})` : ''}`,
            `Pelanggaran: ${alert.personCount ?? 1} orang TANPA ${missingLabel}`,
            `Waktu: ${timeStr}`,
          ].join('\n')
        : [
            '⚠️ PERINGATAN RESTRICTED AREA',
            `Lokasi: ${alert.roomName || 'Area Terlarang'}${alert.floor ? ` (${alert.floor})` : ''}`,
            `Terdeteksi: ${alert.personCount ?? 1} orang bergerak (kemiripan ${confStr})`,
            `Waktu: ${timeStr}`,
          ].join('\n'));

    const imageInfo = decodeDataUrl(alert.snapshotDataUrl);
    const results = {};

    const tasks = [];
    if (channels.includes('telegram')) {
      tasks.push(
        dispatchTelegram(config, caption, imageInfo).then((r) => {
          results.telegram = r;
        })
      );
    }
    if (channels.includes('whatsapp')) {
      tasks.push(
        dispatchWhatsApp(config, caption, alert, imageInfo).then((r) => {
          results.whatsapp = r;
        })
      );
    }

    await Promise.all(tasks);
    const anyOk = Object.values(results).some((r) => r.ok);
    const allOk = Object.values(results).every((r) => r.ok);

    return res.status(anyOk ? 200 : 502).json({
      ok: allOk,
      partial: anyOk && !allOk,
      results,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Terjadi kesalahan saat mengirim laporan.',
    });
  }
});

// Serve built React + PWA frontend directly in Standalone / Production 1-port mode
// Includes in-memory gzip cache for JS/CSS/HTML/SVG so initial load over WAN is ~75% smaller
if (existsSync(DIST_INDEX)) {
  const gzipAssetCache = new Map();
  const COMPRESSIBLE_MIME = {
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
  };

  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (!acceptEncoding.includes('gzip')) return next();

    const relPath = req.path === '/' ? '/index.html' : req.path;
    const ext = path.extname(relPath).toLowerCase();
    const contentType = COMPRESSIBLE_MIME[ext];
    if (!contentType) return next();

    const resolved = path.resolve(DIST_DIR, '.' + relPath);
    if (!resolved.startsWith(DIST_DIR) || !existsSync(resolved)) return next();

    try {
      const st = statSync(resolved);
      if (!st.isFile() || st.size < 512) return next();

      const cacheKey = `${resolved}:${st.mtimeMs}`;
      let gzBuf = gzipAssetCache.get(cacheKey);
      if (!gzBuf) {
        gzBuf = gzipSync(readFileSync(resolved), { level: 6 });
        if (gzipAssetCache.size > 60) gzipAssetCache.clear();
        gzipAssetCache.set(cacheKey, gzBuf);
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(gzBuf.length));
      if (relPath.startsWith('/assets/')) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (relPath.endsWith('sw.js') || relPath.endsWith('index.html')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
      return res.end(gzBuf);
    } catch {
      return next();
    }
  });

  app.use(
    express.static(DIST_DIR, {
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (filePath.endsWith('sw.js')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        } else if (filePath.endsWith('.webmanifest')) {
          res.setHeader('Content-Type', 'application/manifest+json');
        }
      },
    })
  );

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    return res.sendFile(DIST_INDEX);
  });
}

function getLanUrls(port) {
  const urls = [];
  const nets = networkInterfaces();
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.family === 'IPv4' && !iface.internal) {
        urls.push(`http://${iface.address}:${port}`);
      }
    }
  }
  return urls;
}

app.listen(PORT, '0.0.0.0', () => {
  console.log('============================================================');
  console.log(`  RoomSight Occupancy (${existsSync(DIST_INDEX) ? 'Standalone 1-Port Ready' : 'API Bridge Only'})`);
  console.log(`  Local   : http://localhost:${PORT}`);
  const lanUrls = getLanUrls(PORT);
  for (const u of lanUrls) {
    console.log(`  Network : ${u}`);
  }
  console.log(`  FFmpeg  : ${FFMPEG_BIN ? FFMPEG_BIN : 'NOT FOUND'}`);
  console.log('  Engine  : Pooled RTSP Frame Engine + WA/Telegram Reporter');
  console.log('============================================================');
});
