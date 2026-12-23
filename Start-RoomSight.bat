@echo off
setlocal
title RoomSight Occupancy - Mode Standalone
cd /d "%~dp0"

set PORT=3888
set APP_URL=http://localhost:%PORT%

echo ============================================================
echo   RoomSight Occupancy - Standalone Launcher
echo ============================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js tidak ditemukan. Install Node.js terlebih dahulu.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [INFO] Menginstall dependensi pertama kali...
  call npm.cmd install
  if errorlevel 1 (
    echo [ERROR] Gagal menjalankan npm install.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo [INFO] Membangun aplikasi produksi pertama kali...
  call npm.cmd run build
  if errorlevel 1 (
    echo [ERROR] Gagal menjalankan build aplikasi.
    pause
    exit /b 1
  )
)

:: Cek apakah server standalone sudah berjalan di port 3888
node -e "fetch('%APP_URL%/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >nul 2>&1
if %errorlevel%==0 (
  echo [INFO] RoomSight Standalone sudah aktif di %APP_URL%
  echo [INFO] Membuka browser...
  start "" "%APP_URL%"
  timeout /t 2 /nobreak >nul
  exit /b 0
)

echo [INFO] Menyalakan RoomSight Standalone di %APP_URL% ...
echo [INFO] Browser akan terbuka otomatis dalam 2 detik.
echo [INFO] Biarkan jendela ini terbuka selama monitoring aktif (Ctrl+C untuk berhenti).
echo.

start /b cmd /c "timeout /t 2 /nobreak >nul && start "" "%APP_URL%""
node server/index.js

echo.
echo [INFO] Server RoomSight berhenti.
pause
