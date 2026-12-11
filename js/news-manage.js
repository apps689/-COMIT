// 📌 ดึงการเชื่อมต่อ Firebase ประจำโดเมนจาก firebase-config.js
import * as fbConfig from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  collection, doc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// -------------------------------------------------------------
// 1. Firebase Setup
// -------------------------------------------------------------
const { auth, db } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || null;

// -------------------------------------------------------------
// 2. Global State
// -------------------------------------------------------------
let currentUserRole = localStorage.getItem('userRole') || 'guest';
let currentUserName = localStorage.getItem('inspectorName') || '';
let currentUserUid = '';
let isUserApprovedState = localStorage.getItem('isApproved') === 'true';
let currentUserPermissions = parseStoredJson('userPermissions', {});
let currentAllowedServices = parseStoredJson('allowedServices', null);
let internServiceIds = [];

let unsubscribeUserDoc = null;
let isHandlingSuspension = false;
let isAuthReadyChecked = false;
let authGraceTimer = null;

// สิทธิ์ผู้ดูแลส่วนกลาง (ดูได้ทุกห้อง)
let authorizedUids = [];
let authorizedNames = [];
let allSystemUsers = [];

// ข้อมูลห้องเรียน & ครูที่ปรึกษา (Class Rooms)
let internClassRooms = []; // { id, name, department, advisorUids, advisorNames }
let selectedDashboardClassRoom = 'ALL';
let editingClassRoomId = null;
let editingClassRoomAdvisorUids = [];
let editingClassRoomAdvisorNames = [];

// ข้อมูลสถานที่ฝึกงาน & พิกัด GPS (Locations)
let internLocations = [];
let editingLocationId = null;

// ข้อมูลนักศึกษาฝึกงาน & บันทึกการเช็คอิน & บันทึกการลา & วันหยุดราชการ
let internProfiles = [];
let allCheckinLogs = [];
let allLeaveRequests = [];
let publicHolidays = []; // { id, dateKey, name, type, source }
let editingInternProfileId = null;
let editingCheckinLogId = null;
let editingDailyStatusContext = null; // { logId, profId, dateKey, internName, internUid, classRoom, locationId }
let activeMainTabId = 'internRosterTab';

// ค่าตั้งต้นกลาง
const DEFAULT_MAP_CENTER = { lat: 14.3532, lng: 100.5684 };
let checkinConfig = {
  startTime: '08:30',
  endTime: '16:30',
  requireGps: true,
  requireSelfie: false,
  requireNote: false,
  lat: null,
  lng: null,
  radiusMeters: 300
};

// สถานะการลงเวลาปัจจุบัน & หลักฐานการลา & Real-time GPS Watchers
let activeCheckinMode = 'checkin'; // 'checkin' | 'checkout'
let activeTodayLogForCheckout = null;
let activeCheckinLocationId = '';
let currentGpsCoords = null;
let pendingSelfieDataUrl = '';
let pendingLeaveAttachmentDataUrl = '';
let liveClockTimer = null;

let checkinGpsWatchId = null;
let hasFittedCheckinBoundsOnce = false;
let locEditorGpsWatchId = null;

// Leaflet Map Instances
let checkinMapInstance = null;
let checkinTargetMarker = null;
let checkinTargetCircle = null;
let checkinUserMarker = null;
let checkinUserAccuracyCircle = null;

let locationEditorMapInstance = null;
let locationEditorMarker = null;
let locationEditorCircle = null;

const THAI_DAY_NAMES = ['วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ', 'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์'];

function parseStoredJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

// -------------------------------------------------------------
// Helper ตรวจสอบสถานะการลาและเปรียบเทียบชื่อให้ยืดหยุ่น
// -------------------------------------------------------------
function isLeaveStatusApproved(statusVal) {
  const s = String(statusVal || '').trim().toUpperCase();
  return s === 'APPROVED' || s === 'อนุมัติแล้ว' || s === 'อนุมัติ';
}

function isLeaveStatusRejected(statusVal) {
  const s = String(statusVal || '').trim().toUpperCase();
  return s === 'REJECTED' || s === 'ไม่อนุมัติ';
}

function isLeaveStatusPending(statusVal) {
  const s = String(statusVal || '').trim().toUpperCase();
  return !s || s === 'PENDING' || s === 'รออนุมัติ' || s === 'รอตรวจสอบ';
}

function normalizePersonName(nameStr) {
  return String(nameStr || '')
    .replace(/^(นาย|นางสาว|นาง|น\.ส\.|ด\.ช\.|ด\.ญ\.)\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// -------------------------------------------------------------
// จัดรูปแบบชื่อห้องเรียนอัตโนมัติ (เช่น พิมพ์ hit21 -> HIT-2/1)
// -------------------------------------------------------------
function formatClassRoomString(raw) {
  if (!raw) return '';
  const cleaned = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const match = cleaned.match(/^([A-Z]+)(\d*)$/);
  if (!match) {
    return String(raw).toUpperCase().trim();
  }

  const prefix = match[1];
  const digits = match[2];

  if (digits.length === 0) {
    return prefix.length >= 3 ? `${prefix}-` : prefix;
  }
  if (digits.length === 1) {
    return `${prefix}-${digits}/`;
  }
  const yearDigit = digits.charAt(0);
  const roomDigits = digits.slice(1);
  return `${prefix}-${yearDigit}/${roomDigits}`;
}

function bindAutoFormatClassRoomInput(inputEl) {
  if (!inputEl) return;
  inputEl.addEventListener('input', (e) => {
    if (e.inputType && e.inputType.startsWith('delete')) {
      inputEl.value = inputEl.value.toUpperCase();
      return;
    }
    const formatted = formatClassRoomString(inputEl.value);
    if (inputEl.value !== formatted) {
      inputEl.value = formatted;
    }
  });

  inputEl.addEventListener('blur', () => {
    const val = inputEl.value.trim();
    if (val) {
      inputEl.value = formatClassRoomString(val).replace(/[-/]$/, '');
    }
  });
}

// -------------------------------------------------------------
// ระบบวันหยุดราชการ & วันหยุดประจำสัปดาห์ของนักศึกษา & คำนวณวันขาดสะสม
// -------------------------------------------------------------
function getDayOfWeekFromDateKey(dateKey) {
  if (!dateKey) return -1;
  const [y, m, d] = String(dateKey).split('-').map(Number);
  if ([y, m, d].some(v => isNaN(v))) return -1;
  const dt = new Date(y, m - 1, d);
  return isNaN(dt.getTime()) ? -1 : dt.getDay();
}

function getEffectiveWeeklyOffDays(prof) {
  if (prof && Array.isArray(prof.weeklyOffDays)) {
    return prof.weeklyOffDays.map(Number).filter(n => !isNaN(n) && n >= 0 && n <= 6).sort((a, b) => a - b);
  }
  const savedLocal = parseStoredJson(`intern_off_days_${currentUserUid || 'guest'}`, null);
  if (Array.isArray(savedLocal)) {
    return savedLocal.map(Number).filter(n => !isNaN(n) && n >= 0 && n <= 6).sort((a, b) => a - b);
  }
  return [0, 6]; // ค่าเริ่มต้น: วันอาทิตย์ (0) และวันเสาร์ (6)
}

function formatWeeklyOffDaysText(offDaysArr) {
  const arr = Array.isArray(offDaysArr) ? offDaysArr : [0, 6];
  if (arr.length === 0) return 'ไม่มีวันหยุดประจำสัปดาห์';
  return arr.map(d => THAI_DAY_NAMES[d] || '').filter(Boolean).join(', ');
}

function findPublicHolidayOnDate(dateKey) {
  if (!dateKey) return null;
  return publicHolidays.find(h => h.dateKey === dateKey) || null;
}

function checkHolidayStatusForPerson(prof, dateKey) {
  const pubHoliday = findPublicHolidayOnDate(dateKey);
  if (pubHoliday) {
    return {
      isHoliday: true,
      kind: 'PUBLIC',
      title: pubHoliday.name || 'วันหยุดราชการ',
      subType: pubHoliday.type || 'วันหยุดราชการ'
    };
  }

  const dow = getDayOfWeekFromDateKey(dateKey);
  const offDays = getEffectiveWeeklyOffDays(prof);
  if (dow >= 0 && offDays.includes(dow)) {
    return {
      isHoliday: true,
      kind: 'WEEKLY',
      title: `วันหยุดประจำสัปดาห์ (${THAI_DAY_NAMES[dow]})`,
      subType: prof?.offDaysNote || 'วันหยุดตามตารางฝึกงาน'
    };
  }

  return null;
}

// คำนวณจำนวนวันขาดฝึกงานสะสมตั้งแต่วันเริ่มฝึกงานจนถึงปัจจุบัน
function calculateAccumulatedAbsentDays(prof) {
  if (!prof) return 0;

  const logsOfIntern = allCheckinLogs.filter(l =>
    l.internProfileId === prof.id ||
    (prof.linkedUid && l.internUid === prof.linkedUid) ||
    normalizePersonName(l.internName) === normalizePersonName(prof.fullName)
  );

  const leavesOfIntern = allLeaveRequests.filter(lv =>
    isLeaveStatusApproved(lv.status) && (
      lv.internProfileId === prof.id ||
      (prof.linkedUid && lv.internUid === prof.linkedUid) ||
      normalizePersonName(lv.internName) === normalizePersonName(prof.fullName)
    )
  );

  const candidateStartDates = [];
  if (prof.startDate) candidateStartDates.push(String(prof.startDate).trim());
  logsOfIntern.forEach(l => { if (l.dateKey) candidateStartDates.push(l.dateKey); });
  leavesOfIntern.forEach(lv => {
    const s = (lv.startDateKey || lv.startDate || '').trim();
    if (s) candidateStartDates.push(s);
  });

  if (candidateStartDates.length === 0) return 0;

  candidateStartDates.sort();
  const firstDateKey = candidateStartDates[0];
  const todayKey = getTodayDateKey();

  if (!firstDateKey || firstDateKey > todayKey) return 0;

  const [y1, m1, d1] = firstDateKey.split('-').map(Number);
  const [y2, m2, d2] = todayKey.split('-').map(Number);
  const cursor = new Date(y1, m1 - 1, d1);
  const endDate = new Date(y2, m2 - 1, d2);

  if (isNaN(cursor.getTime()) || isNaN(endDate.getTime())) return 0;

  const checkedInDateSet = new Set(logsOfIntern.map(l => l.dateKey).filter(Boolean));
  let absentCount = 0;

  while (cursor <= endDate) {
    const curKey = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;

    if (!checkedInDateSet.has(curKey)) {
      const hasApprovedLeave = leavesOfIntern.some(lv => {
        const s = (lv.startDateKey || lv.startDate || '').trim();
        const e = (lv.endDateKey || lv.endDate || s).trim();
        return s && curKey >= s && curKey <= e;
      });

      if (!hasApprovedLeave) {
        const holidayStatus = checkHolidayStatusForPerson(prof, curKey);
        if (!holidayStatus) {
          if (curKey < todayKey || isPastHalfInternshipDay(curKey, prof.locationId || '')) {
            absentCount++;
          }
        }
      }
    }

    cursor.setDate(cursor.getDate() + 1);
  }

  return absentCount;
}

// ชุดข้อมูลวันหยุดราชการไทยประจำปี
function getBuiltinThaiCalendarHolidays(year) {
  const y = Number(year);
  const catalog = {
    2025: [
      { dateKey: '2025-01-01', name: 'วันขึ้นปีใหม่', type: 'วันหยุดราชการ' },
      { dateKey: '2025-02-12', name: 'วันมาฆบูชา', type: 'วันหยุดนักขัตฤกษ์' },
      { dateKey: '2025-04-06', name: 'วันจักรี', type: 'วันหยุดราชการ' },
      { dateKey: '2025-04-07', name: 'วันหยุดชดเชยวันจักรี', type: 'วันหยุดราชการ' },
      { dateKey: '2025-04-13', name: 'วันสงกรานต์', type: 'วันหยุดราชการ' },
      { dateKey: '2025-04-14', name: 'วันสงกรานต์', type: 'วันหยุดราชการ' },
      { dateKey: '2025-04-15', name: 'วันสงกรานต์', type: 'วันหยุดราชการ' },
      { dateKey: '2025-04-16', name: 'วันหยุดชดเชยวันสงกรานต์', type: 'วันหยุดราชการ' },
      { dateKey: '2025-05-01', name: 'วันแรงงานแห่งชาติ', type: 'วันหยุดนักขัตฤกษ์' },
      { dateKey: '2025-05-04', name: 'วันฉัตรมงคล', type: 'วันหยุดราชการ' },
      { dateKey: '2025-05-05', name: 'วันหยุดชดเชยวันฉัตรมงคล', type: 'วันหยุดราชการ' },
      { dateKey: '2025-05-11', name: 'วันวิสาขบูชา', type: 'วันหยุดนักขัตฤกษ์' },
      { dateKey: '2025-05-12', name: 'วันหยุดชดเชยวันวิสาขบูชา', type: 'วันหยุดราชการ' },
      { dateKey: '2025-06-03', name: 'วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี', type: 'วันหยุดราชการ' },
      { dateKey: '2025-07-10', name: 'วันอาสาฬหบูชา', type: 'วันหยุดนักขัตฤกษ์' },
      { dateKey: '2025-07-11', name: 'วันเข้าพรรษา', type: 'วันหยุดราชการ' },
      { dateKey: '2025-07-28', name: 'วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว', type: 'วันหยุดราชการ' },
      { dateKey: '2025-08-12', name: 'วันเฉลิมพระชนมพรรษาสมเด็จพระบรมราชชนนีพันปีหลวง และวันแม่แห่งชาติ', type: 'วันหยุดราชการ' },
      { dateKey: '2025-10-13', name: 'วันนวมินทรมหาราช', type: 'วันหยุดราชการ' },
      { dateKey: '2025-10-23', name: 'วันปิยมหาราช', type: 'วันหยุดราชการ' },
      { dateKey: '2025-12-05', name: 'วันคล้ายวันพระบรมราชสมภพ ร.9 วันชาติ และวันพ่อแห่งชาติ', type: 'วันหยุดราชการ' },
      { dateKey: '2025-12-10', name: 'วันรัฐธรรมนูญ', type: 'วันหยุดราชการ' },
      { dateKey: '2025-12-31', name: 'วันสิ้นปี', type: 'วันหยุดราชการ' }
    ],
    2026: [
      { dateKey: '2026-01-01', name: 'วันขึ้นปีใหม่', type: 'วันหยุดราชการ' },
      { dateKey: '2026-01-02', name: 'วันหยุดราชการเพิ่มเป็นกรณีพิเศษ', type: 'วันหยุดราชการ' },
      { dateKey: '2026-03-03', name: 'วันมาฆบูชา', type: 'วันหยุดนักขัตฤกษ์' },
      { dateKey: '2026-04-06', name: 'วันจักรี', type: 'วันหยุดราชการ' },
      { dateKey: '2026-04-13', name: 'วันสงกรานต์', type: 'วันหยุดราชการ' },
      { dateKey: '2026-04-14', name: 'วันสงกรานต์', type: 'วันหยุดราชการ' },
      { dateKey: '2026-04-15', name: 'วันสงกรานต์', type: 'วันหยุดราชการ' },
      { dateKey: '2026-05-01', name: 'วันแรงงานแห่งชาติ', type: 'วันหยุดนักขัตฤกษ์' },
      { dateKey: '2026-05-04', name: 'วันฉัตรมงคล', type: 'วันหยุดราชการ' },
      { dateKey: '2026-05-31', name: 'วันวิสาขบูชา', type: 'วันหยุดนักขัตฤกษ์' },
      { dateKey: '2026-06-01', name: 'วันหยุดชดเชยวันวิสาขบูชา', type: 'วันหยุดราชการ' },
      { dateKey: '2026-06-03', name: 'วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี', type: 'วันหยุดราชการ' },
      { dateKey: '2026-07-28', name: 'วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว', type: 'วันหยุดราชการ' },
      { dateKey: '2026-07-29', name: 'วันอาสาฬหบูชา', type: 'วันหยุดนักขัตฤกษ์' },
      { dateKey: '2026-07-30', name: 'วันเข้าพรรษา', type: 'วันหยุดราชการ' },
      { dateKey: '2026-08-12', name: 'วันเฉลิมพระชนมพรรษาสมเด็จพระบรมราชชนนีพันปีหลวง และวันแม่แห่งชาติ', type: 'วันหยุดราชการ' },
      { dateKey: '2026-10-13', name: 'วันนวมินทรมหาราช', type: 'วันหยุดราชการ' },
      { dateKey: '2026-10-23', name: 'วันปิยมหาราช', type: 'วันหยุดราชการ' },
      { dateKey: '2026-12-05', name: 'วันคล้ายวันพระบรมราชสมภพ ร.9 วันชาติ และวันพ่อแห่งชาติ', type: 'วันหยุดราชการ' },
      { dateKey: '2026-12-07', name: 'วันหยุดชดเชยวันคล้ายวันพระบรมราชสมภพ ร.9 และวันพ่อแห่งชาติ', type: 'วันหยุดราชการ' },
      { dateKey: '2026-12-10', name: 'วันรัฐธรรมนูญ', type: 'วันหยุดราชการ' },
      { dateKey: '2026-12-31', name: 'วันสิ้นปี', type: 'วันหยุดราชการ' }
    ],
    2027: [
      { dateKey: '2027-01-01', name: 'วันขึ้นปีใหม่', type: 'วันหยุดราชการ' },
      { dateKey: '2027-02-21', name: 'วันมาฆบูชา', type: 'วันหยุดนักขัตฤกษ์' },
      { dateKey: '2027-02-22', name: 'วันหยุดชดเชยวันมาฆบูชา', type: 'วันหยุดราชการ' },
      { dateKey: '2027-04-06', name: 'วันจักรี', type: 'วันหยุดราชการ' },
      { dateKey: '2027-04-13', name: 'วันสงกรานต์', type: 'วันหยุดราชการ' },
      { dateKey: '2027-04-14', name: 'วันสงกรานต์', type: 'วันหยุดราชการ' },
      { dateKey: '2027-04-15', name: 'วันสงกรานต์', type: 'วันหยุดราชการ' },
      { dateKey: '2027-05-01', name: 'วันแรงงานแห่งชาติ', type: 'วันหยุดนักขัตฤกษ์' },
      { dateKey: '2027-05-03', name: 'วันหยุดชดเชยวันแรงงานแห่งชาติ', type: 'วันหยุดนักขัตฤกษ์' },
      { dateKey: '2027-05-04', name: 'วันฉัตรมงคล', type: 'วันหยุดราชการ' },
      { dateKey: '2027-05-20', name: 'วันวิสาขบูชา', type: 'วันหยุดนักขัตฤกษ์' },
      { dateKey: '2027-06-03', name: 'วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี', type: 'วันหยุดราชการ' },
      { dateKey: '2027-07-18', name: 'วันอาสาฬหบูชา', type: 'วันหยุดนักขัตฤกษ์' },
      { dateKey: '2027-07-19', name: 'วันเข้าพรรษา', type: 'วันหยุดราชการ' },
      { dateKey: '2027-07-28', name: 'วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว', type: 'วันหยุดราชการ' },
      { dateKey: '2027-08-12', name: 'วันเฉลิมพระชนมพรรษาสมเด็จพระบรมราชชนนีพันปีหลวง และวันแม่แห่งชาติ', type: 'วันหยุดราชการ' },
      { dateKey: '2027-10-13', name: 'วันนวมินทรมหาราช', type: 'วันหยุดราชการ' },
      { dateKey: '2027-10-23', name: 'วันปิยมหาราช', type: 'วันหยุดราชการ' },
      { dateKey: '2027-10-25', name: 'วันหยุดชดเชยวันปิยมหาราช', type: 'วันหยุดราชการ' },
      { dateKey: '2027-12-05', name: 'วันคล้ายวันพระบรมราชสมภพ ร.9 วันชาติ และวันพ่อแห่งชาติ', type: 'วันหยุดราชการ' },
      { dateKey: '2027-12-06', name: 'วันหยุดชดเชยวันคล้ายวันพระบรมราชสมภพ ร.9 และวันพ่อแห่งชาติ', type: 'วันหยุดราชการ' },
      { dateKey: '2027-12-10', name: 'วันรัฐธรรมนูญ', type: 'วันหยุดราชการ' },
      { dateKey: '2027-12-31', name: 'วันสิ้นปี', type: 'วันหยุดราชการ' }
    ]
  };
  return catalog[y] || [];
}

async function fetchThaiHolidaysFromCalendarApiOrBuiltin(year) {
  const builtinList = getBuiltinThaiCalendarHolidays(year);
  if (builtinList.length > 0) {
    return builtinList;
  }
  const resp = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/TH`);
  if (!resp.ok) {
    throw new Error(`ไม่สามารถเชื่อมต่อปฏิทินวันหยุดปี ${year} ได้`);
  }
  const items = await resp.json();
  return (Array.isArray(items) ? items : []).map(item => ({
    dateKey: item.date,
    name: item.localName || item.name || 'วันหยุดราชการ',
    type: 'วันหยุดราชการ'
  }));
}

// -------------------------------------------------------------
// คำนวณจุดกึ่งกลางเวลาฝึกงาน & ตรวจสอบวันลา
// -------------------------------------------------------------
function parseTimeStrToMinutes(timeStr, fallbackMinutes = 510) {
  if (!timeStr) return fallbackMinutes;
  const [hh, mm] = String(timeStr).split(':').map(Number);
  if (isNaN(hh) || isNaN(mm)) return fallbackMinutes;
  return hh * 60 + mm;
}

function getMidpointMinutesForLocation(locationId = '') {
  const cfg = getEffectiveLocationConfig(locationId);
  const startMins = parseTimeStrToMinutes(cfg.startTime, 8 * 60 + 30);
  let endMins = parseTimeStrToMinutes(cfg.endTime, 16 * 60 + 30);
  if (endMins <= startMins) {
    endMins += 24 * 60;
  }
  return startMins + Math.floor((endMins - startMins) / 2);
}

function formatMinutesToHHMM(totalMins) {
  const normalized = ((totalMins % 1440) + 1440) % 1440;
  const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mm = String(normalized % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function isPastHalfInternshipDay(dateKey = getTodayDateKey(), locationId = '') {
  const todayKey = getTodayDateKey();
  if (!dateKey) return false;
  if (dateKey < todayKey) return true;
  if (dateKey > todayKey) return false;

  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const midpointMinutes = getMidpointMinutesForLocation(locationId);
  return nowMinutes >= midpointMinutes;
}

function formatMsToTimeInput(ms) {
  if (!ms) return '';
  const d = new Date(Number(ms));
  if (isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function buildTimestampFromDateKeyAndTime(dateKey, timeStr) {
  if (!dateKey || !timeStr) return null;
  const [y, m, d] = String(dateKey).split('-').map(Number);
  const [hh, mm] = String(timeStr).split(':').map(Number);
  if ([y, m, d, hh, mm].some(v => isNaN(v))) return null;
  const dt = new Date(y, m - 1, d, hh, mm, 0, 0);
  return isNaN(dt.getTime()) ? null : dt.getTime();
}

function countInclusiveDays(startDateKey, endDateKey) {
  if (!startDateKey || !endDateKey) return 1;
  const [y1, m1, d1] = startDateKey.split('-').map(Number);
  const [y2, m2, d2] = endDateKey.split('-').map(Number);
  const dt1 = new Date(y1, m1 - 1, d1);
  const dt2 = new Date(y2, m2 - 1, d2);
  if (isNaN(dt1.getTime()) || isNaN(dt2.getTime()) || dt2 < dt1) return 1;
  return Math.round((dt2 - dt1) / (1000 * 60 * 60 * 24)) + 1;
}

function findLeaveForPersonOnDate(profOrIdent, dateKey, onlyApproved = true) {
  if (!dateKey) return null;
  return allLeaveRequests.find(lv => {
    if (onlyApproved && !isLeaveStatusApproved(lv.status)) return false;
    if (!onlyApproved && isLeaveStatusRejected(lv.status)) return false;
    const start = (lv.startDateKey || lv.startDate || '').trim();
    const end = (lv.endDateKey || lv.endDate || start).trim();
    if (!start || dateKey < start || dateKey > end) return false;

    if (profOrIdent.id && lv.internProfileId === profOrIdent.id) return true;
    if (profOrIdent.linkedUid && lv.internUid === profOrIdent.linkedUid) return true;
    if (profOrIdent.uid && lv.internUid === profOrIdent.uid) return true;
    const targetNameRaw = (profOrIdent.fullName || profOrIdent.name || '').trim().toLowerCase();
    const lvNameRaw = (lv.internName || '').trim().toLowerCase();
    if (targetNameRaw && lvNameRaw === targetNameRaw) return true;

    const targetNameNorm = normalizePersonName(profOrIdent.fullName || profOrIdent.name);
    const lvNameNorm = normalizePersonName(lv.internName);
    if (targetNameNorm && lvNameNorm === targetNameNorm) return true;
    return false;
  }) || null;
}

// -------------------------------------------------------------
// ป็อปอัพแจ้งเตือน / ยืนยัน / กรอกข้อมูล
// -------------------------------------------------------------
function showSystemDialog({
  title = 'แจ้งเตือน',
  message = '',
  type = 'info',
  isConfirm = false,
  isPrompt = false,
  defaultValue = '',
  promptType = 'text',
  confirmText = '',
  cancelText = 'ยกเลิก'
}) {
  return new Promise((resolve) => {
    const modal = document.getElementById('customSystemDialog');
    if (!modal) {
      if (isPrompt) return resolve(prompt(message, defaultValue));
      if (isConfirm) return resolve(confirm(message));
      alert(message);
      return resolve(true);
    }

    const iconWrap = document.getElementById('dialogIconWrap');
    const iconEl = document.getElementById('dialogIcon');
    const titleEl = document.getElementById('dialogTitle');
    const msgEl = document.getElementById('dialogMessage');
    const promptWrap = document.getElementById('dialogPromptWrap');
    const promptInput = document.getElementById('dialogPromptInput');
    const cancelBtn = document.getElementById('dialogCancelBtn');
    const confirmBtn = document.getElementById('dialogConfirmBtn');

    const themeMap = {
      success: { bg: 'rgba(56, 161, 105, 0.16)', color: '#38a169', icon: 'fa-circle-check' },
      warning: { bg: 'rgba(214, 158, 46, 0.18)', color: '#d69e2e', icon: 'fa-triangle-exclamation' },
      danger:  { bg: 'rgba(229, 62, 62, 0.16)',  color: '#e53e3e', icon: 'fa-trash-can' },
      lock:    { bg: 'rgba(147, 51, 234, 0.16)', color: '#9333ea', icon: 'fa-lock' },
      info:    { bg: 'rgba(49, 151, 149, 0.16)', color: 'var(--primary-color, #319795)', icon: 'fa-circle-info' }
    };
    const style = themeMap[type] || themeMap.info;

    iconWrap.style.background = style.bg;
    iconWrap.style.color = style.color;
    iconEl.className = `fa-solid ${style.icon}`;
    titleEl.textContent = title;
    msgEl.textContent = message;

    const showCancel = isConfirm || isPrompt;
    cancelBtn.style.display = showCancel ? 'inline-flex' : 'none';
    cancelBtn.textContent = cancelText;
    confirmBtn.textContent = confirmText || (isPrompt ? 'บันทึก' : (isConfirm ? 'ยืนยัน' : 'ตกลง'));
    confirmBtn.style.background = type === 'danger' ? '#e53e3e' : '';

    if (isPrompt && promptWrap && promptInput) {
      promptWrap.style.display = 'block';
      promptInput.type = promptType;
      promptInput.value = defaultValue;
    } else if (promptWrap) {
      promptWrap.style.display = 'none';
    }

    const cleanup = (result) => {
      modal.style.display = 'none';
      if (promptInput) promptInput.onkeydown = null;
      resolve(result);
    };

    confirmBtn.onclick = () => {
      if (isPrompt && promptInput) {
        cleanup(promptInput.value);
      } else {
        cleanup(true);
      }
    };

    cancelBtn.onclick = () => cleanup(isPrompt ? null : false);
    modal.onclick = (e) => {
      if (e.target === modal && showCancel) cleanup(isPrompt ? null : false);
    };

    if (isPrompt && promptInput) {
      promptInput.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          cleanup(promptInput.value);
        }
      };
    }

    modal.style.display = 'flex';
    setTimeout(() => {
      if (isPrompt && promptInput) {
        promptInput.focus();
        promptInput.select();
      } else {
        confirmBtn.focus();
      }
    }, 50);
  });
}

window.showInternSystemDialog = showSystemDialog;

// -------------------------------------------------------------
// 3. Branding, Theme & Bottom Navigation Setup
// -------------------------------------------------------------
function resolveSubpageAssetUrl(rawUrl) {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed === window.location.href) return '';
  if (/^(https?:|data:|blob:|\/|\.\.\/)/i.test(trimmed)) return trimmed;
  return `../${trimmed.replace(/^\.\//, '')}`;
}

function applyHeaderLogoUrl(rawUrl) {
  const logoImg = document.getElementById('appLogo');
  if (!logoImg || !rawUrl) return;
  const finalUrl = resolveSubpageAssetUrl(rawUrl);
  if (!finalUrl) return;
  if (logoImg.getAttribute('src') !== finalUrl) {
    logoImg.src = finalUrl;
  }
}

function initBrandingAndTheme() {
  const schoolName = SCHOOL_INFO?.name || localStorage.getItem('active_school_name');
  if (schoolName) {
    document.title = `ระบบเช็คอินนักศึกษาฝึกงาน | ${schoolName}`;
    const el = document.getElementById('headerSchoolName');
    if (el) {
      el.textContent = schoolName;
      el.style.display = 'inline-block';
    }
  }

  const logoImg = document.getElementById('appLogo');
  const faviconEl = document.getElementById('dynamicFavicon');
  const initialCandidate =
    SCHOOL_INFO?.logo ||
    SCHOOL_INFO?.logoUrl ||
    localStorage.getItem('site_logo') ||
    localStorage.getItem('app_logo') ||
    localStorage.getItem('school_logo') ||
    localStorage.getItem('active_school_logo') ||
    faviconEl?.getAttribute('href') ||
    '';

  if (initialCandidate) applyHeaderLogoUrl(initialCandidate);

  if (faviconEl && logoImg) {
    const observer = new MutationObserver(() => {
      const hrefVal = faviconEl.getAttribute('href');
      if (hrefVal && (!logoImg.getAttribute('src') || logoImg.style.display === 'none')) {
        applyHeaderLogoUrl(hrefVal);
      }
    });
    observer.observe(faviconEl, { attributes: true, attributeFilter: ['href'] });
  }

  const themeToggleBtn = document.getElementById('themeToggleBtn');
  const modalThemeSwitchBtn = document.getElementById('modalThemeSwitchBtn');
  const settingsThemeLabel = document.getElementById('settingsThemeLabel');

  function syncThemeUI() {
    const isDark = document.body.classList.contains('dark-mode');
    if (themeToggleBtn) {
      themeToggleBtn.innerHTML = isDark ? '<i class="fa-solid fa-sun"></i>' : '<i class="fa-solid fa-moon"></i>';
      themeToggleBtn.title = isDark ? 'สลับเป็นโหมดสว่าง (Light Mode)' : 'สลับเป็นโหมดมืด (Dark Mode)';
    }
    if (settingsThemeLabel) {
      settingsThemeLabel.textContent = isDark ? 'กำลังใช้งาน: โหมดมืด (Dark Mode)' : 'กำลังใช้งาน: โหมดสว่าง (Light Mode)';
    }
    if (modalThemeSwitchBtn) {
      modalThemeSwitchBtn.innerHTML = isDark
        ? '<i class="fa-solid fa-sun"></i> เปลี่ยนเป็นโหมดสว่าง'
        : '<i class="fa-solid fa-moon"></i> เปลี่ยนเป็นโหมดมืด';
    }
  }

  function toggleAppTheme() {
    const isDarkNow = document.body.classList.toggle('dark-mode');
    const nextTheme = isDarkNow ? 'dark' : 'light';
    localStorage.setItem('theme', nextTheme);
    localStorage.setItem('appTheme', nextTheme);
    syncThemeUI();
  }

  syncThemeUI();
  themeToggleBtn?.addEventListener('click', toggleAppTheme);
  modalThemeSwitchBtn?.addEventListener('click', toggleAppTheme);

  document.getElementById('bottomNavCheckinBtn')?.addEventListener('click', () => {
    document.getElementById('openCheckinModalBtn')?.click();
  });

  const settingsBtn = document.getElementById('settingsBtn');
  const settingsModal = document.getElementById('settingsModal');

  document.getElementById('closeSettingsModalX')?.addEventListener('click', () => {
    if (settingsModal) settingsModal.style.display = 'none';
  });
  document.getElementById('closeSettingsModalBtn')?.addEventListener('click', () => {
    if (settingsModal) settingsModal.style.display = 'none';
  });
  settingsModal?.addEventListener('click', (e) => {
    if (e.target === settingsModal) settingsModal.style.display = 'none';
  });

  if (settingsBtn) {
    settingsBtn.addEventListener('click', (e) => {
      if (isImpersonationActive()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const targetName = localStorage.getItem('inspectorName') || 'ผู้ใช้งาน';
        showSystemDialog({
          title: 'โหมดดูอย่างเดียว',
          message: `กำลังทดสอบสิทธิ์ในฐานะ: ${targetName}\nไม่สามารถเปิดตั้งค่าหรือแก้ไขข้อมูลบัญชีของผู้อื่นได้เพื่อความเป็นส่วนตัว`,
          type: 'lock'
        });
        return;
      }
      syncThemeUI();
      if (settingsModal) settingsModal.style.display = 'flex';
    }, true);
  }
}

// -------------------------------------------------------------
// 4. Class Room & Role Permission Helpers
// -------------------------------------------------------------
function isImpersonationActive() {
  return localStorage.getItem('isImpersonating') === 'true' || Boolean(localStorage.getItem('impersonatedUserId'));
}

async function blockIfImpersonating(actionLabel = 'บันทึกหรือแก้ไขข้อมูล') {
  if (!isImpersonationActive()) return false;
  await showSystemDialog({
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
  const isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
  if (!isLoggedIn) return false;
  if (isAdminUser()) return true;
  return isUserApprovedState === true;
}

function getMyManagedClassRooms() {
  if (!isLoggedInAndApproved()) return [];
  const cleanName = (currentUserName || '').trim();
  return internClassRooms.filter(cr => {
    const uids = Array.isArray(cr.advisorUids) ? cr.advisorUids : [];
    const names = Array.isArray(cr.advisorNames) ? cr.advisorNames : [];
    if (currentUserUid && uids.includes(currentUserUid)) return true;
    if (cleanName && names.includes(cleanName)) return true;
    return false;
  });
}

function isGlobalSupervisor() {
  if (isAdminUser()) return true;
  if (!isLoggedInAndApproved()) return false;
  if (currentUserPermissions && currentUserPermissions.canManageInterns === true) return true;
  if (currentUserUid && authorizedUids.includes(currentUserUid)) return true;
  if (currentUserName && authorizedNames.includes(currentUserName.trim())) return true;
  return false;
}

function hasSupervisorManageAccess() {
  if (isGlobalSupervisor()) return true;
  if (!isLoggedInAndApproved()) return false;
  if (getMyManagedClassRooms().length > 0) return true;
  return false;
}

function canManageInterns() {
  if (isImpersonationActive()) return false;
  return hasSupervisorManageAccess();
}

function canViewSupervisorDashboard() {
  if (isAdminUser()) return true;
  if (!isLoggedInAndApproved()) return false;
  if (hasSupervisorManageAccess()) return true;
  if (currentUserPermissions && currentUserPermissions.canViewInterns === true) return true;
  return false;
}

function getVisibleClassRoomNames() {
  const globalView = isGlobalSupervisor() || (currentUserPermissions && currentUserPermissions.canViewInterns === true);
  if (globalView) {
    const set = new Set();
    internClassRooms.forEach(cr => { if (cr.name) set.add(cr.name.trim()); });
    internProfiles.forEach(p => { if (p.classRoom) set.add(p.classRoom.trim()); });
    return [...set].sort((a, b) => a.localeCompare(b, 'th'));
  }
  const myRooms = getMyManagedClassRooms().map(cr => (cr.name || '').trim()).filter(Boolean);
  return [...new Set(myRooms)].sort((a, b) => a.localeCompare(b, 'th'));
}

function getEffectiveLocationConfig(locationId = '') {
  if (locationId) {
    const found = internLocations.find(l => l.id === locationId);
    if (found) {
      return {
        id: found.id,
        name: found.name || 'สถานที่ฝึกงาน',
        startTime: found.startTime || checkinConfig.startTime || '08:30',
        endTime: found.endTime || checkinConfig.endTime || '16:30',
        requireGps: found.requireGps !== false,
        requireSelfie: typeof found.requireSelfie === 'boolean' ? found.requireSelfie : (checkinConfig.requireSelfie === true),
        requireNote: typeof found.requireNote === 'boolean' ? found.requireNote : (checkinConfig.requireNote === true),
        lat: found.lat !== undefined ? found.lat : null,
        lng: found.lng !== undefined ? found.lng : null,
        radiusMeters: Number(found.radiusMeters) || 300
      };
    }
  }
  return {
    id: '',
    name: 'จุดเช็คอินหลัก (ส่วนกลาง)',
    startTime: checkinConfig.startTime || '08:30',
    endTime: checkinConfig.endTime || '16:30',
    requireGps: checkinConfig.requireGps !== false,
    requireSelfie: checkinConfig.requireSelfie === true,
    requireNote: checkinConfig.requireNote === true,
    lat: checkinConfig.lat !== undefined ? checkinConfig.lat : null,
    lng: checkinConfig.lng !== undefined ? checkinConfig.lng : null,
    radiusMeters: Number(checkinConfig.radiusMeters) || 300
  };
}

function hasValidCoords(cfg) {
  return (
    cfg &&
    cfg.lat !== null &&
    cfg.lng !== null &&
    cfg.lat !== '' &&
    cfg.lng !== '' &&
    !isNaN(Number(cfg.lat)) &&
    !isNaN(Number(cfg.lng))
  );
}

async function enforceServiceStep1Access() {
  if (isAdminUser() || isImpersonationActive()) return true;
  if (!Array.isArray(currentAllowedServices)) return true;
  if (internServiceIds.length === 0) return true;

  const hasServiceAccess = internServiceIds.some(id => currentAllowedServices.includes(id));
  if (!hasServiceAccess) {
    await showSystemDialog({
      title: 'ไม่มีสิทธิ์เข้าใช้งานบริการ',
      message: 'บัญชีของคุณไม่ได้รับสิทธิ์ให้เข้าใช้งาน "ระบบเช็คอินนักศึกษาฝึกงาน"\nกรุณาติดต่อผู้ดูแลระบบ',
      type: 'warning'
    });
    const isSubPage = window.location.pathname.includes('/pages/');
    window.location.href = isSubPage ? '../index.html' : './index.html';
    return false;
  }
  return true;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getTodayDateKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatThaiDateKey(dateKey) {
  if (!dateKey) return '-';
  const parts = String(dateKey).split('-');
  if (parts.length !== 3) return dateKey;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (isNaN(d.getTime())) return dateKey;
  return d.toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
}

function formatTimeFromMs(ms) {
  if (!ms) return '-';
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
}

function showFirestoreAlert(msg) {
  const banner = document.getElementById('firestoreAlertBanner');
  if (!banner) return;
  if (!msg) {
    banner.style.display = 'none';
    return;
  }
  banner.style.display = 'block';
  banner.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(msg)}`;
}

function calculateDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

function isTimeLate(dateObj, startTimeStr = '08:30') {
  const [hh, mm] = String(startTimeStr || '08:30').split(':').map(Number);
  const threshold = new Date(dateObj);
  threshold.setHours(hh || 8, mm || 30, 59, 999);
  return dateObj.getTime() > threshold.getTime();
}

function compressSelfieImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('ไฟล์รูปภาพไม่ถูกต้อง'));
      img.onload = () => {
        const maxDim = 720;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

// -------------------------------------------------------------
// Tab Switcher Helper
// -------------------------------------------------------------
function switchMainTab(targetTabId) {
  activeMainTabId = targetTabId;
  document.querySelectorAll('#mainTabsBar .tab-btn').forEach(btn => {
    const isMatch = btn.getAttribute('data-tab') === targetTabId;
    btn.classList.toggle('active', isMatch);
  });

  ['internRosterTab', 'todayStatusTab', 'myHistoryTab'].forEach(panelId => {
    const panel = document.getElementById(panelId);
    if (panel) {
      panel.style.display = panelId === targetTabId ? 'flex' : 'none';
    }
  });

  if (targetTabId === 'myHistoryTab') {
    renderMyOwnHistoryPanel();
  } else {
    renderSupervisorBackoffice();
  }
}

// -------------------------------------------------------------
// Leaflet Map Helpers
// -------------------------------------------------------------
function createCustomPinIcon(type = 'target') {
  if (typeof window.L === 'undefined') return null;
  const isUser = type === 'user';
  return window.L.divIcon({
    className: 'custom-map-pin',
    html: `
      <div class="pin-teardrop-wrap ${isUser ? 'pin-user' : 'pin-target'}">
        <div class="pin-teardrop-head">
          <i class="fa-solid ${isUser ? 'fa-person-walking' : 'fa-building-flag'}"></i>
        </div>
        <div class="pin-center-dot"></div>
      </div>
    `,
    iconSize: [42, 52],
    iconAnchor: [21, 48],
    popupAnchor: [0, -46]
  });
}

function renderCheckinGpsMap(forceRefit = false) {
  const mapEl = document.getElementById('checkinGpsMap');
  if (!mapEl || typeof window.L === 'undefined') return;

  const targetCfg = getEffectiveLocationConfig(activeCheckinLocationId);
  const hasTarget = hasValidCoords(targetCfg);
  const targetLat = hasTarget ? Number(targetCfg.lat) : null;
  const targetLng = hasTarget ? Number(targetCfg.lng) : null;
  const radius = Number(targetCfg.radiusMeters) || 300;

  const userLat = currentGpsCoords ? Number(currentGpsCoords.lat) : null;
  const userLng = currentGpsCoords ? Number(currentGpsCoords.lng) : null;
  const accuracy = currentGpsCoords?.accuracy ? Number(currentGpsCoords.accuracy) : null;

  const initLat = userLat ?? targetLat ?? DEFAULT_MAP_CENTER.lat;
  const initLng = userLng ?? targetLng ?? DEFAULT_MAP_CENTER.lng;

  if (!checkinMapInstance) {
    checkinMapInstance = window.L.map(mapEl, {
      center: [initLat, initLng],
      zoom: 16
    });
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    }).addTo(checkinMapInstance);
  }

  const boundsPoints = [];

  if (hasTarget) {
    const isWithin = currentGpsCoords && currentGpsCoords.distanceMeters !== null
      ? currentGpsCoords.distanceMeters <= radius
      : true;

    const circleStyle = {
      radius,
      color: isWithin ? '#0d9488' : '#dc2626',
      fillColor: isWithin ? '#14b8a6' : '#ef4444',
      fillOpacity: 0.22,
      weight: 3
    };

    if (!checkinTargetCircle) {
      checkinTargetCircle = window.L.circle([targetLat, targetLng], circleStyle).addTo(checkinMapInstance);
    } else {
      checkinTargetCircle.setLatLng([targetLat, targetLng]);
      checkinTargetCircle.setRadius(radius);
      checkinTargetCircle.setStyle(circleStyle);
    }

    if (!checkinTargetMarker) {
      checkinTargetMarker = window.L.marker([targetLat, targetLng], {
        icon: createCustomPinIcon('target'),
        zIndexOffset: 500
      }).addTo(checkinMapInstance);
    } else {
      checkinTargetMarker.setLatLng([targetLat, targetLng]);
    }
    checkinTargetMarker.bindPopup(`<strong>${escapeHtml(targetCfg.name)}</strong><br>รัศมีที่อนุญาต: ${radius} เมตร`);

    boundsPoints.push([targetLat, targetLng]);
  } else {
    if (checkinTargetCircle) { checkinTargetCircle.remove(); checkinTargetCircle = null; }
    if (checkinTargetMarker) { checkinTargetMarker.remove(); checkinTargetMarker = null; }
  }

  if (userLat !== null && userLng !== null) {
    if (accuracy && accuracy > 0) {
      if (!checkinUserAccuracyCircle) {
        checkinUserAccuracyCircle = window.L.circle([userLat, userLng], {
          radius: Math.min(accuracy, 150),
          color: '#3182ce',
          fillColor: '#63b3ed',
          fillOpacity: 0.14,
          weight: 1,
          dashArray: '4, 4'
        }).addTo(checkinMapInstance);
      } else {
        checkinUserAccuracyCircle.setLatLng([userLat, userLng]);
        checkinUserAccuracyCircle.setRadius(Math.min(accuracy, 150));
      }
    }

    if (!checkinUserMarker) {
      checkinUserMarker = window.L.marker([userLat, userLng], {
        icon: createCustomPinIcon('user'),
        zIndexOffset: 1000
      }).addTo(checkinMapInstance);
    } else {
      checkinUserMarker.setLatLng([userLat, userLng]);
    }
    checkinUserMarker.bindPopup(`<strong>ตำแหน่งปัจจุบันของคุณ (สด)</strong><br>${userLat.toFixed(5)}, ${userLng.toFixed(5)}`);

    boundsPoints.push([userLat, userLng]);
  } else {
    if (checkinUserMarker) { checkinUserMarker.remove(); checkinUserMarker = null; }
    if (checkinUserAccuracyCircle) { checkinUserAccuracyCircle.remove(); checkinUserAccuracyCircle = null; }
  }

  if (forceRefit || !hasFittedCheckinBoundsOnce) {
    setTimeout(() => {
      if (!checkinMapInstance) return;
      checkinMapInstance.invalidateSize();
      if (boundsPoints.length >= 2) {
        checkinMapInstance.fitBounds(boundsPoints, { padding: [45, 45], maxZoom: 17 });
        hasFittedCheckinBoundsOnce = true;
      } else if (checkinTargetCircle) {
        checkinMapInstance.fitBounds(checkinTargetCircle.getBounds(), { padding: [24, 24], maxZoom: 17 });
      } else if (boundsPoints.length === 1) {
        checkinMapInstance.setView(boundsPoints[0], 16);
      }
    }, 120);
  }
}

// -------------------------------------------------------------
// จัดการห้องเรียน & ครูที่ปรึกษา (Class Room Management)
// -------------------------------------------------------------
function renderSelectedClassRoomAdvisorsChips() {
  const chipsBox = document.getElementById('selectedCrAdvisorsChips');
  if (!chipsBox) return;

  const items = editingClassRoomAdvisorUids.map((uid, idx) => ({
    uid,
    name: editingClassRoomAdvisorNames[idx] || uid
  }));

  if (items.length === 0) {
    chipsBox.innerHTML = `<span style="font-size: 0.78rem; color: var(--textarea-read);">ยังไม่ได้กำหนดครูที่ปรึกษาประจำห้องนี้</span>`;
    return;
  }

  chipsBox.innerHTML = items.map((item, idx) => `
    <span class="badge badge-info" style="padding: 4px 10px; font-size: 0.8rem;">
      <i class="fa-solid fa-user-tie"></i> ${escapeHtml(item.name)}
      <button type="button" data-remove-cr-advisor-idx="${idx}" style="background: none; border: none; color: inherit; cursor: pointer; margin-left: 4px; font-weight: bold;">&times;</button>
    </span>
  `).join('');
}

function populateClassRoomForm(cr = null) {
  editingClassRoomId = cr ? cr.id : null;
  const titleEl = document.getElementById('classRoomFormTitle');
  if (titleEl) {
    titleEl.innerHTML = cr
      ? `<i class="fa-solid fa-pen"></i> แก้ไขห้องเรียน: ${escapeHtml(cr.name)}`
      : `<i class="fa-solid fa-plus-circle"></i> เพิ่มห้องเรียนใหม่`;
  }

  document.getElementById('crNameInput').value = cr ? (cr.name || '') : '';
  document.getElementById('crDepartmentInput').value = cr ? (cr.department || '') : '';

  editingClassRoomAdvisorUids = cr && Array.isArray(cr.advisorUids) ? [...cr.advisorUids] : [];
  editingClassRoomAdvisorNames = cr && Array.isArray(cr.advisorNames) ? [...cr.advisorNames] : [];

  if (!cr && !isGlobalSupervisor() && currentUserUid && !editingClassRoomAdvisorUids.includes(currentUserUid)) {
    editingClassRoomAdvisorUids.push(currentUserUid);
    editingClassRoomAdvisorNames.push(currentUserName || currentUserUid);
  }

  const advisorSelect = document.getElementById('crAdvisorSelect');
  if (advisorSelect) {
    const sortedAdvisors = [...allSystemUsers].sort((a, b) => a.name.localeCompare(b.name, 'th'));
    advisorSelect.innerHTML = `<option value="">-- เลือกครูที่ปรึกษาจากรายชื่อในระบบ --</option>` +
      sortedAdvisors.map(u => `<option value="${u.uid}" data-name="${escapeHtml(u.name)}">${escapeHtml(u.name)}${u.isAdmin ? ' [แอดมิน]' : ''}</option>`).join('');
  }

  renderSelectedClassRoomAdvisorsChips();
}

function renderClassRoomsListInModal() {
  const container = document.getElementById('classRoomsListContainer');
  if (!container) return;

  const list = isGlobalSupervisor() ? internClassRooms : getMyManagedClassRooms();
  if (list.length === 0) {
    container.innerHTML = `<div style="text-align: center; padding: 14px; color: var(--textarea-read); font-size: 0.84rem;">ยังไม่มีรายการห้องเรียน กรอกรหัสห้องด้านล่าง (เช่น HIT-2/1) เพื่อสร้างห้องแรกครับ</div>`;
    return;
  }

  container.innerHTML = list.map(cr => {
    const advisorsText = Array.isArray(cr.advisorNames) && cr.advisorNames.length > 0
      ? cr.advisorNames.join(', ')
      : 'ยังไม่ได้ระบุครูที่ปรึกษา';
    const studentCount = internProfiles.filter(p => (p.classRoom || '').trim() === (cr.name || '').trim()).length;

    return `
      <div class="modal-sub-box" style="padding: 10px 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;">
        <div>
          <div style="font-weight: 600; color: var(--header-text); font-size: 0.92rem; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <span class="badge badge-info" style="font-size: 0.82rem;"><i class="fa-solid fa-door-open"></i> ${escapeHtml(cr.name)}</span>
            ${cr.department ? `<span style="font-size: 0.82rem; color: var(--text-main);">${escapeHtml(cr.department)}</span>` : ''}
            <span style="font-size: 0.78rem; color: var(--primary-color);">(${studentCount} คน)</span>
          </div>
          <div style="font-size: 0.78rem; color: var(--textarea-read); margin-top: 4px;">
            <i class="fa-solid fa-user-tie"></i> ครูที่ปรึกษา: ${escapeHtml(advisorsText)}
          </div>
        </div>
        <div style="display: flex; gap: 6px;">
          <button type="button" class="btn btn-outline" data-edit-cr-id="${cr.id}" style="padding: 4px 10px; font-size: 0.78rem;">
            <i class="fa-solid fa-pen"></i> แก้ไข
          </button>
          ${hasSupervisorManageAccess() ? `
            <button type="button" class="btn btn-outline" data-del-cr-id="${cr.id}" style="padding: 4px 8px; font-size: 0.78rem; color: #e53e3e;">
              <i class="fa-solid fa-trash"></i>
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');
}

async function openManageClassRoomsModal() {
  if (await blockIfImpersonating('จัดการห้องเรียน')) return;
  if (!canManageInterns()) return;

  await loadSystemUsersForPermissions();
  renderClassRoomsListInModal();
  populateClassRoomForm(null);
  document.getElementById('manageClassRoomsModal').style.display = 'flex';
}

// -------------------------------------------------------------
// จัดการสถานที่ฝึกงาน & พิกัด GPS (Locations)
// -------------------------------------------------------------
function syncLocationEditorMapFromInputs() {
  const latVal = parseFloat(document.getElementById('locLatInput')?.value || '');
  const lngVal = parseFloat(document.getElementById('locLngInput')?.value || '');
  const radiusVal = parseInt(document.getElementById('locRadiusInput')?.value || '300', 10) || 300;

  const badge = document.getElementById('locRadiusBadge');
  if (badge) badge.textContent = `${radiusVal} เมตร`;
  const slider = document.getElementById('locRadiusSlider');
  if (slider && Number(slider.value) !== radiusVal) {
    slider.value = Math.min(2000, Math.max(20, radiusVal));
  }

  if (!locationEditorMapInstance || isNaN(latVal) || isNaN(lngVal)) return;

  if (!locationEditorCircle) {
    locationEditorCircle = window.L.circle([latVal, lngVal], {
      radius: radiusVal,
      color: '#0d9488',
      fillColor: '#14b8a6',
      fillOpacity: 0.22,
      weight: 3
    }).addTo(locationEditorMapInstance);
  } else {
    locationEditorCircle.setLatLng([latVal, lngVal]);
    locationEditorCircle.setRadius(radiusVal);
  }

  if (!locationEditorMarker) {
    locationEditorMarker = window.L.marker([latVal, lngVal], {
      draggable: true,
      icon: createCustomPinIcon('target'),
      zIndexOffset: 1000
    }).addTo(locationEditorMapInstance);

    locationEditorMarker.on('drag', (ev) => {
      const pos = ev.target.getLatLng();
      document.getElementById('locLatInput').value = pos.lat.toFixed(6);
      document.getElementById('locLngInput').value = pos.lng.toFixed(6);
      if (locationEditorCircle) locationEditorCircle.setLatLng(pos);
    });

    locationEditorMarker.on('dragend', (ev) => {
      const pos = ev.target.getLatLng();
      document.getElementById('locLatInput').value = pos.lat.toFixed(6);
      document.getElementById('locLngInput').value = pos.lng.toFixed(6);
      syncLocationEditorMapFromInputs();
    });
  } else {
    locationEditorMarker.setLatLng([latVal, lngVal]);
  }

  locationEditorMapInstance.panTo([latVal, lngVal]);
}

function stopLocationEditorLiveTrack() {
  if (locEditorGpsWatchId !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(locEditorGpsWatchId);
    locEditorGpsWatchId = null;
  }
  const btn = document.getElementById('locToggleLiveTrackBtn');
  if (btn) {
    btn.className = 'btn btn-info';
    btn.innerHTML = `<i class="fa-solid fa-satellite-dish"></i> ติดตามตำแหน่งสด: ปิด`;
  }
}

function toggleLocationEditorLiveTrack() {
  if (!navigator.geolocation) return;
  if (locEditorGpsWatchId !== null) {
    stopLocationEditorLiveTrack();
    return;
  }

  const btn = document.getElementById('locToggleLiveTrackBtn');
  if (btn) {
    btn.className = 'btn btn-success';
    btn.innerHTML = `<i class="fa-solid fa-satellite-dish fa-beat"></i> ติดตามตำแหน่งสด: เปิดอยู่`;
  }

  locEditorGpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      document.getElementById('locLatInput').value = pos.coords.latitude.toFixed(6);
      document.getElementById('locLngInput').value = pos.coords.longitude.toFixed(6);
      syncLocationEditorMapFromInputs();
    },
    () => stopLocationEditorLiveTrack(),
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
  );
}

function initLocationEditorMap() {
  const mapEl = document.getElementById('locationEditorMap');
  if (!mapEl || typeof window.L === 'undefined') return;

  const latVal = parseFloat(document.getElementById('locLatInput')?.value || '');
  const lngVal = parseFloat(document.getElementById('locLngInput')?.value || '');
  const hasInit = !isNaN(latVal) && !isNaN(lngVal);

  const centerLat = hasInit ? latVal : DEFAULT_MAP_CENTER.lat;
  const centerLng = hasInit ? lngVal : DEFAULT_MAP_CENTER.lng;

  if (!locationEditorMapInstance) {
    locationEditorMapInstance = window.L.map(mapEl, {
      center: [centerLat, centerLng],
      zoom: 16
    });
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    }).addTo(locationEditorMapInstance);

    locationEditorMapInstance.on('click', (e) => {
      stopLocationEditorLiveTrack();
      document.getElementById('locLatInput').value = e.latlng.lat.toFixed(6);
      document.getElementById('locLngInput').value = e.latlng.lng.toFixed(6);
      syncLocationEditorMapFromInputs();
    });
  }

  setTimeout(() => {
    if (!locationEditorMapInstance) return;
    locationEditorMapInstance.invalidateSize();
    if (hasInit) {
      syncLocationEditorMapFromInputs();
      if (locationEditorCircle) {
        locationEditorMapInstance.fitBounds(locationEditorCircle.getBounds(), { padding: [24, 24], maxZoom: 17 });
      }
    } else if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition((pos) => {
        if (!document.getElementById('locLatInput').value) {
          document.getElementById('locLatInput').value = pos.coords.latitude.toFixed(6);
          document.getElementById('locLngInput').value = pos.coords.longitude.toFixed(6);
          syncLocationEditorMapFromInputs();
        }
      }, () => {}, { enableHighAccuracy: true, timeout: 6000 });
    }
  }, 150);
}

function populateLocationForm(loc = null) {
  stopLocationEditorLiveTrack();
  editingLocationId = loc ? loc.id : null;

  const titleEl = document.getElementById('locationFormModeTitle');
  if (titleEl) {
    titleEl.innerHTML = loc
      ? `<i class="fa-solid fa-pen"></i> แก้ไขสถานที่ฝึกงาน: ${escapeHtml(loc.name)}`
      : `<i class="fa-solid fa-plus-circle"></i> เพิ่มสถานที่ฝึกงานใหม่`;
  }

  document.getElementById('locNameInput').value = loc ? (loc.name || '') : '';
  document.getElementById('locStartTimeInput').value = loc ? (loc.startTime || '08:30') : '08:30';
  document.getElementById('locEndTimeInput').value = loc ? (loc.endTime || '16:30') : '16:30';
  document.getElementById('locRequireGpsCheckbox').checked = loc ? (loc.requireGps !== false) : true;

  const selfieCb = document.getElementById('locRequireSelfieCheckbox');
  if (selfieCb) selfieCb.checked = loc ? (loc.requireSelfie === true) : (checkinConfig.requireSelfie === true);

  const noteCb = document.getElementById('locRequireNoteCheckbox');
  if (noteCb) noteCb.checked = loc ? (loc.requireNote === true) : (checkinConfig.requireNote === true);

  document.getElementById('locLatInput').value = loc && loc.lat !== null && loc.lat !== undefined ? loc.lat : '';
  document.getElementById('locLngInput').value = loc && loc.lng !== null && loc.lng !== undefined ? loc.lng : '';

  const rad = loc ? (Number(loc.radiusMeters) || 300) : 300;
  document.getElementById('locRadiusInput').value = rad;
  document.getElementById('locRadiusSlider').value = Math.min(2000, Math.max(20, rad));
  document.getElementById('locRadiusBadge').textContent = `${rad} เมตร`;

  initLocationEditorMap();
}

function renderLocationsListInModal() {
  const container = document.getElementById('locationsListContainer');
  if (!container) return;

  if (internLocations.length === 0) {
    container.innerHTML = `<div style="text-align: center; padding: 14px; color: var(--textarea-read); font-size: 0.84rem;">ยังไม่มีสถานที่ฝึกงาน กรอกข้อมูลด้านล่างเพื่อสร้างสถานที่แรกครับ</div>`;
    return;
  }

  container.innerHTML = internLocations.map(loc => {
    const coordText = hasValidCoords(loc)
      ? `พิกัด: ${Number(loc.lat).toFixed(4)}, ${Number(loc.lng).toFixed(4)} (รัศมี ${loc.radiusMeters || 300} ม.)`
      : 'ยังไม่ปักหมุด GPS';
    const reqBadges = [
      loc.requireSelfie === true ? '<span class="badge badge-low">บังคับรูป</span>' : '',
      loc.requireNote === true ? '<span class="badge badge-low">บังคับบันทึกงาน</span>' : ''
    ].filter(Boolean).join(' ');

    return `
      <div class="modal-sub-box" style="padding: 10px 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;">
        <div>
          <div style="font-weight: 600; color: var(--header-text); font-size: 0.9rem; display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
            <span>${escapeHtml(loc.name)}</span>
            ${reqBadges}
          </div>
          <div style="font-size: 0.76rem; color: var(--textarea-read); margin-top: 2px;">
            <i class="fa-solid fa-location-dot" style="color: #e53e3e;"></i> ${coordText} &nbsp;|&nbsp;
            <i class="fa-regular fa-clock"></i> เข้า ${escapeHtml(loc.startTime || '08:30')} - ออก ${escapeHtml(loc.endTime || '16:30')}
          </div>
        </div>
        <div style="display: flex; gap: 6px;">
          <button type="button" class="btn btn-outline" data-edit-loc-id="${loc.id}" style="padding: 4px 10px; font-size: 0.78rem;">
            <i class="fa-solid fa-pen"></i> แก้ไข / ปักหมุด
          </button>
          ${hasSupervisorManageAccess() ? `
            <button type="button" class="btn btn-outline" data-del-loc-id="${loc.id}" style="padding: 4px 8px; font-size: 0.78rem; color: #e53e3e;">
              <i class="fa-solid fa-trash"></i>
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');
}

async function openManageLocationsModal() {
  if (await blockIfImpersonating('จัดการสถานที่ฝึกงาน')) return;
  if (!canManageInterns()) return;

  renderLocationsListInModal();
  populateLocationForm(null);
  document.getElementById('manageLocationsModal').style.display = 'flex';
}

// -------------------------------------------------------------
// Impersonation Banner
// -------------------------------------------------------------
async function exitImpersonationAndReturnAdmin() {
  const backup = parseStoredJson('adminBackupSession', null);
  if (backup) {
    localStorage.setItem('inspectorName', backup.inspectorName || 'ผู้ดูแลระบบ');
    if (backup.username) localStorage.setItem('username', backup.username);
    localStorage.setItem('userRole', backup.userRole || 'admin');
    localStorage.setItem('isApproved', backup.isApproved !== undefined ? String(backup.isApproved) : 'true');
    localStorage.setItem('assignedRooms', backup.assignedRooms || '[]');
    localStorage.setItem('userPermissions', backup.userPermissions || '{}');
    if (backup.allowedServices) {
      localStorage.setItem('allowedServices', backup.allowedServices);
    } else {
      localStorage.removeItem('allowedServices');
    }
    if (backup.currentUserId) localStorage.setItem('currentUserId', backup.currentUserId);
  } else {
    localStorage.setItem('userRole', 'admin');
    localStorage.setItem('isApproved', 'true');
  }

  localStorage.setItem('isInspectorLoggedIn', 'true');
  localStorage.removeItem('isImpersonating');
  localStorage.removeItem('impersonatedUserId');
  localStorage.removeItem('adminBackupSession');

  const isSubPage = window.location.pathname.includes('/pages/');
  window.location.href = backup?.adminReturnUrl || (isSubPage ? './admin.html' : './pages/admin.html');
}

function renderImpersonationBanner() {
  const existing = document.getElementById('impersonationBanner') || document.getElementById('impersonationTopBanner');
  if (!isImpersonationActive()) {
    document.body.classList.remove('is-impersonating');
    if (existing) existing.remove();
    return;
  }

  document.body.classList.add('is-impersonating');
  const targetName = localStorage.getItem('inspectorName') || 'ผู้ใช้งาน';

  if (existing) {
    const nameSpan = existing.querySelector('.impersonation-target-name') || existing.querySelector('#impBannerUserName');
    if (nameSpan) nameSpan.textContent = targetName;
    return;
  }

  const banner = document.createElement('div');
  banner.id = 'impersonationBanner';
  banner.className = 'impersonation-banner no-print';
  banner.style.cssText = `
    position: sticky; top: 0; z-index: 9998; width: 100%;
    background: linear-gradient(90deg, #6b21a8 0%, #7e22ce 50%, #9333ea 100%);
    color: #ffffff; padding: 8px 20px;
    display: flex; justify-content: space-between; align-items: center; gap: 12px;
    font-size: 0.9rem; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.25);
    font-family: 'Kanit', sans-serif;
  `;
  banner.innerHTML = `
    <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
      <i class="fa-solid fa-eye" style="font-size: 1rem; flex-shrink: 0;"></i>
      <span style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
        กำลังดูหน้าจอและทดสอบสิทธิ์ในฐานะ: <strong>${escapeHtml(targetName)}</strong> (โหมดดูอย่างเดียว)
      </span>
    </div>
    <button type="button" id="exitImpersonationBtn" style="
      background: #ffffff; color: #6b21a8; border: none; padding: 6px 14px; border-radius: 8px;
      font-weight: 600; font-size: 0.85rem; cursor: pointer; flex-shrink: 0;
      display: inline-flex; align-items: center; gap: 6px; font-family: 'Kanit', sans-serif;
    ">
      <i class="fa-solid fa-rotate-left"></i> <span>กลับสู่โหมดแอดมิน</span>
    </button>
  `;
  document.body.prepend(banner);

  banner.querySelector('#exitImpersonationBtn')?.addEventListener('click', () => {
    if (window.PermGuard && typeof window.PermGuard.exitImpersonation === 'function') {
      window.PermGuard.exitImpersonation();
    } else {
      exitImpersonationAndReturnAdmin();
    }
  });
}

// -------------------------------------------------------------
// 5. นาฬิกาเรียลไทม์ & ค้นหาข้อมูลนักศึกษาของบัญชีปัจจุบัน
// -------------------------------------------------------------
function startLiveClock() {
  if (liveClockTimer) clearInterval(liveClockTimer);
  const updateClock = () => {
    const now = new Date();
    const timeStr = now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const dateStr = now.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

    const clockEl = document.getElementById('liveClockDisplay');
    const dateEl = document.getElementById('liveDateDisplay');
    const modalClockEl = document.getElementById('modalClockText');

    if (clockEl) clockEl.textContent = timeStr;
    if (dateEl) dateEl.textContent = dateStr;
    if (modalClockEl) modalClockEl.textContent = timeStr;
  };
  updateClock();
  liveClockTimer = setInterval(updateClock, 1000);
}

function getCurrentUserInternProfile() {
  if (currentUserUid) {
    const byUid = internProfiles.find(p => p.linkedUid === currentUserUid);
    if (byUid) return byUid;
  }
  if (currentUserName) {
    const clean = currentUserName.trim().toLowerCase();
    const cleanNorm = normalizePersonName(currentUserName);
    const byName = internProfiles.find(p =>
      (p.fullName || '').trim().toLowerCase() === clean ||
      (p.linkedAccountName || '').trim().toLowerCase() === clean ||
      (cleanNorm && normalizePersonName(p.fullName) === cleanNorm)
    );
    if (byName) return byName;
  }
  return null;
}

function getMyCheckinLogs() {
  const myProfile = getCurrentUserInternProfile();
  return allCheckinLogs.filter(log => {
    if (currentUserUid && log.internUid === currentUserUid) return true;
    if (myProfile && log.internProfileId === myProfile.id) return true;
    if (currentUserName && normalizePersonName(log.internName) === normalizePersonName(currentUserName)) return true;
    if (myProfile && normalizePersonName(log.internName) === normalizePersonName(myProfile.fullName)) return true;
    return false;
  });
}

function getMyLeaveRequests() {
  const myProfile = getCurrentUserInternProfile();
  return allLeaveRequests.filter(lv => {
    if (currentUserUid && lv.internUid === currentUserUid) return true;
    if (myProfile && lv.internProfileId === myProfile.id) return true;
    if (currentUserName && normalizePersonName(lv.internName) === normalizePersonName(currentUserName)) return true;
    if (myProfile && normalizePersonName(lv.internName) === normalizePersonName(myProfile.fullName)) return true;
    return false;
  });
}

// -------------------------------------------------------------
// 6. Auth & Role View Switcher (ควบคุมการแสดงแท็บตามสิทธิ์)
// -------------------------------------------------------------
async function updateRoleAndUI() {
  renderImpersonationBanner();

  const isImp = isImpersonationActive();
  const isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true' || isImp;
  const fullName = localStorage.getItem('inspectorName') || localStorage.getItem('username') || 'ผู้ตรวจสอบ';
  const userRole = localStorage.getItem('userRole') || 'guest';

  currentUserRole = isInspectorLoggedIn ? userRole : 'guest';
  currentUserName = isInspectorLoggedIn ? fullName : '';
  isUserApprovedState = localStorage.getItem('isApproved') === 'true' || isAdminUser();
  currentUserPermissions = parseStoredJson('userPermissions', {});
  currentAllowedServices = parseStoredJson('allowedServices', null);

  if (isInspectorLoggedIn && !(await enforceServiceStep1Access())) return;

  const loginTriggerBtn = document.getElementById('loginTriggerBtn');
  if (loginTriggerBtn) {
    if (isInspectorLoggedIn) {
      loginTriggerBtn.classList.remove('guest-mode');
      loginTriggerBtn.classList.add('inspector-mode');
      loginTriggerBtn.innerHTML = isImp
        ? `<i class="fa-solid fa-eye"></i> <span id="userStatusText">${escapeHtml(fullName)} (โหมดดูอย่างเดียว)</span>`
        : `<i class="fa-solid fa-user-check"></i> <span id="userStatusText">${escapeHtml(fullName)} (ออกจากระบบ)</span>`;
    } else {
      loginTriggerBtn.classList.remove('inspector-mode');
      loginTriggerBtn.classList.add('guest-mode');
      loginTriggerBtn.innerHTML = `<i class="fa-solid fa-user-shield"></i> <span id="userStatusText">ผู้เยี่ยมชม (เข้าสู่ระบบ)</span>`;
    }
  }

  const showSupervisorView = hasSupervisorManageAccess() || canViewSupervisorDashboard();
  const showManageButtons = hasSupervisorManageAccess();
  const isAdmin = isAdminUser();
  const managedRooms = getMyManagedClassRooms();

  const roleBadge = document.getElementById('roleBadgeHeader');
  const openStudentOffDaysBtn = document.getElementById('openStudentOffDaysModalBtn');
  const openManageLeavesBtn = document.getElementById('openManageLeavesModalBtn');
  const openManageHolidaysBtn = document.getElementById('openManageHolidaysModalBtn');
  const openRetroBtn = document.getElementById('openRetroCheckinModalBtn');
  const tabAddRetroBtn = document.getElementById('tabAddRetroLogBtn');
  const addInternBtn = document.getElementById('openAddInternModalBtn');
  const manageClassRoomsBtn = document.getElementById('openManageClassRoomsModalBtn');
  const manageLocBtn = document.getElementById('openManageLocationsModalBtn');
  const configBtn = document.getElementById('openCheckinConfigModalBtn');
  const permBtn = document.getElementById('openPermissionsModalBtn');
  const exportBtn = document.getElementById('exportAllCsvBtn');

  const internHeroWrapper = document.getElementById('internHeroWrapper');
  const supervisorTopFilter = document.getElementById('supervisorTopFilterSection');

  if (openStudentOffDaysBtn) openStudentOffDaysBtn.style.display = showSupervisorView ? 'none' : 'inline-flex';
  if (openManageLeavesBtn) openManageLeavesBtn.style.display = showManageButtons ? 'inline-flex' : 'none';
  if (openManageHolidaysBtn) openManageHolidaysBtn.style.display = showManageButtons ? 'inline-flex' : 'none';
  if (openRetroBtn) openRetroBtn.style.display = showManageButtons ? 'inline-flex' : 'none';
  if (tabAddRetroBtn) tabAddRetroBtn.style.display = showManageButtons ? 'inline-flex' : 'none';
  if (addInternBtn) addInternBtn.style.display = showManageButtons ? 'inline-flex' : 'none';
  if (manageClassRoomsBtn) manageClassRoomsBtn.style.display = showManageButtons ? 'inline-flex' : 'none';
  if (manageLocBtn) manageLocBtn.style.display = showManageButtons ? 'inline-flex' : 'none';
  if (configBtn) configBtn.style.display = isGlobalSupervisor() && !isImp ? 'inline-flex' : 'none';
  if (permBtn) permBtn.style.display = isAdmin ? 'inline-flex' : 'none';
  if (exportBtn) exportBtn.style.display = showSupervisorView ? 'inline-flex' : 'none';

  document.querySelectorAll('#mainTabsBar .supervisor-only-tab').forEach(tabBtn => {
    tabBtn.style.display = showSupervisorView ? 'inline-flex' : 'none';
  });

  updatePendingLeaveBadge();

  if (showSupervisorView) {
    const filterClassSelect = document.getElementById('filterClassRoomSelect');
    if (filterClassSelect) {
      const visibleRoomNames = getVisibleClassRoomNames();
      const prevVal = filterClassSelect.value || selectedDashboardClassRoom;
      let optsHtml = '';
      if (isGlobalSupervisor() || visibleRoomNames.length > 1) {
        optsHtml += `<option value="ALL">-- แสดงทุกห้องเรียนที่ดูแล (${visibleRoomNames.length} ห้อง) --</option>`;
      }
      optsHtml += visibleRoomNames.map(roomName =>
        `<option value="${escapeHtml(roomName)}">ห้อง ${escapeHtml(roomName)}</option>`
      ).join('');

      filterClassSelect.innerHTML = optsHtml;
      if (visibleRoomNames.includes(prevVal) || (prevVal === 'ALL' && (isGlobalSupervisor() || visibleRoomNames.length > 1))) {
        filterClassSelect.value = prevVal;
      } else if (visibleRoomNames.length === 1) {
        filterClassSelect.value = visibleRoomNames[0];
      } else {
        filterClassSelect.value = 'ALL';
      }
      selectedDashboardClassRoom = filterClassSelect.value;
    }

    if (roleBadge) {
      if (isImp) {
        roleBadge.textContent = 'โหมดดูอย่างเดียว (ทดสอบสิทธิ์)';
      } else if (isAdmin) {
        roleBadge.textContent = 'ผู้ดูแลระบบ (Admin - ดูได้ทุกห้อง)';
      } else if (isGlobalSupervisor()) {
        roleBadge.textContent = 'ผู้ดูแลระบบฝึกงาน (ดูได้ทุกห้อง)';
      } else if (managedRooms.length > 0) {
        roleBadge.textContent = `ครูที่ปรึกษาประจำห้อง (${managedRooms.map(r => r.name).join(', ')})`;
      } else {
        roleBadge.textContent = 'พี่เลี้ยง / ผู้ดูแลนักศึกษาฝึกงาน';
      }
    }

    if (internHeroWrapper) internHeroWrapper.style.display = 'none';
    if (supervisorTopFilter) supervisorTopFilter.style.display = 'flex';

    const validSupervisorTabs = ['internRosterTab', 'todayStatusTab', 'myHistoryTab'];
    const targetTab = validSupervisorTabs.includes(activeMainTabId) ? activeMainTabId : 'internRosterTab';
    switchMainTab(targetTab);
  } else {
    if (roleBadge) {
      const myProf = getCurrentUserInternProfile();
      const myLoc = myProf?.locationId ? internLocations.find(l => l.id === myProf.locationId) : null;
      roleBadge.textContent = isInspectorLoggedIn
        ? (myProf?.classRoom ? `นักศึกษาฝึกงาน (${myProf.classRoom}${myLoc ? ` - ${myLoc.name}` : ''})` : 'นักศึกษาฝึกงาน')
        : 'ผู้เยี่ยมชม';
    }

    if (internHeroWrapper) internHeroWrapper.style.display = 'flex';
    if (supervisorTopFilter) supervisorTopFilter.style.display = 'none';

    renderInternHeroCard();
    switchMainTab('myHistoryTab');
  }
}

async function handleLogoutFromPage() {
  if (await blockIfImpersonating('ออกจากระบบ')) return;
  const isConfirmed = await showSystemDialog({
    title: 'ยืนยันการออกจากระบบ',
    message: `คุณต้องการออกจากระบบ (${currentUserName || 'ผู้ใช้งาน'}) ใช่หรือไม่?`,
    type: 'warning',
    isConfirm: true,
    confirmText: 'ออกจากระบบ'
  });
  if (!isConfirmed) return;

  if (unsubscribeUserDoc) {
    unsubscribeUserDoc();
    unsubscribeUserDoc = null;
  }
  try { await signOut(auth); } catch (_) {}
  localStorage.setItem('isInspectorLoggedIn', 'false');
  localStorage.setItem('userRole', 'guest');
  localStorage.setItem('isApproved', 'false');
  localStorage.removeItem('inspectorName');
  localStorage.removeItem('username');
  localStorage.removeItem('assignedRooms');
  localStorage.removeItem('userPermissions');
  localStorage.removeItem('allowedServices');
  localStorage.removeItem('isImpersonating');
  localStorage.removeItem('impersonatedUserId');
  localStorage.removeItem('adminBackupSession');
  currentUserUid = '';
  activeMainTabId = 'internRosterTab';
  await updateRoleAndUI();
}

// -------------------------------------------------------------
// 7. Render กล่องนาฬิกาเช็คอิน & แท็บ "ประวัติการลงเวลา & การลาของฉัน"
// -------------------------------------------------------------
function renderInternHeroCard() {
  const todayKey = getTodayDateKey();
  const myLogs = getMyCheckinLogs();
  const todayLog = myLogs.find(l => l.dateKey === todayKey);
  const myProf = getCurrentUserInternProfile();
  const effectiveCfg = getEffectiveLocationConfig(myProf?.locationId || '');
  const todayLeave = findLeaveForPersonOnDate({
    id: myProf?.id,
    uid: currentUserUid,
    name: myProf?.fullName || currentUserName
  }, todayKey, false);
  const todayHoliday = checkHolidayStatusForPerson(myProf, todayKey);

  const statusBanner = document.getElementById('todayMyStatusBanner');
  const checkInBtn = document.getElementById('heroCheckInBtn');
  const checkOutBtn = document.getElementById('heroCheckOutBtn');

  if (statusBanner) {
    if (todayLog) {
      if (!todayLog.checkOutTimeMs) {
        const lateBadge = todayLog.isLate
          ? `<span class="badge badge-low"><i class="fa-solid fa-triangle-exclamation"></i> มาสาย</span>`
          : `<span class="badge badge-ok"><i class="fa-solid fa-check"></i> ตรงเวลา</span>`;
        const editedBadge = todayLog.isEdited
          ? `<span class="badge badge-info"><i class="fa-solid fa-pen-to-square"></i> มีการแก้ไขเวลา</span>`
          : '';
        statusBanner.innerHTML = `
          <div style="display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap;">
            <span>เช็คอินเข้างานวันนี้แล้วเวลา <strong>${formatTimeFromMs(todayLog.checkInTimeMs)}</strong></span>
            ${lateBadge}
            ${editedBadge}
          </div>
        `;
        if (checkInBtn) checkInBtn.style.display = 'none';
        if (checkOutBtn) checkOutBtn.style.display = 'inline-flex';
      } else {
        const hrs = Number(todayLog.workedHours || 0).toFixed(2);
        const editedBadge = todayLog.isEdited
          ? `<span class="badge badge-info"><i class="fa-solid fa-pen-to-square"></i> มีการแก้ไขเวลา</span>`
          : '';
        statusBanner.innerHTML = `
          <div style="display: flex; align-items: center; justify-content: center; gap: 6px; flex-wrap: wrap;">
            <span class="badge badge-ok"><i class="fa-solid fa-circle-check"></i> ลงเวลาครบถ้วนแล้ววันนี้</span>
            ${editedBadge}
          </div>
          <div style="margin-top: 4px; font-size: 0.84rem;">
            เข้างาน <strong>${formatTimeFromMs(todayLog.checkInTimeMs)}</strong> — ออกงาน <strong>${formatTimeFromMs(todayLog.checkOutTimeMs)}</strong> (รวม <strong>${hrs} ชม.</strong>)
          </div>
        `;
        if (checkInBtn) checkInBtn.style.display = 'none';
        if (checkOutBtn) checkOutBtn.style.display = 'none';
      }
    } else if (todayLeave) {
      const isApprovedLeave = isLeaveStatusApproved(todayLeave.status);
      statusBanner.innerHTML = `
        <div style="display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap;">
          <span class="badge" style="background: rgba(128, 90, 213, 0.18); color: #805ad5; border: 1px solid rgba(128, 90, 213, 0.4);">
            <i class="fa-solid fa-file-medical"></i> ${isApprovedLeave ? `ลาฝึกงาน (${escapeHtml(todayLeave.leaveType)}) — อนุมัติแล้ว` : `ส่งคำขอลา (${escapeHtml(todayLeave.leaveType)}) — รออนุมัติ`}
          </span>
        </div>
        <div style="margin-top: 4px; font-size: 0.82rem; color: var(--textarea-read);">
          เหตุผล: ${escapeHtml(todayLeave.reason || '-')}
        </div>
      `;
      if (checkInBtn) checkInBtn.style.display = isApprovedLeave ? 'none' : 'inline-flex';
      if (checkOutBtn) checkOutBtn.style.display = 'none';
    } else if (todayHoliday) {
      statusBanner.innerHTML = `
        <div style="display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap;">
          <span class="badge" style="background: rgba(13, 148, 136, 0.18); color: #0d9488; border: 1px solid rgba(13, 148, 136, 0.45);">
            <i class="fa-solid fa-umbrella-beach"></i> วันนี้เป็น${escapeHtml(todayHoliday.title)}
          </span>
        </div>
        <div style="margin-top: 4px; font-size: 0.82rem; color: var(--textarea-read);">
          ไม่ต้องเช็คอินเข้างานในวันนี้ (หากมาฝึกงานพิเศษ สามารถกดเช็คอินได้ตามปกติ)
        </div>
      `;
      if (checkInBtn) checkInBtn.style.display = 'inline-flex';
      if (checkOutBtn) checkOutBtn.style.display = 'none';
    } else {
      const locLabel = effectiveCfg.id ? `สถานที่: <strong>${escapeHtml(effectiveCfg.name)}</strong> | ` : '';
      const radiusNote = hasValidCoords(effectiveCfg)
        ? ` | รัศมี <strong>${effectiveCfg.radiusMeters} ม.</strong>`
        : '';
      const pastHalfToday = isPastHalfInternshipDay(todayKey, myProf?.locationId || '');
      const midpointStr = formatMinutesToHHMM(getMidpointMinutesForLocation(myProf?.locationId || ''));

      if (pastHalfToday) {
        statusBanner.innerHTML = `
          <div style="display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap;">
            <span class="badge badge-out"><i class="fa-solid fa-user-xmark"></i> ขาดฝึกงานวันนี้ (เลยครึ่งเวลาฝึกงาน ${midpointStr} น.)</span>
          </div>
          <div style="margin-top: 4px; font-size: 0.82rem; color: var(--textarea-read);">
            ${locLabel}หากวันนี้เป็นวันหยุดของคุณ สามารถกดปุ่ม <strong>"ตั้งวันหยุดฝึกงาน"</strong> หรือ <strong>"แจ้งลาฝึกงาน"</strong> ได้ครับ
          </div>
        `;
      } else {
        statusBanner.innerHTML = `<i class="fa-regular fa-clock" style="color: var(--primary-color);"></i> ${locLabel}วันนี้ (<strong>${formatThaiDateKey(todayKey)}</strong>) ยังไม่ได้ลงเวลาเข้างาน (เข้างาน <strong>${escapeHtml(effectiveCfg.startTime)} น.</strong>${radiusNote})`;
      }
      if (checkInBtn) checkInBtn.style.display = 'inline-flex';
      if (checkOutBtn) checkOutBtn.style.display = 'none';
    }
  }
}

function renderMyOwnHistoryPanel() {
  const myLogs = getMyCheckinLogs();
  const myLeaves = getMyLeaveRequests();
  const myProf = getCurrentUserInternProfile();

  const totalDays = myLogs.length;
  const lateCount = myLogs.filter(l => l.isLate === true).length;
  const approvedLeaveDays = myLeaves
    .filter(lv => isLeaveStatusApproved(lv.status))
    .reduce((sum, lv) => sum + (Number(lv.daysCount) || countInclusiveDays(lv.startDateKey, lv.endDateKey)), 0);
  const totalHours = myLogs.reduce((sum, l) => sum + (Number(l.workedHours) || 0), 0);

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  setTxt('myStatDaysPresent', `${totalDays} วัน`);
  setTxt('myStatDaysLate', `${lateCount} ครั้ง`);
  setTxt('myStatDaysLeave', `${approvedLeaveDays} วัน`);

  if (myProf && myProf.targetHours) {
    setTxt('myStatTotalHours', `${totalHours.toFixed(1)} / ${myProf.targetHours} ชม.`);
  } else {
    setTxt('myStatTotalHours', `${totalHours.toFixed(1)} ชม.`);
  }

  // สรุปวันหยุดประจำสัปดาห์ของฉัน & วันหยุดราชการที่กำลังจะมาถึง
  const offDaysSummaryEl = document.getElementById('myWeeklyOffDaysSummaryText');
  if (offDaysSummaryEl) {
    const myOffDays = getEffectiveWeeklyOffDays(myProf);
    const noteStr = myProf?.offDaysNote ? ` (${myProf.offDaysNote})` : '';
    offDaysSummaryEl.textContent = `${formatWeeklyOffDaysText(myOffDays)}${noteStr}`;
  }

  const upcomingHolidayEl = document.getElementById('upcomingPublicHolidaySummaryText');
  if (upcomingHolidayEl) {
    const todayKey = getTodayDateKey();
    const nextHolidays = publicHolidays
      .filter(h => (h.dateKey || '') >= todayKey)
      .slice(0, 3);
    if (nextHolidays.length === 0) {
      upcomingHolidayEl.textContent = `วันหยุดราชการในระบบทั้งหมด: ${publicHolidays.length} วัน (ยังไม่มีวันหยุดราชการที่กำลังจะถึง)`;
    } else {
      upcomingHolidayEl.innerHTML = `<i class="fa-solid fa-calendar-days" style="color: #dd6b20;"></i> วันหยุดราชการถัดไป: ` +
        nextHolidays.map(h => `<strong>${formatThaiDateKey(h.dateKey)}</strong> (${escapeHtml(h.name)})`).join(' • ');
    }
  }

  // Render ประวัติคำขอลาของฉัน
  const leavesContainer = document.getElementById('myOwnLeaveRequestsContainer');
  if (leavesContainer) {
    if (myLeaves.length === 0) {
      leavesContainer.innerHTML = `<div style="font-size: 0.82rem; color: var(--textarea-read); padding: 6px 0;">ยังไม่มีประวัติการแจ้งลาฝึกงาน</div>`;
    } else {
      leavesContainer.innerHTML = myLeaves.map(lv => renderSingleLeaveCard(lv, false, true)).join('');
    }
  }

  const printMyBtn = document.getElementById('printMyOwnTimesheetBtn');
  if (printMyBtn) {
    printMyBtn.style.display = myProf ? 'inline-flex' : 'none';
  }

  const monthFilter = (document.getElementById('filterMyHistoryMonthInput')?.value || '').trim();
  const statusFilter = document.getElementById('filterMyHistoryStatusSelect')?.value || 'ALL';

  const filteredLogs = myLogs.filter(log => {
    if (monthFilter && !(log.dateKey || '').startsWith(monthFilter)) return false;
    if (statusFilter === 'ONTIME' && log.isLate === true) return false;
    if (statusFilter === 'LATE' && log.isLate !== true) return false;
    if (statusFilter === 'NO_OUT' && Boolean(log.checkOutTimeMs)) return false;
    return true;
  });

  const container = document.getElementById('myOwnCheckinLogsContainer');
  if (!container) return;

  if (myLogs.length === 0) {
    container.innerHTML = `<div style="text-align: center; padding: 24px; color: var(--textarea-read); font-size: 0.86rem;">ยังไม่มีประวัติการเช็คอินของบัญชีนี้ กดปุ่ม <strong>"ลงเวลาเข้า-ออกงาน"</strong> เพื่อเริ่มลงเวลาได้เลยครับ</div>`;
    return;
  }

  if (filteredLogs.length === 0) {
    container.innerHTML = `<div style="text-align: center; padding: 20px; color: var(--textarea-read); font-size: 0.86rem;">ไม่พบประวัติการเช็คอินที่ตรงกับเงื่อนไขที่เลือก</div>`;
    return;
  }

  container.innerHTML = filteredLogs.map(log => renderSingleCheckinCard(log, false)).join('');
}

// -------------------------------------------------------------
// 8. Render มุมมองหลังบ้าน (กรองตามห้องเรียน & แยกห้องใครห้องมัน)
// -------------------------------------------------------------
function getScopedInternProfilesAndLogs() {
  const visibleRooms = new Set(getVisibleClassRoomNames());
  const globalAccess = isGlobalSupervisor() || (currentUserPermissions && currentUserPermissions.canViewInterns === true);

  let scopedProfiles = internProfiles;

  if (!globalAccess) {
    scopedProfiles = scopedProfiles.filter(p => {
      const room = (p.classRoom || '').trim();
      return room && visibleRooms.has(room);
    });
  }

  if (selectedDashboardClassRoom && selectedDashboardClassRoom !== 'ALL') {
    scopedProfiles = scopedProfiles.filter(p => (p.classRoom || '').trim() === selectedDashboardClassRoom);
  }

  const profIds = new Set(scopedProfiles.map(p => p.id));
  const profUids = new Set(scopedProfiles.map(p => p.linkedUid).filter(Boolean));
  const profNames = new Set(scopedProfiles.map(p => (p.fullName || '').trim().toLowerCase()));
  const profNormNames = new Set(scopedProfiles.map(p => normalizePersonName(p.fullName)).filter(Boolean));

  let scopedLogs = allCheckinLogs.filter(l => {
    if (selectedDashboardClassRoom && selectedDashboardClassRoom !== 'ALL') {
      if ((l.classRoom || '').trim() === selectedDashboardClassRoom) return true;
    } else if (globalAccess) {
      return true;
    }
    return (
      (l.internProfileId && profIds.has(l.internProfileId)) ||
      (l.internUid && profUids.has(l.internUid)) ||
      profNames.has((l.internName || '').trim().toLowerCase()) ||
      profNormNames.has(normalizePersonName(l.internName))
    );
  });

  let scopedLeaves = allLeaveRequests.filter(lv => {
    if (selectedDashboardClassRoom && selectedDashboardClassRoom !== 'ALL') {
      if ((lv.classRoom || '').trim() === selectedDashboardClassRoom) return true;
    } else if (globalAccess) {
      return true;
    }
    return (
      (lv.internProfileId && profIds.has(lv.internProfileId)) ||
      (lv.internUid && profUids.has(lv.internUid)) ||
      profNames.has((lv.internName || '').trim().toLowerCase()) ||
      profNormNames.has(normalizePersonName(lv.internName))
    );
  });

  return { scopedProfiles, scopedLogs, scopedLeaves };
}

function updatePendingLeaveBadge() {
  const badgeEl = document.getElementById('pendingLeaveCountBadge');
  if (!badgeEl) return;
  if (!hasSupervisorManageAccess()) {
    badgeEl.style.display = 'none';
    return;
  }
  const { scopedLeaves } = getScopedInternProfilesAndLogs();
  const pendingCount = scopedLeaves.filter(lv => isLeaveStatusPending(lv.status)).length;
  if (pendingCount > 0) {
    badgeEl.textContent = pendingCount;
    badgeEl.style.display = 'inline-block';
  } else {
    badgeEl.style.display = 'none';
  }
}

function renderSupervisorBackoffice() {
  updatePendingLeaveBadge();

  const showManageButtons = hasSupervisorManageAccess();
  const dateInput = document.getElementById('filterLogDateInput');
  const selectedDateKey = (dateInput && dateInput.value) ? dateInput.value : getTodayDateKey();
  const todayKey = getTodayDateKey();

  const dateDisplayEl = document.getElementById('selectedDateDisplayText');
  if (dateDisplayEl) {
    dateDisplayEl.textContent = selectedDateKey === todayKey
      ? `วันนี้ (${formatThaiDateKey(selectedDateKey)})`
      : formatThaiDateKey(selectedDateKey);
  }

  const pubHolidayOnSelected = findPublicHolidayOnDate(selectedDateKey);
  const holidayBannerBadgeEl = document.getElementById('selectedDateHolidayBannerBadge');
  if (holidayBannerBadgeEl) {
    if (pubHolidayOnSelected) {
      holidayBannerBadgeEl.style.display = 'inline-flex';
      holidayBannerBadgeEl.innerHTML = `<span class="badge" style="background: rgba(221, 107, 32, 0.16); color: #dd6b20; border: 1px solid rgba(221, 107, 32, 0.45);"><i class="fa-solid fa-umbrella-beach"></i> ${escapeHtml(pubHolidayOnSelected.name)}</span>`;
    } else {
      holidayBannerBadgeEl.style.display = 'none';
      holidayBannerBadgeEl.innerHTML = '';
    }
  }

  const { scopedProfiles, scopedLogs, scopedLeaves } = getScopedInternProfilesAndLogs();

  const dailyLogs = scopedLogs.filter(l => l.dateKey === selectedDateKey);
  const totalInterns = scopedProfiles.length;
  const checkedInCount = dailyLogs.length;
  const lateCount = dailyLogs.filter(l => l.isLate === true).length;

  let leaveCount = 0;
  let holidayCount = 0;
  let absentOrNotYetCount = 0;
  let actualAbsentCount = 0;
  const countedLeaveIds = new Set();

  scopedProfiles.forEach(prof => {
    const hasLogOnDate = dailyLogs.some(l =>
      l.internProfileId === prof.id ||
      (prof.linkedUid && l.internUid === prof.linkedUid) ||
      normalizePersonName(l.internName) === normalizePersonName(prof.fullName)
    );
    if (hasLogOnDate) return;

    const approvedLeave = findLeaveForPersonOnDate(prof, selectedDateKey, true);
    if (approvedLeave) {
      leaveCount++;
      countedLeaveIds.add(approvedLeave.id);
      return;
    }

    const holidayStatus = checkHolidayStatusForPerson(prof, selectedDateKey);
    if (holidayStatus) {
      holidayCount++;
      return;
    }

    absentOrNotYetCount++;
    if (isPastHalfInternshipDay(selectedDateKey, prof.locationId || '')) {
      actualAbsentCount++;
    }
  });

  // นับรวมรายการลาที่อนุมัติแล้วในวันที่เลือก กรณีนักศึกษายังไม่มีโปรไฟล์ในทะเบียนห้อง
  scopedLeaves.forEach(lv => {
    if (!isLeaveStatusApproved(lv.status)) return;
    if (countedLeaveIds.has(lv.id)) return;
    const start = (lv.startDateKey || lv.startDate || '').trim();
    const end = (lv.endDateKey || lv.endDate || start).trim();
    if (start && selectedDateKey >= start && selectedDateKey <= end) {
      leaveCount++;
      countedLeaveIds.add(lv.id);
    }
  });

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  setTxt('statTotalInterns', totalInterns);
  setTxt('statCheckedInToday', checkedInCount);
  setTxt('statLateToday', lateCount);
  setTxt('statLeaveToday', leaveCount);
  setTxt('statHolidayToday', holidayCount);

  const absentLabelEl = document.getElementById('statAbsentLabel');
  if (selectedDateKey < todayKey) {
    if (absentLabelEl) absentLabelEl.textContent = 'ขาดฝึกงาน';
    setTxt('statAbsentToday', actualAbsentCount);
  } else if (actualAbsentCount > 0) {
    if (absentLabelEl) absentLabelEl.textContent = 'ขาดฝึกงาน (เลยครึ่งเวลา)';
    setTxt('statAbsentToday', actualAbsentCount);
  } else {
    if (absentLabelEl) absentLabelEl.textContent = 'ยังไม่เช็คอิน';
    setTxt('statAbsentToday', absentOrNotYetCount);
  }

  // แท็บ 1: ทะเบียนนักศึกษา & ชั่วโมงสะสม (จัดกลุ่มแยกตามห้องเรียน)
  const groupedContainer = document.getElementById('internRosterGroupedContainer');
  if (groupedContainer) {
    const kw = (document.getElementById('searchRosterInput')?.value || '').trim().toLowerCase();
    const filteredRoster = scopedProfiles.filter(p => {
      if (!kw) return true;
      const locObj = p.locationId ? internLocations.find(l => l.id === p.locationId) : null;
      return `${p.studentCode} ${p.fullName} ${p.classRoom} ${locObj?.name || ''} ${p.department} ${p.supervisor}`.toLowerCase().includes(kw);
    });

    if (filteredRoster.length === 0) {
      groupedContainer.innerHTML = `<div style="text-align: center; padding: 28px; color: var(--textarea-read);">ไม่พบรายชื่อนักศึกษาฝึกงานในห้องที่เลือก กดปุ่ม <strong>"เพิ่มนักศึกษาฝึกงาน"</strong> ด้านบนเพื่อเพิ่มรายชื่อ</div>`;
    } else {
      const groupsMap = new Map();
      filteredRoster.forEach(prof => {
        const roomKey = (prof.classRoom || '').trim() || 'ยังไม่ระบุห้องเรียน';
        if (!groupsMap.has(roomKey)) groupsMap.set(roomKey, []);
        groupsMap.get(roomKey).push(prof);
      });

      const sortedRoomKeys = [...groupsMap.keys()].sort((a, b) => a.localeCompare(b, 'th'));

      groupedContainer.innerHTML = sortedRoomKeys.map(roomName => {
        const studentsInRoom = groupsMap.get(roomName);
        const roomMeta = internClassRooms.find(cr => (cr.name || '').trim() === roomName);
        const roomAdvisors = roomMeta && Array.isArray(roomMeta.advisorNames) && roomMeta.advisorNames.length > 0
          ? `ครูที่ปรึกษา: ${roomMeta.advisorNames.join(', ')}`
          : '';

        const rowsHtml = studentsInRoom.map(prof => {
          const locObj = prof.locationId ? internLocations.find(l => l.id === prof.locationId) : null;
          const logsOfIntern = allCheckinLogs.filter(l =>
            l.internProfileId === prof.id ||
            (prof.linkedUid && l.internUid === prof.linkedUid) ||
            normalizePersonName(l.internName) === normalizePersonName(prof.fullName)
          );

          const leavesOfIntern = allLeaveRequests.filter(lv =>
            isLeaveStatusApproved(lv.status) && (
              lv.internProfileId === prof.id ||
              (prof.linkedUid && lv.internUid === prof.linkedUid) ||
              normalizePersonName(lv.internName) === normalizePersonName(prof.fullName)
            )
          );
          const approvedLeaveDays = leavesOfIntern.reduce((sum, lv) => sum + (Number(lv.daysCount) || countInclusiveDays(lv.startDateKey, lv.endDateKey)), 0);

          const daysCount = logsOfIntern.length;
          const lateDays = logsOfIntern.filter(l => l.isLate).length;
          const absentDays = calculateAccumulatedAbsentDays(prof);
          const workedHours = logsOfIntern.reduce((sum, l) => sum + (Number(l.workedHours) || 0), 0);
          const targetHours = Number(prof.targetHours) || 320;
          const pct = Math.min(100, Math.round((workedHours / targetHours) * 100));

          const todayRecord = logsOfIntern.find(l => l.dateKey === todayKey);
          const todayLeave = findLeaveForPersonOnDate(prof, todayKey, true);
          const todayHoliday = checkHolidayStatusForPerson(prof, todayKey);
          const offDaysShort = formatWeeklyOffDaysText(getEffectiveWeeklyOffDays(prof));

          let todayCheckinHtml = '';
          if (todayRecord) {
            const inStr = formatTimeFromMs(todayRecord.checkInTimeMs);
            const outStr = todayRecord.checkOutTimeMs ? formatTimeFromMs(todayRecord.checkOutTimeMs) : '-';
            const badgeClass = todayRecord.isLate ? 'badge-low' : 'badge-ok';
            const lateTag = todayRecord.isLate ? ' (สาย)' : '';
            const editedTag = todayRecord.isEdited ? ' <i class="fa-solid fa-pen-to-square" title="มีการแก้ไขเวลา"></i>' : '';
            todayCheckinHtml = `
              <span class="badge ${badgeClass}">
                <i class="fa-solid fa-clock"></i> เข้า ${inStr}${lateTag} | ออก ${outStr}${editedTag}
              </span>
            `;
          } else if (todayLeave) {
            todayCheckinHtml = `
              <span class="badge" style="background: rgba(128, 90, 213, 0.18); color: #805ad5; border: 1px solid rgba(128, 90, 213, 0.4);">
                <i class="fa-solid fa-file-medical"></i> ${escapeHtml(todayLeave.leaveType)}
              </span>
            `;
          } else if (todayHoliday) {
            todayCheckinHtml = `
              <span class="badge" style="background: rgba(13, 148, 136, 0.16); color: #0d9488; border: 1px solid rgba(13, 148, 136, 0.4);">
                <i class="fa-solid fa-umbrella-beach"></i> ${escapeHtml(todayHoliday.title)}
              </span>
            `;
          } else if (isPastHalfInternshipDay(todayKey, prof.locationId || '')) {
            todayCheckinHtml = `<span class="badge badge-out"><i class="fa-solid fa-user-xmark"></i> ขาดฝึกงาน</span>`;
          } else {
            todayCheckinHtml = `<span class="badge badge-low"><i class="fa-regular fa-clock"></i> ยังไม่เช็คอิน</span>`;
          }

          const linkedBadgeHtml = prof.linkedUid
            ? `<span class="badge badge-ok" style="font-size: 0.7rem; margin-left: 4px;" title="ผูกบัญชีผู้ใช้ในระบบแล้ว"><i class="fa-solid fa-link"></i> ผูกบัญชีแล้ว</span>`
            : '';

          const actionsHtml = showManageButtons ? `
            <button type="button" class="btn btn-outline" data-print-intern-id="${prof.id}" title="พิมพ์ใบสรุปเวลาฝึกงาน" style="padding: 4px 8px; font-size: 0.78rem; color: var(--primary-color);">
              <i class="fa-solid fa-print"></i> พิมพ์
            </button>
            <button type="button" class="btn btn-outline" data-edit-intern-id="${prof.id}" title="แก้ไขข้อมูลนักศึกษา" style="padding: 4px 8px; font-size: 0.78rem;">
              <i class="fa-solid fa-pen"></i>
            </button>
            <button type="button" class="btn btn-outline" data-del-intern-id="${prof.id}" title="ลบข้อมูลนักศึกษา" style="padding: 4px 8px; font-size: 0.78rem; color: #e53e3e;">
              <i class="fa-solid fa-trash"></i>
            </button>
          ` : `
            <button type="button" class="btn btn-outline" data-print-intern-id="${prof.id}" title="พิมพ์ใบสรุปเวลาฝึกงาน" style="padding: 4px 8px; font-size: 0.78rem; color: var(--primary-color);">
              <i class="fa-solid fa-print"></i> พิมพ์
            </button>
          `;

          return `
            <tr>
              <td><code style="background: var(--badge-bg); color: var(--badge-text); padding: 3px 8px; border-radius: 6px; font-weight: 600;">${escapeHtml(prof.studentCode || '-')}</code></td>
              <td>
                <button type="button" data-view-intern-id="${prof.id}" style="background: none; border: none; padding: 0; font-family: 'Kanit', sans-serif; font-size: 0.92rem; font-weight: 600; color: var(--primary-color); cursor: pointer; text-align: left; text-decoration: underline;">
                  ${escapeHtml(prof.fullName)}
                </button>
                ${linkedBadgeHtml}
                ${locObj ? `<div style="font-size: 0.76rem; color: var(--textarea-read); margin-top: 2px;"><i class="fa-solid fa-location-dot" style="color: #e53e3e;"></i> ${escapeHtml(locObj.name)}</div>` : ''}
                <div style="font-size: 0.73rem; color: #0d9488; margin-top: 1px;"><i class="fa-solid fa-calendar-week"></i> หยุด: ${escapeHtml(offDaysShort)}</div>
              </td>
              <td>
                <div style="color: var(--text-main);">${escapeHtml(prof.department || '-')}</div>
                ${prof.supervisor ? `<div style="font-size: 0.75rem; color: var(--textarea-read);">พี่เลี้ยง/ครู: ${escapeHtml(prof.supervisor)}</div>` : ''}
              </td>
              <td style="text-align: center; font-weight: 600; color: #38a169;">${daysCount} วัน</td>
              <td style="text-align: center; font-weight: 600; color: ${lateDays > 0 ? '#d69e2e' : 'var(--textarea-read)'};">${lateDays} ครั้ง</td>
              <td style="text-align: center; font-weight: 600; color: ${approvedLeaveDays > 0 ? '#805ad5' : 'var(--textarea-read)'};">${approvedLeaveDays} วัน</td>
              <td style="text-align: center; font-weight: 600; color: ${absentDays > 0 ? '#e53e3e' : 'var(--textarea-read)'};">${absentDays} วัน</td>
              <td style="min-width: 155px;">
                <div style="display: flex; justify-content: space-between; font-size: 0.78rem; margin-bottom: 4px;">
                  <span><strong>${workedHours.toFixed(1)}</strong> / ${targetHours} ชม.</span>
                  <span style="color: var(--primary-color); font-weight: 600;">${pct}%</span>
                </div>
                <div class="progress-bar-wrap">
                  <div class="progress-bar-fill" style="width: ${pct}%;"></div>
                </div>
              </td>
              <td>${todayCheckinHtml}</td>
              <td style="text-align: right; white-space: nowrap;">${actionsHtml}</td>
            </tr>
          `;
        }).join('');

        return `
          <div class="room-group-box">
            <div class="room-group-header">
              <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                <span class="badge badge-info" style="font-size: 0.85rem; padding: 4px 12px;">
                  <i class="fa-solid fa-door-open"></i> ห้อง ${escapeHtml(roomName)}
                </span>
                <span style="font-size: 0.82rem; font-weight: 600; color: var(--header-text);">จำนวน ${studentsInRoom.length} คน</span>
              </div>
              ${roomAdvisors ? `<div style="font-size: 0.78rem; color: var(--textarea-read);"><i class="fa-solid fa-user-tie"></i> ${escapeHtml(roomAdvisors)}</div>` : ''}
            </div>
            <div style="overflow-x: auto;">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>รหัสนักศึกษา</th>
                    <th>ชื่อ-สกุล / สถานที่ / วันหยุด</th>
                    <th>แผนก / ผู้ดูแล</th>
                    <th style="text-align: center;">มาฝึก</th>
                    <th style="text-align: center;">สาย</th>
                    <th style="text-align: center;">ลา</th>
                    <th style="text-align: center;">ขาด</th>
                    <th>ชั่วโมงสะสม</th>
                    <th>สถานะวันนี้</th>
                    <th style="text-align: right;">จัดการ</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  // แท็บ 2: การลงเวลา & การลา & วันหยุดประจำวัน
  const dailyContainer = document.getElementById('dailyCheckinListContainer');
  if (dailyContainer) {
    const kw = (document.getElementById('searchDailyLogsInput')?.value || '').trim().toLowerCase();

    const filteredDailyLogs = dailyLogs.filter(l => {
      if (!kw) return true;
      return `${l.internName} ${l.classRoom || ''} ${l.internCodeDept} ${l.locationName || ''} ${l.checkInNote} ${l.checkOutNote} ${l.editNote || ''}`.toLowerCase().includes(kw);
    });

    const leaveCardsHtmlList = [];
    const holidayCardsHtmlList = [];
    const missingCardsHtmlList = [];
    const displayedLeaveIds = new Set();

    scopedProfiles.forEach(prof => {
      const hasLog = dailyLogs.some(l =>
        l.internProfileId === prof.id ||
        (prof.linkedUid && l.internUid === prof.linkedUid) ||
        normalizePersonName(l.internName) === normalizePersonName(prof.fullName)
      );
      if (hasLog) return;

      const locObj = prof.locationId ? internLocations.find(l => l.id === prof.locationId) : null;
      const matchesKw = !kw || `${prof.studentCode} ${prof.fullName} ${prof.classRoom || ''} ${locObj?.name || ''}`.toLowerCase().includes(kw);
      if (!matchesKw) return;

      const leaveRecord = findLeaveForPersonOnDate(prof, selectedDateKey, false);
      if (leaveRecord) {
        leaveCardsHtmlList.push(renderDailyLeavePersonCard(prof, leaveRecord, selectedDateKey, showManageButtons));
        displayedLeaveIds.add(leaveRecord.id);
        return;
      }

      const holidayStatus = checkHolidayStatusForPerson(prof, selectedDateKey);
      if (holidayStatus) {
        holidayCardsHtmlList.push(renderDailyHolidayPersonCard(prof, holidayStatus, selectedDateKey, showManageButtons));
        return;
      }

      missingCardsHtmlList.push(renderMissingCheckinCard(prof, selectedDateKey, showManageButtons));
    });

    // แสดงรายการลาของนักศึกษาที่ยังไม่มีโปรไฟล์ในทะเบียนห้องด้วย
    scopedLeaves.forEach(lv => {
      if (displayedLeaveIds.has(lv.id) || isLeaveStatusRejected(lv.status)) return;
      const start = (lv.startDateKey || lv.startDate || '').trim();
      const end = (lv.endDateKey || lv.endDate || start).trim();
      if (!start || selectedDateKey < start || selectedDateKey > end) return;
      const matchesKw = !kw || `${lv.internName || ''} ${lv.classRoom || ''} ${lv.leaveType || ''} ${lv.reason || ''}`.toLowerCase().includes(kw);
      if (!matchesKw) return;
      const dummyProf = { id: lv.internProfileId || '', fullName: lv.internName || 'ไม่ระบุชื่อ', classRoom: lv.classRoom || '', studentCode: '' };
      leaveCardsHtmlList.push(renderDailyLeavePersonCard(dummyProf, lv, selectedDateKey, showManageButtons));
      displayedLeaveIds.add(lv.id);
    });

    const loggedCardsHtml = filteredDailyLogs.map(log => renderSingleCheckinCard(log, showManageButtons)).join('');
    const leaveCardsHtml = leaveCardsHtmlList.join('');
    const holidayCardsHtml = holidayCardsHtmlList.join('');
    const missingCardsHtml = missingCardsHtmlList.join('');

    if (!loggedCardsHtml && !leaveCardsHtml && !holidayCardsHtml && !missingCardsHtml) {
      dailyContainer.innerHTML = `<div style="text-align: center; padding: 24px; color: var(--textarea-read);">ไม่พบข้อมูลการลงเวลาในวันที่และห้องเรียนที่เลือก</div>`;
    } else {
      dailyContainer.innerHTML = loggedCardsHtml + leaveCardsHtml + holidayCardsHtml + missingCardsHtml;
    }
  }
}

function renderDailyHolidayPersonCard(prof, holidayStatus, dateKey, allowRetroAdd = false) {
  const isPublic = holidayStatus.kind === 'PUBLIC';
  const accentColor = isPublic ? '#dd6b20' : '#0d9488';
  const roomTag = prof.classRoom
    ? `<span class="badge badge-info"><i class="fa-solid fa-door-open"></i> ${escapeHtml(prof.classRoom)}</span>`
    : '';

  const badgeHtml = `
    <span class="badge" style="background: ${isPublic ? 'rgba(221, 107, 32, 0.16)' : 'rgba(13, 148, 136, 0.16)'}; color: ${accentColor}; border: 1px solid ${accentColor};">
      <i class="fa-solid fa-umbrella-beach"></i> ${escapeHtml(holidayStatus.title)}
    </span>
  `;

  const actionBtnsHtml = allowRetroAdd && prof.id ? `
    <div style="display: flex; gap: 6px; flex-wrap: wrap;">
      <button type="button" class="btn btn-outline" data-edit-daily-prof-id="${prof.id}" data-edit-daily-date="${escapeHtml(dateKey)}" style="padding: 4px 10px; font-size: 0.78rem; color: var(--primary-color);">
        <i class="fa-solid fa-pen-to-square"></i> เปลี่ยนสถานะ / เวลา
      </button>
    </div>
  ` : '';

  return `
    <div class="modal-sub-box" style="padding: 13px 14px; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; border-left: 4px solid ${accentColor};">
      <div style="display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 240px;">
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
          <strong style="font-size: 0.95rem; color: var(--header-text);">${escapeHtml(prof.fullName)}</strong>
          ${roomTag}
          ${prof.studentCode ? `<span style="font-size: 0.78rem; color: var(--primary-color);">(${escapeHtml(prof.studentCode)})</span>` : ''}
          ${badgeHtml}
        </div>
        <div style="font-size: 0.81rem; color: var(--textarea-read);">
          <i class="fa-regular fa-calendar"></i> วันที่ <strong>${formatThaiDateKey(dateKey)}</strong> — ${escapeHtml(holidayStatus.subType)}
        </div>
      </div>
      ${actionBtnsHtml}
    </div>
  `;
}

function renderDailyLeavePersonCard(prof, leaveRecord, dateKey, allowApprove) {
  const isApproved = isLeaveStatusApproved(leaveRecord.status);
  const roomTag = prof.classRoom
    ? `<span class="badge badge-info"><i class="fa-solid fa-door-open"></i> ${escapeHtml(prof.classRoom)}</span>`
    : '';

  const statusBadge = isApproved
    ? `<span class="badge" style="background: rgba(128, 90, 213, 0.18); color: #805ad5; border: 1px solid rgba(128, 90, 213, 0.45);"><i class="fa-solid fa-file-medical"></i> ${escapeHtml(leaveRecord.leaveType)} (อนุมัติแล้ว)</span>`
    : `<span class="badge badge-low"><i class="fa-solid fa-hourglass-half"></i> ${escapeHtml(leaveRecord.leaveType)} (รออนุมัติ)</span>`;

  const actionBtns = allowApprove ? `
    <div style="display: flex; gap: 6px; flex-wrap: wrap;">
      ${isLeaveStatusPending(leaveRecord.status) ? `
        <button type="button" class="btn btn-success" data-approve-leave-id="${leaveRecord.id}" style="padding: 4px 10px; font-size: 0.78rem;">
          <i class="fa-solid fa-check"></i> อนุมัติลา
        </button>
        <button type="button" class="btn btn-outline" data-reject-leave-id="${leaveRecord.id}" style="padding: 4px 10px; font-size: 0.78rem; color: #e53e3e;">
          <i class="fa-solid fa-xmark"></i> ไม่อนุมัติ
        </button>
      ` : ''}
      ${prof.id ? `
        <button type="button" class="btn btn-outline" data-edit-daily-prof-id="${prof.id}" data-edit-daily-date="${escapeHtml(dateKey)}" style="padding: 4px 10px; font-size: 0.78rem; color: var(--primary-color);">
          <i class="fa-solid fa-pen-to-square"></i> เปลี่ยนสถานะ / เวลา
        </button>
      ` : ''}
      <button type="button" class="btn btn-outline" data-del-leave-id="${leaveRecord.id}" title="ลบรายการลานี้" style="padding: 4px 9px; font-size: 0.78rem; color: #e53e3e;">
        <i class="fa-solid fa-trash"></i>
      </button>
    </div>
  ` : '';

  return `
    <div class="modal-sub-box" style="padding: 14px; display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; border-left: 4px solid #805ad5;">
      <div style="display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 240px;">
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
          <strong style="font-size: 0.96rem; color: var(--header-text);">${escapeHtml(prof.fullName)}</strong>
          ${roomTag}
          ${prof.studentCode ? `<span style="font-size: 0.78rem; color: var(--primary-color);">(${escapeHtml(prof.studentCode)})</span>` : ''}
          ${statusBadge}
        </div>
        <div style="font-size: 0.82rem; color: var(--text-main);">
          <i class="fa-regular fa-calendar" style="color: #805ad5;"></i> ช่วงวันที่ลา: <strong>${formatThaiDateKey(leaveRecord.startDateKey)}</strong> ถึง <strong>${formatThaiDateKey(leaveRecord.endDateKey)}</strong>
          (${leaveRecord.daysCount || countInclusiveDays(leaveRecord.startDateKey, leaveRecord.endDateKey)} วัน)
        </div>
        <div style="font-size: 0.82rem; color: var(--textarea-read);">
          <i class="fa-solid fa-comment-medical"></i> เหตุผลการลา: ${escapeHtml(leaveRecord.reason || '-')}
        </div>
      </div>
      ${actionBtns}
    </div>
  `;
}

function renderMissingCheckinCard(prof, dateKey, allowRetroAdd = false) {
  const isAbsent = isPastHalfInternshipDay(dateKey, prof.locationId || '');
  const locObj = prof.locationId ? internLocations.find(l => l.id === prof.locationId) : null;
  const midpointStr = formatMinutesToHHMM(getMidpointMinutesForLocation(prof.locationId || ''));

  const statusBadge = isAbsent
    ? `<span class="badge badge-out"><i class="fa-solid fa-user-xmark"></i> ขาดฝึกงาน</span>`
    : `<span class="badge badge-low"><i class="fa-regular fa-clock"></i> ยังไม่เช็คอิน</span>`;

  const roomTag = prof.classRoom
    ? `<span class="badge badge-info"><i class="fa-solid fa-door-open"></i> ${escapeHtml(prof.classRoom)}</span>`
    : '';

  const locTag = locObj?.name
    ? `<span class="badge badge-ok"><i class="fa-solid fa-building"></i> ${escapeHtml(locObj.name)}</span>`
    : '';

  const reasonNote = isAbsent
    ? `ไม่มีข้อมูลการเช็คอินหรือการลาเกินครึ่งหนึ่งของเวลาฝึกงาน (หลัง ${midpointStr} น.) ระบบบันทึกเป็นขาดฝึกงาน`
    : `ยังไม่ถึงครึ่งหนึ่งของเวลาฝึกงาน (${midpointStr} น.) รอการเช็คอินเข้างาน`;

  const actionBtnsHtml = allowRetroAdd ? `
    <div style="display: flex; gap: 6px; flex-wrap: wrap;">
      <button type="button" class="btn btn-outline" data-edit-daily-prof-id="${prof.id}" data-edit-daily-date="${escapeHtml(dateKey)}" style="padding: 5px 11px; font-size: 0.8rem; color: var(--primary-color);">
        <i class="fa-solid fa-pen-to-square"></i> เปลี่ยนสถานะ (มา / ลา / ขาด)
      </button>
    </div>
  ` : '';

  return `
    <div class="modal-sub-box" style="padding: 14px; display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; border-left: 4px solid ${isAbsent ? '#e53e3e' : '#d69e2e'};">
      <div style="display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 240px;">
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
          <strong style="font-size: 0.96rem; color: var(--header-text);">${escapeHtml(prof.fullName)}</strong>
          ${roomTag}
          ${prof.studentCode ? `<span style="font-size: 0.78rem; color: var(--primary-color);">(${escapeHtml(prof.studentCode)})</span>` : ''}
          ${locTag}
          ${statusBadge}
        </div>
        <div style="font-size: 0.82rem; color: var(--textarea-read);">
          <i class="fa-regular fa-calendar"></i> วันที่ <strong>${formatThaiDateKey(dateKey)}</strong> — ${reasonNote}
        </div>
      </div>
      ${actionBtnsHtml}
    </div>
  `;
}

// การ์ดแสดงรายการลงเวลา (แก้ไขและลบได้เฉพาะอาจารย์ที่ปรึกษา/ผู้ดูแล/แอดมิน)
function renderSingleCheckinCard(log, allowEdit) {
  const statusBadge = log.isLate
    ? `<span class="badge badge-low"><i class="fa-solid fa-triangle-exclamation"></i> มาสาย</span>`
    : `<span class="badge badge-ok"><i class="fa-solid fa-circle-check"></i> เข้างานตรงเวลา</span>`;

  const checkoutBadge = log.checkOutTimeMs
    ? `<span class="badge badge-info"><i class="fa-solid fa-right-from-bracket"></i> ออกงาน ${formatTimeFromMs(log.checkOutTimeMs)} (${Number(log.workedHours || 0).toFixed(2)} ชม.)</span>`
    : `<span class="badge badge-low"><i class="fa-regular fa-hourglass"></i> ยังไม่ลงเวลาออก</span>`;

  const editedBadge = log.isEdited
    ? `<span class="badge badge-info" style="background: rgba(147, 51, 234, 0.16); color: #a855f7; border: 1px solid rgba(168, 85, 247, 0.35);">
        <i class="fa-solid fa-pen-to-square"></i> มีการแก้ไขเวลา
      </span>`
    : '';

  const retroBadge = log.isRetroactive
    ? `<span class="badge badge-low" style="background: rgba(214, 158, 46, 0.18); color: #d69e2e; border: 1px solid rgba(214, 158, 46, 0.45);">
        <i class="fa-solid fa-calendar-plus"></i> ลงเวลาย้อนหลัง
      </span>`
    : '';

  const roomTag = log.classRoom
    ? `<span class="badge badge-info"><i class="fa-solid fa-door-open"></i> ${escapeHtml(log.classRoom)}</span>`
    : '';

  const locTag = log.locationName
    ? `<span class="badge badge-ok"><i class="fa-solid fa-building"></i> ${escapeHtml(log.locationName)}</span>`
    : '';

  const gpsInfo = log.gpsCoords
    ? `<span style="font-size: 0.76rem; color: var(--textarea-read);">
        <i class="fa-solid fa-location-dot" style="color: #e53e3e;"></i>
        พิกัด: ${Number(log.gpsCoords.lat).toFixed(5)}, ${Number(log.gpsCoords.lng).toFixed(5)}
        ${log.gpsCoords.distanceMeters !== null && log.gpsCoords.distanceMeters !== undefined ? ` (ห่างจุดเช็คอิน ${log.gpsCoords.distanceMeters} ม.)` : ''}
        &nbsp;<a href="https://www.google.com/maps?q=${Number(log.gpsCoords.lat)},${Number(log.gpsCoords.lng)}" target="_blank" rel="noopener noreferrer" style="color: var(--primary-color); text-decoration: underline;">ดูบนแผนที่</a>
      </span>`
    : '';

  const selfieHtml = log.selfieDataUrl
    ? `<img src="${log.selfieDataUrl}" alt="ภาพยืนยัน" style="width: 58px; height: 58px; object-fit: cover; border-radius: 10px; border: 1px solid var(--modal-border); flex-shrink: 0;" />`
    : '';

  const cleanInNote = (log.checkInNote || '').trim();
  const cleanOutNote = (log.checkOutNote || '').trim();
  const cleanEditNote = (log.editNote || '').trim();
  const cleanRetroNote = (log.retroNote || '').trim();

  const retroAuditHtml = log.isRetroactive
    ? `<div style="font-size: 0.8rem; color: #d69e2e; background: rgba(214, 158, 46, 0.1); padding: 6px 10px; border-radius: 8px; margin-top: 2px;">
        <i class="fa-solid fa-calendar-plus"></i> บันทึกเวลาย้อนหลังโดย <strong>${escapeHtml(log.retroCreatedBy || 'ผู้ดูแลระบบ')}</strong>
        ${cleanRetroNote ? `<div style="margin-top: 2px; color: var(--text-main);"><i class="fa-solid fa-comment-dots"></i> หมายเหตุย้อนหลัง: <strong>${escapeHtml(cleanRetroNote)}</strong></div>` : ''}
      </div>`
    : '';

  const editAuditHtml = log.isEdited
    ? `<div style="font-size: 0.8rem; color: #a855f7; background: rgba(147, 51, 234, 0.08); padding: 6px 10px; border-radius: 8px; margin-top: 2px;">
        <i class="fa-solid fa-clock-rotate-left"></i> แก้ไขเวลาโดย <strong>${escapeHtml(log.editedBy || 'ผู้ดูแลระบบ')}</strong>${log.editedAtMs ? ` (${formatThaiDateKey(getDateKeyFromMs(log.editedAtMs))} ${formatTimeFromMs(log.editedAtMs)})` : ''}
        ${cleanEditNote ? `<div style="margin-top: 2px; color: var(--text-main);"><i class="fa-solid fa-comment-dots"></i> หมายเหตุการแก้ไข: <strong>${escapeHtml(cleanEditNote)}</strong></div>` : ''}
      </div>`
    : '';

  return `
    <div class="modal-sub-box" style="padding: 14px; display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap;">
      <div style="display: flex; gap: 12px; align-items: flex-start; flex: 1; min-width: 240px;">
        ${selfieHtml}
        <div style="display: flex; flex-direction: column; gap: 4px; flex: 1;">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <strong style="font-size: 0.96rem; color: var(--header-text);">${escapeHtml(log.internName)}</strong>
            ${roomTag}
            ${log.internCodeDept ? `<span style="font-size: 0.78rem; color: var(--primary-color);">(${escapeHtml(log.internCodeDept)})</span>` : ''}
            ${locTag}
            ${statusBadge}
            ${checkoutBadge}
            ${retroBadge}
            ${editedBadge}
          </div>
          <div style="font-size: 0.83rem; color: var(--text-main);">
            <i class="fa-regular fa-calendar" style="color: var(--primary-color);"></i> วันที่ <strong>${formatThaiDateKey(log.dateKey)}</strong>
            &nbsp;|&nbsp; <i class="fa-solid fa-right-to-bracket" style="color: #38a169;"></i> เวลาเข้า: <strong>${formatTimeFromMs(log.checkInTimeMs)}</strong>
          </div>
          ${cleanInNote ? `<div style="font-size: 0.82rem; color: var(--textarea-read);"><i class="fa-solid fa-note-sticky"></i> เข้างาน: ${escapeHtml(cleanInNote)}</div>` : ''}
          ${cleanOutNote ? `<div style="font-size: 0.82rem; color: var(--textarea-read);"><i class="fa-solid fa-list-check"></i> สรุปงานออก: ${escapeHtml(cleanOutNote)}</div>` : ''}
          ${retroAuditHtml}
          ${editAuditHtml}
          ${gpsInfo}
        </div>
      </div>

      ${allowEdit ? `
        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
          <button type="button" class="btn btn-outline" data-edit-log-id="${log.id}" title="แก้ไขสถานะ (มา/ลา/ขาด) หรือเวลาเข้า-ออกงาน" style="padding: 5px 11px; font-size: 0.8rem; color: var(--primary-color);">
            <i class="fa-solid fa-pen-to-square"></i> แก้ไข
          </button>
          <button type="button" class="btn btn-outline" data-del-log-id="${log.id}" title="ลบรายการลงเวลานี้" style="padding: 5px 9px; font-size: 0.8rem; color: #e53e3e;">
            <i class="fa-solid fa-trash"></i>
          </button>
        </div>
      ` : ''}
    </div>
  `;
}

function getDateKeyFromMs(ms) {
  const d = new Date(Number(ms));
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// -------------------------------------------------------------
// 8.4 การ์ดและระบบจัดการคำขอลาฝึกงาน & วันหยุดนักศึกษา & วันหยุดราชการ
// -------------------------------------------------------------
function renderSingleLeaveCard(lv, allowApprove = false, allowSelfCancel = false) {
  let statusBadge = `<span class="badge badge-low"><i class="fa-solid fa-hourglass-half"></i> รออนุมัติ</span>`;
  if (isLeaveStatusApproved(lv.status)) {
    statusBadge = `<span class="badge badge-ok"><i class="fa-solid fa-circle-check"></i> อนุมัติแล้ว</span>`;
  } else if (isLeaveStatusRejected(lv.status)) {
    statusBadge = `<span class="badge badge-out"><i class="fa-solid fa-circle-xmark"></i> ไม่อนุมัติ</span>`;
  }

  const roomTag = lv.classRoom
    ? `<span class="badge badge-info"><i class="fa-solid fa-door-open"></i> ${escapeHtml(lv.classRoom)}</span>`
    : '';

  const days = lv.daysCount || countInclusiveDays(lv.startDateKey, lv.endDateKey);
  const imgHtml = lv.attachmentDataUrl
    ? `<img src="${lv.attachmentDataUrl}" alt="หลักฐานการลา" style="width: 58px; height: 58px; object-fit: cover; border-radius: 10px; border: 1px solid var(--modal-border); flex-shrink: 0;" />`
    : '';

  const reviewInfoHtml = lv.reviewedBy
    ? `<div style="font-size: 0.78rem; color: var(--textarea-read); margin-top: 2px;">
        <i class="fa-solid fa-user-check"></i> พิจารณาโดย <strong>${escapeHtml(lv.reviewedBy)}</strong>
        ${lv.reviewNote ? ` — หมายเหตุ: <strong>${escapeHtml(lv.reviewNote)}</strong>` : ''}
      </div>`
    : '';

  let actionsHtml = '';
  if (allowApprove) {
    actionsHtml = `
      <div style="display: flex; gap: 6px; flex-wrap: wrap;">
        ${isLeaveStatusPending(lv.status) ? `
          <button type="button" class="btn btn-success" data-approve-leave-id="${lv.id}" style="padding: 5px 11px; font-size: 0.8rem;">
            <i class="fa-solid fa-check"></i> อนุมัติ
          </button>
          <button type="button" class="btn btn-outline" data-reject-leave-id="${lv.id}" style="padding: 5px 11px; font-size: 0.8rem; color: #e53e3e;">
            <i class="fa-solid fa-xmark"></i> ไม่อนุมัติ
          </button>
        ` : ''}
        <button type="button" class="btn btn-outline" data-del-leave-id="${lv.id}" title="ลบรายการลานี้" style="padding: 5px 9px; font-size: 0.8rem; color: #e53e3e;">
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>
    `;
  } else if (allowSelfCancel && isLeaveStatusPending(lv.status)) {
    actionsHtml = `
      <button type="button" class="btn btn-outline" data-cancel-own-leave-id="${lv.id}" style="padding: 4px 10px; font-size: 0.78rem; color: #e53e3e;">
        <i class="fa-solid fa-trash"></i> ยกเลิกคำขอ
      </button>
    `;
  }

  return `
    <div class="modal-sub-box" style="padding: 12px 14px; display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; border-left: 4px solid #805ad5;">
      <div style="display: flex; gap: 12px; align-items: flex-start; flex: 1; min-width: 240px;">
        ${imgHtml}
        <div style="display: flex; flex-direction: column; gap: 4px; flex: 1;">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <strong style="font-size: 0.94rem; color: var(--header-text);">${escapeHtml(lv.internName)}</strong>
            ${roomTag}
            <span class="badge" style="background: rgba(128, 90, 213, 0.16); color: #805ad5;">${escapeHtml(lv.leaveType)}</span>
            ${statusBadge}
          </div>
          <div style="font-size: 0.82rem; color: var(--text-main);">
            <i class="fa-regular fa-calendar" style="color: #805ad5;"></i> วันที่ <strong>${formatThaiDateKey(lv.startDateKey)}</strong> ถึง <strong>${formatThaiDateKey(lv.endDateKey)}</strong> (<strong>${days} วัน</strong>)
          </div>
          <div style="font-size: 0.82rem; color: var(--textarea-read);">
            <i class="fa-solid fa-comment-dots"></i> เหตุผล: ${escapeHtml(lv.reason || '-')}
          </div>
          ${reviewInfoHtml}
        </div>
      </div>
      ${actionsHtml}
    </div>
  `;
}

// นักศึกษาตั้งวันหยุดประจำสัปดาห์ของตนเอง
async function openStudentOffDaysModal() {
  if (await blockIfImpersonating('ตั้งค่าวันหยุดฝึกงาน')) return;
  const isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
  if (!isLoggedIn) {
    await showSystemDialog({
      title: 'กรุณาเข้าสู่ระบบ',
      message: 'กรุณาเข้าสู่ระบบก่อนตั้งค่าวันหยุดฝึกงานประจำสัปดาห์ครับ',
      type: 'warning'
    });
    return;
  }

  const myProf = getCurrentUserInternProfile();
  const currentOffDays = getEffectiveWeeklyOffDays(myProf);
  document.querySelectorAll('#studentOffDaysCheckboxes input[type="checkbox"]').forEach(cb => {
    cb.checked = currentOffDays.includes(Number(cb.value));
  });
  document.getElementById('studentOffDaysNoteInput').value = myProf?.offDaysNote || '';
  document.getElementById('studentOffDaysModal').style.display = 'flex';
}

async function saveStudentOffDays() {
  if (await blockIfImpersonating('บันทึกวันหยุดฝึกงาน')) return;

  const selectedDays = [];
  document.querySelectorAll('#studentOffDaysCheckboxes input[type="checkbox"]:checked').forEach(cb => {
    selectedDays.push(Number(cb.value));
  });
  selectedDays.sort((a, b) => a - b);
  const offDaysNote = (document.getElementById('studentOffDaysNoteInput')?.value || '').trim();

  const btn = document.getElementById('saveStudentOffDaysBtn');
  if (btn) btn.disabled = true;

  try {
    localStorage.setItem(`intern_off_days_${currentUserUid || 'guest'}`, JSON.stringify(selectedDays));
    const myProf = getCurrentUserInternProfile();

    if (myProf) {
      await updateDoc(doc(db, 'intern_profiles', myProf.id), {
        weeklyOffDays: selectedDays,
        offDaysNote,
        updatedAt: serverTimestamp()
      });
    } else if (currentUserUid || currentUserName) {
      await addDoc(collection(db, 'intern_profiles'), {
        classRoom: '',
        studentCode: '',
        fullName: currentUserName || 'นักศึกษาฝึกงาน',
        department: '',
        supervisor: '',
        targetHours: 320,
        linkedUid: currentUserUid || '',
        linkedAccountName: currentUserName || '',
        locationId: '',
        weeklyOffDays: selectedDays,
        offDaysNote,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }

    document.getElementById('studentOffDaysModal').style.display = 'none';
    renderInternHeroCard();
    renderMyOwnHistoryPanel();

    await showSystemDialog({
      title: 'บันทึกวันหยุดฝึกงานสำเร็จ',
      message: `ตั้งค่าวันหยุดประจำสัปดาห์เป็น: ${formatWeeklyOffDaysText(selectedDays)} เรียบร้อยแล้ว`,
      type: 'success'
    });
  } catch (err) {
    console.error('Save student off days error:', err);
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: 'ไม่สามารถบันทึกวันหยุดฝึกงานได้: ' + err.message,
      type: 'danger'
    });
  } finally {
    if (btn) btn.disabled = false;
  }
}

// แอดมิน / ครูที่ปรึกษา จัดการวันหยุดราชการ & ดึงจากปฏิทิน
function renderPublicHolidaysList() {
  const container = document.getElementById('publicHolidaysListContainer');
  const countBadge = document.getElementById('publicHolidaysCountBadge');
  if (countBadge) countBadge.textContent = publicHolidays.length;
  if (!container) return;

  const kw = (document.getElementById('searchPublicHolidaysInput')?.value || '').trim().toLowerCase();
  const filtered = publicHolidays.filter(h => {
    if (!kw) return true;
    return `${h.dateKey} ${h.name} ${h.type}`.toLowerCase().includes(kw);
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div style="text-align: center; padding: 20px; color: var(--textarea-read); font-size: 0.84rem;">ยังไม่มีวันหยุดราชการในระบบ กดปุ่ม <strong>"ดึงจากปฏิทิน"</strong> ด้านบนเพื่อนำเข้าอัตโนมัติครับ</div>`;
    return;
  }

  const canEditHolidays = hasSupervisorManageAccess();
  container.innerHTML = filtered.map(h => {
    const dow = getDayOfWeekFromDateKey(h.dateKey);
    const dowLabel = dow >= 0 ? ` (${THAI_DAY_NAMES[dow]})` : '';
    const sourceBadge = h.source === 'CALENDAR_SYNC'
      ? `<span class="badge badge-info" style="font-size: 0.7rem;"><i class="fa-solid fa-calendar-check"></i> ปฏิทินราชการ</span>`
      : `<span class="badge badge-low" style="font-size: 0.7rem;">กำหนดเอง</span>`;

    return `
      <div class="modal-sub-box" style="padding: 9px 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;">
        <div>
          <div style="font-weight: 600; font-size: 0.88rem; color: var(--header-text); display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <span style="color: #dd6b20;"><i class="fa-regular fa-calendar"></i> ${formatThaiDateKey(h.dateKey)}${dowLabel}</span>
            <span>${escapeHtml(h.name)}</span>
            ${sourceBadge}
          </div>
          <div style="font-size: 0.75rem; color: var(--textarea-read);">${escapeHtml(h.type || 'วันหยุดราชการ')}</div>
        </div>
        ${canEditHolidays ? `
          <button type="button" class="btn btn-outline" data-del-holiday-id="${h.id}" style="padding: 4px 9px; font-size: 0.78rem; color: #e53e3e;" title="ลบวันหยุดนี้">
            <i class="fa-solid fa-trash"></i>
          </button>
        ` : ''}
      </div>
    `;
  }).join('');
}

async function openManageHolidaysModal() {
  if (await blockIfImpersonating('จัดการวันหยุดราชการ')) return;
  if (!canManageInterns()) return;

  const yearSel = document.getElementById('importHolidayYearSelect');
  const currentYearStr = String(new Date().getFullYear());
  if (yearSel && [...yearSel.options].some(o => o.value === currentYearStr)) {
    yearSel.value = currentYearStr;
  }

  document.getElementById('newHolidayDateInput').value = getTodayDateKey();
  document.getElementById('newHolidayNameInput').value = '';
  renderPublicHolidaysList();
  document.getElementById('manageHolidaysModal').style.display = 'flex';
}

async function syncThaiHolidaysFromCalendar() {
  if (await blockIfImpersonating('ดึงวันหยุดจากปฏิทิน')) return;
  if (!canManageInterns()) return;

  const yearVal = parseInt(document.getElementById('importHolidayYearSelect')?.value || String(new Date().getFullYear()), 10);
  const btn = document.getElementById('syncThaiCalendarHolidaysBtn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> กำลังดึงปฏิทิน...`;
  }

  try {
    const calendarList = await fetchThaiHolidaysFromCalendarApiOrBuiltin(yearVal);
    if (!calendarList || calendarList.length === 0) {
      throw new Error(`ไม่พบข้อมูลวันหยุดราชการของปี ${yearVal}`);
    }

    const existingDateSet = new Set(publicHolidays.map(h => h.dateKey));
    let addedCount = 0;

    for (const item of calendarList) {
      if (!item.dateKey || existingDateSet.has(item.dateKey)) continue;
      await setDoc(doc(db, 'intern_public_holidays', item.dateKey), {
        dateKey: item.dateKey,
        name: item.name,
        type: item.type || 'วันหยุดราชการ',
        source: 'CALENDAR_SYNC',
        createdBy: currentUserName || 'ผู้ดูแลระบบ',
        createdAt: serverTimestamp()
      });
      existingDateSet.add(item.dateKey);
      addedCount++;
    }

    await showSystemDialog({
      title: 'ดึงวันหยุดจากปฏิทินสำเร็จ',
      message: addedCount > 0
        ? `นำเข้าวันหยุดราชการปี ค.ศ. ${yearVal} เพิ่มเติมจำนวน ${addedCount} วันเรียบร้อยแล้ว`
        : `วันหยุดราชการปี ค.ศ. ${yearVal} ทั้งหมด (${calendarList.length} วัน) มีอยู่ในระบบครบถ้วนแล้วครับ`,
      type: 'success'
    });
  } catch (err) {
    console.error('Sync holidays error:', err);
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: err.message,
      type: 'danger'
    });
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `<i class="fa-solid fa-rotate"></i> ดึงจากปฏิทิน`;
    }
  }
}

async function addCustomPublicHoliday() {
  if (await blockIfImpersonating('เพิ่มวันหยุดราชการ')) return;
  if (!canManageInterns()) return;

  const dateKey = (document.getElementById('newHolidayDateInput')?.value || '').trim();
  const type = (document.getElementById('newHolidayTypeSelect')?.value || 'วันหยุดราชการ').trim();
  const name = (document.getElementById('newHolidayNameInput')?.value || '').trim();

  if (!dateKey || !name) {
    await showSystemDialog({
      title: 'ข้อมูลไม่ครบถ้วน',
      message: 'กรุณาระบุวันที่หยุดและชื่อวันหยุดให้ครบถ้วนครับ',
      type: 'warning'
    });
    return;
  }

  try {
    await setDoc(doc(db, 'intern_public_holidays', dateKey), {
      dateKey,
      name,
      type,
      source: 'MANUAL',
      createdBy: currentUserName || 'ผู้ดูแลระบบ',
      updatedAt: serverTimestamp()
    }, { merge: true });

    document.getElementById('newHolidayNameInput').value = '';
    await showSystemDialog({
      title: 'เพิ่มวันหยุดสำเร็จ',
      message: `บันทึก "${name}" (${formatThaiDateKey(dateKey)}) ลงในปฏิทินระบบเรียบร้อยแล้ว`,
      type: 'success'
    });
  } catch (err) {
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: err.message,
      type: 'danger'
    });
  }
}

async function openRequestLeaveModal() {
  if (await blockIfImpersonating('ส่งคำขอลาฝึกงาน')) return;
  const isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
  if (!isLoggedIn) {
    await showSystemDialog({
      title: 'กรุณาเข้าสู่ระบบ',
      message: 'กรุณาเข้าสู่ระบบก่อนส่งคำขอลาฝึกงานครับ',
      type: 'warning'
    });
    return;
  }

  const myProfile = getCurrentUserInternProfile();
  const todayKey = getTodayDateKey();

  document.getElementById('leaveInternNameInput').value = myProfile?.fullName || currentUserName || '';
  document.getElementById('leaveTypeSelect').value = 'ลาป่วย';
  document.getElementById('leaveStartDateInput').value = todayKey;
  document.getElementById('leaveEndDateInput').value = todayKey;
  document.getElementById('leaveReasonInput').value = '';

  pendingLeaveAttachmentDataUrl = '';
  document.getElementById('leaveAttachmentPreviewBox').style.display = 'none';
  document.getElementById('clearLeaveAttachmentBtn').style.display = 'none';

  document.getElementById('requestLeaveModal').style.display = 'flex';
}

async function submitLeaveRequest() {
  if (await blockIfImpersonating('ส่งคำขอลาฝึกงาน')) return;

  const internName = (document.getElementById('leaveInternNameInput')?.value || '').trim();
  const leaveType = (document.getElementById('leaveTypeSelect')?.value || 'ลาป่วย').trim();
  const startDateKey = (document.getElementById('leaveStartDateInput')?.value || '').trim();
  const endDateKey = (document.getElementById('leaveEndDateInput')?.value || '').trim();
  const reason = (document.getElementById('leaveReasonInput')?.value || '').trim();

  if (!internName || !startDateKey || !endDateKey || !reason) {
    await showSystemDialog({
      title: 'ข้อมูลไม่ครบถ้วน',
      message: 'กรุณาระบุชื่อ-สกุล, วันที่ลา และเหตุผลการลาให้ครบถ้วนครับ',
      type: 'warning'
    });
    return;
  }

  if (endDateKey < startDateKey) {
    await showSystemDialog({
      title: 'ช่วงวันที่ไม่ถูกต้อง',
      message: 'วันที่สิ้นสุดการลาต้องมากกว่าหรือเท่ากับวันที่เริ่มต้นลาครับ',
      type: 'warning'
    });
    return;
  }

  const myProfile = getCurrentUserInternProfile();
  const daysCount = countInclusiveDays(startDateKey, endDateKey);

  const btn = document.getElementById('submitLeaveRequestBtn');
  if (btn) btn.disabled = true;

  try {
    await addDoc(collection(db, 'intern_leave_requests'), {
      internProfileId: myProfile?.id || '',
      internUid: currentUserUid || '',
      internName,
      classRoom: myProfile?.classRoom || '',
      leaveType,
      startDateKey,
      endDateKey,
      daysCount,
      reason,
      attachmentDataUrl: pendingLeaveAttachmentDataUrl || '',
      status: 'PENDING',
      reviewedBy: '',
      reviewNote: '',
      createdAt: serverTimestamp()
    });

    document.getElementById('requestLeaveModal').style.display = 'none';
    await showSystemDialog({
      title: 'ส่งคำขอลาฝึกงานสำเร็จ',
      message: `ส่งคำขอ "${leaveType}" (${formatThaiDateKey(startDateKey)} - ${formatThaiDateKey(endDateKey)}) เรียบร้อยแล้ว\nกรุณารออาจารย์ที่ปรึกษาหรือผู้ดูแลพิจารณาอนุมัติครับ`,
      type: 'success'
    });
  } catch (err) {
    console.error('Submit leave request error:', err);
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: 'ไม่สามารถส่งคำขอลาฝึกงานได้: ' + err.message,
      type: 'danger'
    });
  } finally {
    if (btn) btn.disabled = false;
  }
}

function renderManageLeavesList() {
  const container = document.getElementById('manageLeavesListContainer');
  if (!container) return;

  const statusFilter = document.getElementById('filterManageLeaveStatusSelect')?.value || 'PENDING';
  const { scopedLeaves } = getScopedInternProfilesAndLogs();

  const filtered = scopedLeaves.filter(lv => {
    if (statusFilter === 'ALL') return true;
    if (statusFilter === 'PENDING') return isLeaveStatusPending(lv.status);
    if (statusFilter === 'APPROVED') return isLeaveStatusApproved(lv.status);
    if (statusFilter === 'REJECTED') return isLeaveStatusRejected(lv.status);
    return lv.status === statusFilter;
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div style="text-align: center; padding: 24px; color: var(--textarea-read); font-size: 0.86rem;">ไม่พบรายการแจ้งลาตามเงื่อนไขที่เลือก</div>`;
    return;
  }

  const allowApprove = hasSupervisorManageAccess();
  container.innerHTML = filtered.map(lv => renderSingleLeaveCard(lv, allowApprove, false)).join('');
}

async function openManageLeavesModal() {
  if (await blockIfImpersonating('จัดการคำขอลาฝึกงาน')) return;
  if (!canManageInterns()) return;

  renderManageLeavesList();
  document.getElementById('manageLeavesModal').style.display = 'flex';
}

async function handleReviewLeaveRequest(leaveId, decision) {
  if (await blockIfImpersonating('พิจารณาอนุมัติการลา')) return;
  if (!canManageInterns()) return;

  const lv = allLeaveRequests.find(item => item.id === leaveId);
  if (!lv) return;

  const isApprove = decision === 'APPROVED';
  const noteInput = await showSystemDialog({
    title: isApprove ? 'ยืนยันอนุมัติการลาฝึกงาน' : 'ยืนยันไม่อนุมัติการลา',
    message: `${isApprove ? 'อนุมัติ' : 'ไม่อนุมัติ'}คำขอ "${lv.leaveType}" ของ ${lv.internName}\nวันที่ ${formatThaiDateKey(lv.startDateKey)} - ${formatThaiDateKey(lv.endDateKey)}\n\nระบุหมายเหตุถึงนักศึกษา (เว้นว่างได้):`,
    type: isApprove ? 'success' : 'warning',
    isPrompt: true,
    defaultValue: '',
    confirmText: isApprove ? 'อนุมัติการลา' : 'ไม่อนุมัติ'
  });

  if (noteInput === null) return;

  try {
    await updateDoc(doc(db, 'intern_leave_requests', leaveId), {
      status: decision,
      reviewedBy: currentUserName || 'ผู้ดูแลระบบ',
      reviewNote: String(noteInput || '').trim(),
      reviewedAtMs: Date.now(),
      updatedAt: serverTimestamp()
    });
    renderManageLeavesList();
  } catch (err) {
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: 'ไม่สามารถอัปเดตสถานะการลาได้: ' + err.message,
      type: 'danger'
    });
  }
}

// -------------------------------------------------------------
// 8.5 เปิด Modal แก้ไข / ลบ สถานะ (มา / ลา / ขาด) & เวลาเข้า-ออกงาน
// -------------------------------------------------------------
function syncEditLogStatusFieldsUI() {
  const statusVal = document.getElementById('editLogLateStatusSelect')?.value || 'ONTIME';
  const timeWrap = document.getElementById('editLogTimeFieldsWrap');
  const leaveWrap = document.getElementById('editLogLeaveFieldsWrap');
  if (timeWrap) timeWrap.style.display = (statusVal === 'ONTIME' || statusVal === 'LATE') ? 'flex' : 'none';
  if (leaveWrap) leaveWrap.style.display = statusVal === 'LEAVE' ? 'flex' : 'none';
}

async function openEditCheckinLogModal(logId) {
  if (await blockIfImpersonating('แก้ไขสถานะ/เวลาลงฝึกงาน')) return;
  if (!canManageInterns()) return;

  const log = allCheckinLogs.find(l => l.id === logId);
  if (!log) return;

  editingCheckinLogId = log.id;
  editingDailyStatusContext = {
    logId: log.id,
    profId: log.internProfileId || '',
    dateKey: log.dateKey,
    internName: log.internName || '',
    internUid: log.internUid || '',
    classRoom: log.classRoom || '',
    locationId: log.locationId || ''
  };

  document.getElementById('editLogInternNameText').textContent = `${log.internName || '-'} ${log.classRoom ? `(${log.classRoom})` : ''}`;
  document.getElementById('editLogDateText').textContent = formatThaiDateKey(log.dateKey);

  document.getElementById('editLogCheckInTimeInput').value = formatMsToTimeInput(log.checkInTimeMs) || '08:30';
  document.getElementById('editLogCheckOutTimeInput').value = formatMsToTimeInput(log.checkOutTimeMs) || '';
  document.getElementById('editLogLateStatusSelect').value = log.isLate ? 'LATE' : 'ONTIME';
  document.getElementById('editLogLeaveTypeSelect').value = 'ลาป่วย';
  document.getElementById('editLogCheckInNoteInput').value = log.checkInNote || '';
  document.getElementById('editLogCheckOutNoteInput').value = log.checkOutNote || '';
  document.getElementById('editLogReasonNoteInput').value = log.editNote || '';

  const delBtn = document.getElementById('deleteEditLogBtn');
  if (delBtn) delBtn.style.display = 'inline-flex';

  syncEditLogStatusFieldsUI();
  document.getElementById('editCheckinLogModal').style.display = 'flex';
}

async function openEditDailyStatusByProfileModal(profId, dateKey) {
  if (await blockIfImpersonating('แก้ไขสถานะการฝึกงาน')) return;
  if (!canManageInterns()) return;

  const prof = internProfiles.find(p => p.id === profId);
  if (!prof) return;

  const existingLog = allCheckinLogs.find(l =>
    l.dateKey === dateKey && (
      l.internProfileId === prof.id ||
      (prof.linkedUid && l.internUid === prof.linkedUid) ||
      normalizePersonName(l.internName) === normalizePersonName(prof.fullName)
    )
  );
  if (existingLog) {
    await openEditCheckinLogModal(existingLog.id);
    return;
  }

  const existingLeave = findLeaveForPersonOnDate(prof, dateKey, false);
  const effectiveCfg = getEffectiveLocationConfig(prof.locationId || '');

  editingCheckinLogId = null;
  editingDailyStatusContext = {
    logId: null,
    profId: prof.id,
    dateKey,
    internName: prof.fullName || '',
    internUid: prof.linkedUid || '',
    classRoom: prof.classRoom || '',
    locationId: prof.locationId || ''
  };

  document.getElementById('editLogInternNameText').textContent = `${prof.fullName || '-'} ${prof.classRoom ? `(${prof.classRoom})` : ''}`;
  document.getElementById('editLogDateText').textContent = formatThaiDateKey(dateKey);

  document.getElementById('editLogCheckInTimeInput').value = effectiveCfg.startTime || '08:30';
  document.getElementById('editLogCheckOutTimeInput').value = effectiveCfg.endTime || '16:30';

  if (existingLeave) {
    document.getElementById('editLogLateStatusSelect').value = 'LEAVE';
    document.getElementById('editLogLeaveTypeSelect').value = existingLeave.leaveType || 'ลาป่วย';
    document.getElementById('editLogReasonNoteInput').value = existingLeave.reason || '';
  } else {
    document.getElementById('editLogLateStatusSelect').value = 'ABSENT';
    document.getElementById('editLogLeaveTypeSelect').value = 'ลาป่วย';
    document.getElementById('editLogReasonNoteInput').value = '';
  }

  document.getElementById('editLogCheckInNoteInput').value = '';
  document.getElementById('editLogCheckOutNoteInput').value = '';

  const delBtn = document.getElementById('deleteEditLogBtn');
  if (delBtn) delBtn.style.display = 'none';

  syncEditLogStatusFieldsUI();
  document.getElementById('editCheckinLogModal').style.display = 'flex';
}

async function saveEditedCheckinLog() {
  if (await blockIfImpersonating('บันทึกการแก้ไขสถานะ/เวลา')) return;
  if (!canManageInterns()) return;

  const ctx = editingDailyStatusContext;
  if (!ctx || !ctx.dateKey) return;

  const statusChoice = document.getElementById('editLogLateStatusSelect').value; // 'ONTIME' | 'LATE' | 'LEAVE' | 'ABSENT'
  const reasonNote = (document.getElementById('editLogReasonNoteInput').value || '').trim();
  const dateKey = ctx.dateKey;

  const prof = ctx.profId ? internProfiles.find(p => p.id === ctx.profId) : null;
  const existingLog = ctx.logId ? allCheckinLogs.find(l => l.id === ctx.logId) : null;
  const existingLeave = findLeaveForPersonOnDate({
    id: ctx.profId,
    uid: ctx.internUid,
    name: ctx.internName
  }, dateKey, false);

  const saveBtn = document.getElementById('saveEditLogBtn');
  if (saveBtn) saveBtn.disabled = true;

  try {
    // 1. กรณีเลือกเป็น "มาฝึกงาน (ตรงเวลา หรือ มาสาย)"
    if (statusChoice === 'ONTIME' || statusChoice === 'LATE') {
      const inTimeStr = (document.getElementById('editLogCheckInTimeInput').value || '').trim();
      const outTimeStr = (document.getElementById('editLogCheckOutTimeInput').value || '').trim();
      const inNote = (document.getElementById('editLogCheckInNoteInput').value || '').trim();
      const outNote = (document.getElementById('editLogCheckOutNoteInput').value || '').trim();

      if (!inTimeStr) {
        await showSystemDialog({
          title: 'ข้อมูลไม่ครบถ้วน',
          message: 'กรุณาระบุเวลาเข้างานให้ถูกต้องครับ',
          type: 'warning'
        });
        return;
      }

      const newInMs = buildTimestampFromDateKeyAndTime(dateKey, inTimeStr);
      if (!newInMs) {
        await showSystemDialog({
          title: 'รูปแบบเวลาไม่ถูกต้อง',
          message: 'ไม่สามารถแปลงเวลาเข้างานได้ กรุณาตรวจสอบอีกครั้ง',
          type: 'warning'
        });
        return;
      }

      let newOutMs = null;
      let workedHours = 0;

      if (outTimeStr) {
        newOutMs = buildTimestampFromDateKeyAndTime(dateKey, outTimeStr);
        if (!newOutMs || newOutMs < newInMs) {
          await showSystemDialog({
            title: 'เวลาออกงานไม่ถูกต้อง',
            message: 'เวลาออกงานต้องมากกว่าหรือเท่ากับเวลาเข้างานครับ',
            type: 'warning'
          });
          return;
        }
        const diffMs = Math.max(0, newOutMs - newInMs);
        workedHours = Math.round((diffMs / (1000 * 60 * 60)) * 100) / 100;
      }

      const isLate = statusChoice === 'LATE';
      const effectiveCfg = getEffectiveLocationConfig(ctx.locationId || '');

      // หากมีรายการลาในวันเดียวกัน ให้ลบออกก่อนเพื่อไม่ให้ซ้ำซ้อน
      if (existingLeave) {
        await deleteDoc(doc(db, 'intern_leave_requests', existingLeave.id));
      }

      if (existingLog) {
        await updateDoc(doc(db, 'intern_checkin_logs', existingLog.id), {
          checkInTimeMs: newInMs,
          checkOutTimeMs: newOutMs,
          workedHours,
          isLate,
          checkInNote: inNote,
          checkOutNote: outNote,
          isEdited: true,
          editNote: reasonNote,
          editedBy: currentUserName || 'ผู้ดูแลระบบ',
          editedAtMs: Date.now(),
          updatedAt: serverTimestamp()
        });
      } else {
        await addDoc(collection(db, 'intern_checkin_logs'), {
          dateKey,
          internProfileId: prof?.id || ctx.profId || '',
          internUid: prof?.linkedUid || ctx.internUid || '',
          internName: prof?.fullName || ctx.internName || '',
          classRoom: prof?.classRoom || ctx.classRoom || '',
          internCodeDept: `${prof?.studentCode || ''} ${prof?.classRoom ? `/ ${prof.classRoom}` : ''}`.trim(),
          locationId: effectiveCfg.id || '',
          locationName: effectiveCfg.name || '',
          checkInTimeMs: newInMs,
          checkOutTimeMs: newOutMs,
          workedHours,
          isLate,
          checkInNote: inNote,
          checkOutNote: outNote,
          gpsCoords: null,
          selfieDataUrl: '',
          isEdited: true,
          editNote: reasonNote || 'ผู้ดูแลปรับสถานะเป็นมาฝึกงาน',
          editedBy: currentUserName || 'ผู้ดูแลระบบ',
          editedAtMs: Date.now(),
          createdAt: serverTimestamp()
        });
      }
    }
    // 2. กรณีเลือกเป็น "ลาฝึกงาน (อนุมัติทันที)"
    else if (statusChoice === 'LEAVE') {
      const leaveType = (document.getElementById('editLogLeaveTypeSelect')?.value || 'ลาป่วย').trim();

      if (existingLog) {
        await deleteDoc(doc(db, 'intern_checkin_logs', existingLog.id));
      }

      if (existingLeave && existingLeave.startDateKey === dateKey && existingLeave.endDateKey === dateKey) {
        await updateDoc(doc(db, 'intern_leave_requests', existingLeave.id), {
          leaveType,
          reason: reasonNote || existingLeave.reason || 'ปรับสถานะเป็นลาฝึกงานโดยผู้ดูแล',
          status: 'APPROVED',
          reviewedBy: currentUserName || 'ผู้ดูแลระบบ',
          reviewNote: reasonNote,
          reviewedAtMs: Date.now(),
          updatedAt: serverTimestamp()
        });
      } else {
        await addDoc(collection(db, 'intern_leave_requests'), {
          internProfileId: prof?.id || ctx.profId || '',
          internUid: prof?.linkedUid || ctx.internUid || '',
          internName: prof?.fullName || ctx.internName || '',
          classRoom: prof?.classRoom || ctx.classRoom || '',
          leaveType,
          startDateKey: dateKey,
          endDateKey: dateKey,
          daysCount: 1,
          reason: reasonNote || `บันทึกการลา (${leaveType}) โดยผู้ดูแล`,
          attachmentDataUrl: '',
          status: 'APPROVED',
          reviewedBy: currentUserName || 'ผู้ดูแลระบบ',
          reviewNote: reasonNote,
          reviewedAtMs: Date.now(),
          createdAt: serverTimestamp()
        });
      }
    }
    // 3. กรณีเลือกเป็น "ขาดฝึกงาน"
    else if (statusChoice === 'ABSENT') {
      if (existingLog) {
        await deleteDoc(doc(db, 'intern_checkin_logs', existingLog.id));
      }
      if (existingLeave) {
        if (existingLeave.startDateKey === dateKey && existingLeave.endDateKey === dateKey) {
          await deleteDoc(doc(db, 'intern_leave_requests', existingLeave.id));
        } else {
          await updateDoc(doc(db, 'intern_leave_requests', existingLeave.id), {
            status: 'REJECTED',
            reviewedBy: currentUserName || 'ผู้ดูแลระบบ',
            reviewNote: reasonNote || 'ปรับสถานะเป็นขาดฝึกงาน',
            reviewedAtMs: Date.now(),
            updatedAt: serverTimestamp()
          });
        }
      }
    }

    editingCheckinLogId = null;
    editingDailyStatusContext = null;
    document.getElementById('editCheckinLogModal').style.display = 'none';

    await showSystemDialog({
      title: 'อัปเดตสถานะสำเร็จ',
      message: `บันทึกสถานะการฝึกงานวันที่ ${formatThaiDateKey(dateKey)} เรียบร้อยแล้ว`,
      type: 'success'
    });
  } catch (err) {
    console.error('Update daily status error:', err);
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: 'ไม่สามารถอัปเดตสถานะได้: ' + err.message,
      type: 'danger'
    });
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

async function handleDeleteCheckinLog(logId) {
  if (await blockIfImpersonating('ลบรายการลงเวลา')) return;
  if (!canManageInterns()) return;

  const log = allCheckinLogs.find(l => l.id === logId);
  const label = log
    ? `${log.internName} (วันที่ ${formatThaiDateKey(log.dateKey)} เวลาเข้า ${formatTimeFromMs(log.checkInTimeMs)})`
    : 'รายการลงเวลานี้';

  const isConfirmed = await showSystemDialog({
    title: 'ยืนยันการลบรายการลงเวลา',
    message: `คุณต้องการลบข้อมูลลงเวลาของ\n${label}\nใช่หรือไม่? (เมื่อลบแล้วชั่วโมงสะสมจะถูกคำนวณใหม่ทันที)`,
    type: 'danger',
    isConfirm: true,
    confirmText: 'ลบรายการ'
  });
  if (!isConfirmed) return;

  try {
    await deleteDoc(doc(db, 'intern_checkin_logs', logId));
    if (editingCheckinLogId === logId) {
      editingCheckinLogId = null;
      editingDailyStatusContext = null;
      document.getElementById('editCheckinLogModal').style.display = 'none';
    }
    await showSystemDialog({
      title: 'ลบรายการสำเร็จ',
      message: 'ลบรายการลงเวลาและอัปเดตชั่วโมงสะสมเรียบร้อยแล้ว',
      type: 'success'
    });
  } catch (err) {
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: 'ไม่สามารถลบรายการได้: ' + err.message,
      type: 'danger'
    });
  }
}

// -------------------------------------------------------------
// 8.6 เพิ่มเช็คอินย้อนหลัง & บันทึกการลาย้อนหลัง (Retroactive Record)
// -------------------------------------------------------------
function syncRetroRecordTypeUI() {
  const typeVal = document.getElementById('retroRecordTypeSelect')?.value || 'CHECKIN';
  const checkinWrap = document.getElementById('retroCheckinFieldsWrap');
  const leaveWrap = document.getElementById('retroLeaveFieldsWrap');
  if (checkinWrap) checkinWrap.style.display = typeVal === 'CHECKIN' ? 'flex' : 'none';
  if (leaveWrap) leaveWrap.style.display = typeVal === 'LEAVE' ? 'flex' : 'none';
}

async function openRetroCheckinLogModal(preselectedProfId = '', preselectedDateKey = '', defaultType = 'CHECKIN') {
  if (await blockIfImpersonating('บันทึกข้อมูลย้อนหลัง')) return;
  if (!canManageInterns()) return;

  const { scopedProfiles } = getScopedInternProfilesAndLogs();
  const internSelect = document.getElementById('retroInternSelect');
  if (internSelect) {
    const sorted = [...scopedProfiles].sort((a, b) => {
      const rCmp = (a.classRoom || '').localeCompare(b.classRoom || '', 'th');
      if (rCmp !== 0) return rCmp;
      return (a.fullName || '').localeCompare(b.fullName || '', 'th');
    });

    internSelect.innerHTML = `<option value="">-- เลือกนักศึกษาฝึกงาน (${sorted.length} คน) --</option>` +
      sorted.map(p => {
        const roomLabel = p.classRoom ? `[${p.classRoom}] ` : '';
        const codeLabel = p.studentCode ? ` (${p.studentCode})` : '';
        return `<option value="${p.id}">${escapeHtml(roomLabel + p.fullName + codeLabel)}</option>`;
      }).join('');

    if (preselectedProfId && sorted.some(p => p.id === preselectedProfId)) {
      internSelect.value = preselectedProfId;
    }
  }

  const filterDateVal = document.getElementById('filterLogDateInput')?.value || getTodayDateKey();
  const targetDateKey = preselectedDateKey || filterDateVal;
  document.getElementById('retroDateInput').value = targetDateKey;
  document.getElementById('retroLeaveEndDateInput').value = targetDateKey;

  const recordTypeSel = document.getElementById('retroRecordTypeSelect');
  if (recordTypeSel) {
    recordTypeSel.value = defaultType || 'CHECKIN';
    syncRetroRecordTypeUI();
  }

  const selectedProf = internProfiles.find(p => p.id === internSelect?.value);
  const effectiveCfg = getEffectiveLocationConfig(selectedProf?.locationId || '');
  document.getElementById('retroCheckInTimeInput').value = effectiveCfg.startTime || '08:30';
  document.getElementById('retroCheckOutTimeInput').value = effectiveCfg.endTime || '16:30';
  document.getElementById('retroLateStatusSelect').value = 'ONTIME';
  document.getElementById('retroCheckInNoteInput').value = '';
  document.getElementById('retroCheckOutNoteInput').value = '';
  document.getElementById('retroReasonNoteInput').value = '';

  document.getElementById('retroCheckinLogModal').style.display = 'flex';
}

async function saveRetroCheckinLog() {
  if (await blockIfImpersonating('บันทึกข้อมูลย้อนหลัง')) return;
  if (!canManageInterns()) return;

  const recordType = document.getElementById('retroRecordTypeSelect')?.value || 'CHECKIN';
  const profId = (document.getElementById('retroInternSelect')?.value || '').trim();
  const dateKey = (document.getElementById('retroDateInput')?.value || '').trim();
  const reasonNote = (document.getElementById('retroReasonNoteInput')?.value || '').trim();

  if (!profId) {
    await showSystemDialog({
      title: 'กรุณาเลือกนักศึกษา',
      message: 'กรุณาเลือกรายชื่อนักศึกษาฝึกงานก่อนบันทึกข้อมูลย้อนหลังครับ',
      type: 'warning'
    });
    return;
  }

  if (!dateKey) {
    await showSystemDialog({
      title: 'กรุณาระบุวันที่',
      message: 'กรุณาเลือกวันที่ที่ต้องการบันทึกย้อนหลังครับ',
      type: 'warning'
    });
    return;
  }

  const prof = internProfiles.find(p => p.id === profId);
  if (!prof) return;

  // กรณีบันทึกการลาย้อนหลัง
  if (recordType === 'LEAVE') {
    const leaveType = (document.getElementById('retroLeaveTypeSelect')?.value || 'ลาป่วย').trim();
    const endDateKey = (document.getElementById('retroLeaveEndDateInput')?.value || dateKey).trim();
    if (endDateKey < dateKey) {
      await showSystemDialog({
        title: 'ช่วงวันที่ไม่ถูกต้อง',
        message: 'วันที่สิ้นสุดการลาต้องมากกว่าหรือเท่ากับวันที่เริ่มต้นครับ',
        type: 'warning'
      });
      return;
    }

    const daysCount = countInclusiveDays(dateKey, endDateKey);
    const saveBtn = document.getElementById('saveRetroLogBtn');
    if (saveBtn) saveBtn.disabled = true;

    try {
      await addDoc(collection(db, 'intern_leave_requests'), {
        internProfileId: prof.id,
        internUid: prof.linkedUid || '',
        internName: prof.fullName || '',
        classRoom: prof.classRoom || '',
        leaveType,
        startDateKey: dateKey,
        endDateKey,
        daysCount,
        reason: reasonNote || 'บันทึกการลาย้อนหลังโดยอาจารย์ที่ปรึกษา/ผู้ดูแล',
        attachmentDataUrl: '',
        status: 'APPROVED',
        reviewedBy: currentUserName || 'ผู้ดูแลระบบ',
        reviewNote: reasonNote || 'บันทึกและอนุมัติย้อนหลัง',
        reviewedAtMs: Date.now(),
        createdAt: serverTimestamp()
      });

      document.getElementById('retroCheckinLogModal').style.display = 'none';
      await showSystemDialog({
        title: 'บันทึกการลาย้อนหลังสำเร็จ',
        message: `บันทึก "${leaveType}" ของ ${prof.fullName} (${formatThaiDateKey(dateKey)} - ${formatThaiDateKey(endDateKey)}) เรียบร้อยแล้ว`,
        type: 'success'
      });
    } catch (err) {
      await showSystemDialog({
        title: 'เกิดข้อผิดพลาด',
        message: 'ไม่สามารถบันทึกการลาย้อนหลังได้: ' + err.message,
        type: 'danger'
      });
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
    return;
  }

  // กรณีลงเวลาเข้า-ออกงานย้อนหลัง
  const inTimeStr = (document.getElementById('retroCheckInTimeInput')?.value || '').trim();
  const outTimeStr = (document.getElementById('retroCheckOutTimeInput')?.value || '').trim();
  const isLate = (document.getElementById('retroLateStatusSelect')?.value || 'ONTIME') === 'LATE';
  const inNote = (document.getElementById('retroCheckInNoteInput')?.value || '').trim();
  const outNote = (document.getElementById('retroCheckOutNoteInput')?.value || '').trim();

  if (!inTimeStr) {
    await showSystemDialog({
      title: 'กรุณาระบุเวลาเข้างาน',
      message: 'กรุณากรอกเวลาเข้างานให้ครบถ้วนครับ',
      type: 'warning'
    });
    return;
  }

  const checkInTimeMs = buildTimestampFromDateKeyAndTime(dateKey, inTimeStr);
  if (!checkInTimeMs) {
    await showSystemDialog({
      title: 'รูปแบบเวลาไม่ถูกต้อง',
      message: 'ไม่สามารถแปลงเวลาเข้างานได้ กรุณาตรวจสอบอีกครั้ง',
      type: 'warning'
    });
    return;
  }

  let checkOutTimeMs = null;
  let workedHours = 0;
  if (outTimeStr) {
    checkOutTimeMs = buildTimestampFromDateKeyAndTime(dateKey, outTimeStr);
    if (!checkOutTimeMs || checkOutTimeMs < checkInTimeMs) {
      await showSystemDialog({
        title: 'เวลาออกงานไม่ถูกต้อง',
        message: 'เวลาออกงานต้องมากกว่าหรือเท่ากับเวลาเข้างานครับ',
        type: 'warning'
      });
      return;
    }
    workedHours = Math.round(((checkOutTimeMs - checkInTimeMs) / (1000 * 60 * 60)) * 100) / 100;
  }

  const duplicateLog = allCheckinLogs.find(l =>
    l.dateKey === dateKey && (
      l.internProfileId === prof.id ||
      (prof.linkedUid && l.internUid === prof.linkedUid) ||
      normalizePersonName(l.internName) === normalizePersonName(prof.fullName)
    )
  );

  if (duplicateLog) {
    const okProceed = await showSystemDialog({
      title: 'มีรายการลงเวลาในวันนี้อยู่แล้ว',
      message: `${prof.fullName} มีบันทึกเวลาในวันที่ ${formatThaiDateKey(dateKey)} อยู่แล้ว (เข้างาน ${formatTimeFromMs(duplicateLog.checkInTimeMs)})\n\nต้องการเพิ่มรายการลงเวลาซ้ำในวันนี้อีกหรือไม่?`,
      type: 'warning',
      isConfirm: true,
      confirmText: 'บันทึกเพิ่ม'
    });
    if (!okProceed) return;
  }

  const effectiveCfg = getEffectiveLocationConfig(prof.locationId || '');
  const codeDeptCombined = [prof.studentCode, prof.classRoom, prof.department].filter(Boolean).join(' / ');

  const saveBtn = document.getElementById('saveRetroLogBtn');
  if (saveBtn) saveBtn.disabled = true;

  try {
    await addDoc(collection(db, 'intern_checkin_logs'), {
      dateKey,
      internProfileId: prof.id,
      internUid: prof.linkedUid || '',
      internName: prof.fullName || '',
      classRoom: prof.classRoom || '',
      internCodeDept: codeDeptCombined,
      locationId: effectiveCfg.id || '',
      locationName: effectiveCfg.name || '',
      checkInTimeMs,
      checkOutTimeMs,
      workedHours,
      isLate,
      checkInNote: inNote,
      checkOutNote: outNote,
      gpsCoords: null,
      selfieDataUrl: '',
      isRetroactive: true,
      retroNote: reasonNote,
      retroCreatedBy: currentUserName || 'ผู้ดูแลระบบ',
      retroCreatedAtMs: Date.now(),
      createdAt: serverTimestamp()
    });

    document.getElementById('retroCheckinLogModal').style.display = 'none';
    await showSystemDialog({
      title: 'บันทึกเช็คอินย้อนหลังสำเร็จ',
      message: `ลงเวลาย้อนหลังให้ ${prof.fullName} วันที่ ${formatThaiDateKey(dateKey)} เรียบร้อยแล้ว`,
      type: 'success'
    });
  } catch (err) {
    console.error('Save retro checkin log error:', err);
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: 'ไม่สามารถบันทึกเช็คอินย้อนหลังได้: ' + err.message,
      type: 'danger'
    });
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

// -------------------------------------------------------------
// 9. เปิดหน้าต่างลงเวลาเข้า-ออกงาน & ตรวจสอบพิกัด GPS แบบสด (Real-time)
// -------------------------------------------------------------
function stopCheckinGpsWatch() {
  if (checkinGpsWatchId !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(checkinGpsWatchId);
    checkinGpsWatchId = null;
  }
}

function populateCheckinLocationDropdown(selectedLocId = '') {
  const selectEl = document.getElementById('checkinTargetLocationSelect');
  if (!selectEl) return;

  let html = `<option value="">-- จุดเช็คอินหลัก (ส่วนกลาง) --</option>`;
  internLocations.forEach(loc => {
    const timeLabel = loc.startTime ? ` (เข้างาน ${loc.startTime} น.)` : '';
    html += `<option value="${loc.id}">${escapeHtml(loc.name)}${escapeHtml(timeLabel)}</option>`;
  });
  selectEl.innerHTML = html;
  selectEl.value = selectedLocId || '';
}

function updateCheckinModalRuleUI() {
  const targetCfg = getEffectiveLocationConfig(activeCheckinLocationId);
  const ruleBadge = document.getElementById('modalTimeRuleBadge');
  const noteLabel = document.getElementById('checkinNoteLabel');
  const noteInput = document.getElementById('checkinDailyNoteInput');
  const selfieLabel = document.getElementById('checkinSelfieLabel');

  if (activeCheckinMode === 'checkin') {
    const now = new Date();
    const willBeLate = isTimeLate(now, targetCfg.startTime);
    if (ruleBadge) {
      ruleBadge.innerHTML = willBeLate
        ? `<span class="badge badge-low"><i class="fa-solid fa-triangle-exclamation"></i> เลยเวลา ${escapeHtml(targetCfg.startTime)} น. (สาย)</span>`
        : `<span class="badge badge-ok"><i class="fa-solid fa-check"></i> ตรงเวลา (ก่อน ${escapeHtml(targetCfg.startTime)} น.)</span>`;
    }
    if (noteLabel) {
      noteLabel.textContent = targetCfg.requireNote
        ? 'บันทึกงานที่ได้รับมอบหมาย / หมายเหตุเข้างาน * (สถานที่นี้บังคับกรอก)'
        : 'บันทึกงานที่ได้รับมอบหมาย / หมายเหตุเข้างาน (ไม่บังคับ):';
    }
    if (noteInput) {
      noteInput.placeholder = targetCfg.requireNote ? 'กรุณาระบุงานที่ได้รับมอบหมายในวันนี้...' : 'ใส่หรือไม่ใส่ก็ได้';
    }
    if (selfieLabel) {
      selfieLabel.textContent = targetCfg.requireSelfie
        ? 'แนบภาพถ่ายยืนยันตัวตน * (สถานที่นี้บังคับแนบรูป)'
        : 'แนบภาพถ่ายยืนยันตัวตน (ไม่บังคับ):';
    }
  } else {
    if (ruleBadge) {
      ruleBadge.innerHTML = `<span class="badge badge-info"><i class="fa-solid fa-right-from-bracket"></i> ลงเวลาเลิกงาน</span>`;
    }
    if (noteLabel) {
      noteLabel.textContent = targetCfg.requireNote
        ? 'สรุปผลการปฏิบัติงานวันนี้ * (สถานที่นี้บังคับกรอก)'
        : 'สรุปผลการปฏิบัติงานวันนี้ (ไม่บังคับ):';
    }
    if (noteInput) {
      noteInput.placeholder = targetCfg.requireNote ? 'กรุณาสรุปงานที่ปฏิบัติในวันนี้...' : 'ใส่หรือไม่ใส่ก็ได้';
    }
    if (selfieLabel) {
      selfieLabel.textContent = 'แนบภาพถ่ายตอนเลิกงาน (ไม่บังคับ):';
    }
  }
}

function updateGpsDistanceDisplayFromCoords(coordsObj) {
  const gpsStatusEl = document.getElementById('gpsStatusText');
  if (!coordsObj) return;

  const targetCfg = getEffectiveLocationConfig(activeCheckinLocationId);
  const { lat, lng, accuracy } = coordsObj;
  let distMeters = null;

  if (hasValidCoords(targetCfg)) {
    distMeters = calculateDistanceMeters(lat, lng, Number(targetCfg.lat), Number(targetCfg.lng));
    const maxRadius = Number(targetCfg.radiusMeters) || 300;
    const isWithin = distMeters <= maxRadius;

    if (gpsStatusEl) {
      gpsStatusEl.innerHTML = isWithin
        ? `<span style="color: #38a169;"><i class="fa-solid fa-circle-check"></i> อยู่ในพื้นที่ฝึกงาน (${escapeHtml(targetCfg.name)}) ห่าง <strong>${distMeters} ม.</strong> / รัศมี ${maxRadius} ม.</span>`
        : `<span style="color: #e53e3e;"><i class="fa-solid fa-triangle-exclamation"></i> อยู่นอกรัศมี (${escapeHtml(targetCfg.name)}) ห่าง <strong>${distMeters} ม.</strong> (กำหนดไม่เกิน ${maxRadius} ม.)</span>`;
    }
  } else {
    if (gpsStatusEl) {
      gpsStatusEl.innerHTML = `<span style="color: #38a169;"><i class="fa-solid fa-location-dot"></i> จับพิกัดสดได้แล้ว (${lat.toFixed(5)}, ${lng.toFixed(5)})</span>`;
    }
  }

  currentGpsCoords = { lat, lng, accuracy, distanceMeters: distMeters };
  renderCheckinGpsMap(false);
}

function startCheckinLiveGpsWatch(forceRefit = true) {
  const gpsStatusEl = document.getElementById('gpsStatusText');
  if (!navigator.geolocation) {
    if (gpsStatusEl) gpsStatusEl.innerHTML = `<span style="color: #e53e3e;">อุปกรณ์นี้ไม่รองรับการระบุตำแหน่ง GPS</span>`;
    currentGpsCoords = null;
    renderCheckinGpsMap(true);
    return;
  }

  stopCheckinGpsWatch();
  if (forceRefit) hasFittedCheckinBoundsOnce = false;

  if (gpsStatusEl && !currentGpsCoords) {
    gpsStatusEl.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> กำลังค้นหาพิกัด GPS แบบเรียลไทม์...`;
  }
  renderCheckinGpsMap(true);

  checkinGpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      updateGpsDistanceDisplayFromCoords({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: Math.round(pos.coords.accuracy || 0)
      });
    },
    (err) => {
      if (gpsStatusEl) {
        gpsStatusEl.innerHTML = `<span style="color: #d69e2e;"><i class="fa-solid fa-triangle-exclamation"></i> ไม่สามารถดึงพิกัด GPS ได้ (${escapeHtml(err.message)})</span>`;
      }
      renderCheckinGpsMap(false);
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
  );
}

function closeCheckinActionModal() {
  stopCheckinGpsWatch();
  document.getElementById('checkinActionModal').style.display = 'none';
}

async function openCheckinActionModal(preferredMode = null) {
  if (await blockIfImpersonating('ลงเวลาเข้า-ออกงาน')) return;

  const isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
  if (!isInspectorLoggedIn) {
    const goLogin = await showSystemDialog({
      title: 'กรุณาเข้าสู่ระบบก่อนลงเวลา',
      message: 'กรุณาเข้าสู่ระบบด้วยบัญชีผู้ใช้งานของคุณก่อนลงเวลาเข้า-ออกงานฝึกงานครับ',
      type: 'warning',
      isConfirm: true,
      confirmText: 'ไปหน้าเข้าสู่ระบบ'
    });
    if (goLogin) {
      window.location.href = 'login.html';
    }
    return;
  }

  const todayKey = getTodayDateKey();
  const myLogs = getMyCheckinLogs();
  const todayLog = myLogs.find(l => l.dateKey === todayKey);

  if (todayLog && todayLog.checkOutTimeMs) {
    await showSystemDialog({
      title: 'ลงเวลาครบถ้วนแล้ว',
      message: 'คุณได้ทำการเช็คอินเข้างานและเช็คเอาท์ออกงานของวันนี้ครบเรียบร้อยแล้วครับ',
      type: 'info'
    });
    return;
  }

  if (preferredMode === 'checkout' || (todayLog && !todayLog.checkOutTimeMs)) {
    activeCheckinMode = 'checkout';
    activeTodayLogForCheckout = todayLog || null;
  } else {
    activeCheckinMode = 'checkin';
    activeTodayLogForCheckout = null;
  }

  const myProfile = getCurrentUserInternProfile();
  activeCheckinLocationId = activeTodayLogForCheckout?.locationId || myProfile?.locationId || '';
  populateCheckinLocationDropdown(activeCheckinLocationId);

  const modalTitle = document.getElementById('checkinModalTitle');
  const submitBtn = document.getElementById('submitCheckinActionBtn');
  const nameInput = document.getElementById('checkinInternNameInput');
  const codeDeptInput = document.getElementById('checkinInternCodeDeptInput');
  const noteInput = document.getElementById('checkinDailyNoteInput');

  if (activeCheckinMode === 'checkin') {
    if (modalTitle) modalTitle.innerHTML = `<i class="fa-solid fa-right-to-bracket" style="color: #38a169;"></i> เช็คอินเข้างาน (Check-In)`;
    if (submitBtn) {
      submitBtn.className = 'btn btn-success';
      submitBtn.innerHTML = `<i class="fa-solid fa-check-circle"></i> ยืนยันเข้างาน (Check-In)`;
    }
  } else {
    if (modalTitle) modalTitle.innerHTML = `<i class="fa-solid fa-right-from-bracket" style="color: #dd6b20;"></i> เช็คเอาท์ออกงาน (Check-Out)`;
    if (submitBtn) {
      submitBtn.className = 'btn btn-warning';
      submitBtn.innerHTML = `<i class="fa-solid fa-right-from-bracket"></i> ยืนยันออกงาน (Check-Out)`;
    }
  }

  const codeDeptCombined = [myProfile?.studentCode, myProfile?.classRoom, myProfile?.department].filter(Boolean).join(' / ');
  if (nameInput) nameInput.value = activeTodayLogForCheckout?.internName || myProfile?.fullName || currentUserName || '';
  if (codeDeptInput) codeDeptInput.value = activeTodayLogForCheckout?.internCodeDept || codeDeptCombined || '';
  if (noteInput) noteInput.value = '';

  pendingSelfieDataUrl = '';
  document.getElementById('selfiePreviewBox').style.display = 'none';
  document.getElementById('clearSelfieBtn').style.display = 'none';

  updateCheckinModalRuleUI();
  document.getElementById('checkinActionModal').style.display = 'flex';
  startCheckinLiveGpsWatch(true);
}

// -------------------------------------------------------------
// 10. บันทึกข้อมูล Check-In / Check-Out ลง Firestore
// -------------------------------------------------------------
async function submitCheckinOrCheckout() {
  if (await blockIfImpersonating('ลงเวลาเข้า-ออกงาน')) return;

  const internName = (document.getElementById('checkinInternNameInput')?.value || '').trim();
  const internCodeDept = (document.getElementById('checkinInternCodeDeptInput')?.value || '').trim();
  const dailyNote = (document.getElementById('checkinDailyNoteInput')?.value || '').trim();

  if (!internName) {
    await showSystemDialog({
      title: 'กรุณาระบุชื่อ-สกุล',
      message: 'กรุณากรอกชื่อ-สกุลนักศึกษาฝึกงานก่อนยืนยันการลงเวลาครับ',
      type: 'warning'
    });
    return;
  }

  const targetCfg = getEffectiveLocationConfig(activeCheckinLocationId);

  if (targetCfg.requireNote && !dailyNote) {
    await showSystemDialog({
      title: 'กรุณากรอกบันทึกงาน / หมายเหตุ',
      message: `สถานที่ "${targetCfg.name}" กำหนดให้ต้องกรอกบันทึกงานที่ได้รับมอบหมายหรือหมายเหตุก่อนยืนยันการลงเวลาครับ`,
      type: 'warning'
    });
    return;
  }

  if (activeCheckinMode === 'checkin' && targetCfg.requireSelfie && !pendingSelfieDataUrl) {
    await showSystemDialog({
      title: 'กรุณาแนบภาพถ่ายยืนยันตัวตน',
      message: `สถานที่ "${targetCfg.name}" กำหนดให้ต้องถ่ายรูปหรือแนบภาพยืนยันตัวตนก่อนกดเช็คอินครับ`,
      type: 'warning'
    });
    return;
  }

  if (targetCfg.requireGps && hasValidCoords(targetCfg)) {
    if (!currentGpsCoords) {
      await showSystemDialog({
        title: 'ไม่พบพิกัด GPS',
        message: 'กรุณาเปิดอนุญาตการเข้าถึงตำแหน่ง (GPS) แล้วกดปุ่ม "รีเฟรชพิกัด" ก่อนลงเวลาครับ',
        type: 'warning'
      });
      return;
    }
    const maxRadius = Number(targetCfg.radiusMeters) || 300;
    if (currentGpsCoords.distanceMeters !== null && currentGpsCoords.distanceMeters > maxRadius) {
      await showSystemDialog({
        title: 'อยู่นอกพื้นที่เช็คอินที่กำหนด',
        message: `ตำแหน่งปัจจุบันของคุณอยู่ห่างจาก "${targetCfg.name}" เป็นระยะทาง ${currentGpsCoords.distanceMeters} เมตร (อนุญาตไม่เกิน ${maxRadius} เมตร)\n\nกรุณาเข้าใกล้พื้นที่ฝึกงานแล้วกด "รีเฟรชพิกัด" อีกครั้งครับ`,
        type: 'danger'
      });
      return;
    }
  }

  const submitBtn = document.getElementById('submitCheckinActionBtn');
  if (submitBtn) submitBtn.disabled = true;

  try {
    const now = new Date();
    const nowMs = now.getTime();
    const todayKey = getTodayDateKey();
    const myProfile = getCurrentUserInternProfile();

    if (activeCheckinMode === 'checkin') {
      const lateFlag = isTimeLate(now, targetCfg.startTime);

      await addDoc(collection(db, 'intern_checkin_logs'), {
        dateKey: todayKey,
        internProfileId: myProfile?.id || '',
        internUid: currentUserUid || '',
        internName,
        classRoom: myProfile?.classRoom || '',
        internCodeDept,
        locationId: targetCfg.id || '',
        locationName: targetCfg.name || '',
        checkInTimeMs: nowMs,
        checkOutTimeMs: null,
        workedHours: 0,
        isLate: lateFlag,
        checkInNote: dailyNote,
        checkOutNote: '',
        gpsCoords: currentGpsCoords || null,
        selfieDataUrl: pendingSelfieDataUrl || '',
        createdAt: serverTimestamp()
      });

      closeCheckinActionModal();
      await showSystemDialog({
        title: 'เช็คอินเข้างานสำเร็จ',
        message: `บันทึกเวลาเข้างานของ ${internName}\nสถานที่: ${targetCfg.name}\nเวลา ${formatTimeFromMs(nowMs)} (${lateFlag ? 'มาสาย' : 'ตรงเวลา'}) เรียบร้อยแล้ว`,
        type: 'success'
      });
    } else {
      if (!activeTodayLogForCheckout) {
        throw new Error('ไม่พบรายการเช็คอินเข้างานของวันนี้');
      }
      const inMs = Number(activeTodayLogForCheckout.checkInTimeMs) || nowMs;
      const diffMs = Math.max(0, nowMs - inMs);
      const workedHours = Math.round((diffMs / (1000 * 60 * 60)) * 100) / 100;

      await updateDoc(doc(db, 'intern_checkin_logs', activeTodayLogForCheckout.id), {
        checkOutTimeMs: nowMs,
        workedHours,
        checkOutNote: dailyNote,
        checkOutGpsCoords: currentGpsCoords || null,
        updatedAt: serverTimestamp()
      });

      closeCheckinActionModal();
      await showSystemDialog({
        title: 'เช็คเอาท์ออกงานสำเร็จ',
        message: `บันทึกเวลาเลิกงานของ ${internName}\nเวลา ${formatTimeFromMs(nowMs)}\nรวมชั่วโมงปฏิบัติงานวันนี้: ${workedHours.toFixed(2)} ชั่วโมง`,
        type: 'success'
      });
    }
  } catch (err) {
    console.error('Checkin/Checkout error:', err);
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: 'ไม่สามารถบันทึกข้อมูลการลงเวลาได้: ' + err.message,
      type: 'danger'
    });
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

// -------------------------------------------------------------
// 11. Modal จัดการข้อมูลนักศึกษาฝึกงาน (ระบุห้องเรียน + วันหยุดประจำสัปดาห์ + สถานที่ GPS)
// -------------------------------------------------------------
function populateInternProfileDropdowns() {
  const locSelect = document.getElementById('profLocationIdSelect');
  if (locSelect) {
    let html = `<option value="">-- ใช้ค่าพิกัดกลางเริ่มต้น --</option>`;
    internLocations.forEach(loc => {
      html += `<option value="${loc.id}">${escapeHtml(loc.name)}</option>`;
    });
    locSelect.innerHTML = html;
  }

  const datalist = document.getElementById('classRoomDatalist');
  if (datalist) {
    const rooms = getVisibleClassRoomNames();
    datalist.innerHTML = rooms.map(r => `<option value="${escapeHtml(r)}"></option>`).join('');
  }
}

async function openInternProfileModal(profId = null) {
  if (await blockIfImpersonating('จัดการข้อมูลนักศึกษาฝึกงาน')) return;
  if (!canManageInterns()) return;

  await loadSystemUsersForPermissions();
  populateInternProfileDropdowns();

  const userSelect = document.getElementById('profLinkedUidSelect');
  if (userSelect) {
    const sortedUsers = [...allSystemUsers].sort((a, b) => a.name.localeCompare(b.name, 'th'));
    userSelect.innerHTML = `<option value="">-- ไม่ผูกบัญชี (ระบุชื่อเองตอนเช็คอิน) --</option>` +
      sortedUsers.map(u => `<option value="${u.uid}" data-name="${escapeHtml(u.name)}">${escapeHtml(u.name)} (${u.isAdmin ? 'Admin' : 'สมาชิก'})</option>`).join('');
  }

  editingInternProfileId = profId;
  const prof = profId ? internProfiles.find(p => p.id === profId) : null;

  const titleEl = document.getElementById('internProfileModalTitle');
  if (titleEl) {
    titleEl.innerHTML = prof
      ? `<i class="fa-solid fa-user-pen"></i> แก้ไขข้อมูลนักศึกษาฝึกงาน`
      : `<i class="fa-solid fa-user-plus"></i> เพิ่มข้อมูลนักศึกษาฝึกงาน`;
  }

  const managedRooms = getMyManagedClassRooms();
  const defaultRoom = prof?.classRoom ||
    (selectedDashboardClassRoom !== 'ALL' ? selectedDashboardClassRoom : (managedRooms[0]?.name || ''));

  document.getElementById('profClassRoomInput').value = defaultRoom;
  document.getElementById('profLocationIdSelect').value = prof?.locationId || '';
  document.getElementById('profStudentCodeInput').value = prof?.studentCode || '';
  document.getElementById('profFullNameInput').value = prof?.fullName || '';
  document.getElementById('profDepartmentInput').value = prof?.department || (managedRooms[0]?.department || '');
  document.getElementById('profTargetHoursInput').value = prof?.targetHours || 320;
  document.getElementById('profSupervisorInput').value = prof?.supervisor || currentUserName || '';

  const offDaysToSet = getEffectiveWeeklyOffDays(prof);
  document.querySelectorAll('#profWeeklyOffDaysCheckboxes input[type="checkbox"]').forEach(cb => {
    cb.checked = offDaysToSet.includes(Number(cb.value));
  });

  if (userSelect) userSelect.value = prof?.linkedUid || '';

  document.getElementById('internProfileModal').style.display = 'flex';
}

async function saveInternProfile() {
  if (await blockIfImpersonating('บันทึกข้อมูลนักศึกษา')) return;
  if (!canManageInterns()) return;

  const classRoomRaw = (document.getElementById('profClassRoomInput')?.value || '').trim();
  const classRoom = formatClassRoomString(classRoomRaw).replace(/[-/]$/, '');
  const locationId = (document.getElementById('profLocationIdSelect')?.value || '').trim();
  const studentCode = (document.getElementById('profStudentCodeInput')?.value || '').trim();
  const fullName = (document.getElementById('profFullNameInput')?.value || '').trim();
  const department = (document.getElementById('profDepartmentInput')?.value || '').trim();
  const targetHours = parseInt(document.getElementById('profTargetHoursInput')?.value || '320', 10) || 320;
  const supervisor = (document.getElementById('profSupervisorInput')?.value || '').trim();

  const weeklyOffDays = [];
  document.querySelectorAll('#profWeeklyOffDaysCheckboxes input[type="checkbox"]:checked').forEach(cb => {
    weeklyOffDays.push(Number(cb.value));
  });
  weeklyOffDays.sort((a, b) => a - b);

  const userSelect = document.getElementById('profLinkedUidSelect');
  const linkedUid = userSelect?.value || '';
  const linkedAccountName = linkedUid ? (userSelect.options[userSelect.selectedIndex]?.getAttribute('data-name') || '') : '';

  if (!classRoom) {
    await showSystemDialog({
      title: 'กรุณาระบุห้องเรียน',
      message: 'กรุณากรอกรหัสห้องเรียนของนักศึกษา (เช่น HIT-2/1) เพื่อจัดกลุ่มห้องเรียนครับ',
      type: 'warning'
    });
    return;
  }

  if (!fullName) {
    await showSystemDialog({
      title: 'ข้อมูลไม่ครบถ้วน',
      message: 'กรุณาระบุชื่อ-สกุลนักศึกษาฝึกงานครับ',
      type: 'warning'
    });
    return;
  }

  const payload = {
    classRoom,
    locationId,
    studentCode,
    fullName,
    department,
    targetHours,
    supervisor,
    weeklyOffDays,
    linkedUid,
    linkedAccountName,
    updatedAt: serverTimestamp()
  };

  try {
    if (editingInternProfileId) {
      await updateDoc(doc(db, 'intern_profiles', editingInternProfileId), payload);
    } else {
      await addDoc(collection(db, 'intern_profiles'), {
        ...payload,
        createdAt: serverTimestamp()
      });
    }

    const roomExists = internClassRooms.some(cr => (cr.name || '').trim() === classRoom);
    if (!roomExists) {
      const advisorUids = !isGlobalSupervisor() && currentUserUid ? [currentUserUid] : [];
      const advisorNames = !isGlobalSupervisor() && currentUserName ? [currentUserName] : [];
      await addDoc(collection(db, 'intern_class_rooms'), {
        name: classRoom,
        department,
        advisorUids,
        advisorNames,
        createdAt: serverTimestamp()
      });
    }

    document.getElementById('internProfileModal').style.display = 'none';
    await showSystemDialog({
      title: 'บันทึกสำเร็จ',
      message: `บันทึกข้อมูลนักศึกษา ${fullName} (ห้อง ${classRoom}) เรียบร้อยแล้ว`,
      type: 'success'
    });
  } catch (err) {
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: err.message,
      type: 'danger'
    });
  }
}

// -------------------------------------------------------------
// 12. ดูรายละเอียดรายบุคคล & พิมพ์ใบลงเวลาปฏิบัติงาน
// -------------------------------------------------------------
function openInternDetailModal(profId) {
  const prof = internProfiles.find(p => p.id === profId);
  if (!prof) return;

  const locObj = prof.locationId ? internLocations.find(l => l.id === prof.locationId) : null;
  const logsOfIntern = allCheckinLogs.filter(l =>
    l.internProfileId === prof.id ||
    (prof.linkedUid && l.internUid === prof.linkedUid) ||
    normalizePersonName(l.internName) === normalizePersonName(prof.fullName)
  );
  const leavesOfIntern = allLeaveRequests.filter(lv =>
    isLeaveStatusApproved(lv.status) && (
      lv.internProfileId === prof.id ||
      (prof.linkedUid && lv.internUid === prof.linkedUid) ||
      normalizePersonName(lv.internName) === normalizePersonName(prof.fullName)
    )
  );

  const totalHours = logsOfIntern.reduce((sum, l) => sum + (Number(l.workedHours) || 0), 0);
  const lateDays = logsOfIntern.filter(l => l.isLate).length;
  const approvedLeaveDays = leavesOfIntern.reduce((sum, lv) => sum + (Number(lv.daysCount) || countInclusiveDays(lv.startDateKey, lv.endDateKey)), 0);
  const absentDays = calculateAccumulatedAbsentDays(prof);
  const offDaysText = formatWeeklyOffDaysText(getEffectiveWeeklyOffDays(prof));
  const showManageButtons = hasSupervisorManageAccess();

  document.getElementById('internDetailModalTitle').innerHTML =
    `<i class="fa-solid fa-user-graduate"></i> ${escapeHtml(prof.fullName)} (${escapeHtml(prof.classRoom || prof.studentCode || '-')})`;

  const bodyEl = document.getElementById('internDetailModalBody');
  bodyEl.innerHTML = `
    <div class="modal-sub-box" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; font-size: 0.85rem;">
      <div><strong>ห้องเรียน:</strong> ${escapeHtml(prof.classRoom || '-')}</div>
      <div><strong>รหัสนักศึกษา:</strong> ${escapeHtml(prof.studentCode || '-')}</div>
      <div><strong>แผนกวิชา:</strong> ${escapeHtml(prof.department || '-')}</div>
      <div><strong>สถานที่ฝึกงาน:</strong> ${escapeHtml(locObj?.name || 'ค่าพิกัดกลางเริ่มต้น')}</div>
      <div><strong>วันหยุดประจำสัปดาห์:</strong> <span style="color: #0d9488; font-weight: 600;">${escapeHtml(offDaysText)}</span></div>
      <div><strong>มาฝึก / สาย / ลา / ขาด:</strong> ${logsOfIntern.length} วัน / ${lateDays} ครั้ง / ${approvedLeaveDays} วัน / <span style="color: #e53e3e; font-weight: 600;">${absentDays} วัน</span></div>
      <div><strong>ชั่วโมงสะสม:</strong> <span style="color: var(--primary-color); font-weight: 700;">${totalHours.toFixed(2)} / ${prof.targetHours || 320} ชม.</span></div>
    </div>
    ${showManageButtons ? `
      <div style="display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap;">
        <button type="button" class="btn btn-warning" id="detailAddRetroCheckinBtn" style="padding: 6px 12px; font-size: 0.82rem;">
          <i class="fa-solid fa-calendar-plus"></i> เพิ่มเวลา/ลาย้อนหลังให้นักศึกษาคนนี้
        </button>
      </div>
    ` : ''}
    <div style="display: flex; flex-direction: column; gap: 8px; max-height: 360px; overflow-y: auto;">
      ${logsOfIntern.length === 0
        ? `<div style="text-align: center; padding: 20px; color: var(--textarea-read);">ยังไม่มีประวัติการเช็คอินของนักศึกษาคนนี้</div>`
        : logsOfIntern.map(l => renderSingleCheckinCard(l, showManageButtons)).join('')
      }
    </div>
  `;

  const detailRetroBtn = document.getElementById('detailAddRetroCheckinBtn');
  if (detailRetroBtn) {
    detailRetroBtn.onclick = () => {
      document.getElementById('internDetailModal').style.display = 'none';
      openRetroCheckinLogModal(prof.id);
    };
  }

  const printBtn = document.getElementById('printFromDetailModalBtn');
  if (printBtn) {
    printBtn.onclick = () => {
      document.getElementById('internDetailModal').style.display = 'none';
      openPrintTimesheetModal(prof.id);
    };
  }

  document.getElementById('internDetailModal').style.display = 'flex';
}

function openPrintTimesheetModal(profId) {
  const prof = internProfiles.find(p => p.id === profId);
  if (!prof) return;

  const locObj = prof.locationId ? internLocations.find(l => l.id === prof.locationId) : null;
  const schoolName = SCHOOL_INFO?.name || localStorage.getItem('active_school_name') || 'สถานศึกษา';
  const logsOfIntern = allCheckinLogs
    .filter(l =>
      l.internProfileId === prof.id ||
      (prof.linkedUid && l.internUid === prof.linkedUid) ||
      normalizePersonName(l.internName) === normalizePersonName(prof.fullName)
    )
    .sort((a, b) => (a.checkInTimeMs || 0) - (b.checkInTimeMs || 0));

  const leavesOfIntern = allLeaveRequests.filter(lv =>
    isLeaveStatusApproved(lv.status) && (
      lv.internProfileId === prof.id ||
      (prof.linkedUid && lv.internUid === prof.linkedUid) ||
      normalizePersonName(lv.internName) === normalizePersonName(prof.fullName)
    )
  );
  const approvedLeaveDays = leavesOfIntern.reduce((sum, lv) => sum + (Number(lv.daysCount) || countInclusiveDays(lv.startDateKey, lv.endDateKey)), 0);
  const absentDays = calculateAccumulatedAbsentDays(prof);
  const totalHours = logsOfIntern.reduce((sum, l) => sum + (Number(l.workedHours) || 0), 0);

  const rowsHtml = logsOfIntern.map((l, idx) => `
    <tr>
      <td style="border: 1px solid #333; padding: 6px; text-align: center;">${idx + 1}</td>
      <td style="border: 1px solid #333; padding: 6px;">${formatThaiDateKey(l.dateKey)}</td>
      <td style="border: 1px solid #333; padding: 6px; text-align: center;">${formatTimeFromMs(l.checkInTimeMs)}</td>
      <td style="border: 1px solid #333; padding: 6px; text-align: center;">${l.checkOutTimeMs ? formatTimeFromMs(l.checkOutTimeMs) : '-'}</td>
      <td style="border: 1px solid #333; padding: 6px; text-align: center;">${Number(l.workedHours || 0).toFixed(2)}</td>
      <td style="border: 1px solid #333; padding: 6px;">${l.isLate ? 'มาสาย' : 'ปกติ'}${l.isRetroactive ? ' (ลงเวลาย้อนหลัง)' : ''}${l.isEdited ? ' (แก้ไขเวลา)' : ''} ${l.checkInNote ? `- ${escapeHtml(l.checkInNote)}` : ''} ${l.editNote ? `[หมายเหตุแก้ไข: ${escapeHtml(l.editNote)}]` : ''} ${l.retroNote ? `[หมายเหตุย้อนหลัง: ${escapeHtml(l.retroNote)}]` : ''}</td>
    </tr>
  `).join('');

  document.getElementById('printableArea').innerHTML = `
    <div style="text-align: center; margin-bottom: 14px;">
      <h2 style="margin: 0; font-size: 1.2rem;">ใบลงเวลาปฏิบัติงานนักศึกษาฝึกงาน</h2>
      <div style="font-size: 0.92rem; color: #333;">${escapeHtml(schoolName)}</div>
    </div>
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; font-size: 0.88rem; margin-bottom: 12px; border: 1px solid #ccc; padding: 10px; border-radius: 6px;">
      <div><strong>ชื่อ-สกุล:</strong> ${escapeHtml(prof.fullName)}</div>
      <div><strong>รหัสนักศึกษา / ห้องเรียน:</strong> ${escapeHtml(prof.studentCode || '-')} / ${escapeHtml(prof.classRoom || '-')}</div>
      <div><strong>แผนกวิชา:</strong> ${escapeHtml(prof.department || '-')}</div>
      <div><strong>สถานที่ฝึกงาน:</strong> ${escapeHtml(locObj?.name || '-')}</div>
      <div><strong>วันหยุดประจำสัปดาห์:</strong> ${escapeHtml(formatWeeklyOffDaysText(getEffectiveWeeklyOffDays(prof)))}</div>
      <div><strong>สรุปสถิติ:</strong> มาฝึก ${logsOfIntern.length} วัน | ลา ${approvedLeaveDays} วัน | ขาด ${absentDays} วัน</div>
      <div style="grid-column: 1 / -1;"><strong>ชั่วโมงสะสมรวม:</strong> ${totalHours.toFixed(2)} / ${prof.targetHours || 320} ชั่วโมง</div>
    </div>
    <table style="width: 100%; border-collapse: collapse; font-size: 0.84rem; margin-bottom: 24px;">
      <thead>
        <tr style="background: #f0f4f8;">
          <th style="border: 1px solid #333; padding: 6px; width: 45px;">ลำดับ</th>
          <th style="border: 1px solid #333; padding: 6px; width: 115px;">วันที่</th>
          <th style="border: 1px solid #333; padding: 6px; width: 90px;">เวลาเข้า</th>
          <th style="border: 1px solid #333; padding: 6px; width: 90px;">เวลาออก</th>
          <th style="border: 1px solid #333; padding: 6px; width: 75px;">ชั่วโมง</th>
          <th style="border: 1px solid #333; padding: 6px;">สถานะ / รายละเอียดงาน</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || `<tr><td colspan="6" style="border: 1px solid #333; padding: 12px; text-align: center;">ไม่มีรายการลงเวลา</td></tr>`}
      </tbody>
    </table>
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 30px; font-size: 0.86rem; text-align: center;">
      <div>
        <div>ลงชื่อ .................................................... นักศึกษาฝึกงาน</div>
        <div style="margin-top: 4px;">(${escapeHtml(prof.fullName)})</div>
      </div>
      <div>
        <div>ลงชื่อ .................................................... ผู้ควบคุมการฝึกงาน / ครูที่ปรึกษา</div>
        <div style="margin-top: 4px;">(${escapeHtml(prof.supervisor || '....................................................')})</div>
      </div>
    </div>
  `;

  document.getElementById('printModal').style.display = 'flex';
}

// -------------------------------------------------------------
// 13. Export CSV
// -------------------------------------------------------------
function exportScopedCheckinLogsToCsv() {
  const { scopedProfiles, scopedLogs } = getScopedInternProfilesAndLogs();

  if (scopedLogs.length === 0 && scopedProfiles.length === 0) {
    showSystemDialog({
      title: 'ไม่มีข้อมูล',
      message: 'ยังไม่มีข้อมูลนักศึกษาหรือบันทึกการเช็คอินในห้องที่เลือกสำหรับส่งออกเป็นไฟล์ CSV',
      type: 'info'
    });
    return;
  }

  const headers = ['วันที่', 'ห้องเรียน', 'ชื่อ-สกุลนักศึกษา', 'รหัส/แผนก', 'สถานที่ฝึกงาน', 'เวลาเข้างาน', 'เวลาออกงาน', 'ชั่วโมงทำงาน', 'สถานะ', 'หมายเหตุเข้างาน', 'สรุปงานออก', 'หมายเหตุแก้ไข/ย้อนหลัง'];
  const rows = scopedLogs.map(l => [
    l.dateKey || '',
    l.classRoom || '',
    l.internName || '',
    l.internCodeDept || '',
    l.locationName || '',
    formatTimeFromMs(l.checkInTimeMs),
    l.checkOutTimeMs ? formatTimeFromMs(l.checkOutTimeMs) : 'ยังไม่เช็คเอาท์',
    Number(l.workedHours || 0).toFixed(2),
    l.isLate ? 'มาสาย' : 'ตรงเวลา',
    (l.checkInNote || '').replace(/\r?\n/g, ' '),
    (l.checkOutNote || '').replace(/\r?\n/g, ' '),
    [l.retroNote ? `ย้อนหลัง: ${l.retroNote}` : '', l.editNote ? `แก้ไข: ${l.editNote}` : ''].filter(Boolean).join(' | ').replace(/\r?\n/g, ' ')
  ]);

  const csvContent = '\uFEFF' + [headers, ...rows]
    .map(r => r.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n');

  const roomSuffix = selectedDashboardClassRoom !== 'ALL' ? `_${selectedDashboardClassRoom.replace(/[^a-zA-Z0-9]/g, '_')}` : '';
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `intern_checkin_report${roomSuffix}_${getTodayDateKey()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// -------------------------------------------------------------
// 14. จัดการสิทธิ์ผู้ดูแลส่วนกลาง & ตั้งค่าระบบส่วนกลาง
// -------------------------------------------------------------
async function loadSystemUsersForPermissions() {
  try {
    const snap = await getDocs(collection(db, 'users'));
    allSystemUsers = [];
    snap.forEach(d => {
      const data = d.data();
      allSystemUsers.push({
        uid: d.id,
        name: data.fullName || data.name || data.username || d.id,
        role: data.role || 'inspector',
        isApproved: data.isApproved === true,
        isAdmin: data.role === 'admin'
      });
    });
  } catch (err) {
    console.warn('โหลดรายชื่อผู้ใช้ในระบบไม่สำเร็จ:', err.message);
  }
}

function renderPermissionsList() {
  const container = document.getElementById('systemUsersPermList');
  if (!container) return;

  const approvedUsers = allSystemUsers.filter(u => u.isApproved || u.isAdmin);
  let html = '';

  approvedUsers.forEach(u => {
    const isChecked = u.isAdmin || authorizedUids.includes(u.uid) || authorizedNames.includes(u.name);
    html += `
      <div class="modal-sub-box" style="padding: 9px 12px; display: flex; justify-content: space-between; align-items: center;">
        <div>
          <strong style="font-size: 0.9rem;">${escapeHtml(u.name)}</strong>
          <span style="font-size: 0.76rem; color: var(--textarea-read); margin-left: 6px;">(${u.isAdmin ? 'ผู้ดูแลระบบหลัก' : 'ครู/บุคลากร'})</span>
        </div>
        ${u.isAdmin
          ? `<span class="badge badge-ok">ดูแลทุกห้องอัตโนมัติ</span>`
          : `<label style="display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 0.84rem;">
              <input type="checkbox" data-perm-uid="${u.uid}" data-perm-name="${escapeHtml(u.name)}" ${isChecked ? 'checked' : ''} />
              ดูแลได้ทุกห้อง
            </label>`
        }
      </div>
    `;
  });

  const extraNames = authorizedNames.filter(n => !approvedUsers.some(u => u.name === n));
  extraNames.forEach(name => {
    html += `
      <div class="modal-sub-box" style="padding: 9px 12px; display: flex; justify-content: space-between; align-items: center;">
        <div><strong>${escapeHtml(name)}</strong> <span style="font-size: 0.76rem; color: var(--textarea-read);">(เพิ่มชื่อเอง)</span></div>
        <button type="button" class="btn btn-outline" data-remove-manual-name="${escapeHtml(name)}" style="padding: 3px 8px; font-size: 0.76rem; color: #e53e3e;">ลบสิทธิ์</button>
      </div>
    `;
  });

  container.innerHTML = html || `<div style="text-align: center; padding: 14px; color: var(--textarea-read);">ไม่พบรายชื่อผู้ใช้งาน</div>`;
}

// -------------------------------------------------------------
// 15. Realtime Listeners (Firestore)
// -------------------------------------------------------------
function initRealtimeListeners() {
  onSnapshot(doc(db, 'intern_checkin_settings', 'config'), (snap) => {
    if (snap.exists()) {
      const data = snap.data();
      checkinConfig = {
        startTime: data.startTime || '08:30',
        endTime: data.endTime || '16:30',
        requireGps: data.requireGps !== false,
        requireSelfie: data.requireSelfie === true,
        requireNote: data.requireNote === true,
        lat: data.lat !== undefined ? data.lat : null,
        lng: data.lng !== undefined ? data.lng : null,
        radiusMeters: Number(data.radiusMeters) || 300
      };
    }
    if (!hasSupervisorManageAccess()) renderInternHeroCard();
  });

  onSnapshot(doc(db, 'intern_checkin_settings', 'permissions'), (snap) => {
    if (snap.exists()) {
      const data = snap.data();
      authorizedUids = Array.isArray(data.authorizedUids) ? data.authorizedUids : [];
      authorizedNames = Array.isArray(data.authorizedNames) ? data.authorizedNames : [];
    } else {
      authorizedUids = [];
      authorizedNames = [];
    }
    updateRoleAndUI();
  });

  onSnapshot(collection(db, 'intern_class_rooms'), (snap) => {
    internClassRooms = [];
    snap.forEach(d => internClassRooms.push({ id: d.id, ...d.data() }));
    internClassRooms.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'th'));
    updateRoleAndUI();
  }, (err) => {
    showFirestoreAlert(`ไม่สามารถโหลดข้อมูลห้องเรียนได้: ${err.message}`);
  });

  onSnapshot(collection(db, 'intern_locations'), (snap) => {
    internLocations = [];
    snap.forEach(d => internLocations.push({ id: d.id, ...d.data() }));
    internLocations.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'th'));
    if (hasSupervisorManageAccess()) {
      renderSupervisorBackoffice();
    } else {
      renderInternHeroCard();
    }
  }, (err) => {
    showFirestoreAlert(`ไม่สามารถโหลดข้อมูลสถานที่ฝึกงานได้: ${err.message}`);
  });

  onSnapshot(collection(db, 'intern_profiles'), (snap) => {
    internProfiles = [];
    snap.forEach(d => internProfiles.push({ id: d.id, ...d.data() }));
    internProfiles.sort((a, b) => (a.studentCode || a.fullName || '').localeCompare(b.studentCode || b.fullName || '', 'th'));
    updateRoleAndUI();
  }, (err) => {
    showFirestoreAlert(`ไม่สามารถโหลดทะเบียนนักศึกษาฝึกงานได้: ${err.message}`);
  });

  onSnapshot(collection(db, 'intern_checkin_logs'), (snap) => {
    showFirestoreAlert('');
    allCheckinLogs = [];
    snap.forEach(d => allCheckinLogs.push({ id: d.id, ...d.data() }));
    allCheckinLogs.sort((a, b) => (Number(b.checkInTimeMs) || 0) - (Number(a.checkInTimeMs) || 0));

    if (hasSupervisorManageAccess() || canViewSupervisorDashboard()) {
      renderSupervisorBackoffice();
      if (activeMainTabId === 'myHistoryTab') {
        renderMyOwnHistoryPanel();
      }
    } else {
      renderInternHeroCard();
      renderMyOwnHistoryPanel();
    }
  }, (err) => {
    showFirestoreAlert(`ไม่สามารถโหลดข้อมูลการเช็คอินได้: ${err.message}`);
  });

  onSnapshot(collection(db, 'intern_leave_requests'), (snap) => {
    allLeaveRequests = [];
    snap.forEach(d => allLeaveRequests.push({ id: d.id, ...d.data() }));
    allLeaveRequests.sort((a, b) => (b.startDateKey || '').localeCompare(a.startDateKey || ''));

    if (hasSupervisorManageAccess() || canViewSupervisorDashboard()) {
      renderSupervisorBackoffice();
      if (document.getElementById('manageLeavesModal')?.style.display === 'flex') {
        renderManageLeavesList();
      }
      if (activeMainTabId === 'myHistoryTab') {
        renderMyOwnHistoryPanel();
      }
    } else {
      renderInternHeroCard();
      renderMyOwnHistoryPanel();
    }
  }, (err) => {
    console.warn('โหลดข้อมูลการลาฝึกงานไม่สำเร็จ:', err.message);
  });

  onSnapshot(collection(db, 'intern_public_holidays'), (snap) => {
    publicHolidays = [];
    snap.forEach(d => publicHolidays.push({ id: d.id, ...d.data() }));
    publicHolidays.sort((a, b) => (a.dateKey || '').localeCompare(b.dateKey || ''));

    if (document.getElementById('manageHolidaysModal')?.style.display === 'flex') {
      renderPublicHolidaysList();
    }
    if (hasSupervisorManageAccess() || canViewSupervisorDashboard()) {
      renderSupervisorBackoffice();
      if (activeMainTabId === 'myHistoryTab') {
        renderMyOwnHistoryPanel();
      }
    } else {
      renderInternHeroCard();
      renderMyOwnHistoryPanel();
    }
  }, (err) => {
    console.warn('โหลดข้อมูลวันหยุดราชการไม่สำเร็จ:', err.message);
  });

  onSnapshot(collection(db, 'portal_services'), (snap) => {
    const ids = [];
    snap.forEach(d => {
      const data = d.data();
      const url = (data.url || data.link || '').toLowerCase();
      const title = (data.title || data.name || '').toLowerCase();
      if (url.includes('intern_checkin') || title.includes('เช็คอินนักศึกษาฝึกงาน') || title.includes('ฝึกงาน')) {
        ids.push(d.id);
      }
    });
    internServiceIds = ids;
    enforceServiceStep1Access();
  });
}

// -------------------------------------------------------------
// 16. Bind UI Event Listeners
// -------------------------------------------------------------
function initEventListeners() {
  document.getElementById('loginTriggerBtn')?.addEventListener('click', (e) => {
    const isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
    if (isLoggedIn) {
      e.preventDefault();
      handleLogoutFromPage();
    }
  });

  bindAutoFormatClassRoomInput(document.getElementById('crNameInput'));
  bindAutoFormatClassRoomInput(document.getElementById('profClassRoomInput'));

  document.getElementById('filterClassRoomSelect')?.addEventListener('change', (e) => {
    selectedDashboardClassRoom = e.target.value;
    renderSupervisorBackoffice();
  });

  document.getElementById('openCheckinModalBtn')?.addEventListener('click', () => openCheckinActionModal());
  document.getElementById('heroCheckInBtn')?.addEventListener('click', () => openCheckinActionModal('checkin'));
  document.getElementById('heroCheckOutBtn')?.addEventListener('click', () => openCheckinActionModal('checkout'));

  // ปุ่มแจ้งลาฝึกงาน (บน Header, กล่อง Hero และในแท็บประวัติของฉัน)
  document.getElementById('openRequestLeaveModalBtn')?.addEventListener('click', openRequestLeaveModal);
  document.getElementById('heroRequestLeaveBtn')?.addEventListener('click', openRequestLeaveModal);
  document.getElementById('myHistoryRequestLeaveBtn')?.addEventListener('click', openRequestLeaveModal);

  // ปุ่มตั้งวันหยุดฝึกงานประจำสัปดาห์ (สำหรับนักศึกษา)
  document.getElementById('openStudentOffDaysModalBtn')?.addEventListener('click', openStudentOffDaysModal);
  document.getElementById('heroOffDaysBtn')?.addEventListener('click', openStudentOffDaysModal);
  document.getElementById('myHistorySetOffDaysBtn')?.addEventListener('click', openStudentOffDaysModal);
  document.getElementById('saveStudentOffDaysBtn')?.addEventListener('click', saveStudentOffDays);
  document.getElementById('closeStudentOffDaysModalX')?.addEventListener('click', () => {
    document.getElementById('studentOffDaysModal').style.display = 'none';
  });
  document.getElementById('cancelStudentOffDaysModalBtn')?.addEventListener('click', () => {
    document.getElementById('studentOffDaysModal').style.display = 'none';
  });

  document.querySelectorAll('[data-preset-offdays]').forEach(btn => {
    btn.addEventListener('click', () => {
      const presetVals = (btn.getAttribute('data-preset-offdays') || '')
        .split(',')
        .filter(s => s !== '')
        .map(Number);
      document.querySelectorAll('#studentOffDaysCheckboxes input[type="checkbox"]').forEach(cb => {
        cb.checked = presetVals.includes(Number(cb.value));
      });
    });
  });

  // ปุ่มจัดการวันหยุดราชการ & ดึงจากปฏิทิน (สำหรับ Admin / ครูที่ปรึกษา)
  document.getElementById('openManageHolidaysModalBtn')?.addEventListener('click', openManageHolidaysModal);
  document.getElementById('syncThaiCalendarHolidaysBtn')?.addEventListener('click', syncThaiHolidaysFromCalendar);
  document.getElementById('addCustomHolidayBtn')?.addEventListener('click', addCustomPublicHoliday);
  document.getElementById('searchPublicHolidaysInput')?.addEventListener('input', renderPublicHolidaysList);
  document.getElementById('closeManageHolidaysModalX')?.addEventListener('click', () => {
    document.getElementById('manageHolidaysModal').style.display = 'none';
  });
  document.getElementById('closeManageHolidaysModalBtn')?.addEventListener('click', () => {
    document.getElementById('manageHolidaysModal').style.display = 'none';
  });

  document.getElementById('publicHolidaysListContainer')?.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-del-holiday-id]');
    if (!delBtn) return;
    if (await blockIfImpersonating('ลบวันหยุดราชการ')) return;
    const holidayId = delBtn.getAttribute('data-del-holiday-id');
    const item = publicHolidays.find(h => h.id === holidayId);
    const ok = await showSystemDialog({
      title: 'ยืนยันการลบวันหยุด',
      message: `ต้องการลบ "${item?.name || 'วันหยุดนี้'}" (${formatThaiDateKey(item?.dateKey || holidayId)}) ออกจากระบบใช่หรือไม่?`,
      type: 'danger',
      isConfirm: true,
      confirmText: 'ลบวันหยุด'
    });
    if (ok) {
      await deleteDoc(doc(db, 'intern_public_holidays', holidayId));
    }
  });

  // ปุ่มอนุมัติคำขอลาฝึกงาน
  document.getElementById('openManageLeavesModalBtn')?.addEventListener('click', openManageLeavesModal);
  document.getElementById('filterManageLeaveStatusSelect')?.addEventListener('change', renderManageLeavesList);
  document.getElementById('closeManageLeavesModalX')?.addEventListener('click', () => {
    document.getElementById('manageLeavesModal').style.display = 'none';
  });
  document.getElementById('closeManageLeavesModalBtn')?.addEventListener('click', () => {
    document.getElementById('manageLeavesModal').style.display = 'none';
  });

  // Modal ส่งคำขอลาฝึกงาน
  document.getElementById('closeRequestLeaveModalX')?.addEventListener('click', () => {
    document.getElementById('requestLeaveModal').style.display = 'none';
  });
  document.getElementById('cancelRequestLeaveModalBtn')?.addEventListener('click', () => {
    document.getElementById('requestLeaveModal').style.display = 'none';
  });
  document.getElementById('submitLeaveRequestBtn')?.addEventListener('click', submitLeaveRequest);

  const leaveAttInput = document.getElementById('leaveAttachmentInput');
  document.getElementById('triggerLeaveAttachmentBtn')?.addEventListener('click', () => leaveAttInput?.click());
  document.getElementById('clearLeaveAttachmentBtn')?.addEventListener('click', () => {
    pendingLeaveAttachmentDataUrl = '';
    if (leaveAttInput) leaveAttInput.value = '';
    document.getElementById('leaveAttachmentPreviewBox').style.display = 'none';
    document.getElementById('clearLeaveAttachmentBtn').style.display = 'none';
  });
  leaveAttInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      pendingLeaveAttachmentDataUrl = await compressSelfieImage(file);
      document.getElementById('leaveAttachmentPreviewImg').src = pendingLeaveAttachmentDataUrl;
      document.getElementById('leaveAttachmentPreviewBox').style.display = 'block';
      document.getElementById('clearLeaveAttachmentBtn').style.display = 'inline-flex';
    } catch (err) {
      await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' });
    }
  });

  // ดักจับปุ่มอนุมัติ / ไม่อนุมัติ / ลบรายการลา (ทั้งใน Modal จัดการการลา และในแท็บลงเวลาประจำวัน)
  document.getElementById('manageLeavesListContainer')?.addEventListener('click', async (e) => {
    const approveBtn = e.target.closest('[data-approve-leave-id]');
    if (approveBtn) {
      await handleReviewLeaveRequest(approveBtn.getAttribute('data-approve-leave-id'), 'APPROVED');
      return;
    }
    const rejectBtn = e.target.closest('[data-reject-leave-id]');
    if (rejectBtn) {
      await handleReviewLeaveRequest(rejectBtn.getAttribute('data-reject-leave-id'), 'REJECTED');
      return;
    }
    const delBtn = e.target.closest('[data-del-leave-id]');
    if (delBtn) {
      if (await blockIfImpersonating('ลบรายการลา')) return;
      const lvId = delBtn.getAttribute('data-del-leave-id');
      const ok = await showSystemDialog({
        title: 'ยืนยันการลบรายการลา',
        message: 'คุณต้องการลบรายการแจ้งลานี้ออกจากระบบใช่หรือไม่?',
        type: 'danger',
        isConfirm: true,
        confirmText: 'ลบรายการ'
      });
      if (ok) {
        await deleteDoc(doc(db, 'intern_leave_requests', lvId));
        renderManageLeavesList();
      }
    }
  });

  // นักศึกษายกเลิกคำขอลาของตนเองที่ยังรออนุมัติ
  document.getElementById('myOwnLeaveRequestsContainer')?.addEventListener('click', async (e) => {
    const cancelBtn = e.target.closest('[data-cancel-own-leave-id]');
    if (!cancelBtn) return;
    if (await blockIfImpersonating('ยกเลิกคำขอลา')) return;
    const lvId = cancelBtn.getAttribute('data-cancel-own-leave-id');
    const ok = await showSystemDialog({
      title: 'ยืนยันยกเลิกคำขอลา',
      message: 'คุณต้องการยกเลิกคำขอลาฝึกงานรายการนี้ใช่หรือไม่?',
      type: 'warning',
      isConfirm: true,
      confirmText: 'ยกเลิกคำขอ'
    });
    if (ok) {
      await deleteDoc(doc(db, 'intern_leave_requests', lvId));
    }
  });

  document.getElementById('checkinTargetLocationSelect')?.addEventListener('change', (e) => {
    activeCheckinLocationId = e.target.value;
    hasFittedCheckinBoundsOnce = false;
    updateCheckinModalRuleUI();
    if (currentGpsCoords) {
      updateGpsDistanceDisplayFromCoords(currentGpsCoords);
    } else {
      renderCheckinGpsMap(true);
    }
  });

  document.getElementById('refreshGpsBtn')?.addEventListener('click', () => startCheckinLiveGpsWatch(true));
  document.getElementById('closeCheckinModalX')?.addEventListener('click', closeCheckinActionModal);
  document.getElementById('cancelCheckinModalBtn')?.addEventListener('click', closeCheckinActionModal);
  document.getElementById('submitCheckinActionBtn')?.addEventListener('click', submitCheckinOrCheckout);

  const selfieInput = document.getElementById('checkinSelfieInput');
  document.getElementById('triggerSelfieBtn')?.addEventListener('click', () => selfieInput?.click());
  document.getElementById('clearSelfieBtn')?.addEventListener('click', () => {
    pendingSelfieDataUrl = '';
    if (selfieInput) selfieInput.value = '';
    document.getElementById('selfiePreviewBox').style.display = 'none';
    document.getElementById('clearSelfieBtn').style.display = 'none';
  });
  selfieInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      pendingSelfieDataUrl = await compressSelfieImage(file);
      document.getElementById('selfiePreviewImg').src = pendingSelfieDataUrl;
      document.getElementById('selfiePreviewBox').style.display = 'block';
      document.getElementById('clearSelfieBtn').style.display = 'inline-flex';
    } catch (err) {
      await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' });
    }
  });

  document.querySelectorAll('#mainTabsBar .tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetTab = btn.getAttribute('data-tab');
      if (targetTab) switchMainTab(targetTab);
    });
  });

  const dateFilter = document.getElementById('filterLogDateInput');
  if (dateFilter) {
    dateFilter.value = getTodayDateKey();
    dateFilter.addEventListener('change', renderSupervisorBackoffice);
  }
  document.getElementById('resetLogDateTodayBtn')?.addEventListener('click', () => {
    if (dateFilter) dateFilter.value = getTodayDateKey();
    renderSupervisorBackoffice();
  });
  document.getElementById('searchDailyLogsInput')?.addEventListener('input', renderSupervisorBackoffice);
  document.getElementById('searchRosterInput')?.addEventListener('input', renderSupervisorBackoffice);

  document.getElementById('filterMyHistoryMonthInput')?.addEventListener('change', renderMyOwnHistoryPanel);
  document.getElementById('filterMyHistoryStatusSelect')?.addEventListener('change', renderMyOwnHistoryPanel);
  document.getElementById('resetMyHistoryFilterBtn')?.addEventListener('click', () => {
    const mEl = document.getElementById('filterMyHistoryMonthInput');
    const sEl = document.getElementById('filterMyHistoryStatusSelect');
    if (mEl) mEl.value = '';
    if (sEl) sEl.value = 'ALL';
    renderMyOwnHistoryPanel();
  });
  document.getElementById('printMyOwnTimesheetBtn')?.addEventListener('click', () => {
    const myProf = getCurrentUserInternProfile();
    if (myProf) openPrintTimesheetModal(myProf.id);
  });

  // จัดการห้องเรียน & ครูที่ปรึกษา
  document.getElementById('openManageClassRoomsModalBtn')?.addEventListener('click', openManageClassRoomsModal);
  document.getElementById('resetClassRoomFormBtn')?.addEventListener('click', () => populateClassRoomForm(null));
  document.getElementById('addCrAdvisorBtn')?.addEventListener('click', () => {
    const sel = document.getElementById('crAdvisorSelect');
    const uid = sel?.value || '';
    if (!uid) return;
    const name = sel.options[sel.selectedIndex]?.getAttribute('data-name') || uid;
    if (!editingClassRoomAdvisorUids.includes(uid)) {
      editingClassRoomAdvisorUids.push(uid);
      editingClassRoomAdvisorNames.push(name);
      renderSelectedClassRoomAdvisorsChips();
    }
    sel.value = '';
  });

  document.getElementById('selectedCrAdvisorsChips')?.addEventListener('click', (e) => {
    const rmBtn = e.target.closest('[data-remove-cr-advisor-idx]');
    if (!rmBtn) return;
    const idx = parseInt(rmBtn.getAttribute('data-remove-cr-advisor-idx'), 10);
    if (!isNaN(idx)) {
      editingClassRoomAdvisorUids.splice(idx, 1);
      editingClassRoomAdvisorNames.splice(idx, 1);
      renderSelectedClassRoomAdvisorsChips();
    }
  });

  document.getElementById('classRoomsListContainer')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-cr-id]');
    if (editBtn) {
      const cr = internClassRooms.find(item => item.id === editBtn.getAttribute('data-edit-cr-id'));
      if (cr) populateClassRoomForm(cr);
      return;
    }
    const delBtn = e.target.closest('[data-del-cr-id]');
    if (delBtn) {
      if (await blockIfImpersonating('ลบห้องเรียน')) return;
      const crId = delBtn.getAttribute('data-del-cr-id');
      const ok = await showSystemDialog({
        title: 'ยืนยันการลบห้องเรียน',
        message: 'ต้องการลบห้องเรียนนี้ออกจากระบบใช่หรือไม่? (ข้อมูลนักศึกษาที่เคยบันทึกไว้จะไม่ถูกลบ)',
        type: 'danger',
        isConfirm: true,
        confirmText: 'ลบห้องเรียน'
      });
      if (ok) {
        await deleteDoc(doc(db, 'intern_class_rooms', crId));
        renderClassRoomsListInModal();
        if (editingClassRoomId === crId) populateClassRoomForm(null);
      }
    }
  });

  document.getElementById('saveClassRoomBtn')?.addEventListener('click', async () => {
    if (await blockIfImpersonating('บันทึกข้อมูลห้องเรียน')) return;
    if (!canManageInterns()) return;

    const rawName = (document.getElementById('crNameInput')?.value || '').trim();
    const name = formatClassRoomString(rawName).replace(/[-/]$/, '');
    const department = (document.getElementById('crDepartmentInput')?.value || '').trim();

    if (!name) {
      await showSystemDialog({ title: 'ข้อมูลไม่ครบถ้วน', message: 'กรุณาระบุรหัสห้องเรียน เช่น HIT-2/1', type: 'warning' });
      return;
    }

    const payload = {
      name,
      department,
      advisorUids: editingClassRoomAdvisorUids,
      advisorNames: editingClassRoomAdvisorNames,
      updatedAt: serverTimestamp()
    };

    try {
      if (editingClassRoomId) {
        await updateDoc(doc(db, 'intern_class_rooms', editingClassRoomId), payload);
      } else {
        await addDoc(collection(db, 'intern_class_rooms'), {
          ...payload,
          createdAt: serverTimestamp()
        });
      }
      renderClassRoomsListInModal();
      populateClassRoomForm(null);
      await showSystemDialog({ title: 'บันทึกสำเร็จ', message: `บันทึกห้องเรียน "${name}" เรียบร้อยแล้ว`, type: 'success' });
    } catch (err) {
      await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' });
    }
  });

  document.getElementById('closeManageClassRoomsModalX')?.addEventListener('click', () => {
    document.getElementById('manageClassRoomsModal').style.display = 'none';
  });
  document.getElementById('closeManageClassRoomsModalBtn')?.addEventListener('click', () => {
    document.getElementById('manageClassRoomsModal').style.display = 'none';
  });

  // จัดการสถานที่ฝึกงาน (Locations)
  document.getElementById('openManageLocationsModalBtn')?.addEventListener('click', openManageLocationsModal);
  document.getElementById('resetLocationFormBtn')?.addEventListener('click', () => populateLocationForm(null));
  document.getElementById('locToggleLiveTrackBtn')?.addEventListener('click', toggleLocationEditorLiveTrack);

  document.getElementById('locUseCurrentGpsBtn')?.addEventListener('click', () => {
    stopLocationEditorLiveTrack();
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      document.getElementById('locLatInput').value = pos.coords.latitude.toFixed(6);
      document.getElementById('locLngInput').value = pos.coords.longitude.toFixed(6);
      syncLocationEditorMapFromInputs();
    }, () => {}, { enableHighAccuracy: true, timeout: 8000 });
  });

  document.getElementById('locLatInput')?.addEventListener('input', syncLocationEditorMapFromInputs);
  document.getElementById('locLngInput')?.addEventListener('input', syncLocationEditorMapFromInputs);
  document.getElementById('locRadiusSlider')?.addEventListener('input', (e) => {
    document.getElementById('locRadiusInput').value = e.target.value;
    syncLocationEditorMapFromInputs();
  });
  document.getElementById('locRadiusInput')?.addEventListener('input', syncLocationEditorMapFromInputs);

  document.getElementById('locationsListContainer')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-loc-id]');
    if (editBtn) {
      const loc = internLocations.find(l => l.id === editBtn.getAttribute('data-edit-loc-id'));
      if (loc) populateLocationForm(loc);
      return;
    }
    const delBtn = e.target.closest('[data-del-loc-id]');
    if (delBtn) {
      if (await blockIfImpersonating('ลบสถานที่ฝึกงาน')) return;
      const locId = delBtn.getAttribute('data-del-loc-id');
      const ok = await showSystemDialog({
        title: 'ยืนยันการลบสถานที่ฝึกงาน',
        message: 'คุณต้องการลบสถานที่ฝึกงานนี้ออกจากระบบใช่หรือไม่?',
        type: 'danger',
        isConfirm: true,
        confirmText: 'ลบสถานที่'
      });
      if (ok) {
        await deleteDoc(doc(db, 'intern_locations', locId));
        renderLocationsListInModal();
        if (editingLocationId === locId) populateLocationForm(null);
      }
    }
  });

  document.getElementById('saveLocationBtn')?.addEventListener('click', async () => {
    if (await blockIfImpersonating('บันทึกสถานที่ฝึกงาน')) return;
    if (!canManageInterns()) return;

    stopLocationEditorLiveTrack();
    const name = (document.getElementById('locNameInput')?.value || '').trim();
    if (!name) {
      await showSystemDialog({ title: 'ข้อมูลไม่ครบถ้วน', message: 'กรุณาระบุชื่อสถานที่ฝึกงานครับ', type: 'warning' });
      return;
    }

    const latRaw = (document.getElementById('locLatInput')?.value || '').trim();
    const lngRaw = (document.getElementById('locLngInput')?.value || '').trim();
    const payload = {
      name,
      startTime: document.getElementById('locStartTimeInput')?.value || '08:30',
      endTime: document.getElementById('locEndTimeInput')?.value || '16:30',
      requireGps: document.getElementById('locRequireGpsCheckbox')?.checked !== false,
      requireSelfie: document.getElementById('locRequireSelfieCheckbox')?.checked === true,
      requireNote: document.getElementById('locRequireNoteCheckbox')?.checked === true,
      lat: latRaw !== '' ? Number(latRaw) : null,
      lng: lngRaw !== '' ? Number(lngRaw) : null,
      radiusMeters: parseInt(document.getElementById('locRadiusInput')?.value || '300', 10) || 300,
      updatedAt: serverTimestamp()
    };

    try {
      if (editingLocationId) {
        await updateDoc(doc(db, 'intern_locations', editingLocationId), payload);
      } else {
        await addDoc(collection(db, 'intern_locations'), {
          ...payload,
          createdAt: serverTimestamp()
        });
      }
      renderLocationsListInModal();
      populateLocationForm(null);
      await showSystemDialog({ title: 'บันทึกสำเร็จ', message: `บันทึกสถานที่ "${name}" เรียบร้อยแล้ว`, type: 'success' });
    } catch (err) {
      await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' });
    }
  });

  const closeManageLocationsModal = () => {
    stopLocationEditorLiveTrack();
    document.getElementById('manageLocationsModal').style.display = 'none';
  };
  document.getElementById('closeManageLocationsModalX')?.addEventListener('click', closeManageLocationsModal);
  document.getElementById('closeManageLocationsModalBtn')?.addEventListener('click', closeManageLocationsModal);

  // โปรไฟล์นักศึกษา
  document.getElementById('openAddInternModalBtn')?.addEventListener('click', () => openInternProfileModal(null));
  document.getElementById('saveInternProfileBtn')?.addEventListener('click', saveInternProfile);
  document.getElementById('closeInternProfileModalX')?.addEventListener('click', () => {
    document.getElementById('internProfileModal').style.display = 'none';
  });
  document.getElementById('cancelInternProfileModalBtn')?.addEventListener('click', () => {
    document.getElementById('internProfileModal').style.display = 'none';
  });

  document.getElementById('internRosterGroupedContainer')?.addEventListener('click', async (e) => {
    const viewBtn = e.target.closest('[data-view-intern-id]');
    if (viewBtn) {
      openInternDetailModal(viewBtn.getAttribute('data-view-intern-id'));
      return;
    }
    const printBtn = e.target.closest('[data-print-intern-id]');
    if (printBtn) {
      openPrintTimesheetModal(printBtn.getAttribute('data-print-intern-id'));
      return;
    }
    const editBtn = e.target.closest('[data-edit-intern-id]');
    if (editBtn) {
      await openInternProfileModal(editBtn.getAttribute('data-edit-intern-id'));
      return;
    }
    const delBtn = e.target.closest('[data-del-intern-id]');
    if (delBtn) {
      if (await blockIfImpersonating('ลบข้อมูลนักศึกษา')) return;
      const id = delBtn.getAttribute('data-del-intern-id');
      const prof = internProfiles.find(p => p.id === id);
      const isConfirmed = await showSystemDialog({
        title: 'ยืนยันการลบข้อมูลนักศึกษา',
        message: `ต้องการลบข้อมูลของ ${prof?.fullName || 'นักศึกษาคนนี้'} ออกจากทะเบียนใช่หรือไม่?`,
        type: 'danger',
        isConfirm: true,
        confirmText: 'ลบข้อมูล'
      });
      if (isConfirmed) {
        await deleteDoc(doc(db, 'intern_profiles', id));
      }
    }
  });

  // แก้ไข / ลบ สถานะ (มา / ลา / ขาด) & เวลาเข้า-ออกงาน
  document.getElementById('editLogLateStatusSelect')?.addEventListener('change', syncEditLogStatusFieldsUI);
  document.getElementById('saveEditLogBtn')?.addEventListener('click', saveEditedCheckinLog);
  document.getElementById('deleteEditLogBtn')?.addEventListener('click', async () => {
    if (editingCheckinLogId) {
      await handleDeleteCheckinLog(editingCheckinLogId);
    }
  });
  const closeEditCheckinLogModal = () => {
    editingCheckinLogId = null;
    editingDailyStatusContext = null;
    document.getElementById('editCheckinLogModal').style.display = 'none';
  };
  document.getElementById('closeEditCheckinLogModalX')?.addEventListener('click', closeEditCheckinLogModal);
  document.getElementById('cancelEditCheckinLogModalBtn')?.addEventListener('click', closeEditCheckinLogModal);

  // เพิ่มเช็คอิน / บันทึกการลาย้อนหลัง
  document.getElementById('openRetroCheckinModalBtn')?.addEventListener('click', () => openRetroCheckinLogModal());
  document.getElementById('tabAddRetroLogBtn')?.addEventListener('click', () => openRetroCheckinLogModal());
  document.getElementById('retroRecordTypeSelect')?.addEventListener('change', syncRetroRecordTypeUI);
  document.getElementById('retroDateInput')?.addEventListener('change', (e) => {
    const endInput = document.getElementById('retroLeaveEndDateInput');
    if (endInput && (!endInput.value || endInput.value < e.target.value)) {
      endInput.value = e.target.value;
    }
  });
  document.getElementById('retroInternSelect')?.addEventListener('change', (e) => {
    const prof = internProfiles.find(p => p.id === e.target.value);
    const effectiveCfg = getEffectiveLocationConfig(prof?.locationId || '');
    document.getElementById('retroCheckInTimeInput').value = effectiveCfg.startTime || '08:30';
    document.getElementById('retroCheckOutTimeInput').value = effectiveCfg.endTime || '16:30';
  });
  document.getElementById('saveRetroLogBtn')?.addEventListener('click', saveRetroCheckinLog);
  const closeRetroCheckinLogModal = () => {
    document.getElementById('retroCheckinLogModal').style.display = 'none';
  };
  document.getElementById('closeRetroCheckinLogModalX')?.addEventListener('click', closeRetroCheckinLogModal);
  document.getElementById('cancelRetroCheckinLogModalBtn')?.addEventListener('click', closeRetroCheckinLogModal);

  // ดักจับปุ่มแก้ไข/ลบ/อนุมัติลา ในรายการลงเวลาประจำวัน และในหน้าต่างรายละเอียดนักศึกษารายบุคคล
  const handleLogCardDelegatedClick = async (e) => {
    const editDailyBtn = e.target.closest('[data-edit-daily-prof-id]');
    if (editDailyBtn) {
      const profId = editDailyBtn.getAttribute('data-edit-daily-prof-id');
      const dateKey = editDailyBtn.getAttribute('data-edit-daily-date');
      await openEditDailyStatusByProfileModal(profId, dateKey);
      return;
    }
    const approveLeaveBtn = e.target.closest('[data-approve-leave-id]');
    if (approveLeaveBtn) {
      await handleReviewLeaveRequest(approveLeaveBtn.getAttribute('data-approve-leave-id'), 'APPROVED');
      return;
    }
    const rejectLeaveBtn = e.target.closest('[data-reject-leave-id]');
    if (rejectLeaveBtn) {
      await handleReviewLeaveRequest(rejectLeaveBtn.getAttribute('data-reject-leave-id'), 'REJECTED');
      return;
    }
    const delLeaveBtn = e.target.closest('[data-del-leave-id]');
    if (delLeaveBtn) {
      if (await blockIfImpersonating('ลบรายการลา')) return;
      const lvId = delLeaveBtn.getAttribute('data-del-leave-id');
      const ok = await showSystemDialog({
        title: 'ยืนยันการลบรายการลา',
        message: 'คุณต้องการลบรายการแจ้งลานี้ออกจากระบบใช่หรือไม่?',
        type: 'danger',
        isConfirm: true,
        confirmText: 'ลบรายการ'
      });
      if (ok) {
        await deleteDoc(doc(db, 'intern_leave_requests', lvId));
      }
      return;
    }
    const editBtn = e.target.closest('[data-edit-log-id]');
    if (editBtn) {
      await openEditCheckinLogModal(editBtn.getAttribute('data-edit-log-id'));
      return;
    }
    const delBtn = e.target.closest('[data-del-log-id]');
    if (delBtn) {
      await handleDeleteCheckinLog(delBtn.getAttribute('data-del-log-id'));
    }
  };
  document.getElementById('dailyCheckinListContainer')?.addEventListener('click', handleLogCardDelegatedClick);
  document.getElementById('internDetailModalBody')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-log-id]');
    const delBtn = e.target.closest('[data-del-log-id]');
    if (editBtn || delBtn) {
      document.getElementById('internDetailModal').style.display = 'none';
      await handleLogCardDelegatedClick(e);
    }
  });

  document.getElementById('closeInternDetailModalX')?.addEventListener('click', () => {
    document.getElementById('internDetailModal').style.display = 'none';
  });
  document.getElementById('closeInternDetailModalBtn')?.addEventListener('click', () => {
    document.getElementById('internDetailModal').style.display = 'none';
  });

  // ตั้งค่าส่วนกลาง
  document.getElementById('openCheckinConfigModalBtn')?.addEventListener('click', async () => {
    if (await blockIfImpersonating('ตั้งค่าระบบเช็คอิน')) return;
    if (!isGlobalSupervisor()) return;
    document.getElementById('cfgStartTimeInput').value = checkinConfig.startTime || '08:30';
    document.getElementById('cfgEndTimeInput').value = checkinConfig.endTime || '16:30';
    document.getElementById('cfgRequireGpsCheckbox').checked = checkinConfig.requireGps !== false;
    const selfieCb = document.getElementById('cfgRequireSelfieCheckbox');
    if (selfieCb) selfieCb.checked = checkinConfig.requireSelfie === true;
    const noteCb = document.getElementById('cfgRequireNoteCheckbox');
    if (noteCb) noteCb.checked = checkinConfig.requireNote === true;
    document.getElementById('cfgLatInput').value = checkinConfig.lat ?? '';
    document.getElementById('cfgLngInput').value = checkinConfig.lng ?? '';
    document.getElementById('cfgRadiusMetersInput').value = checkinConfig.radiusMeters || 300;
    document.getElementById('checkinConfigModal').style.display = 'flex';
  });

  document.getElementById('captureCurrentGpsForConfigBtn')?.addEventListener('click', () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      document.getElementById('cfgLatInput').value = pos.coords.latitude.toFixed(6);
      document.getElementById('cfgLngInput').value = pos.coords.longitude.toFixed(6);
    }, () => {}, { enableHighAccuracy: true, timeout: 8000 });
  });

  document.getElementById('saveCheckinConfigBtn')?.addEventListener('click', async () => {
    if (await blockIfImpersonating('บันทึกการตั้งค่า')) return;
    if (!isGlobalSupervisor()) return;
    const latRaw = (document.getElementById('cfgLatInput')?.value || '').trim();
    const lngRaw = (document.getElementById('cfgLngInput')?.value || '').trim();
    try {
      await setDoc(doc(db, 'intern_checkin_settings', 'config'), {
        startTime: document.getElementById('cfgStartTimeInput')?.value || '08:30',
        endTime: document.getElementById('cfgEndTimeInput')?.value || '16:30',
        requireGps: document.getElementById('cfgRequireGpsCheckbox')?.checked !== false,
        requireSelfie: document.getElementById('cfgRequireSelfieCheckbox')?.checked === true,
        requireNote: document.getElementById('cfgRequireNoteCheckbox')?.checked === true,
        lat: latRaw !== '' ? Number(latRaw) : null,
        lng: lngRaw !== '' ? Number(lngRaw) : null,
        radiusMeters: parseInt(document.getElementById('cfgRadiusMetersInput')?.value || '300', 10) || 300,
        updatedAt: serverTimestamp()
      }, { merge: true });
      document.getElementById('checkinConfigModal').style.display = 'none';
      await showSystemDialog({ title: 'บันทึกการตั้งค่าสำเร็จ', message: 'อัปเดตเงื่อนไขการเช็คอินส่วนกลางเรียบร้อยแล้ว', type: 'success' });
    } catch (err) {
      await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' });
    }
  });

  document.getElementById('closeCheckinConfigModalX')?.addEventListener('click', () => {
    document.getElementById('checkinConfigModal').style.display = 'none';
  });
  document.getElementById('cancelCheckinConfigModalBtn')?.addEventListener('click', () => {
    document.getElementById('checkinConfigModal').style.display = 'none';
  });

  // สิทธิ์ผู้ดูแลทุกห้อง (Admin)
  document.getElementById('openPermissionsModalBtn')?.addEventListener('click', async () => {
    if (await blockIfImpersonating('กำหนดสิทธิ์ผู้ดูแล')) return;
    if (!isAdminUser()) return;
    await loadSystemUsersForPermissions();
    renderPermissionsList();
    document.getElementById('permissionsModal').style.display = 'flex';
  });

  document.getElementById('systemUsersPermList')?.addEventListener('change', async (e) => {
    const cb = e.target.closest('[data-perm-uid]');
    if (!cb || !isAdminUser()) return;
    const uid = cb.getAttribute('data-perm-uid');
    const name = cb.getAttribute('data-perm-name');
    if (cb.checked) {
      if (!authorizedUids.includes(uid)) authorizedUids.push(uid);
      if (name && !authorizedNames.includes(name)) authorizedNames.push(name);
    } else {
      authorizedUids = authorizedUids.filter(id => id !== uid);
      authorizedNames = authorizedNames.filter(n => n !== name);
    }
    await setDoc(doc(db, 'intern_checkin_settings', 'permissions'), {
      authorizedUids,
      authorizedNames,
      updatedAt: serverTimestamp()
    }, { merge: true });
  });

  document.getElementById('systemUsersPermList')?.addEventListener('click', async (e) => {
    const rmBtn = e.target.closest('[data-remove-manual-name]');
    if (!rmBtn || !isAdminUser()) return;
    const name = rmBtn.getAttribute('data-remove-manual-name');
    authorizedNames = authorizedNames.filter(n => n !== name);
    await setDoc(doc(db, 'intern_checkin_settings', 'permissions'), {
      authorizedUids,
      authorizedNames,
      updatedAt: serverTimestamp()
    }, { merge: true });
    renderPermissionsList();
  });

  document.getElementById('addManualSupervisorBtn')?.addEventListener('click', async () => {
    if (!isAdminUser()) return;
    const input = document.getElementById('manualSupervisorNameInput');
    const name = (input?.value || '').trim();
    if (!name) return;
    if (!authorizedNames.includes(name)) authorizedNames.push(name);
    await setDoc(doc(db, 'intern_checkin_settings', 'permissions'), {
      authorizedUids,
      authorizedNames,
      updatedAt: serverTimestamp()
    }, { merge: true });
    input.value = '';
    renderPermissionsList();
  });

  document.getElementById('closePermissionsModalX')?.addEventListener('click', () => {
    document.getElementById('permissionsModal').style.display = 'none';
  });
  document.getElementById('closePermissionsModalBtn')?.addEventListener('click', () => {
    document.getElementById('permissionsModal').style.display = 'none';
  });

  // พิมพ์ใบลงเวลา & ส่งออก CSV
  document.getElementById('closePrintModalX')?.addEventListener('click', () => {
    document.getElementById('printModal').style.display = 'none';
  });
  document.getElementById('closePrintModalBtn')?.addEventListener('click', () => {
    document.getElementById('printModal').style.display = 'none';
  });
  document.getElementById('triggerPrintBtn')?.addEventListener('click', () => window.print());
  document.getElementById('exportAllCsvBtn')?.addEventListener('click', exportScopedCheckinLogsToCsv);
}

// -------------------------------------------------------------
// 17. Auth State Observer & Bootstrap
// -------------------------------------------------------------
function initAuthObserver() {
  authGraceTimer = setTimeout(() => {
    if (!isAuthReadyChecked && !isImpersonationActive()) {
      updateRoleAndUI();
    }
  }, 1500);

  onAuthStateChanged(auth, (user) => {
    isAuthReadyChecked = true;
    if (authGraceTimer) clearTimeout(authGraceTimer);

    if (unsubscribeUserDoc) {
      unsubscribeUserDoc();
      unsubscribeUserDoc = null;
    }

    if (isImpersonationActive()) {
      const impUid = localStorage.getItem('impersonatedUserId') || '';
      currentUserUid = impUid;
      if (impUid) {
        unsubscribeUserDoc = onSnapshot(doc(db, 'users', impUid), (snap) => {
          if (snap.exists()) {
            const data = snap.data();
            localStorage.setItem('inspectorName', data.fullName || data.name || data.username || 'ผู้ใช้งาน');
            localStorage.setItem('userRole', data.role || 'inspector');
            localStorage.setItem('isApproved', String(data.isApproved === true));
            localStorage.setItem('userPermissions', JSON.stringify(data.permissions || {}));
            if (Array.isArray(data.allowedServices)) {
              localStorage.setItem('allowedServices', JSON.stringify(data.allowedServices));
            } else {
              localStorage.removeItem('allowedServices');
            }
          }
          updateRoleAndUI();
        });
      } else {
        updateRoleAndUI();
      }
      return;
    }

    if (user) {
      currentUserUid = user.uid;
      unsubscribeUserDoc = onSnapshot(doc(db, 'users', user.uid), async (snap) => {
        if (!snap.exists()) {
          updateRoleAndUI();
          return;
        }
        const data = snap.data();
        const role = data.role || 'inspector';
        const isApproved = data.isApproved === true || role === 'admin';

        if (!isApproved && role !== 'admin' && !isHandlingSuspension) {
          isHandlingSuspension = true;
          try { await signOut(auth); } catch (_) {}
          localStorage.setItem('isInspectorLoggedIn', 'false');
          localStorage.setItem('userRole', 'guest');
          localStorage.setItem('isApproved', 'false');
          await showSystemDialog({
            title: 'บัญชีถูกระงับหรือยังไม่ได้รับการอนุมัติ',
            message: 'บัญชีของคุณยังไม่ได้รับการอนุมัติจากผู้ดูแลระบบ กรุณาติดต่อผู้ดูแลระบบครับ',
            type: 'warning'
          });
          isHandlingSuspension = false;
          await updateRoleAndUI();
          return;
        }

        localStorage.setItem('isInspectorLoggedIn', 'true');
        localStorage.setItem('inspectorName', data.fullName || data.name || data.username || user.email || 'ผู้ใช้งาน');
        localStorage.setItem('userRole', role);
        localStorage.setItem('isApproved', String(isApproved));
        localStorage.setItem('userPermissions', JSON.stringify(data.permissions || {}));
        if (Array.isArray(data.allowedServices)) {
          localStorage.setItem('allowedServices', JSON.stringify(data.allowedServices));
        } else {
          localStorage.removeItem('allowedServices');
        }

        await updateRoleAndUI();
      });
    } else {
      currentUserUid = '';
      localStorage.setItem('isInspectorLoggedIn', 'false');
      localStorage.setItem('userRole', 'guest');
      localStorage.setItem('isApproved', 'false');
      updateRoleAndUI();
    }
  });
}

// เริ่มทำงานเมื่อโหลดหน้าเว็บเสร็จ
document.addEventListener('DOMContentLoaded', () => {
  initBrandingAndTheme();
  startLiveClock();
  initEventListeners();
  initRealtimeListeners();
  initAuthObserver();
});