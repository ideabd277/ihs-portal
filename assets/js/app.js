/**
 * IHS Deenovate Attendance Portal — Frontend Application Logic
 * ---------------------------------------------------------------------------
 * Modular vanilla JS controller handling:
 *  - Dual QR routing (?mode=in / ?mode=out) & theme switching
 *  - Live Asia/Jakarta (WIB) clock
 *  - Asatidz roster (default + optional GAS ?action=roster sync) & localStorage
 *  - Live front-camera selfie capture with canvas compression & watermark burn-in
 *  - High-accuracy GPS acquisition & Haversine geofencing
 *  - CORS-safe text/plain POST submission to Google Apps Script
 */

(function () {
  "use strict";

  const CONFIG = window.IHS_CONFIG;
  if (!CONFIG) {
    console.error("IHS_CONFIG not loaded. Check assets/js/config.js.");
    return;
  }

  const STORAGE_KEYS = {
    LAST_TEACHER: "ihs_portal_last_teacher_v1",
  };

  // =========================================================================
  // Application State
  // =========================================================================
  const state = {
    mode: "in", // "in" | "out"
    stream: null,
    rawFrameCanvas: null, // Unwatermarked frame so watermark refreshes if GPS locks later
    capturedAt: null,
    photoDataUrl: null,
    photoSizeKb: 0,
    gps: {
      status: "loading", // "loading" | "ready" | "error"
      lat: null,
      lng: null,
      accuracy: null,
      distanceMeters: null,
      insideRadius: false,
      errorMessage: "",
    },
    isSubmitting: false,
    toastTimer: null,
  };

  // =========================================================================
  // DOM References
  // =========================================================================
  const dom = {
    metaThemeColor: document.getElementById("metaThemeColor"),
    schoolShortName: document.getElementById("schoolShortName"),
    schoolAddressFooter: document.getElementById("schoolAddressFooter"),
    modeBadgeLabel: document.getElementById("modeBadgeLabel"),
    tabModeIn: document.getElementById("tabModeIn"),
    tabModeOut: document.getElementById("tabModeOut"),
    clockDate: document.getElementById("clockDate"),
    clockTime: document.getElementById("clockTime"),
    clockModeTitle: document.getElementById("clockModeTitle"),
    clockModeSubtitle: document.getElementById("clockModeSubtitle"),

    configBanner: document.getElementById("configBanner"),
    errorBanner: document.getElementById("errorBanner"),
    errorBannerTitle: document.getElementById("errorBannerTitle"),
    errorBannerText: document.getElementById("errorBannerText"),

    attendanceForm: document.getElementById("attendanceForm"),
    teacherSelect: document.getElementById("teacherSelect"),
    rosterSyncHint: document.getElementById("rosterSyncHint"),
    pinInput: document.getElementById("pinInput"),
    pinToggleBtn: document.getElementById("pinToggleBtn"),
    pinEyeOpen: document.getElementById("pinEyeOpen"),
    pinEyeClosed: document.getElementById("pinEyeClosed"),

    cameraStatusPill: document.getElementById("cameraStatusPill"),
    cameraVideo: document.getElementById("cameraVideo"),
    photoPreview: document.getElementById("photoPreview"),
    cameraGuide: document.getElementById("cameraGuide"),
    cameraPlaceholder: document.getElementById("cameraPlaceholder"),
    cameraPlaceholderTitle: document.getElementById("cameraPlaceholderTitle"),
    cameraPlaceholderDesc: document.getElementById("cameraPlaceholderDesc"),
    capturePhotoBtn: document.getElementById("capturePhotoBtn"),
    retakePhotoBtn: document.getElementById("retakePhotoBtn"),
    startCameraBtn: document.getElementById("startCameraBtn"),
    cameraMetaText: document.getElementById("cameraMetaText"),
    photoSizeText: document.getElementById("photoSizeText"),

    radiusSubtitle: document.getElementById("radiusSubtitle"),
    gpsStatusPill: document.getElementById("gpsStatusPill"),
    distanceValue: document.getElementById("distanceValue"),
    accuracyValue: document.getElementById("accuracyValue"),
    coordsText: document.getElementById("coordsText"),
    refreshGpsBtn: document.getElementById("refreshGpsBtn"),
    mapsLink: document.getElementById("mapsLink"),
    geofenceBlockBanner: document.getElementById("geofenceBlockBanner"),
    geofenceLimitInline: document.getElementById("geofenceLimitInline"),
    noteContainer: document.getElementById("noteContainer"),
    noteLabel: document.getElementById("noteLabel"),
    noteHint: document.getElementById("noteHint"),
    noteInput: document.getElementById("noteInput"),

    checkIdentity: document.getElementById("checkIdentity"),
    checkPhoto: document.getElementById("checkPhoto"),
    checkGps: document.getElementById("checkGps"),
    checkRadius: document.getElementById("checkRadius"),
    submitBtn: document.getElementById("submitBtn"),
    submitSpinner: document.getElementById("submitSpinner"),
    submitBtnLabel: document.getElementById("submitBtnLabel"),

    receiptSection: document.getElementById("receiptSection"),
    receiptTitle: document.getElementById("receiptTitle"),
    receiptSubtitle: document.getElementById("receiptSubtitle"),
    receiptPhoto: document.getElementById("receiptPhoto"),
    receiptTime: document.getElementById("receiptTime"),
    receiptName: document.getElementById("receiptName"),
    receiptMode: document.getElementById("receiptMode"),
    receiptDistance: document.getElementById("receiptDistance"),
    receiptStatus: document.getElementById("receiptStatus"),
    receiptDriveRow: document.getElementById("receiptDriveRow"),
    receiptDriveLink: document.getElementById("receiptDriveLink"),
    newAttendanceBtn: document.getElementById("newAttendanceBtn"),

    toast: document.getElementById("toast"),
  };

  // =========================================================================
  // Utility Helpers
  // =========================================================================
  function isGasConfigured() {
    const url = (CONFIG.GAS_WEB_APP_URL || "").trim();
    return (
      url.length > 0 &&
      !url.includes("PASTE_GOOGLE_APPS_SCRIPT_WEB_APP_URL_HERE") &&
      /^https:\/\/script\.google\.com\//i.test(url)
    );
  }

  function showToast(message) {
    if (!dom.toast) return;
    dom.toast.textContent = message;
    dom.toast.classList.add("is-visible");
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => {
      dom.toast.classList.remove("is-visible");
    }, 3200);
  }

  function showError(title, message) {
    dom.errorBannerTitle.textContent = title || "Presensi Gagal";
    dom.errorBannerText.textContent = message;
    dom.errorBanner.classList.remove("hidden");
    dom.errorBanner.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function clearError() {
    dom.errorBanner.classList.add("hidden");
    dom.errorBannerText.textContent = "";
  }

  function setStatusPill(el, text, variant) {
    el.textContent = text;
    el.className = `status-pill status-pill--${variant}`;
  }

  /**
   * Formats a Date into WIB parts using Intl.DateTimeFormat so output is
   * guaranteed to be Asia/Jakarta regardless of device timezone.
   */
  function getWibParts(date) {
    const d = date || new Date();
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: CONFIG.TIMEZONE || "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(d);

    const map = {};
    for (const part of parts) {
      if (part.type !== "literal") {
        map[part.type] = part.value;
      }
    }

    const displayDate = new Intl.DateTimeFormat("id-ID", {
      timeZone: CONFIG.TIMEZONE || "Asia/Jakarta",
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(d);

    const timeStr = `${map.hour}:${map.minute}:${map.second}`;
    const isoDate = `${map.year}-${map.month}-${map.day}`;

    return {
      isoDate,
      timeStr,
      watermarkTimestamp: `${isoDate} ${timeStr} WIB`,
      displayDate,
    };
  }

  /**
   * Calculates exact great-circle distance in meters using the Haversine formula.
   */
  function calculateHaversineMeters(lat1, lng1, lat2, lng2) {
    const R = 6371000; // Mean Earth radius in meters
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) *
        Math.cos(toRad(lat2)) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c);
  }

  function formatDistance(meters) {
    if (meters >= 1000) {
      return `${(meters / 1000).toFixed(2)} km dari Pondok`;
    }
    return `${meters} m dari Pondok`;
  }

  // =========================================================================
  // Mode Routing (?mode=in / ?mode=out) & Live Clock
  // =========================================================================
  function resolveInitialMode() {
    const params = new URLSearchParams(window.location.search);
    const raw = (params.get("mode") || "").trim().toLowerCase();
    if (raw === "out" || raw === "pulang") {
      return "out";
    }
    return "in";
  }

  function applyMode(mode, updateUrl) {
    state.mode = mode === "out" ? "out" : "in";
    const isIn = state.mode === "in";

    document.body.dataset.mode = state.mode;
    if (dom.metaThemeColor) {
      dom.metaThemeColor.setAttribute("content", isIn ? "#234F3D" : "#1E3A5F");
    }

    dom.modeBadgeLabel.textContent = isIn ? "Masuk (IN)" : "Pulang (OUT)";
    dom.clockModeTitle.textContent = isIn ? "Clock In" : "Clock Out";
    dom.clockModeSubtitle.textContent = isIn
      ? "Presensi datang pagi"
      : "Presensi pulang tugas";

    dom.tabModeIn.classList.toggle("is-active", isIn);
    dom.tabModeIn.setAttribute("aria-selected", String(isIn));
    dom.tabModeOut.classList.toggle("is-active", !isIn);
    dom.tabModeOut.setAttribute("aria-selected", String(!isIn));

    dom.submitBtnLabel.textContent = isIn
      ? "Kirim Presensi Masuk"
      : "Kirim Presensi Pulang";

    document.title = isIn
      ? `Presensi Masuk — ${CONFIG.SCHOOL_SHORT_NAME}`
      : `Presensi Pulang — ${CONFIG.SCHOOL_SHORT_NAME}`;

    if (updateUrl && window.history && window.history.replaceState) {
      const url = new URL(window.location.href);
      url.searchParams.set("mode", state.mode);
      window.history.replaceState({}, "", url.toString());
    }

    // Re-burn watermark with updated IN/OUT badge if a photo was already captured
    if (state.rawFrameCanvas) {
      renderWatermarkedPhoto();
    }
  }

  function startWibClock() {
    const tick = () => {
      const wib = getWibParts(new Date());
      dom.clockDate.textContent = wib.displayDate;
      dom.clockTime.textContent = wib.timeStr;
    };
    tick();
    window.setInterval(tick, 1000);
  }

  // =========================================================================
  // Asatidz Roster & Local Storage
  // =========================================================================
  function populateRoster(names) {
    const savedName =
      dom.teacherSelect.value ||
      window.localStorage.getItem(STORAGE_KEYS.LAST_TEACHER) ||
      "";

    dom.teacherSelect.innerHTML = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "-- Pilih Nama Asatidz --";
    dom.teacherSelect.appendChild(placeholder);

    names.forEach((name) => {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      dom.teacherSelect.appendChild(option);
    });

    if (savedName && names.includes(savedName)) {
      dom.teacherSelect.value = savedName;
    }

    dom.rosterSyncHint.textContent = `${names.length} Asatidz terdaftar`;
    updateReadiness();
  }

  async function refreshRosterFromServer() {
    if (!isGasConfigured()) return;
    try {
      const sep = CONFIG.GAS_WEB_APP_URL.includes("?") ? "&" : "?";
      const response = await fetch(
        `${CONFIG.GAS_WEB_APP_URL}${sep}action=roster`,
        {
          method: "GET",
          redirect: "follow",
        }
      );
      if (!response.ok) return;
      const result = await response.json();
      if (result && result.ok && Array.isArray(result.roster) && result.roster.length > 0) {
        populateRoster(result.roster);
        dom.rosterSyncHint.textContent = `${result.roster.length} Asatidz (tersinkron)`;
      }
    } catch (_err) {
      // Fall back silently to DEFAULT_ASATIDZ so offline/slow networks still work
    }
  }

  // =========================================================================
  // Live Front-Camera Selfie (Strict Anti-Gallery)
  // =========================================================================
  function stopCameraStream() {
    if (state.stream) {
      state.stream.getTracks().forEach((track) => track.stop());
      state.stream = null;
    }
    dom.cameraVideo.srcObject = null;
  }

  async function startCamera() {
    stopCameraStream();
    dom.photoPreview.classList.add("hidden");
    dom.retakePhotoBtn.classList.add("hidden");
    dom.startCameraBtn.classList.add("hidden");
    dom.capturePhotoBtn.classList.remove("hidden");
    dom.capturePhotoBtn.disabled = true;

    dom.cameraPlaceholder.classList.remove("hidden");
    dom.cameraPlaceholderTitle.textContent = "Mengaktifkan Kamera Depan...";
    dom.cameraPlaceholderDesc.textContent =
      "Izinkan akses kamera pada browser untuk mengambil foto selfie kehadiran.";
    setStatusPill(dom.cameraStatusPill, "Menghubungkan...", "neutral");

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showCameraUnavailable(
        "Kamera Tidak Didukung",
        "Browser ini belum mendukung kamera langsung atau halaman tidak dibuka melalui HTTPS."
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: CONFIG.CAMERA.IDEAL_WIDTH },
          height: { ideal: CONFIG.CAMERA.IDEAL_HEIGHT },
        },
        audio: false,
      });

      state.stream = stream;
      dom.cameraVideo.srcObject = stream;
      dom.cameraVideo.setAttribute("playsinline", "");
      dom.cameraVideo.muted = true;
      await dom.cameraVideo.play();

      dom.cameraPlaceholder.classList.add("hidden");
      dom.cameraVideo.classList.remove("hidden");
      dom.cameraGuide.classList.remove("hidden");
      dom.capturePhotoBtn.disabled = false;
      setStatusPill(dom.cameraStatusPill, "Kamera Aktif", "success");
    } catch (err) {
      let title = "Akses Kamera Ditolak";
      let desc =
        "Mohon izinkan akses kamera pada pengaturan browser Anda, lalu tekan tombol Aktifkan Kamera.";

      if (err && err.name === "NotFoundError") {
        title = "Kamera Depan Tidak Ditemukan";
        desc =
          "Perangkat ini tidak memiliki kamera aktif. Pastikan tidak dipakai aplikasi lain.";
      } else if (err && err.name === "NotReadableError") {
        title = "Kamera Sedang Digunakan";
        desc = "Tutup aplikasi lain yang memakai kamera lalu coba lagi.";
      }

      showCameraUnavailable(title, desc);
    }
  }

  function showCameraUnavailable(title, desc) {
    dom.cameraVideo.classList.add("hidden");
    dom.cameraGuide.classList.add("hidden");
    dom.cameraPlaceholder.classList.remove("hidden");
    dom.cameraPlaceholderTitle.textContent = title;
    dom.cameraPlaceholderDesc.textContent = desc;
    dom.capturePhotoBtn.classList.add("hidden");
    dom.startCameraBtn.classList.remove("hidden");
    setStatusPill(dom.cameraStatusPill, "Izin Diperlukan", "warning");
  }

  function captureSelfie() {
    if (!state.stream || dom.cameraVideo.readyState < 2) {
      showToast("Kamera belum siap, tunggu sebentar.");
      return;
    }

    const srcW = dom.cameraVideo.videoWidth || 640;
    const srcH = dom.cameraVideo.videoHeight || 480;
    const maxDim = CONFIG.CAMERA.MAX_DIMENSION || 640;

    let targetW = srcW;
    let targetH = srcH;
    if (srcW >= srcH && srcW > maxDim) {
      targetW = maxDim;
      targetH = Math.round((srcH * maxDim) / srcW);
    } else if (srcH > srcW && srcH > maxDim) {
      targetH = maxDim;
      targetW = Math.round((srcW * maxDim) / srcH);
    }

    const rawCanvas = document.createElement("canvas");
    rawCanvas.width = targetW;
    rawCanvas.height = targetH;
    const rawCtx = rawCanvas.getContext("2d");

    // Mirror horizontally to match the natural front-camera preview
    rawCtx.save();
    rawCtx.translate(targetW, 0);
    rawCtx.scale(-1, 1);
    rawCtx.drawImage(dom.cameraVideo, 0, 0, targetW, targetH);
    rawCtx.restore();

    state.rawFrameCanvas = rawCanvas;
    state.capturedAt = new Date();

    renderWatermarkedPhoto();

    // Release camera immediately after capture to save mobile battery
    stopCameraStream();
    dom.cameraVideo.classList.add("hidden");
    dom.cameraGuide.classList.add("hidden");
    dom.cameraPlaceholder.classList.add("hidden");
    dom.photoPreview.classList.remove("hidden");
    dom.capturePhotoBtn.classList.add("hidden");
    dom.startCameraBtn.classList.add("hidden");
    dom.retakePhotoBtn.classList.remove("hidden");
    setStatusPill(dom.cameraStatusPill, "Foto Siap", "success");
    updateReadiness();
  }

  /**
   * Renders the raw captured frame onto an output canvas with a semi-transparent
   * bottom watermark bar:
   * IHS Deenovate • [IN/OUT] • [YYYY-MM-DD HH:mm:ss WIB] • [Lat, Lng (±Xm)]
   */
  function renderWatermarkedPhoto() {
    if (!state.rawFrameCanvas) return;

    const w = state.rawFrameCanvas.width;
    const h = state.rawFrameCanvas.height;
    const outCanvas = document.createElement("canvas");
    outCanvas.width = w;
    outCanvas.height = h;
    const ctx = outCanvas.getContext("2d");

    ctx.drawImage(state.rawFrameCanvas, 0, 0);

    const modeTag = state.mode === "out" ? "OUT" : "IN";
    const wib = getWibParts(state.capturedAt || new Date());
    const gpsLabel =
      state.gps.status === "ready"
        ? `${state.gps.lat.toFixed(5)}, ${state.gps.lng.toFixed(5)} (±${state.gps.accuracy}m)`
        : "GPS belum terkunci";

    const fullLine = `${CONFIG.SCHOOL_SHORT_NAME} • ${modeTag} • ${wib.watermarkTimestamp} • ${gpsLabel}`;
    const line1 = `${CONFIG.SCHOOL_SHORT_NAME} • ${modeTag} • ${wib.watermarkTimestamp}`;
    const line2 = gpsLabel;

    const padX = Math.max(12, Math.round(w * 0.025));
    const fontSize = Math.max(11, Math.min(14, Math.round(w * 0.022)));
    ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.textBaseline = "middle";

    const fitsSingleLine = ctx.measureText(fullLine).width <= w - padX * 2;
    const barHeight = fitsSingleLine
      ? Math.round(fontSize * 2.4)
      : Math.round(fontSize * 3.7);

    // Semi-transparent bottom bar
    ctx.fillStyle = "rgba(15, 28, 22, 0.78)";
    ctx.fillRect(0, h - barHeight, w, barHeight);

    // Top subtle accent hairline matching mode color
    ctx.fillStyle = state.mode === "out" ? "#3B82F6" : "#34D399";
    ctx.fillRect(0, h - barHeight, w, 2);

    ctx.fillStyle = "#FFFFFF";
    if (fitsSingleLine) {
      ctx.fillText(fullLine, padX, h - barHeight / 2 + 1);
    } else {
      ctx.fillText(line1, padX, h - barHeight + fontSize * 1.15);
      ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
      ctx.fillText(line2, padX, h - fontSize * 0.95);
    }

    const quality = CONFIG.CAMERA.JPEG_QUALITY || 0.72;
    const dataUrl = outCanvas.toDataURL("image/jpeg", quality);
    const approxBytes = Math.round(((dataUrl.length - 23) * 3) / 4);
    const approxKb = Math.max(1, Math.round(approxBytes / 1024));

    state.photoDataUrl = dataUrl;
    state.photoSizeKb = approxKb;

    dom.photoPreview.src = dataUrl;
    dom.cameraMetaText.textContent = `Watermark: ${modeTag} • ${wib.timeStr} WIB`;
    dom.photoSizeText.textContent = `~${approxKb} KB`;
  }

  function retakeSelfie() {
    state.rawFrameCanvas = null;
    state.photoDataUrl = null;
    state.photoSizeKb = 0;
    state.capturedAt = null;
    dom.photoSizeText.textContent = "";
    dom.cameraMetaText.textContent = "Watermark otomatis: waktu WIB & GPS";
    updateReadiness();
    startCamera();
  }

  // =========================================================================
  // High-Accuracy GPS & Haversine Geofencing
  // =========================================================================
  function requestGpsLocation() {
    state.gps.status = "loading";
    setStatusPill(dom.gpsStatusPill, "Mencari GPS...", "neutral");
    dom.coordsText.textContent = "Mengambil koordinat akurasi tinggi...";
    dom.refreshGpsBtn.disabled = true;
    dom.geofenceBlockBanner.classList.add("hidden");
    updateReadiness();

    if (!navigator.geolocation) {
      handleGpsError(
        "Browser ini tidak mendukung Geolocation / GPS."
      );
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const accuracy = Math.round(position.coords.accuracy || 0);
        const distanceMeters = calculateHaversineMeters(
          lat,
          lng,
          CONFIG.SCHOOL_COORDS.lat,
          CONFIG.SCHOOL_COORDS.lng
        );
        const insideRadius = distanceMeters <= CONFIG.MAX_RADIUS_METERS;

        state.gps = {
          status: "ready",
          lat,
          lng,
          accuracy,
          distanceMeters,
          insideRadius,
          errorMessage: "",
        };

        dom.refreshGpsBtn.disabled = false;
        dom.distanceValue.textContent = formatDistance(distanceMeters);
        dom.accuracyValue.textContent = `±${accuracy} m`;
        dom.coordsText.textContent = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

        const mapsUrl = `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
        dom.mapsLink.href = mapsUrl;
        dom.mapsLink.classList.remove("is-disabled");
        dom.mapsLink.removeAttribute("aria-disabled");

        if (insideRadius) {
          setStatusPill(dom.gpsStatusPill, "Dalam Area Pondok", "success");
          dom.geofenceBlockBanner.classList.add("hidden");
          dom.noteContainer.classList.remove("hidden");
          dom.noteLabel.textContent = "Catatan Tambahan (Opsional)";
          dom.noteHint.textContent = "Boleh dikosongkan";
          dom.noteInput.required = false;
        } else {
          setStatusPill(dom.gpsStatusPill, "Luar Area Pondok", "warning");
          if (CONFIG.ALLOW_OUTSIDE_RADIUS_WITH_NOTE) {
            dom.geofenceBlockBanner.classList.add("hidden");
            dom.noteContainer.classList.remove("hidden");
            dom.noteLabel.textContent = "Catatan / Alasan Dinas Luar (Wajib)";
            dom.noteHint.textContent = "Wajib diisi (min. 5 karakter)";
            dom.noteInput.required = true;
          } else {
            dom.geofenceBlockBanner.classList.remove("hidden");
            dom.noteContainer.classList.add("hidden");
            dom.noteInput.required = false;
          }
        }

        // Refresh photo watermark automatically if selfie was captured before GPS lock
        if (state.rawFrameCanvas) {
          renderWatermarkedPhoto();
        }

        updateReadiness();
      },
      (err) => {
        let msg = "Gagal mendapatkan lokasi GPS.";
        if (err) {
          if (err.code === err.PERMISSION_DENIED) {
            msg =
              "Izin lokasi ditolak. Aktifkan izin Lokasi/GPS di browser lalu tekan Refresh GPS.";
          } else if (err.code === err.POSITION_UNAVAILABLE) {
            msg =
              "Sinyal GPS tidak tersedia. Pastikan GPS perangkat aktif di luar ruangan.";
          } else if (err.code === err.TIMEOUT) {
            msg =
              "Waktu pencarian GPS habis. Silakan tekan Refresh GPS untuk mencoba lagi.";
          }
        }
        handleGpsError(msg);
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  }

  function handleGpsError(message) {
    state.gps = {
      status: "error",
      lat: null,
      lng: null,
      accuracy: null,
      distanceMeters: null,
      insideRadius: false,
      errorMessage: message,
    };
    dom.refreshGpsBtn.disabled = false;
    setStatusPill(dom.gpsStatusPill, "GPS Tidak Aktif", "danger");
    dom.distanceValue.textContent = "—";
    dom.accuracyValue.textContent = "—";
    dom.coordsText.textContent = message;
    dom.mapsLink.href = "#";
    dom.mapsLink.classList.add("is-disabled");
    dom.mapsLink.setAttribute("aria-disabled", "true");
    dom.geofenceBlockBanner.classList.add("hidden");
    updateReadiness();
  }

  // =========================================================================
  // Validation & Readiness Checklist
  // =========================================================================
  function evaluateFormState() {
    const teacherName = dom.teacherSelect.value.trim();
    const pin = dom.pinInput.value.trim();
    const note = dom.noteInput.value.trim();

    const identityReady = teacherName.length > 0 && /^\d{4}$/.test(pin);
    const photoReady = Boolean(state.photoDataUrl);
    const gpsReady = state.gps.status === "ready";

    let radiusReady = false;
    if (gpsReady) {
      if (state.gps.insideRadius) {
        radiusReady = true;
      } else if (CONFIG.ALLOW_OUTSIDE_RADIUS_WITH_NOTE) {
        radiusReady = note.length >= 5;
      } else {
        radiusReady = false;
      }
    }

    return {
      identityReady,
      photoReady,
      gpsReady,
      radiusReady,
      allReady: identityReady && photoReady && gpsReady && radiusReady,
    };
  }

  function updateChecklistItem(el, ready) {
    el.classList.toggle("is-ready", ready);
    const icon = el.querySelector(".readiness-icon");
    if (icon) {
      icon.textContent = ready ? "✓" : "•";
    }
  }

  function updateReadiness() {
    const check = evaluateFormState();
    updateChecklistItem(dom.checkIdentity, check.identityReady);
    updateChecklistItem(dom.checkPhoto, check.photoReady);
    updateChecklistItem(dom.checkGps, check.gpsReady);
    updateChecklistItem(dom.checkRadius, check.radiusReady);

    dom.submitBtn.disabled = state.isSubmitting || !check.allReady;
  }

  // =========================================================================
  // CORS-Safe Submission to Google Apps Script
  // =========================================================================
  async function handleSubmit(event) {
    event.preventDefault();
    if (state.isSubmitting) return;

    clearError();
    const check = evaluateFormState();
    if (!check.allReady) {
      showError(
        "Data Belum Lengkap",
        "Pastikan Nama Asatidz, 4 digit PIN, foto selfie langsung, lokasi GPS, dan catatan (jika di luar area) sudah terisi."
      );
      return;
    }

    if (!isGasConfigured()) {
      dom.configBanner.classList.remove("hidden");
      showError(
        "Backend Belum Dikonfigurasi",
        "GAS_WEB_APP_URL pada assets/js/config.js masih berupa placeholder. Silakan ikuti panduan deployment di README.md terlebih dahulu."
      );
      return;
    }

    state.isSubmitting = true;
    dom.submitBtn.disabled = true;
    dom.submitSpinner.classList.remove("hidden");
    dom.submitBtnLabel.textContent = "Mengirim Presensi...";

    const modeCode = state.mode === "out" ? "OUT" : "IN";
    const payload = {
      name: dom.teacherSelect.value.trim(),
      pin: dom.pinInput.value.trim(),
      mode: modeCode,
      lat: state.gps.lat,
      lng: state.gps.lng,
      accuracy: state.gps.accuracy,
      distanceMeters: state.gps.distanceMeters,
      locationStatus: state.gps.insideRadius
        ? "Dalam Area Pondok"
        : "Luar Area Pondok",
      note: dom.noteInput.value.trim(),
      photoBase64: state.photoDataUrl,
      clientTimeWib: getWibParts(state.capturedAt || new Date()).watermarkTimestamp,
      userAgent: navigator.userAgent,
    };

    try {
      // CRITICAL: Use text/plain;charset=utf-8 to avoid CORS OPTIONS preflight
      // which Google Apps Script Web Apps do not handle.
      const response = await fetch(CONFIG.GAS_WEB_APP_URL, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain;charset=utf-8",
        },
        body: JSON.stringify(payload),
        redirect: "follow",
      });

      const rawText = await response.text();
      let result;
      try {
        result = JSON.parse(rawText);
      } catch (_parseErr) {
        throw new Error(
          "Respon server tidak valid. Pastikan Web App Google Apps Script di-deploy dengan akses 'Anyone'."
        );
      }

      if (!response.ok || !result || !result.ok) {
        throw new Error(
          (result && result.error) ||
            "Terjadi kendala saat menyimpan presensi. Silakan coba lagi."
        );
      }

      renderReceipt(result.data || {}, payload);
    } catch (err) {
      showError(
        "Presensi Tidak Dapat Disimpan",
        err && err.message
          ? err.message
          : "Gagal terhubung ke server presensi. Periksa koneksi internet Anda."
      );
    } finally {
      state.isSubmitting = false;
      dom.submitSpinner.classList.add("hidden");
      dom.submitBtnLabel.textContent =
        state.mode === "out"
          ? "Kirim Presensi Pulang"
          : "Kirim Presensi Masuk";
      updateReadiness();
    }
  }

  function renderReceipt(serverData, submittedPayload) {
    const isOut = (serverData.mode || submittedPayload.mode) === "OUT";
    dom.attendanceForm.classList.add("hidden");
    dom.receiptSection.classList.remove("hidden");

    dom.receiptTitle.textContent = isOut
      ? "Presensi Pulang Berhasil"
      : "Presensi Masuk Berhasil";
    dom.receiptSubtitle.textContent =
      serverData.message ||
      "Data kehadiran telah tersimpan di Google Sheets & foto di Google Drive.";

    if (submittedPayload.photoBase64) {
      dom.receiptPhoto.src = submittedPayload.photoBase64;
      dom.receiptPhoto.classList.remove("hidden");
    } else {
      dom.receiptPhoto.classList.add("hidden");
    }

    dom.receiptTime.textContent =
      serverData.timestamp || submittedPayload.clientTimeWib;
    dom.receiptName.textContent = serverData.name || submittedPayload.name;
    dom.receiptMode.textContent = isOut
      ? "Presensi Pulang (OUT)"
      : "Presensi Masuk (IN)";

    const dist =
      typeof serverData.distanceMeters === "number"
        ? serverData.distanceMeters
        : submittedPayload.distanceMeters;
    const locStatus =
      serverData.locationStatus || submittedPayload.locationStatus;
    dom.receiptDistance.textContent = `${dist} m • ${locStatus}`;

    const matrixNote = serverData.matrixUpdated
      ? "Tercatat di Log & Rekap Bulanan"
      : "Tercatat di Log Presensi";
    dom.receiptStatus.textContent = matrixNote;

    if (serverData.photoUrl) {
      dom.receiptDriveLink.href = serverData.photoUrl;
      dom.receiptDriveRow.classList.remove("hidden");
    } else {
      dom.receiptDriveRow.classList.add("hidden");
    }

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resetForNewAttendance() {
    clearError();
    dom.receiptSection.classList.add("hidden");
    dom.attendanceForm.classList.remove("hidden");
    dom.pinInput.value = "";
    dom.noteInput.value = "";
    retakeSelfie();
    requestGpsLocation();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // =========================================================================
  // Event Bindings & Bootstrap
  // =========================================================================
  function bindEvents() {
    // Mode switcher tabs
    [dom.tabModeIn, dom.tabModeOut].forEach((btn) => {
      btn.addEventListener("click", () => {
        applyMode(btn.dataset.modeSwitch, true);
      });
    });

    // Save selected teacher in localStorage
    dom.teacherSelect.addEventListener("change", () => {
      const selected = dom.teacherSelect.value.trim();
      if (selected) {
        try {
          window.localStorage.setItem(STORAGE_KEYS.LAST_TEACHER, selected);
        } catch (_err) {
          // Ignore storage quota / private mode issues
        }
      }
      clearError();
      updateReadiness();
    });

    // Enforce numeric-only 4-digit PIN
    dom.pinInput.addEventListener("input", () => {
      const digitsOnly = dom.pinInput.value.replace(/\D/g, "").slice(0, 4);
      if (dom.pinInput.value !== digitsOnly) {
        dom.pinInput.value = digitsOnly;
      }
      clearError();
      updateReadiness();
    });

    // PIN visibility toggle
    dom.pinToggleBtn.addEventListener("click", () => {
      const isHidden = dom.pinInput.type === "password";
      dom.pinInput.type = isHidden ? "text" : "password";
      dom.pinEyeOpen.classList.toggle("hidden", isHidden);
      dom.pinEyeClosed.classList.toggle("hidden", !isHidden);
      dom.pinToggleBtn.setAttribute("aria-pressed", String(isHidden));
      dom.pinToggleBtn.setAttribute(
        "aria-label",
        isHidden ? "Sembunyikan PIN" : "Tampilkan PIN"
      );
    });

    // Note input updates readiness for outside-radius validation
    dom.noteInput.addEventListener("input", () => {
      clearError();
      updateReadiness();
    });

    // Camera buttons
    dom.capturePhotoBtn.addEventListener("click", captureSelfie);
    dom.retakePhotoBtn.addEventListener("click", retakeSelfie);
    dom.startCameraBtn.addEventListener("click", startCamera);

    // GPS refresh
    dom.refreshGpsBtn.addEventListener("click", requestGpsLocation);

    // Form submit & receipt reset
    dom.attendanceForm.addEventListener("submit", handleSubmit);
    dom.newAttendanceBtn.addEventListener("click", resetForNewAttendance);

    // Future portal module placeholders
    document.querySelectorAll('[data-soon="true"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        const mod = btn.dataset.module || "Fitur ini";
        showToast(`${mod} segera hadir di pembaruan portal berikutnya.`);
      });
    });

    // Release camera cleanly when leaving page
    window.addEventListener("pagehide", stopCameraStream);
  }

  function init() {
    dom.schoolShortName.textContent = CONFIG.SCHOOL_SHORT_NAME;
    dom.schoolAddressFooter.textContent = `${CONFIG.SCHOOL_NAME} • ${CONFIG.SCHOOL_ADDRESS}`;
    dom.radiusSubtitle.textContent = `Radius area presensi normal: ${CONFIG.MAX_RADIUS_METERS} m dari ${CONFIG.SCHOOL_SHORT_NAME}`;
    dom.geofenceLimitInline.textContent = String(CONFIG.MAX_RADIUS_METERS);

    if (!isGasConfigured()) {
      dom.configBanner.classList.remove("hidden");
    }

    applyMode(resolveInitialMode(), false);
    startWibClock();
    populateRoster(Array.from(CONFIG.DEFAULT_ASATIDZ));
    bindEvents();

    // Kick off camera, GPS, and optional roster refresh
    startCamera();
    requestGpsLocation();
    refreshRosterFromServer();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
