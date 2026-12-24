/**
 * ============================================================================
 * IHS Deenovate Attendance Portal — Google Apps Script Backend (Code.gs)
 * ============================================================================
 * Paste this entire file into your Master Google Sheet:
 *   Extensions -> Apps Script -> Code.gs
 *
 * Setup steps:
 *   1. Replace DRIVE_FOLDER_ID below with your Google Drive photo folder ID.
 *   2. Optionally adjust SCHOOL_COORDS / MAX_RADIUS_METERS to match config.js.
 *   3. Run setupSheets() once from the Apps Script editor to initialize tabs.
 *   4. Deploy -> New deployment -> Web app:
 *        - Execute as: Me
 *        - Who has access: Anyone
 *   5. Paste the resulting Web App URL (/exec) into assets/js/config.js.
 */

// ============================================================================
// Configuration Constants (Keep private inside Google Apps Script)
// ============================================================================
const DRIVE_FOLDER_ID = "18aHUIFQe4sdXpwoR68pSuAXPUSrEe8i9";
const TIMEZONE = "Asia/Jakarta";

const SCHOOL_COORDS = {
  lat: -6.401254,
  lng: 107.002701,
};
const MAX_RADIUS_METERS = 150;
const ALLOW_OUTSIDE_RADIUS_WITH_NOTE = true;

// Prevent accidental duplicate Clock In or Clock Out on the same calendar date
const PREVENT_DUPLICATE_SAME_DAY = true;

const SHEET_ASATIDZ = "Data_Asatidz";
const SHEET_LOG = "Log_Presensi";
const SHEET_MONTHLY_TEMPLATE = "Template_Bulanan";

const INDONESIAN_MONTHS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

// Official IHS Deenovate Asatidz list (exact sheet strings + editable initial PINs)
const INITIAL_ASATIDZ = [
  { no: 1, name: "Abdul Kholik, S.Pd.I., M.Pd.", pin: "1001" },
  { no: 2, name: "Ramdhan, S.Pd", pin: "1002" },
  { no: 3, name: "Aidi Ahmad Abdurrahman, S.Pd", pin: "1003" },
  { no: 4, name: "Muhammad Hakim, Lc", pin: "1004" },
  { no: 5, name: "Fakhri Rahmawan, S.Pd", pin: "1005" },
  { no: 6, name: "Andre Anugrah, S.Pd", pin: "1006" },
  { no: 7, name: "Abdul Roup, SE.,M.AK.,CCNSP", pin: "1007" },
  { no: 8, name: "Naufal Putra Rakansya", pin: "1008" },
  { no: 9, name: "Muhammad Fadillah Muiz", pin: "1009" },
  { no: 10, name: "Galeh Adi Nugroho", pin: "1010" },
];

// ============================================================================
// One-Time Setup Helper (Run manually from Apps Script Editor)
// ============================================================================
function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // 1. Initialize Data_Asatidz
  let asatidzSheet = ss.getSheetByName(SHEET_ASATIDZ);
  if (!asatidzSheet) {
    asatidzSheet = ss.insertSheet(SHEET_ASATIDZ);
  }

  if (asatidzSheet.getLastRow() === 0) {
    const headers = ["No", "Nama Asatidz", "PIN", "Aktif"];
    asatidzSheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    styleHeaderRow_(asatidzSheet, 1, headers.length, "#234F3D");

    // Format PIN column as plain text so leading zeros are preserved
    asatidzSheet.getRange(2, 3, 100, 1).setNumberFormat("@");

    const rows = INITIAL_ASATIDZ.map((item) => [
      item.no,
      item.name,
      String(item.pin),
      true,
    ]);
    asatidzSheet.getRange(2, 1, rows.length, 4).setValues(rows);
    asatidzSheet.getRange(2, 4, rows.length, 1).insertCheckboxes();

    asatidzSheet.setFrozenRows(1);
    asatidzSheet.setColumnWidth(1, 50);
    asatidzSheet.setColumnWidth(2, 280);
    asatidzSheet.setColumnWidth(3, 95);
    asatidzSheet.setColumnWidth(4, 80);
  }

  // 2. Initialize Log_Presensi
  let logSheet = ss.getSheetByName(SHEET_LOG);
  if (!logSheet) {
    logSheet = ss.insertSheet(SHEET_LOG);
  }

  if (logSheet.getLastRow() === 0) {
    const logHeaders = [
      "Timestamp (WIB)",
      "Tanggal",
      "Nama Asatidz",
      "Tipe (IN/OUT)",
      "Jam",
      "Latitude",
      "Longitude",
      "Akurasi (m)",
      "Jarak dari Pondok (m)",
      "Status Lokasi",
      "Link Google Maps",
      "Link Foto Selfie (Drive)",
      "Catatan",
      "User Agent",
    ];
    logSheet.getRange(1, 1, 1, logHeaders.length).setValues([logHeaders]);
    styleHeaderRow_(logSheet, 1, logHeaders.length, "#1E3A5F");
    logSheet.setFrozenRows(1);

    const widths = [
      165, 105, 250, 100, 85, 105, 105, 95, 135, 145, 220, 240, 220, 240,
    ];
    widths.forEach((w, idx) => logSheet.setColumnWidth(idx + 1, w));
  }

  // 3. Ensure current month attendance matrix sheet exists
  ensureMonthlySheet_(ss, new Date());

  Logger.log("setupSheets() completed successfully.");
}

// ============================================================================
// HTTP GET Endpoint (?action=roster or health check)
// ============================================================================
function doGet(e) {
  try {
    const action =
      e && e.parameter && e.parameter.action
        ? String(e.parameter.action).trim().toLowerCase()
        : "health";

    if (action === "roster") {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const teachers = getActiveAsatidz_(ss).map((t) => t.name);
      return jsonResponse_({
        ok: true,
        roster: teachers,
      });
    }

    const now = new Date();
    return jsonResponse_({
      ok: true,
      service: "IHS Deenovate Attendance API",
      timezone: TIMEZONE,
      serverTimeWib: Utilities.formatDate(now, TIMEZONE, "yyyy-MM-dd HH:mm:ss"),
    });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: "Terjadi kesalahan server: " + err.message,
    });
  }
}

// ============================================================================
// HTTP POST Endpoint (CORS-safe text/plain JSON payload)
// ============================================================================
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    // Prevent race conditions during simultaneous morning clock-ins
    lock.waitLock(25000);
  } catch (_lockErr) {
    return jsonResponse_({
      ok: false,
      error: "Server sedang sibuk memproses presensi lain. Silakan coba beberapa detik lagi.",
    });
  }

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({
        ok: false,
        error: "Payload presensi kosong.",
      });
    }

    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (_parseErr) {
      return jsonResponse_({
        ok: false,
        error: "Format data JSON tidak valid.",
      });
    }

    const name = String(payload.name || "").trim();
    const pin = String(payload.pin || "").trim();
    const mode = String(payload.mode || "").trim().toUpperCase();
    const lat = Number(payload.lat);
    const lng = Number(payload.lng);
    const accuracy = Math.round(Number(payload.accuracy || 0));
    const note = String(payload.note || "").trim();
    const photoBase64 = String(payload.photoBase64 || "").trim();
    const userAgent = String(payload.userAgent || "").trim().slice(0, 250);

    // Basic field validation
    if (!name) {
      return jsonResponse_({ ok: false, error: "Nama Asatidz wajib dipilih." });
    }
    if (!/^\d{4}$/.test(pin)) {
      return jsonResponse_({ ok: false, error: "PIN harus berupa 4 digit angka." });
    }
    if (mode !== "IN" && mode !== "OUT") {
      return jsonResponse_({ ok: false, error: "Tipe presensi tidak valid (harus IN atau OUT)." });
    }
    if (!isFinite(lat) || !isFinite(lng) || (lat === 0 && lng === 0)) {
      return jsonResponse_({ ok: false, error: "Koordinat GPS tidak valid." });
    }
    if (!photoBase64) {
      return jsonResponse_({ ok: false, error: "Foto selfie langsung wajib disertakan." });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();

    // 1. Server-side teacher & PIN authentication (PINs never exposed to frontend)
    const authResult = verifyTeacherPin_(ss, name, pin);
    if (!authResult.ok) {
      return jsonResponse_({ ok: false, error: authResult.error });
    }

    // 2. Server-side Haversine geofence calculation
    const distanceMeters = calculateHaversineMeters_(
      lat,
      lng,
      SCHOOL_COORDS.lat,
      SCHOOL_COORDS.lng
    );
    const insideRadius = distanceMeters <= MAX_RADIUS_METERS;
    const locationStatus = insideRadius
      ? "Dalam Area Pondok"
      : "Luar Area Pondok";

    if (!insideRadius) {
      if (!ALLOW_OUTSIDE_RADIUS_WITH_NOTE) {
        return jsonResponse_({
          ok: false,
          error:
            "Lokasi Anda (" +
            distanceMeters +
            "m) berada di luar radius " +
            MAX_RADIUS_METERS +
            "m dari Pondok.",
        });
      }
      if (note.length < 5) {
        return jsonResponse_({
          ok: false,
          error:
            "Lokasi Anda di luar area Pondok (" +
            distanceMeters +
            "m). Wajib mengisi Catatan / Alasan Dinas Luar.",
        });
      }
    }

    const now = new Date();
    const timestampStr = Utilities.formatDate(
      now,
      TIMEZONE,
      "yyyy-MM-dd HH:mm:ss"
    );
    const dateStr = Utilities.formatDate(now, TIMEZONE, "yyyy-MM-dd");
    const timeStr = Utilities.formatDate(now, TIMEZONE, "HH:mm:ss");
    const mapsUrl =
      "https://maps.google.com/?q=" + lat.toFixed(6) + "," + lng.toFixed(6);

    const logSheet = ss.getSheetByName(SHEET_LOG);
    if (!logSheet) {
      return jsonResponse_({
        ok: false,
        error:
          "Tab '" +
          SHEET_LOG +
          "' belum dibuat. Jalankan fungsi setupSheets() di Apps Script terlebih dahulu.",
      });
    }

    // 3. Duplicate same-day scan check
    if (PREVENT_DUPLICATE_SAME_DAY) {
      const existingTime = findDuplicateScan_(logSheet, dateStr, name, mode);
      if (existingTime) {
        const modeLabel = mode === "OUT" ? "Presensi Pulang" : "Presensi Masuk";
        return jsonResponse_({
          ok: false,
          error:
            "Duplikat terdeteksi: " +
            name +
            " sudah melakukan " +
            modeLabel +
            " hari ini pada pukul " +
            existingTime +
            " WIB.",
        });
      }
    }

    // 4. Save compressed watermarked selfie JPEG to Google Drive (YYYY-MM subfolder)
    const photoUrl = saveSelfieToDrive_(photoBase64, now, mode, name);

    // 5. Append attendance row to Log_Presensi
    logSheet.appendRow([
      timestampStr,
      dateStr,
      name,
      mode,
      timeStr,
      Number(lat.toFixed(6)),
      Number(lng.toFixed(6)),
      accuracy,
      distanceMeters,
      locationStatus,
      mapsUrl,
      photoUrl,
      note,
      userAgent,
    ]);

    // 6. Sync Monthly Matrix (marks "H" on valid Clock In if cell is empty)
    const matrixUpdated = updateMonthlyMatrix_(ss, now, name, mode);

    const modeTitle = mode === "OUT" ? "Presensi Pulang" : "Presensi Masuk";
    return jsonResponse_({
      ok: true,
      data: {
        timestamp: timestampStr + " WIB",
        date: dateStr,
        time: timeStr,
        name: name,
        mode: mode,
        distanceMeters: distanceMeters,
        locationStatus: locationStatus,
        mapsUrl: mapsUrl,
        photoUrl: photoUrl,
        matrixUpdated: matrixUpdated,
        message:
          modeTitle +
          " untuk " +
          name +
          " berhasil disimpan (" +
          timeStr +
          " WIB).",
      },
    });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: "Kesalahan server saat memproses presensi: " + err.message,
    });
  } finally {
    lock.releaseLock();
  }
}

// ============================================================================
// Authentication & Duplicate Check Helpers
// ============================================================================
function getActiveAsatidz_(ss) {
  const sheet = ss.getSheetByName(SHEET_ASATIDZ);
  if (!sheet || sheet.getLastRow() < 2) {
    return INITIAL_ASATIDZ.map((item) => ({
      name: item.name,
      pin: item.pin,
      active: true,
    }));
  }

  const values = sheet
    .getRange(2, 1, sheet.getLastRow() - 1, 4)
    .getDisplayValues();

  const result = [];
  for (let i = 0; i < values.length; i++) {
    const name = String(values[i][1] || "").trim();
    const pin = String(values[i][2] || "").trim();
    const activeRaw = String(values[i][3] || "").trim().toUpperCase();
    const active = activeRaw === "TRUE" || activeRaw === "YA" || activeRaw === "1";

    if (name && active) {
      result.push({ name: name, pin: pin, active: true });
    }
  }
  return result;
}

function verifyTeacherPin_(ss, teacherName, submittedPin) {
  const sheet = ss.getSheetByName(SHEET_ASATIDZ);
  if (!sheet || sheet.getLastRow() < 2) {
    return {
      ok: false,
      error:
        "Tab 'Data_Asatidz' belum diinisialisasi. Jalankan setupSheets() di Apps Script.",
    };
  }

  const values = sheet
    .getRange(2, 1, sheet.getLastRow() - 1, 4)
    .getDisplayValues();

  for (let i = 0; i < values.length; i++) {
    const rowName = String(values[i][1] || "").trim();
    const rowPin = String(values[i][2] || "").trim();
    const activeRaw = String(values[i][3] || "").trim().toUpperCase();
    const isActive =
      activeRaw === "TRUE" || activeRaw === "YA" || activeRaw === "1";

    if (rowName === teacherName) {
      if (!isActive) {
        return {
          ok: false,
          error:
            "Akun Asatidz atas nama " +
            teacherName +
            " sedang non-aktif. Hubungi admin sekolah.",
        };
      }
      if (rowPin !== submittedPin) {
        return {
          ok: false,
          error: "PIN salah untuk " + teacherName + ". Silakan periksa kembali 4 digit PIN Anda.",
        };
      }
      return { ok: true };
    }
  }

  return {
    ok: false,
    error: "Nama Asatidz tidak ditemukan di daftar Data_Asatidz.",
  };
}

function findDuplicateScan_(logSheet, dateStr, teacherName, mode) {
  const lastRow = logSheet.getLastRow();
  if (lastRow < 2) return null;

  // Inspect up to the last 250 entries for fast O(1) recent lookup
  const startRow = Math.max(2, lastRow - 249);
  const numRows = lastRow - startRow + 1;
  const rows = logSheet.getRange(startRow, 1, numRows, 5).getDisplayValues();

  for (let i = rows.length - 1; i >= 0; i--) {
    const rowDate = String(rows[i][1] || "").trim();
    const rowName = String(rows[i][2] || "").trim();
    const rowMode = String(rows[i][3] || "").trim().toUpperCase();
    const rowTime = String(rows[i][4] || "").trim();

    if (rowDate === dateStr && rowName === teacherName && rowMode === mode) {
      return rowTime || "sebelumnya";
    }
  }
  return null;
}

// ============================================================================
// Google Drive Selfie Photo Storage (YYYY-MM Subfolder)
// ============================================================================
function saveSelfieToDrive_(photoBase64, now, mode, teacherName) {
  if (
    !DRIVE_FOLDER_ID ||
    DRIVE_FOLDER_ID.indexOf("PASTE_GOOGLE_DRIVE_FOLDER_ID_HERE") !== -1
  ) {
    throw new Error(
      "DRIVE_FOLDER_ID belum diisi di backend/Code.gs. Silakan masukkan Folder ID Google Drive."
    );
  }

  const rootFolder = DriveApp.getFolderById(DRIVE_FOLDER_ID);
  const monthFolderName = Utilities.formatDate(now, TIMEZONE, "yyyy-MM");

  let monthFolder;
  const existingFolders = rootFolder.getFoldersByName(monthFolderName);
  if (existingFolders.hasNext()) {
    monthFolder = existingFolders.next();
  } else {
    monthFolder = rootFolder.createFolder(monthFolderName);
  }

  // Strip data URL prefix if present
  const cleanBase64 = photoBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
  const decodedBytes = Utilities.base64Decode(cleanBase64);

  const stamp = Utilities.formatDate(now, TIMEZONE, "yyyyMMdd_HHmmss");
  const safeName = teacherName
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  const fileName = stamp + "_" + mode + "_" + safeName + ".jpg";

  const blob = Utilities.newBlob(decodedBytes, "image/jpeg", fileName);
  const file = monthFolder.createFile(blob);

  return file.getUrl();
}

// ============================================================================
// Monthly Attendance Matrix Sync (Januari .. Desember)
// ============================================================================
/**
 * Locates (or creates from Template_Bulanan / standard layout) the current
 * Indonesian month tab, finds teacher name in Column B (Rows 8–17+), locates
 * day of month 1–31 in Row 7 (Cols C–AG), and marks "H" on Clock In if empty.
 * Preserves COUNTIF summary formulas in AH:AL (Hadir, Izin, Sakit, Alpa, Cuti).
 */
function updateMonthlyMatrix_(ss, now, teacherName, mode) {
  if (mode !== "IN") {
    return false;
  }

  const monthSheet = ensureMonthlySheet_(ss, now);
  if (!monthSheet) return false;

  const dayOfMonth = Number(Utilities.formatDate(now, TIMEZONE, "d"));

  // Locate day column in Row 7 across C7:AG7 (columns 3..33)
  const dayHeaderValues = monthSheet.getRange(7, 3, 1, 31).getDisplayValues()[0];
  let targetCol = -1;
  for (let i = 0; i < dayHeaderValues.length; i++) {
    if (Number(String(dayHeaderValues[i]).trim()) === dayOfMonth) {
      targetCol = 3 + i;
      break;
    }
  }
  if (targetCol === -1) {
    // Fallback to standard 1-indexed offset (C = day 1 -> col 2 + day)
    targetCol = 2 + dayOfMonth;
  }

  // Match teacher name in Column B starting at Row 8 (Rows 8–17 and any added rows)
  const lastRow = Math.max(17, monthSheet.getLastRow());
  const numNameRows = lastRow - 7;
  const nameValues = monthSheet
    .getRange(8, 2, numNameRows, 1)
    .getDisplayValues();

  let targetRow = -1;
  for (let i = 0; i < nameValues.length; i++) {
    if (String(nameValues[i][0] || "").trim() === teacherName) {
      targetRow = 8 + i;
      break;
    }
  }

  if (targetRow === -1) {
    return false;
  }

  const targetCell = monthSheet.getRange(targetRow, targetCol);
  const currentVal = String(targetCell.getDisplayValue() || "").trim();

  // Only write "H" if cell is currently empty (never overwrite I/S/C/existing H)
  if (currentVal === "") {
    targetCell.setValue("H");
    return true;
  }

  return false;
}

function ensureMonthlySheet_(ss, now) {
  const monthIdx = Number(Utilities.formatDate(now, TIMEZONE, "M")) - 1;
  const yearStr = Utilities.formatDate(now, TIMEZONE, "yyyy");
  const monthName = INDONESIAN_MONTHS[monthIdx];

  let sheet = ss.getSheetByName(monthName);
  if (sheet) {
    return sheet;
  }

  // Clone from Template_Bulanan if the school maintains a custom formatted template
  const template = ss.getSheetByName(SHEET_MONTHLY_TEMPLATE);
  if (template) {
    sheet = template.copyTo(ss).setName(monthName);
    return sheet;
  }

  // Otherwise build the official IHS Deenovate monthly matrix layout cleanly
  sheet = ss.insertSheet(monthName);

  // Title block
  sheet
    .getRange("A1:AL1")
    .merge()
    .setValue("REKAP PRESENSI ASATIDZ — ISLAMIC HOMESCHOOLING (IHS) DEENOVATE")
    .setFontWeight("bold")
    .setFontSize(13)
    .setFontColor("#234F3D");
  sheet
    .getRange("A2:AL2")
    .merge()
    .setValue("Bulan: " + monthName + " " + yearStr)
    .setFontWeight("bold")
    .setFontSize(10)
    .setFontColor("#485B52");

  // Row 7 headers: A7=No, B7=Nama Asatidz, C7:AG7=1..31, AH7:AL7=Summary
  const row7 = ["No", "Nama Asatidz"];
  for (let d = 1; d <= 31; d++) {
    row7.push(d);
  }
  row7.push("Hadir", "Izin", "Sakit", "Alpa", "Cuti");

  sheet.getRange(7, 1, 1, row7.length).setValues([row7]);
  styleHeaderRow_(sheet, 7, row7.length, "#234F3D");

  // Seed Rows 8–17 (or active roster from Data_Asatidz)
  const roster = getActiveAsatidz_(ss);
  const teachers =
    roster.length > 0
      ? roster.map((r) => r.name)
      : INITIAL_ASATIDZ.map((r) => r.name);

  for (let i = 0; i < teachers.length; i++) {
    const rowNum = 8 + i;
    sheet.getRange(rowNum, 1).setValue(i + 1).setHorizontalAlignment("center");
    sheet.getRange(rowNum, 2).setValue(teachers[i]);

    // Summary COUNTIF columns AH:AL (columns 34..38)
    sheet.getRange(rowNum, 34).setFormula('=COUNTIF(C' + rowNum + ':AG' + rowNum + ',"H")');
    sheet.getRange(rowNum, 35).setFormula('=COUNTIF(C' + rowNum + ':AG' + rowNum + ',"I")');
    sheet.getRange(rowNum, 36).setFormula('=COUNTIF(C' + rowNum + ':AG' + rowNum + ',"S")');
    sheet.getRange(rowNum, 37).setFormula('=COUNTIF(C' + rowNum + ':AG' + rowNum + ',"A")');
    sheet.getRange(rowNum, 38).setFormula('=COUNTIF(C' + rowNum + ':AG' + rowNum + ',"C")');
  }

  // Formatting & column sizing
  sheet
    .getRange(8, 3, teachers.length, 36)
    .setHorizontalAlignment("center");
  sheet
    .getRange(7, 1, teachers.length + 1, 38)
    .setBorder(true, true, true, true, true, true, "#D5E0DA", SpreadsheetApp.BorderStyle.SOLID);

  sheet.setFrozenRows(7);
  sheet.setFrozenColumns(2);
  sheet.setColumnWidth(1, 42);
  sheet.setColumnWidth(2, 260);
  for (let c = 3; c <= 33; c++) {
    sheet.setColumnWidth(c, 30);
  }
  for (let c = 34; c <= 38; c++) {
    sheet.setColumnWidth(c, 56);
  }

  return sheet;
}

// ============================================================================
// Geometry & Formatting Utilities
// ============================================================================
function calculateHaversineMeters_(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = function (deg) {
    return (deg * Math.PI) / 180;
  };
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

function styleHeaderRow_(sheet, rowIdx, colCount, bgHex) {
  sheet
    .getRange(rowIdx, 1, 1, colCount)
    .setBackground(bgHex)
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setHorizontalAlignment("center")
    .setVerticalAlignment("middle");
  sheet.setRowHeight(rowIdx, 30);
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
