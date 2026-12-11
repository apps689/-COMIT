// 📌 ดึงการเชื่อมต่อ Firebase เฉพาะของโรงเรียนประจำโดเมนนี้จาก firebase-config.js
import * as fbConfig from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { doc, getDocs, collection, setDoc, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// -------------------------------------------------------------
// 1. Firebase Setup (ดึงจาก firebase-config.js ประจำโดเมน)
// -------------------------------------------------------------
const { auth, db } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || null;

// -------------------------------------------------------------
// Custom Dialog Helper (ใช้ป็อปอัพแทน alert / confirm)
// -------------------------------------------------------------
function showFtPopup(options) {
  if (typeof window.showFieldtripDialog === 'function') {
    return window.showFieldtripDialog(options);
  }
  if (options?.isConfirm) {
    return Promise.resolve(window.confirm(`${options.title || ''}\n${options.message || ''}`));
  }
  window.alert(`${options.title || ''}\n${options.message || ''}`);
  return Promise.resolve(true);
}

// -------------------------------------------------------------
// 2. Global State
// -------------------------------------------------------------
let currentUserRole = localStorage.getItem('userRole') || 'guest';
let currentUserName = localStorage.getItem('inspectorName') || '';
let isUserApprovedState = localStorage.getItem('isApproved') === 'true';
let currentUserPermissions = parseStoredJson('userPermissions', {});
let currentAllowedServices = parseStoredJson('allowedServices', null);
let fieldtripServiceIds = [];

let unsubscribeUserDoc = null;
let isHandlingSuspension = false;
let isAuthReadyChecked = false;
let authGraceTimer = null;

let savedPageImages = [];
let savedFileName = "";
let savedDocDownloadUrl = "";
// โครงสร้าง: [{ dateLabel, entries: [{ busNo, time, room, studentCount, teachers: [] }], teachers: [] }]
let scheduleDaysList = [];
let editingDayIndex = null;

let currentDaySubEntries = [];
let selectedSubTeachers = [];

let teachersRoster = [];
let dbUsersTeachersList = [];
let customPoolTeachersList = [];
let customRoomsPool = [];
let teacherAckMap = {};

const defaultRoomPresets = [
  "AC.1/1", "FL.1/1", "CM.1/1", "CM.1/2",
  "MK.1/1", "MK.1/2", "IT.1/1",
  "MC.1/1", "EP.1/1", "AM.1/1"
];

function parseStoredJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// -------------------------------------------------------------
// 2.5 Permission & Impersonation Helpers (เชื่อมกับ userPermissions)
// -------------------------------------------------------------
function isImpersonationActive() {
  return localStorage.getItem('isImpersonating') === 'true' ||
         sessionStorage.getItem('isImpersonating') === 'true' ||
         Boolean(localStorage.getItem('impersonatedUserId'));
}

function blockIfImpersonating(actionLabel = 'แก้ไขหรือเพิ่มข้อมูล') {
  if (!isImpersonationActive()) return false;
  showFtPopup({
    title: 'โหมดดูอย่างเดียว',
    message: `กำลังทดสอบสิทธิ์ในฐานะ: ${currentUserName || 'ผู้ใช้งาน'}\nไม่สามารถ${actionLabel}ในบัญชีนี้ได้`,
    type: 'lock'
  });
  return true;
}

function isAdminUser() {
  return currentUserRole === 'admin';
}

function isLoggedInAndApproved() {
  const isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true' || isImpersonationActive();
  if (!isLoggedIn) return false;
  if (isAdminUser()) return true;
  return isUserApprovedState === true;
}

function canManageFieldtrip() {
  if (isAdminUser()) return true;
  if (!isLoggedInAndApproved()) return false;
  if (currentUserPermissions && typeof currentUserPermissions.canManageFieldtrip === 'boolean') {
    return currentUserPermissions.canManageFieldtrip === true;
  }
  return false;
}

function canViewFieldtripBoard() {
  if (canManageFieldtrip()) return true;
  if (!isLoggedInAndApproved()) return false;
  if (currentUserPermissions && typeof currentUserPermissions.canViewFieldtripBoard === 'boolean') {
    return currentUserPermissions.canViewFieldtripBoard === true;
  }
  return false;
}

function canAckFieldtrip() {
  if (isAdminUser()) return true;
  if (!isLoggedInAndApproved()) return false;
  if (currentUserPermissions && typeof currentUserPermissions.canAckFieldtrip === 'boolean') {
    return currentUserPermissions.canAckFieldtrip === true;
  }
  return true;
}

let isRedirectingNoAccess = false;
function enforceServiceStep1Access() {
  if (isAdminUser() || isImpersonationActive()) return true;
  if (!Array.isArray(currentAllowedServices)) return true;
  if (fieldtripServiceIds.length === 0) return true;

  const hasServiceAccess = fieldtripServiceIds.some(id => currentAllowedServices.includes(id));
  if (!hasServiceAccess) {
    if (!isRedirectingNoAccess) {
      isRedirectingNoAccess = true;
      showFtPopup({
        title: 'ไม่มีสิทธิ์เข้าถึง',
        message: 'บัญชีของคุณไม่ได้รับสิทธิ์ให้เข้าใช้งาน "ระบบกำหนดการทัศนศึกษา"\nกรุณาติดต่อผู้ดูแลระบบ',
        type: 'warning'
      }).then(() => {
        const isSubPage = window.location.pathname.includes('/pages/');
        window.location.href = isSubPage ? '../index.html' : './index.html';
      });
    }
    return false;
  }
  return true;
}

function renderImpersonationBanner() {
  const existing = document.getElementById('impersonationTopBanner');
  if (!isImpersonationActive()) {
    if (existing) existing.remove();
    return;
  }

  const targetName = localStorage.getItem('inspectorName') || 'ผู้ใช้งาน';
  if (existing) {
    const nameSpan = existing.querySelector('#impBannerUserName');
    if (nameSpan) nameSpan.textContent = targetName;
    return;
  }

  const banner = document.createElement('div');
  banner.id = 'impersonationTopBanner';
  banner.style.cssText = `
    position: sticky; top: 0; z-index: 9998;
    background: linear-gradient(90deg, #6b21a8, #4c1d95);
    color: #fff; padding: 8px 16px;
    display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;
    font-size: 0.85rem; box-shadow: 0 4px 12px rgba(0,0,0,0.35);
  `;
  banner.innerHTML = `
    <div style="display: flex; align-items: center; gap: 8px;">
      <i class="fa-solid fa-eye" style="color: #e9d5ff;"></i>
      <span>กำลังดูหน้าจอและทดสอบสิทธิ์ในฐานะ: <strong id="impBannerUserName">${escapeHtml(targetName)}</strong> (โหมดดูอย่างเดียว)</span>
    </div>
    <button type="button" id="exitImpersonationBtn" style="background: #fff; color: #4c1d95; border: none; padding: 4px 12px; border-radius: 6px; font-weight: 700; font-size: 0.8rem; cursor: pointer;">
      <i class="fa-solid fa-arrow-rotate-left"></i> กลับสู่โหมดแอดมิน
    </button>
  `;
  document.body.prepend(banner);

  banner.querySelector('#exitImpersonationBtn')?.addEventListener('click', () => {
    const backup = parseStoredJson('adminBackupSession', null);
    if (backup) {
      localStorage.setItem('inspectorName', backup.inspectorName || 'ผู้ดูแลระบบ');
      localStorage.setItem('userRole', backup.userRole || 'admin');
      localStorage.setItem('isApproved', 'true');
      localStorage.setItem('assignedRooms', backup.assignedRooms || '[]');
      localStorage.setItem('userPermissions', backup.userPermissions || '{}');
      if (backup.allowedServices) {
        localStorage.setItem('allowedServices', backup.allowedServices);
      } else {
        localStorage.removeItem('allowedServices');
      }
      if (backup.currentUserId) {
        localStorage.setItem('currentUserId', backup.currentUserId);
      }
    }
    localStorage.setItem('isInspectorLoggedIn', 'true');
    localStorage.removeItem('isImpersonating');
    sessionStorage.removeItem('isImpersonating');
    localStorage.removeItem('impersonatedUserId');
    localStorage.removeItem('adminBackupSession');

    const isSubPage = window.location.pathname.includes('/pages/');
    window.location.href = backup?.adminReturnUrl || (isSubPage ? './admin.html' : './pages/admin.html');
  });
}

// -------------------------------------------------------------
// 3. แปลงวันที่ & จัดรูปแบบชื่อครูที่ดูแล
// -------------------------------------------------------------
function formatIsoDateToThaiFull(isoDateStr) {
  if (!isoDateStr || !isoDateStr.includes('-')) return "";
  const [yStr, mStr, dStr] = isoDateStr.split('-');
  const yearThai = parseInt(yStr, 10) + 543;
  const dayNum = parseInt(dStr, 10);
  const monthNames = [
    "", "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
    "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
  ];
  const monthName = monthNames[parseInt(mStr, 10)] || "";
  if (!dayNum || !monthName || isNaN(yearThai)) return isoDateStr;
  return `${dayNum} ${monthName} ${yearThai}`;
}

function expandShortThaiDate(rawDateToken) {
  const monthFullMap = {
    "ม.ค.": "มกราคม", "ก.พ.": "กุมภาพันธ์", "มี.ค.": "มีนาคม",
    "เม.ย.": "เมษายน", "พ.ค.": "พฤษภาคม", "มิ.ย.": "มิถุนายน",
    "ก.ค.": "กรกฎาคม", "ส.ค.": "สิงหาคม", "ก.ย.": "กันยายน",
    "ต.ค.": "ตุลาคม", "พ.ย.": "พฤศจิกายน", "ธ.ค.": "ธันวาคม"
  };

  let text = rawDateToken.replace(/\s+/g, ' ').trim();
  for (const [shortM, fullM] of Object.entries(monthFullMap)) {
    if (text.includes(shortM)) {
      text = text.replace(shortM, ` ${fullM} `);
    }
  }
  text = text.replace(/\s+/g, ' ').trim();
  text = text.replace(/\b(\d{2})$/, "25$1");
  return text;
}

function formatToAjarnFirstName(rawName) {
  if (!rawName) return "";
  let clean = rawName.trim().replace(/^\+/, "").trim();
  if (!clean) return "";

  if (/^(รองฯ|ผอ\.|ผู้อำนวยการ|ผู้บริหาร)/.test(clean)) {
    return clean.replace(/\s+/g, '');
  }

  clean = clean.replace(/^(ว่าที่\s*ร\.ต\.|ว่าที่ร้อยตรี|ดร\.|ผศ\.|รศ\.|ศ\.|อาจารย์|อ\.|นาย|นางสาว|นาง|น\.ส\.|ครูดอย|ครู)\s*/g, "");
  let firstName = clean.split(/[\s+/]+/)[0].trim();
  if (!firstName) return "";

  const typoFixMap = {
    "สุรีรัตน": "สุรีรัตน์",
    "ศุภวิชญ": "ศุภวิชญ์",
    "ภาณุรัตน": "ภาณุรัตน์",
    "กรชินันท": "กรชินันท์",
    "ชินะสิทธิ": "ชินะสิทธิ์"
  };
  if (typoFixMap[firstName]) {
    firstName = typoFixMap[firstName];
  }

  return `อ.${firstName}`;
}

function isSpecialRoleTitle(name) {
  return /^(รองฯ|ผอ\.|ผู้อำนวยการ|ผู้บริหาร)/.test(name || "");
}

function isValidSubEntry(ent) {
  if (!ent) return false;
  const roomStr = (ent.room || "").trim();
  const hasRoom = roomStr !== "" && roomStr !== "-";
  const hasStu = ent.studentCount !== null && ent.studentCount !== undefined && String(ent.studentCount).trim() !== "" && !isNaN(Number(ent.studentCount));
  const hasTeachers = Array.isArray(ent.teachers) && ent.teachers.length > 0;
  return hasRoom || hasStu || hasTeachers;
}

function normalizeDayItem(dayItem) {
  if (!dayItem) return { dateLabel: "-", entries: [], teachers: [] };

  if (Array.isArray(dayItem.entries) && dayItem.entries.length > 0) {
    const cleanEntries = dayItem.entries
      .map((ent, idx) => ({
        busNo: (ent.busNo !== undefined && ent.busNo !== null && String(ent.busNo).trim() !== '') ? String(ent.busNo).trim() : String(idx + 1),
        room: (ent.room || "-").trim(),
        time: (ent.time || "").trim(),
        studentCount: (ent.studentCount !== undefined && ent.studentCount !== null && String(ent.studentCount).trim() !== '') ? parseInt(ent.studentCount, 10) || 0 : null,
        teachers: [...new Set((ent.teachers || []).map(formatToAjarnFirstName).filter(Boolean))]
      }))
      .filter(isValidSubEntry);

    const allTeachers = [...new Set(cleanEntries.flatMap(e => e.teachers))];
    return {
      dateLabel: dayItem.dateLabel || "-",
      entries: cleanEntries,
      teachers: allTeachers
    };
  }

  const teachers = [...new Set((dayItem.teachers || []).map(formatToAjarnFirstName).filter(Boolean))];
  const fallbackRoom = (dayItem.roomsLabel || "").trim();
  const fallbackEntries = (fallbackRoom || teachers.length > 0)
    ? [{ busNo: "1", room: fallbackRoom || "-", time: "", studentCount: null, teachers }]
    : [];

  return {
    dateLabel: dayItem.dateLabel || "-",
    entries: fallbackEntries,
    teachers
  };
}

function extractRosterFromScheduleDays(daysArray) {
  return [...new Set(
    (daysArray || [])
      .flatMap(d => normalizeDayItem(d).teachers)
      .filter(t => t && !isSpecialRoleTitle(t))
  )];
}

function syncScheduleDaysToCalendarStorage(daysArray) {
  try {
    localStorage.setItem('fieldtrip_schedule_sync', JSON.stringify(daysArray || []));
  } catch (e) {
    console.warn("Sync to calendar localStorage warning:", e);
  }
}

function getAllUniqueTeacherPool() {
  const allDaysTeachers = scheduleDaysList.flatMap(d => normalizeDayItem(d).teachers);
  const combined = [
    ...dbUsersTeachersList,
    ...customPoolTeachersList,
    ...teachersRoster,
    ...allDaysTeachers
  ]
    .map(formatToAjarnFirstName)
    .filter(name => name.length >= 3);

  return [...new Set(combined)].sort((a, b) => a.localeCompare(b, 'th'));
}

function getAllUniqueRoomPool() {
  const fromDays = scheduleDaysList
    .flatMap(d => normalizeDayItem(d).entries.map(e => e.room))
    .filter(v => v && v !== '-');
  return [...new Set([...defaultRoomPresets, ...customRoomsPool, ...fromDays])];
}

// -------------------------------------------------------------
// 4. สกัดโครงสร้างตารางแตกแขนงจาก PDF
// -------------------------------------------------------------
function reconstructSortedTextFromPdfItems(items) {
  if (!Array.isArray(items) || items.length === 0) return "";
  const sorted = [...items].sort((a, b) => {
    const ay = a.transform ? a.transform[5] : 0;
    const by = b.transform ? b.transform[5] : 0;
    if (Math.abs(by - ay) > 4) return by - ay;
    const ax = a.transform ? a.transform[4] : 0;
    const bx = b.transform ? b.transform[4] : 0;
    return ax - bx;
  });
  return sorted.map(it => it.str).join(" ");
}

function extractScheduleDaysFromPdfText(fullText) {
  if (!fullText) return [];

  const normalized = fullText.replace(/Μ/g, 'M').replace(/Α/g, 'A').replace(/\s+/g, ' ');

  const rowDateRegex = /(\d{1,2}\s*(?:ม\.ค\.|ก\.พ\.|มี\.ค\.|เม\.ย\.|พ\.ค\.|มิ\.ย\.|ก\.ค\.|ส\.ค\.|ก\.ย\.|ต\.ค\.|พ\.ย\.|ธ\.ค\.|มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม)\s*\d{2,4})/g;
  const dateMatches = [...normalized.matchAll(rowDateRegex)];

  const dayGroups = [];

  for (let i = 0; i < dateMatches.length; i++) {
    const startIdx = dateMatches[i].index;
    const endIdx = (i + 1 < dateMatches.length) ? dateMatches[i + 1].index : normalized.length;
    const rawDateStr = dateMatches[i][1];

    const prefixBefore = normalized.slice(Math.max(0, startIdx - 12), startIdx);
    if (prefixBefore.includes("วันที่")) continue;

    let chunkText = normalized.slice(startIdx + rawDateStr.length, endIdx);
    const totalCutIdx = chunkText.search(/(?:จำนวนรวมทั้งหมด|\bรวม\s+\d+)/);
    if (totalCutIdx !== -1) {
      chunkText = chunkText.slice(0, totalCutIdx);
    }

    const roomRegex = /\b([A-Z]{2,4})\.\s*(?:\d+\s+)?(\d+\/\d+)\b/g;
    const roomMatches = [...chunkText.matchAll(roomRegex)];

    let currentBusNo = "1";
    let currentTimeStr = "";
    const entries = [];

    for (let r = 0; r < roomMatches.length; r++) {
      const rStart = roomMatches[r].index;
      const rEnd = (r + 1 < roomMatches.length) ? roomMatches[r + 1].index : chunkText.length;
      const prevEnd = r === 0 ? 0 : roomMatches[r - 1].index + roomMatches[r - 1][0].length;
      const roomCode = `${roomMatches[r][1]}.${roomMatches[r][2]}`;

      const betweenPrevAndRoom = chunkText.slice(prevEnd, rStart);

      const busWithTimeMatch = betweenPrevAndRoom.match(/(?:^|\s)(\d{1,2})\s*เวลา\s*(\d{1,2}[.:]\d{2}\s*น\.?)/);
      const timeWithBusMatch = betweenPrevAndRoom.match(/เวลา\s*(\d{1,2}[.:]\d{2}\s*น\.?)\s*(\d{1,2})(?:\s|$)/);

      if (busWithTimeMatch) {
        currentBusNo = busWithTimeMatch[1];
        currentTimeStr = busWithTimeMatch[2].trim();
      } else if (timeWithBusMatch) {
        currentTimeStr = timeWithBusMatch[1].trim();
        currentBusNo = timeWithBusMatch[2];
      } else {
        const timeOnlyMatch = betweenPrevAndRoom.match(/เวลา\s*(\d{1,2}[.:]\d{2}\s*น\.?)/);
        if (timeOnlyMatch) {
          currentTimeStr = timeOnlyMatch[1].trim();
        }
        const busOnlyMatch = betweenPrevAndRoom.match(/(?:^|\s)(\d{1,2})\s*$/);
        if (busOnlyMatch) {
          currentBusNo = busOnlyMatch[1];
        }
      }

      const afterRoomText = chunkText.slice(rStart + roomMatches[r][0].length, rEnd);

      const stuMatch = afterRoomText.match(/^\s*(\d{1,3})\b/);
      const studentCount = stuMatch ? parseInt(stuMatch[1], 10) : null;

      const teacherSegment = afterRoomText.replace(/(?:^|\s)\d{1,2}\s*เวลา\s*\d{1,2}[.:]\d{2}\s*น\.?.*$/, "");

      const tMatches = [...teacherSegment.matchAll(/อ\.\s*([ก-๙]+)/g)]
        .map(m => formatToAjarnFirstName(m[1]))
        .filter(name => name.length >= 4 && !name.includes("อุทัย") && !name.includes("บางกรวย"));

      const roleMatches = [...teacherSegment.matchAll(/(รองฯ\s*[ก-๙]+|ผอ\.\s*[ก-๙]+)/g)]
        .map(m => formatToAjarnFirstName(m[1]))
        .filter(Boolean);

      const uniqueRowTeachers = [...new Set([...tMatches, ...roleMatches])];

      entries.push({
        busNo: currentBusNo,
        room: roomCode,
        time: currentTimeStr,
        studentCount: studentCount,
        teachers: uniqueRowTeachers
      });
    }

    const allDayTeachers = [...new Set(entries.flatMap(e => e.teachers))];

    if (entries.length > 0 || allDayTeachers.length > 0) {
      dayGroups.push({
        dateLabel: expandShortThaiDate(rawDateStr),
        entries: entries,
        teachers: allDayTeachers
      });
    }
  }

  return dayGroups;
}

// -------------------------------------------------------------
// 5. โหลดรายชื่ออาจารย์จากฐานข้อมูล (users)
// -------------------------------------------------------------
async function loadSystemTeachersFromDB() {
  const fromUsers = [];
  try {
    const querySnapshot = await getDocs(collection(db, "users"));
    querySnapshot.forEach((docSnap) => {
      const data = docSnap.data();
      const raw = data.name || data.displayName || data.fullName || "";
      const formatted = formatToAjarnFirstName(raw);
      if (formatted && formatted.length >= 3) {
        fromUsers.push(formatted);
      }
    });
  } catch (err) {
    console.warn("Load users from DB warning:", err);
  }

  if (currentUserName && currentUserName !== 'ผู้เยี่ยมชม') {
    const myFormatted = formatToAjarnFirstName(currentUserName);
    if (myFormatted) fromUsers.push(myFormatted);
  }

  dbUsersTeachersList = [...new Set(fromUsers)].sort((a, b) => a.localeCompare(b, 'th'));
  renderDayFormTeachersChips();
}

function renderQuickRoomChips() {
  const container = document.getElementById('quickRoomSelectChips');
  if (!container) return;

  const pool = getAllUniqueRoomPool();
  container.innerHTML = pool.map(roomCode => `
    <button type="button" class="chip-btn" data-pick-room-chip="${escapeHtml(roomCode)}">
      ${escapeHtml(roomCode)}
    </button>
  `).join('');
}

function renderDayFormTeachersChips() {
  const container = document.getElementById('dayFormSystemTeachersChips');
  if (!container) return;

  const pool = getAllUniqueTeacherPool();
  if (pool.length === 0) {
    container.innerHTML = `<span style="font-size: 0.78rem; color: var(--text-muted);">ยังไม่มีรายชื่ออาจารย์ในระบบ</span>`;
    return;
  }

  container.innerHTML = pool.map(tName => {
    const isSelected = selectedSubTeachers.includes(tName);
    return `
      <button type="button" class="chip-btn ${isSelected ? 'selected' : ''}" data-day-pick-teacher="${escapeHtml(tName)}">
        ${escapeHtml(tName)}${isSelected ? ' ✓' : ''}
      </button>
    `;
  }).join('');
}

function renderSubEntriesPreviewInModal() {
  const container = document.getElementById('daySubEntriesPreviewList');
  if (!container) return;

  currentDaySubEntries = currentDaySubEntries.filter(isValidSubEntry);

  if (currentDaySubEntries.length === 0) {
    container.innerHTML = `<div style="font-size: 0.78rem; color: var(--text-muted); padding: 4px 2px;">ยังไม่มีรายการย่อยในวันนี้ กรอก รถคันที่ / เวลา / ห้อง / จำนวน นศ. และเลือกครูผู้ดูแลด้านล่างแล้วกด "+ เพิ่มรายการนี้เข้าในวัน"</div>`;
    return;
  }

  container.innerHTML = currentDaySubEntries.map((ent, idx) => `
    <div style="background: rgba(49, 151, 149, 0.1); border: 1px solid rgba(49, 151, 149, 0.32); border-radius: 10px; padding: 9px 12px; display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
      <div style="font-size: 0.8rem; display: flex; flex-direction: column; gap: 3px;">
        <div>
          <span style="color: #d69e2e; font-weight: 500;">รถคันที่ ${escapeHtml(ent.busNo || '-')}</span>
          ${ent.time ? `<span style="color: var(--text-muted);"> | เวลา ${escapeHtml(ent.time)}</span>` : ''}
        </div>
        <div><i class="fa-solid fa-door-open" style="color: var(--primary-color, #319795);"></i> ห้อง: <strong style="color: var(--primary-color, #319795);">${escapeHtml(ent.room || '-')}</strong></div>
        <div><i class="fa-solid fa-user-graduate" style="color: #805ad5;"></i> จำนวน นศ.: <strong>${ent.studentCount !== null && ent.studentCount !== undefined ? `${ent.studentCount} คน` : '-'}</strong></div>
        <div><i class="fa-solid fa-chalkboard-user" style="color: #38a169;"></i> ครูผู้ดูแล (${(ent.teachers || []).length} ท่าน): <strong style="color: #38a169;">${escapeHtml((ent.teachers || []).join(', ') || '-')}</strong></div>
      </div>
      <button type="button" data-remove-sub-entry="${idx}" title="ลบรายการย่อยนี้" style="background: none; border: none; color: #fc8181; cursor: pointer; font-size: 0.95rem; padding: 2px 5px;">
        <i class="fa-solid fa-xmark"></i>
      </button>
    </div>
  `).join('');
}

// -------------------------------------------------------------
// 6. อัปโหลดเฉพาะไฟล์เอกสาร (.pdf, .doc, .docx, .xls, .xlsx) เท่านั้น
// -------------------------------------------------------------
function isAllowedDocumentFile(file) {
  if (!file) return false;
  const lowerName = file.name.toLowerCase();
  const allowedExts = ['.pdf', '.doc', '.docx', '.xls', '.xlsx'];
  const allowedMimes = [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ];
  return allowedExts.some(ext => lowerName.endsWith(ext)) || allowedMimes.includes(file.type);
}

async function handleUploadFile(file) {
  if (blockIfImpersonating('อัปโหลดไฟล์เอกสารกำหนดการ')) return;
  if (!canManageFieldtrip()) {
    await showFtPopup({
      title: 'ไม่มีสิทธิ์เข้าถึง',
      message: 'บัญชีของคุณไม่ได้รับสิทธิ์ในการอัปโหลดหรือเปลี่ยนไฟล์เอกสารกำหนดการ',
      type: 'warning'
    });
    return;
  }
  if (!file) return;

  if (!isAllowedDocumentFile(file)) {
    await showFtPopup({
      title: 'รูปแบบไฟล์ไม่ถูกต้อง',
      message: 'อนุญาตให้อัปโหลดเฉพาะไฟล์เอกสาร (.pdf, .doc, .docx, .xls, .xlsx) เท่านั้น ไม่รองรับไฟล์รูปภาพครับ',
      type: 'warning'
    });
    return;
  }

  const loader = document.getElementById('pdfReadingLoader');
  const dropZone = document.getElementById('adminEmptyDropZone');
  const pagesBox = document.getElementById('renderedDocumentPagesContainer');

  if (loader) loader.style.display = 'block';
  if (dropZone) dropZone.style.display = 'none';
  if (pagesBox) pagesBox.style.display = 'none';

  try {
    let pageImages = [];
    let docDataUrl = "";
    let fullText = "";

    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

    if (isPdf) {
      const arrayBuffer = await file.arrayBuffer();
      const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;

      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        const page = await pdf.getPage(pageNum);

        const textContent = await page.getTextContent();
        fullText += " " + reconstructSortedTextFromPdfItems(textContent.items);

        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");
        canvas.height = viewport.height;
        canvas.width = viewport.width;

        await page.render({ canvasContext: context, viewport: viewport }).promise;
        pageImages.push(canvas.toDataURL("image/jpeg", 0.85));
      }
    } else {
      docDataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result);
        reader.readAsDataURL(file);
      });
    }

    const extractedDays = extractScheduleDaysFromPdfText(fullText);
    const extractedTeachersAll = extractedDays.flatMap(d => d.teachers).filter(t => !isSpecialRoleTitle(t));

    const finalDaysList = extractedDays.length > 0 ? extractedDays : scheduleDaysList;
    const mergedRoster = finalDaysList.length > 0
      ? extractRosterFromScheduleDays(finalDaysList)
      : [...new Set([...teachersRoster, ...extractedTeachersAll])];
    const mergedPool = [...new Set([...customPoolTeachersList, ...extractedDays.flatMap(d => d.teachers)])];

    await setDoc(doc(db, "settings", "fieldtrip_schedule"), {
      pageImages: pageImages,
      docDownloadUrl: docDataUrl,
      fileName: file.name,
      scheduleDays: finalDaysList,
      teachersRoster: mergedRoster,
      customTeachersPool: mergedPool,
      updatedAt: serverTimestamp()
    }, { merge: true });

    savedPageImages = pageImages;
    savedDocDownloadUrl = docDataUrl;
    savedFileName = file.name;
    scheduleDaysList = finalDaysList;
    teachersRoster = mergedRoster;
    customPoolTeachersList = mergedPool;

    syncScheduleDaysToCalendarStorage(finalDaysList);

    if (loader) loader.style.display = 'none';

    renderDocumentView();
    renderTeacherAckBoard();
    renderDayFormTeachersChips();
    renderQuickRoomChips();

  } catch (err) {
    console.error("File Upload Error:", err);
    if (loader) loader.style.display = 'none';
    renderDocumentView();
    if (err.message && err.message.includes("exceeds the maximum allowed size")) {
      await showFtPopup({
        title: 'ขนาดไฟล์เกินขีดจำกัด',
        message: 'ไฟล์เอกสารมีขนาดใหญ่หรือมีจำนวนหน้ามากเกินขีดจำกัดการบันทึกของฐานข้อมูล (สูงสุด 1 MB) กรุณาลดขนาดไฟล์ PDF หรือตัดแบ่งหน้าแล้วลองอัปโหลดใหม่ครับ',
        type: 'warning'
      });
    } else {
      await showFtPopup({
        title: 'เกิดข้อผิดพลาด',
        message: 'เกิดข้อผิดพลาดในการอ่านหรือบันทึกไฟล์เอกสาร:\n' + err.message,
        type: 'danger'
      });
    }
  }
}

// -------------------------------------------------------------
// 7. แสดงผลข้อมูลแบบ "การ์ดกล่องแตกแขนง" (Tree Branching inside Cards)
// -------------------------------------------------------------
function renderScheduleDaysCards() {
  const container = document.getElementById('scheduleDaysListContainer');
  if (!container) return;

  if (!scheduleDaysList || scheduleDaysList.length === 0) {
    container.style.display = 'none';
    container.innerHTML = '';
    return;
  }

  let grandTotalStudents = 0;
  let hasAnyStudentCount = false;
  const grandAjarnSet = new Set();
  const grandRoleSet = new Set();

  container.style.display = 'flex';
  const cardsGridHtml = scheduleDaysList.map((rawDay, idx) => {
    const dayItem = normalizeDayItem(rawDay);

    let dayStudents = 0;
    let dayHasStudentCount = false;
    const dayAjarnSet = new Set();
    const dayRoleSet = new Set();
    const busSet = new Set();
    const timeSet = new Set();

    const timeSlotGroups = [];
    const slotMap = new Map();

    dayItem.entries.forEach(ent => {
      if (ent.busNo) busSet.add(ent.busNo);
      if (ent.time) timeSet.add(ent.time);

      if (ent.studentCount !== null && ent.studentCount !== undefined && !isNaN(ent.studentCount)) {
        const num = Number(ent.studentCount);
        dayStudents += num;
        grandTotalStudents += num;
        dayHasStudentCount = true;
        hasAnyStudentCount = true;
      }

      (ent.teachers || []).forEach(t => {
        if (isSpecialRoleTitle(t)) {
          dayRoleSet.add(t);
          grandRoleSet.add(t);
        } else {
          dayAjarnSet.add(t);
          grandAjarnSet.add(t);
        }
      });

      const slotKey = `${ent.busNo || '-'}__${ent.time || ''}`;
      if (!slotMap.has(slotKey)) {
        const newSlot = {
          busNo: ent.busNo || '-',
          time: ent.time || '',
          rooms: []
        };
        slotMap.set(slotKey, newSlot);
        timeSlotGroups.push(newSlot);
      }
      slotMap.get(slotKey).rooms.push(ent);
    });

    const dayAjarnList = [...dayAjarnSet];
    const ackedInDayCount = dayAjarnList.filter(t => teacherAckMap[t]?.acknowledged).length;
    const isAllDayAcked = dayAjarnList.length > 0 && ackedInDayCount === dayAjarnList.length;

    const slotsBranchHtml = timeSlotGroups.map(slot => {
      const slotStudents = slot.rooms.reduce((sum, r) => sum + (Number(r.studentCount) || 0), 0);

      const roomsBranchHtml = slot.rooms.map(rEnt => {
        const teachersBranchListHtml = (rEnt.teachers || []).map(t => {
          const isRole = isSpecialRoleTitle(t);
          const isTeacherAcked = !isRole && teacherAckMap[t]?.acknowledged;
          return `
            <div style="display: flex; align-items: center; gap: 6px;">
              <span style="color: var(--text-muted); font-size: 0.78rem;">└─</span>
              <span style="background: ${isRole ? 'rgba(214, 158, 46, 0.2)' : (isTeacherAcked ? 'rgba(56, 161, 105, 0.22)' : 'var(--card-sub-bg)')}; color: ${isRole ? '#d69e2e' : (isTeacherAcked ? '#38a169' : 'var(--text-main)')}; border: 1px solid ${isRole ? 'rgba(214, 158, 46, 0.45)' : (isTeacherAcked ? 'rgba(56, 161, 105, 0.5)' : 'var(--border-color)')}; padding: 3px 10px; border-radius: 8px; font-size: 0.8rem; font-weight: 500; display: inline-flex; align-items: center; gap: 5px;">
                <i class="fa-solid fa-user-tie" style="font-size: 0.72rem; opacity: 0.8;"></i> ${escapeHtml(t)}${isTeacherAcked ? ' ✓' : ''}
              </span>
            </div>
          `;
        }).join('');

        return `
          <div class="ft-room-box">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
              <div style="background: rgba(56, 161, 105, 0.16); border: 1px solid rgba(56, 161, 105, 0.38); color: #38a169; padding: 3px 10px; border-radius: 8px; font-size: 0.84rem; font-weight: 600;">
                <i class="fa-solid fa-door-open"></i> ห้อง ${escapeHtml(rEnt.room || '-')}
              </div>
              <div style="background: rgba(128, 90, 213, 0.16); border: 1px solid rgba(128, 90, 213, 0.38); color: #9f7aea; padding: 3px 10px; border-radius: 8px; font-size: 0.82rem; font-weight: 500;">
                <i class="fa-solid fa-user-graduate"></i> จำนวน นศ. ${rEnt.studentCount !== null && rEnt.studentCount !== undefined ? `${rEnt.studentCount} คน` : '-'}
              </div>
            </div>

            <div style="padding-left: 8px; border-left: 2px solid rgba(49, 151, 149, 0.35); display: flex; flex-direction: column; gap: 4px;">
              <div style="font-size: 0.74rem; color: var(--text-muted);">ครูผู้ดูแล (${(rEnt.teachers || []).length} ท่าน):</div>
              ${teachersBranchListHtml || '<span style="font-size: 0.78rem; color: var(--text-muted);">-</span>'}
            </div>
          </div>
        `;
      }).join('');

      return `
        <div class="ft-slot-box">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              <span style="background: rgba(214, 158, 46, 0.16); color: #d69e2e; border: 1px solid rgba(214, 158, 46, 0.38); padding: 3px 10px; border-radius: 8px; font-size: 0.78rem; font-weight: 500;">
                <i class="fa-solid fa-bus"></i> รถคันที่ ${escapeHtml(slot.busNo)}
              </span>
              ${slot.time ? `<span style="background: rgba(49, 151, 149, 0.16); color: var(--primary-color, #319795); border: 1px solid rgba(49, 151, 149, 0.38); padding: 3px 10px; border-radius: 8px; font-size: 0.78rem; font-weight: 500;">
                <i class="fa-regular fa-clock"></i> เวลา ${escapeHtml(slot.time)}
              </span>` : ''}
            </div>
            <span style="font-size: 0.75rem; color: var(--text-muted);">${slot.rooms.length} ห้อง (${slotStudents} คน)</span>
          </div>

          <div style="padding-left: 8px; border-left: 2px dashed rgba(49, 151, 149, 0.35); display: flex; flex-direction: column; gap: 7px;">
            ${roomsBranchHtml}
          </div>
        </div>
      `;
    }).join('');

    const dayTeachersCount = dayAjarnSet.size;
    const dayRoleCount = dayRoleSet.size;
    const dayTotalPeople = dayStudents + dayTeachersCount + dayRoleCount;

    const daySummaryParts = [];
    if (dayHasStudentCount) daySummaryParts.push(`นศ. ${dayStudents} คน`);
    if (dayTeachersCount > 0) daySummaryParts.push(`ครู ${dayTeachersCount} คน`);
    if (dayRoleCount > 0) daySummaryParts.push(`${[...dayRoleSet].join(', ')} ${dayRoleCount} คน`);
    if (dayHasStudentCount && (dayTeachersCount > 0 || dayRoleCount > 0)) {
      daySummaryParts.push(`รวม ${dayTotalPeople} คน`);
    }

    return `
      <div class="ft-day-card">
        <div class="ft-day-card-header">
          <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
            <div>
              <div style="font-size: 0.72rem; opacity: 0.85; font-weight: 400;">วันที่ ${idx + 1}</div>
              <div style="font-size: 1.05rem; font-weight: 600; color: #ffffff; line-height: 1.2;">${escapeHtml(dayItem.dateLabel)}</div>
            </div>
            <span style="background: ${isAllDayAcked ? 'rgba(47, 133, 90, 0.9)' : 'rgba(0, 0, 0, 0.25)'}; color: #fff; padding: 3px 10px; border-radius: 999px; font-size: 0.74rem; font-weight: 500; display: inline-flex; align-items: center; gap: 4px;">
              <i class="fa-solid ${isAllDayAcked ? 'fa-circle-check' : 'fa-clock'}"></i>
              ${dayAjarnList.length > 0 ? `รับทราบ ${ackedInDayCount}/${dayAjarnList.length} ท่าน` : 'กำหนดการ'}
            </span>
          </div>
          <div style="background: rgba(0, 0, 0, 0.22); border: 1px solid rgba(255,255,255,0.18); padding: 4px 10px; border-radius: 999px; font-size: 0.75rem; color: #ffffff;">
            <i class="fa-solid fa-sitemap"></i> ${timeSlotGroups.length} รอบ / ${dayItem.entries.length} ห้อง
          </div>
        </div>

        <div class="ft-day-meta-bar">
          <span><i class="fa-solid fa-bus" style="color: #d69e2e;"></i> รถคันที่: ${escapeHtml([...busSet].join(', ') || '-')}</span>
          <span><i class="fa-regular fa-clock" style="color: var(--primary-color, #319795);"></i> เวลา: ${escapeHtml([...timeSet].join(', ') || '-')}</span>
          <span><i class="fa-solid fa-users" style="color: #38a169;"></i> ครู: ${dayTeachersCount} ท่าน</span>
        </div>

        <div style="padding: 14px; display: flex; flex-direction: column; gap: 10px; flex: 1;">
          ${slotsBranchHtml || '<div style="font-size: 0.82rem; color: var(--text-muted); text-align: center; padding: 12px;">ยังไม่มีรายการในวันนี้</div>'}
        </div>

        ${daySummaryParts.length > 0 ? `
          <div class="ft-day-footer">
            <span style="color: var(--primary-color, #319795); font-weight: 500;"><i class="fa-solid fa-list-check"></i> รวมประจำวัน:</span>
            <span style="font-weight: 600; color: #d69e2e;">${escapeHtml(daySummaryParts.join(' | '))}</span>
          </div>
        ` : ''}
      </div>
    `;
  }).join('');

  const gridWrapperHtml = `
    <div class="ft-days-grid">
      ${cardsGridHtml}
    </div>
  `;

  const grandTeachersCount = grandAjarnSet.size;
  const grandRoleCount = grandRoleSet.size;
  const grandAllPeople = grandTotalStudents + grandTeachersCount + grandRoleCount;

  const grandTotalFooterHtml = (hasAnyStudentCount || grandTeachersCount > 0) ? `
    <div class="ft-grand-summary">
      <div style="padding: 10px 16px; border-bottom: 1px solid var(--border-color); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 0.88rem;">
        <span style="color: var(--text-muted); font-weight: 500;"><i class="fa-solid fa-layer-group" style="color: var(--primary-color, #319795);"></i> รวมทั้งหมด (แยกประเภท):</span>
        <span style="color: #38a169; font-weight: 600;">จำนวน นศ. ${grandTotalStudents} คน | ครูที่ดูแล ${grandTeachersCount} คน${grandRoleCount > 0 ? ` | ${escapeHtml([...grandRoleSet].join(', '))} ${grandRoleCount} คน` : ''}</span>
      </div>
      <div style="padding: 12px 16px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 0.94rem; background: rgba(49, 151, 149, 0.12);">
        <span style="color: var(--primary-color, #319795); font-weight: 600;"><i class="fa-solid fa-calculator"></i> จำนวนรวมทั้งหมด:</span>
        <span style="font-weight: 600; color: #d69e2e;">นศ. ${grandTotalStudents} ครู ${grandTeachersCount}${grandRoleCount > 0 ? ` ${escapeHtml([...grandRoleSet].join(', '))} ${grandRoleCount}` : ''} รวม ${grandAllPeople} คน</span>
      </div>
    </div>
  ` : '';

  container.innerHTML = gridWrapperHtml + grandTotalFooterHtml;
}

function renderDocumentView() {
  const canManage = canManageFieldtrip();
  const canViewBoard = canViewFieldtripBoard();

  const adminUploadBtn = document.getElementById('adminUploadLabelBtn');
  const openAdminBtn = document.getElementById('openAdminTripModalBtn');
  const openDateRoomBtn = document.getElementById('openEditDateRoomModalBtn');
  const adminDropZone = document.getElementById('adminEmptyDropZone');
  const teacherWaitingBox = document.getElementById('teacherWaitingFileBox');
  const pagesBox = document.getElementById('renderedDocumentPagesContainer');
  const ackBox = document.getElementById('ackActionBox');
  const ackBoardCard = document.getElementById('ackBoardCard');
  const headerSub = document.getElementById('headerFileNameText');
  const pageCountBadge = document.getElementById('docPageCountBadge');

  const hasPdfPages = Array.isArray(savedPageImages) && savedPageImages.length > 0;
  const hasDocFile = hasPdfPages || Boolean(savedDocDownloadUrl);
  const hasScheduleDays = Array.isArray(scheduleDaysList) && scheduleDaysList.length > 0;
  const hasRoster = Array.isArray(teachersRoster) && teachersRoster.length > 0;
  const hasAnyContent = hasDocFile || hasScheduleDays || hasRoster;

  if (adminUploadBtn) adminUploadBtn.style.display = canManage ? 'inline-flex' : 'none';
  if (openAdminBtn) openAdminBtn.style.display = (canManage || canViewBoard) ? 'inline-flex' : 'none';

  if (openDateRoomBtn) {
    openDateRoomBtn.style.display = (canManage && !hasDocFile) ? 'inline-flex' : 'none';
  }

  ['adminTriggerUploadBtn', 'adminOpenDateRoomFromMenuBtn', 'clearSavedFileBtn', 'resetTeacherAckBtn'].forEach(btnId => {
    const el = document.getElementById(btnId);
    if (el) el.style.display = canManage ? '' : 'none';
  });

  renderScheduleDaysCards();

  if (hasDocFile) {
    if (adminDropZone) adminDropZone.style.display = 'none';
    if (teacherWaitingBox) teacherWaitingBox.style.display = 'none';
    if (headerSub) headerSub.textContent = `เอกสาร: ${savedFileName}`;
    if (pageCountBadge) pageCountBadge.textContent = hasPdfPages ? `(${savedPageImages.length} หน้า)` : `(ไฟล์เอกสาร)`;

    if (pagesBox) {
      pagesBox.style.display = 'block';
      if (hasPdfPages) {
        let pagesHtml = '';
        savedPageImages.forEach((imgSrc, idx) => {
          pagesHtml += `
            <div style="margin-bottom: ${idx < savedPageImages.length - 1 ? '16px' : '0'}; text-align: center;">
              <div style="font-size: 0.78rem; color: var(--text-muted); margin-bottom: 6px; text-align: right;">หน้าที่ ${idx + 1} / ${savedPageImages.length}</div>
              <img src="${imgSrc}" alt="เอกสารกำหนดการ หน้าที่ ${idx + 1}" style="width: 100%; height: auto; border-radius: 8px; box-shadow: 0 4px 14px rgba(0,0,0,0.25); display: block;">
            </div>
          `;
        });
        pagesBox.innerHTML = pagesHtml;
      } else if (savedDocDownloadUrl) {
        pagesBox.innerHTML = `
          <div style="padding: 24px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 10px;">
            <i class="fa-solid fa-file-word" style="font-size: 2.8rem; color: var(--primary-color, #319795);"></i>
            <div style="font-size: 0.98rem; font-weight: 500; color: var(--text-heading);">${escapeHtml(savedFileName)}</div>
            <a href="${savedDocDownloadUrl}" download="${escapeHtml(savedFileName)}" class="btn btn-primary">
              <i class="fa-solid fa-download"></i> ดาวน์โหลดเอกสารเพื่อเปิดอ่าน
            </a>
          </div>
        `;
      }
    }
  } else {
    if (pagesBox) {
      pagesBox.style.display = 'none';
      pagesBox.innerHTML = '';
    }
    if (pageCountBadge) pageCountBadge.textContent = "";

    if (hasScheduleDays) {
      if (adminDropZone) adminDropZone.style.display = 'none';
      if (teacherWaitingBox) teacherWaitingBox.style.display = 'none';
      if (headerSub) headerSub.textContent = `กำหนดการแยกตามวัน (${scheduleDaysList.length} วัน)`;
    } else {
      if (headerSub) headerSub.textContent = "เอกสารกำหนดการและยืนยันรับทราบสำหรับคณะครูและบุคลากร";
      if (canManage) {
        if (adminDropZone) adminDropZone.style.display = 'block';
        if (teacherWaitingBox) teacherWaitingBox.style.display = 'none';
      } else {
        if (adminDropZone) adminDropZone.style.display = 'none';
        if (teacherWaitingBox) teacherWaitingBox.style.display = 'block';
      }
    }
  }

  if (hasAnyContent) {
    if (ackBox) ackBox.style.display = 'flex';
    if (ackBoardCard) ackBoardCard.style.display = (canManage || canViewBoard) ? 'block' : 'none';
    updateMemberAckButtonState();
  } else {
    if (ackBox) ackBox.style.display = 'none';
    if (ackBoardCard) ackBoardCard.style.display = 'none';
  }
}

function updateMemberAckButtonState() {
  const ackBtn = document.getElementById('openAckPromptBtn');
  const statusLabel = document.getElementById('memberAckStatusLabel');
  if (!ackBtn || !statusLabel) return;

  const canManage = canManageFieldtrip();
  const canAck = canAckFieldtrip();
  const hasDocFile = (Array.isArray(savedPageImages) && savedPageImages.length > 0) || Boolean(savedDocDownloadUrl);
  const hasScheduleDays = Array.isArray(scheduleDaysList) && scheduleDaysList.length > 0;
  const isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true' || isImpersonationActive();
  const myFormatted = (isInspectorLoggedIn && currentUserName && currentUserName !== 'ผู้เยี่ยมชม')
    ? formatToAjarnFirstName(currentUserName)
    : "";

  const isInRoster = Boolean(myFormatted && teachersRoster.includes(myFormatted));

  if (!isInRoster) {
    ackBtn.style.display = 'none';
    if (canManage) {
      if (hasDocFile && !hasScheduleDays) {
        statusLabel.innerHTML = `<i class="fa-solid fa-user-shield" style="color: #d69e2e;"></i> มีเอกสารกำหนดการเรียบร้อยแล้ว`;
      } else {
        statusLabel.innerHTML = `<i class="fa-solid fa-user-shield" style="color: #d69e2e;"></i> บันทึกกำหนดการและรายชื่ออาจารย์เรียบร้อยแล้ว`;
      }
    } else {
      statusLabel.innerHTML = `<i class="fa-solid fa-eye" style="color: var(--text-muted);"></i> ท่านไม่มีรายชื่อในกำหนดการครั้งนี้ (ดูรายละเอียดได้อย่างเดียว)`;
    }
    return;
  }

  if (!canAck) {
    ackBtn.style.display = 'none';
    statusLabel.innerHTML = `<i class="fa-solid fa-lock" style="color: #d69e2e;"></i> บัญชีของท่านถูกปิดสิทธิ์การกดยืนยันรับทราบกำหนดการ`;
    return;
  }

  const myDays = scheduleDaysList
    .map(normalizeDayItem)
    .filter(d => d.teachers.includes(myFormatted))
    .map(d => d.dateLabel);
  const myDayTag = myDays.length > 0 ? ` [${myDays.join(", ")}]` : "";

  ackBtn.style.display = 'inline-flex';
  const myRecord = teacherAckMap[myFormatted];

  if (myRecord && myRecord.acknowledged) {
    ackBtn.style.background = '#2f855a';
    ackBtn.innerHTML = `<i class="fa-solid fa-check-circle"></i> รับทราบกำหนดการแล้ว`;
    statusLabel.innerHTML = `<i class="fa-solid fa-circle-check" style="color: #38a169;"></i> ท่าน (<strong>${escapeHtml(myFormatted)}</strong>${escapeHtml(myDayTag)}) ยืนยันรับทราบแล้วเมื่อ ${escapeHtml(myRecord.timeText || '')}`;
  } else {
    ackBtn.style.background = 'var(--primary-color, #319795)';
    ackBtn.innerHTML = `<i class="fa-solid fa-check-circle"></i> รับทราบกำหนดการ (${escapeHtml(myFormatted)})`;
    statusLabel.innerHTML = `<i class="fa-solid fa-clipboard-check" style="color: var(--primary-color, #319795);"></i> ท่านมีรายชื่อดูแล${escapeHtml(myDayTag)} กรุณากดยืนยันรับทราบ`;
  }
}

function renderTeacherAckBoard() {
  const container = document.getElementById('teacherAckStatusList');
  const countBadge = document.getElementById('ackCountBadge');
  if (!container) return;

  const canManage = canManageFieldtrip();
  const canViewBoard = canViewFieldtripBoard();

  if (!canManage && !canViewBoard) {
    container.innerHTML = '';
    return;
  }

  const allNames = [...new Set(teachersRoster)].filter(t => !isSpecialRoleTitle(t));
  let ackCount = 0;
  allNames.forEach(tName => {
    if (teacherAckMap[tName]?.acknowledged) ackCount++;
  });

  if (countBadge) {
    countBadge.textContent = `รับทราบแล้ว ${ackCount} / ${allNames.length} ท่าน`;
  }

  if (allNames.length === 0) {
    container.innerHTML = `<div style="text-align: center; padding: 16px; color: var(--text-muted); font-size: 0.85rem;">ยังไม่มีรายชื่ออาจารย์</div>`;
    return;
  }

  const renderTeacherCardHtml = (tName) => {
    const record = teacherAckMap[tName];
    const isAck = record && record.acknowledged === true;
    return `
      <div style="background: ${isAck ? 'rgba(56, 161, 105, 0.14)' : 'var(--card-bg)'}; border: 1px solid ${isAck ? 'rgba(56, 161, 105, 0.45)' : 'var(--border-color)'}; border-radius: 12px; padding: 10px 14px; display: flex; justify-content: space-between; align-items: center; gap: 8px;">
        <div style="font-size: 0.92rem; font-weight: 500; color: ${isAck ? '#38a169' : 'var(--text-heading)'};">
          <i class="fa-solid fa-user-tie" style="opacity: 0.75; margin-right: 4px;"></i> ${escapeHtml(tName)}
        </div>
        <div style="text-align: right;">
          ${isAck 
            ? `<span style="background: #2f855a; color: #fff; font-size: 0.74rem; padding: 3px 10px; border-radius: 999px; display: inline-flex; align-items: center; gap: 4px;"><i class="fa-solid fa-check-circle"></i> รับทราบแล้ว</span>
               <div style="font-size: 0.68rem; color: #38a169; margin-top: 2px;">${escapeHtml(record.timeText || '')}</div>`
            : `<button type="button" data-quick-ack="${escapeHtml(tName)}" style="background: rgba(49, 151, 149, 0.16); color: var(--primary-color, #319795); border: 1px solid rgba(49, 151, 149, 0.45); font-size: 0.74rem; padding: 3px 10px; border-radius: 999px; cursor: pointer; font-family: 'Kanit', sans-serif;">
                 <i class="fa-regular fa-clock"></i> รอรับทราบ
               </button>`
          }
        </div>
      </div>
    `;
  };

  let sectionsHtml = '';
  const groupedTeachers = new Set();

  scheduleDaysList.forEach(rawDay => {
    const dayItem = normalizeDayItem(rawDay);
    const dayTeachers = dayItem.teachers.filter(t => allNames.includes(t));
    if (dayTeachers.length === 0) return;
    dayTeachers.forEach(t => groupedTeachers.add(t));

    const roomSummary = dayItem.entries.map(e => `${e.room} (${e.studentCount ?? '-'} คน)`).join(', ');

    sectionsHtml += `
      <div class="ft-section-box" style="padding: 14px;">
        <div style="font-size: 0.88rem; color: #d69e2e; font-weight: 500; margin-bottom: 10px; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 6px;">
          <span><i class="fa-regular fa-calendar"></i> ${escapeHtml(dayItem.dateLabel)}</span>
          <span style="color: var(--primary-color, #319795); font-weight: 400;">${escapeHtml(roomSummary || '-')}</span>
        </div>
        <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(235px, 1fr)); gap: 9px;">
          ${dayTeachers.map(renderTeacherCardHtml).join('')}
        </div>
      </div>
    `;
  });

  const extraTeachers = allNames.filter(t => !groupedTeachers.has(t));
  if (extraTeachers.length > 0) {
    sectionsHtml += `
      <div class="ft-section-box" style="padding: 14px;">
        <div style="font-size: 0.88rem; color: var(--text-heading); font-weight: 500; margin-bottom: 10px;">
          <i class="fa-solid fa-user-tie"></i> รายชื่ออาจารย์ในกำหนดการ (${extraTeachers.length} ท่าน)
        </div>
        <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(235px, 1fr)); gap: 9px;">
          ${extraTeachers.map(renderTeacherCardHtml).join('')}
        </div>
      </div>
    `;
  }

  container.innerHTML = sectionsHtml;
}

// -------------------------------------------------------------
// 8. Modal แก้ไข / เพิ่มกำหนดการแยกตามวัน
// -------------------------------------------------------------
function resetSubEntryInputsOnly() {
  selectedSubTeachers = [];
  const busInput = document.getElementById('subEntryBusInput');
  const roomInput = document.getElementById('subEntryRoomInput');
  const timeInput = document.getElementById('subEntryTimeInput');
  const stuInput = document.getElementById('subEntryStudentsInput');

  const lastEntry = currentDaySubEntries[currentDaySubEntries.length - 1];
  if (busInput) busInput.value = lastEntry ? lastEntry.busNo : "1";
  if (roomInput) roomInput.value = '';
  if (timeInput) timeInput.value = lastEntry ? lastEntry.time : '';
  if (stuInput) stuInput.value = '';
  renderDayFormTeachersChips();
}

function resetDayEditorFormMode() {
  editingDayIndex = null;
  currentDaySubEntries = [];
  selectedSubTeachers = [];

  const titleEl = document.getElementById('dayFormTitleText');
  const submitBtn = document.getElementById('addNewDayEntryBtn');
  const cancelEditBtn = document.getElementById('cancelEditDayModeBtn');
  const dateInput = document.getElementById('newDayDateInput');
  const calInput = document.getElementById('dayCalendarPickerInput');

  if (titleEl) titleEl.innerHTML = `<i class="fa-solid fa-plus-circle"></i> เพิ่มวันใหม่เข้าในกำหนดการ:`;
  if (submitBtn) {
    submitBtn.style.background = 'var(--primary-color, #319795)';
    submitBtn.innerHTML = `<i class="fa-solid fa-check"></i> บันทึกวันที่นี้เข้ารายการ`;
  }
  if (cancelEditBtn) cancelEditBtn.style.display = 'none';
  if (dateInput) dateInput.value = '';
  if (calInput) calInput.value = '';

  resetSubEntryInputsOnly();
  renderQuickRoomChips();
  renderSubEntriesPreviewInModal();
}

function startEditingDayEntry(idx) {
  if (blockIfImpersonating('แก้ไขรายการกำหนดการ')) return;
  const rawTarget = scheduleDaysList[idx];
  if (!rawTarget) return;

  const target = normalizeDayItem(rawTarget);
  editingDayIndex = idx;
  currentDaySubEntries = target.entries.filter(isValidSubEntry).map(e => ({ ...e, teachers: [...e.teachers] }));
  selectedSubTeachers = [];

  const titleEl = document.getElementById('dayFormTitleText');
  const submitBtn = document.getElementById('addNewDayEntryBtn');
  const cancelEditBtn = document.getElementById('cancelEditDayModeBtn');
  const dateInput = document.getElementById('newDayDateInput');

  if (titleEl) titleEl.innerHTML = `<i class="fa-solid fa-pen"></i> กำลังแก้ไขรายการวันที่ ${idx + 1}:`;
  if (submitBtn) {
    submitBtn.style.background = '#d69e2e';
    submitBtn.innerHTML = `<i class="fa-solid fa-check"></i> บันทึกการแก้ไขวันนี้`;
  }
  if (cancelEditBtn) cancelEditBtn.style.display = 'inline-flex';

  if (dateInput) {
    dateInput.value = target.dateLabel || '';
    dateInput.focus();
  }

  resetSubEntryInputsOnly();
  renderQuickRoomChips();
  renderSubEntriesPreviewInModal();
}

async function addSubRoomEntryIntoCurrentDay() {
  if (blockIfImpersonating('เพิ่มรายการกำหนดการ')) return;
  const busInput = document.getElementById('subEntryBusInput');
  const roomInput = document.getElementById('subEntryRoomInput');
  const timeInput = document.getElementById('subEntryTimeInput');
  const stuInput = document.getElementById('subEntryStudentsInput');

  const busVal = busInput ? busInput.value.trim() : "";
  const roomVal = roomInput ? roomInput.value.trim() : "";
  const timeVal = timeInput ? timeInput.value.trim() : "";
  const stuRaw = stuInput ? stuInput.value.trim() : "";
  const stuVal = stuRaw !== "" ? parseInt(stuRaw, 10) : null;

  const entryTeachers = [...new Set(selectedSubTeachers)];

  if (!roomVal && stuVal === null && entryTeachers.length === 0) {
    await showFtPopup({
      title: 'ข้อมูลไม่ครบถ้วน',
      message: 'กรุณากรอกข้อมูลห้อง จำนวน นศ. หรือเลือกครูที่ดูแลก่อนกดเพิ่มรายการย่อยครับ',
      type: 'warning'
    });
    return;
  }

  if (roomVal) {
    customRoomsPool = [...new Set([...customRoomsPool, roomVal])];
    renderQuickRoomChips();
  }

  const candidateEntry = {
    busNo: busVal || "1",
    room: roomVal || "-",
    time: timeVal,
    studentCount: stuVal,
    teachers: entryTeachers
  };

  if (isValidSubEntry(candidateEntry)) {
    currentDaySubEntries.push(candidateEntry);
  }

  resetSubEntryInputsOnly();
  renderSubEntriesPreviewInModal();
}

function renderExistingDaysInModal() {
  const listEl = document.getElementById('existingDaysEditorList');
  if (!listEl) return;

  if (!scheduleDaysList || scheduleDaysList.length === 0) {
    listEl.innerHTML = `<div style="text-align: center; color: var(--text-muted); font-size: 0.84rem; padding: 10px;">ยังไม่มีรายการวันในกำหนดการ</div>`;
    return;
  }

  listEl.innerHTML = scheduleDaysList.map((rawDay, idx) => {
    const d = normalizeDayItem(rawDay);
    const subLines = d.entries.map(e =>
      `<div style="font-size: 0.78rem; color: var(--text-main); margin-top: 2px;">• รถคันที่ <span style="color: #d69e2e;">${escapeHtml(e.busNo || '-')}</span> ${e.time ? `| เวลา ${escapeHtml(e.time)}` : ''} | ห้อง <span style="color: var(--primary-color, #319795);">${escapeHtml(e.room)}</span> | นศ. <span style="color: #9f7aea;">${e.studentCount ?? '-'}</span> คน | ครู: <span style="color: #38a169;">${escapeHtml(e.teachers.join(' + ') || '-')}</span></div>`
    ).join('');

    return `
      <div style="background: ${editingDayIndex === idx ? 'rgba(214, 158, 46, 0.16)' : 'var(--card-sub-bg)'}; border: 1px solid ${editingDayIndex === idx ? 'rgba(214, 158, 46, 0.6)' : 'var(--border-color)'}; border-radius: 10px; padding: 10px 12px; display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
        <div style="flex: 1;">
          <div style="font-size: 0.92rem; color: #d69e2e; font-weight: 500;">
            ${idx + 1}. ${escapeHtml(d.dateLabel)}
          </div>
          ${subLines || '<div style="font-size: 0.78rem; color: var(--text-muted);">-</div>'}
        </div>
        <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
          <button type="button" data-edit-day-idx="${idx}" title="แก้ไขวันนี้" class="btn btn-outline" style="padding: 4px 9px; font-size: 0.78rem; color: var(--primary-color);">
            <i class="fa-solid fa-pen"></i> แก้ไข
          </button>
          <button type="button" data-delete-day-idx="${idx}" title="ลบวันนี้" class="btn btn-danger" style="padding: 4px 9px; font-size: 0.8rem;">
            <i class="fa-solid fa-trash"></i>
          </button>
        </div>
      </div>
    `;
  }).join('');
}

function openAdminDateRoomModal() {
  if (blockIfImpersonating('เพิ่มหรือแก้ไขกำหนดการ')) return;
  if (!canManageFieldtrip()) return;

  const modal = document.getElementById('adminDateRoomModal');
  if (!modal) return;

  resetDayEditorFormMode();
  renderExistingDaysInModal();
  renderQuickRoomChips();
  renderDayFormTeachersChips();

  modal.style.display = 'flex';
  modal.classList.add('active');
}

function closeAdminDateRoomModal() {
  resetDayEditorFormMode();
  const modal = document.getElementById('adminDateRoomModal');
  if (modal) {
    modal.style.display = 'none';
    modal.classList.remove('active');
  }
}

async function saveDayEntryFromForm() {
  if (blockIfImpersonating('บันทึกข้อมูลกำหนดการ')) return;
  if (!canManageFieldtrip()) return;

  const dateInput = document.getElementById('newDayDateInput');
  const calInput = document.getElementById('dayCalendarPickerInput');

  const busInput = document.getElementById('subEntryBusInput');
  const roomInput = document.getElementById('subEntryRoomInput');
  const timeInput = document.getElementById('subEntryTimeInput');
  const stuInput = document.getElementById('subEntryStudentsInput');

  const pendingBus = busInput ? busInput.value.trim() : "";
  const pendingRoom = roomInput ? roomInput.value.trim() : "";
  const pendingTime = timeInput ? timeInput.value.trim() : "";
  const pendingStuRaw = stuInput ? stuInput.value.trim() : "";
  const pendingStu = pendingStuRaw !== "" ? parseInt(pendingStuRaw, 10) : null;
  const pendingTeachers = [...new Set(selectedSubTeachers)];

  const pendingCandidate = {
    busNo: pendingBus || "1",
    room: pendingRoom || "-",
    time: pendingTime,
    studentCount: pendingStu,
    teachers: pendingTeachers
  };

  if (isValidSubEntry(pendingCandidate)) {
    currentDaySubEntries.push(pendingCandidate);
  }

  const validEntries = currentDaySubEntries.filter(isValidSubEntry);

  const dateLabel = dateInput ? dateInput.value.trim() : "";
  const pickedIsoDate = calInput && calInput.value ? calInput.value.trim() : "";

  if (!dateLabel) {
    await showFtPopup({
      title: 'ยังไม่ได้ระบุวันที่',
      message: 'กรุณาเลือกวัน/เดือน/ปีจากปฏิทิน หรือพิมพ์วันที่ก่อนครับ',
      type: 'warning'
    });
    return;
  }

  if (validEntries.length === 0) {
    await showFtPopup({
      title: 'ข้อมูลไม่ครบถ้วน',
      message: 'กรุณาเพิ่มรายการห้อง / ครูผู้ดูแล อย่างน้อย 1 รายการก่อนกดบันทึกวันครับ',
      type: 'warning'
    });
    return;
  }

  const allDayTeachers = [...new Set(validEntries.flatMap(e => e.teachers || []))];

  const entryPayload = {
    dateLabel: dateLabel,
    ...(pickedIsoDate ? { isoDate: pickedIsoDate } : {}),
    entries: validEntries,
    teachers: allDayTeachers
  };

  let updatedDays = [...scheduleDaysList];
  if (editingDayIndex !== null && updatedDays[editingDayIndex]) {
    updatedDays[editingDayIndex] = entryPayload;
  } else {
    updatedDays.push(entryPayload);
  }

  const updatedRoster = extractRosterFromScheduleDays(updatedDays);
  const updatedPool = [...new Set([...customPoolTeachersList, ...allDayTeachers])];
  const updatedRoomsPool = [...new Set([...customRoomsPool, ...validEntries.map(e => e.room).filter(r => r && r !== '-')])];

  syncScheduleDaysToCalendarStorage(updatedDays);

  try {
    await setDoc(doc(db, "settings", "fieldtrip_schedule"), {
      scheduleDays: updatedDays,
      teachersRoster: updatedRoster,
      customTeachersPool: updatedPool,
      customRoomsPool: updatedRoomsPool,
      updatedAt: serverTimestamp()
    }, { merge: true });

    resetDayEditorFormMode();
  } catch (err) {
    console.error("Save day entry error:", err);
    await showFtPopup({
      title: 'เกิดข้อผิดพลาด',
      message: 'เกิดข้อผิดพลาดในการบันทึกข้อมูลวัน: ' + err.message,
      type: 'danger'
    });
  }
}

async function deleteDayEntryByIndex(idx) {
  if (blockIfImpersonating('ลบรายการกำหนดการ')) return;
  if (!canManageFieldtrip()) return;
  const target = scheduleDaysList[idx];
  if (!target) return;

  const confirmed = await showFtPopup({
    title: 'ยืนยันการลบกำหนดการ',
    message: `ต้องการลบกำหนดการวันที่ "${target.dateLabel}" ออกหรือไม่?`,
    type: 'danger',
    isConfirm: true,
    confirmText: 'ลบกำหนดการ',
    cancelText: 'ยกเลิก'
  });
  if (!confirmed) return;

  const updatedDays = scheduleDaysList.filter((_, i) => i !== idx);
  const updatedRoster = extractRosterFromScheduleDays(updatedDays);

  if (editingDayIndex === idx) {
    resetDayEditorFormMode();
  }

  syncScheduleDaysToCalendarStorage(updatedDays);

  try {
    await setDoc(doc(db, "settings", "fieldtrip_schedule"), {
      scheduleDays: updatedDays,
      teachersRoster: updatedRoster,
      updatedAt: serverTimestamp()
    }, { merge: true });
  } catch (err) {
    await showFtPopup({
      title: 'เกิดข้อผิดพลาด',
      message: 'เกิดข้อผิดพลาดในการลบรายการวัน: ' + err.message,
      type: 'danger'
    });
  }
}

// -------------------------------------------------------------
// 9. การกดยืนยันรับทราบ
// -------------------------------------------------------------
async function handleTeacherClickAckButton() {
  if (blockIfImpersonating('กดยืนยันรับทราบกำหนดการ')) return;
  if (!canAckFieldtrip()) {
    await showFtPopup({
      title: 'ไม่มีสิทธิ์เข้าถึง',
      message: 'บัญชีของคุณไม่ได้รับสิทธิ์กดยืนยันรับทราบกำหนดการ',
      type: 'warning'
    });
    return;
  }

  const isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
  const myFormatted = (isInspectorLoggedIn && currentUserName && currentUserName !== 'ผู้เยี่ยมชม')
    ? formatToAjarnFirstName(currentUserName)
    : "";

  if (!myFormatted || !teachersRoster.includes(myFormatted)) {
    await showFtPopup({
      title: 'ไม่มีรายชื่อในกำหนดการ',
      message: 'เฉพาะอาจารย์ที่มีรายชื่อในกำหนดการครั้งนี้เท่านั้นที่สามารถกดรับทราบได้ครับ',
      type: 'warning'
    });
    return;
  }

  if (teacherAckMap[myFormatted]?.acknowledged) {
    await showFtPopup({
      title: 'รับทราบแล้ว',
      message: `ท่าน (${myFormatted}) ได้กดรับทราบกำหนดการเรียบร้อยแล้วครับ`,
      type: 'success'
    });
    return;
  }

  const confirmed = await showFtPopup({
    title: 'ยืนยันการรับทราบ',
    message: `ยืนยันรับทราบกำหนดการในชื่อ "${myFormatted}" ใช่หรือไม่?`,
    type: 'info',
    isConfirm: true,
    confirmText: 'ยืนยันรับทราบ',
    cancelText: 'ยกเลิก'
  });

  if (confirmed) {
    await markTeacherAsAcknowledged(myFormatted);
  }
}

async function markTeacherAsAcknowledged(teacherName) {
  if (blockIfImpersonating('กดยืนยันรับทราบกำหนดการ')) return;
  const formattedName = formatToAjarnFirstName(teacherName);
  if (!teachersRoster.includes(formattedName)) return;

  const now = new Date();
  const timeText = `${now.toLocaleDateString('th-TH', { day: '2-digit', month: 'short' })} ${now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.`;

  const updatedAcks = {
    ...teacherAckMap,
    [formattedName]: {
      acknowledged: true,
      timeText: timeText,
      byAccount: currentUserName || formattedName
    }
  };

  await setDoc(doc(db, "settings", "fieldtrip_acks"), {
    acks: updatedAcks,
    updatedAt: serverTimestamp()
  }, { merge: true });

  await showFtPopup({
    title: 'บันทึกสำเร็จ',
    message: `บันทึกการรับทราบของ "${formattedName}" เรียบร้อยแล้ว!`,
    type: 'success'
  });
}

// -------------------------------------------------------------
// 10. อัปเดตสถานะปุ่มโปรไฟล์ / เข้าสู่ระบบ / ออกจากระบบ
// -------------------------------------------------------------
function setGuestLocalStorage() {
  localStorage.setItem('isInspectorLoggedIn', 'false');
  localStorage.setItem('userRole', 'guest');
  localStorage.setItem('isApproved', 'false');
  localStorage.removeItem('userPermissions');
  localStorage.removeItem('allowedServices');
}

function updateAuthStatusUI() {
  renderImpersonationBanner();

  const isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true' || isImpersonationActive();
  const fullName = localStorage.getItem('inspectorName') || localStorage.getItem('username') || 'ผู้ตรวจสอบ';
  const userRole = localStorage.getItem('userRole') || 'guest';
  const loginTriggerBtn = document.getElementById('loginTriggerBtn');
  const roleBadge = document.getElementById('roleBadgeHeader');

  currentUserRole = isInspectorLoggedIn ? userRole : 'guest';
  currentUserName = isInspectorLoggedIn ? fullName : '';
  isUserApprovedState = localStorage.getItem('isApproved') === 'true' || isAdminUser();
  currentUserPermissions = parseStoredJson('userPermissions', {});
  currentAllowedServices = parseStoredJson('allowedServices', null);

  if (isInspectorLoggedIn && !isImpersonationActive() && !enforceServiceStep1Access()) {
    return;
  }

  if (loginTriggerBtn) {
    if (isInspectorLoggedIn) {
      loginTriggerBtn.classList.add('logged-in');
      loginTriggerBtn.title = isImpersonationActive() ? 'โหมดดูอย่างเดียว' : 'คลิกเพื่อออกจากระบบ';
      loginTriggerBtn.innerHTML = `<i class="fa-solid fa-right-from-bracket"></i> <span id="userStatusText">${escapeHtml(fullName)} (ออกจากระบบ)</span>`;
    } else {
      loginTriggerBtn.classList.remove('logged-in');
      loginTriggerBtn.title = 'เข้าสู่ระบบ';
      loginTriggerBtn.innerHTML = `<i class="fa-solid fa-user-check"></i> <span id="userStatusText">เข้าสู่ระบบ</span>`;
    }
  }

  const canManage = canManageFieldtrip();
  const canViewBoard = canViewFieldtripBoard();

  if (roleBadge) {
    if (isAdminUser()) {
      roleBadge.textContent = 'ผู้ดูแลระบบ (Admin)';
    } else if (canManage) {
      roleBadge.textContent = 'ผู้ได้รับสิทธิ์จัดการกำหนดการ';
    } else if (canViewBoard) {
      roleBadge.textContent = 'ผู้ตรวจดูสถานะรับทราบ';
    } else if (isInspectorLoggedIn) {
      roleBadge.textContent = 'สมาชิก';
    } else {
      roleBadge.textContent = 'ผู้เยี่ยมชม';
    }
  }

  if (canManage || canViewBoard) {
    document.body.classList.add('is-admin');
  } else {
    document.body.classList.remove('is-admin');
  }

  renderDocumentView();
  renderTeacherAckBoard();
}

// -------------------------------------------------------------
// 11. Real-time Firestore Listener & Event Binding
// -------------------------------------------------------------
function listenToRealtimeData() {
  onSnapshot(collection(db, "services"), (snap) => {
    const matchedIds = [];
    snap.forEach(d => {
      const data = d.data();
      const searchStr = `${d.id} ${data.title || ''} ${data.url || ''}`.toLowerCase();
      if (['fieldtrip', 'trip', 'ทัศนศึกษา', 'กิจกรรมพัฒนาผู้เรียน'].some(kw => searchStr.includes(kw))) {
        matchedIds.push(d.id);
      }
    });
    fieldtripServiceIds = matchedIds;
    updateAuthStatusUI();
  }, () => {});

  onSnapshot(doc(db, "settings", "fieldtrip_schedule"), (docSnap) => {
    if (docSnap.exists()) {
      const data = docSnap.data();
      savedPageImages = data.pageImages || [];
      savedDocDownloadUrl = data.docDownloadUrl || "";
      savedFileName = data.fileName || "";
      scheduleDaysList = data.scheduleDays || [];

      const rawRoster = [...new Set((data.teachersRoster || []).map(formatToAjarnFirstName).filter(t => t && !isSpecialRoleTitle(t)))];
      if (scheduleDaysList.length > 0) {
        const syncedRoster = extractRosterFromScheduleDays(scheduleDaysList);
        teachersRoster = syncedRoster;

        const hasStaleNames = rawRoster.length !== syncedRoster.length || rawRoster.some(n => !syncedRoster.includes(n));
        if (hasStaleNames && canManageFieldtrip() && !isImpersonationActive()) {
          setDoc(doc(db, "settings", "fieldtrip_schedule"), {
            teachersRoster: syncedRoster
          }, { merge: true }).catch(() => {});
        }
      } else {
        teachersRoster = rawRoster;
      }

      customPoolTeachersList = [...new Set((data.customTeachersPool || []).map(formatToAjarnFirstName).filter(Boolean))];
      customRoomsPool = [...new Set((data.customRoomsPool || []).map(s => s.trim()).filter(Boolean))];
    } else {
      savedPageImages = [];
      savedDocDownloadUrl = "";
      savedFileName = "";
      scheduleDaysList = [];
      teachersRoster = [];
      customPoolTeachersList = [];
      customRoomsPool = [];
    }

    syncScheduleDaysToCalendarStorage(scheduleDaysList);

    renderDocumentView();
    renderTeacherAckBoard();
    renderQuickRoomChips();
    renderDayFormTeachersChips();
    renderExistingDaysInModal();
  });

  onSnapshot(doc(db, "settings", "fieldtrip_acks"), (docSnap) => {
    teacherAckMap = docSnap.exists() ? (docSnap.data().acks || {}) : {};
    updateMemberAckButtonState();
    renderTeacherAckBoard();
    renderScheduleDaysCards();
  });
}

document.addEventListener('DOMContentLoaded', () => {
  if (SCHOOL_INFO?.name) {
    const schoolNameDisplay = document.getElementById('schoolNameDisplay');
    if (schoolNameDisplay) {
      schoolNameDisplay.textContent = SCHOOL_INFO.name;
    }
  }

  updateAuthStatusUI();
  loadSystemTeachersFromDB();
  listenToRealtimeData();

  onAuthStateChanged(auth, async (user) => {
    // รอให้ Firebase Auth โหลดสถานะจาก IndexedDB เสร็จก่อน เพื่อไม่ให้เด้งหลุดตอนเปิดพรีวิวในแท็บใหม่
    if (!isAuthReadyChecked && typeof auth.authStateReady === 'function') {
      isAuthReadyChecked = true;
      try {
        await auth.authStateReady();
        user = auth.currentUser || user;
      } catch (e) {
        console.warn("authStateReady warning:", e);
      }
    }

    if (authGraceTimer) {
      clearTimeout(authGraceTimer);
      authGraceTimer = null;
    }

    if (unsubscribeUserDoc) {
      unsubscribeUserDoc();
      unsubscribeUserDoc = null;
    }

    if (user || isImpersonationActive()) {
      const impersonating = isImpersonationActive();
      const targetDocUid = impersonating ? localStorage.getItem('impersonatedUserId') : user?.uid;
      if (!targetDocUid) {
        updateAuthStatusUI();
        return;
      }

      const userDocRef = doc(db, "users", targetDocUid);

      unsubscribeUserDoc = onSnapshot(userDocRef, async (docSnap) => {
        if (!docSnap.exists()) {
          if (!impersonating) {
            setGuestLocalStorage();
          }
          updateAuthStatusUI();
          return;
        }

        const userData = docSnap.data();

        if (!impersonating && userData.isSuspended === true) {
          if (isHandlingSuspension) return;
          isHandlingSuspension = true;
          const reason = userData.suspendReason || 'บัญชีของคุณถูกระงับการใช้งานชั่วคราวโดยผู้ดูแลระบบ';
          await showFtPopup({
            title: 'บัญชีถูกระงับการใช้งาน',
            message: `บัญชีของคุณถูกระงับการใช้งานชั่วคราว\nเหตุผล: ${reason}`,
            type: 'danger'
          });
          try { await signOut(auth); } catch (_) {}
          setGuestLocalStorage();
          localStorage.removeItem('inspectorName');
          window.location.href = 'login.html';
          return;
        }

        const isApprovedBool = userData.isApproved === true || userData.role === 'admin';

        localStorage.setItem('isInspectorLoggedIn', 'true');
        localStorage.setItem('inspectorName', userData.name || 'ผู้ตรวจสอบ');
        localStorage.setItem('userRole', userData.role || 'inspector');
        localStorage.setItem('isApproved', isApprovedBool ? 'true' : 'false');

        if (userData.permissions && typeof userData.permissions === 'object') {
          localStorage.setItem('userPermissions', JSON.stringify(userData.permissions));
        } else {
          localStorage.removeItem('userPermissions');
        }

        if (Array.isArray(userData.allowedServices)) {
          localStorage.setItem('allowedServices', JSON.stringify(userData.allowedServices));
        } else {
          localStorage.removeItem('allowedServices');
        }

        updateAuthStatusUI();
        await loadSystemTeachersFromDB();
      });
    } else {
      // ให้เวลารอซิงก์สถานะสั้นๆ หากใน localStorage ยังระบุว่าล็อกอินอยู่
      if (localStorage.getItem('isInspectorLoggedIn') === 'true') {
        authGraceTimer = setTimeout(() => {
          if (!auth.currentUser && !isImpersonationActive()) {
            localStorage.removeItem('inspectorName');
            localStorage.removeItem('username');
            localStorage.removeItem('assignedRooms');
            localStorage.removeItem('isImpersonating');
            sessionStorage.removeItem('isImpersonating');
            localStorage.removeItem('impersonatedUserId');
            localStorage.removeItem('adminBackupSession');
            setGuestLocalStorage();
            updateAuthStatusUI();
          }
        }, 3000);
      } else {
        setGuestLocalStorage();
        updateAuthStatusUI();
      }
    }
  });

  const loginTriggerBtn = document.getElementById('loginTriggerBtn');
  if (loginTriggerBtn) {
    loginTriggerBtn.addEventListener('click', async (e) => {
      if (isImpersonationActive()) {
        e.preventDefault();
        blockIfImpersonating('ออกจากระบบ');
        return;
      }

      const isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
      if (isInspectorLoggedIn) {
        e.preventDefault();
        const confirmed = await showFtPopup({
          title: 'ออกจากระบบ',
          message: 'คุณต้องการออกจากระบบหรือไม่?',
          type: 'warning',
          isConfirm: true,
          confirmText: 'ออกจากระบบ',
          cancelText: 'ยกเลิก'
        });
        if (confirmed) {
          setGuestLocalStorage();
          localStorage.removeItem('inspectorName');
          localStorage.removeItem('username');
          localStorage.removeItem('assignedRooms');
          localStorage.removeItem('isImpersonating');
          sessionStorage.removeItem('isImpersonating');
          localStorage.removeItem('impersonatedUserId');
          localStorage.removeItem('adminBackupSession');

          try {
            await signOut(auth);
          } catch (err) {}

          window.location.href = '../index.html';
        }
      }
    });
  }

  const directInput = document.getElementById('directUploadPdfInput');
  const adminUploadLabelBtn = document.getElementById('adminUploadLabelBtn');
  const adminDropZone = document.getElementById('adminEmptyDropZone');
  const triggerChooseBtn = document.getElementById('triggerChooseFileBtn');

  if (directInput) {
    directInput.addEventListener('click', (e) => {
      if (blockIfImpersonating('อัปโหลดไฟล์เอกสารกำหนดการ')) {
        e.preventDefault();
      }
    });
    directInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        handleUploadFile(e.target.files[0]);
      }
    });
  }
  if (adminUploadLabelBtn) {
    adminUploadLabelBtn.addEventListener('click', (e) => {
      if (blockIfImpersonating('อัปโหลดไฟล์เอกสารกำหนดการ')) {
        e.preventDefault();
      }
    });
  }
  if (adminDropZone && directInput) {
    adminDropZone.onclick = () => {
      if (blockIfImpersonating('อัปโหลดไฟล์เอกสารกำหนดการ')) return;
      if (canManageFieldtrip()) directInput.click();
    };
  }
  if (triggerChooseBtn && directInput) {
    triggerChooseBtn.onclick = (e) => {
      e.stopPropagation();
      if (blockIfImpersonating('อัปโหลดไฟล์เอกสารกำหนดการ')) return;
      if (canManageFieldtrip()) directInput.click();
    };
  }

  const openDateRoomBtn = document.getElementById('openEditDateRoomModalBtn');
  const closeDateRoomX = document.getElementById('closeDateRoomModalX');
  const cancelDateRoomBtn = document.getElementById('cancelDateRoomModalBtn');
  const addNewDayBtn = document.getElementById('addNewDayEntryBtn');
  const cancelEditModeBtn = document.getElementById('cancelEditDayModeBtn');
  const calPickerInput = document.getElementById('dayCalendarPickerInput');
  const dateTextInput = document.getElementById('newDayDateInput');

  const quickRoomChips = document.getElementById('quickRoomSelectChips');
  const subEntryRoomInput = document.getElementById('subEntryRoomInput');
  const addSubRoomEntryBtn = document.getElementById('addSubRoomEntryBtn');
  const daySubEntriesPreviewList = document.getElementById('daySubEntriesPreviewList');

  const existingDaysListEl = document.getElementById('existingDaysEditorList');
  const dayFormTeachersChips = document.getElementById('dayFormSystemTeachersChips');

  if (openDateRoomBtn) openDateRoomBtn.onclick = openAdminDateRoomModal;
  if (closeDateRoomX) closeDateRoomX.onclick = closeAdminDateRoomModal;
  if (cancelDateRoomBtn) cancelDateRoomBtn.onclick = closeAdminDateRoomModal;
  if (addNewDayBtn) addNewDayBtn.onclick = saveDayEntryFromForm;
  if (cancelEditModeBtn) {
    cancelEditModeBtn.onclick = () => {
      resetDayEditorFormMode();
      renderExistingDaysInModal();
    };
  }

  if (calPickerInput && dateTextInput) {
    calPickerInput.addEventListener('change', (e) => {
      if (e.target.value) {
        dateTextInput.value = formatIsoDateToThaiFull(e.target.value);
      }
    });
  }

  if (quickRoomChips && subEntryRoomInput) {
    quickRoomChips.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-pick-room-chip]');
      if (!btn) return;
      subEntryRoomInput.value = btn.getAttribute('data-pick-room-chip');
    });
  }

  if (addSubRoomEntryBtn) {
    addSubRoomEntryBtn.onclick = addSubRoomEntryIntoCurrentDay;
  }
  if (daySubEntriesPreviewList) {
    daySubEntriesPreviewList.addEventListener('click', (e) => {
      const delSubBtn = e.target.closest('button[data-remove-sub-entry]');
      if (!delSubBtn) return;
      const idx = parseInt(delSubBtn.getAttribute('data-remove-sub-entry'), 10);
      if (!isNaN(idx)) {
        currentDaySubEntries.splice(idx, 1);
        renderSubEntriesPreviewInModal();
      }
    });
  }

  if (dayFormTeachersChips) {
    dayFormTeachersChips.addEventListener('click', (e) => {
      const pickBtn = e.target.closest('button[data-day-pick-teacher]');
      if (!pickBtn) return;
      const pickedName = pickBtn.getAttribute('data-day-pick-teacher');
      if (selectedSubTeachers.includes(pickedName)) {
        selectedSubTeachers = selectedSubTeachers.filter(n => n !== pickedName);
      } else {
        selectedSubTeachers = [...new Set([...selectedSubTeachers, pickedName])];
      }
      renderDayFormTeachersChips();
    });
  }

  if (existingDaysListEl) {
    existingDaysListEl.addEventListener('click', async (e) => {
      const editBtn = e.target.closest('button[data-edit-day-idx]');
      if (editBtn) {
        const idx = parseInt(editBtn.getAttribute('data-edit-day-idx'), 10);
        if (!isNaN(idx)) {
          startEditingDayEntry(idx);
          renderExistingDaysInModal();
        }
        return;
      }

      const delBtn = e.target.closest('button[data-delete-day-idx]');
      if (delBtn) {
        const idx = parseInt(delBtn.getAttribute('data-delete-day-idx'), 10);
        if (!isNaN(idx)) {
          await deleteDayEntryByIndex(idx);
        }
      }
    });
  }

  const openAckBtn = document.getElementById('openAckPromptBtn');
  if (openAckBtn) openAckBtn.onclick = handleTeacherClickAckButton;

  const statusList = document.getElementById('teacherAckStatusList');
  if (statusList) {
    statusList.addEventListener('click', async (e) => {
      const quickAckBtn = e.target.closest('button[data-quick-ack]');
      if (quickAckBtn && (canManageFieldtrip() || canViewFieldtripBoard())) {
        if (blockIfImpersonating('กดยืนยันรับทราบแทนอาจารย์')) return;
        const tName = quickAckBtn.getAttribute('data-quick-ack');
        const confirmed = await showFtPopup({
          title: 'ยืนยันการรับทราบแทน',
          message: `ยืนยันรับทราบกำหนดการในชื่อ "${tName}" ใช่หรือไม่?`,
          type: 'info',
          isConfirm: true,
          confirmText: 'ยืนยันรับทราบ',
          cancelText: 'ยกเลิก'
        });
        if (confirmed) {
          await markTeacherAsAcknowledged(tName);
        }
      }
    });
  }

  const adminModal = document.getElementById('adminTripModal');
  const openModalBtn = document.getElementById('openAdminTripModalBtn');
  const closeModalBtn = document.getElementById('closeAdminTripModal');
  const closeModalFooterBtn = document.getElementById('closeAdminTripModalBtn');

  if (openModalBtn && adminModal) {
    openModalBtn.onclick = () => {
      adminModal.style.display = 'flex';
      adminModal.classList.add('active');
    };
  }

  const closeAdminModalFunc = () => {
    if (adminModal) {
      adminModal.style.display = 'none';
      adminModal.classList.remove('active');
    }
  };

  if (closeModalBtn) closeModalBtn.onclick = closeAdminModalFunc;
  if (closeModalFooterBtn) closeModalFooterBtn.onclick = closeAdminModalFunc;

  const adminTriggerUploadBtn = document.getElementById('adminTriggerUploadBtn');
  if (adminTriggerUploadBtn && directInput) {
    adminTriggerUploadBtn.onclick = () => {
      if (blockIfImpersonating('อัปโหลดไฟล์เอกสารกำหนดการ')) return;
      if (!canManageFieldtrip()) return;
      closeAdminModalFunc();
      directInput.click();
    };
  }

  const adminOpenDateRoomFromMenuBtn = document.getElementById('adminOpenDateRoomFromMenuBtn');
  if (adminOpenDateRoomFromMenuBtn) {
    adminOpenDateRoomFromMenuBtn.onclick = () => {
      if (blockIfImpersonating('เพิ่มหรือแก้ไขกำหนดการ')) return;
      if (!canManageFieldtrip()) return;
      closeAdminModalFunc();
      openAdminDateRoomModal();
    };
  }

  const clearFileBtn = document.getElementById('clearSavedFileBtn');
  if (clearFileBtn) {
    clearFileBtn.onclick = async () => {
      if (blockIfImpersonating('ล้างไฟล์เอกสารกำหนดการ')) return;
      if (!canManageFieldtrip()) return;
      const confirmed = await showFtPopup({
        title: 'ยืนยันการล้างไฟล์เอกสาร',
        message: 'ต้องการล้างไฟล์เอกสารออกจากหน้าเว็บหรือไม่?\n(ข้อมูลกำหนดการและรายชื่ออาจารย์ที่กรอกไว้จะยังคงอยู่)',
        type: 'danger',
        isConfirm: true,
        confirmText: 'ล้างไฟล์เอกสาร',
        cancelText: 'ยกเลิก'
      });
      if (confirmed) {
        try {
          await setDoc(doc(db, "settings", "fieldtrip_schedule"), {
            pageImages: [],
            docDownloadUrl: "",
            fileName: "",
            updatedAt: serverTimestamp()
          }, { merge: true });
          await showFtPopup({
            title: 'ล้างไฟล์สำเร็จ',
            message: 'ล้างไฟล์เอกสารเรียบร้อยแล้ว',
            type: 'success'
          });
          closeAdminModalFunc();
        } catch (e) {
          await showFtPopup({
            title: 'เกิดข้อผิดพลาด',
            message: 'เกิดข้อผิดพลาดในการล้างไฟล์: ' + e.message,
            type: 'danger'
          });
        }
      }
    };
  }

  const resetAckBtn = document.getElementById('resetTeacherAckBtn');
  if (resetAckBtn) {
    resetAckBtn.onclick = async () => {
      if (blockIfImpersonating('รีเซ็ตสถานะการรับทราบ')) return;
      if (!canManageFieldtrip()) return;
      const confirmed = await showFtPopup({
        title: 'ยืนยันการรีเซ็ตสถานะ',
        message: 'ต้องการรีเซ็ตสถานะ "รับทราบแล้ว" ของอาจารย์ทั้งหมดกลับเป็น "รอรับทราบ" หรือไม่?',
        type: 'warning',
        isConfirm: true,
        confirmText: 'รีเซ็ตทั้งหมด',
        cancelText: 'ยกเลิก'
      });
      if (confirmed) {
        try {
          await setDoc(doc(db, "settings", "fieldtrip_acks"), { acks: {} });
          await showFtPopup({
            title: 'รีเซ็ตสำเร็จ',
            message: 'รีเซ็ตสถานะการรับทราบเรียบร้อย!',
            type: 'success'
          });
        } catch (e) {
          await showFtPopup({
            title: 'เกิดข้อผิดพลาด',
            message: 'เกิดข้อผิดพลาดในการรีเซ็ต: ' + e.message,
            type: 'danger'
          });
        }
      }
    };
  }

  const exportBtn = document.getElementById('exportExcelBtn');
  if (exportBtn) {
    exportBtn.onclick = () => {
      if (!canManageFieldtrip() && !canViewFieldtripBoard()) return;
      let csvContent = `\uFEFFวัน/เดือน/ปี,รถคันที่,เวลา,ห้อง,จำนวน นศ.,ครูที่ดูแล,สถานะการรับทราบ,วันเวลาที่กดรับทราบ\n`;

      if (scheduleDaysList.length > 0) {
        scheduleDaysList.forEach(rawDay => {
          const dayItem = normalizeDayItem(rawDay);
          if (dayItem.entries.length > 0) {
            dayItem.entries.forEach(ent => {
              ent.teachers.forEach(tName => {
                const rec = teacherAckMap[tName];
                const statusTxt = isSpecialRoleTitle(tName) ? 'ผู้บริหาร' : (rec?.acknowledged ? 'รับทราบแล้ว' : 'รอรับทราบ');
                csvContent += `"${dayItem.dateLabel}","${ent.busNo || '-'}","${ent.time || '-'}","${ent.room}","${ent.studentCount ?? '-'}","${tName}","${statusTxt}","${rec?.timeText || '-'}"\n`;
              });
            });
          } else {
            dayItem.teachers.forEach(tName => {
              const rec = teacherAckMap[tName];
              csvContent += `"${dayItem.dateLabel}","-","-","-","-","${tName}","${rec?.acknowledged ? 'รับทราบแล้ว' : 'รอรับทราบ'}","${rec?.timeText || '-'}"\n`;
            });
          }
        });
      } else {
        [...new Set(teachersRoster)].forEach(tName => {
          const rec = teacherAckMap[tName];
          csvContent += `"-","-","-","-","-","${tName}","${rec?.acknowledged ? 'รับทราบแล้ว' : 'รอรับทราบ'}","${rec?.timeText || '-'}"\n`;
        });
      }

      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `รายชื่อรับทราบกำหนดการแยกตามวัน.csv`;
      link.click();
    };
  }
});