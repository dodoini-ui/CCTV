import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const RELEASE_DIR = path.join(ROOT, 'release');
const PORTABLE_DIR = path.join(RELEASE_DIR, 'RoomSight-Portable');
const STAGE_DIR = path.join(RELEASE_DIR, '_stage');
const FINAL_EXE = path.join(RELEASE_DIR, 'RoomSight-Standalone.exe');
const DEFAULT_PORT = 3888;
const BUILD_ID = `b${Date.now()}`;

function run(cmd, args, opts = {}) {
  console.log(`\n> ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: false,
    ...opts,
  });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`);
  }
}

console.log('============================================================');
console.log('  RoomSight — Single-File Standalone EXE Compiler (.NET)');
console.log(`  Default Port : ${DEFAULT_PORT}`);
console.log(`  Build ID     : ${BUILD_ID}`);
console.log('============================================================');

// 1. Build frontend (React + TypeScript + Tailwind + PWA)
run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], { shell: true });

// 2. Clean & prepare release directories
rmSync(PORTABLE_DIR, { recursive: true, force: true });
rmSync(STAGE_DIR, { recursive: true, force: true });
rmSync(path.join(RELEASE_DIR, '~RoomSight-Standalone.DDF'), { force: true });
rmSync(path.join(RELEASE_DIR, '~RoomSight-Standalone.CAB'), { force: true });
rmSync(path.join(RELEASE_DIR, '~RoomSight-Standalone.RPT'), { force: true });
mkdirSync(PORTABLE_DIR, { recursive: true });
mkdirSync(STAGE_DIR, { recursive: true });

// 3. Bundle backend server + express + cors into a single zero-dependency CJS file via esbuild
const esbuildBin = path.join(
  ROOT,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild'
);
const bundledServerPath = path.join(PORTABLE_DIR, 'server.cjs');
run(
  esbuildBin,
  [
    'server/index.js',
    '--bundle',
    '--platform=node',
    '--format=cjs',
    '--target=node20',
    `--outfile=${bundledServerPath}`,
  ],
  { shell: true }
);

// 4. Copy dist/, node.exe, and ffmpeg.exe into Portable bundle
cpSync(path.join(ROOT, 'dist'), path.join(PORTABLE_DIR, 'dist'), { recursive: true });

const nodeExeSrc = process.execPath;
const ffmpegExeSrc = path.join(ROOT, 'node_modules', 'ffmpeg-static', 'ffmpeg.exe');
if (!existsSync(nodeExeSrc)) throw new Error(`node.exe not found at ${nodeExeSrc}`);
if (!existsSync(ffmpegExeSrc)) throw new Error(`ffmpeg.exe not found at ${ffmpegExeSrc}`);

console.log('\nCopying embedded runtime binaries (node.exe + ffmpeg.exe)...');
copyFileSync(nodeExeSrc, path.join(PORTABLE_DIR, 'node.exe'));
copyFileSync(ffmpegExeSrc, path.join(PORTABLE_DIR, 'ffmpeg.exe'));

// Portable folder launcher (works without installing Node.js or FFmpeg!)
const portableBat = `@echo off
setlocal
title RoomSight Occupancy - Standalone (Port ${DEFAULT_PORT})
cd /d "%~dp0"

if "%PORT%"=="" set PORT=${DEFAULT_PORT}
set APP_URL=http://localhost:%PORT%
set ROOMSIGHT_APP_DIR=%~dp0
set FFMPEG_PATH=%~dp0ffmpeg.exe

".\\node.exe" -e "fetch('%APP_URL%/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >nul 2>&1
if %errorlevel%==0 (
  echo [INFO] RoomSight sudah berjalan di %APP_URL% - membuka browser...
  start "" "%APP_URL%"
  exit /b 0
)

echo ============================================================
echo   RoomSight Occupancy Standalone (Port %PORT%)
echo   Membuka browser otomatis ke %APP_URL% ...
echo   Biarkan jendela ini terbuka selama monitoring aktif.
echo ============================================================
start /b cmd /c "timeout /t 2 /nobreak >nul && start "" "%APP_URL%""
".\\node.exe" ".\\server.cjs"
pause
`;
writeFileSync(path.join(PORTABLE_DIR, 'Start-RoomSight.bat'), portableBat, 'utf8');

// 5. Compile ONE SINGLE self-contained Windows .exe using built-in .NET csc.exe
const cscExe = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const zipDll =
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\System.IO.Compression.FileSystem.dll';

if (process.platform === 'win32' && existsSync(cscExe) && existsSync(zipDll)) {
  console.log('\nCreating embedded payload.zip...');
  const payloadZip = path.join(STAGE_DIR, 'payload.zip');
  run('tar.exe', ['-a', '-c', '-f', payloadZip, '-C', PORTABLE_DIR, 'node.exe', 'ffmpeg.exe', 'server.cjs', 'dist']);

  const launcherCs = `using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Threading;

class RoomSightLauncher {
  const string BuildId = "${BUILD_ID}";
  const string DefaultPort = "${DEFAULT_PORT}";

  static bool IsServerUp(string url) {
    try {
      var req = (HttpWebRequest)WebRequest.Create(url + "/api/health");
      req.Timeout = 1500;
      using (var resp = (HttpWebResponse)req.GetResponse()) {
        return resp.StatusCode == HttpStatusCode.OK;
      }
    } catch {
      return false;
    }
  }

  static void OpenBrowser(string url) {
    try {
      Process.Start(new ProcessStartInfo { FileName = url, UseShellExecute = true });
    } catch {}
  }

  static int Main() {
    Console.Title = "RoomSight Occupancy - Standalone";
    string port = Environment.GetEnvironmentVariable("PORT");
    if (string.IsNullOrWhiteSpace(port)) port = DefaultPort;
    string appUrl = "http://localhost:" + port;

    Console.WriteLine("============================================================");
    Console.WriteLine("  RoomSight Occupancy - All-in-One Standalone");
    Console.WriteLine("  Port : " + port + " (Tanpa install Node.js / FFmpeg)");
    Console.WriteLine("============================================================");
    Console.WriteLine();

    if (IsServerUp(appUrl)) {
      Console.WriteLine("[INFO] RoomSight sudah berjalan di " + appUrl);
      Console.WriteLine("[INFO] Membuka browser...");
      OpenBrowser(appUrl);
      Thread.Sleep(1500);
      return 0;
    }

    string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    string baseDir = Path.Combine(localAppData, "RoomSight-Occupancy", "runtime");
    string appDir = Path.Combine(baseDir, BuildId);
    string readyMarker = Path.Combine(appDir, ".ready");

    if (!File.Exists(readyMarker)) {
      Console.WriteLine("[INFO] Menyiapkan aplikasi pertama kali (hanya sekali)...");
      Directory.CreateDirectory(baseDir);

      // Clean older cached runtime versions cleanly
      try {
        foreach (string oldDir in Directory.GetDirectories(baseDir)) {
          if (!string.Equals(oldDir, appDir, StringComparison.OrdinalIgnoreCase)) {
            try { Directory.Delete(oldDir, true); } catch {}
          }
        }
      } catch {}

      if (Directory.Exists(appDir)) {
        try { Directory.Delete(appDir, true); } catch {}
      }
      Directory.CreateDirectory(appDir);

      string tempZip = Path.Combine(appDir, "_payload.zip");
      using (Stream res = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip")) {
        if (res == null) {
          Console.WriteLine("[ERROR] Payload aplikasi tidak ditemukan.");
          Console.ReadLine();
          return 1;
        }
        using (FileStream fs = File.Create(tempZip)) {
          res.CopyTo(fs);
        }
      }

      ZipFile.ExtractToDirectory(tempZip, appDir);
      try { File.Delete(tempZip); } catch {}
      File.WriteAllText(readyMarker, BuildId);
    }

    string nodeExe = Path.Combine(appDir, "node.exe");
    string serverJs = Path.Combine(appDir, "server.cjs");
    string ffmpegExe = Path.Combine(appDir, "ffmpeg.exe");

    Console.WriteLine("[INFO] Menyalakan server lokal di " + appUrl + " ...");
    Console.WriteLine("[INFO] Biarkan jendela ini terbuka selama monitoring aktif (Ctrl+C untuk berhenti).");
    Console.WriteLine();

    // Open browser once server responds
    new Thread(() => {
      for (int i = 0; i < 20; i++) {
        Thread.Sleep(400);
        if (IsServerUp(appUrl)) {
          OpenBrowser(appUrl);
          return;
        }
      }
      OpenBrowser(appUrl);
    }) { IsBackground = true }.Start();

    var psi = new ProcessStartInfo {
      FileName = nodeExe,
      Arguments = "\\"" + serverJs + "\\"",
      WorkingDirectory = appDir,
      UseShellExecute = false
    };
    psi.EnvironmentVariables["PORT"] = port;
    psi.EnvironmentVariables["ROOMSIGHT_APP_DIR"] = appDir;
    psi.EnvironmentVariables["FFMPEG_PATH"] = ffmpegExe;

    using (var proc = Process.Start(psi)) {
      proc.WaitForExit();
      return proc.ExitCode;
    }
  }
}
`;

  const csPath = path.join(STAGE_DIR, 'Launcher.cs');
  writeFileSync(csPath, launcherCs, 'utf8');

  if (existsSync(FINAL_EXE)) rmSync(FINAL_EXE, { force: true });

  console.log('\nCompiling RoomSight-Standalone.exe via .NET C# compiler...');
  run(cscExe, [
    '/nologo',
    '/optimize+',
    '/platform:x64',
    '/target:exe',
    `/out:${FINAL_EXE}`,
    `/reference:${zipDll}`,
    `/resource:${payloadZip},payload.zip`,
    csPath,
  ]);

  rmSync(STAGE_DIR, { recursive: true, force: true });

  if (existsSync(FINAL_EXE)) {
    const sizeMb = (statSync(FINAL_EXE).size / (1024 * 1024)).toFixed(1);
    console.log('\n============================================================');
    console.log('  SUCCESS! Single Compiled File Ready:');
    console.log(`  ${FINAL_EXE} (${sizeMb} MB)`);
    console.log('  Portable Folder Also Ready:');
    console.log(`  ${PORTABLE_DIR}`);
    console.log('============================================================');
  }
} else {
  console.log(`\nPortable folder created at: ${PORTABLE_DIR}`);
}
