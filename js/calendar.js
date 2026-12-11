// 📌 ดึงการเชื่อมต่อ Firebase เฉพาะของโรงเรียนประจำโดเมนนี้จาก firebase-config.js
import * as fbConfig from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { doc, getDoc, getDocs, collection, onSnapshot, query, orderBy } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const { auth, db } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || null;

let currentDate = new Date();
let selectedDateStr = formatDateKey(new Date());
let unsubscribeTripListener = null;
let unsubscribeReportsListener = null;
let unsubscribeTemplateListener = null;
let unsubscribeTasksListener = null;
let unsubscribeInternLogsListener = null;
let unsubscribeInternLeavesListener = null;
let unsubscribeInternSettingsListener = null;
let unsubscribeInternProfilesListener = null;
let unsubscribeInternLocationsListener = null;
let unsubscribeHolidaysListener = null;

const monthNamesTH = [
  "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
  "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
];
const dayKeysList = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const titlePrefixes = ["นาย", "นางสาว", "น.ส.", "นาง", "ดร.", "ผศ.", "รศ.", "ศ.", "อาจารย์", "อ."];

let liveTripEvents = [];
let liveInspectionReports = {};
let liveRoomTemplate = {};
let liveAssignedTasks = [];
let liveInternCheckinLogs = [];
let liveInternLeaveRequests = [];
let liveInternCheckinSettings = {};
let liveInternProfiles = [];
let liveInternProfilesLoaded = false;
let liveInternLocationsMap = {};
let livePublicHolidays = [];
let allCombinedEvents = [];

// -------------------------------------------------------------
// Custom Dialog Helpers (ใช้ป็อปอัพแทน alert / confirm)
// -------------------------------------------------------------
function showCalPopup(options) {
  if (typeof window.showCalendarDialog === 'function') {
    return window.showCalendarDialog(options);
  }
  if (options?.isConfirm) {
    return Promise.resolve(window.confirm(`${options.title || ''}\n${options.message || ''}`));
  }
  window.alert(`${options.title || ''}\n${options.message || ''}`);
  return Promise.resolve(true);
}

// -------------------------------------------------------------
// Impersonation Mode Helpers (โหมดเข้าดูในฐานะผู้ใช้อื่น)
// -------------------------------------------------------------
function isImpersonatingMode() {
  return localStorage.getItem('isImpersonating') === 'true' ||
         sessionStorage.getItem('isImpersonating') === 'true' ||
         Boolean(localStorage.getItem('impersonatedUserId')) ||
         document.body.classList.contains('is-impersonating');
}

function getCurrentUserId() {
  if (isImpersonatingMode()) {
    return (
      localStorage.getItem('impersonatedUserId') ||
      auth.currentUser?.uid ||
      localStorage.getItem('currentUserId') ||
      ''
    ).trim();
  }
  return (auth.currentUser?.uid || localStorage.getItem('currentUserId') || '').trim();
}

function blockImpersonationWrite(actionLabel = "เพิ่ม แก้ไข หรือลบข้อมูล") {
  if (!isImpersonatingMode()) return false;
  const targetName = localStorage.getItem('inspectorName') || 'ผู้ใช้งาน';
  showCalPopup({
    title: 'โหมดดูอย่างเดียว',
    message: `กำลังทดสอบสิทธิ์ในฐานะ: ${targetName}\nไม่สามารถ${actionLabel}ในบัญชีนี้ได้`,
    type: 'lock'
  });
  return true;
}

async function exitImpersonationAndReturnAdmin() {
  try {
    const backupRaw = localStorage.getItem('adminBackupSession');
    if (backupRaw) {
      const backup = JSON.parse(backupRaw);
      if (backup && typeof backup === 'object') {
        if (backup.inspectorName) localStorage.setItem('inspectorName', backup.inspectorName);
        if (backup.username) localStorage.setItem('username', backup.username);
        if (backup.userRole) localStorage.setItem('userRole', backup.userRole);
        if (backup.isApproved !== undefined) localStorage.setItem('isApproved', String(backup.isApproved));
        if (backup.assignedRooms !== undefined) {
          localStorage.setItem('assignedRooms', typeof backup.assignedRooms === 'string' ? backup.assignedRooms : JSON.stringify(backup.assignedRooms));
        }
        if (backup.noAssignedRooms !== undefined) {
          localStorage.setItem('noAssignedRooms', String(backup.noAssignedRooms));
        }
        if (backup.userPermissions !== undefined) {
          localStorage.setItem('userPermissions', typeof backup.userPermissions === 'string' ? backup.userPermissions : JSON.stringify(backup.userPermissions));
        }
        if (backup.allowedServices !== undefined) {
          localStorage.setItem('allowedServices', typeof backup.allowedServices === 'string' ? backup.allowedServices : JSON.stringify(backup.allowedServices));
        }
      }
    }
  } catch (err) {
    console.warn("Restore adminBackupSession warning:", err);
  }

  if (auth.currentUser) {
    try {
      const snap = await getDoc(doc(db, "users", auth.currentUser.uid));
      if (snap.exists()) {
        const adminProfile = snap.data();
        localStorage.setItem('inspectorName', adminProfile.name || 'ผู้ดูแลระบบ');
        localStorage.setItem('userRole', adminProfile.role || 'admin');
        localStorage.setItem('isApproved', 'true');
        localStorage.setItem('assignedRooms', JSON.stringify(Array.isArray(adminProfile.assignedRooms) ? adminProfile.assignedRooms : []));
        localStorage.setItem('noAssignedRooms', String(adminProfile.noAssignedRooms === true));
        localStorage.setItem('userPermissions', JSON.stringify(adminProfile.permissions || {}));
        if (Array.isArray(adminProfile.allowedServices)) {
          localStorage.setItem('allowedServices', JSON.stringify(adminProfile.allowedServices));
        } else {
          localStorage.removeItem('allowedServices');
        }
      }
    } catch (err) {}
  } else {
    localStorage.setItem('userRole', 'admin');
    localStorage.setItem('isApproved', 'true');
  }

  localStorage.setItem('isInspectorLoggedIn', 'true');
  localStorage.removeItem('isImpersonating');
  sessionStorage.removeItem('isImpersonating');
  localStorage.removeItem('impersonatedUserId');
  localStorage.removeItem('adminBackupSession');

  window.location.href = 'admin.html';
}

function ensureImpersonationBanner() {
  const existingBanner = document.getElementById('impersonationBanner') || document.querySelector('.impersonation-banner');
  if (!isImpersonatingMode()) {
    document.body.classList.remove('is-impersonating');
    if (existingBanner) existingBanner.remove();
    return;
  }

  document.body.classList.add('is-impersonating');
  const targetName = localStorage.getItem('inspectorName') || 'ผู้ใช้งาน';

  if (existingBanner) {
    const nameEl = existingBanner.querySelector('.impersonation-target-name');
    if (nameEl) nameEl.textContent = targetName;
    return;
  }

  const banner = document.createElement('div');
  banner.id = 'impersonationBanner';
  banner.className = 'impersonation-banner no-print';
  banner.style.cssText = `
    background: linear-gradient(90deg, #6b21a8 0%, #7e22ce 50%, #9333ea 100%);
    color: #ffffff;
    padding: 8px 20px;
    font-size: 0.9rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-shrink: 0;
    z-index: 1000;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.25);
    width: 100%;
    font-family: 'Kanit', sans-serif;
  `;
  banner.innerHTML = `
    <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
      <i class="fa-solid fa-eye" style="font-size: 1rem; flex-shrink: 0;"></i>
      <span style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis; letter-spacing: 0.2px;">
        กำลังดูหน้าจอและทดสอบสิทธิ์ในฐานะ: <strong class="impersonation-target-name" style="font-weight: 700;">${escapeHtml(targetName)}</strong> (โหมดดูอย่างเดียว)
      </span>
    </div>
    <button type="button" id="bannerExitImpersonateBtn" style="
      background: #ffffff;
      border: none;
      color: #6b21a8;
      padding: 6px 14px;
      border-radius: 8px;
      font-size: 0.85rem;
      font-weight: 600;
      cursor: pointer;
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.18);
      font-family: 'Kanit', sans-serif;
      transition: transform 0.15s ease, box-shadow 0.15s ease;
    ">
      <i class="fa-solid fa-rotate-left"></i>
      <span>กลับสู่โหมดแอดมิน</span>
    </button>
  `;
  document.body.prepend(banner);

  const exitBtn = document.getElementById('bannerExitImpersonateBtn');
  if (exitBtn) {
    exitBtn.onmouseover = () => {
      exitBtn.style.transform = 'translateY(-1px)';
      exitBtn.style.boxShadow = '0 4px 10px rgba(0, 0, 0, 0.25)';
    };
    exitBtn.onmouseout = () => {
      exitBtn.style.transform = 'translateY(0)';
      exitBtn.style.boxShadow = '0 2px 6px rgba(0, 0, 0, 0.18)';
    };
    exitBtn.onclick = () => {
      if (window.PermGuard && typeof window.PermGuard.exitImpersonation === 'function') {
        window.PermGuard.exitImpersonation();
      } else {
        exitImpersonationAndReturnAdmin();
      }
    };
  }
}

// -------------------------------------------------------------
// Permission & Assigned Rooms Helpers
// -------------------------------------------------------------
function getUserPermissions() {
  try {
    const raw = localStorage.getItem('userPermissions');
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

function isAdminUser() {
  return localStorage.getItem('userRole') === 'admin';
}

function canAddCalendarEvent() {
  if (isAdminUser()) return true;
  const perms = getUserPermissions();
  if (typeof perms.canAddCalendarEvent === 'boolean') return perms.canAddCalendarEvent === true;
  return true;
}

function canViewSyncedSchedules() {
  if (isAdminUser()) return true;
  const perms = getUserPermissions();
  if (typeof perms.canViewSyncedSchedules === 'boolean') return perms.canViewSyncedSchedules === true;
  return true;
}

// ตรวจสอบว่าห้องเรียนนี้อยู่ในหน้าที่รับผิดชอบของผู้ใช้หรือไม่
function isRoomAssignedToCurrentUser(roomId, roomObj) {
  let myAssignedRooms = [];
  try {
    const parsed = JSON.parse(localStorage.getItem('assignedRooms') || '[]');
    if (Array.isArray(parsed)) myAssignedRooms = parsed;
  } catch (_) {}

  const isNoRooms = localStorage.getItem('noAssignedRooms') === 'true';
  if (isNoRooms || myAssignedRooms.length === 0) {
    return false;
  }

  const rawName = (roomObj?.name || roomId || '').trim();
  const roomNumOnly = rawName.replace(/^ห้อง\s*/g, '').trim().toUpperCase();
  const fullNameUpper = formatRoomDisplayName(rawName).toUpperCase();

  return myAssignedRooms.some(assigned => {
    const cleanAssigned = String(assigned || '').trim().toUpperCase();
    const assignedNumOnly = cleanAssigned.replace(/^ห้อง\s*/g, '').trim();
    return cleanAssigned === roomNumOnly ||
           cleanAssigned === fullNameUpper ||
           assignedNumOnly === roomNumOnly ||
           cleanAssigned === String(roomId || '').toUpperCase();
  });
}

// ตรวจสอบว่าชื่อครูผู้สอน/ผู้ดูแลตรงกับชื่อผู้ใช้งานปัจจุบันหรือไม่
function isCurrentUserTeachingInSchedule(teacherField) {
  if (!isValidPersonName(teacherField)) return false;

  const rawMyName = (localStorage.getItem('inspectorName') || localStorage.getItem('username') || '').trim();
  if (!isValidPersonName(rawMyName)) return false;

  const stripPrefixes = (str) => {
    let s = String(str || '').trim();
    let changed = true;
    while (changed) {
      changed = false;
      for (const prefix of titlePrefixes) {
        if (s.startsWith(prefix)) {
          s = s.substring(prefix.length).trim();
          changed = true;
          break;
        }
      }
    }
    return s;
  };

  const myCleanName = stripPrefixes(rawMyName);
  const myFirstName = myCleanName.split(/\s+/)[0]?.trim() || '';
  const teacherClean = stripPrefixes(teacherField);

  if (!myCleanName) return false;

  return (
    teacherField.includes(rawMyName) ||
    teacherField.includes(myCleanName) ||
    (myFirstName !== '' && teacherClean.split(/\s+/)[0] === myFirstName) ||
    (myFirstName !== '' && teacherField.includes(`อ.${myFirstName}`))
  );
}

function ensureDynamicFilterChipsExist() {
  const filterGroup = document.querySelector('.filter-chip-group');
  if (!filterGroup) return;

  const personalChip = document.getElementById('filterPersonal')?.closest('label');

  const chipDefinitions = [
    { id: 'filterTasks', dotClass: 'task', color: '#eab308', label: 'งานที่ได้รับมอบหมาย' },
    { id: 'filterIntern', dotClass: 'intern', color: '#22c55e', label: 'เช็กชื่อฝึกงาน (ปกติ)' },
    { id: 'filterInternLate', dotClass: 'intern_late', color: '#f97316', label: 'มาสายฝึกงาน' },
    { id: 'filterInternLeave', dotClass: 'intern_leave', color: '#a855f7', label: 'ลาฝึกงาน' },
    { id: 'filterHoliday', dotClass: 'holiday', color: '#14b8a6', label: 'วันหยุดราชการ / วันหยุดงาน' },
    { id: 'filterInternAbsent', dotClass: 'intern_absent', color: '#ef4444', label: 'ขาดฝึกงาน' },
    { id: 'filterInternPending', dotClass: 'intern_pending', color: '#94a3b8', label: 'ยังไม่เช็กชื่อ (ยังไม่ถึงเวลาขาด)' }
  ];

  chipDefinitions.forEach((item) => {
    if (!document.getElementById(item.id)) {
      const chipLabel = document.createElement('label');
      chipLabel.className = 'chip-item';
      chipLabel.innerHTML = `
        <input type="checkbox" id="${item.id}" checked>
        <span class="dot ${item.dotClass}" style="background: ${item.color};"></span>
        <span>${item.label}</span>
      `;
      if (personalChip) filterGroup.insertBefore(chipLabel, personalChip);
      else filterGroup.appendChild(chipLabel);

      const cb = chipLabel.querySelector(`#${item.id}`);
      if (cb) cb.onchange = () => renderCalendar();
    }
  });
}

function applyCalendarPermissionsUI() {
  ensureImpersonationBanner();
  ensureDynamicFilterChipsExist();

  const allowAdd = canAddCalendarEvent();
  const allowSynced = canViewSyncedSchedules();

  const openAddBtn = document.getElementById('openAddEventModalBtn');
  if (openAddBtn) {
    openAddBtn.style.display = allowAdd ? '' : 'none';
  }

  ['filterInspection', 'filterTrip', 'filterTasks', 'filterIntern', 'filterInternLate', 'filterInternLeave', 'filterHoliday', 'filterInternAbsent', 'filterInternPending'].forEach(id => {
    const cb = document.getElementById(id);
    if (!cb) return;
    const chipLabel = cb.closest('label') || cb.parentElement;
    if (!allowSynced) {
      cb.checked = false;
      cb.disabled = true;
      if (chipLabel) chipLabel.style.display = 'none';
    } else {
      cb.disabled = false;
      if (chipLabel) chipLabel.style.display = '';
    }
  });

  const syncBar = document.getElementById('tripSyncQuickBar');
  if (syncBar && !allowSynced) {
    syncBar.style.display = 'none';
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDateKey(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatTimeFromMs(msVal, fallback = '') {
  const num = Number(msVal);
  if (!num || isNaN(num) || num <= 0) return fallback;
  const dObj = new Date(num);
  if (isNaN(dObj.getTime())) return fallback;
  const hh = String(dObj.getHours()).padStart(2, '0');
  const mm = String(dObj.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatIsoToShortThai(isoStr) {
  if (!isoStr || !isoStr.includes('-')) return isoStr;
  const [y, m, d] = isoStr.split('-');
  const shortMonths = ["", "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  return `${parseInt(d, 10)} ${shortMonths[parseInt(m, 10)] || m} ${parseInt(y, 10) + 543}`;
}

function convertThaiDigitsToArabic(str) {
  const thaiDigits = ['๐', '๑', '๒', '๓', '๔', '๕', '๖', '๗', '๘', '๙'];
  return String(str).replace(/[๐-๙]/g, (ch) => thaiDigits.indexOf(ch));
}

function formatRoomDisplayName(name) {
  if (!name) return '';
  const clean = String(name).trim();
  return clean.startsWith('ห้อง') ? clean : `ห้อง ${clean}`;
}

function isValidPersonName(name) {
  if (!name) return false;
  const clean = String(name).trim();
  const invalidValues = [
    '',
    '-',
    'ไม่ระบุ',
    'ไม่พบชื่อ',
    'ไม่มีชื่อ',
    'ไม่มีชื่อในทะเบียน',
    'ไม่พบในทะเบียน',
    'ไม่พบข้อมูลในทะเบียน',
    'ผู้ตรวจสอบ',
    'ครูผู้ตรวจ',
    'ผู้เยี่ยมชม',
    'ผู้ใช้งาน',
    'null',
    'undefined'
  ];
  return !invalidValues.includes(clean.toLowerCase()) && !invalidValues.includes(clean);
}

function normalizePersonNameForMatch(rawName) {
  if (!isValidPersonName(rawName)) return '';
  let s = convertThaiDigitsToArabic(String(rawName)).replace(/\s+/g, ' ').trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const prefix of titlePrefixes) {
      if (s.startsWith(prefix)) {
        s = s.substring(prefix.length).trim();
        changed = true;
        break;
      }
    }
  }
  return s.replace(/\s+/g, ' ').toLowerCase();
}

function extractStudentCodeFromRecord(rec) {
  if (!rec || typeof rec !== 'object') return '';
  const directCode = rec.studentCode || rec.studentId || rec.code || rec.internCode || '';
  if (directCode) return convertThaiDigitsToArabic(String(directCode)).trim();

  if (rec.internCodeDept && typeof rec.internCodeDept === 'string') {
    const firstPart = rec.internCodeDept.split('/')[0]?.trim() || '';
    if (/^\d{5,}$/.test(convertThaiDigitsToArabic(firstPart))) {
      return convertThaiDigitsToArabic(firstPart);
    }
  }
  return '';
}

function getProfileDisplayName(prof) {
  if (!prof || typeof prof !== 'object') return '';
  return (
    prof.internName ||
    prof.studentName ||
    prof.fullName ||
    prof.studentFullName ||
    prof.name ||
    [prof.prefix, prof.firstName, prof.lastName].filter(Boolean).join(' ') ||
    ''
  ).trim();
}

function getProfileMatchKeys(prof, fallbackRec = null) {
  const keys = new Set();
  if (prof && typeof prof === 'object') {
    if (prof.id) keys.add(`pid:${String(prof.id).trim()}`);
    const pUid = String(prof.uid || prof.internUid || prof.userId || '').trim();
    if (pUid) keys.add(`uid:${pUid}`);
    const pCode = extractStudentCodeFromRecord(prof).toLowerCase();
    if (pCode) keys.add(`code:${pCode}`);
    const pName = normalizePersonNameForMatch(getProfileDisplayName(prof));
    if (pName) keys.add(`name:${pName}`);
  }
  if (fallbackRec && typeof fallbackRec === 'object') {
    if (fallbackRec.internProfileId) keys.add(`pid:${String(fallbackRec.internProfileId).trim()}`);
    if (fallbackRec.internUid) keys.add(`uid:${String(fallbackRec.internUid).trim()}`);
    const rCode = extractStudentCodeFromRecord(fallbackRec).toLowerCase();
    if (rCode) keys.add(`code:${rCode}`);
    const rName = normalizePersonNameForMatch(getProfileDisplayName(fallbackRec));
    if (rName) keys.add(`name:${rName}`);
  }
  return [...keys];
}

// -------------------------------------------------------------
// ตรวจสอบกับทะเบียนนักศึกษาฝึกงาน (intern_profiles): ถ้าไม่มีชื่อในทะเบียนไม่ต้องแสดง
// -------------------------------------------------------------
function findMatchingInternProfile(rec) {
  if (!rec || typeof rec !== 'object') return null;

  const studentName = getProfileDisplayName(rec);
  if (!isValidPersonName(studentName) && !rec.internProfileId && !rec.internUid) return null;

  if (!liveInternProfilesLoaded && (!Array.isArray(liveInternProfiles) || liveInternProfiles.length === 0)) {
    return null;
  }

  if (!Array.isArray(liveInternProfiles) || liveInternProfiles.length === 0) {
    return null;
  }

  const profileId = String(rec.internProfileId || '').trim();
  const internUid = String(rec.internUid || rec.uid || '').trim();
  const studentCode = extractStudentCodeFromRecord(rec).toLowerCase();
  const targetNameNorm = normalizePersonNameForMatch(studentName);

  return liveInternProfiles.find((prof) => {
    if (!prof || typeof prof !== 'object') return false;
    if (prof.isDeleted === true || prof.deleted === true) return false;

    if (profileId && prof.id === profileId) {
      return true;
    }

    const profUid = String(prof.uid || prof.internUid || prof.userId || '').trim();
    if (internUid && (profUid === internUid || prof.id === internUid)) {
      return true;
    }

    const profCode = extractStudentCodeFromRecord(prof).toLowerCase();
    if (studentCode && profCode && studentCode === profCode) {
      return true;
    }

    const profNameNorm = normalizePersonNameForMatch(getProfileDisplayName(prof));
    return Boolean(targetNameNorm && profNameNorm && targetNameNorm === profNameNorm);
  }) || null;
}

// -------------------------------------------------------------
// ตรวจสอบว่าผู้ใช้ปัจจุบันคือตัวนักศึกษาฝึกงานคนนี้หรือไม่
// -------------------------------------------------------------
function isCurrentUserThisIntern(prof, fallbackRec = null) {
  const currentUid = getCurrentUserId();
  const rawMyName = (localStorage.getItem('inspectorName') || '').trim();
  const rawMyUsername = (localStorage.getItem('username') || '').trim();

  if (currentUid) {
    const candidateUids = [
      prof?.uid,
      prof?.internUid,
      prof?.userId,
      prof?.authUid,
      prof?.id,
      fallbackRec?.internUid,
      fallbackRec?.uid
    ].map(v => String(v || '').trim()).filter(Boolean);

    if (candidateUids.includes(currentUid)) return true;
  }

  const targetCode = (extractStudentCodeFromRecord(prof) || extractStudentCodeFromRecord(fallbackRec)).toLowerCase();
  if (targetCode) {
    const cleanUser = convertThaiDigitsToArabic(rawMyUsername).trim().toLowerCase();
    const digitsInName = (convertThaiDigitsToArabic(rawMyName).match(/\d{5,}/) || [''])[0].toLowerCase();
    if ((cleanUser && cleanUser === targetCode) || (digitsInName && digitsInName === targetCode)) {
      return true;
    }
  }

  const myNameNorm = normalizePersonNameForMatch(rawMyName);
  const myUsernameNorm = normalizePersonNameForMatch(rawMyUsername);
  const profNameNorm = normalizePersonNameForMatch(getProfileDisplayName(prof));
  const recNameNorm = normalizePersonNameForMatch(getProfileDisplayName(fallbackRec));

  if (myNameNorm && ((profNameNorm && myNameNorm === profNameNorm) || (recNameNorm && myNameNorm === recNameNorm))) {
    return true;
  }
  if (myUsernameNorm && ((profNameNorm && myUsernameNorm === profNameNorm) || (recNameNorm && myUsernameNorm === recNameNorm))) {
    return true;
  }

  return false;
}

// -------------------------------------------------------------
// ตรวจสอบว่าผู้ใช้ปัจจุบันเป็นครูนิเทศ / อาจารย์ที่ปรึกษาของนักศึกษาคนนี้หรือไม่
// -------------------------------------------------------------
function isCurrentUserSupervisingIntern(prof, rec = null, locObj = null) {
  const currentUid = getCurrentUserId();

  const supervisorUids = [
    rec?.teacherUid,
    rec?.supervisorUid,
    rec?.advisorUid,
    prof?.teacherUid,
    prof?.supervisorUid,
    prof?.advisorUid,
    locObj?.teacherUid,
    locObj?.supervisorUid,
    locObj?.advisorUid
  ].map(v => String(v || '').trim()).filter(Boolean);

  if (currentUid && supervisorUids.includes(currentUid)) {
    return true;
  }

  const supervisorNames = [
    rec?.teacherName,
    rec?.supervisorName,
    rec?.advisorName,
    prof?.teacherName,
    prof?.supervisorName,
    prof?.advisorName,
    locObj?.teacherName,
    locObj?.supervisorName,
    locObj?.advisorName
  ].map(v => String(v || '').trim()).filter(isValidPersonName);

  return supervisorNames.some(tName => isCurrentUserTeachingInSchedule(tName));
}

// -------------------------------------------------------------
// ตรวจสอบสิทธิ์การเห็นข้อมูลฝึกงาน: แสดงเฉพาะของตัวเอง (มีชื่อในทะเบียน) หรือของนักศึกษาที่ตัวเองนิเทศเท่านั้น
// -------------------------------------------------------------
function canCurrentUserViewInternRecord(rec, matchedProfile = null, locObj = null) {
  if (isCurrentUserThisIntern(matchedProfile, rec)) {
    return true;
  }
  if (isCurrentUserSupervisingIntern(matchedProfile, rec, locObj)) {
    return true;
  }
  return false;
}

function extractStartTime(periodTimeStr, fallback = '08:30') {
  if (!periodTimeStr || periodTimeStr === 'ไม่ระบุ') return fallback;
  const match = String(periodTimeStr).match(/(\d{1,2}[:.]\d{2})/);
  if (match) {
    return match[1].replace('.', ':').padStart(5, '0');
  }
  return fallback;
}

function getSortedRoomKeys(roomsObj = {}) {
  return Object.keys(roomsObj).sort((a, b) => {
    const nameA = roomsObj[a]?.name || a;
    const nameB = roomsObj[b]?.name || b;
    const numA = parseInt((nameA.match(/\d+/) || [0])[0], 10);
    const numB = parseInt((nameB.match(/\d+/) || [0])[0], 10);
    if (numA !== numB) return numA - numB;
    return nameA.localeCompare(nameB, 'th', { numeric: true, sensitivity: 'base' });
  });
}

function getScheduleForDayFromRoom(room, dayKey, masterRoom = null) {
  const masterSched = masterRoom?.schedules?.[dayKey];
  const reportSched = room?.schedules?.[dayKey];
  const s = masterSched || reportSched;

  if (s && typeof s === 'object') {
    return {
      teacher: s.teacher || 'ไม่ระบุ',
      subject: s.subject || 'ไม่ระบุ',
      classGroup: s.classGroup || 'ไม่ระบุ',
      periodTime: s.periodTime || 'ไม่ระบุ'
    };
  }

  return {
    teacher: 'ไม่ระบุ',
    subject: 'ไม่ระบุ',
    classGroup: 'ไม่ระบุ',
    periodTime: 'ไม่ระบุ'
  };
}

function parseDateLabelToIsoList(dateLabel) {
  if (!dateLabel || typeof dateLabel !== 'string') return [];
  const clean = convertThaiDigitsToArabic(dateLabel).replace(/\s+/g, ' ').trim();

  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return [clean];
  }

  const slashMatch = clean.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (slashMatch) {
    const dayNum = parseInt(slashMatch[1], 10);
    const monthNum = parseInt(slashMatch[2], 10);
    let yearNum = parseInt(slashMatch[3], 10);
    if (yearNum < 100) yearNum += 2500;
    const yearCE = yearNum > 2400 ? yearNum - 543 : yearNum;
    if (dayNum >= 1 && dayNum <= 31 && monthNum >= 1 && monthNum <= 12) {
      return [`${yearCE}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`];
    }
  }

  const monthPatterns = [
    { num: 1, regex: /(?:มกราคม|ม\.?ค\.?)/ },
    { num: 2, regex: /(?:กุมภาพันธ์|ก\.?พ\.?)/ },
    { num: 3, regex: /(?:มีนาคม|มี\.?ค\.?)/ },
    { num: 4, regex: /(?:เมษายน|เม\.?ย\.?)/ },
    { num: 5, regex: /(?:พฤษภาคม|พ\.?ค\.?)/ },
    { num: 6, regex: /(?:มิถุนายน|มิ\.?ย\.?)/ },
    { num: 7, regex: /(?:กรกฎาคม|ก\.?ค\.?)/ },
    { num: 8, regex: /(?:สิงหาคม|ส\.?ค\.?)/ },
    { num: 9, regex: /(?:กันยายน|ก\.?ย\.?)/ },
    { num: 10, regex: /(?:ตุลาคม|ต\.?ค\.?)/ },
    { num: 11, regex: /(?:พฤศจิกายน|พ\.?ย\.?)/ },
    { num: 12, regex: /(?:ธันวาคม|ธ\.?ค\.?)/ }
  ];

  let foundMonth = null;
  let monthMatchObj = null;
  for (const mp of monthPatterns) {
    const m = clean.match(mp.regex);
    if (m) {
      foundMonth = mp.num;
      monthMatchObj = m;
      break;
    }
  }

  if (!foundMonth || !monthMatchObj) return [];

  const beforeMonth = clean.slice(0, monthMatchObj.index);
  const afterMonth = clean.slice(monthMatchObj.index + monthMatchObj[0].length);

  const yearMatch = afterMonth.match(/(\d{2,4})/);
  let yearNum = yearMatch ? parseInt(yearMatch[1], 10) : (new Date().getFullYear() + 543);
  if (yearNum < 100) yearNum += 2500;
  const yearCE = yearNum > 2400 ? yearNum - 543 : yearNum;

  const rangeMatch = beforeMonth.match(/(\d{1,2})\s*[-–ถึง]\s*(\d{1,2})\s*$/);
  if (rangeMatch) {
    const startD = parseInt(rangeMatch[1], 10);
    const endD = parseInt(rangeMatch[2], 10);
    const dates = [];
    for (let d = startD; d <= Math.min(endD, 31); d++) {
      dates.push(`${yearCE}-${String(foundMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
    return dates;
  }

  const multiDayMatch = beforeMonth.match(/(\d{1,2})\s*(?:,|และ)\s*(\d{1,2})\s*$/);
  if (multiDayMatch) {
    const d1 = parseInt(multiDayMatch[1], 10);
    const d2 = parseInt(multiDayMatch[2], 10);
    return [d1, d2]
      .filter(d => d >= 1 && d <= 31)
      .map(d => `${yearCE}-${String(foundMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }

  const singleDayMatch = beforeMonth.match(/(\d{1,2})\s*$/);
  if (!singleDayMatch) return [];
  const dayNum = parseInt(singleDayMatch[1], 10);
  if (dayNum < 1 || dayNum > 31) return [];

  return [`${yearCE}-${String(foundMonth).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`];
}

function resolveAnyDateToIso(rawVal) {
  if (!rawVal) return '';
  if (typeof rawVal?.toDate === 'function') {
    const d = rawVal.toDate();
    return isNaN(d.getTime()) ? '' : formatDateKey(d);
  }
  if (typeof rawVal?.seconds === 'number') {
    const d = new Date(rawVal.seconds * 1000);
    return isNaN(d.getTime()) ? '' : formatDateKey(d);
  }
  if (typeof rawVal === 'number') {
    const d = new Date(rawVal);
    return isNaN(d.getTime()) ? '' : formatDateKey(d);
  }
  const str = String(rawVal).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  const parsed = parseDateLabelToIsoList(str);
  return parsed.length > 0 ? parsed[0] : '';
}

function expandIsoDateRange(startIso, endIso, maxDays = 366) {
  if (!startIso || !/^\d{4}-\d{2}-\d{2}$/.test(startIso)) return [];
  if (!endIso || !/^\d{4}-\d{2}-\d{2}$/.test(endIso) || endIso <= startIso) {
    return [startIso];
  }

  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const cur = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  const result = [];
  let count = 0;

  while (cur <= end && count < maxDays) {
    result.push(formatDateKey(cur));
    cur.setDate(cur.getDate() + 1);
    count++;
  }
  return result.length > 0 ? result : [startIso];
}

function normalizeTimeForCalendar(rawTime) {
  if (!rawTime) return "";
  return convertThaiDigitsToArabic(rawTime).replace(/น\.?/g, '').replace(/\./g, ':').trim();
}

function isValidSubEntry(ent) {
  if (!ent) return false;
  const roomStr = (ent.room || "").trim();
  const hasRoom = roomStr !== "" && roomStr !== "-";
  const hasStu = ent.studentCount !== null && ent.studentCount !== undefined && String(ent.studentCount).trim() !== "" && !isNaN(Number(ent.studentCount));
  const hasTeachers = Array.isArray(ent.teachers) && ent.teachers.length > 0;
  return hasRoom || hasStu || hasTeachers;
}

// -------------------------------------------------------------
// แปลงกำหนดการทัศนศึกษา: แสดงเฉพาะรอบที่ผู้ใช้งานปัจจุบันมีชื่อเป็นผู้ดูแล
// -------------------------------------------------------------
function buildTripEventsFromScheduleDays(scheduleDays) {
  if (!Array.isArray(scheduleDays) || scheduleDays.length === 0) return [];

  const events = [];

  scheduleDays.forEach((dayItem, dayIdx) => {
    const isoDates = (Array.isArray(dayItem.isoDates) && dayItem.isoDates.length > 0)
      ? dayItem.isoDates
      : (dayItem.isoDate ? [dayItem.isoDate] : parseDateLabelToIsoList(dayItem.dateLabel));

    if (isoDates.length === 0) return;

    const validEntries = Array.isArray(dayItem.entries)
      ? dayItem.entries.filter(isValidSubEntry)
      : [];

    isoDates.forEach((isoDate) => {
      if (validEntries.length > 0) {
        const slotMap = new Map();
        const slots = [];

        validEntries.forEach((ent, entIdx) => {
          const busNo = (ent.busNo !== undefined && ent.busNo !== null && String(ent.busNo).trim() !== '')
            ? String(ent.busNo).trim()
            : String(entIdx + 1);
          const timeClean = normalizeTimeForCalendar(ent.time);
          const slotKey = `${busNo}__${timeClean}`;

          if (!slotMap.has(slotKey)) {
            const newSlot = {
              busNo,
              time: timeClean,
              rooms: [],
              teachers: [],
              totalStudents: 0,
              hasStudentCount: false
            };
            slotMap.set(slotKey, newSlot);
            slots.push(newSlot);
          }

          const targetSlot = slotMap.get(slotKey);
          if (ent.room && ent.room !== '-') {
            targetSlot.rooms.push(ent.room.trim());
          }
          if (Array.isArray(ent.teachers)) {
            ent.teachers.forEach(t => {
              if (t && !targetSlot.teachers.includes(t)) {
                targetSlot.teachers.push(t);
              }
            });
          }
          if (ent.studentCount !== null && ent.studentCount !== undefined && !isNaN(Number(ent.studentCount))) {
            targetSlot.totalStudents += Number(ent.studentCount);
            targetSlot.hasStudentCount = true;
          }
        });

        slots.forEach((slot, slotIdx) => {
          const isMySlot = slot.teachers.some(t => isCurrentUserTeachingInSchedule(t));
          if (!isMySlot) return;

          const uniqueRooms = [...new Set(slot.rooms)];
          const roomsText = uniqueRooms.length > 0 ? ` (${uniqueRooms.join(', ')})` : '';
          const timeTitlePart = slot.time ? ` รอบ ${slot.time} น.` : '';

          const descParts = [];
          descParts.push(`ผู้ดูแล: ${slot.teachers.join(' / ') || '-'}`);
          descParts.push(`รถคันที่ ${slot.busNo}`);
          if (slot.hasStudentCount) {
            descParts.push(`นศ. ${slot.totalStudents} คน`);
          }

          events.push({
            id: `trip_${dayIdx}_${isoDate}_${slotIdx}`,
            title: `ทัศนศึกษา${timeTitlePart}${roomsText}`,
            date: isoDate,
            time: slot.time || '08:00',
            type: 'trip',
            desc: descParts.join(' | '),
            systemSource: 'ระบบทัศนศึกษา'
          });
        });
      } else if (Array.isArray(dayItem.teachers) && dayItem.teachers.length > 0) {
        const isMyDayTrip = dayItem.teachers.some(t => isCurrentUserTeachingInSchedule(t));
        if (!isMyDayTrip) return;

        events.push({
          id: `trip_${dayIdx}_${isoDate}_0`,
          title: `กำหนดการทัศนศึกษา (${dayItem.dateLabel})`,
          date: isoDate,
          time: '08:00',
          type: 'trip',
          desc: `ผู้ดูแล: ${dayItem.teachers.join(' / ')}`,
          systemSource: 'ระบบทัศนศึกษา'
        });
      }
    });
  });

  return events;
}

// -------------------------------------------------------------
// สร้างรายการตรวจห้องเรียน: เฉพาะห้องที่อยู่ในหน้าที่รับผิดชอบ หรือมีชื่อในช่องครูผู้สอนของวันนั้น
// -------------------------------------------------------------
function buildInspectionEventsFromFirestore() {
  const events = [];
  const handledDates = new Set();

  const buildRoomEventsForDate = (dateStr, reportData = null) => {
    const parts = dateStr.split('-').map(Number);
    if (parts.length !== 3) return;
    const dateObj = new Date(parts[0], parts[1] - 1, parts[2]);
    const dayKey = dayKeysList[dateObj.getDay()] || 'mon';

    const roomsObj = (reportData && reportData.rooms && Object.keys(reportData.rooms).length > 0)
      ? reportData.rooms
      : liveRoomTemplate;

    const sortedRoomIds = getSortedRoomKeys(roomsObj);
    if (sortedRoomIds.length === 0) return;

    const isDayDone = Boolean(reportData && reportData.isCompleted === true);

    sortedRoomIds.forEach((roomId) => {
      const room = roomsObj[roomId];
      if (!room) return;

      const sched = getScheduleForDayFromRoom(room, dayKey, liveRoomTemplate[roomId]);
      const isAssignedRoom = isRoomAssignedToCurrentUser(roomId, room);
      const isTeachingInRoom = isCurrentUserTeachingInSchedule(sched.teacher);

      if (!isAssignedRoom && !isTeachingInRoom) return;

      const lightClosed = room.items?.light?.closed;
      const breakerClosed = room.items?.breaker?.closed;
      const airClosed = room.items?.air?.closed;

      let checkedCount = 0;
      if (lightClosed !== null && lightClosed !== undefined) checkedCount++;
      if (breakerClosed !== null && breakerClosed !== undefined) checkedCount++;
      if (airClosed !== null && airClosed !== undefined) checkedCount++;

      if (!isTeachingInRoom && (isDayDone || checkedCount === 3)) return;

      const roomName = formatRoomDisplayName(room.name || roomId);
      const hasTeacherName = isValidPersonName(sched.teacher);

      let statusText = '';
      if (isDayDone || checkedCount === 3) {
        statusText = 'ตรวจเช็กเรียบร้อยแล้ว';
      } else if (checkedCount === 0) {
        statusText = 'ยังไม่ได้ตรวจ';
      } else {
        statusText = `เช็กไม่ครบ (${checkedCount}/3 รายการ)`;
      }

      const descParts = [`สถานะ: ${statusText}`];
      if (hasTeacherName) {
        const subjectInfo = sched.subject && sched.subject !== 'ไม่ระบุ' ? ` | วิชา: ${sched.subject}` : '';
        const classInfo = sched.classGroup && sched.classGroup !== 'ไม่ระบุ' ? ` (${sched.classGroup})` : '';
        descParts.push(`ครู: ${sched.teacher.trim()}${subjectInfo}${classInfo}`);
      }
      if (sched.periodTime && sched.periodTime !== 'ไม่ระบุ') {
        descParts.push(`เวลา: ${sched.periodTime}`);
      }

      const eventTitle = isTeachingInRoom
        ? `ตารางสอน (${roomName})${sched.subject && sched.subject !== 'ไม่ระบุ' ? `: ${sched.subject}` : ''}`
        : `ต้องตรวจห้องเรียน: ${roomName}`;

      events.push({
        id: `insp_pending_${dateStr}_${roomId}`,
        title: eventTitle,
        date: dateStr,
        time: extractStartTime(sched.periodTime, isTeachingInRoom ? '08:30' : '16:00'),
        type: 'inspection',
        desc: descParts.join(' | '),
        systemSource: isTeachingInRoom ? 'ตารางเรียน / ตรวจห้องเรียน' : 'ระบบตรวจห้องเรียน'
      });
    });
  };

  Object.keys(liveInspectionReports).sort().forEach((dateStr) => {
    handledDates.add(dateStr);
    buildRoomEventsForDate(dateStr, liveInspectionReports[dateStr]);
  });

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  for (let d = 1; d <= daysInMonth; d++) {
    const dayObj = new Date(year, month, d);
    const dayOfWeek = dayObj.getDay();
    if (dayOfWeek === 0 || dayOfWeek === 6) continue;

    const dateStr = formatDateKey(dayObj);
    if (!handledDates.has(dateStr)) {
      buildRoomEventsForDate(dateStr, null);
    }
  }

  return events;
}

// -------------------------------------------------------------
// แปลงรายการงานจากระบบติดตามงาน (assigned_tasks): แสดงเฉพาะงานที่เกี่ยวข้องกับตัวเอง
// -------------------------------------------------------------
function buildTaskEventsFromAssignedTasks() {
  if (!Array.isArray(liveAssignedTasks) || liveAssignedTasks.length === 0) return [];

  const currentUid = getCurrentUserId();
  const currentName = (localStorage.getItem('inspectorName') || '').trim();

  const statusLabelMap = {
    pending: 'รอรับงาน',
    in_progress: 'กำลังดำเนินการ',
    completed: 'เสร็จสิ้นแล้ว'
  };

  const priorityLabelMap = {
    normal: 'ปกติ',
    high: 'เร่งด่วน',
    urgent: 'ด่วนที่สุด'
  };

  const events = [];

  liveAssignedTasks.forEach((task) => {
    if (!task) return;

    const assigneeUids = Array.isArray(task.assigneeUids) && task.assigneeUids.length > 0
      ? task.assigneeUids.filter(Boolean)
      : (task.assigneeUid ? [task.assigneeUid] : []);
    const assigneeNames = Array.isArray(task.assigneeNames) && task.assigneeNames.length > 0
      ? task.assigneeNames.filter(Boolean)
      : (task.assigneeName ? [task.assigneeName] : []);

    const isMine =
      (currentUid && assigneeUids.includes(currentUid)) ||
      (currentName && assigneeNames.some(n => n === currentName || isCurrentUserTeachingInSchedule(n))) ||
      (currentUid && task.assignedByUid === currentUid) ||
      (currentName && task.assignedByName && (task.assignedByName === currentName || isCurrentUserTeachingInSchedule(task.assignedByName)));

    if (!isMine) return;

    const rawDue = (task.dueDateTime || task.dueDate || '').trim();
    if (!rawDue) return;

    const datePart = rawDue.includes('T') ? rawDue.split('T')[0] : rawDue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return;

    const timePart = rawDue.includes('T') ? (rawDue.split('T')[1] || '').slice(0, 5) : '16:30';
    const progress = typeof task.progress === 'number' ? task.progress : 0;

    let isOverdue = false;
    if (task.status !== 'completed' && progress < 100) {
      const [y, m, d] = datePart.split('-').map(Number);
      const [hh, mm] = (timePart || '23:59').split(':').map(Number);
      const dueObj = new Date(y, m - 1, d, hh || 23, mm || 59, 59, 999);
      if (!isNaN(dueObj.getTime()) && Date.now() > dueObj.getTime()) {
        isOverdue = true;
      }
    }

    const stText = `${statusLabelMap[task.status] || 'รอรับงาน'}${isOverdue ? ' (⚠️ งานล่าช้า)' : ''}`;
    const prText = priorityLabelMap[task.priority] || 'ปกติ';

    const descParts = [
      `สถานะ: ${stText} (${progress}%)`,
      `ความเร่งด่วน: ${prText}`,
      `ผู้รับผิดชอบ: ${assigneeNames.join(', ') || '-'}`
    ];
    if (task.description) {
      descParts.push(`รายละเอียด: ${task.description}`);
    }

    events.push({
      id: `task_${task.id || Math.random().toString(36).slice(2, 8)}`,
      title: `กำหนดส่งงาน: ${task.title || 'ไม่มีชื่องาน'}`,
      date: datePart,
      time: timePart || '16:30',
      type: 'task',
      desc: descParts.join(' | '),
      systemSource: 'ระบบติดตามงาน'
    });
  });

  return events;
}

// -------------------------------------------------------------
// อ่านค่าตั้งค่าเวลาขาดและวันทำงานจาก intern_checkin_settings
// -------------------------------------------------------------
function getResolvedInternCheckinConfig() {
  const cfg = (liveInternCheckinSettings && typeof liveInternCheckinSettings === 'object')
    ? liveInternCheckinSettings
    : {};

  const rawCutoff =
    cfg.absentTime ||
    cfg.absentCutoffTime ||
    cfg.absentAfterTime ||
    cfg.autoAbsentTime ||
    cfg.cutoffTime ||
    cfg.checkInCutoffTime ||
    cfg.checkOutEndTime ||
    cfg.workEndTime ||
    cfg.endTime ||
    '';

  let cutoffTimeStr = '12:00';
  if (rawCutoff) {
    const clean = normalizeTimeForCalendar(String(rawCutoff));
    const m = clean.match(/(\d{1,2}:\d{2})/);
    if (m) {
      cutoffTimeStr = m[1].padStart(5, '0');
    }
  }

  let workDays = [1, 2, 3, 4, 5];
  if (Array.isArray(cfg.workDays) && cfg.workDays.length > 0) {
    workDays = cfg.workDays.map(Number).filter(n => !isNaN(n));
  } else if (Array.isArray(cfg.workingDays) && cfg.workingDays.length > 0) {
    workDays = cfg.workingDays.map(Number).filter(n => !isNaN(n));
  }

  return { cutoffTimeStr, workDays };
}

// -------------------------------------------------------------
// แปลงรายการเช็กชื่อฝึกงาน (ปกติ = เขียว #22c55e, มาสาย = ส้ม #f97316),
// ใบลา (ม่วง #a855f7), ขาดฝึกงาน (แดง #ef4444) และยังไม่เช็กชื่อ (เทา #94a3b8)
// -------------------------------------------------------------
function resolveInternLogDateAndTimes(rec) {
  if (!rec || typeof rec !== 'object') return { dateStr: '', checkInStr: '08:00', checkOutStr: '' };

  let dateStr = '';
  let checkInStr = '';
  let checkOutStr = '';

  const rawDateCandidate =
    rec.dateKey ||
    rec.date ||
    rec.checkinDate ||
    rec.checkInDate ||
    rec.visitDate ||
    '';

  if (rawDateCandidate) {
    dateStr = resolveAnyDateToIso(rawDateCandidate);
  }

  if (rec.checkInTimeMs !== null && rec.checkInTimeMs !== undefined && Number(rec.checkInTimeMs) > 0) {
    const msNum = Number(rec.checkInTimeMs);
    if (!dateStr) {
      dateStr = formatDateKey(new Date(msNum));
    }
    checkInStr = formatTimeFromMs(msNum, '');
  }

  if (rec.checkOutTimeMs !== null && rec.checkOutTimeMs !== undefined && Number(rec.checkOutTimeMs) > 0) {
    checkOutStr = formatTimeFromMs(Number(rec.checkOutTimeMs), '');
  }

  if (!dateStr) {
    const tsField = rec.checkedInAt || rec.checkInAt || rec.timestamp || rec.createdAt || rec.updatedAt;
    if (tsField) {
      dateStr = resolveAnyDateToIso(tsField);
      if (!checkInStr) {
        if (typeof tsField?.toDate === 'function') {
          checkInStr = formatTimeFromMs(tsField.toDate().getTime(), '');
        } else if (typeof tsField?.seconds === 'number') {
          checkInStr = formatTimeFromMs(tsField.seconds * 1000, '');
        }
      }
    }
  }

  if (!checkInStr) {
    const rawIn = rec.checkInTime || rec.checkinTime || rec.time || rec.startTime || '';
    const matchIn = normalizeTimeForCalendar(rawIn).match(/(\d{1,2}:\d{2})/);
    if (matchIn) checkInStr = matchIn[1].padStart(5, '0');
  }

  if (!checkOutStr) {
    const rawOut = rec.checkOutTime || rec.checkoutTime || rec.endTime || '';
    const matchOut = normalizeTimeForCalendar(rawOut).match(/(\d{1,2}:\d{2})/);
    if (matchOut) checkOutStr = matchOut[1].padStart(5, '0');
  }

  return {
    dateStr,
    checkInStr: checkInStr || '08:00',
    checkOutStr
  };
}

function buildAllInternAttendanceEvents(holidayEventsList = []) {
  const checkedInEvents = [];
  const lateEvents = [];
  const leaveEvents = [];
  const absentEvents = [];
  const pendingGrayEvents = [];

  const checkedInDateKeys = new Set();
  const leaveDateKeys = new Set();
  const absentDateKeys = new Set();
  const earliestActivityByKey = new Map();

  const recordEarliestDate = (keys, dStr) => {
    if (!dStr || !/^\d{4}-\d{2}-\d{2}$/.test(dStr)) return;
    keys.forEach((k) => {
      const prev = earliestActivityByKey.get(k);
      if (!prev || dStr < prev) {
        earliestActivityByKey.set(k, dStr);
      }
    });
  };

  const statusMap = {
    present: 'มาฝึกงานปกติ',
    normal: 'มาฝึกงานปกติ',
    checkin: 'ลงเวลาเข้าฝึกงาน',
    checked_in: 'ลงเวลาเข้าฝึกงาน',
    checkout: 'ลงเวลาออกฝึกงาน',
    checked_out: 'ลงเวลาออกฝึกงาน',
    late: 'มาสาย',
    absent: 'ขาดฝึกงาน',
    missing: 'ขาดฝึกงาน',
    visit: 'นิเทศนักศึกษาฝึกงาน',
    supervision: 'นิเทศนักศึกษาฝึกงาน',
    completed: 'ตรวจนิเทศเรียบร้อย'
  };

  // 1. ประมวลผลรายการเช็กชื่อแล้ว (ปกติ = เขียว, มาสาย = ส้ม) และรายการขาดใน intern_checkin_logs (แดง)
  if (Array.isArray(liveInternCheckinLogs)) {
    liveInternCheckinLogs.forEach((rec) => {
      if (!rec) return;
      if (rec.isRegistered === false || rec.inRegistry === false || rec.unregistered === true) return;

      const matchedProfile = findMatchingInternProfile(rec);
      if (!matchedProfile) return;

      const locId = String(rec.locationId || matchedProfile.locationId || '').trim();
      const locObj = locId ? liveInternLocationsMap[locId] : null;

      if (!canCurrentUserViewInternRecord(rec, matchedProfile, locObj)) return;

      const studentName = (getProfileDisplayName(rec) || getProfileDisplayName(matchedProfile)).trim();
      if (!isValidPersonName(studentName)) return;

      const { dateStr, checkInStr, checkOutStr } = resolveInternLogDateAndTimes(rec);
      if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;

      const pKeys = getProfileMatchKeys(matchedProfile, rec);
      recordEarliestDate(pKeys, dateStr);

      const locationName = (
        rec.locationName ||
        rec.companyName ||
        rec.workplaceName ||
        locObj?.name ||
        locObj?.locationName ||
        locObj?.companyName ||
        matchedProfile.locationName ||
        matchedProfile.companyName ||
        ''
      ).trim();

      const codeDept = (rec.internCodeDept || matchedProfile.internCodeDept || '').trim();
      const classRoom = (rec.classRoom || rec.classGroup || matchedProfile.classRoom || matchedProfile.classGroup || '').trim();
      const teacherName = (rec.teacherName || rec.supervisorName || matchedProfile.teacherName || matchedProfile.supervisorName || locObj?.teacherName || '').trim();
      const isRetroactive = rec.isRetroactive === true;

      const rawStatus = String(rec.status || rec.checkinType || rec.type || '').trim().toLowerCase();
      const isExplicitAbsent =
        rec.isAbsent === true ||
        rawStatus === 'absent' ||
        rawStatus === 'missing' ||
        rawStatus === 'ขาด' ||
        String(rec.statusText || '').includes('ขาด');

      const isLateRecord =
        !isExplicitAbsent && (
          rec.isLate === true ||
          rawStatus === 'late' ||
          rawStatus === 'สาย' ||
          String(rec.statusText || '').includes('สาย')
        );

      const generalNote = (rec.note || rec.remark || rec.detail || '').trim();

      if (isExplicitAbsent) {
        pKeys.forEach((k) => absentDateKeys.add(`${dateStr}__${k}`));

        const descParts = [`สถานะ: ขาดฝึกงาน`];
        if (codeDept) {
          descParts.push(`นศ.: ${studentName} (${codeDept})`);
        } else {
          const classPart = classRoom ? ` (${classRoom})` : '';
          descParts.push(`นศ.: ${studentName}${classPart}`);
        }
        if (locationName) descParts.push(`สถานที่: ${locationName}`);
        if (isValidPersonName(teacherName)) descParts.push(`ครูนิเทศ: ${teacherName}`);
        if (generalNote) descParts.push(`หมายเหตุ: ${generalNote}`);

        absentEvents.push({
          id: `intern_absent_log_${rec.id || Math.random().toString(36).slice(2, 8)}`,
          title: `ขาดฝึกงาน: ${studentName}${locationName ? ` (${locationName})` : ''}`,
          date: dateStr,
          time: 'ทั้งวัน',
          type: 'intern_absent',
          desc: descParts.join(' | '),
          systemSource: 'ขาดฝึกงาน'
        });
        return;
      }

      pKeys.forEach((k) => checkedInDateKeys.add(`${dateStr}__${k}`));

      let statusText = (rec.statusText || statusMap[rawStatus] || rec.status || '').trim();
      if (!statusText) {
        statusText = isLateRecord ? 'มาสาย' : 'มาฝึกงานปกติ';
      }
      if (isRetroactive) {
        statusText += ' (เช็กอินย้อนหลัง)';
      }

      const checkInNote = (rec.checkInNote || '').trim();
      const checkOutNote = (rec.checkOutNote || '').trim();

      const isSupervision = rawStatus === 'visit' || rawStatus === 'supervision';
      const titlePrefix = isSupervision
        ? 'นิเทศฝึกงาน'
        : (isLateRecord
          ? (isRetroactive ? 'มาสายฝึกงาน (ย้อนหลัง)' : 'มาสายฝึกงาน')
          : (isRetroactive ? 'เช็กชื่อฝึกงาน (ย้อนหลัง)' : 'เช็กชื่อฝึกงาน'));
      const locationSuffix = locationName ? ` (${locationName})` : '';

      const descParts = [`สถานะ: ${statusText}`];
      if (codeDept) {
        descParts.push(`นศ.: ${studentName} (${codeDept})`);
      } else {
        const classPart = classRoom ? ` (${classRoom})` : '';
        descParts.push(`นศ.: ${studentName}${classPart}`);
      }
      if (locationName) descParts.push(`สถานที่: ${locationName}`);
      if (checkOutStr) {
        descParts.push(`เวลาเข้า-ออก: ${checkInStr} - ${checkOutStr} น.`);
      } else {
        descParts.push(`เวลาเข้า: ${checkInStr} น. (ยังไม่ลงเวลาออก)`);
      }
      if (isValidPersonName(teacherName)) descParts.push(`ครูนิเทศ: ${teacherName}`);
      if (checkInNote) descParts.push(`หมายเหตุเข้า: ${checkInNote}`);
      if (checkOutNote) descParts.push(`หมายเหตุออก: ${checkOutNote}`);
      if (generalNote && generalNote !== checkInNote && generalNote !== checkOutNote) {
        descParts.push(`หมายเหตุ: ${generalNote}`);
      }

      if (isLateRecord) {
        lateEvents.push({
          id: `intern_late_${rec.id || Math.random().toString(36).slice(2, 8)}`,
          title: `${titlePrefix}: ${studentName}${locationSuffix}`,
          date: dateStr,
          time: checkInStr,
          type: 'intern_late',
          desc: descParts.join(' | '),
          systemSource: 'มาสายฝึกงาน'
        });
      } else {
        checkedInEvents.push({
          id: `intern_${rec.id || Math.random().toString(36).slice(2, 8)}`,
          title: `${titlePrefix}: ${studentName}${locationSuffix}`,
          date: dateStr,
          time: checkInStr,
          type: 'intern',
          desc: descParts.join(' | '),
          systemSource: 'เช็กชื่อฝึกงาน'
        });
      }
    });
  }

  // 2. ประมวลผลรายการลาฝึกงาน (intern_leave_requests -> ม่วง #a855f7)
  const leaveTypeMap = {
    sick: 'ลาป่วย',
    personal: 'ลากิจ',
    business: 'ลากิจ',
    other: 'ลาอื่น ๆ',
    vacation: 'ลาหยุด'
  };

  if (Array.isArray(liveInternLeaveRequests)) {
    liveInternLeaveRequests.forEach((rec) => {
      if (!rec || typeof rec !== 'object') return;
      if (rec.isDeleted === true || rec.deleted === true) return;

      const rawLeaveStatus = String(rec.status || rec.approvalStatus || 'approved').trim().toLowerCase();
      if (rawLeaveStatus === 'rejected' || rawLeaveStatus === 'cancelled' || rawLeaveStatus === 'canceled') {
        return;
      }

      const matchedProfile = findMatchingInternProfile(rec);
      if (!matchedProfile) return;

      const locId = String(rec.locationId || matchedProfile.locationId || '').trim();
      const locObj = locId ? liveInternLocationsMap[locId] : null;

      if (!canCurrentUserViewInternRecord(rec, matchedProfile, locObj)) return;

      const studentName = (getProfileDisplayName(rec) || getProfileDisplayName(matchedProfile)).trim();
      if (!isValidPersonName(studentName)) return;

      let isoDates = [];
      if (Array.isArray(rec.leaveDates) && rec.leaveDates.length > 0) {
        isoDates = rec.leaveDates.map(resolveAnyDateToIso).filter(Boolean);
      } else if (Array.isArray(rec.dates) && rec.dates.length > 0) {
        isoDates = rec.dates.map(resolveAnyDateToIso).filter(Boolean);
      } else {
        const startRaw = rec.startDateKey || rec.startDate || rec.dateKey || rec.date || rec.leaveDate || '';
        const endRaw = rec.endDateKey || rec.endDate || '';
        const startIso = resolveAnyDateToIso(startRaw);
        const endIso = endRaw ? resolveAnyDateToIso(endRaw) : startIso;
        if (startIso) {
          isoDates = expandIsoDateRange(startIso, endIso, 60);
        }
      }

      if (isoDates.length === 0) return;

      const locationName = (
        rec.locationName ||
        rec.companyName ||
        rec.workplaceName ||
        locObj?.name ||
        locObj?.locationName ||
        locObj?.companyName ||
        matchedProfile.locationName ||
        matchedProfile.companyName ||
        ''
      ).trim();

      const codeDept = (rec.internCodeDept || matchedProfile.internCodeDept || '').trim();
      const classRoom = (rec.classRoom || rec.classGroup || matchedProfile.classRoom || matchedProfile.classGroup || '').trim();
      const rawLeaveType = String(rec.leaveType || rec.type || '').trim().toLowerCase();
      const leaveTypeText = (rec.leaveTypeLabel || rec.leaveTypeName || leaveTypeMap[rawLeaveType] || rec.leaveType || 'ลาฝึกงาน').trim();
      const approvalText = rawLeaveStatus === 'pending' ? 'รออนุมัติการลา' : 'ลาแล้ว (อนุมัติ)';
      const reasonText = (rec.reason || rec.note || rec.remark || rec.detail || '').trim();

      const profileKeys = getProfileMatchKeys(matchedProfile, rec);

      isoDates.forEach((dStr) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dStr)) return;
        profileKeys.forEach((k) => leaveDateKeys.add(`${dStr}__${k}`));
        recordEarliestDate(profileKeys, dStr);

        const descParts = [`สถานะ: ${approvalText} (${leaveTypeText})`];
        if (codeDept) {
          descParts.push(`นศ.: ${studentName} (${codeDept})`);
        } else {
          const classPart = classRoom ? ` (${classRoom})` : '';
          descParts.push(`นศ.: ${studentName}${classPart}`);
        }
        if (locationName) descParts.push(`สถานที่: ${locationName}`);
        if (isoDates.length > 1) {
          descParts.push(`ช่วงวันที่ลา: ${formatIsoToShortThai(isoDates[0])} - ${formatIsoToShortThai(isoDates[isoDates.length - 1])}`);
        }
        if (reasonText) descParts.push(`เหตุผล: ${reasonText}`);

        leaveEvents.push({
          id: `intern_leave_${rec.id || Math.random().toString(36).slice(2, 8)}_${dStr}`,
          title: `ลาฝึกงาน (${leaveTypeText}): ${studentName}${locationName ? ` (${locationName})` : ''}`,
          date: dStr,
          time: 'ทั้งวัน',
          type: 'intern_leave',
          desc: descParts.join(' | '),
          systemSource: 'ลาฝึกงาน'
        });
      });
    });
  }

  // 3. ประมวลผล "ขาดฝึกงาน" (intern_absent -> แดง #ef4444) และ "ยังไม่เช็กชื่อ" (intern_pending -> เทา #94a3b8)
  if (liveInternProfilesLoaded && Array.isArray(liveInternProfiles) && liveInternProfiles.length > 0) {
    const now = new Date();
    const todayStr = formatDateKey(now);
    const currentMonthStartStr = formatDateKey(new Date(now.getFullYear(), now.getMonth(), 1));
    const { cutoffTimeStr, workDays } = getResolvedInternCheckinConfig();
    const holidaySet = new Set(holidayEventsList.map(h => h.date));

    const [cutHH, cutMM] = cutoffTimeStr.split(':').map(Number);
    const cutoffDateObj = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      isNaN(cutHH) ? 12 : cutHH,
      isNaN(cutMM) ? 0 : cutMM,
      0,
      0
    );
    const isPastCutoffToday = now >= cutoffDateObj;

    liveInternProfiles.forEach((prof) => {
      if (!prof || typeof prof !== 'object') return;
      if (prof.isDeleted === true || prof.deleted === true) return;

      const profStatus = String(prof.status || '').trim().toLowerCase();
      if (['inactive', 'graduated', 'completed', 'withdrawn', 'cancelled', 'disabled'].includes(profStatus)) {
        return;
      }

      const studentName = getProfileDisplayName(prof);
      if (!isValidPersonName(studentName)) return;

      const locId = String(prof.locationId || '').trim();
      const locObj = locId ? liveInternLocationsMap[locId] : null;

      if (!canCurrentUserViewInternRecord(prof, prof, locObj)) return;

      const pKeys = getProfileMatchKeys(prof);

      const explicitStartIso = prof.startDate ? resolveAnyDateToIso(prof.startDate) : '';
      const explicitEndIso = prof.endDate ? resolveAnyDateToIso(prof.endDate) : '';

      let evalStartIso = explicitStartIso;
      if (!evalStartIso) {
        let earliestFromLogs = '';
        pKeys.forEach((k) => {
          const d = earliestActivityByKey.get(k);
          if (d && (!earliestFromLogs || d < earliestFromLogs)) {
            earliestFromLogs = d;
          }
        });
        const createdIso = prof.createdAt ? resolveAnyDateToIso(prof.createdAt) : '';
        evalStartIso = earliestFromLogs || createdIso || currentMonthStartStr;
      }

      let evalEndIso = todayStr;
      if (explicitEndIso && explicitEndIso < evalEndIso) {
        evalEndIso = explicitEndIso;
      }

      if (!evalStartIso || evalStartIso > evalEndIso) return;

      const locationName = (
        prof.locationName ||
        prof.companyName ||
        locObj?.name ||
        locObj?.locationName ||
        locObj?.companyName ||
        ''
      ).trim();

      const codeDept = (prof.internCodeDept || '').trim();
      const classRoom = (prof.classRoom || prof.classGroup || '').trim();
      const teacherName = (prof.teacherName || prof.supervisorName || locObj?.teacherName || '').trim();

      const candidateDates = expandIsoDateRange(evalStartIso, evalEndIso, 366);

      candidateDates.forEach((dStr) => {
        const [yy, mm, dd] = dStr.split('-').map(Number);
        const dObj = new Date(yy, mm - 1, dd);
        const dow = dObj.getDay();

        if (!workDays.includes(dow) || holidaySet.has(dStr)) return;

        const alreadyCheckedIn = pKeys.some((k) => checkedInDateKeys.has(`${dStr}__${k}`));
        const alreadyOnLeave = pKeys.some((k) => leaveDateKeys.has(`${dStr}__${k}`));
        const alreadyAbsent = pKeys.some((k) => absentDateKeys.has(`${dStr}__${k}`));

        if (alreadyCheckedIn || alreadyOnLeave || alreadyAbsent) return;

        const isToday = dStr === todayStr;

        if (isToday && !isPastCutoffToday) {
          const descParts = [
            `สถานะ: ยังไม่เช็กชื่อ (ยังไม่ถึงเวลาขาด • ตัดขาดเวลา ${cutoffTimeStr} น.)`
          ];
          if (codeDept) {
            descParts.push(`นศ.: ${studentName} (${codeDept})`);
          } else {
            const classPart = classRoom ? ` (${classRoom})` : '';
            descParts.push(`นศ.: ${studentName}${classPart}`);
          }
          if (locationName) descParts.push(`สถานที่: ${locationName}`);
          if (isValidPersonName(teacherName)) descParts.push(`ครูนิเทศ: ${teacherName}`);

          pendingGrayEvents.push({
            id: `intern_pending_${prof.id || Math.random().toString(36).slice(2, 8)}_${dStr}`,
            title: `ยังไม่เช็กชื่อฝึกงาน: ${studentName}${locationName ? ` (${locationName})` : ''}`,
            date: dStr,
            time: `ก่อน ${cutoffTimeStr}`,
            type: 'intern_pending',
            desc: descParts.join(' | '),
            systemSource: 'ยังไม่เช็กชื่อฝึกงาน'
          });
        } else {
          const descParts = [
            `สถานะ: ขาดฝึกงาน (หลัง ${cutoffTimeStr} น. / ตั้งขาด)`
          ];
          if (codeDept) {
            descParts.push(`นศ.: ${studentName} (${codeDept})`);
          } else {
            const classPart = classRoom ? ` (${classRoom})` : '';
            descParts.push(`นศ.: ${studentName}${classPart}`);
          }
          if (locationName) descParts.push(`สถานที่: ${locationName}`);
          if (isValidPersonName(teacherName)) descParts.push(`ครูนิเทศ: ${teacherName}`);

          absentEvents.push({
            id: `intern_absent_${prof.id || Math.random().toString(36).slice(2, 8)}_${dStr}`,
            title: `ขาดฝึกงาน: ${studentName}${locationName ? ` (${locationName})` : ''}`,
            date: dStr,
            time: `หลัง ${cutoffTimeStr}`,
            type: 'intern_absent',
            desc: descParts.join(' | '),
            systemSource: 'ขาดฝึกงาน'
          });
        }
      });
    });
  }

  checkedInEvents.sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
  lateEvents.sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
  leaveEvents.sort((a, b) => b.date.localeCompare(a.date));
  absentEvents.sort((a, b) => b.date.localeCompare(a.date));
  pendingGrayEvents.sort((a, b) => a.title.localeCompare(b.title, 'th'));

  return {
    checkedInEvents,
    lateEvents,
    leaveEvents,
    absentEvents,
    pendingGrayEvents
  };
}

// -------------------------------------------------------------
// แปลงรายการวันหยุดราชการและวันหยุดงานจาก intern_public_holidays (สีเขียวน้ำทะเล #14b8a6)
// -------------------------------------------------------------
function buildHolidayEventsFromFirestore() {
  if (!Array.isArray(livePublicHolidays) || livePublicHolidays.length === 0) return [];

  const events = [];

  livePublicHolidays.forEach((rec) => {
    if (!rec || typeof rec !== 'object') return;
    if (rec.isDeleted === true || rec.deleted === true || rec.isActive === false) return;

    const startRaw =
      rec.startDateKey ||
      rec.startDate ||
      rec.dateKey ||
      rec.date ||
      rec.holidayDate ||
      rec.isoDate ||
      '';
    const endRaw =
      rec.endDateKey ||
      rec.endDate ||
      '';

    const startIso = resolveAnyDateToIso(startRaw);
    if (!startIso) return;

    const endIso = endRaw ? resolveAnyDateToIso(endRaw) : startIso;
    const isoDates = expandIsoDateRange(startIso, endIso, 60);

    const rawTitle = (
      rec.title ||
      rec.name ||
      rec.holidayName ||
      rec.label ||
      rec.subject ||
      'วันหยุด'
    ).trim();

    const rawCategory = String(rec.type || rec.holidayType || rec.category || '').trim().toLowerCase();
    const isWorkHoliday =
      rawCategory.includes('work') ||
      rawCategory.includes('company') ||
      rawCategory.includes('intern') ||
      rawCategory.includes('special') ||
      rawCategory.includes('custom') ||
      rawTitle.includes('วันหยุดงาน') ||
      rawTitle.includes('สถานประกอบการ') ||
      rawTitle.includes('หยุดพิเศษ');

    const sourceLabel = isWorkHoliday ? 'วันหยุดงาน' : 'วันหยุดราชการ';
    const detailText = (rec.description || rec.detail || rec.note || rec.remark || '').trim();
    const rangeNote = isoDates.length > 1
      ? `ช่วงวันที่: ${formatIsoToShortThai(isoDates[0])} - ${formatIsoToShortThai(isoDates[isoDates.length - 1])}`
      : '';

    const descParts = [`ประเภท: ${sourceLabel}`];
    if (rangeNote) descParts.push(rangeNote);
    if (detailText) descParts.push(`รายละเอียด: ${detailText}`);

    isoDates.forEach((dStr) => {
      events.push({
        id: `holiday_${rec.id || Math.random().toString(36).slice(2, 8)}_${dStr}`,
        title: `${sourceLabel}: ${rawTitle}`,
        date: dStr,
        time: 'ทั้งวัน',
        type: 'holiday',
        desc: descParts.join(' | '),
        systemSource: sourceLabel
      });
    });
  });

  return events.sort((a, b) => a.date.localeCompare(b.date));
}

function renderTripSyncQuickBar() {
  const filterGroup = document.querySelector('.filter-chip-group');
  if (!filterGroup) return;

  let syncBar = document.getElementById('tripSyncQuickBar');
  if (!canViewSyncedSchedules()) {
    if (syncBar) syncBar.style.display = 'none';
    return;
  }

  if (!syncBar) {
    syncBar = document.createElement('div');
    syncBar.id = 'tripSyncQuickBar';
    syncBar.style.cssText = 'margin-top: 12px; padding-top: 10px; border-top: 1px dashed var(--border-color); display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 0.8rem;';
    filterGroup.parentElement.appendChild(syncBar);
  }
  syncBar.style.display = 'flex';

  const uniqueTripDates = [...new Set(liveTripEvents.map(e => e.date))].sort();
  const pendingInspectionCount = buildInspectionEventsFromFirestore().length;
  const syncedTasksCount = buildTaskEventsFromAssignedTasks().length;
  const holidayEvents = buildHolidayEventsFromFirestore();
  const { checkedInEvents, lateEvents, leaveEvents, absentEvents, pendingGrayEvents } = buildAllInternAttendanceEvents(holidayEvents);

  const inspectionBadgeHtml = `
    <span style="color: #60a5fa; font-weight: 500; margin-right: 4px;">
      <i class="fa-solid fa-chalkboard-user"></i> ตรวจห้องเรียน (${pendingInspectionCount})
    </span>
  `;

  const tasksBadgeHtml = `
    <span style="color: #eab308; font-weight: 500; margin-right: 4px;">
      <i class="fa-solid fa-list-check"></i> งานมอบหมาย (${syncedTasksCount})
    </span>
  `;

  const internBadgeHtml = checkedInEvents.length > 0 ? `
    <span style="color: #22c55e; font-weight: 500; margin-right: 4px;">
      <i class="fa-solid fa-user-check"></i> เช็กชื่อฝึกงาน (${checkedInEvents.length})
    </span>
  ` : '';

  const internLateBadgeHtml = lateEvents.length > 0 ? `
    <span style="color: #f97316; font-weight: 500; margin-right: 4px;">
      <i class="fa-solid fa-triangle-exclamation"></i> มาสาย (${lateEvents.length})
    </span>
  ` : '';

  const internLeaveBadgeHtml = leaveEvents.length > 0 ? `
    <span style="color: #a855f7; font-weight: 500; margin-right: 4px;">
      <i class="fa-solid fa-file-medical"></i> ลาฝึกงาน (${leaveEvents.length})
    </span>
  ` : '';

  const holidayBadgeHtml = `
    <span style="color: #14b8a6; font-weight: 500; margin-right: 4px;">
      <i class="fa-solid fa-umbrella-beach"></i> วันหยุด (${holidayEvents.length})
    </span>
  `;

  const internAbsentBadgeHtml = absentEvents.length > 0 ? `
    <span style="color: #ef4444; font-weight: 500; margin-right: 4px;">
      <i class="fa-solid fa-user-xmark"></i> ขาดฝึกงาน (${absentEvents.length})
    </span>
  ` : '';

  const internPendingBadgeHtml = pendingGrayEvents.length > 0 ? `
    <span style="color: #94a3b8; font-weight: 500; margin-right: 4px;">
      <i class="fa-regular fa-clock"></i> ยังไม่เช็กชื่อ (${pendingGrayEvents.length})
    </span>
  ` : '';

  if (uniqueTripDates.length === 0) {
    syncBar.innerHTML = `
      ${inspectionBadgeHtml}
      ${tasksBadgeHtml}
      ${internBadgeHtml}
      ${internLateBadgeHtml}
      ${internLeaveBadgeHtml}
      ${holidayBadgeHtml}
      ${internAbsentBadgeHtml}
      ${internPendingBadgeHtml}
    `;
    return;
  }

  const pillsHtml = uniqueTripDates.map(dStr => `
    <button type="button" data-jump-trip-date="${escapeHtml(dStr)}" style="background: rgba(56, 189, 248, 0.14); border: 1px solid rgba(56, 189, 248, 0.45); color: #38bdf8; padding: 3px 10px; border-radius: 999px; font-family: 'Kanit', sans-serif; font-size: 0.76rem; cursor: pointer;">
      <i class="fa-regular fa-calendar"></i> ${escapeHtml(formatIsoToShortThai(dStr))}
    </button>
  `).join('');

  syncBar.innerHTML = `
    ${inspectionBadgeHtml}
    ${tasksBadgeHtml}
    ${internBadgeHtml}
    ${internLateBadgeHtml}
    ${internLeaveBadgeHtml}
    ${holidayBadgeHtml}
    ${internAbsentBadgeHtml}
    ${internPendingBadgeHtml}
    <span style="color: #38bdf8; font-weight: 500;"><i class="fa-solid fa-circle-check"></i> ทัศนศึกษา (${liveTripEvents.length}):</span>
    ${pillsHtml}
  `;

  syncBar.querySelectorAll('button[data-jump-trip-date]').forEach(btn => {
    btn.onclick = () => {
      const targetIso = btn.getAttribute('data-jump-trip-date');
      const [y, m, d] = targetIso.split('-').map(Number);
      currentDate = new Date(y, m - 1, d);
      selectedDateStr = targetIso;
      const tripCheckbox = document.getElementById('filterTrip');
      if (tripCheckbox) tripCheckbox.checked = true;
      combineAllEventsAndRender();
    };
  });
}

function combineAllEventsAndRender() {
  const allowSynced = canViewSyncedSchedules();
  const firestoreInspectionEvents = allowSynced ? buildInspectionEventsFromFirestore() : [];
  const assignedTaskEvents = allowSynced ? buildTaskEventsFromAssignedTasks() : [];
  const holidayEvents = allowSynced ? buildHolidayEventsFromFirestore() : [];
  const { checkedInEvents, lateEvents, leaveEvents, absentEvents, pendingGrayEvents } = allowSynced
    ? buildAllInternAttendanceEvents(holidayEvents)
    : { checkedInEvents: [], lateEvents: [], leaveEvents: [], absentEvents: [], pendingGrayEvents: [] };

  let personalEvents = [];
  try {
    personalEvents = (JSON.parse(localStorage.getItem('user_personal_events')) || []).map(item => ({
      ...item,
      type: 'personal',
      systemSource: 'งานส่วนตัว'
    }));
  } catch (e) { }

  allCombinedEvents = [
    ...holidayEvents,
    ...(allowSynced ? liveTripEvents : []),
    ...firestoreInspectionEvents,
    ...assignedTaskEvents,
    ...checkedInEvents,
    ...lateEvents,
    ...leaveEvents,
    ...absentEvents,
    ...pendingGrayEvents,
    ...personalEvents
  ];
  applyCalendarPermissionsUI();
  renderTripSyncQuickBar();
  renderCalendar();
}

async function startListeningFieldtripSchedule() {
  if (unsubscribeTripListener) {
    unsubscribeTripListener();
    unsubscribeTripListener = null;
  }

  const loader = document.getElementById('globalLoader');
  const docRef = doc(db, "settings", "fieldtrip_schedule");

  try {
    const initialSnap = await getDoc(docRef);
    if (initialSnap.exists()) {
      const days = initialSnap.data().scheduleDays || [];
      localStorage.setItem('fieldtrip_schedule_sync', JSON.stringify(days));
      liveTripEvents = buildTripEventsFromScheduleDays(days);
      combineAllEventsAndRender();
    }
  } catch (err) {
    console.warn("Initial getDoc fieldtrip_schedule warning:", err);
  } finally {
    if (loader) loader.style.display = 'none';
  }

  unsubscribeTripListener = onSnapshot(
    docRef,
    (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        const days = data.scheduleDays || [];
        localStorage.setItem('fieldtrip_schedule_sync', JSON.stringify(days));
        liveTripEvents = buildTripEventsFromScheduleDays(days);
      } else {
        liveTripEvents = [];
      }

      if (loader) loader.style.display = 'none';
      combineAllEventsAndRender();
    },
    (error) => {
      console.warn("Firestore fieldtrip_schedule listener fallback to cache:", error);
      try {
        const cachedDays = JSON.parse(localStorage.getItem('fieldtrip_schedule_sync') || '[]');
        liveTripEvents = buildTripEventsFromScheduleDays(cachedDays);
      } catch (e) {
        liveTripEvents = [];
      }
      if (loader) loader.style.display = 'none';
      combineAllEventsAndRender();
    }
  );
}

async function startListeningClassroomInspection() {
  if (unsubscribeReportsListener) {
    unsubscribeReportsListener();
    unsubscribeReportsListener = null;
  }
  if (unsubscribeTemplateListener) {
    unsubscribeTemplateListener();
    unsubscribeTemplateListener = null;
  }

  const templateDocRef = doc(db, "settings", "room_template");
  const reportsColRef = collection(db, "reports");

  try {
    const [templateSnap, reportsSnap] = await Promise.all([
      getDoc(templateDocRef),
      getDocs(reportsColRef)
    ]);

    if (templateSnap.exists() && templateSnap.data().rooms) {
      liveRoomTemplate = templateSnap.data().rooms;
      localStorage.setItem('inspection_template_sync', JSON.stringify(liveRoomTemplate));
    }

    const initialReports = {};
    reportsSnap.forEach((docItem) => {
      initialReports[docItem.id] = docItem.data();
    });
    liveInspectionReports = initialReports;
    localStorage.setItem('inspection_reports_sync', JSON.stringify(liveInspectionReports));
    combineAllEventsAndRender();
  } catch (err) {
    console.warn("Initial classroom inspection sync warning:", err);
  }

  unsubscribeTemplateListener = onSnapshot(
    templateDocRef,
    (docSnap) => {
      if (docSnap.exists() && docSnap.data().rooms) {
        liveRoomTemplate = docSnap.data().rooms;
        localStorage.setItem('inspection_template_sync', JSON.stringify(liveRoomTemplate));
      } else {
        liveRoomTemplate = {};
      }
      combineAllEventsAndRender();
    },
    (error) => {
      console.warn("Firestore room_template listener warning:", error);
    }
  );

  unsubscribeReportsListener = onSnapshot(
    reportsColRef,
    (querySnap) => {
      const updatedReports = {};
      querySnap.forEach((docItem) => {
        updatedReports[docItem.id] = docItem.data();
      });
      liveInspectionReports = updatedReports;
      localStorage.setItem('inspection_reports_sync', JSON.stringify(liveInspectionReports));
      combineAllEventsAndRender();
    },
    (error) => {
      console.warn("Firestore reports listener fallback to cache:", error);
      try {
        liveInspectionReports = JSON.parse(localStorage.getItem('inspection_reports_sync') || '{}');
      } catch (e) {
        liveInspectionReports = {};
      }
      combineAllEventsAndRender();
    }
  );
}

async function startListeningAssignedTasks() {
  if (unsubscribeTasksListener) {
    unsubscribeTasksListener();
    unsubscribeTasksListener = null;
  }

  const tasksQuery = query(collection(db, "assigned_tasks"), orderBy("createdAt", "desc"));

  try {
    const initialSnap = await getDocs(tasksQuery);
    const initialList = [];
    initialSnap.forEach((docItem) => {
      initialList.push({ id: docItem.id, ...docItem.data() });
    });
    liveAssignedTasks = initialList;
    localStorage.setItem('assigned_tasks_sync', JSON.stringify(liveAssignedTasks));
    combineAllEventsAndRender();
  } catch (err) {
    console.warn("Initial assigned_tasks sync warning:", err);
  }

  unsubscribeTasksListener = onSnapshot(
    tasksQuery,
    (querySnap) => {
      const updatedList = [];
      querySnap.forEach((docItem) => {
        updatedList.push({ id: docItem.id, ...docItem.data() });
      });
      liveAssignedTasks = updatedList;
      localStorage.setItem('assigned_tasks_sync', JSON.stringify(liveAssignedTasks));
      combineAllEventsAndRender();
    },
    (error) => {
      console.warn("Firestore assigned_tasks listener fallback to cache:", error);
      try {
        liveAssignedTasks = JSON.parse(localStorage.getItem('assigned_tasks_sync') || '[]');
      } catch (e) {
        liveAssignedTasks = [];
      }
      combineAllEventsAndRender();
    }
  );
}

// ซิงค์ทะเบียนนักศึกษาฝึกงาน (intern_profiles)
async function startListeningInternProfiles() {
  if (unsubscribeInternProfilesListener) {
    unsubscribeInternProfilesListener();
    unsubscribeInternProfilesListener = null;
  }

  const colRef = collection(db, "intern_profiles");

  try {
    const initialSnap = await getDocs(colRef);
    const initialList = [];
    initialSnap.forEach((docItem) => {
      initialList.push({ id: docItem.id, ...docItem.data() });
    });
    liveInternProfiles = initialList;
    liveInternProfilesLoaded = true;
    localStorage.setItem('intern_profiles_sync', JSON.stringify(liveInternProfiles));
    combineAllEventsAndRender();
  } catch (err) {
    console.warn("Initial intern_profiles sync warning:", err);
  }

  unsubscribeInternProfilesListener = onSnapshot(
    colRef,
    (querySnap) => {
      const updatedList = [];
      querySnap.forEach((docItem) => {
        updatedList.push({ id: docItem.id, ...docItem.data() });
      });
      liveInternProfiles = updatedList;
      liveInternProfilesLoaded = true;
      localStorage.setItem('intern_profiles_sync', JSON.stringify(liveInternProfiles));
      combineAllEventsAndRender();
    },
    (error) => {
      console.warn("Firestore intern_profiles listener fallback to cache:", error);
      try {
        liveInternProfiles = JSON.parse(localStorage.getItem('intern_profiles_sync') || '[]');
        liveInternProfilesLoaded = true;
      } catch (e) {
        liveInternProfiles = [];
      }
      combineAllEventsAndRender();
    }
  );
}

// ซิงค์สถานที่ฝึกงาน (intern_locations)
async function startListeningInternLocations() {
  if (unsubscribeInternLocationsListener) {
    unsubscribeInternLocationsListener();
    unsubscribeInternLocationsListener = null;
  }

  const colRef = collection(db, "intern_locations");

  try {
    const initialSnap = await getDocs(colRef);
    const initialMap = {};
    initialSnap.forEach((docItem) => {
      initialMap[docItem.id] = { id: docItem.id, ...docItem.data() };
    });
    liveInternLocationsMap = initialMap;
    localStorage.setItem('intern_locations_sync', JSON.stringify(liveInternLocationsMap));
    combineAllEventsAndRender();
  } catch (err) {
    console.warn("Initial intern_locations sync warning:", err);
  }

  unsubscribeInternLocationsListener = onSnapshot(
    colRef,
    (querySnap) => {
      const updatedMap = {};
      querySnap.forEach((docItem) => {
        updatedMap[docItem.id] = { id: docItem.id, ...docItem.data() };
      });
      liveInternLocationsMap = updatedMap;
      localStorage.setItem('intern_locations_sync', JSON.stringify(liveInternLocationsMap));
      combineAllEventsAndRender();
    },
    (error) => {
      console.warn("Firestore intern_locations listener fallback to cache:", error);
      try {
        liveInternLocationsMap = JSON.parse(localStorage.getItem('intern_locations_sync') || '{}');
      } catch (e) {
        liveInternLocationsMap = {};
      }
      combineAllEventsAndRender();
    }
  );
}

// ซิงค์ตั้งค่าการเช็กชื่อฝึกงาน (intern_checkin_settings) เพื่ออ่านเวลาตัดขาด
async function startListeningInternCheckinSettings() {
  if (unsubscribeInternSettingsListener) {
    unsubscribeInternSettingsListener();
    unsubscribeInternSettingsListener = null;
  }

  const colRef = collection(db, "intern_checkin_settings");

  const mergeSettingsDocs = (snap) => {
    const merged = {};
    snap.forEach((docItem) => {
      Object.assign(merged, docItem.data() || {});
    });
    liveInternCheckinSettings = merged;
    localStorage.setItem('intern_checkin_settings_sync', JSON.stringify(liveInternCheckinSettings));
    combineAllEventsAndRender();
  };

  try {
    const initialSnap = await getDocs(colRef);
    mergeSettingsDocs(initialSnap);
  } catch (err) {
    console.warn("Initial intern_checkin_settings sync warning:", err);
  }

  unsubscribeInternSettingsListener = onSnapshot(
    colRef,
    (querySnap) => {
      mergeSettingsDocs(querySnap);
    },
    (error) => {
      console.warn("Firestore intern_checkin_settings listener fallback to cache:", error);
      try {
        liveInternCheckinSettings = JSON.parse(localStorage.getItem('intern_checkin_settings_sync') || '{}');
      } catch (e) {
        liveInternCheckinSettings = {};
      }
      combineAllEventsAndRender();
    }
  );
}

// ซิงค์บันทึกเช็กชื่อฝึกงานทั้งหมดรวมเช็กอินเก่า/ย้อนหลัง (intern_checkin_logs)
async function startListeningInternCheckinLogs() {
  if (unsubscribeInternLogsListener) {
    unsubscribeInternLogsListener();
    unsubscribeInternLogsListener = null;
  }

  const colRef = collection(db, "intern_checkin_logs");

  try {
    const initialSnap = await getDocs(colRef);
    const initialList = [];
    initialSnap.forEach((docItem) => {
      initialList.push({ id: docItem.id, ...docItem.data() });
    });
    liveInternCheckinLogs = initialList;
    localStorage.setItem('intern_checkin_logs_sync', JSON.stringify(liveInternCheckinLogs));
    combineAllEventsAndRender();
  } catch (err) {
    console.warn("Initial intern_checkin_logs sync warning:", err);
  }

  unsubscribeInternLogsListener = onSnapshot(
    colRef,
    (querySnap) => {
      const updatedList = [];
      querySnap.forEach((docItem) => {
        updatedList.push({ id: docItem.id, ...docItem.data() });
      });
      liveInternCheckinLogs = updatedList;
      localStorage.setItem('intern_checkin_logs_sync', JSON.stringify(liveInternCheckinLogs));
      combineAllEventsAndRender();
    },
    (error) => {
      console.warn("Firestore intern_checkin_logs listener fallback to cache:", error);
      try {
        liveInternCheckinLogs = JSON.parse(localStorage.getItem('intern_checkin_logs_sync') || '[]');
      } catch (e) {
        liveInternCheckinLogs = [];
      }
      combineAllEventsAndRender();
    }
  );
}

// ซิงค์รายการใบลาฝึกงาน (intern_leave_requests)
async function startListeningInternLeaveRequests() {
  if (unsubscribeInternLeavesListener) {
    unsubscribeInternLeavesListener();
    unsubscribeInternLeavesListener = null;
  }

  const colRef = collection(db, "intern_leave_requests");

  try {
    const initialSnap = await getDocs(colRef);
    const initialList = [];
    initialSnap.forEach((docItem) => {
      initialList.push({ id: docItem.id, ...docItem.data() });
    });
    liveInternLeaveRequests = initialList;
    localStorage.setItem('intern_leave_requests_sync', JSON.stringify(liveInternLeaveRequests));
    combineAllEventsAndRender();
  } catch (err) {
    console.warn("Initial intern_leave_requests sync warning:", err);
  }

  unsubscribeInternLeavesListener = onSnapshot(
    colRef,
    (querySnap) => {
      const updatedList = [];
      querySnap.forEach((docItem) => {
        updatedList.push({ id: docItem.id, ...docItem.data() });
      });
      liveInternLeaveRequests = updatedList;
      localStorage.setItem('intern_leave_requests_sync', JSON.stringify(liveInternLeaveRequests));
      combineAllEventsAndRender();
    },
    (error) => {
      console.warn("Firestore intern_leave_requests listener fallback to cache:", error);
      try {
        liveInternLeaveRequests = JSON.parse(localStorage.getItem('intern_leave_requests_sync') || '[]');
      } catch (e) {
        liveInternLeaveRequests = [];
      }
      combineAllEventsAndRender();
    }
  );
}

// ซิงค์วันหยุดราชการและวันหยุดงาน (intern_public_holidays)
async function startListeningPublicHolidays() {
  if (unsubscribeHolidaysListener) {
    unsubscribeHolidaysListener();
    unsubscribeHolidaysListener = null;
  }

  const colRef = collection(db, "intern_public_holidays");

  try {
    const initialSnap = await getDocs(colRef);
    const initialList = [];
    initialSnap.forEach((docItem) => {
      initialList.push({ id: docItem.id, ...docItem.data() });
    });
    livePublicHolidays = initialList;
    localStorage.setItem('intern_public_holidays_sync', JSON.stringify(livePublicHolidays));
    combineAllEventsAndRender();
  } catch (err) {
    console.warn("Initial intern_public_holidays sync warning:", err);
  }

  unsubscribeHolidaysListener = onSnapshot(
    colRef,
    (querySnap) => {
      const updatedList = [];
      querySnap.forEach((docItem) => {
        updatedList.push({ id: docItem.id, ...docItem.data() });
      });
      livePublicHolidays = updatedList;
      localStorage.setItem('intern_public_holidays_sync', JSON.stringify(livePublicHolidays));
      combineAllEventsAndRender();
    },
    (error) => {
      console.warn("Firestore intern_public_holidays listener fallback to cache:", error);
      try {
        livePublicHolidays = JSON.parse(localStorage.getItem('intern_public_holidays_sync') || '[]');
      } catch (e) {
        livePublicHolidays = [];
      }
      combineAllEventsAndRender();
    }
  );
}

function getFilteredEvents() {
  const allowSynced = canViewSyncedSchedules();
  const showInsp = allowSynced && (document.getElementById('filterInspection')?.checked ?? true);
  const showTrip = allowSynced && (document.getElementById('filterTrip')?.checked ?? true);
  const showTask = allowSynced && (document.getElementById('filterTasks')?.checked ?? true);
  const showIntern = allowSynced && (document.getElementById('filterIntern')?.checked ?? true);
  const showInternLate = allowSynced && (document.getElementById('filterInternLate')?.checked ?? true);
  const showInternLeave = allowSynced && (document.getElementById('filterInternLeave')?.checked ?? true);
  const showHoliday = allowSynced && (document.getElementById('filterHoliday')?.checked ?? true);
  const showInternAbsent = allowSynced && (document.getElementById('filterInternAbsent')?.checked ?? true);
  const showInternPending = allowSynced && (document.getElementById('filterInternPending')?.checked ?? true);
  const showPersonal = document.getElementById('filterPersonal')?.checked ?? true;

  return allCombinedEvents.filter(e => {
    if (e.type === 'inspection' && !showInsp) return false;
    if (e.type === 'trip' && !showTrip) return false;
    if (e.type === 'task' && !showTask) return false;
    if (e.type === 'intern' && !showIntern) return false;
    if (e.type === 'intern_late' && !showInternLate) return false;
    if (e.type === 'intern_leave' && !showInternLeave) return false;
    if (e.type === 'holiday' && !showHoliday) return false;
    if (e.type === 'intern_absent' && !showInternAbsent) return false;
    if (e.type === 'intern_pending' && !showInternPending) return false;
    if (e.type === 'personal' && !showPersonal) return false;
    return true;
  });
}

function renderCalendar() {
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const monthYearElem = document.getElementById('calendarMonthYear');
  if (monthYearElem) {
    monthYearElem.textContent = `${monthNamesTH[month]} ${year + 543}`;
  }

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const container = document.getElementById('calendarDaysContainer');
  if (!container) return;
  container.innerHTML = '';

  for (let i = 0; i < firstDay; i++) {
    const emptyCell = document.createElement('div');
    emptyCell.className = 'cal-day empty';
    container.appendChild(emptyCell);
  }

  const todayStr = formatDateKey(new Date());
  const activeEvents = getFilteredEvents();

  const dotColorMap = {
    inspection: '#3b82f6',
    trip: '#38bdf8',
    task: '#eab308',
    intern: '#22c55e',
    intern_late: '#f97316',
    intern_leave: '#a855f7',
    holiday: '#14b8a6',
    intern_absent: '#ef4444',
    intern_pending: '#94a3b8',
    personal: '#6366f1'
  };

  for (let d = 1; d <= daysInMonth; d++) {
    const dayObj = new Date(year, month, d);
    const dateStr = formatDateKey(dayObj);

    const dayCell = document.createElement('div');
    dayCell.className = 'cal-day';
    if (dateStr === todayStr) dayCell.classList.add('today');
    if (dateStr === selectedDateStr) dayCell.classList.add('selected');

    const dayEvents = activeEvents.filter(e => e.date === dateStr);
    let dotHtml = '';
    if (dayEvents.length > 0) {
      dayCell.classList.add('has-events');
      if (dayEvents.some(e => e.type === 'holiday')) {
        dayCell.classList.add('has-holiday');
      }

      const uniqueTypes = [...new Set(dayEvents.map(e => e.type))];
      dotHtml = `<div class="event-dots">${uniqueTypes.slice(0, 8).map(t => {
        const bgHex = dotColorMap[t] || '#6366f1';
        return `<span class="dot ${escapeHtml(t)}" style="background: ${bgHex};"></span>`;
      }).join('')}</div>`;
    }

    dayCell.innerHTML = `<span class="day-num">${d}</span>${dotHtml}`;
    dayCell.onclick = () => {
      selectedDateStr = dateStr;
      renderCalendar();
    };

    container.appendChild(dayCell);
  }

  renderEventsList();
}

function renderEventsList() {
  const container = document.getElementById('selectedDateEventsList');
  const titleElem = document.getElementById('selectedDateTitle');
  const badgeElem = document.getElementById('eventCountBadge');
  if (!container) return;

  const [y, m, d] = selectedDateStr.split('-');
  const formattedTH = `${parseInt(d, 10)} ${monthNamesTH[parseInt(m, 10) - 1]} ${parseInt(y, 10) + 543}`;

  if (titleElem) titleElem.innerHTML = `<i class="fa-regular fa-calendar-check"></i> งานวันที่ ${formattedTH}`;

  const activeEvents = getFilteredEvents();
  const matchedEvents = activeEvents.filter(e => e.date === selectedDateStr);
  if (badgeElem) badgeElem.textContent = `${matchedEvents.length} รายการ`;

  container.innerHTML = '';

  if (matchedEvents.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: 28px 12px; color: var(--text-muted); font-size: 0.9rem;">
        <i class="fa-regular fa-calendar-xmark" style="font-size: 2rem; margin-bottom: 8px; display: block; opacity: 0.7;"></i>
        ไม่มีรายการงานในวันนี้
      </div>
    `;
    return;
  }

  const allowModifyPersonal = canAddCalendarEvent();

  matchedEvents.forEach(evt => {
    const typeLabel = evt.systemSource || 'งานส่วนตัว';
    const typeClass = `type-${evt.type}`;
    const isRemovable = evt.type === 'personal' && allowModifyPersonal;
    const isTaskEvt = evt.type === 'task';
    const isInternEvt = evt.type === 'intern';
    const isInternLateEvt = evt.type === 'intern_late';
    const isInternLeaveEvt = evt.type === 'intern_leave';
    const isInternAbsentEvt = evt.type === 'intern_absent';
    const isInternPendingEvt = evt.type === 'intern_pending';
    const isHolidayEvt = evt.type === 'holiday';
    const isInspectionEvt = evt.type === 'inspection';

    let tagInlineStyle = '';
    let cardBorderColor = '';
    let titleTextColor = 'var(--text-heading)';

    if (isTaskEvt) {
      tagInlineStyle = ' style="background: rgba(234, 179, 8, 0.16); color: #facc15; border: 1px solid rgba(234, 179, 8, 0.38);"';
    } else if (isInternEvt) {
      // เช็กชื่อฝึกงาน (ปกติ) -> สีเขียว #22c55e
      tagInlineStyle = ' style="background: rgba(34, 197, 94, 0.16); color: #4ade80; border: 1px solid rgba(34, 197, 94, 0.42);"';
      cardBorderColor = 'rgba(34, 197, 94, 0.35)';
    } else if (isInternLateEvt) {
      // มาสายฝึกงาน -> สีส้ม #f97316
      tagInlineStyle = ' style="background: rgba(249, 115, 22, 0.16); color: #fb923c; border: 1px solid rgba(249, 115, 22, 0.42);"';
      cardBorderColor = 'rgba(249, 115, 22, 0.4)';
      titleTextColor = '#fb923c';
    } else if (isInternLeaveEvt) {
      // ลาฝึกงาน -> สีม่วง #a855f7
      tagInlineStyle = ' style="background: rgba(168, 85, 247, 0.16); color: #c084fc; border: 1px solid rgba(168, 85, 247, 0.42);"';
      cardBorderColor = 'rgba(168, 85, 247, 0.38)';
    } else if (isHolidayEvt) {
      // วันหยุดฝึกงาน / ราชการ -> สีเขียวน้ำทะเล #14b8a6
      tagInlineStyle = ' style="background: rgba(20, 184, 166, 0.16); color: #2dd4bf; border: 1px solid rgba(20, 184, 166, 0.42);"';
      cardBorderColor = 'rgba(20, 184, 166, 0.4)';
    } else if (isInternAbsentEvt) {
      // ขาดฝึกงาน -> สีแดง #ef4444
      tagInlineStyle = ' style="background: rgba(239, 68, 68, 0.16); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.42);"';
      cardBorderColor = 'rgba(239, 68, 68, 0.45)';
      titleTextColor = '#f87171';
    } else if (isInternPendingEvt) {
      // ยังไม่เช็กชื่อ -> สีเทา #94a3b8
      tagInlineStyle = ' style="background: rgba(148, 163, 184, 0.16); color: #94a3b8; border: 1px solid rgba(148, 163, 184, 0.42);"';
      cardBorderColor = 'rgba(148, 163, 184, 0.38)';
      titleTextColor = '#94a3b8';
    }

    const timeDisplay = evt.time === 'ทั้งวัน' ? 'ทั้งวัน' : `${evt.time} น.`;

    const item = document.createElement('div');
    item.className = 'event-item-card';
    if (cardBorderColor) {
      item.style.borderColor = cardBorderColor;
    }

    item.innerHTML = `
      <div class="event-item-header">
        <span class="event-type-tag ${escapeHtml(typeClass)}"${tagInlineStyle}>${escapeHtml(typeLabel)}</span>
        <span class="event-time"><i class="fa-regular fa-clock"></i> ${escapeHtml(timeDisplay)}</span>
      </div>
      <h4 style="font-size: 0.96rem; font-weight: 500; margin: 7px 0 4px 0; color: ${titleTextColor};">${escapeHtml(evt.title)}</h4>
      ${evt.desc ? `<p style="font-size: 0.84rem; color: var(--text-muted); margin: 0;">${escapeHtml(evt.desc)}</p>` : ''}

      ${isInspectionEvt ? `
      <div style="text-align: right; margin-top: 8px;">
        <a href="inspection.html" class="btn btn-outline" style="padding: 4px 10px; font-size: 0.78rem; text-decoration: none; display: inline-flex; align-items: center; gap: 5px;">
          <i class="fa-solid fa-arrow-up-right-from-square"></i> ไปหน้าตรวจห้องเรียน
        </a>
      </div>` : ''}

      ${isTaskEvt ? `
      <div style="text-align: right; margin-top: 8px;">
        <a href="tasks.html" class="btn btn-outline" style="padding: 4px 10px; font-size: 0.78rem; text-decoration: none; display: inline-flex; align-items: center; gap: 5px;">
          <i class="fa-solid fa-arrow-up-right-from-square"></i> เปิดดูในระบบติดตามงาน
        </a>
      </div>` : ''}

      ${(isInternEvt || isInternLateEvt || isInternLeaveEvt || isInternAbsentEvt || isInternPendingEvt || isHolidayEvt) ? `
      <div style="text-align: right; margin-top: 8px;">
        <a href="intern_checkin.html" class="btn btn-outline" style="padding: 4px 10px; font-size: 0.78rem; text-decoration: none; display: inline-flex; align-items: center; gap: 5px;">
          <i class="fa-solid fa-arrow-up-right-from-square"></i> เปิดดูในระบบเช็กชื่อฝึกงาน
        </a>
      </div>` : ''}

      ${isRemovable ? `
      <div style="text-align: right; margin-top: 8px;">
        <button type="button" class="btn btn-danger btn-reset" data-id="${escapeHtml(evt.id)}" style="padding: 4px 10px; font-size: 0.78rem;">
          <i class="fa-solid fa-trash"></i> ลบงานนี้
        </button>
      </div>` : ''}
    `;

    if (isRemovable) {
      const delBtn = item.querySelector('.btn-reset');
      if (delBtn) {
        delBtn.onclick = async (e) => {
          if (blockImpersonationWrite("ลบรายการงานส่วนตัว")) return;
          const evtId = e.currentTarget.getAttribute('data-id');
          const confirmed = await showCalPopup({
            title: 'ยืนยันการลบงาน',
            message: `ต้องการลบงาน "${evt.title}" ใช่หรือไม่?`,
            type: 'danger',
            isConfirm: true,
            confirmText: 'ลบงานนี้',
            cancelText: 'ยกเลิก'
          });
          if (confirmed) {
            let personalList = JSON.parse(localStorage.getItem('user_personal_events')) || [];
            personalList = personalList.filter(x => x.id !== evtId);
            localStorage.setItem('user_personal_events', JSON.stringify(personalList));
            combineAllEventsAndRender();
          }
        };
      }
    }

    container.appendChild(item);
  });
}

function updateUserProfilePillUI(isLoggedIn, displayName) {
  const loginTriggerBtn = document.getElementById('loginTriggerBtn');
  if (!loginTriggerBtn) return;

  if (isLoggedIn) {
    loginTriggerBtn.classList.add('logged-in');
    loginTriggerBtn.title = isImpersonatingMode() ? 'โหมดดูอย่างเดียว' : 'คลิกเพื่อออกจากระบบ';
    loginTriggerBtn.innerHTML = `<i class="fa-solid fa-right-from-bracket"></i> <span id="userRoleText">${escapeHtml(displayName)} (ออกจากระบบ)</span>`;
  } else {
    loginTriggerBtn.classList.remove('logged-in');
    loginTriggerBtn.title = 'เข้าสู่ระบบ';
    loginTriggerBtn.innerHTML = `<i class="fa-solid fa-user-check"></i> <span id="userRoleText">เข้าสู่ระบบ</span>`;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  let isAuthReadyChecked = false;
  let authGraceTimer = null;

  ensureImpersonationBanner();

  if (SCHOOL_INFO?.name) {
    const schoolNameDisplay = document.getElementById('schoolNameDisplay');
    if (schoolNameDisplay) {
      schoolNameDisplay.textContent = SCHOOL_INFO.name;
    }
  }

  const initialLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true' || isImpersonatingMode();
  const initialName = localStorage.getItem('inspectorName') || 'ผู้ใช้งาน';
  updateUserProfilePillUI(initialLoggedIn, initialName);

  try {
    const cachedDays = JSON.parse(localStorage.getItem('fieldtrip_schedule_sync') || '[]');
    liveTripEvents = buildTripEventsFromScheduleDays(cachedDays);
  } catch (e) { }
  try {
    liveAssignedTasks = JSON.parse(localStorage.getItem('assigned_tasks_sync') || '[]');
  } catch (e) { }
  try {
    const cachedProfiles = JSON.parse(localStorage.getItem('intern_profiles_sync') || '[]');
    if (Array.isArray(cachedProfiles) && cachedProfiles.length > 0) {
      liveInternProfiles = cachedProfiles;
      liveInternProfilesLoaded = true;
    }
  } catch (e) { }
  try {
    liveInternLocationsMap = JSON.parse(localStorage.getItem('intern_locations_sync') || '{}');
  } catch (e) { }
  try {
    liveInternCheckinSettings = JSON.parse(localStorage.getItem('intern_checkin_settings_sync') || '{}');
  } catch (e) { }
  try {
    liveInternCheckinLogs = JSON.parse(localStorage.getItem('intern_checkin_logs_sync') || '[]');
  } catch (e) { }
  try {
    liveInternLeaveRequests = JSON.parse(localStorage.getItem('intern_leave_requests_sync') || '[]');
  } catch (e) { }
  try {
    livePublicHolidays = JSON.parse(localStorage.getItem('intern_public_holidays_sync') || '[]');
  } catch (e) { }
  combineAllEventsAndRender();

  startListeningFieldtripSchedule();
  startListeningClassroomInspection();
  startListeningAssignedTasks();
  startListeningInternProfiles();
  startListeningInternLocations();
  startListeningInternCheckinSettings();
  startListeningInternCheckinLogs();
  startListeningInternLeaveRequests();
  startListeningPublicHolidays();

  setInterval(() => {
    combineAllEventsAndRender();
  }, 60000);

  onAuthStateChanged(auth, async (user) => {
    if (!isAuthReadyChecked && typeof auth.authStateReady === "function") {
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

    let isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true' || isImpersonatingMode();
    let name = localStorage.getItem('inspectorName') || 'ผู้ใช้งาน';

    if (user || isImpersonatingMode()) {
      isLoggedIn = true;
      if (user) {
        localStorage.setItem('isInspectorLoggedIn', 'true');
      }
      try {
        const targetUid = (isImpersonatingMode() && localStorage.getItem('impersonatedUserId'))
          ? localStorage.getItem('impersonatedUserId')
          : user?.uid;
        if (targetUid) {
          const userDoc = await getDoc(doc(db, "users", targetUid));
          if (userDoc.exists()) {
            const uData = userDoc.data();
            name = uData.name || name;
            localStorage.setItem('inspectorName', name);
            if (uData.role) localStorage.setItem('userRole', uData.role);
            if (Array.isArray(uData.assignedRooms)) {
              localStorage.setItem('assignedRooms', JSON.stringify(uData.assignedRooms));
            }
            localStorage.setItem('noAssignedRooms', String(uData.noAssignedRooms === true && (!uData.assignedRooms || uData.assignedRooms.length === 0)));
            if (uData.permissions && typeof uData.permissions === 'object') {
              localStorage.setItem('userPermissions', JSON.stringify(uData.permissions));
            }
          }
        }
      } catch (e) { }

      updateUserProfilePillUI(isLoggedIn, name);
      combineAllEventsAndRender();
      startListeningFieldtripSchedule();
      startListeningClassroomInspection();
      startListeningAssignedTasks();
      startListeningInternProfiles();
      startListeningInternLocations();
      startListeningInternCheckinSettings();
      startListeningInternCheckinLogs();
      startListeningInternLeaveRequests();
      startListeningPublicHolidays();
    } else {
      if (isLoggedIn) {
        authGraceTimer = setTimeout(() => {
          if (!auth.currentUser && !isImpersonatingMode()) {
            localStorage.setItem('isInspectorLoggedIn', 'false');
            updateUserProfilePillUI(false, '');
            combineAllEventsAndRender();
          }
        }, 3000);
      } else {
        updateUserProfilePillUI(false, '');
        combineAllEventsAndRender();
        startListeningFieldtripSchedule();
        startListeningClassroomInspection();
        startListeningAssignedTasks();
        startListeningInternProfiles();
        startListeningInternLocations();
        startListeningInternCheckinSettings();
        startListeningInternCheckinLogs();
        startListeningInternLeaveRequests();
        startListeningPublicHolidays();
      }
    }
  });

  const loginTriggerBtn = document.getElementById('loginTriggerBtn');
  if (loginTriggerBtn) {
    loginTriggerBtn.addEventListener('click', async (e) => {
      if (isImpersonatingMode()) {
        e.preventDefault();
        const targetName = localStorage.getItem('inspectorName') || 'ผู้ใช้งาน';
        await showCalPopup({
          title: 'โหมดดูอย่างเดียว',
          message: `กำลังทดสอบสิทธิ์ในฐานะ: ${targetName}\nกรุณากดปุ่ม "กลับสู่โหมดแอดมิน" ที่แถบด้านบนแทนการออกจากระบบครับ`,
          type: 'lock'
        });
        return;
      }

      const isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
      if (isLoggedIn) {
        e.preventDefault();
        const confirmed = await showCalPopup({
          title: 'ออกจากระบบ',
          message: 'คุณต้องการออกจากระบบใช่หรือไม่?',
          type: 'warning',
          isConfirm: true,
          confirmText: 'ออกจากระบบ',
          cancelText: 'ยกเลิก'
        });
        if (confirmed) {
          localStorage.setItem('isInspectorLoggedIn', 'false');
          localStorage.setItem('userRole', 'guest');
          localStorage.setItem('isApproved', 'false');
          localStorage.removeItem('inspectorName');
          localStorage.removeItem('username');
          localStorage.removeItem('assignedRooms');
          localStorage.removeItem('noAssignedRooms');
          localStorage.removeItem('userPermissions');
          localStorage.removeItem('allowedServices');
          localStorage.removeItem('isImpersonating');
          sessionStorage.removeItem('isImpersonating');
          localStorage.removeItem('impersonatedUserId');
          localStorage.removeItem('adminBackupSession');

          try {
            await signOut(auth);
          } catch (_) {}

          window.location.href = '../index.html';
        }
      }
    });
  }

  window.addEventListener('storage', (e) => {
    if (e.key === 'fieldtrip_schedule_sync') {
      try {
        const updatedDays = JSON.parse(e.newValue || '[]');
        liveTripEvents = buildTripEventsFromScheduleDays(updatedDays);
        combineAllEventsAndRender();
      } catch (err) { }
    } else if (e.key === 'inspection_reports_sync') {
      try {
        liveInspectionReports = JSON.parse(e.newValue || '{}');
        combineAllEventsAndRender();
      } catch (err) { }
    } else if (e.key === 'inspection_template_sync') {
      try {
        liveRoomTemplate = JSON.parse(e.newValue || '{}');
        combineAllEventsAndRender();
      } catch (err) { }
    } else if (e.key === 'assigned_tasks_sync') {
      try {
        liveAssignedTasks = JSON.parse(e.newValue || '[]');
        combineAllEventsAndRender();
      } catch (err) { }
    } else if (e.key === 'intern_profiles_sync') {
      try {
        liveInternProfiles = JSON.parse(e.newValue || '[]');
        liveInternProfilesLoaded = true;
        combineAllEventsAndRender();
      } catch (err) { }
    } else if (e.key === 'intern_locations_sync') {
      try {
        liveInternLocationsMap = JSON.parse(e.newValue || '{}');
        combineAllEventsAndRender();
      } catch (err) { }
    } else if (e.key === 'intern_checkin_settings_sync') {
      try {
        liveInternCheckinSettings = JSON.parse(e.newValue || '{}');
        combineAllEventsAndRender();
      } catch (err) { }
    } else if (e.key === 'intern_checkin_logs_sync') {
      try {
        liveInternCheckinLogs = JSON.parse(e.newValue || '[]');
        combineAllEventsAndRender();
      } catch (err) { }
    } else if (e.key === 'intern_leave_requests_sync') {
      try {
        liveInternLeaveRequests = JSON.parse(e.newValue || '[]');
        combineAllEventsAndRender();
      } catch (err) { }
    } else if (e.key === 'intern_public_holidays_sync') {
      try {
        livePublicHolidays = JSON.parse(e.newValue || '[]');
        combineAllEventsAndRender();
      } catch (err) { }
    } else if (
      e.key === 'userPermissions' ||
      e.key === 'isImpersonating' ||
      e.key === 'inspectorName' ||
      e.key === 'assignedRooms' ||
      e.key === 'noAssignedRooms'
    ) {
      combineAllEventsAndRender();
    }
  });

  window.addEventListener('appProfileUpdated', () => {
    combineAllEventsAndRender();
  });

  const prevMonthBtn = document.getElementById('prevMonthBtn');
  if (prevMonthBtn) {
    prevMonthBtn.onclick = () => {
      currentDate.setMonth(currentDate.getMonth() - 1);
      combineAllEventsAndRender();
    };
  }

  const nextMonthBtn = document.getElementById('nextMonthBtn');
  if (nextMonthBtn) {
    nextMonthBtn.onclick = () => {
      currentDate.setMonth(currentDate.getMonth() + 1);
      combineAllEventsAndRender();
    };
  }

  const todayBtn = document.getElementById('todayBtn');
  if (todayBtn) {
    todayBtn.onclick = () => {
      currentDate = new Date();
      selectedDateStr = formatDateKey(new Date());
      combineAllEventsAndRender();
    };
  }

  ['filterInspection', 'filterTrip', 'filterTasks', 'filterIntern', 'filterInternLate', 'filterInternLeave', 'filterHoliday', 'filterInternAbsent', 'filterInternPending', 'filterPersonal'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.onchange = () => renderCalendar();
  });

  const modal = document.getElementById('eventModal');
  const openAddEventModalBtn = document.getElementById('openAddEventModalBtn');
  if (openAddEventModalBtn && modal) {
    openAddEventModalBtn.onclick = async () => {
      if (blockImpersonationWrite("เพิ่มงานส่วนตัว")) return;
      if (!canAddCalendarEvent()) {
        await showCalPopup({
          title: 'ไม่มีสิทธิ์เข้าถึง',
          message: 'บัญชีของคุณไม่ได้รับสิทธิ์เพิ่มรายการงานบนปฏิทิน',
          type: 'warning'
        });
        return;
      }
      const dateInput = document.getElementById('eventDateInput');
      if (dateInput) dateInput.value = selectedDateStr;
      modal.style.display = 'flex';
      modal.classList.add('active');
    };
  }

  const closeModal = () => {
    if (modal) {
      modal.style.display = 'none';
      modal.classList.remove('active');
    }
  };
  const closeEventModal = document.getElementById('closeEventModal');
  const closeEventModalBtn = document.getElementById('closeEventModalBtn');
  if (closeEventModal) closeEventModal.onclick = closeModal;
  if (closeEventModalBtn) closeEventModalBtn.onclick = closeModal;
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
  }

  const saveEventBtn = document.getElementById('saveEventBtn');
  if (saveEventBtn) {
    saveEventBtn.onclick = async () => {
      if (blockImpersonationWrite("บันทึกงานส่วนตัว")) return;
      if (!canAddCalendarEvent()) {
        await showCalPopup({
          title: 'ไม่มีสิทธิ์เข้าถึง',
          message: 'บัญชีของคุณไม่ได้รับสิทธิ์เพิ่มรายการงานบนปฏิทิน',
          type: 'warning'
        });
        return;
      }
      const title = document.getElementById('eventTitleInput')?.value.trim() || '';
      const date = document.getElementById('eventDateInput')?.value || '';
      const time = document.getElementById('eventTimeInput')?.value || '';
      const desc = document.getElementById('eventDescInput')?.value.trim() || '';

      if (!title || !date || !time) {
        await showCalPopup({
          title: 'ข้อมูลไม่ครบถ้วน',
          message: 'กรุณากรอกหัวข้องาน วันที่ และเวลา ให้ครบถ้วน',
          type: 'warning'
        });
        return;
      }

      let personalList = JSON.parse(localStorage.getItem('user_personal_events')) || [];
      personalList.push({ id: 'p_evt_' + Date.now(), title, date, time, desc });
      localStorage.setItem('user_personal_events', JSON.stringify(personalList));

      const eventForm = document.getElementById('eventForm');
      if (eventForm) eventForm.reset();
      closeModal();
      combineAllEventsAndRender();

      await showCalPopup({
        title: 'บันทึกงานสำเร็จ',
        message: `เพิ่มรายการ "${title}" ลงในปฏิทินเรียบร้อยแล้ว`,
        type: 'success'
      });
    };
  }
});