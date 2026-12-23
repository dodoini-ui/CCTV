@echo off
title Hentikan RoomSight Occupancy
echo Menghentikan server RoomSight Occupancy...
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'occupancy-dashboard|server/index\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host ('Berhenti PID ' + $_.ProcessId) }"
echo Selesai.
timeout /t 2 /nobreak >nul
