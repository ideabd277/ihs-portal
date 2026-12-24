/**
 * IHS Deenovate Attendance Portal — Izin / Sakit / Cuti Controller
 * ---------------------------------------------------------------------------
 * Handles leave submissions (I / S / C), date range validation, optional
 * compressed supporting photo attachment (e.g. Surat Dokter), and CORS-safe
 * POST submission to Google Apps Script (action: "izin").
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

  const MAX_IZIN_DAYS = 14;
  const TYPE_LABELS = {
    I: "Izin",
    S: "Sakit",
    C: "Cuti",
  };

  const state = {
    typeCode: "I",
    attachmentDataUrl: "",
    attachmentSizeKb: 0,
    isSubmitting: false,
    toastTimer: null,
  };

  const dom = {
    schoolShortName: document.getElementById("schoolShortName"),
    schoolAddressFooter: document.getElementById("schoolAddressFooter"),
    clockDate: document.getElementById("clockDate"),
    clockTime: document.getElementById("clockTime"),
    configBanner: document.getElementById("configBanner"),
    errorBanner: document.getElementById("errorBanner"),
    errorBannerTitle: document.getElementById("errorBannerTitle"),
    errorBannerText: document.getElementById("errorBannerText"),

    izinForm: document.getElementById("izinForm"),
    teacherSelect: document.getElementById("teacherSelect"),
    rosterSyncHint: document.getElementById("rosterSyncHint"),
    pinInput: document.getElementById("pinInput"),
    pinToggleBtn: document.getElementById("pinToggleBtn"),
    pinEyeOpen: document.getElementById("pinEyeOpen"),
    pinEyeClosed: document.getElementById("pinEyeClosed"),

    typeCards: Array.from(document.querySelectorAll("[data-type-card]")),
    startDateInput: document.getElementById("startDateInput"),
    endDateInput: document.getElementById("endDateInput"),
    durationBadge: document.getElementById("durationBadge"),
    durationText: document.getElementById("durationText"),
    reasonInput: document.getElementById("reasonInput"),
    substituteInput: document.getElementById("substituteInput"),

    attachmentStatusPill: document.getElementById("attachmentStatusPill"),
    uploadZone: document.getElementById("uploadZone"),
    attachmentInput: document.getElementById("attachmentInput"),
    attachmentPreviewBox: document.getElementById("attachmentPreviewBox"),
    attachmentPreviewImg: document.getElementById("attachmentPreviewImg"),
    attachmentMetaText: document.getElementById("attachmentMetaText"),
    removeAttachmentBtn: document.getElementById("removeAttachmentBtn"),

    checkIdentity: document.getElementById("checkIdentity"),
    checkDates: document.getElementById("checkDates"),
    checkReason: document.getElementById("checkReason"),
    submitBtn: document.getElementById("submitBtn"),
    submitSpinner: document.getElementById("submitSpinner"),
    submitBtnLabel: document.getElementById("submitBtnLabel"),

    receiptSection: document.getElementById("receiptSection"),
    receiptTitle: document.getElementById("receiptTitle"),
    receiptSubtitle: document.getElementById("receiptSubtitle"),
    receiptTime: document.getElementById("receiptTime"),
    receiptName: document.getElementById("receiptName"),
    receiptType: document.getElementById("receiptType"),
    receiptDates: document.getElementById("receiptDates"),
    receiptMatrix: document.getElementById("receiptMatrix"),
    receiptDriveRow: document.getElementById("receiptDriveRow"),
    receiptDriveLink: document.getElementById("receiptDriveLink"),
    newIzinBtn: document.getElementById("newIzinBtn"),

    toast: document.getElementById("toast"),
  };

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
    dom.errorBannerTitle.textContent = title || "Pengajuan Gagal";
    dom.errorBannerText.textContent = message;
    dom.errorBanner.classList.remove("hidden");
    dom.errorBanner.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function clearError() {
    dom.errorBanner.classList.add("hidden");
    dom.errorBannerText.textContent = "";
  }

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
      if (part.type !== "literal") map[part.type] = part.value;
    }

    const displayDate = new Intl.DateTimeFormat("id-ID", {
      timeZone: CONFIG.TIMEZONE || "Asia/Jakarta",
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(d);

    return {
      isoDate: `${map.year}-${map.month}-${map.day}`,
      timeStr: `${map.hour}:${map.minute}:${map.second}`,
      displayDate,
    };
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
  // Roster & Persistence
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
        { method: "GET", redirect: "follow" }
      );
      if (!response.ok) return;
      const result = await response.json();
      if (result && result.ok && Array.isArray(result.roster) && result.roster.length > 0) {
        populateRoster(result.roster);
        dom.rosterSyncHint.textContent = `${result.roster.length} Asatidz (tersinkron)`;
      }
    } catch (_err) {
      // Fallback silently to DEFAULT_ASATIDZ
    }
  }

  // =========================================================================
  // Leave Type & Date Range Calculation
  // =========================================================================
  function calculateDaySpan() {
    const startVal = dom.startDateInput.value;
    const endVal = dom.endDateInput.value;
    if (!startVal || !endVal) {
      return { valid: false, days: 0, error: "Pilih tanggal mulai & selesai" };
    }

    const startMs = Date.parse(`${startVal}T00:00:00Z`);
    const endMs = Date.parse(`${endVal}T00:00:00Z`);
    if (isNaN(startMs) || isNaN(endMs)) {
      return { valid: false, days: 0, error: "Format tanggal tidak valid" };
    }
    if (endMs < startMs) {
      return {
        valid: false,
        days: 0,
        error: "Tanggal selesai sebelum tanggal mulai",
      };
    }

    const days = Math.round((endMs - startMs) / 86400000) + 1;
    if (days > MAX_IZIN_DAYS) {
      return {
        valid: false,
        days,
        error: `Maksimal ${MAX_IZIN_DAYS} hari per pengajuan`,
      };
    }
    return { valid: true, days, error: "" };
  }

  function updateDurationUI() {
    const span = calculateDaySpan();
    const label = TYPE_LABELS[state.typeCode] || "Izin";

    if (span.valid) {
      dom.durationBadge.textContent = `${span.days} Hari`;
      dom.durationBadge.className = "status-pill status-pill--success";
      dom.durationText.textContent = `${span.days} Hari (${label} / Kode: ${state.typeCode})`;
    } else {
      dom.durationBadge.textContent = "Periksa Tanggal";
      dom.durationBadge.className = "status-pill status-pill--danger";
      dom.durationText.textContent = span.error;
    }

    dom.submitBtnLabel.textContent = `Kirim Pengajuan ${label}`;
    updateReadiness();
  }

  function selectLeaveType(code) {
    state.typeCode = TYPE_LABELS[code] ? code : "I";
    dom.typeCards.forEach((card) => {
      const isSelected = card.dataset.typeCard === state.typeCode;
      card.classList.toggle("is-selected", isSelected);
      const radio = card.querySelector('input[type="radio"]');
      if (radio) radio.checked = isSelected;
    });
    updateDurationUI();
  }

  // =========================================================================
  // Optional Compressed Image Attachment (e.g. Surat Dokter)
  // =========================================================================
  function handleAttachmentChange(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    if (!file.type || !file.type.startsWith("image/")) {
      showToast("Lampiran harus berupa file gambar (JPG / PNG).");
      dom.attachmentInput.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1024;
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w >= h && w > maxDim) {
          h = Math.round((h * maxDim) / w);
          w = maxDim;
        } else if (h > w && h > maxDim) {
          w = Math.round((w * maxDim) / h);
          h = maxDim;
        }

        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        const dataUrl = canvas.toDataURL("image/jpeg", 0.78);
        const approxBytes = Math.round(((dataUrl.length - 23) * 3) / 4);
        const approxKb = Math.max(1, Math.round(approxBytes / 1024));

        state.attachmentDataUrl = dataUrl;
        state.attachmentSizeKb = approxKb;

        dom.attachmentPreviewImg.src = dataUrl;
        dom.attachmentMetaText.textContent = `${file.name} (~${approxKb} KB)`;
        dom.uploadZone.classList.add("hidden");
        dom.attachmentPreviewBox.classList.remove("hidden");
        dom.attachmentStatusPill.textContent = "Terlampir";
        dom.attachmentStatusPill.className = "status-pill status-pill--success";
      };
      img.onerror = () => {
        showToast("Gagal membaca gambar lampiran.");
        clearAttachment();
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function clearAttachment() {
    state.attachmentDataUrl = "";
    state.attachmentSizeKb = 0;
    dom.attachmentInput.value = "";
    dom.attachmentPreviewImg.src = "";
    dom.attachmentPreviewBox.classList.add("hidden");
    dom.uploadZone.classList.remove("hidden");
    dom.attachmentStatusPill.textContent = "Opsional";
    dom.attachmentStatusPill.className = "status-pill status-pill--neutral";
  }

  // =========================================================================
  // Validation & Readiness Checklist
  // =========================================================================
  function evaluateFormState() {
    const teacherName = dom.teacherSelect.value.trim();
    const pin = dom.pinInput.value.trim();
    const reason = dom.reasonInput.value.trim();
    const span = calculateDaySpan();

    const identityReady = teacherName.length > 0 && /^\d{4}$/.test(pin);
    const datesReady = span.valid;
    const reasonReady = reason.length >= 5;

    return {
      identityReady,
      datesReady,
      reasonReady,
      allReady: identityReady && datesReady && reasonReady,
    };
  }

  function updateChecklistItem(el, ready) {
    el.classList.toggle("is-ready", ready);
    const icon = el.querySelector(".readiness-icon");
    if (icon) icon.textContent = ready ? "✓" : "•";
  }

  function updateReadiness() {
    const check = evaluateFormState();
    updateChecklistItem(dom.checkIdentity, check.identityReady);
    updateChecklistItem(dom.checkDates, check.datesReady);
    updateChecklistItem(dom.checkReason, check.reasonReady);
    dom.submitBtn.disabled = state.isSubmitting || !check.allReady;
  }

  // =========================================================================
  // CORS-Safe Submission to Google Apps Script (action: "izin")
  // =========================================================================
  async function handleSubmit(event) {
    event.preventDefault();
    if (state.isSubmitting) return;

    clearError();
    const check = evaluateFormState();
    if (!check.allReady) {
      showError(
        "Data Belum Lengkap",
        "Pastikan Nama Asatidz, 4 digit PIN, rentang tanggal yang valid, dan alasan izin minimal 5 karakter sudah terisi."
      );
      return;
    }

    if (!isGasConfigured()) {
      dom.configBanner.classList.remove("hidden");
      showError(
        "Backend Belum Dikonfigurasi",
        "GAS_WEB_APP_URL pada assets/js/config.js masih berupa placeholder."
      );
      return;
    }

    state.isSubmitting = true;
    dom.submitBtn.disabled = true;
    dom.submitSpinner.classList.remove("hidden");
    dom.submitBtnLabel.textContent = "Mengirim Pengajuan...";

    const payload = {
      action: "izin",
      name: dom.teacherSelect.value.trim(),
      pin: dom.pinInput.value.trim(),
      typeCode: state.typeCode,
      startDate: dom.startDateInput.value,
      endDate: dom.endDateInput.value,
      reason: dom.reasonInput.value.trim(),
      substituteNote: dom.substituteInput.value.trim(),
      attachmentBase64: state.attachmentDataUrl,
    };

    try {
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
          "Respon server tidak valid. Pastikan Code.gs terbaru sudah di-deploy sebagai versi baru di Apps Script."
        );
      }

      if (!response.ok || !result || !result.ok) {
        throw new Error(
          (result && result.error) ||
            "Gagal menyimpan pengajuan izin. Silakan coba lagi."
        );
      }

      renderReceipt(result.data || {}, payload);
    } catch (err) {
      showError(
        "Pengajuan Tidak Dapat Disimpan",
        err && err.message
          ? err.message
          : "Gagal terhubung ke server. Periksa koneksi internet Anda."
      );
    } finally {
      state.isSubmitting = false;
      dom.submitSpinner.classList.add("hidden");
      updateDurationUI();
    }
  }

  function renderReceipt(serverData, submitted) {
    const label = serverData.typeLabel || TYPE_LABELS[submitted.typeCode] || "Izin";
    const code = serverData.typeCode || submitted.typeCode;

    dom.izinForm.classList.add("hidden");
    dom.receiptSection.classList.remove("hidden");

    dom.receiptTitle.textContent = `Pengajuan ${label} Berhasil`;
    dom.receiptSubtitle.textContent =
      serverData.message ||
      "Pengajuan telah tercatat di Log_Izin dan disinkronkan ke rekap bulanan.";

    dom.receiptTime.textContent =
      serverData.timestamp || `${getWibParts().isoDate} ${getWibParts().timeStr} WIB`;
    dom.receiptName.textContent = serverData.name || submitted.name;
    dom.receiptType.textContent = `${label} (Kode: ${code})`;

    const start = serverData.startDate || submitted.startDate;
    const end = serverData.endDate || submitted.endDate;
    const days = serverData.totalDays || calculateDaySpan().days;
    dom.receiptDates.textContent =
      start === end ? `${start} (${days} Hari)` : `${start} s/d ${end} (${days} Hari)`;

    const sheets = Array.isArray(serverData.monthlySheets)
      ? serverData.monthlySheets.join(", ")
      : "";
    const marked =
      typeof serverData.markedDays === "number" ? serverData.markedDays : days;
    dom.receiptMatrix.textContent = sheets
      ? `${marked} hari ditandai "${code}" di ${sheets}`
      : `Tercatat di Log_Izin`;

    if (serverData.attachmentUrl) {
      dom.receiptDriveLink.href = serverData.attachmentUrl;
      dom.receiptDriveRow.classList.remove("hidden");
    } else {
      dom.receiptDriveRow.classList.add("hidden");
    }

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resetForm() {
    clearError();
    dom.receiptSection.classList.add("hidden");
    dom.izinForm.classList.remove("hidden");
    dom.pinInput.value = "";
    dom.reasonInput.value = "";
    dom.substituteInput.value = "";
    const today = getWibParts().isoDate;
    dom.startDateInput.value = today;
    dom.endDateInput.value = today;
    clearAttachment();
    selectLeaveType("I");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // =========================================================================
  // Event Bindings & Bootstrap
  // =========================================================================
  function bindEvents() {
    dom.teacherSelect.addEventListener("change", () => {
      const selected = dom.teacherSelect.value.trim();
      if (selected) {
        try {
          window.localStorage.setItem(STORAGE_KEYS.LAST_TEACHER, selected);
        } catch (_err) {
          // Ignore private mode storage errors
        }
      }
      clearError();
      updateReadiness();
    });

    dom.pinInput.addEventListener("input", () => {
      const digitsOnly = dom.pinInput.value.replace(/\D/g, "").slice(0, 4);
      if (dom.pinInput.value !== digitsOnly) {
        dom.pinInput.value = digitsOnly;
      }
      clearError();
      updateReadiness();
    });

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

    dom.typeCards.forEach((card) => {
      card.addEventListener("click", () => {
        selectLeaveType(card.dataset.typeCard);
      });
    });

    dom.startDateInput.addEventListener("change", () => {
      if (
        dom.startDateInput.value &&
        (!dom.endDateInput.value || dom.endDateInput.value < dom.startDateInput.value)
      ) {
        dom.endDateInput.value = dom.startDateInput.value;
      }
      clearError();
      updateDurationUI();
    });

    dom.endDateInput.addEventListener("change", () => {
      clearError();
      updateDurationUI();
    });

    dom.reasonInput.addEventListener("input", () => {
      clearError();
      updateReadiness();
    });

    dom.attachmentInput.addEventListener("change", handleAttachmentChange);
    dom.removeAttachmentBtn.addEventListener("click", clearAttachment);

    dom.izinForm.addEventListener("submit", handleSubmit);
    dom.newIzinBtn.addEventListener("click", resetForm);

    document.querySelectorAll('[data-soon="true"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        const mod = btn.dataset.module || "Fitur ini";
        showToast(`${mod} segera hadir di pembaruan portal berikutnya.`);
      });
    });
  }

  function init() {
    dom.schoolShortName.textContent = CONFIG.SCHOOL_SHORT_NAME;
    dom.schoolAddressFooter.textContent = `${CONFIG.SCHOOL_NAME} • ${CONFIG.SCHOOL_ADDRESS}`;

    if (!isGasConfigured()) {
      dom.configBanner.classList.remove("hidden");
    }

    const today = getWibParts(new Date()).isoDate;
    dom.startDateInput.value = today;
    dom.endDateInput.value = today;

    startWibClock();
    populateRoster(Array.from(CONFIG.DEFAULT_ASATIDZ));
    selectLeaveType("I");
    bindEvents();
    refreshRosterFromServer();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
