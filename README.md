# IHS Deenovate Attendance Portal (`ihs-portal`)

Mobile-first QR Code Teacher Attendance Web App (Clock In & Clock Out) for **Islamic Homeschooling (IHS) Deenovate** — featuring live front-camera selfie capture with automatic WIB/GPS watermark, high-accuracy Haversine GPS geofencing, server-verified 4-digit PIN authentication, and seamless Google Sheets + Google Drive synchronization.

Hosted on GitHub Pages at:
**`https://ideabd277.github.io/ihs-portal/`**

---

## Repository Structure

```text
ihs-portal/
├── index.html              # Mobile-first attendance app (?mode=in / ?mode=out)
├── izin.html               # Mobile-first Izin / Sakit / Cuti submission page
├── posters.html            # Print-ready A4 QR code wall poster generator
├── assets/
│   ├── css/styles.css      # IHS Deenovate design system (#234F3D / #1E3A5F / #F3F7F5)
│   └── js/
│       ├── config.js       # Public client settings ONLY (no PINs or Drive IDs)
│       ├── app.js          # Camera, watermark, GPS Haversine & CORS-safe POST logic
│       ├── izin.js         # Leave/Sakit/Cuti form validation, attachment & GAS sync
│       └── qrcode.js       # Zero-dependency ISO/IEC 18004 vector SVG QR generator
├── backend/
│   └── Code.gs             # Private Google Apps Script backend (paste into Google Sheet)
└── README.md               # Deployment checklist
```

> **Security Model:** Because this repository is public for GitHub Pages hosting, **never** store teacher PINs or Google Drive Folder IDs inside `assets/js/config.js`. All PIN verification, Drive uploads, and sheet writes happen privately inside Google Apps Script (`backend/Code.gs`).

---

## Step-by-Step Deployment Checklist

### 1. Create the Google Drive Photo Folder
1. Open [Google Drive](https://drive.google.com/) and create a dedicated folder, e.g. **`Foto Presensi IHS Deenovate`**.
2. Open that folder and copy its **Folder ID** from the browser URL:
   `https://drive.google.com/drive/folders/`**`<COPY_THIS_FOLDER_ID>`**
3. Leave the folder restricted to school admins (or your preferred sharing setting). The script automatically creates `YYYY-MM` monthly subfolders inside it (and `Lampiran_Izin/YYYY-MM` for optional leave attachments).

### 2. Set Up Google Sheets & `backend/Code.gs`
1. Open your master IHS Deenovate attendance Google Sheet.
2. Go to **Extensions → Apps Script**.
3. Delete any starter code in `Code.gs`, then paste the entire contents of [`backend/Code.gs`](backend/Code.gs).
4. Verify `DRIVE_FOLDER_ID` and `SCHOOL_COORDS` at the top of `Code.gs`, then click **Save** (`Ctrl+S`).
5. In the top toolbar, select function **`setupSheets`** and click **Run**:
   - Approve the Google permissions prompt (`Review permissions → Advanced → Go to ...`).
   - This automatically initializes:
     - **`Data_Asatidz`** — Pre-seeded with the 10 IHS Deenovate Asatidz names and editable initial PINs (`1001`–`1010`). Update each teacher's PIN privately in this tab before launch!
     - **`Log_Presensi`** — Complete 14-column audit log with timestamps, GPS metrics, Google Maps link, and Drive selfie link.
     - **`Log_Izin`** — Complete 11-column leave log (`Izin` / `Sakit` / `Cuti`, date range, day count, reason, class substitute note, and optional Drive attachment link).
     - **Current Month Tab (`<Bulan> <YYYY>`, e.g. `Desember 2026`, `Januari 2027`)** — Year-safe monthly matrix with Rows `8–17` for Asatidz names, Row `7` (`C–AG`) for days `1–31`, and `COUNTIF` summary columns (`AH:AL`: `Hadir`, `Izin`, `Sakit`, `Alpa`, `Cuti`). Auto-creates new tabs every month across years.

### 3. Deploy Google Apps Script as a Web App
1. In Apps Script, click **Deploy → New deployment** (or **Deploy → Manage deployments → Edit → New version** whenever updating `Code.gs`).
2. Click the gear icon next to *Select type* → choose **Web app**.
3. Set:
   - **Description:** `IHS Deenovate Portal API`
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
4. Click **Deploy** and copy the **Web app URL** (ends with `/exec`).
5. Paste that URL into [`assets/js/config.js`](assets/js/config.js):
   ```js
   GAS_WEB_APP_URL: "https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec",
   ```
   > Whenever you edit `backend/Code.gs` later, deploy a **New version** under **Deploy → Manage deployments** so the same `/exec` URL picks up your changes.

### 4. Calibrate Pondok GPS Coordinates & Geofence Policy
1. Stand at the center of IHS Deenovate Pondok (`Jl. Rawa Betan, RT. 015/RW. 006, Kp. Cipicung, Mekarsari, Kec. Cileungsi, Kab. Bogor`) and drop a pin in Google Maps to read the exact latitude & longitude.
2. Update `SCHOOL_COORDS` in **both** [`assets/js/config.js`](assets/js/config.js) and [`backend/Code.gs`](backend/Code.gs).
3. Adjust geofence settings in both files as needed:
   - `MAX_RADIUS_METERS`: `150` (default)
   - `ALLOW_OUTSIDE_RADIUS_WITH_NOTE`: `true` requires a mandatory *"Catatan / Alasan Dinas Luar"* when outside 150m; set to `false` to hard-block submissions outside the radius.

### 5. Enable GitHub Pages & Print Official QR Posters
1. Commit and push your updated `assets/js/config.js` to the `main` branch.
2. In GitHub, go to **Settings → Pages**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` / `/ (root)` → click **Save**.
3. Wait 1–2 minutes for GitHub Pages to publish:
   - Clock In: `https://ideabd277.github.io/ihs-portal/?mode=in`
   - Clock Out: `https://ideabd277.github.io/ihs-portal/?mode=out`
   - Pengajuan Izin: `https://ideabd277.github.io/ihs-portal/izin.html`
   - Printable A4 Posters: `https://ideabd277.github.io/ihs-portal/posters.html`
4. Open `posters.html` in Chrome/Edge, click **Cetak Semua (2 A4)**, enable **Background graphics**, and laminate/mount both QR posters at the Pondok entrance.

---

## Portal Modules & Roadmap

- `index.html` — Live QR Attendance (Clock In & Clock Out with Selfie + GPS) ✅
- `izin.html` — Leave / Izin / Sakit / Cuti requests synced to `Log_Izin` & `<Bulan> <YYYY>` matrix (`I` / `S` / `C`) ✅
- `jadwal.html` — Weekly teaching schedules per Asatidz *(upcoming)*
- `mukafaah.html` — Monthly attendance & mukafaah recap view *(upcoming)*
