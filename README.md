# RoomSight — Dashboard Okupansi Ruangan & Keamanan CCTV AI

Aplikasi dashboard web & **PWA** *real-time* untuk menghitung okupansi tiap ruangan (**hanya menghitung manusia `class === 'person'`**) sekaligus memantau **Restricted Area** (*logika Kemiripan Manusia + Bergerak*), pembatasan **Zona Deteksi (ROI)**, dan pengiriman laporan **screenshot via Telegram & WhatsApp**.

## Fitur Utama
- **Filter Ketat Khusus Orang (`person`)** + **Stabilisasi Anti-Fluktuasi RTSP** (dual-threshold hysteresis, konfirmasi multi-frame, NMS deduplikasi, model `MobileNetV2` / `Lite`).
- **4 Sumber Kamera**: RTSP / IP CCTV (*Pooled Frame Engine* — bebas limit 6 koneksi browser untuk 5–20+ kamera), Webcam, Upload Video/Foto, & Mode Demo.
- **Deteksi Latar + Live View Saat Diklik**: Deteksi AI berjalan terus meski Live View ditutup; jendela bisa di-*drag & drop* dan jumlah jendela (`1 / 2 / 4 / 6 / 9 / 12 / Semua`) bisa diatur.
- **Pembatasan Zona Deteksi (ROI Poligon)** per kamera.
- **Restricted Area & Laporan Screenshot WA / Telegram**: Logika ketat **Kemiripan Manusia + Bergerak**, pop-up persisten hingga klik **Open View**, alarm suara, serta pengiriman foto bukti via **Telegram Bot** atau **WhatsApp** (Fonnte / WA Cloud API / Webhook WAHA).
- **General Setting & 3 Tema**: Ganti logo/ikon judul, ubah penamaan halaman & label, **Mode Terang (Putih Solid)**, **Mode Gelap**, **Mode Cyberpunk 2077 HUD** (custom wallpaper + intensitas & warna lampu neon), serta **Backup/Restore Konfigurasi (.json)**.
- **Installable PWA**: Bisa di-install sebagai aplikasi desktop/HP mandiri.

---

## 1 File Compile Siap Pakai (Tanpa Install Node.js / FFmpeg di Laptop Tujuan!)
Jalankan perintah berikut kapan pun setelah mengubah kode untuk meng-compile ulang menjadi **1 file `.exe` mandiri**:
```powershell
cd C:\Users\dodoi\occupancy-dashboard
npm.cmd run build:exe
```
Hasilnya ada di folder `release\`:
- **`release\RoomSight-Standalone.exe`** (~53 MB) — **1 file tunggal** berisi Node.js + FFmpeg + Backend + Frontend PWA. Cukup salin ke laptop Windows 64-bit mana pun dan klik ganda → langsung jalan di **`http://localhost:3888`** tanpa perlu install Node.js, FFmpeg, atau `npm install`!
- **`release\RoomSight-Portable\`** — versi folder portable siap jalan (klik `Start-RoomSight.bat`).

---

## Mode Standalone 1-Klik (Dari Folder Project)

1. Klik ganda file **`Start-RoomSight.bat`** (bisa dibuat *Shortcut* ke Desktop atau folder Windows Startup `shell:startup`).
2. Server lokal 1-port langsung menyala dan browser otomatis membuka **`http://localhost:3888`**.
3. Untuk menghentikan server, tekan `Ctrl+C` di jendela terminal atau klik ganda **`Stop-RoomSight.bat`**.

Atau via PowerShell:
```powershell
cd C:\Users\dodoi\occupancy-dashboard
npm.cmd run build
npm.cmd start
```

> **Pindah pengaturan ke laptop tujuan / antar port (`:5173` → `:3888`):**
> 1. Buka tab **General Setting** → klik **Export Backup (.json)**.
> 2. Di laptop tujuan (`http://localhost:3888`), buka **General Setting** → klik **Import / Restore (.json)**.

---

## Mode Development (Untuk Mengubah Kode)
```powershell
cd C:\Users\dodoi\occupancy-dashboard
npm.cmd run dev
```
- Web Dev (HMR): `http://localhost:5173`
- API & RTSP Bridge: `http://localhost:3888/api/health`
