/**
 * IHS Deenovate Attendance Portal — Public Client Configuration
 * ---------------------------------------------------------------------------
 * IMPORTANT: This repository is PUBLIC (hosted on GitHub Pages).
 * NEVER place teacher PINs, Google Drive Folder IDs, API keys, or secrets here.
 * All private validation & Drive storage live in `backend/Code.gs`.
 */

window.IHS_CONFIG = Object.freeze({
  // Paste your deployed Google Apps Script Web App URL (/exec) below:
  GAS_WEB_APP_URL:
    "https://script.google.com/macros/s/AKfycbwYervPBs_3V_XpkNlNFKFv7dQwO4RHDorbIvQJSMClYdNbvD0uu-lwtPEEDPaFPWXA/exec",

  // Official institution identity
  SCHOOL_NAME: "Islamic Homeschooling (IHS) Deenovate",
  SCHOOL_SHORT_NAME: "IHS Deenovate",
  SCHOOL_ADDRESS:
    "Jl. Rawa Betan, RT. 015/RW. 006, Kp. Cipicung, Mekarsari, Kec. Cileungsi, Kab. Bogor",

  // Public GitHub Pages base URL (used by posters.html QR generator)
  PORTAL_BASE_URL: "https://mengayang20-debug.github.io/ihs-portal/",

  // Pondok center coordinates for Haversine geofencing (editable)
  SCHOOL_COORDS: Object.freeze({
    lat: -6.401254,
    lng: 107.002701,
  }),

  // Geofence radius in meters
  MAX_RADIUS_METERS: 150,

  // If true, teachers outside MAX_RADIUS_METERS may still submit by filling
  // the mandatory "Catatan / Alasan Dinas Luar" field. Set to false to hard-block.
  ALLOW_OUTSIDE_RADIUS_WITH_NOTE: true,

  // Timezone for digital clock & watermark
  TIMEZONE: "Asia/Jakarta",

  // Live selfie compression settings (keeps payload ~40–65 KB)
  CAMERA: Object.freeze({
    IDEAL_WIDTH: 720,
    IDEAL_HEIGHT: 720,
    MAX_DIMENSION: 640,
    JPEG_QUALITY: 0.72,
  }),

  // Official IHS Deenovate Asatidz roster (matches monthly sheet character-for-character)
  // Automatically refreshed via GET GAS_WEB_APP_URL?action=roster when configured.
  DEFAULT_ASATIDZ: Object.freeze([
    "Abdul Kholik, S.Pd.I., M.Pd.",
    "Ramdhan, S.Pd",
    "Aidi Ahmad Abdurrahman, S.Pd",
    "Muhammad Hakim, Lc",
    "Fakhri Rahmawan, S.Pd",
    "Andre Anugrah, S.Pd",
    "Abdul Roup, SE.,M.AK.,CCNSP",
    "Naufal Putra Rakansya",
    "Muhammad Fadillah Muiz",
    "Galeh Adi Nugroho",
  ]),
});
