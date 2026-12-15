import * as fbConfig from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  collection, doc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const auth = fbConfig.auth || fbConfig.default?.auth;
const db = fbConfig.db || fbConfig.default?.db;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || fbConfig.default?.SCHOOL_INFO || null;

// --- DOM & Storage Helpers ---
const $ = (id) => document.getElementById(id);
const setVal = (id, v) => { const el = $(id); if (el) el.value = v; };
const getVal = (id, def = '') => $(id)?.value ?? def;
const setShow = (id, disp) => { const el = $(id); if (el) el.style.display = disp; };
const setTxt = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };
const setHtml = (id, html) => { const el = $(id); if (el) el.innerHTML = html; };

function parseStoredJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) { return fallback; }
}

// --- Global State ---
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

let authorizedUids = [];
let authorizedNames = [];
let allSystemUsers = [];

let internClassRooms = [];
let selectedDashboardClassRoom = 'ALL';
let editingClassRoomId = null;
let editingClassRoomAdvisorUids = [];
let editingClassRoomAdvisorNames = [];

let internLocations = [];
let editingLocationId = null;

let internProfiles = [];
let allCheckinLogs = [];
let allLeaveRequests = [];
let publicHolidays = [];
let editingInternProfileId = null;
let editingCheckinLogId = null;
let editingDailyStatusContext = null;
let activeMainTabId = 'internRosterTab';

const DEFAULT_MAP_CENTER = { lat: 14.3532, lng: 100.5684 };
let checkinConfig = {
  startTime: '08:30', endTime: '16:30', requireGps: true,
  requireSelfie: false, requireNote: false, lat: null, lng: null, radiusMeters: 300
};

let activeCheckinMode = 'checkin';
let activeTodayLogForCheckout = null;
let activeCheckinLocationId = '';
let currentGpsCoords = null;
let pendingSelfieDataUrl = '';
let pendingLeaveAttachmentDataUrl = '';
let liveClockTimer = null;

let checkinGpsWatchId = null;
let hasFittedCheckinBoundsOnce = false;
let locEditorGpsWatchId = null;

let checkinMapInstance = null, checkinTargetMarker = null, checkinTargetCircle = null, checkinUserMarker = null, checkinUserAccuracyCircle = null;
let locationEditorMapInstance = null, locationEditorMarker = null, locationEditorCircle = null;

const THAI_DAY_NAMES = ['วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ', 'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์'];
const NOON_DEADLINE_MINUTES = 12 * 60;

// --- Searchable Select ---
function enhanceAllSelectsWithSearch() {
  document.querySelectorAll('select').forEach(selectEl => {
    if (selectEl.dataset.searchEnhanced === 'true') return;
    selectEl.dataset.searchEnhanced = 'true';
    const wrapper = document.createElement('div');
    wrapper.className = 'searchable-select-wrap';
    if (selectEl.style.maxWidth) { wrapper.style.maxWidth = selectEl.style.maxWidth; selectEl.style.maxWidth = '100%'; }
    if (selectEl.style.width) { wrapper.style.width = selectEl.style.width; selectEl.style.width = '100%'; }

    const filterBox = document.createElement('div');
    filterBox.className = 'searchable-select-filter-box';
    filterBox.innerHTML = `<i class="fa-solid fa-magnifying-glass"></i>`;
    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.className = 'searchable-select-filter-input';
    searchInput.placeholder = selectEl.getAttribute('data-search-placeholder') || 'พิมพ์ค้นหาตัวเลือก...';
    searchInput.autocomplete = 'off';
    filterBox.appendChild(searchInput);

    selectEl.parentNode.insertBefore(wrapper, selectEl);
    wrapper.append(filterBox, selectEl);

    const applyFilter = () => {
      const kw = searchInput.value.trim().toLowerCase();
      Array.from(selectEl.options).forEach((opt, idx) => {
        if (idx === 0 && opt.value === '') { opt.hidden = false; return; }
        opt.hidden = !(!kw || (opt.textContent || '').toLowerCase().includes(kw) || (opt.value || '').toLowerCase().includes(kw));
      });
    };
    searchInput.addEventListener('input', applyFilter);
    selectEl._resetSearchFilter = () => { searchInput.value = ''; applyFilter(); };
  });
}
const resetSelectSearch = (el) => { if (el && typeof el._resetSearchFilter === 'function') el._resetSearchFilter(); };

// --- Leave, Name & ClassRoom Formatting Helpers ---
const isLeaveStatusApproved = (s) => ['APPROVED', 'อนุมัติแล้ว', 'อนุมัติ'].includes(String(s || '').trim().toUpperCase());
const isLeaveStatusRejected = (s) => ['REJECTED', 'ไม่อนุมัติ'].includes(String(s || '').trim().toUpperCase());
const isLeaveStatusPending = (s) => { const v = String(s || '').trim().toUpperCase(); return !v || ['PENDING', 'รออนุมัติ', 'รอตรวจสอบ'].includes(v); };
const normalizePersonName = (n) => String(n || '').replace(/^(นาย|นางสาว|นาง|น\.ส\.|ด\.ช\.|ด\.ญ\.)\s*/i, '').replace(/\s+/g, ' ').trim().toLowerCase();

function formatClassRoomString(raw) {
  if (!raw) return '';
  const cleaned = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const match = cleaned.match(/^([A-Z]+)(\d*)$/);
  if (!match) return String(raw).toUpperCase().trim();
  const [, prefix, digits] = match;
  if (digits.length === 0) return prefix.length >= 3 ? `${prefix}-` : prefix;
  if (digits.length === 1) return `${prefix}-${digits}/`;
  return `${prefix}-${digits.charAt(0)}/${digits.slice(1)}`;
}

function bindAutoFormatClassRoomInput(inputEl) {
  if (!inputEl) return;
  inputEl.addEventListener('input', (e) => {
    if (e.inputType?.startsWith('delete')) { inputEl.value = inputEl.value.toUpperCase(); return; }
    const formatted = formatClassRoomString(inputEl.value);
    if (inputEl.value !== formatted) inputEl.value = formatted;
  });
  inputEl.addEventListener('blur', () => {
    const val = inputEl.value.trim();
    if (val) inputEl.value = formatClassRoomString(val).replace(/[-/]$/, '');
  });
}

// --- Holidays, Off-days & Absent Calculation ---
function getDayOfWeekFromDateKey(dateKey) {
  if (!dateKey) return -1;
  const [y, m, d] = String(dateKey).split('-').map(Number);
  if ([y, m, d].some(isNaN)) return -1;
  const dt = new Date(y, m - 1, d);
  return isNaN(dt.getTime()) ? -1 : dt.getDay();
}

function getEffectiveWeeklyOffDays(prof) {
  if (prof && Array.isArray(prof.weeklyOffDays)) {
    return prof.weeklyOffDays.map(Number).filter(n => !isNaN(n) && n >= 0 && n <= 6).sort((a, b) => a - b);
  }
  const saved = parseStoredJson(`intern_off_days_${currentUserUid || 'guest'}`, null);
  return Array.isArray(saved) ? saved.map(Number).filter(n => !isNaN(n) && n >= 0 && n <= 6).sort((a, b) => a - b) : [0, 6];
}

const formatWeeklyOffDaysText = (arr) => {
  const list = Array.isArray(arr) ? arr : [0, 6];
  return list.length === 0 ? 'ไม่มีวันหยุดประจำสัปดาห์' : list.map(d => THAI_DAY_NAMES[d] || '').filter(Boolean).join(', ');
};

const findPublicHolidayOnDate = (dateKey) => dateKey ? (publicHolidays.find(h => h.dateKey === dateKey) || null) : null;

function checkHolidayStatusForPerson(prof, dateKey) {
  const pub = findPublicHolidayOnDate(dateKey);
  if (pub) return { isHoliday: true, kind: 'PUBLIC', title: pub.name || 'วันหยุดราชการ', subType: pub.type || 'วันหยุดราชการ' };
  const dow = getDayOfWeekFromDateKey(dateKey);
  if (dow >= 0 && getEffectiveWeeklyOffDays(prof).includes(dow)) {
    return { isHoliday: true, kind: 'WEEKLY', title: `วันหยุดประจำสัปดาห์ (${THAI_DAY_NAMES[dow]})`, subType: prof?.offDaysNote || 'วันหยุดตามตารางฝึกงาน' };
  }
  return null;
}

function isPastNoonDeadline(dateKey = getTodayDateKey()) {
  const todayKey = getTodayDateKey();
  if (!dateKey) return false;
  if (dateKey < todayKey) return true;
  if (dateKey > todayKey) return false;
  const now = new Date();
  return (now.getHours() * 60 + now.getMinutes()) >= NOON_DEADLINE_MINUTES;
}

const isManuallyMarkedAbsent = (prof, dateKey) => Boolean(prof && dateKey && Array.isArray(prof.manualAbsentDates) && prof.manualAbsentDates.includes(dateKey));

function calculateAccumulatedAbsentDays(prof) {
  if (!prof) return 0;
  const matchPerson = (item, uidKey) => item.internProfileId === prof.id || (prof.linkedUid && item[uidKey] === prof.linkedUid) || normalizePersonName(item.internName) === normalizePersonName(prof.fullName);
  const logsOfIntern = allCheckinLogs.filter(l => matchPerson(l, 'internUid'));
  const leavesOfIntern = allLeaveRequests.filter(lv => isLeaveStatusApproved(lv.status) && matchPerson(lv, 'internUid'));
  const manualAbsentDates = Array.isArray(prof.manualAbsentDates) ? prof.manualAbsentDates : [];

  const starts = [];
  if (prof.startDate) starts.push(String(prof.startDate).trim());
  logsOfIntern.forEach(l => l.dateKey && starts.push(l.dateKey));
  leavesOfIntern.forEach(lv => { const s = (lv.startDateKey || lv.startDate || '').trim(); if (s) starts.push(s); });
  manualAbsentDates.forEach(dk => dk && starts.push(dk));
  if (!starts.length) return 0;

  starts.sort();
  const firstDateKey = starts[0], todayKey = getTodayDateKey();
  if (!firstDateKey || firstDateKey > todayKey) return 0;

  const [y1, m1, d1] = firstDateKey.split('-').map(Number);
  const [y2, m2, d2] = todayKey.split('-').map(Number);
  const cursor = new Date(y1, m1 - 1, d1), endDate = new Date(y2, m2 - 1, d2);
  if (isNaN(cursor.getTime()) || isNaN(endDate.getTime())) return 0;

  const checkedSet = new Set(logsOfIntern.map(l => l.dateKey).filter(Boolean));
  const manualSet = new Set(manualAbsentDates);
  let absentCount = 0;

  while (cursor <= endDate) {
    const curKey = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;
    if (!checkedSet.has(curKey)) {
      const hasLeave = leavesOfIntern.some(lv => {
        const s = (lv.startDateKey || lv.startDate || '').trim();
        const e = (lv.endDateKey || lv.endDate || s).trim();
        return s && curKey >= s && curKey <= e;
      });
      if (!hasLeave) {
        if (manualSet.has(curKey)) absentCount++;
        else if (!checkHolidayStatusForPerson(prof, curKey) && (curKey < todayKey || isPastNoonDeadline(curKey))) absentCount++;
      }
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return absentCount;
}

function getBuiltinThaiCalendarHolidays(year) {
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
  return catalog[Number(year)] || [];
}

async function fetchThaiHolidaysFromCalendarApiOrBuiltin(year) {
  const builtin = getBuiltinThaiCalendarHolidays(year);
  if (builtin.length) return builtin;
  const resp = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/TH`);
  if (!resp.ok) throw new Error(`ไม่สามารถเชื่อมต่อปฏิทินวันหยุดปี ${year} ได้`);
  const items = await resp.json();
  return (Array.isArray(items) ? items : []).map(item => ({ dateKey: item.date, name: item.localName || item.name || 'วันหยุดราชการ', type: 'วันหยุดราชการ' }));
}

function formatMsToTimeInput(ms) {
  if (!ms) return '';
  const d = new Date(Number(ms));
  return isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function buildTimestampFromDateKeyAndTime(dateKey, timeStr) {
  if (!dateKey || !timeStr) return null;
  const [y, m, d] = String(dateKey).split('-').map(Number);
  const [hh, mm] = String(timeStr).split(':').map(Number);
  if ([y, m, d, hh, mm].some(isNaN)) return null;
  const dt = new Date(y, m - 1, d, hh, mm, 0, 0);
  return isNaN(dt.getTime()) ? null : dt.getTime();
}

function countInclusiveDays(startDateKey, endDateKey) {
  if (!startDateKey || !endDateKey) return 1;
  const [y1, m1, d1] = startDateKey.split('-').map(Number);
  const [y2, m2, d2] = endDateKey.split('-').map(Number);
  const dt1 = new Date(y1, m1 - 1, d1), dt2 = new Date(y2, m2 - 1, d2);
  return (isNaN(dt1.getTime()) || isNaN(dt2.getTime()) || dt2 < dt1) ? 1 : Math.round((dt2 - dt1) / 86400000) + 1;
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
    const targetRaw = (profOrIdent.fullName || profOrIdent.name || '').trim().toLowerCase();
    const lvRaw = (lv.internName || '').trim().toLowerCase();
    if (targetRaw && lvRaw === targetRaw) return true;
    const targetNorm = normalizePersonName(profOrIdent.fullName || profOrIdent.name);
    return Boolean(targetNorm && normalizePersonName(lv.internName) === targetNorm);
  }) || null;
}

// --- Custom System Dialog ---
function showSystemDialog({ title = 'แจ้งเตือน', message = '', type = 'info', isConfirm = false, isPrompt = false, defaultValue = '', promptType = 'text', confirmText = '', cancelText = 'ยกเลิก' }) {
  return new Promise((resolve) => {
    const modal = $('customSystemDialog');
    if (!modal) {
      if (isPrompt) return resolve(prompt(message, defaultValue));
      if (isConfirm) return resolve(confirm(message));
      alert(message); return resolve(true);
    }
    const themeMap = {
      success: { bg: 'rgba(34, 197, 94, 0.16)', color: '#22c55e', icon: 'fa-circle-check' },
      warning: { bg: 'rgba(245, 158, 11, 0.18)', color: '#f59e0b', icon: 'fa-triangle-exclamation' },
      danger:  { bg: 'rgba(239, 68, 68, 0.16)',  color: '#ef4444', icon: 'fa-trash-can' },
      lock:    { bg: 'rgba(168, 85, 247, 0.16)', color: '#a855f7', icon: 'fa-lock' },
      info:    { bg: 'rgba(49, 151, 149, 0.16)', color: 'var(--primary-color, #319795)', icon: 'fa-circle-info' }
    };
    const style = themeMap[type] || themeMap.info;
    const iconWrap = $('dialogIconWrap'), iconEl = $('dialogIcon'), promptWrap = $('dialogPromptWrap'), promptInput = $('dialogPromptInput'), cancelBtn = $('dialogCancelBtn'), confirmBtn = $('dialogConfirmBtn');
    if (iconWrap) { iconWrap.style.background = style.bg; iconWrap.style.color = style.color; }
    if (iconEl) iconEl.className = `fa-solid ${style.icon}`;
    setTxt('dialogTitle', title);
    setTxt('dialogMessage', message);

    const showCancel = isConfirm || isPrompt;
    if (cancelBtn) { cancelBtn.style.display = showCancel ? 'inline-flex' : 'none'; cancelBtn.textContent = cancelText; }
    if (confirmBtn) {
      confirmBtn.textContent = confirmText || (isPrompt ? 'บันทึก' : (isConfirm ? 'ยืนยัน' : 'ตกลง'));
      confirmBtn.className = type === 'danger' ? 'btn btn-danger' : 'btn btn-primary';
    }
    if (promptWrap && promptInput) {
      promptWrap.style.display = isPrompt ? 'block' : 'none';
      if (isPrompt) { promptInput.type = promptType; promptInput.value = defaultValue; }
    }

    const cleanup = (res) => { modal.style.display = 'none'; if (promptInput) promptInput.onkeydown = null; resolve(res); };
    if (confirmBtn) confirmBtn.onclick = () => cleanup(isPrompt && promptInput ? promptInput.value : true);
    if (cancelBtn) cancelBtn.onclick = () => cleanup(isPrompt ? null : false);
    modal.onclick = (e) => { if (e.target === modal && showCancel) cleanup(isPrompt ? null : false); };
    if (isPrompt && promptInput) promptInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); cleanup(promptInput.value); } };

    modal.style.display = 'flex';
    setTimeout(() => { if (isPrompt && promptInput) { promptInput.focus(); promptInput.select(); } else confirmBtn?.focus(); }, 50);
  });
}
window.showInternSystemDialog = showSystemDialog;

// --- Branding, Theme, Top Bar & Responsive Layout Fix ---
function injectTopBarLayoutFixStyles() {
  if ($('internTopBarLayoutFixStyle')) return;
  const styleEl = document.createElement('style');
  styleEl.id = 'internTopBarLayoutFixStyle';
  styleEl.textContent = `
    #toggleTopControlsBtn {
      display: inline-flex !important;
      align-items: center;
      justify-content: center;
      gap: 6px;
      width: auto !important;
      min-width: max-content;
      height: auto !important;
      min-height: 32px;
      padding: 5px 12px !important;
      white-space: nowrap !important;
      line-height: 1.2 !important;
      font-size: 0.82rem !important;
      flex-shrink: 0;
      position: relative;
      z-index: 1060 !important;
      pointer-events: auto !important;
      cursor: pointer;
    }

    #appTopHeader,
    .app-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 14px;
      flex-wrap: nowrap;
      box-sizing: border-box;
    }

    .header-actions,
    .top-header-right {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    #fixedTopControls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 8px;
      padding: 8px 14px;
      width: 100%;
      box-sizing: border-box;
    }

    /* เมื่อพับเมนู: ซ่อนเฉพาะเมนูย่อย แต่คงปุ่ม #toggleTopControlsBtn ไว้ให้กดกางกลับได้เสมอ */
    #fixedTopControls.collapsed {
      background: transparent !important;
      border-bottom: none !important;
      box-shadow: none !important;
      padding: 4px 14px !important;
      min-height: 0 !important;
      pointer-events: none;
      justify-content: flex-end;
    }

    #fixedTopControls.collapsed > *:not(.keep-when-collapsed) {
      display: none !important;
    }

    #fixedTopControls.collapsed .keep-when-collapsed {
      display: inline-flex !important;
      align-items: center;
      pointer-events: auto !important;
    }

    #fixedTopControls.collapsed #toggleTopControlsBtn {
      background: var(--card-bg, #1e293b) !important;
      border: 1px solid var(--modal-border, rgba(148, 163, 184, 0.35)) !important;
      box-shadow: 0 3px 10px rgba(0, 0, 0, 0.25) !important;
      border-radius: 999px !important;
    }

    #fixedTopControls.collapsed-empty {
      display: none !important;
    }

    #fixedTopControls .btn,
    #fixedTopControls button {
      white-space: nowrap;
      height: auto;
      min-height: 34px;
      padding: 6px 11px;
      font-size: 0.82rem;
    }

    @media (max-width: 768px) {
      body {
        padding-bottom: 92px !important;
      }

      #appTopHeader #themeToggleBtn,
      #appTopHeader #settingsBtn,
      .app-header #themeToggleBtn,
      .app-header #settingsBtn {
        display: none !important;
      }

      #loginTriggerBtn {
        max-width: 155px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        padding: 5px 10px !important;
        font-size: 0.78rem !important;
      }

      .mobile-bottom-nav,
      #mobileBottomNav {
        display: flex !important;
        align-items: center;
        justify-content: space-around;
        height: 62px;
        padding: 0 16px;
        z-index: 1040;
      }

      #bottomNavCheckinBtn {
        transform: translateY(-10px);
        flex-shrink: 0;
      }
    }
  `;
  document.head.appendChild(styleEl);
}

function applySavedThemeAndPrimaryColor() {
  const savedTheme = localStorage.getItem('appTheme') || localStorage.getItem('theme') || 'dark';
  const isDark = savedTheme !== 'light';
  document.body.classList.toggle('dark-mode', isDark);
  document.body.classList.toggle('light-mode', !isDark);

  const savedColor = localStorage.getItem('appPrimaryColor') || '#319795';
  document.documentElement.style.setProperty('--primary-color', savedColor);
}

function initFixedHeaderOffset() {
  const headerEl = $('appTopHeader') || document.querySelector('.app-header');
  const controlsEl = $('fixedTopControls');
  if (!headerEl) return;

  function syncFixedHeaderOffset() {
    const headerPos = window.getComputedStyle(headerEl).position;
    if (headerPos !== 'fixed') return;

    const impersonateBanner = $('impersonationBanner') || $('impersonationTopBanner') || $('adminImpersonateBanner');
    let bannerHeight = 0;

    if (impersonateBanner) {
      impersonateBanner.style.position = 'fixed';
      impersonateBanner.style.top = '0px';
      impersonateBanner.style.left = '0px';
      impersonateBanner.style.right = '0px';
      impersonateBanner.style.width = '100%';
      impersonateBanner.style.zIndex = '1051';
      bannerHeight = impersonateBanner.offsetHeight || 0;
    }

    headerEl.style.top = bannerHeight + 'px';
    const headerHeight = headerEl.offsetHeight || 0;
    const controlsTop = bannerHeight + headerHeight;

    let controlsHeight = 0;
    if (controlsEl) {
      controlsEl.style.top = controlsTop + 'px';
      controlsHeight = controlsEl.offsetHeight || 0;
    }

    const totalTopOffset = controlsTop + controlsHeight + 4;
    if (totalTopOffset > 0) {
      document.body.style.paddingTop = totalTopOffset + 'px';
    }
  }

  window.__syncFixedHeaderOffset = syncFixedHeaderOffset;
  syncFixedHeaderOffset();
  requestAnimationFrame(syncFixedHeaderOffset);
  window.addEventListener('load', syncFixedHeaderOffset);
  window.addEventListener('resize', syncFixedHeaderOffset);

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(syncFixedHeaderOffset);
  }

  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver(syncFixedHeaderOffset);
    ro.observe(headerEl);
    if (controlsEl) ro.observe(controlsEl);
  }

  new MutationObserver(() => syncFixedHeaderOffset()).observe(document.body, {
    childList: true,
    attributes: true,
    attributeFilter: ['class']
  });
}

function resolveSubpageAssetUrl(rawUrl) {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed === window.location.href) return '';
  if (/^(https?:|data:|blob:|\/|\.\.\/)/i.test(trimmed)) return trimmed;
  const isSubpage = window.location.pathname.includes('/pages/');
  const cleanPath = trimmed.replace(/^\.\//, '');
  return isSubpage ? `../${cleanPath}` : `./${cleanPath}`;
}

function applyHeaderLogoUrl(rawUrl) {
  if (!rawUrl) return;
  const finalUrl = resolveSubpageAssetUrl(rawUrl);
  if (!finalUrl) return;
  [$('headerBrandLogo'), $('appLogo')].forEach((logoImg) => {
    if (logoImg && logoImg.getAttribute('src') !== finalUrl) {
      logoImg.src = finalUrl;
    }
  });
}

function initBrandingAndTheme() {
  injectTopBarLayoutFixStyles();
  applySavedThemeAndPrimaryColor();

  const schoolName = SCHOOL_INFO?.name || localStorage.getItem('active_school_name');
  if (schoolName) {
    document.title = `ระบบเช็คอินนักศึกษาฝึกงาน | ${schoolName}`;
    setTxt('headerSchoolName', schoolName);
    setShow('headerSchoolName', 'inline-block');
    setTxt('adminActiveSchoolBadge', schoolName);
  }

  const faviconEl = $('dynamicFavicon');
  const initialLogo =
    SCHOOL_INFO?.logo ||
    SCHOOL_INFO?.logoUrl ||
    localStorage.getItem('site_logo') ||
    localStorage.getItem('app_logo') ||
    localStorage.getItem('school_logo') ||
    localStorage.getItem('active_school_logo') ||
    faviconEl?.getAttribute('href') ||
    '';

  if (initialLogo) applyHeaderLogoUrl(initialLogo);
  if (faviconEl && ($('headerBrandLogo') || $('appLogo'))) {
    new MutationObserver(() => {
      const href = faviconEl.getAttribute('href');
      const activeLogo = $('headerBrandLogo') || $('appLogo');
      if (href && (!activeLogo?.getAttribute('src') || activeLogo.style.display === 'none')) {
        applyHeaderLogoUrl(href);
      }
    }).observe(faviconEl, { attributes: true, attributeFilter: ['href'] });
  }

  const syncThemeUI = () => {
    const isDark = document.body.classList.contains('dark-mode') && !document.body.classList.contains('light-mode');
    document.body.classList.toggle('light-mode', !isDark);
    const tBtn = $('themeToggleBtn'), mBtn = $('modalThemeSwitchBtn');
    if (tBtn) {
      tBtn.innerHTML = isDark ? '<i class="fa-solid fa-sun"></i>' : '<i class="fa-solid fa-moon"></i>';
      tBtn.title = isDark ? 'สลับเป็นโหมดสว่าง' : 'สลับเป็นโหมดมืด';
    }
    setTxt('settingsThemeLabel', isDark ? 'กำลังใช้งาน: โหมดมืด (Dark Mode)' : 'กำลังใช้งาน: โหมดสว่าง (Light Mode)');
    if (mBtn) {
      mBtn.innerHTML = isDark ? '<i class="fa-solid fa-sun"></i> เปลี่ยนเป็นโหมดสว่าง' : '<i class="fa-solid fa-moon"></i> เปลี่ยนเป็นโหมดมืด';
    }
  };

  const toggleTheme = () => {
    const currentlyDark = document.body.classList.contains('dark-mode') && !document.body.classList.contains('light-mode');
    const nextIsDark = !currentlyDark;
    document.body.classList.toggle('dark-mode', nextIsDark);
    document.body.classList.toggle('light-mode', !nextIsDark);
    const nextVal = nextIsDark ? 'dark' : 'light';
    localStorage.setItem('theme', nextVal);
    localStorage.setItem('appTheme', nextVal);
    syncThemeUI();
  };

  syncThemeUI();
  initFixedHeaderOffset();

  new MutationObserver(() => syncThemeUI()).observe(document.body, {
    attributes: true,
    attributeFilter: ['class']
  });
  window.addEventListener('storage', (e) => {
    if (e.key === 'appTheme' || e.key === 'theme' || e.key === 'appPrimaryColor') {
      applySavedThemeAndPrimaryColor();
      syncThemeUI();
    }
  });

  $('themeToggleBtn')?.addEventListener('click', toggleTheme);
  $('modalThemeSwitchBtn')?.addEventListener('click', toggleTheme);
  $('bottomNavCheckinBtn')?.addEventListener('click', () => $('openCheckinModalBtn')?.click());

  const syncToggleTopBtnState = () => {
    const topBar = $('fixedTopControls');
    const toggleBtn = $('toggleTopControlsBtn');
    if (!topBar || !toggleBtn) return;

    const isInsideTopBar = topBar.contains(toggleBtn);
    if (isInsideTopBar) {
      let cur = toggleBtn;
      while (cur && cur !== topBar) {
        cur.classList.add('keep-when-collapsed');
        cur = cur.parentElement;
      }
    }

    const isCollapsed = topBar.classList.contains('collapsed') || topBar.classList.contains('collapsed-empty');
    if (!isInsideTopBar) {
      topBar.classList.toggle('collapsed-empty', isCollapsed);
    }

    setHtml('toggleTopControlsBtn', isCollapsed
      ? `<i class="fa-solid fa-chevron-down"></i> <span>แถบเมนู</span>`
      : `<i class="fa-solid fa-chevron-up"></i> <span>ซ่อนเมนู</span>`);
  };
  syncToggleTopBtnState();

  $('toggleTopControlsBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const topBar = $('fixedTopControls');
    const toggleBtn = $('toggleTopControlsBtn');
    if (!topBar) return;

    const currentlyCollapsed = topBar.classList.contains('collapsed') || topBar.classList.contains('collapsed-empty');
    const nextCollapsed = !currentlyCollapsed;
    const isInsideTopBar = toggleBtn ? topBar.contains(toggleBtn) : false;

    if (isInsideTopBar) {
      topBar.classList.toggle('collapsed', nextCollapsed);
      topBar.classList.remove('collapsed-empty');
    } else {
      topBar.classList.toggle('collapsed-empty', nextCollapsed);
      topBar.classList.toggle('collapsed', nextCollapsed);
    }

    syncToggleTopBtnState();
    window.__syncFixedHeaderOffset?.();
  });

  ['closeSettingsModalX', 'closeSettingsModalBtn'].forEach(id => $(id)?.addEventListener('click', () => setShow('settingsModal', 'none')));
  $('settingsModal')?.addEventListener('click', (e) => { if (e.target === $('settingsModal')) setShow('settingsModal', 'none'); });

  $('settingsBtn')?.addEventListener('click', (e) => {
    if (isImpersonationActive()) {
      e.preventDefault();
      e.stopImmediatePropagation();
      showSystemDialog({
        title: 'โหมดดูอย่างเดียว',
        message: `กำลังทดสอบสิทธิ์ในฐานะ: ${localStorage.getItem('inspectorName') || 'ผู้ใช้งาน'}\nไม่สามารถเปิดตั้งค่าบัญชีผู้อื่นได้`,
        type: 'lock'
      });
      return;
    }
    const localSettingsModal = $('settingsModal');
    const hasGlobalSettingsModal = Boolean($('globalSettingsModal') || $('settingsModalOverlay') || window.openSettingsModal);
    if (localSettingsModal && !hasGlobalSettingsModal) {
      syncThemeUI();
      setShow('settingsModal', 'flex');
    }
  }, true);
}

// --- Permissions & Location Helpers ---
const isImpersonationActive = () => localStorage.getItem('isImpersonating') === 'true' || Boolean(localStorage.getItem('impersonatedUserId'));
async function blockIfImpersonating(actionLabel = 'บันทึกหรือแก้ไขข้อมูล') {
  if (!isImpersonationActive()) return false;
  await showSystemDialog({ title: 'โหมดดูอย่างเดียว', message: `กำลังทดสอบสิทธิ์ในฐานะ: ${currentUserName || 'ผู้ใช้งาน'}\nไม่สามารถ${actionLabel}ในบัญชีนี้ได้`, type: 'lock' });
  return true;
}

const isAdminUser = () => currentUserRole === 'admin';
const isLoggedInAndApproved = () => localStorage.getItem('isInspectorLoggedIn') === 'true' && (isAdminUser() || isUserApprovedState === true);

function getMyManagedClassRooms() {
  if (!isLoggedInAndApproved()) return [];
  const clean = (currentUserName || '').trim();
  return internClassRooms.filter(cr => (Array.isArray(cr.advisorUids) && currentUserUid && cr.advisorUids.includes(currentUserUid)) || (Array.isArray(cr.advisorNames) && clean && cr.advisorNames.includes(clean)));
}

function isGlobalSupervisor() {
  if (isAdminUser()) return true;
  if (!isLoggedInAndApproved()) return false;
  return currentUserPermissions?.canManageInterns === true || (currentUserUid && authorizedUids.includes(currentUserUid)) || (currentUserName && authorizedNames.includes(currentUserName.trim()));
}

const hasSupervisorManageAccess = () => isGlobalSupervisor() || (isLoggedInAndApproved() && getMyManagedClassRooms().length > 0);
const canManageInterns = () => !isImpersonationActive() && hasSupervisorManageAccess();
const canViewSupervisorDashboard = () => isAdminUser() || (isLoggedInAndApproved() && (hasSupervisorManageAccess() || currentUserPermissions?.canViewInterns === true));

function getVisibleClassRoomNames() {
  if (isGlobalSupervisor() || currentUserPermissions?.canViewInterns === true) {
    const set = new Set();
    internClassRooms.forEach(cr => cr.name && set.add(cr.name.trim()));
    internProfiles.forEach(p => p.classRoom && set.add(p.classRoom.trim()));
    return [...set].sort((a, b) => a.localeCompare(b, 'th'));
  }
  return [...new Set(getMyManagedClassRooms().map(cr => (cr.name || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'));
}

function getEffectiveLocationConfig(locationId = '') {
  const found = locationId ? internLocations.find(l => l.id === locationId) : null;
  if (found) {
    return {
      id: found.id, name: found.name || 'สถานที่ฝึกงาน',
      startTime: found.startTime || checkinConfig.startTime || '08:30',
      endTime: found.endTime || checkinConfig.endTime || '16:30',
      requireGps: found.requireGps !== false,
      requireSelfie: typeof found.requireSelfie === 'boolean' ? found.requireSelfie : checkinConfig.requireSelfie === true,
      requireNote: typeof found.requireNote === 'boolean' ? found.requireNote : checkinConfig.requireNote === true,
      lat: found.lat ?? null, lng: found.lng ?? null, radiusMeters: Number(found.radiusMeters) || 300
    };
  }
  return {
    id: '', name: 'จุดเช็คอินหลัก (ส่วนกลาง)',
    startTime: checkinConfig.startTime || '08:30', endTime: checkinConfig.endTime || '16:30',
    requireGps: checkinConfig.requireGps !== false, requireSelfie: checkinConfig.requireSelfie === true,
    requireNote: checkinConfig.requireNote === true, lat: checkinConfig.lat ?? null, lng: checkinConfig.lng ?? null,
    radiusMeters: Number(checkinConfig.radiusMeters) || 300
  };
}

const hasValidCoords = (cfg) => cfg && cfg.lat !== null && cfg.lng !== null && cfg.lat !== '' && cfg.lng !== '' && !isNaN(Number(cfg.lat)) && !isNaN(Number(cfg.lng));

async function enforceServiceStep1Access() {
  if (isAdminUser() || isImpersonationActive() || !Array.isArray(currentAllowedServices) || !internServiceIds.length) return true;
  if (!internServiceIds.some(id => currentAllowedServices.includes(id))) {
    await showSystemDialog({ title: 'ไม่มีสิทธิ์เข้าใช้งานบริการ', message: 'บัญชีของคุณไม่ได้รับสิทธิ์ให้เข้าใช้งาน "ระบบเช็คอินนักศึกษาฝึกงาน"', type: 'warning' });
    window.location.href = window.location.pathname.includes('/pages/') ? '../index.html' : './index.html';
    return false;
  }
  return true;
}

// --- General Utilities ---
const escapeHtml = (str) => String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function getTodayDateKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function formatThaiDateKey(dateKey) {
  if (!dateKey) return '-';
  const parts = String(dateKey).split('-');
  if (parts.length !== 3) return dateKey;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return isNaN(d.getTime()) ? dateKey : d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatTimeFromMs(ms) {
  if (!ms) return '-';
  const d = new Date(ms);
  return isNaN(d.getTime()) ? '-' : d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
}

function showFirestoreAlert(msg) {
  if (!msg) { setShow('firestoreAlertBanner', 'none'); return; }
  setShow('firestoreAlertBanner', 'block');
  setHtml('firestoreAlertBanner', `<i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(msg)}`);
}

function calculateDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000, toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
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
          if (width > height) { height = Math.round((height * maxDim) / width); width = maxDim; }
          else { width = Math.round((width * maxDim) / height); height = maxDim; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

// --- Tabs & Maps ---
function switchMainTab(targetTabId) {
  activeMainTabId = targetTabId;
  document.querySelectorAll('#mainTabsBar .tab-btn').forEach(btn => btn.classList.toggle('active', btn.getAttribute('data-tab') === targetTabId));
  ['internRosterTab', 'todayStatusTab', 'myHistoryTab'].forEach(id => setShow(id, id === targetTabId ? 'flex' : 'none'));
  targetTabId === 'myHistoryTab' ? renderMyOwnHistoryPanel() : renderSupervisorBackoffice();
}

function createCustomPinIcon(type = 'target') {
  if (typeof window.L === 'undefined') return null;
  const isUser = type === 'user';
  return window.L.divIcon({
    className: 'custom-map-pin',
    html: `<div class="pin-teardrop-wrap ${isUser ? 'pin-user' : 'pin-target'}"><div class="pin-teardrop-head"><i class="fa-solid ${isUser ? 'fa-person-walking' : 'fa-building-flag'}"></i></div><div class="pin-center-dot"></div></div>`,
    iconSize: [42, 52], iconAnchor: [21, 48], popupAnchor: [0, -46]
  });
}

function renderCheckinGpsMap(forceRefit = false) {
  const mapEl = $('checkinGpsMap');
  if (!mapEl || typeof window.L === 'undefined') return;
  const targetCfg = getEffectiveLocationConfig(activeCheckinLocationId);
  const hasTarget = hasValidCoords(targetCfg);
  const targetLat = hasTarget ? Number(targetCfg.lat) : null, targetLng = hasTarget ? Number(targetCfg.lng) : null;
  const radius = Number(targetCfg.radiusMeters) || 300;
  const userLat = currentGpsCoords ? Number(currentGpsCoords.lat) : null, userLng = currentGpsCoords ? Number(currentGpsCoords.lng) : null;
  const accuracy = currentGpsCoords?.accuracy ? Number(currentGpsCoords.accuracy) : null;

  if (!checkinMapInstance) {
    checkinMapInstance = window.L.map(mapEl, { center: [userLat ?? targetLat ?? DEFAULT_MAP_CENTER.lat, userLng ?? targetLng ?? DEFAULT_MAP_CENTER.lng], zoom: 16 });
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(checkinMapInstance);
  }

  const boundsPoints = [];
  if (hasTarget) {
    const isWithin = currentGpsCoords?.distanceMeters != null ? currentGpsCoords.distanceMeters <= radius : true;
    const style = { radius, color: isWithin ? '#0d9488' : '#dc2626', fillColor: isWithin ? '#14b8a6' : '#ef4444', fillOpacity: 0.22, weight: 3 };
    if (!checkinTargetCircle) checkinTargetCircle = window.L.circle([targetLat, targetLng], style).addTo(checkinMapInstance);
    else { checkinTargetCircle.setLatLng([targetLat, targetLng]); checkinTargetCircle.setRadius(radius); checkinTargetCircle.setStyle(style); }
    if (!checkinTargetMarker) checkinTargetMarker = window.L.marker([targetLat, targetLng], { icon: createCustomPinIcon('target'), zIndexOffset: 500 }).addTo(checkinMapInstance);
    else checkinTargetMarker.setLatLng([targetLat, targetLng]);
    checkinTargetMarker.bindPopup(`<strong>${escapeHtml(targetCfg.name)}</strong><br>รัศมีที่อนุญาต: ${radius} เมตร`);
    boundsPoints.push([targetLat, targetLng]);
  } else {
    checkinTargetCircle?.remove(); checkinTargetCircle = null;
    checkinTargetMarker?.remove(); checkinTargetMarker = null;
  }

  if (userLat !== null && userLng !== null) {
    if (accuracy > 0) {
      if (!checkinUserAccuracyCircle) checkinUserAccuracyCircle = window.L.circle([userLat, userLng], { radius: Math.min(accuracy, 150), color: '#3182ce', fillColor: '#63b3ed', fillOpacity: 0.14, weight: 1, dashArray: '4, 4' }).addTo(checkinMapInstance);
      else { checkinUserAccuracyCircle.setLatLng([userLat, userLng]); checkinUserAccuracyCircle.setRadius(Math.min(accuracy, 150)); }
    }
    if (!checkinUserMarker) checkinUserMarker = window.L.marker([userLat, userLng], { icon: createCustomPinIcon('user'), zIndexOffset: 1000 }).addTo(checkinMapInstance);
    else checkinUserMarker.setLatLng([userLat, userLng]);
    checkinUserMarker.bindPopup(`<strong>ตำแหน่งปัจจุบันของคุณ (สด)</strong><br>${userLat.toFixed(5)}, ${userLng.toFixed(5)}`);
    boundsPoints.push([userLat, userLng]);
  } else {
    checkinUserMarker?.remove(); checkinUserMarker = null;
    checkinUserAccuracyCircle?.remove(); checkinUserAccuracyCircle = null;
  }

  if (forceRefit || !hasFittedCheckinBoundsOnce) {
    setTimeout(() => {
      if (!checkinMapInstance) return;
      checkinMapInstance.invalidateSize();
      if (boundsPoints.length >= 2) { checkinMapInstance.fitBounds(boundsPoints, { padding: [45, 45], maxZoom: 17 }); hasFittedCheckinBoundsOnce = true; }
      else if (checkinTargetCircle) checkinMapInstance.fitBounds(checkinTargetCircle.getBounds(), { padding: [24, 24], maxZoom: 17 });
      else if (boundsPoints.length === 1) checkinMapInstance.setView(boundsPoints[0], 16);
    }, 120);
  }
}

// --- ClassRoom & Location Modals ---
function renderSelectedClassRoomAdvisorsChips() {
  const chipsBox = $('selectedCrAdvisorsChips');
  if (!chipsBox) return;
  if (!editingClassRoomAdvisorUids.length) {
    chipsBox.innerHTML = `<span style="font-size: 0.78rem; color: var(--textarea-read);">ยังไม่ได้กำหนดครูที่ปรึกษาประจำห้องนี้</span>`;
    return;
  }
  chipsBox.innerHTML = editingClassRoomAdvisorUids.map((uid, idx) => `
    <span class="badge badge-info" style="padding: 4px 10px; font-size: 0.8rem;">
      <i class="fa-solid fa-user-tie"></i> ${escapeHtml(editingClassRoomAdvisorNames[idx] || uid)}
      <button type="button" data-remove-cr-advisor-idx="${idx}" aria-label="ลบครูที่ปรึกษา">&times;</button>
    </span>`).join('');
}

function populateClassRoomForm(cr = null) {
  editingClassRoomId = cr ? cr.id : null;
  setHtml('classRoomFormTitle', cr ? `<i class="fa-solid fa-pen"></i> แก้ไขห้องเรียน: ${escapeHtml(cr.name)}` : `<i class="fa-solid fa-plus-circle"></i> เพิ่มห้องเรียนใหม่`);
  setVal('crNameInput', cr?.name || '');
  setVal('crDepartmentInput', cr?.department || '');
  editingClassRoomAdvisorUids = Array.isArray(cr?.advisorUids) ? [...cr.advisorUids] : [];
  editingClassRoomAdvisorNames = Array.isArray(cr?.advisorNames) ? [...cr.advisorNames] : [];
  if (!cr && !isGlobalSupervisor() && currentUserUid && !editingClassRoomAdvisorUids.includes(currentUserUid)) {
    editingClassRoomAdvisorUids.push(currentUserUid);
    editingClassRoomAdvisorNames.push(currentUserName || currentUserUid);
  }
  const sel = $('crAdvisorSelect');
  if (sel) {
    const sorted = [...allSystemUsers].sort((a, b) => a.name.localeCompare(b.name, 'th'));
    sel.innerHTML = `<option value="">-- เลือกครูที่ปรึกษาจากรายชื่อในระบบ --</option>` + sorted.map(u => `<option value="${u.uid}" data-name="${escapeHtml(u.name)}">${escapeHtml(u.name)}${u.isAdmin ? ' [แอดมิน]' : ''}</option>`).join('');
    resetSelectSearch(sel);
  }
  renderSelectedClassRoomAdvisorsChips();
}

function renderClassRoomsListInModal() {
  const container = $('classRoomsListContainer');
  if (!container) return;
  const list = isGlobalSupervisor() ? internClassRooms : getMyManagedClassRooms();
  if (!list.length) {
    container.innerHTML = `<div style="text-align: center; padding: 14px; color: var(--textarea-read); font-size: 0.84rem;">ยังไม่มีรายการห้องเรียน กรอกรหัสห้องด้านล่าง (เช่น HIT-2/1) เพื่อสร้างห้องแรกครับ</div>`;
    return;
  }
  container.innerHTML = list.map(cr => {
    const advisorsText = cr.advisorNames?.length ? cr.advisorNames.join(', ') : 'ยังไม่ได้ระบุครูที่ปรึกษา';
    const studentCount = internProfiles.filter(p => (p.classRoom || '').trim() === (cr.name || '').trim()).length;
    return `
      <div class="modal-sub-box" style="padding: 10px 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;">
        <div>
          <div style="font-weight: 600; color: var(--header-text); font-size: 0.92rem; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <span class="badge badge-info" style="font-size: 0.82rem;"><i class="fa-solid fa-door-open"></i> ${escapeHtml(cr.name)}</span>
            ${cr.department ? `<span style="font-size: 0.82rem; color: var(--text-main);">${escapeHtml(cr.department)}</span>` : ''}
            <span style="font-size: 0.78rem; color: var(--primary-color);">(${studentCount} คน)</span>
          </div>
          <div style="font-size: 0.78rem; color: var(--textarea-read); margin-top: 4px;"><i class="fa-solid fa-user-tie"></i> ครูที่ปรึกษา: ${escapeHtml(advisorsText)}</div>
        </div>
        <div style="display: flex; gap: 6px;">
          <button type="button" class="btn btn-outline btn-sm" data-edit-cr-id="${cr.id}"><i class="fa-solid fa-pen"></i> แก้ไข</button>
          ${hasSupervisorManageAccess() ? `<button type="button" class="btn btn-outline btn-danger-outline btn-sm" data-del-cr-id="${cr.id}" title="ลบห้องเรียน"><i class="fa-solid fa-trash"></i></button>` : ''}
        </div>
      </div>`;
  }).join('');
}

async function openManageClassRoomsModal() {
  if (await blockIfImpersonating('จัดการห้องเรียน') || !canManageInterns()) return;
  await loadSystemUsersForPermissions();
  renderClassRoomsListInModal();
  populateClassRoomForm(null);
  setShow('manageClassRoomsModal', 'flex');
}

function syncLocationEditorMapFromInputs() {
  const latVal = parseFloat(getVal('locLatInput')), lngVal = parseFloat(getVal('locLngInput'));
  const radiusVal = parseInt(getVal('locRadiusInput', '300'), 10) || 300;
  setTxt('locRadiusBadge', `${radiusVal} เมตร`);
  const slider = $('locRadiusSlider');
  if (slider && Number(slider.value) !== radiusVal) slider.value = Math.min(2000, Math.max(20, radiusVal));
  if (!locationEditorMapInstance || isNaN(latVal) || isNaN(lngVal)) return;

  if (!locationEditorCircle) {
    locationEditorCircle = window.L.circle([latVal, lngVal], { radius: radiusVal, color: '#0d9488', fillColor: '#14b8a6', fillOpacity: 0.22, weight: 3 }).addTo(locationEditorMapInstance);
  } else { locationEditorCircle.setLatLng([latVal, lngVal]); locationEditorCircle.setRadius(radiusVal); }

  if (!locationEditorMarker) {
    locationEditorMarker = window.L.marker([latVal, lngVal], { draggable: true, icon: createCustomPinIcon('target'), zIndexOffset: 1000 }).addTo(locationEditorMapInstance);
    locationEditorMarker.on('drag', (ev) => {
      const pos = ev.target.getLatLng();
      setVal('locLatInput', pos.lat.toFixed(6)); setVal('locLngInput', pos.lng.toFixed(6));
      locationEditorCircle?.setLatLng(pos);
    });
    locationEditorMarker.on('dragend', (ev) => {
      const pos = ev.target.getLatLng();
      setVal('locLatInput', pos.lat.toFixed(6)); setVal('locLngInput', pos.lng.toFixed(6));
      syncLocationEditorMapFromInputs();
    });
  } else locationEditorMarker.setLatLng([latVal, lngVal]);
  locationEditorMapInstance.panTo([latVal, lngVal]);
}

function stopLocationEditorLiveTrack() {
  if (locEditorGpsWatchId !== null && navigator.geolocation) { navigator.geolocation.clearWatch(locEditorGpsWatchId); locEditorGpsWatchId = null; }
  const btn = $('locToggleLiveTrackBtn');
  if (btn) { btn.className = 'btn btn-info btn-sm'; btn.innerHTML = `<i class="fa-solid fa-satellite-dish"></i> ติดตามตำแหน่งสด: ปิด`; }
}

function toggleLocationEditorLiveTrack() {
  if (!navigator.geolocation) return;
  if (locEditorGpsWatchId !== null) { stopLocationEditorLiveTrack(); return; }
  const btn = $('locToggleLiveTrackBtn');
  if (btn) { btn.className = 'btn btn-success btn-sm'; btn.innerHTML = `<i class="fa-solid fa-satellite-dish fa-beat"></i> ติดตามตำแหน่งสด: เปิดอยู่`; }
  locEditorGpsWatchId = navigator.geolocation.watchPosition(
    (pos) => { setVal('locLatInput', pos.coords.latitude.toFixed(6)); setVal('locLngInput', pos.coords.longitude.toFixed(6)); syncLocationEditorMapFromInputs(); },
    () => stopLocationEditorLiveTrack(), { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
  );
}

function initLocationEditorMap() {
  const mapEl = $('locationEditorMap');
  if (!mapEl || typeof window.L === 'undefined') return;
  const latVal = parseFloat(getVal('locLatInput')), lngVal = parseFloat(getVal('locLngInput'));
  const hasInit = !isNaN(latVal) && !isNaN(lngVal);
  if (!locationEditorMapInstance) {
    locationEditorMapInstance = window.L.map(mapEl, { center: [hasInit ? latVal : DEFAULT_MAP_CENTER.lat, hasInit ? lngVal : DEFAULT_MAP_CENTER.lng], zoom: 16 });
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(locationEditorMapInstance);
    locationEditorMapInstance.on('click', (e) => {
      stopLocationEditorLiveTrack();
      setVal('locLatInput', e.latlng.lat.toFixed(6)); setVal('locLngInput', e.latlng.lng.toFixed(6));
      syncLocationEditorMapFromInputs();
    });
  }
  setTimeout(() => {
    if (!locationEditorMapInstance) return;
    locationEditorMapInstance.invalidateSize();
    if (hasInit) {
      syncLocationEditorMapFromInputs();
      if (locationEditorCircle) locationEditorMapInstance.fitBounds(locationEditorCircle.getBounds(), { padding: [24, 24], maxZoom: 17 });
    } else if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition((pos) => {
        if (!getVal('locLatInput')) { setVal('locLatInput', pos.coords.latitude.toFixed(6)); setVal('locLngInput', pos.coords.longitude.toFixed(6)); syncLocationEditorMapFromInputs(); }
      }, () => {}, { enableHighAccuracy: true, timeout: 6000 });
    }
  }, 150);
}

function populateLocationForm(loc = null) {
  stopLocationEditorLiveTrack();
  editingLocationId = loc ? loc.id : null;
  setHtml('locationFormModeTitle', loc ? `<i class="fa-solid fa-pen"></i> แก้ไขสถานที่ฝึกงาน: ${escapeHtml(loc.name)}` : `<i class="fa-solid fa-plus-circle"></i> เพิ่มสถานที่ฝึกงานใหม่`);
  setVal('locNameInput', loc?.name || '');
  setVal('locStartTimeInput', loc?.startTime || '08:30');
  setVal('locEndTimeInput', loc?.endTime || '16:30');
  if ($('locRequireGpsCheckbox')) $('locRequireGpsCheckbox').checked = loc ? loc.requireGps !== false : true;
  if ($('locRequireSelfieCheckbox')) $('locRequireSelfieCheckbox').checked = loc ? loc.requireSelfie === true : checkinConfig.requireSelfie === true;
  if ($('locRequireNoteCheckbox')) $('locRequireNoteCheckbox').checked = loc ? loc.requireNote === true : checkinConfig.requireNote === true;
  setVal('locLatInput', loc?.lat ?? '');
  setVal('locLngInput', loc?.lng ?? '');
  const rad = loc ? (Number(loc.radiusMeters) || 300) : 300;
  setVal('locRadiusInput', rad);
  setVal('locRadiusSlider', Math.min(2000, Math.max(20, rad)));
  setTxt('locRadiusBadge', `${rad} เมตร`);
  initLocationEditorMap();
}

function renderLocationsListInModal() {
  const container = $('locationsListContainer');
  if (!container) return;
  if (!internLocations.length) {
    container.innerHTML = `<div style="text-align: center; padding: 14px; color: var(--textarea-read); font-size: 0.84rem;">ยังไม่มีสถานที่ฝึกงาน กรอกข้อมูลด้านล่างเพื่อสร้างสถานที่แรกครับ</div>`;
    return;
  }
  container.innerHTML = internLocations.map(loc => {
    const coordText = hasValidCoords(loc) ? `พิกัด: ${Number(loc.lat).toFixed(4)}, ${Number(loc.lng).toFixed(4)} (รัศมี ${loc.radiusMeters || 300} ม.)` : 'ยังไม่ปักหมุด GPS';
    const badges = [loc.requireSelfie === true ? '<span class="badge badge-low">บังคับรูป</span>' : '', loc.requireNote === true ? '<span class="badge badge-low">บังคับบันทึกงาน</span>' : ''].filter(Boolean).join(' ');
    return `
      <div class="modal-sub-box" style="padding: 10px 12px; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap;">
        <div>
          <div style="font-weight: 600; color: var(--header-text); font-size: 0.9rem; display: flex; align-items: center; gap: 6px; flex-wrap: wrap;"><span>${escapeHtml(loc.name)}</span>${badges}</div>
          <div style="font-size: 0.76rem; color: var(--textarea-read); margin-top: 2px;">
            <i class="fa-solid fa-location-dot" style="color: #e53e3e;"></i> ${coordText} &nbsp;|&nbsp; <i class="fa-regular fa-clock"></i> เข้า ${escapeHtml(loc.startTime || '08:30')} - ออก ${escapeHtml(loc.endTime || '16:30')}
          </div>
        </div>
        <div style="display: flex; gap: 6px;">
          <button type="button" class="btn btn-outline btn-sm" data-edit-loc-id="${loc.id}"><i class="fa-solid fa-pen"></i> แก้ไข / ปักหมุด</button>
          ${hasSupervisorManageAccess() ? `<button type="button" class="btn btn-outline btn-danger-outline btn-sm" data-del-loc-id="${loc.id}" title="ลบสถานที่ฝึกงาน"><i class="fa-solid fa-trash"></i></button>` : ''}
        </div>
      </div>`;
  }).join('');
}

async function openManageLocationsModal() {
  if (await blockIfImpersonating('จัดการสถานที่ฝึกงาน') || !canManageInterns()) return;
  renderLocationsListInModal();
  populateLocationForm(null);
  setShow('manageLocationsModal', 'flex');
}

// --- Impersonation ---
function exitImpersonationAndReturnAdmin() {
  const backup = parseStoredJson('adminBackupSession', null);
  if (backup) {
    localStorage.setItem('inspectorName', backup.inspectorName || 'ผู้ดูแลระบบ');
    if (backup.username) localStorage.setItem('username', backup.username);
    localStorage.setItem('userRole', backup.userRole || 'admin');
    localStorage.setItem('isApproved', backup.isApproved !== undefined ? String(backup.isApproved) : 'true');
    localStorage.setItem('assignedRooms', backup.assignedRooms || '[]');
    localStorage.setItem('userPermissions', backup.userPermissions || '{}');
    backup.allowedServices ? localStorage.setItem('allowedServices', backup.allowedServices) : localStorage.removeItem('allowedServices');
    if (backup.currentUserId) localStorage.setItem('currentUserId', backup.currentUserId);
  } else {
    localStorage.setItem('userRole', 'admin');
    localStorage.setItem('isApproved', 'true');
  }
  localStorage.setItem('isInspectorLoggedIn', 'true');
  ['isImpersonating', 'impersonatedUserId', 'adminBackupSession'].forEach(k => localStorage.removeItem(k));
  window.location.href = backup?.adminReturnUrl || (window.location.pathname.includes('/pages/') ? './admin.html' : './pages/admin.html');
}

function renderImpersonationBanner() {
  const existing = $('impersonationBanner') || $('impersonationTopBanner');
  if (!isImpersonationActive()) {
    document.body.classList.remove('is-impersonating');
    existing?.remove();
    window.__syncFixedHeaderOffset?.();
    return;
  }
  document.body.classList.add('is-impersonating');
  const targetName = localStorage.getItem('inspectorName') || 'ผู้ใช้งาน';
  if (existing) {
    const span = existing.querySelector('.impersonation-target-name') || existing.querySelector('#impBannerUserName');
    if (span) span.textContent = targetName;
    window.__syncFixedHeaderOffset?.();
    return;
  }
  const banner = document.createElement('div');
  banner.id = 'impersonationBanner';
  banner.className = 'impersonation-banner no-print';
  banner.style.cssText = `position:sticky;top:0;z-index:9998;width:100%;background:linear-gradient(90deg,#6b21a8,#7e22ce,#9333ea);color:#fff;padding:8px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:0.9rem;box-shadow:0 2px 10px rgba(0,0,0,0.25);font-family:'Kanit',sans-serif;`;
  banner.innerHTML = `<div style="display:flex;align-items:center;gap:10px;min-width:0;"><i class="fa-solid fa-eye"></i><span>กำลังดูหน้าจอและทดสอบสิทธิ์ในฐานะ: <strong>${escapeHtml(targetName)}</strong> (โหมดดูอย่างเดียว)</span></div><button type="button" id="exitImpersonationBtn" style="background:#fff;color:#6b21a8;border:none;padding:6px 14px;border-radius:8px;font-weight:600;font-size:0.85rem;cursor:pointer;display:inline-flex;align-items:center;gap:6px;font-family:'Kanit',sans-serif;"><i class="fa-solid fa-rotate-left"></i> <span>กลับสู่โหมดแอดมิน</span></button>`;
  document.body.prepend(banner);
  banner.querySelector('#exitImpersonationBtn')?.addEventListener('click', () => window.PermGuard?.exitImpersonation ? window.PermGuard.exitImpersonation() : exitImpersonationAndReturnAdmin());
  window.__syncFixedHeaderOffset?.();
}

// --- Clock & User Profile Matching ---
function startLiveClock() {
  if (liveClockTimer) clearInterval(liveClockTimer);
  const tick = () => {
    const now = new Date();
    const t = now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setTxt('liveClockDisplay', t);
    setTxt('modalClockText', t);
    setTxt('liveDateDisplay', now.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
  };
  tick();
  liveClockTimer = setInterval(tick, 1000);
}

function getCurrentUserInternProfile() {
  if (currentUserUid) {
    const byUid = internProfiles.find(p => p.linkedUid === currentUserUid);
    if (byUid) return byUid;
  }
  if (currentUserName) {
    const clean = currentUserName.trim().toLowerCase(), cleanNorm = normalizePersonName(currentUserName);
    return internProfiles.find(p => (p.fullName || '').trim().toLowerCase() === clean || (p.linkedAccountName || '').trim().toLowerCase() === clean || (cleanNorm && normalizePersonName(p.fullName) === cleanNorm)) || null;
  }
  return null;
}

function filterOwnRecords(list, uidKey) {
  const myProfile = getCurrentUserInternProfile();
  return list.filter(item =>
    (currentUserUid && item[uidKey] === currentUserUid) ||
    (myProfile && item.internProfileId === myProfile.id) ||
    (currentUserName && normalizePersonName(item.internName) === normalizePersonName(currentUserName)) ||
    (myProfile && normalizePersonName(item.internName) === normalizePersonName(myProfile.fullName))
  );
}
const getMyCheckinLogs = () => filterOwnRecords(allCheckinLogs, 'internUid');
const getMyLeaveRequests = () => filterOwnRecords(allLeaveRequests, 'internUid');

// --- Auth & Role Switcher ---
async function updateRoleAndUI() {
  renderImpersonationBanner();
  const isImp = isImpersonationActive();
  const isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true' || isImp;
  const fullName = localStorage.getItem('inspectorName') || localStorage.getItem('username') || 'ผู้ตรวจสอบ';
  currentUserRole = isLoggedIn ? (localStorage.getItem('userRole') || 'guest') : 'guest';
  currentUserName = isLoggedIn ? fullName : '';
  isUserApprovedState = localStorage.getItem('isApproved') === 'true' || isAdminUser();
  currentUserPermissions = parseStoredJson('userPermissions', {});
  currentAllowedServices = parseStoredJson('allowedServices', null);

  if (isLoggedIn && !(await enforceServiceStep1Access())) return;

  const loginBtn = $('loginTriggerBtn');
  if (loginBtn) {
    loginBtn.classList.toggle('guest-mode', !isLoggedIn);
    loginBtn.classList.toggle('inspector-mode', isLoggedIn);
    loginBtn.innerHTML = isLoggedIn
      ? (isImp ? `<i class="fa-solid fa-eye"></i> <span id="userStatusText">${escapeHtml(fullName)} (โหมดดูอย่างเดียว)</span>` : `<i class="fa-solid fa-user-check"></i> <span id="userStatusText">${escapeHtml(fullName)} (ออกจากระบบ)</span>`)
      : `<i class="fa-solid fa-user-shield"></i> <span id="userStatusText">ผู้เยี่ยมชม (เข้าสู่ระบบ)</span>`;
  }

  const showSup = hasSupervisorManageAccess() || canViewSupervisorDashboard();
  const showManage = hasSupervisorManageAccess();
  const managedRooms = getMyManagedClassRooms();

  setShow('openStudentOffDaysModalBtn', showSup ? 'none' : 'inline-flex');
  ['openManageLeavesModalBtn', 'openManageHolidaysModalBtn', 'openRetroCheckinModalBtn', 'tabAddRetroLogBtn', 'openAddInternModalBtn', 'openManageClassRoomsModalBtn', 'openManageLocationsModalBtn'].forEach(id => setShow(id, showManage ? 'inline-flex' : 'none'));
  setShow('openCheckinConfigModalBtn', isGlobalSupervisor() && !isImp ? 'inline-flex' : 'none');
  setShow('openPermissionsModalBtn', isAdminUser() ? 'inline-flex' : 'none');
  setShow('exportAllCsvBtn', showSup ? 'inline-flex' : 'none');
  document.querySelectorAll('#mainTabsBar .supervisor-only-tab').forEach(btn => btn.style.display = showSup ? 'inline-flex' : 'none');

  updatePendingLeaveBadge();

  if (showSup) {
    const filterSel = $('filterClassRoomSelect');
    if (filterSel) {
      const rooms = getVisibleClassRoomNames();
      const prev = filterSel.value || selectedDashboardClassRoom;
      let html = (isGlobalSupervisor() || rooms.length > 1) ? `<option value="ALL">-- แสดงทุกห้องเรียนที่ดูแล (${rooms.length} ห้อง) --</option>` : '';
      html += rooms.map(r => `<option value="${escapeHtml(r)}">ห้อง ${escapeHtml(r)}</option>`).join('');
      filterSel.innerHTML = html;
      filterSel.value = (rooms.includes(prev) || (prev === 'ALL' && (isGlobalSupervisor() || rooms.length > 1))) ? prev : (rooms[0] || 'ALL');
      selectedDashboardClassRoom = filterSel.value;
      resetSelectSearch(filterSel);
    }
    setTxt('roleBadgeHeader', isImp ? 'โหมดดูอย่างเดียว (ทดสอบสิทธิ์)' : isAdminUser() ? 'ผู้ดูแลระบบ (Admin - ดูได้ทุกห้อง)' : isGlobalSupervisor() ? 'ผู้ดูแลระบบฝึกงาน (ดูได้ทุกห้อง)' : managedRooms.length ? `ครูที่ปรึกษาประจำห้อง (${managedRooms.map(r => r.name).join(', ')})` : 'พี่เลี้ยง / ผู้ดูแลนักศึกษาฝึกงาน');
    setShow('internHeroWrapper', 'none');
    setShow('supervisorTopFilterSection', 'flex');
    switchMainTab(['internRosterTab', 'todayStatusTab', 'myHistoryTab'].includes(activeMainTabId) ? activeMainTabId : 'internRosterTab');
  } else {
    const myProf = getCurrentUserInternProfile();
    const myLoc = myProf?.locationId ? internLocations.find(l => l.id === myProf.locationId) : null;
    setTxt('roleBadgeHeader', isLoggedIn ? (myProf?.classRoom ? `นักศึกษาฝึกงาน (${myProf.classRoom}${myLoc ? ` - ${myLoc.name}` : ''})` : 'นักศึกษาฝึกงาน') : 'ผู้เยี่ยมชม');
    setShow('internHeroWrapper', 'flex');
    setShow('supervisorTopFilterSection', 'none');
    renderInternHeroCard();
    switchMainTab('myHistoryTab');
  }
}

async function handleLogoutFromPage() {
  if (await blockIfImpersonating('ออกจากระบบ')) return;
  if (!(await showSystemDialog({ title: 'ยืนยันการออกจากระบบ', message: `คุณต้องการออกจากระบบ (${currentUserName || 'ผู้ใช้งาน'}) ใช่หรือไม่?`, type: 'warning', isConfirm: true, confirmText: 'ออกจากระบบ' }))) return;
  if (unsubscribeUserDoc) { unsubscribeUserDoc(); unsubscribeUserDoc = null; }
  try { await signOut(auth); } catch (_) {}
  localStorage.setItem('isInspectorLoggedIn', 'false');
  localStorage.setItem('userRole', 'guest');
  localStorage.setItem('isApproved', 'false');
  ['inspectorName', 'username', 'assignedRooms', 'userPermissions', 'allowedServices', 'isImpersonating', 'impersonatedUserId', 'adminBackupSession'].forEach(k => localStorage.removeItem(k));
  currentUserUid = '';
  activeMainTabId = 'internRosterTab';
  await updateRoleAndUI();
}

// --- Intern Hero & My History ---
function renderInternHeroCard() {
  const todayKey = getTodayDateKey();
  const todayLog = getMyCheckinLogs().find(l => l.dateKey === todayKey);
  const myProf = getCurrentUserInternProfile();
  const cfg = getEffectiveLocationConfig(myProf?.locationId || '');
  const todayLeave = findLeaveForPersonOnDate({ id: myProf?.id, uid: currentUserUid, name: myProf?.fullName || currentUserName }, todayKey, false);
  const todayHoliday = checkHolidayStatusForPerson(myProf, todayKey);
  const manualAbsent = isManuallyMarkedAbsent(myProf, todayKey);

  const heroLocTag = $('heroLocationBadgeText');
  if (heroLocTag) {
    if (myProf?.classRoom || cfg.id) {
      heroLocTag.textContent = [myProf?.classRoom ? `ห้อง ${myProf.classRoom}` : '', cfg.id ? cfg.name : ''].filter(Boolean).join(' • ');
    } else {
      heroLocTag.textContent = 'อาชีวศึกษาระบบทวิภาคี / ฝึกประสบการณ์วิชาชีพ';
    }
  }

  const banner = $('todayMyStatusBanner');
  if (!banner) return;

  if (todayLog) {
    const edited = todayLog.isEdited ? `<span class="badge badge-info"><i class="fa-solid fa-pen-to-square"></i> มีการแก้ไขเวลา</span>` : '';
    if (!todayLog.checkOutTimeMs) {
      const late = todayLog.isLate ? `<span class="badge badge-low"><i class="fa-solid fa-triangle-exclamation"></i> มาสาย</span>` : `<span class="badge badge-ok"><i class="fa-solid fa-check"></i> ตรงเวลา</span>`;
      banner.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;"><span>เช็คอินเข้างานวันนี้แล้วเวลา <strong>${formatTimeFromMs(todayLog.checkInTimeMs)}</strong></span>${late}${edited}</div>`;
      setShow('heroCheckInBtn', 'none'); setShow('heroCheckOutBtn', 'inline-flex');
    } else {
      banner.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap;"><span class="badge badge-ok"><i class="fa-solid fa-circle-check"></i> ลงเวลาครบถ้วนแล้ววันนี้</span>${edited}</div><div style="margin-top:4px;font-size:0.84rem;">เข้างาน <strong>${formatTimeFromMs(todayLog.checkInTimeMs)}</strong> — ออกงาน <strong>${formatTimeFromMs(todayLog.checkOutTimeMs)}</strong> (รวม <strong>${Number(todayLog.workedHours || 0).toFixed(2)} ชม.</strong>)</div>`;
      setShow('heroCheckInBtn', 'none'); setShow('heroCheckOutBtn', 'none');
    }
  } else if (todayLeave) {
    const app = isLeaveStatusApproved(todayLeave.status);
    banner.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;"><span class="badge" style="background:rgba(128,90,213,0.18);color:#a78bfa;border:1px solid rgba(128,90,213,0.4);"><i class="fa-solid fa-file-medical"></i> ${app ? `ลาฝึกงาน (${escapeHtml(todayLeave.leaveType)}) — อนุมัติแล้ว` : `ส่งคำขอลา (${escapeHtml(todayLeave.leaveType)}) — รออนุมัติ`}</span></div><div style="margin-top:4px;font-size:0.82rem;color:var(--textarea-read);">เหตุผล: ${escapeHtml(todayLeave.reason || '-')}</div>`;
    setShow('heroCheckInBtn', app ? 'none' : 'inline-flex'); setShow('heroCheckOutBtn', 'none');
  } else if (manualAbsent) {
    banner.innerHTML = `<span class="badge badge-out"><i class="fa-solid fa-user-xmark"></i> ขาดฝึกงานวันนี้ (ผู้ดูแลระบบบันทึกสถานะขาด)</span>`;
    setShow('heroCheckInBtn', 'inline-flex'); setShow('heroCheckOutBtn', 'none');
  } else if (todayHoliday) {
    banner.innerHTML = `<span class="badge badge-info"><i class="fa-solid fa-umbrella-beach"></i> วันนี้เป็น${escapeHtml(todayHoliday.title)}</span><div style="margin-top:4px;font-size:0.82rem;color:var(--textarea-read);">ไม่ต้องเช็คอินเข้างานในวันนี้ (หากมาฝึกงานพิเศษ สามารถกดเช็คอินได้ตามปกติ)</div>`;
    setShow('heroCheckInBtn', 'inline-flex'); setShow('heroCheckOutBtn', 'none');
  } else {
    const locLabel = cfg.id ? `สถานที่: <strong>${escapeHtml(cfg.name)}</strong> | ` : '';
    const radiusNote = hasValidCoords(cfg) ? ` | รัศมี <strong>${cfg.radiusMeters} ม.</strong>` : '';
    banner.innerHTML = isPastNoonDeadline(todayKey)
      ? `<span class="badge badge-out"><i class="fa-solid fa-user-xmark"></i> ขาดฝึกงานวันนี้ (ยังไม่เช็คอินหลัง 12:00 น.)</span><div style="margin-top:4px;font-size:0.82rem;color:var(--textarea-read);">${locLabel}หากวันนี้เป็นวันหยุดของคุณ สามารถกดปุ่ม <strong>"ตั้งวันหยุดฝึกงาน"</strong> หรือ <strong>"แจ้งลาฝึกงาน"</strong> ได้ครับ</div>`
      : `<i class="fa-regular fa-clock" style="color:var(--primary-color);"></i> ${locLabel}วันนี้ (<strong>${formatThaiDateKey(todayKey)}</strong>) ยังไม่ได้ลงเวลาเข้างาน (เข้างาน <strong>${escapeHtml(cfg.startTime)} น.</strong>${radiusNote})`;
    setShow('heroCheckInBtn', 'inline-flex'); setShow('heroCheckOutBtn', 'none');
  }
}

function renderMyOwnHistoryPanel() {
  const myLogs = getMyCheckinLogs(), myLeaves = getMyLeaveRequests(), myProf = getCurrentUserInternProfile();
  const approvedLeaveDays = myLeaves.filter(lv => isLeaveStatusApproved(lv.status)).reduce((sum, lv) => sum + (Number(lv.daysCount) || countInclusiveDays(lv.startDateKey, lv.endDateKey)), 0);
  const totalHours = myLogs.reduce((sum, l) => sum + (Number(l.workedHours) || 0), 0);

  setTxt('myStatDaysPresent', `${myLogs.length} วัน`);
  setTxt('myStatDaysLate', `${myLogs.filter(l => l.isLate === true).length} ครั้ง`);
  setTxt('myStatDaysLeave', `${approvedLeaveDays} วัน`);
  setTxt('myStatTotalHours', myProf?.targetHours ? `${totalHours.toFixed(1)} / ${myProf.targetHours} ชม.` : `${totalHours.toFixed(1)} ชม.`);
  setTxt('myWeeklyOffDaysSummaryText', `${formatWeeklyOffDaysText(getEffectiveWeeklyOffDays(myProf))}${myProf?.offDaysNote ? ` (${myProf.offDaysNote})` : ''}`);

  const nextHolidays = publicHolidays.filter(h => (h.dateKey || '') >= getTodayDateKey()).slice(0, 3);
  setHtml('upcomingPublicHolidaySummaryText', nextHolidays.length
    ? `<i class="fa-solid fa-calendar-days" style="color:#f59e0b;"></i> วันหยุดราชการถัดไป: ` + nextHolidays.map(h => `<strong>${formatThaiDateKey(h.dateKey)}</strong> (${escapeHtml(h.name)})`).join(' • ')
    : `วันหยุดราชการในระบบทั้งหมด: ${publicHolidays.length} วัน`);

  setHtml('myOwnLeaveRequestsContainer', myLeaves.length ? myLeaves.map(lv => renderSingleLeaveCard(lv, false, true)).join('') : `<div style="font-size:0.82rem;color:var(--textarea-read);padding:6px 0;">ยังไม่มีประวัติการแจ้งลาฝึกงาน</div>`);
  setShow('printMyOwnTimesheetBtn', myProf ? 'inline-flex' : 'none');

  const monthFilter = getVal('filterMyHistoryMonthInput').trim();
  const statusFilter = getVal('filterMyHistoryStatusSelect', 'ALL');
  const filtered = myLogs.filter(l => (!monthFilter || (l.dateKey || '').startsWith(monthFilter)) && (statusFilter !== 'ONTIME' || !l.isLate) && (statusFilter !== 'LATE' || l.isLate) && (statusFilter !== 'NO_OUT' || !l.checkOutTimeMs));

  setHtml('myOwnCheckinLogsContainer', !myLogs.length
    ? `<div style="text-align:center;padding:24px;color:var(--textarea-read);font-size:0.86rem;">ยังไม่มีประวัติการเช็คอินของบัญชีนี้</div>`
    : !filtered.length
      ? `<div style="text-align:center;padding:20px;color:var(--textarea-read);font-size:0.86rem;">ไม่พบประวัติการเช็คอินที่ตรงกับเงื่อนไขที่เลือก</div>`
      : filtered.map(log => renderSingleCheckinCard(log, false)).join(''));
}

// --- Supervisor Backoffice ---
function getScopedInternProfilesAndLogs() {
  const visibleRooms = new Set(getVisibleClassRoomNames());
  const globalAccess = isGlobalSupervisor() || currentUserPermissions?.canViewInterns === true;
  let scopedProfiles = globalAccess ? internProfiles : internProfiles.filter(p => (p.classRoom || '').trim() && visibleRooms.has((p.classRoom || '').trim()));
  if (selectedDashboardClassRoom && selectedDashboardClassRoom !== 'ALL') {
    scopedProfiles = scopedProfiles.filter(p => (p.classRoom || '').trim() === selectedDashboardClassRoom);
  }
  const profIds = new Set(scopedProfiles.map(p => p.id));
  const profUids = new Set(scopedProfiles.map(p => p.linkedUid).filter(Boolean));
  const profNames = new Set(scopedProfiles.map(p => (p.fullName || '').trim().toLowerCase()));
  const profNormNames = new Set(scopedProfiles.map(p => normalizePersonName(p.fullName)).filter(Boolean));

  const filterByScope = (item) => {
    if (selectedDashboardClassRoom && selectedDashboardClassRoom !== 'ALL' && (item.classRoom || '').trim() === selectedDashboardClassRoom) return true;
    if ((!selectedDashboardClassRoom || selectedDashboardClassRoom === 'ALL') && globalAccess) return true;
    return (item.internProfileId && profIds.has(item.internProfileId)) || (item.internUid && profUids.has(item.internUid)) || profNames.has((item.internName || '').trim().toLowerCase()) || profNormNames.has(normalizePersonName(item.internName));
  };
  return { scopedProfiles, scopedLogs: allCheckinLogs.filter(filterByScope), scopedLeaves: allLeaveRequests.filter(filterByScope) };
}

function updatePendingLeaveBadge() {
  if (!hasSupervisorManageAccess()) { setShow('pendingLeaveCountBadge', 'none'); return; }
  const count = getScopedInternProfilesAndLogs().scopedLeaves.filter(lv => isLeaveStatusPending(lv.status)).length;
  setTxt('pendingLeaveCountBadge', count);
  setShow('pendingLeaveCountBadge', count > 0 ? 'inline-block' : 'none');
}

function renderSupervisorBackoffice() {
  updatePendingLeaveBadge();
  const showManage = hasSupervisorManageAccess();
  const selectedDateKey = getVal('filterLogDateInput') || getTodayDateKey();
  const todayKey = getTodayDateKey();
  setTxt('selectedDateDisplayText', selectedDateKey === todayKey ? `วันนี้ (${formatThaiDateKey(selectedDateKey)})` : formatThaiDateKey(selectedDateKey));

  const pubHoliday = findPublicHolidayOnDate(selectedDateKey);
  setShow('selectedDateHolidayBannerBadge', pubHoliday ? 'inline-flex' : 'none');
  setHtml('selectedDateHolidayBannerBadge', pubHoliday ? `<span class="badge badge-low"><i class="fa-solid fa-umbrella-beach"></i> ${escapeHtml(pubHoliday.name)}</span>` : '');

  const { scopedProfiles, scopedLogs, scopedLeaves } = getScopedInternProfilesAndLogs();
  const dailyLogs = scopedLogs.filter(l => l.dateKey === selectedDateKey);
  let leaveCount = 0, holidayCount = 0, absentOrNotYetCount = 0, actualAbsentCount = 0;
  const countedLeaveIds = new Set();

  scopedProfiles.forEach(prof => {
    const hasLog = dailyLogs.some(l => l.internProfileId === prof.id || (prof.linkedUid && l.internUid === prof.linkedUid) || normalizePersonName(l.internName) === normalizePersonName(prof.fullName));
    if (hasLog) return;
    const approvedLeave = findLeaveForPersonOnDate(prof, selectedDateKey, true);
    if (approvedLeave) { leaveCount++; countedLeaveIds.add(approvedLeave.id); return; }
    if (isManuallyMarkedAbsent(prof, selectedDateKey)) { absentOrNotYetCount++; actualAbsentCount++; return; }
    if (checkHolidayStatusForPerson(prof, selectedDateKey)) { holidayCount++; return; }
    absentOrNotYetCount++;
    if (isPastNoonDeadline(selectedDateKey)) actualAbsentCount++;
  });

  scopedLeaves.forEach(lv => {
    if (!isLeaveStatusApproved(lv.status) || countedLeaveIds.has(lv.id)) return;
    const s = (lv.startDateKey || lv.startDate || '').trim(), e = (lv.endDateKey || lv.endDate || s).trim();
    if (s && selectedDateKey >= s && selectedDateKey <= e) { leaveCount++; countedLeaveIds.add(lv.id); }
  });

  setTxt('statTotalInterns', scopedProfiles.length);
  setTxt('statCheckedInToday', dailyLogs.length);
  setTxt('statLateToday', dailyLogs.filter(l => l.isLate === true).length);
  setTxt('statLeaveToday', leaveCount);
  setTxt('statHolidayToday', holidayCount);
  setTxt('statAbsentLabel', selectedDateKey < todayKey ? 'ขาดฝึกงาน' : actualAbsentCount > 0 ? 'ขาดฝึกงาน (หลัง 12:00 / ตั้งขาด)' : 'ยังไม่เช็คอิน');
  setTxt('statAbsentToday', (selectedDateKey < todayKey || actualAbsentCount > 0) ? actualAbsentCount : absentOrNotYetCount);

  const groupedContainer = $('internRosterGroupedContainer');
  if (groupedContainer) {
    const kw = getVal('searchRosterInput').trim().toLowerCase();
    const filteredRoster = scopedProfiles.filter(p => !kw || `${p.studentCode} ${p.fullName} ${p.classRoom} ${(p.locationId ? internLocations.find(l => l.id === p.locationId)?.name : '') || ''} ${p.department} ${p.supervisor}`.toLowerCase().includes(kw));
    if (!filteredRoster.length) {
      groupedContainer.innerHTML = `<div style="text-align:center;padding:28px;color:var(--textarea-read);">ไม่พบรายชื่อนักศึกษาฝึกงานในห้องที่เลือก</div>`;
    } else {
      const groupsMap = new Map();
      filteredRoster.forEach(p => { const rk = (p.classRoom || '').trim() || 'ยังไม่ระบุห้องเรียน'; if (!groupsMap.has(rk)) groupsMap.set(rk, []); groupsMap.get(rk).push(p); });
      groupedContainer.innerHTML = [...groupsMap.keys()].sort((a, b) => a.localeCompare(b, 'th')).map(roomName => {
        const students = groupsMap.get(roomName);
        const meta = internClassRooms.find(cr => (cr.name || '').trim() === roomName);
        const advisors = meta?.advisorNames?.length ? `ครูที่ปรึกษา: ${meta.advisorNames.join(', ')}` : '';
        const rowsHtml = students.map(prof => {
          const locObj = prof.locationId ? internLocations.find(l => l.id === prof.locationId) : null;
          const logsOf = allCheckinLogs.filter(l => l.internProfileId === prof.id || (prof.linkedUid && l.internUid === prof.linkedUid) || normalizePersonName(l.internName) === normalizePersonName(prof.fullName));
          const leavesOf = allLeaveRequests.filter(lv => isLeaveStatusApproved(lv.status) && (lv.internProfileId === prof.id || (prof.linkedUid && lv.internUid === prof.linkedUid) || normalizePersonName(lv.internName) === normalizePersonName(prof.fullName)));
          const approvedLeaveDays = leavesOf.reduce((s, lv) => s + (Number(lv.daysCount) || countInclusiveDays(lv.startDateKey, lv.endDateKey)), 0);
          const lateDays = logsOf.filter(l => l.isLate).length;
          const absentDays = calculateAccumulatedAbsentDays(prof);
          const workedHours = logsOf.reduce((s, l) => s + (Number(l.workedHours) || 0), 0);
          const targetHours = Number(prof.targetHours) || 320;
          const pct = Math.min(100, Math.round((workedHours / targetHours) * 100));

          const todayRec = logsOf.find(l => l.dateKey === todayKey);
          const todayLv = findLeaveForPersonOnDate(prof, todayKey, true);
          const todayHol = checkHolidayStatusForPerson(prof, todayKey);
          let todayHtml = '';
          if (todayRec) {
            todayHtml = `<span class="badge ${todayRec.isLate ? 'badge-low' : 'badge-ok'}"><i class="fa-solid fa-clock"></i> เข้า ${formatTimeFromMs(todayRec.checkInTimeMs)}${todayRec.isLate ? ' (สาย)' : ''} | ออก ${todayRec.checkOutTimeMs ? formatTimeFromMs(todayRec.checkOutTimeMs) : '-'}</span>`;
          } else if (todayLv) {
            todayHtml = `<span class="badge" style="background:rgba(128,90,213,0.18);color:#a78bfa;"><i class="fa-solid fa-file-medical"></i> ${escapeHtml(todayLv.leaveType)}</span>`;
          } else if (isManuallyMarkedAbsent(prof, todayKey)) {
            todayHtml = `<span class="badge badge-out"><i class="fa-solid fa-user-xmark"></i> ขาดฝึกงาน (แอดมินตั้ง)</span>`;
          } else if (todayHol) {
            todayHtml = `<span class="badge badge-info"><i class="fa-solid fa-umbrella-beach"></i> ${escapeHtml(todayHol.title)}</span>`;
          } else if (isPastNoonDeadline(todayKey)) {
            todayHtml = `<span class="badge badge-out"><i class="fa-solid fa-user-xmark"></i> ขาดฝึกงาน</span>`;
          } else {
            todayHtml = `<span class="badge badge-low"><i class="fa-regular fa-clock"></i> ยังไม่เช็คอิน</span>`;
          }

          return `
            <tr>
              <td><code style="background:var(--badge-bg);color:var(--badge-text);padding:3px 8px;border-radius:6px;font-weight:600;">${escapeHtml(prof.studentCode || '-')}</code></td>
              <td>
                <button type="button" data-view-intern-id="${prof.id}" style="background:none;border:none;padding:0;font-family:'Kanit',sans-serif;font-size:0.92rem;font-weight:600;color:var(--primary-color);cursor:pointer;text-align:left;text-decoration:underline;">${escapeHtml(prof.fullName)}</button>
                ${prof.linkedUid ? `<span class="badge badge-ok" style="font-size:0.7rem;margin-left:4px;"><i class="fa-solid fa-link"></i> ผูกบัญชีแล้ว</span>` : ''}
                ${locObj ? `<div style="font-size:0.76rem;color:var(--textarea-read);"><i class="fa-solid fa-location-dot" style="color:#ef4444;"></i> ${escapeHtml(locObj.name)}</div>` : ''}
                <div style="font-size:0.73rem;color:var(--primary-color);"><i class="fa-solid fa-calendar-week"></i> หยุด: ${escapeHtml(formatWeeklyOffDaysText(getEffectiveWeeklyOffDays(prof)))}</div>
              </td>
              <td><div>${escapeHtml(prof.department || '-')}</div>${prof.supervisor ? `<div style="font-size:0.75rem;color:var(--textarea-read);">พี่เลี้ยง/ครู: ${escapeHtml(prof.supervisor)}</div>` : ''}</td>
              <td style="text-align:center;font-weight:600;color:#22c55e;">${logsOf.length} วัน</td>
              <td style="text-align:center;font-weight:600;color:${lateDays > 0 ? '#f59e0b' : 'var(--textarea-read)'};">${lateDays} ครั้ง</td>
              <td style="text-align:center;font-weight:600;color:${approvedLeaveDays > 0 ? '#a78bfa' : 'var(--textarea-read)'};">${approvedLeaveDays} วัน</td>
              <td style="text-align:center;font-weight:600;color:${absentDays > 0 ? '#ef4444' : 'var(--textarea-read)'};">${absentDays} วัน</td>
              <td style="min-width:155px;">
                <div style="display:flex;justify-content:space-between;font-size:0.78rem;margin-bottom:4px;"><span><strong>${workedHours.toFixed(1)}</strong> / ${targetHours} ชม.</span><span style="color:var(--primary-color);font-weight:600;">${pct}%</span></div>
                <div class="progress-bar-wrap"><div class="progress-bar-fill" style="width:${pct}%;"></div></div>
              </td>
              <td>${todayHtml}</td>
              <td style="text-align:right;white-space:nowrap;">
                <button type="button" class="btn btn-outline btn-teal btn-sm" data-print-intern-id="${prof.id}" title="พิมพ์แบบบันทึกเวลา"><i class="fa-solid fa-print"></i> พิมพ์</button>
                <button type="button" class="btn btn-outline btn-sm" data-export-intern-csv-id="${prof.id}" title="ส่งออก CSV ประวัติรายบุคคล"><i class="fa-solid fa-file-csv"></i> CSV</button>
                ${showManage ? `<button type="button" class="btn btn-outline btn-sm" data-edit-intern-id="${prof.id}" title="แก้ไขข้อมูล"><i class="fa-solid fa-pen"></i></button> <button type="button" class="btn btn-outline btn-danger-outline btn-sm" data-del-intern-id="${prof.id}" title="ลบนักศึกษา"><i class="fa-solid fa-trash"></i></button>` : ''}
              </td>
            </tr>`;
        }).join('');

        return `
          <div class="room-group-box">
            <div class="room-group-header">
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                <span class="badge badge-info" style="font-size:0.85rem;padding:4px 12px;"><i class="fa-solid fa-door-open"></i> ห้อง ${escapeHtml(roomName)}</span>
                <span style="font-size:0.82rem;font-weight:600;color:var(--header-text);">จำนวน ${students.length} คน</span>
              </div>
              ${advisors ? `<div style="font-size:0.78rem;color:var(--textarea-read);"><i class="fa-solid fa-user-tie"></i> ${escapeHtml(advisors)}</div>` : ''}
            </div>
            <div style="overflow-x:auto;"><table class="data-table"><thead><tr><th>รหัสนักศึกษา</th><th>ชื่อ-สกุล / สถานที่ / วันหยุด</th><th>แผนก / ผู้ดูแล</th><th style="text-align:center;">มาฝึก</th><th style="text-align:center;">สาย</th><th style="text-align:center;">ลา</th><th style="text-align:center;">ขาด</th><th>ชั่วโมงสะสม</th><th>สถานะวันนี้</th><th style="text-align:right;">จัดการ</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>
          </div>`;
      }).join('');
    }
  }

  const dailyContainer = $('dailyCheckinListContainer');
  if (dailyContainer) {
    const kw = getVal('searchDailyLogsInput').trim().toLowerCase();
    const filteredDaily = dailyLogs.filter(l => !kw || `${l.internName} ${l.classRoom || ''} ${l.internCodeDept} ${l.locationName || ''} ${l.checkInNote} ${l.checkOutNote} ${l.editNote || ''}`.toLowerCase().includes(kw));
    const leaveCards = [], holidayCards = [], missingCards = [], displayedLeaveIds = new Set();

    scopedProfiles.forEach(prof => {
      const hasLog = dailyLogs.some(l => l.internProfileId === prof.id || (prof.linkedUid && l.internUid === prof.linkedUid) || normalizePersonName(l.internName) === normalizePersonName(prof.fullName));
      if (hasLog) return;
      const locObj = prof.locationId ? internLocations.find(l => l.id === prof.locationId) : null;
      if (kw && !`${prof.studentCode} ${prof.fullName} ${prof.classRoom || ''} ${locObj?.name || ''}`.toLowerCase().includes(kw)) return;

      const lvRec = findLeaveForPersonOnDate(prof, selectedDateKey, false);
      if (lvRec) { leaveCards.push(renderDailyLeavePersonCard(prof, lvRec, selectedDateKey, showManage)); displayedLeaveIds.add(lvRec.id); return; }
      if (isManuallyMarkedAbsent(prof, selectedDateKey)) { missingCards.push(renderMissingCheckinCard(prof, selectedDateKey, showManage)); return; }
      const hol = checkHolidayStatusForPerson(prof, selectedDateKey);
      if (hol) { holidayCards.push(renderDailyHolidayPersonCard(prof, hol, selectedDateKey, showManage)); return; }
      missingCards.push(renderMissingCheckinCard(prof, selectedDateKey, showManage));
    });

    scopedLeaves.forEach(lv => {
      if (displayedLeaveIds.has(lv.id) || isLeaveStatusRejected(lv.status)) return;
      const s = (lv.startDateKey || lv.startDate || '').trim(), e = (lv.endDateKey || lv.endDate || s).trim();
      if (!s || selectedDateKey < s || selectedDateKey > e) return;
      if (kw && !`${lv.internName || ''} ${lv.classRoom || ''} ${lv.leaveType || ''} ${lv.reason || ''}`.toLowerCase().includes(kw)) return;
      leaveCards.push(renderDailyLeavePersonCard({ id: lv.internProfileId || '', fullName: lv.internName || 'ไม่ระบุชื่อ', classRoom: lv.classRoom || '' }, lv, selectedDateKey, showManage));
      displayedLeaveIds.add(lv.id);
    });

    const combined = filteredDaily.map(l => renderSingleCheckinCard(l, showManage)).join('') + leaveCards.join('') + holidayCards.join('') + missingCards.join('');
    dailyContainer.innerHTML = combined || `<div style="text-align:center;padding:24px;color:var(--textarea-read);">ไม่พบข้อมูลการลงเวลาในวันที่และห้องเรียนที่เลือก</div>`;
  }
}

// --- Cards ---
function renderDailyHolidayPersonCard(prof, hol, dateKey, allowEdit = false) {
  const color = hol.kind === 'PUBLIC' ? '#f59e0b' : 'var(--primary-color, #319795)';
  return `
    <div class="modal-sub-box" style="padding:13px 14px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;border-left:4px solid ${color};">
      <div style="flex:1;min-width:240px;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong>${escapeHtml(prof.fullName)}</strong>
          ${prof.classRoom ? `<span class="badge badge-info"><i class="fa-solid fa-door-open"></i> ${escapeHtml(prof.classRoom)}</span>` : ''}
          <span class="badge ${hol.kind === 'PUBLIC' ? 'badge-low' : 'badge-info'}"><i class="fa-solid fa-umbrella-beach"></i> ${escapeHtml(hol.title)}</span>
        </div>
        <div style="font-size:0.81rem;color:var(--textarea-read);margin-top:4px;">วันที่ <strong>${formatThaiDateKey(dateKey)}</strong> — ${escapeHtml(hol.subType)}</div>
      </div>
      ${allowEdit && prof.id ? `<button type="button" class="btn btn-outline btn-teal btn-sm" data-edit-daily-prof-id="${prof.id}" data-edit-daily-date="${escapeHtml(dateKey)}"><i class="fa-solid fa-pen-to-square"></i> เปลี่ยนสถานะ / เวลา</button>` : ''}
    </div>`;
}

function renderDailyLeavePersonCard(prof, lv, dateKey, allowApprove) {
  const isApp = isLeaveStatusApproved(lv.status);
  return `
    <div class="modal-sub-box" style="padding:14px;display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;border-left:4px solid #a855f7;">
      <div style="flex:1;min-width:240px;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong>${escapeHtml(prof.fullName)}</strong>
          ${prof.classRoom ? `<span class="badge badge-info"><i class="fa-solid fa-door-open"></i> ${escapeHtml(prof.classRoom)}</span>` : ''}
          <span class="badge ${isApp ? '' : 'badge-low'}" style="${isApp ? 'background:rgba(168,85,247,0.18);color:#c4b5fd;border:1px solid rgba(168,85,247,0.4);' : ''}">${escapeHtml(lv.leaveType)} (${isApp ? 'อนุมัติแล้ว' : 'รออนุมัติ'})</span>
        </div>
        <div style="font-size:0.82rem;margin-top:4px;">ช่วงวันที่ลา: <strong>${formatThaiDateKey(lv.startDateKey)}</strong> ถึง <strong>${formatThaiDateKey(lv.endDateKey)}</strong> (${lv.daysCount || countInclusiveDays(lv.startDateKey, lv.endDateKey)} วัน)</div>
        <div style="font-size:0.82rem;color:var(--textarea-read);">เหตุผล: ${escapeHtml(lv.reason || '-')}</div>
      </div>
      ${allowApprove ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${isLeaveStatusPending(lv.status) ? `<button type="button" class="btn btn-success btn-sm" data-approve-leave-id="${lv.id}">อนุมัติลา</button><button type="button" class="btn btn-outline btn-danger-outline btn-sm" data-reject-leave-id="${lv.id}">ไม่อนุมัติ</button>` : ''}
        ${prof.id ? `<button type="button" class="btn btn-outline btn-teal btn-sm" data-edit-daily-prof-id="${prof.id}" data-edit-daily-date="${escapeHtml(dateKey)}">เปลี่ยนสถานะ / เวลา</button>` : ''}
        <button type="button" class="btn btn-outline btn-danger-outline btn-sm" data-del-leave-id="${lv.id}" title="ลบรายการลา"><i class="fa-solid fa-trash"></i></button>
      </div>` : ''}
    </div>`;
}

function renderMissingCheckinCard(prof, dateKey, allowEdit = false) {
  const isManual = isManuallyMarkedAbsent(prof, dateKey);
  const isAbsent = isManual || isPastNoonDeadline(dateKey);
  const locObj = prof.locationId ? internLocations.find(l => l.id === prof.locationId) : null;
  return `
    <div class="modal-sub-box" style="padding:14px;display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;border-left:4px solid ${isAbsent ? '#ef4444' : '#f59e0b'};">
      <div style="flex:1;min-width:240px;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong>${escapeHtml(prof.fullName)}</strong>
          ${prof.classRoom ? `<span class="badge badge-info">${escapeHtml(prof.classRoom)}</span>` : ''}
          ${locObj?.name ? `<span class="badge badge-ok">${escapeHtml(locObj.name)}</span>` : ''}
          <span class="badge ${isAbsent ? 'badge-out' : 'badge-low'}">${isAbsent ? `ขาดฝึกงาน${isManual ? ' (แอดมินตั้ง)' : ''}` : 'ยังไม่เช็คอิน'}</span>
        </div>
        <div style="font-size:0.82rem;color:var(--textarea-read);margin-top:4px;">วันที่ <strong>${formatThaiDateKey(dateKey)}</strong> — ${isManual ? 'ผู้ดูแลระบบกำหนดสถานะเป็นขาดฝึกงาน' : isAbsent ? 'ไม่มีข้อมูลการเช็คอินหรือการลาหลัง 12:00 น.' : 'รอการเช็คอินเข้างาน'}</div>
      </div>
      ${allowEdit ? `<button type="button" class="btn btn-outline btn-teal btn-sm" data-edit-daily-prof-id="${prof.id}" data-edit-daily-date="${escapeHtml(dateKey)}"><i class="fa-solid fa-pen-to-square"></i> เปลี่ยนสถานะ (มา / ลา / ขาด)</button>` : ''}
    </div>`;
}

function renderSingleCheckinCard(log, allowEdit) {
  const gpsInfo = log.gpsCoords ? `<span style="font-size:0.76rem;color:var(--textarea-read);"><i class="fa-solid fa-location-dot" style="color:#ef4444;"></i> ${Number(log.gpsCoords.lat).toFixed(5)}, ${Number(log.gpsCoords.lng).toFixed(5)} ${log.gpsCoords.distanceMeters != null ? `(ห่าง ${log.gpsCoords.distanceMeters} ม.)` : ''} <a href="https://www.google.com/maps?q=${Number(log.gpsCoords.lat)},${Number(log.gpsCoords.lng)}" target="_blank" rel="noopener noreferrer" style="color:var(--primary-color);text-decoration:underline;">ดูแผนที่</a></span>` : '';
  return `
    <div class="modal-sub-box" style="padding:14px;display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
      <div style="display:flex;gap:12px;align-items:flex-start;flex:1;min-width:240px;">
        ${log.selfieDataUrl ? `<img src="${log.selfieDataUrl}" alt="ภาพยืนยัน" style="width:58px;height:58px;object-fit:cover;border-radius:10px;border:1px solid var(--modal-border);flex-shrink:0;" />` : ''}
        <div style="display:flex;flex-direction:column;gap:4px;flex:1;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong>${escapeHtml(log.internName)}</strong>
            ${log.classRoom ? `<span class="badge badge-info">${escapeHtml(log.classRoom)}</span>` : ''}
            ${log.locationName ? `<span class="badge badge-ok">${escapeHtml(log.locationName)}</span>` : ''}
            <span class="badge ${log.isLate ? 'badge-low' : 'badge-ok'}">${log.isLate ? 'มาสาย' : 'เข้างานตรงเวลา'}</span>
            <span class="badge ${log.checkOutTimeMs ? 'badge-info' : 'badge-low'}">${log.checkOutTimeMs ? `ออกงาน ${formatTimeFromMs(log.checkOutTimeMs)} (${Number(log.workedHours || 0).toFixed(2)} ชม.)` : 'ยังไม่ลงเวลาออก'}</span>
            ${log.isRetroactive ? `<span class="badge badge-low">ลงเวลาย้อนหลัง</span>` : ''}
            ${log.isEdited ? `<span class="badge badge-info">มีการแก้ไขเวลา</span>` : ''}
          </div>
          <div style="font-size:0.83rem;">วันที่ <strong>${formatThaiDateKey(log.dateKey)}</strong> | เวลาเข้า: <strong>${formatTimeFromMs(log.checkInTimeMs)}</strong></div>
          ${log.checkInNote ? `<div style="font-size:0.82rem;color:var(--textarea-read);">เข้างาน: ${escapeHtml(log.checkInNote)}</div>` : ''}
          ${log.checkOutNote ? `<div style="font-size:0.82rem;color:var(--textarea-read);">สรุปงานออก: ${escapeHtml(log.checkOutNote)}</div>` : ''}
          ${log.isRetroactive ? `<div style="font-size:0.8rem;color:#f59e0b;">บันทึกย้อนหลังโดย <strong>${escapeHtml(log.retroCreatedBy || 'ผู้ดูแลระบบ')}</strong> ${log.retroNote ? `(${escapeHtml(log.retroNote)})` : ''}</div>` : ''}
          ${log.isEdited ? `<div style="font-size:0.8rem;color:#a855f7;">แก้ไขเวลาโดย <strong>${escapeHtml(log.editedBy || 'ผู้ดูแลระบบ')}</strong> ${log.editNote ? `(${escapeHtml(log.editNote)})` : ''}</div>` : ''}
          ${gpsInfo}
        </div>
      </div>
      ${allowEdit ? `<div style="display:flex;gap:6px;"><button type="button" class="btn btn-outline btn-teal btn-sm" data-edit-log-id="${log.id}"><i class="fa-solid fa-pen-to-square"></i> แก้ไข</button><button type="button" class="btn btn-outline btn-danger-outline btn-sm" data-del-log-id="${log.id}" title="ลบรายการลงเวลา"><i class="fa-solid fa-trash"></i></button></div>` : ''}
    </div>`;
}

function renderSingleLeaveCard(lv, allowApprove = false, allowSelfCancel = false) {
  const statusBadge = isLeaveStatusApproved(lv.status) ? `<span class="badge badge-ok">อนุมัติแล้ว</span>` : isLeaveStatusRejected(lv.status) ? `<span class="badge badge-out">ไม่อนุมัติ</span>` : `<span class="badge badge-low">รออนุมัติ</span>`;
  const days = lv.daysCount || countInclusiveDays(lv.startDateKey, lv.endDateKey);
  return `
    <div class="modal-sub-box" style="padding:12px 14px;display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;border-left:4px solid #a855f7;">
      <div style="display:flex;gap:12px;align-items:flex-start;flex:1;min-width:240px;">
        ${lv.attachmentDataUrl ? `<img src="${lv.attachmentDataUrl}" alt="หลักฐาน" style="width:58px;height:58px;object-fit:cover;border-radius:10px;border:1px solid var(--modal-border);flex-shrink:0;" />` : ''}
        <div style="flex:1;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong>${escapeHtml(lv.internName)}</strong>
            ${lv.classRoom ? `<span class="badge badge-info">${escapeHtml(lv.classRoom)}</span>` : ''}
            <span class="badge" style="background:rgba(168,85,247,0.16);color:#c4b5fd;border:1px solid rgba(168,85,247,0.35);">${escapeHtml(lv.leaveType)}</span>
            ${statusBadge}
          </div>
          <div style="font-size:0.82rem;margin-top:4px;">วันที่ <strong>${formatThaiDateKey(lv.startDateKey)}</strong> ถึง <strong>${formatThaiDateKey(lv.endDateKey)}</strong> (<strong>${days} วัน</strong>)</div>
          <div style="font-size:0.82rem;color:var(--textarea-read);">เหตุผล: ${escapeHtml(lv.reason || '-')}</div>
          ${lv.reviewedBy ? `<div style="font-size:0.78rem;color:var(--textarea-read);">พิจารณาโดย <strong>${escapeHtml(lv.reviewedBy)}</strong> ${lv.reviewNote ? `— ${escapeHtml(lv.reviewNote)}` : ''}</div>` : ''}
        </div>
      </div>
      ${allowApprove ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${isLeaveStatusPending(lv.status) ? `<button type="button" class="btn btn-success btn-sm" data-approve-leave-id="${lv.id}">อนุมัติ</button><button type="button" class="btn btn-outline btn-danger-outline btn-sm" data-reject-leave-id="${lv.id}">ไม่อนุมัติ</button>` : ''}
        <button type="button" class="btn btn-outline btn-danger-outline btn-sm" data-del-leave-id="${lv.id}" title="ลบรายการลา"><i class="fa-solid fa-trash"></i></button>
      </div>` : (allowSelfCancel && isLeaveStatusPending(lv.status) ? `<button type="button" class="btn btn-outline btn-danger-outline btn-sm" data-cancel-own-leave-id="${lv.id}">ยกเลิกคำขอ</button>` : '')}
    </div>`;
}

// --- Off-Days, Holidays & Leave Requests ---
async function openStudentOffDaysModal() {
  if (await blockIfImpersonating('ตั้งค่าวันหยุดฝึกงาน')) return;
  if (localStorage.getItem('isInspectorLoggedIn') !== 'true') {
    await showSystemDialog({ title: 'กรุณาเข้าสู่ระบบ', message: 'กรุณาเข้าสู่ระบบก่อนตั้งค่าวันหยุดฝึกงานประจำสัปดาห์ครับ', type: 'warning' });
    return;
  }
  const myProf = getCurrentUserInternProfile(), off = getEffectiveWeeklyOffDays(myProf);
  document.querySelectorAll('#studentOffDaysCheckboxes input[type="checkbox"]').forEach(cb => cb.checked = off.includes(Number(cb.value)));
  setVal('studentOffDaysNoteInput', myProf?.offDaysNote || '');
  setShow('studentOffDaysModal', 'flex');
}

async function saveStudentOffDays() {
  if (await blockIfImpersonating('บันทึกวันหยุดฝึกงาน')) return;
  const selectedDays = [...document.querySelectorAll('#studentOffDaysCheckboxes input[type="checkbox"]:checked')].map(cb => Number(cb.value)).sort((a, b) => a - b);
  const offDaysNote = getVal('studentOffDaysNoteInput').trim();
  const btn = $('saveStudentOffDaysBtn'); if (btn) btn.disabled = true;
  try {
    localStorage.setItem(`intern_off_days_${currentUserUid || 'guest'}`, JSON.stringify(selectedDays));
    const myProf = getCurrentUserInternProfile();
    if (myProf) {
      await updateDoc(doc(db, 'intern_profiles', myProf.id), { weeklyOffDays: selectedDays, offDaysNote, updatedAt: serverTimestamp() });
    } else if (currentUserUid || currentUserName) {
      await addDoc(collection(db, 'intern_profiles'), { classRoom: '', studentCode: '', fullName: currentUserName || 'นักศึกษาฝึกงาน', department: '', supervisor: '', targetHours: 320, linkedUid: currentUserUid || '', linkedAccountName: currentUserName || '', locationId: '', weeklyOffDays: selectedDays, offDaysNote, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }
    setShow('studentOffDaysModal', 'none');
    renderInternHeroCard(); renderMyOwnHistoryPanel();
    await showSystemDialog({ title: 'บันทึกวันหยุดฝึกงานสำเร็จ', message: `ตั้งค่าวันหยุดประจำสัปดาห์เป็น: ${formatWeeklyOffDaysText(selectedDays)} เรียบร้อยแล้ว`, type: 'success' });
  } catch (err) {
    await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' });
  } finally { if (btn) btn.disabled = false; }
}

function renderPublicHolidaysList() {
  setTxt('publicHolidaysCountBadge', publicHolidays.length);
  const container = $('publicHolidaysListContainer');
  if (!container) return;
  const kw = getVal('searchPublicHolidaysInput').trim().toLowerCase();
  const filtered = publicHolidays.filter(h => !kw || `${h.dateKey} ${h.name} ${h.type}`.toLowerCase().includes(kw));
  if (!filtered.length) {
    container.innerHTML = `<div style="text-align:center;padding:20px;color:var(--textarea-read);font-size:0.84rem;">ยังไม่มีวันหยุดราชการในระบบ</div>`;
    return;
  }
  const canEdit = hasSupervisorManageAccess();
  container.innerHTML = filtered.map(h => {
    const dow = getDayOfWeekFromDateKey(h.dateKey);
    return `
      <div class="modal-sub-box" style="padding:9px 12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <div>
          <div style="font-weight:600;font-size:0.88rem;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="color:#f59e0b;">${formatThaiDateKey(h.dateKey)}${dow >= 0 ? ` (${THAI_DAY_NAMES[dow]})` : ''}</span>
            <span>${escapeHtml(h.name)}</span>
          </div>
          <div style="font-size:0.75rem;color:var(--textarea-read);">${escapeHtml(h.type || 'วันหยุดราชการ')}</div>
        </div>
        ${canEdit ? `<button type="button" class="btn btn-outline btn-danger-outline btn-sm" data-del-holiday-id="${h.id}" title="ลบวันหยุด"><i class="fa-solid fa-trash"></i></button>` : ''}
      </div>`;
  }).join('');
}

async function openManageHolidaysModal() {
  if (await blockIfImpersonating('จัดการวันหยุดราชการ') || !canManageInterns()) return;
  const yearSel = $('importHolidayYearSelect'), curY = String(new Date().getFullYear());
  if (yearSel && [...yearSel.options].some(o => o.value === curY)) yearSel.value = curY;
  resetSelectSearch(yearSel);
  setVal('newHolidayDateInput', getTodayDateKey());
  setVal('newHolidayNameInput', '');
  renderPublicHolidaysList();
  setShow('manageHolidaysModal', 'flex');
}

async function syncThaiHolidaysFromCalendar() {
  if (await blockIfImpersonating('ดึงวันหยุดจากปฏิทิน') || !canManageInterns()) return;
  const yearVal = parseInt(getVal('importHolidayYearSelect', String(new Date().getFullYear())), 10);
  const btn = $('syncThaiCalendarHolidaysBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> กำลังดึง...`; }
  try {
    const list = await fetchThaiHolidaysFromCalendarApiOrBuiltin(yearVal);
    if (!list.length) throw new Error(`ไม่พบข้อมูลวันหยุดราชการปี ${yearVal}`);
    const existing = new Set(publicHolidays.map(h => h.dateKey));
    let added = 0;
    for (const item of list) {
      if (!item.dateKey || existing.has(item.dateKey)) continue;
      await setDoc(doc(db, 'intern_public_holidays', item.dateKey), { dateKey: item.dateKey, name: item.name, type: item.type || 'วันหยุดราชการ', source: 'CALENDAR_SYNC', createdBy: currentUserName || 'ผู้ดูแลระบบ', createdAt: serverTimestamp() });
      existing.add(item.dateKey); added++;
    }
    await showSystemDialog({ title: 'ดึงวันหยุดสำเร็จ', message: added > 0 ? `นำเข้าวันหยุดปี ค.ศ. ${yearVal} เพิ่ม ${added} วันเรียบร้อยแล้ว` : `วันหยุดปี ค.ศ. ${yearVal} มีครบถ้วนแล้วครับ`, type: 'success' });
  } catch (err) {
    await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' });
  } finally { if (btn) { btn.disabled = false; btn.innerHTML = `<i class="fa-solid fa-rotate"></i> ดึงจากปฏิทิน`; } }
}

async function addCustomPublicHoliday() {
  if (await blockIfImpersonating('เพิ่มวันหยุดราชการ') || !canManageInterns()) return;
  const dateKey = getVal('newHolidayDateInput').trim(), type = getVal('newHolidayTypeSelect', 'วันหยุดราชการ').trim(), name = getVal('newHolidayNameInput').trim();
  if (!dateKey || !name) { await showSystemDialog({ title: 'ข้อมูลไม่ครบถ้วน', message: 'กรุณาระบุวันที่หยุดและชื่อวันหยุดให้ครบถ้วนครับ', type: 'warning' }); return; }
  try {
    await setDoc(doc(db, 'intern_public_holidays', dateKey), { dateKey, name, type, source: 'MANUAL', createdBy: currentUserName || 'ผู้ดูแลระบบ', updatedAt: serverTimestamp() }, { merge: true });
    setVal('newHolidayNameInput', '');
    await showSystemDialog({ title: 'เพิ่มวันหยุดสำเร็จ', message: `บันทึก "${name}" เรียบร้อยแล้ว`, type: 'success' });
  } catch (err) { await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' }); }
}

async function openRequestLeaveModal() {
  if (await blockIfImpersonating('ส่งคำขอลาฝึกงาน')) return;
  if (localStorage.getItem('isInspectorLoggedIn') !== 'true') {
    await showSystemDialog({ title: 'กรุณาเข้าสู่ระบบ', message: 'กรุณาเข้าสู่ระบบก่อนส่งคำขอลาฝึกงานครับ', type: 'warning' });
    return;
  }
  const myProfile = getCurrentUserInternProfile(), todayKey = getTodayDateKey();
  setVal('leaveInternNameInput', myProfile?.fullName || currentUserName || '');
  setVal('leaveTypeSelect', 'ลาป่วย'); resetSelectSearch($('leaveTypeSelect'));
  setVal('leaveStartDateInput', todayKey); setVal('leaveEndDateInput', todayKey); setVal('leaveReasonInput', '');
  pendingLeaveAttachmentDataUrl = '';
  setShow('leaveAttachmentPreviewBox', 'none'); setShow('clearLeaveAttachmentBtn', 'none');
  setShow('requestLeaveModal', 'flex');
}

async function submitLeaveRequest() {
  if (await blockIfImpersonating('ส่งคำขอลาฝึกงาน')) return;
  const internName = getVal('leaveInternNameInput').trim(), leaveType = getVal('leaveTypeSelect', 'ลาป่วย').trim();
  const startDateKey = getVal('leaveStartDateInput').trim(), endDateKey = getVal('leaveEndDateInput').trim(), reason = getVal('leaveReasonInput').trim();
  if (!internName || !startDateKey || !endDateKey || !reason) { await showSystemDialog({ title: 'ข้อมูลไม่ครบถ้วน', message: 'กรุณาระบุชื่อ-สกุล, วันที่ลา และเหตุผลการลาให้ครบถ้วนครับ', type: 'warning' }); return; }
  if (endDateKey < startDateKey) { await showSystemDialog({ title: 'ช่วงวันที่ไม่ถูกต้อง', message: 'วันที่สิ้นสุดต้องมากกว่าหรือเท่ากับวันที่เริ่มต้นครับ', type: 'warning' }); return; }

  const myProfile = getCurrentUserInternProfile(), btn = $('submitLeaveRequestBtn');
  if (btn) btn.disabled = true;
  try {
    await addDoc(collection(db, 'intern_leave_requests'), {
      internProfileId: myProfile?.id || '', internUid: currentUserUid || '', internName, classRoom: myProfile?.classRoom || '',
      leaveType, startDateKey, endDateKey, daysCount: countInclusiveDays(startDateKey, endDateKey), reason,
      attachmentDataUrl: pendingLeaveAttachmentDataUrl || '', status: 'PENDING', reviewedBy: '', reviewNote: '', createdAt: serverTimestamp()
    });
    setShow('requestLeaveModal', 'none');
    await showSystemDialog({ title: 'ส่งคำขอลาฝึกงานสำเร็จ', message: `ส่งคำขอ "${leaveType}" เรียบร้อยแล้ว กรุณารอการอนุมัติครับ`, type: 'success' });
  } catch (err) { await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' }); }
  finally { if (btn) btn.disabled = false; }
}

function renderManageLeavesList() {
  const container = $('manageLeavesListContainer');
  if (!container) return;
  const f = getVal('filterManageLeaveStatusSelect', 'PENDING');
  const filtered = getScopedInternProfilesAndLogs().scopedLeaves.filter(lv => f === 'ALL' || (f === 'PENDING' && isLeaveStatusPending(lv.status)) || (f === 'APPROVED' && isLeaveStatusApproved(lv.status)) || (f === 'REJECTED' && isLeaveStatusRejected(lv.status)));
  container.innerHTML = filtered.length ? filtered.map(lv => renderSingleLeaveCard(lv, hasSupervisorManageAccess(), false)).join('') : `<div style="text-align:center;padding:24px;color:var(--textarea-read);">ไม่พบรายการแจ้งลาตามเงื่อนไข</div>`;
}

async function openManageLeavesModal() {
  if (await blockIfImpersonating('จัดการคำขอลาฝึกงาน') || !canManageInterns()) return;
  resetSelectSearch($('filterManageLeaveStatusSelect'));
  renderManageLeavesList();
  setShow('manageLeavesModal', 'flex');
}

async function handleReviewLeaveRequest(leaveId, decision) {
  if (await blockIfImpersonating('พิจารณาอนุมัติการลา') || !canManageInterns()) return;
  const lv = allLeaveRequests.find(item => item.id === leaveId);
  if (!lv) return;
  const isApprove = decision === 'APPROVED';
  const noteInput = await showSystemDialog({
    title: isApprove ? 'ยืนยันอนุมัติการลาฝึกงาน' : 'ยืนยันไม่อนุมัติการลา',
    message: `${isApprove ? 'อนุมัติ' : 'ไม่อนุมัติ'}คำขอ "${lv.leaveType}" ของ ${lv.internName}\nระบุหมายเหตุถึงนักศึกษา (เว้นว่างได้):`,
    type: isApprove ? 'success' : 'warning', isPrompt: true, confirmText: isApprove ? 'อนุมัติการลา' : 'ไม่อนุมัติ'
  });
  if (noteInput === null) return;
  try {
    await updateDoc(doc(db, 'intern_leave_requests', leaveId), { status: decision, reviewedBy: currentUserName || 'ผู้ดูแลระบบ', reviewNote: String(noteInput || '').trim(), reviewedAtMs: Date.now(), updatedAt: serverTimestamp() });
    renderManageLeavesList();
  } catch (err) { await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' }); }
}

// --- Edit Daily Status & Retroactive Logs ---
function syncEditLogStatusFieldsUI() {
  const s = getVal('editLogLateStatusSelect', 'ONTIME');
  setShow('editLogTimeFieldsWrap', (s === 'ONTIME' || s === 'LATE') ? 'flex' : 'none');
  setShow('editLogLeaveFieldsWrap', s === 'LEAVE' ? 'flex' : 'none');
}

async function openEditCheckinLogModal(logId) {
  if (await blockIfImpersonating('แก้ไขสถานะ/เวลาลงฝึกงาน') || !canManageInterns()) return;
  const log = allCheckinLogs.find(l => l.id === logId);
  if (!log) return;
  editingCheckinLogId = log.id;
  editingDailyStatusContext = { logId: log.id, profId: log.internProfileId || '', dateKey: log.dateKey, internName: log.internName || '', internUid: log.internUid || '', classRoom: log.classRoom || '', locationId: log.locationId || '' };
  setTxt('editLogInternNameText', `${log.internName || '-'} ${log.classRoom ? `(${log.classRoom})` : ''}`);
  setTxt('editLogDateText', formatThaiDateKey(log.dateKey));
  setVal('editLogCheckInTimeInput', formatMsToTimeInput(log.checkInTimeMs) || '08:30');
  setVal('editLogCheckOutTimeInput', formatMsToTimeInput(log.checkOutTimeMs) || '');
  setVal('editLogLateStatusSelect', log.isLate ? 'LATE' : 'ONTIME'); resetSelectSearch($('editLogLateStatusSelect'));
  setVal('editLogLeaveTypeSelect', 'ลาป่วย'); resetSelectSearch($('editLogLeaveTypeSelect'));
  setVal('editLogCheckInNoteInput', log.checkInNote || '');
  setVal('editLogCheckOutNoteInput', log.checkOutNote || '');
  setVal('editLogReasonNoteInput', log.editNote || '');
  setShow('deleteEditLogBtn', 'inline-flex');
  syncEditLogStatusFieldsUI();
  setShow('editCheckinLogModal', 'flex');
}

async function openEditDailyStatusByProfileModal(profId, dateKey) {
  if (await blockIfImpersonating('แก้ไขสถานะการฝึกงาน') || !canManageInterns()) return;
  const prof = internProfiles.find(p => p.id === profId);
  if (!prof) return;
  const existingLog = allCheckinLogs.find(l => l.dateKey === dateKey && (l.internProfileId === prof.id || (prof.linkedUid && l.internUid === prof.linkedUid) || normalizePersonName(l.internName) === normalizePersonName(prof.fullName)));
  if (existingLog) { await openEditCheckinLogModal(existingLog.id); return; }

  const existingLeave = findLeaveForPersonOnDate(prof, dateKey, false);
  const cfg = getEffectiveLocationConfig(prof.locationId || '');
  editingCheckinLogId = null;
  editingDailyStatusContext = { logId: null, profId: prof.id, dateKey, internName: prof.fullName || '', internUid: prof.linkedUid || '', classRoom: prof.classRoom || '', locationId: prof.locationId || '' };
  setTxt('editLogInternNameText', `${prof.fullName || '-'} ${prof.classRoom ? `(${prof.classRoom})` : ''}`);
  setTxt('editLogDateText', formatThaiDateKey(dateKey));
  setVal('editLogCheckInTimeInput', cfg.startTime || '08:30');
  setVal('editLogCheckOutTimeInput', cfg.endTime || '16:30');
  setVal('editLogLateStatusSelect', existingLeave ? 'LEAVE' : 'ABSENT'); resetSelectSearch($('editLogLateStatusSelect'));
  setVal('editLogLeaveTypeSelect', existingLeave?.leaveType || 'ลาป่วย'); resetSelectSearch($('editLogLeaveTypeSelect'));
  setVal('editLogReasonNoteInput', existingLeave?.reason || '');
  setVal('editLogCheckInNoteInput', ''); setVal('editLogCheckOutNoteInput', '');
  setShow('deleteEditLogBtn', 'none');
  syncEditLogStatusFieldsUI();
  setShow('editCheckinLogModal', 'flex');
}

async function saveEditedCheckinLog() {
  if (await blockIfImpersonating('บันทึกการแก้ไขสถานะ/เวลา') || !canManageInterns() || !editingDailyStatusContext?.dateKey) return;
  const ctx = editingDailyStatusContext, statusChoice = getVal('editLogLateStatusSelect'), reasonNote = getVal('editLogReasonNoteInput').trim(), dateKey = ctx.dateKey;
  const prof = ctx.profId ? internProfiles.find(p => p.id === ctx.profId) : null;
  const existingLog = ctx.logId ? allCheckinLogs.find(l => l.id === ctx.logId) : null;
  const existingLeave = findLeaveForPersonOnDate({ id: ctx.profId, uid: ctx.internUid, name: ctx.internName }, dateKey, false);
  const btn = $('saveEditLogBtn'); if (btn) btn.disabled = true;

  try {
    const clearManualAbsent = async () => {
      if (prof && Array.isArray(prof.manualAbsentDates) && prof.manualAbsentDates.includes(dateKey)) {
        await updateDoc(doc(db, 'intern_profiles', prof.id), { manualAbsentDates: prof.manualAbsentDates.filter(d => d !== dateKey), updatedAt: serverTimestamp() });
      }
    };

    if (statusChoice === 'ONTIME' || statusChoice === 'LATE') {
      const inTime = getVal('editLogCheckInTimeInput').trim(), outTime = getVal('editLogCheckOutTimeInput').trim();
      const newInMs = buildTimestampFromDateKeyAndTime(dateKey, inTime);
      if (!newInMs) { await showSystemDialog({ title: 'เวลาไม่ถูกต้อง', message: 'กรุณาระบุเวลาเข้างานให้ถูกต้องครับ', type: 'warning' }); return; }
      let newOutMs = null, workedHours = 0;
      if (outTime) {
        newOutMs = buildTimestampFromDateKeyAndTime(dateKey, outTime);
        if (!newOutMs || newOutMs < newInMs) { await showSystemDialog({ title: 'เวลาออกงานไม่ถูกต้อง', message: 'เวลาออกงานต้องมากกว่าหรือเท่ากับเวลาเข้างานครับ', type: 'warning' }); return; }
        workedHours = Math.round(((newOutMs - newInMs) / 3600000) * 100) / 100;
      }
      await clearManualAbsent();
      if (existingLeave) await deleteDoc(doc(db, 'intern_leave_requests', existingLeave.id));
      const payload = { checkInTimeMs: newInMs, checkOutTimeMs: newOutMs, workedHours, isLate: statusChoice === 'LATE', checkInNote: getVal('editLogCheckInNoteInput').trim(), checkOutNote: getVal('editLogCheckOutNoteInput').trim(), isEdited: true, editNote: reasonNote || 'ปรับสถานะโดยผู้ดูแล', editedBy: currentUserName || 'ผู้ดูแลระบบ', editedAtMs: Date.now(), updatedAt: serverTimestamp() };
      if (existingLog) await updateDoc(doc(db, 'intern_checkin_logs', existingLog.id), payload);
      else {
        const cfg = getEffectiveLocationConfig(ctx.locationId || '');
        await addDoc(collection(db, 'intern_checkin_logs'), { ...payload, dateKey, internProfileId: prof?.id || ctx.profId || '', internUid: prof?.linkedUid || ctx.internUid || '', internName: prof?.fullName || ctx.internName || '', classRoom: prof?.classRoom || ctx.classRoom || '', internCodeDept: `${prof?.studentCode || ''} ${prof?.classRoom ? `/ ${prof.classRoom}` : ''}`.trim(), locationId: cfg.id || '', locationName: cfg.name || '', gpsCoords: null, selfieDataUrl: '', createdAt: serverTimestamp() });
      }
    } else if (statusChoice === 'LEAVE') {
      const leaveType = getVal('editLogLeaveTypeSelect', 'ลาป่วย').trim();
      await clearManualAbsent();
      if (existingLog) await deleteDoc(doc(db, 'intern_checkin_logs', existingLog.id));
      if (existingLeave && existingLeave.startDateKey === dateKey && existingLeave.endDateKey === dateKey) {
        await updateDoc(doc(db, 'intern_leave_requests', existingLeave.id), { leaveType, reason: reasonNote || existingLeave.reason || 'ปรับสถานะโดยผู้ดูแล', status: 'APPROVED', reviewedBy: currentUserName || 'ผู้ดูแลระบบ', reviewNote: reasonNote, reviewedAtMs: Date.now(), updatedAt: serverTimestamp() });
      } else {
        await addDoc(collection(db, 'intern_leave_requests'), { internProfileId: prof?.id || ctx.profId || '', internUid: prof?.linkedUid || ctx.internUid || '', internName: prof?.fullName || ctx.internName || '', classRoom: prof?.classRoom || ctx.classRoom || '', leaveType, startDateKey: dateKey, endDateKey: dateKey, daysCount: 1, reason: reasonNote || `บันทึกการลา (${leaveType}) โดยผู้ดูแล`, attachmentDataUrl: '', status: 'APPROVED', reviewedBy: currentUserName || 'ผู้ดูแลระบบ', reviewNote: reasonNote, reviewedAtMs: Date.now(), createdAt: serverTimestamp() });
      }
    } else if (statusChoice === 'ABSENT') {
      if (existingLog) await deleteDoc(doc(db, 'intern_checkin_logs', existingLog.id));
      if (existingLeave) {
        if (existingLeave.startDateKey === dateKey && existingLeave.endDateKey === dateKey) await deleteDoc(doc(db, 'intern_leave_requests', existingLeave.id));
        else await updateDoc(doc(db, 'intern_leave_requests', existingLeave.id), { status: 'REJECTED', reviewedBy: currentUserName || 'ผู้ดูแลระบบ', reviewNote: reasonNote || 'ปรับสถานะเป็นขาดฝึกงาน', reviewedAtMs: Date.now(), updatedAt: serverTimestamp() });
      }
      if (prof) {
        const curDates = Array.isArray(prof.manualAbsentDates) ? prof.manualAbsentDates : [];
        if (!curDates.includes(dateKey)) await updateDoc(doc(db, 'intern_profiles', prof.id), { manualAbsentDates: [...curDates, dateKey], updatedAt: serverTimestamp() });
      }
    }
    editingCheckinLogId = null; editingDailyStatusContext = null;
    setShow('editCheckinLogModal', 'none');
    await showSystemDialog({ title: 'อัปเดตสถานะสำเร็จ', message: `บันทึกสถานะวันที่ ${formatThaiDateKey(dateKey)} เรียบร้อยแล้ว`, type: 'success' });
  } catch (err) { await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' }); }
  finally { if (btn) btn.disabled = false; }
}

async function handleDeleteCheckinLog(logId) {
  if (await blockIfImpersonating('ลบรายการลงเวลา') || !canManageInterns()) return;
  const log = allCheckinLogs.find(l => l.id === logId);
  if (!(await showSystemDialog({ title: 'ยืนยันการลบรายการลงเวลา', message: `ต้องการลบข้อมูลลงเวลาของ ${log?.internName || 'รายการนี้'} ใช่หรือไม่?`, type: 'danger', isConfirm: true, confirmText: 'ลบรายการ' }))) return;
  try {
    await deleteDoc(doc(db, 'intern_checkin_logs', logId));
    if (editingCheckinLogId === logId) { editingCheckinLogId = null; editingDailyStatusContext = null; setShow('editCheckinLogModal', 'none'); }
    await showSystemDialog({ title: 'ลบรายการสำเร็จ', message: 'ลบรายการลงเวลาเรียบร้อยแล้ว', type: 'success' });
  } catch (err) { await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' }); }
}

function syncRetroRecordTypeUI() {
  const t = getVal('retroRecordTypeSelect', 'CHECKIN');
  setShow('retroCheckinFieldsWrap', t === 'CHECKIN' ? 'flex' : 'none');
  setShow('retroLeaveFieldsWrap', t === 'LEAVE' ? 'flex' : 'none');
}

async function openRetroCheckinLogModal(preselectedProfId = '', preselectedDateKey = '', defaultType = 'CHECKIN') {
  if (await blockIfImpersonating('บันทึกข้อมูลย้อนหลัง') || !canManageInterns()) return;
  const { scopedProfiles } = getScopedInternProfilesAndLogs();
  const sel = $('retroInternSelect');
  if (sel) {
    const sorted = [...scopedProfiles].sort((a, b) => (a.classRoom || '').localeCompare(b.classRoom || '', 'th') || (a.fullName || '').localeCompare(b.fullName || '', 'th'));
    sel.innerHTML = `<option value="">-- เลือกนักศึกษาฝึกงาน (${sorted.length} คน) --</option>` + sorted.map(p => `<option value="${p.id}">${escapeHtml((p.classRoom ? `[${p.classRoom}] ` : '') + p.fullName + (p.studentCode ? ` (${p.studentCode})` : ''))}</option>`).join('');
    if (preselectedProfId && sorted.some(p => p.id === preselectedProfId)) sel.value = preselectedProfId;
    resetSelectSearch(sel);
  }
  const targetDate = preselectedDateKey || getVal('filterLogDateInput') || getTodayDateKey();
  setVal('retroDateInput', targetDate); setVal('retroLeaveEndDateInput', targetDate);
  setVal('retroRecordTypeSelect', defaultType || 'CHECKIN'); resetSelectSearch($('retroRecordTypeSelect')); syncRetroRecordTypeUI();
  const cfg = getEffectiveLocationConfig(internProfiles.find(p => p.id === sel?.value)?.locationId || '');
  setVal('retroCheckInTimeInput', cfg.startTime || '08:30'); setVal('retroCheckOutTimeInput', cfg.endTime || '16:30');
  setVal('retroLateStatusSelect', 'ONTIME'); resetSelectSearch($('retroLateStatusSelect'));
  setVal('retroLeaveTypeSelect', 'ลาป่วย'); resetSelectSearch($('retroLeaveTypeSelect'));
  setVal('retroCheckInNoteInput', ''); setVal('retroCheckOutNoteInput', ''); setVal('retroReasonNoteInput', '');
  setShow('retroCheckinLogModal', 'flex');
}

async function saveRetroCheckinLog() {
  if (await blockIfImpersonating('บันทึกข้อมูลย้อนหลัง') || !canManageInterns()) return;
  const recordType = getVal('retroRecordTypeSelect', 'CHECKIN'), profId = getVal('retroInternSelect').trim(), dateKey = getVal('retroDateInput').trim(), reasonNote = getVal('retroReasonNoteInput').trim();
  const prof = internProfiles.find(p => p.id === profId);
  if (!prof || !dateKey) { await showSystemDialog({ title: 'ข้อมูลไม่ครบถ้วน', message: 'กรุณาเลือกนักศึกษาและระบุวันที่ครับ', type: 'warning' }); return; }
  const btn = $('saveRetroLogBtn'); if (btn) btn.disabled = true;

  try {
    if (recordType === 'LEAVE') {
      const endDateKey = getVal('retroLeaveEndDateInput', dateKey).trim();
      if (endDateKey < dateKey) { await showSystemDialog({ title: 'วันที่ไม่ถูกต้อง', message: 'วันที่สิ้นสุดต้องมากกว่าหรือเท่ากับวันที่เริ่มต้นครับ', type: 'warning' }); return; }
      const leaveType = getVal('retroLeaveTypeSelect', 'ลาป่วย').trim();
      await addDoc(collection(db, 'intern_leave_requests'), { internProfileId: prof.id, internUid: prof.linkedUid || '', internName: prof.fullName || '', classRoom: prof.classRoom || '', leaveType, startDateKey: dateKey, endDateKey, daysCount: countInclusiveDays(dateKey, endDateKey), reason: reasonNote || 'บันทึกการลาย้อนหลังโดยผู้ดูแล', attachmentDataUrl: '', status: 'APPROVED', reviewedBy: currentUserName || 'ผู้ดูแลระบบ', reviewNote: reasonNote || 'บันทึกและอนุมัติย้อนหลัง', reviewedAtMs: Date.now(), createdAt: serverTimestamp() });
      setShow('retroCheckinLogModal', 'none');
      await showSystemDialog({ title: 'บันทึกการลาย้อนหลังสำเร็จ', message: `บันทึก "${leaveType}" ของ ${prof.fullName} เรียบร้อยแล้ว`, type: 'success' });
      return;
    }

    const inTime = getVal('retroCheckInTimeInput').trim(), outTime = getVal('retroCheckOutTimeInput').trim();
    const checkInTimeMs = buildTimestampFromDateKeyAndTime(dateKey, inTime);
    if (!checkInTimeMs) { await showSystemDialog({ title: 'เวลาไม่ถูกต้อง', message: 'กรุณาระบุเวลาเข้างานให้ถูกต้องครับ', type: 'warning' }); return; }
    let checkOutTimeMs = null, workedHours = 0;
    if (outTime) {
      checkOutTimeMs = buildTimestampFromDateKeyAndTime(dateKey, outTime);
      if (!checkOutTimeMs || checkOutTimeMs < checkInTimeMs) { await showSystemDialog({ title: 'เวลาออกงานไม่ถูกต้อง', message: 'เวลาออกงานต้องมากกว่าหรือเท่ากับเวลาเข้างานครับ', type: 'warning' }); return; }
      workedHours = Math.round(((checkOutTimeMs - checkInTimeMs) / 3600000) * 100) / 100;
    }

    const dup = allCheckinLogs.find(l => l.dateKey === dateKey && (l.internProfileId === prof.id || (prof.linkedUid && l.internUid === prof.linkedUid) || normalizePersonName(l.internName) === normalizePersonName(prof.fullName)));
    if (dup && !(await showSystemDialog({ title: 'มีรายการลงเวลาในวันนี้อยู่แล้ว', message: `${prof.fullName} มีบันทึกเวลาในวันที่ ${formatThaiDateKey(dateKey)} อยู่แล้ว ต้องการเพิ่มซ้ำหรือไม่?`, type: 'warning', isConfirm: true, confirmText: 'บันทึกเพิ่ม' }))) return;

    const cfg = getEffectiveLocationConfig(prof.locationId || '');
    await addDoc(collection(db, 'intern_checkin_logs'), {
      dateKey, internProfileId: prof.id, internUid: prof.linkedUid || '', internName: prof.fullName || '', classRoom: prof.classRoom || '',
      internCodeDept: [prof.studentCode, prof.classRoom, prof.department].filter(Boolean).join(' / '), locationId: cfg.id || '', locationName: cfg.name || '',
      checkInTimeMs, checkOutTimeMs, workedHours, isLate: getVal('retroLateStatusSelect') === 'LATE',
      checkInNote: getVal('retroCheckInNoteInput').trim(), checkOutNote: getVal('retroCheckOutNoteInput').trim(),
      gpsCoords: null, selfieDataUrl: '', isRetroactive: true, retroNote: reasonNote, retroCreatedBy: currentUserName || 'ผู้ดูแลระบบ', retroCreatedAtMs: Date.now(), createdAt: serverTimestamp()
    });
    setShow('retroCheckinLogModal', 'none');
    await showSystemDialog({ title: 'บันทึกเช็คอินย้อนหลังสำเร็จ', message: `ลงเวลาย้อนหลังให้ ${prof.fullName} เรียบร้อยแล้ว`, type: 'success' });
  } catch (err) { await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' }); }
  finally { if (btn) btn.disabled = false; }
}

// --- Check-In / Check-Out Action Modal & GPS ---
function stopCheckinGpsWatch() {
  if (checkinGpsWatchId !== null && navigator.geolocation) { navigator.geolocation.clearWatch(checkinGpsWatchId); checkinGpsWatchId = null; }
}

function populateCheckinLocationDropdown(selectedLocId = '') {
  const sel = $('checkinTargetLocationSelect');
  if (!sel) return;
  sel.innerHTML = `<option value="">-- จุดเช็คอินหลัก (ส่วนกลาง) --</option>` + internLocations.map(loc => `<option value="${loc.id}">${escapeHtml(loc.name)}${loc.startTime ? ` (เข้างาน ${loc.startTime} น.)` : ''}</option>`).join('');
  sel.value = selectedLocId || '';
  resetSelectSearch(sel);
}

function updateCheckinModalRuleUI() {
  const cfg = getEffectiveLocationConfig(activeCheckinLocationId);
  if (activeCheckinMode === 'checkin') {
    const late = isTimeLate(new Date(), cfg.startTime);
    setHtml('modalTimeRuleBadge', late ? `<span class="badge badge-low">เลยเวลา ${escapeHtml(cfg.startTime)} น. (สาย)</span>` : `<span class="badge badge-ok">ตรงเวลา (ก่อน ${escapeHtml(cfg.startTime)} น.)</span>`);
    setTxt('checkinNoteLabel', cfg.requireNote ? 'บันทึกงานที่ได้รับมอบหมาย / หมายเหตุเข้างาน * (บังคับกรอก)' : 'บันทึกงานที่ได้รับมอบหมาย / หมายเหตุเข้างาน (ไม่บังคับ):');
    setTxt('checkinSelfieLabel', cfg.requireSelfie ? 'แนบภาพถ่ายยืนยันตัวตน * (บังคับแนบรูป)' : 'แนบภาพถ่ายยืนยันตัวตน (ไม่บังคับ):');
  } else {
    setHtml('modalTimeRuleBadge', `<span class="badge badge-info">ลงเวลาเลิกงาน</span>`);
    setTxt('checkinNoteLabel', cfg.requireNote ? 'สรุปผลการปฏิบัติงานวันนี้ * (บังคับกรอก)' : 'สรุปผลการปฏิบัติงานวันนี้ (ไม่บังคับ):');
    setTxt('checkinSelfieLabel', 'แนบภาพถ่ายตอนเลิกงาน (ไม่บังคับ):');
  }
}

function updateGpsDistanceDisplayFromCoords(coordsObj) {
  if (!coordsObj) return;
  const cfg = getEffectiveLocationConfig(activeCheckinLocationId);
  const { lat, lng, accuracy } = coordsObj;
  let dist = null;
  if (hasValidCoords(cfg)) {
    dist = calculateDistanceMeters(lat, lng, Number(cfg.lat), Number(cfg.lng));
    const maxR = Number(cfg.radiusMeters) || 300;
    setHtml('gpsStatusText', dist <= maxR
      ? `<span style="color:#22c55e;"><i class="fa-solid fa-circle-check"></i> อยู่ในพื้นที่ฝึกงาน (${escapeHtml(cfg.name)}) ห่าง <strong>${dist} ม.</strong> / รัศมี ${maxR} ม.</span>`
      : `<span style="color:#ef4444;"><i class="fa-solid fa-triangle-exclamation"></i> อยู่นอกรัศมี (${escapeHtml(cfg.name)}) ห่าง <strong>${dist} ม.</strong> (กำหนดไม่เกิน ${maxR} ม.)</span>`);
  } else {
    setHtml('gpsStatusText', `<span style="color:#22c55e;"><i class="fa-solid fa-location-dot"></i> จับพิกัดสดได้แล้ว (${lat.toFixed(5)}, ${lng.toFixed(5)})</span>`);
  }
  currentGpsCoords = { lat, lng, accuracy, distanceMeters: dist };
  renderCheckinGpsMap(false);
}

function startCheckinLiveGpsWatch(forceRefit = true) {
  if (!navigator.geolocation) {
    setHtml('gpsStatusText', `<span style="color:#ef4444;">อุปกรณ์นี้ไม่รองรับ GPS</span>`);
    currentGpsCoords = null; renderCheckinGpsMap(true); return;
  }
  stopCheckinGpsWatch();
  if (forceRefit) hasFittedCheckinBoundsOnce = false;
  if (!currentGpsCoords) setHtml('gpsStatusText', `<i class="fa-solid fa-spinner fa-spin"></i> กำลังค้นหาพิกัด GPS...`);
  renderCheckinGpsMap(true);
  checkinGpsWatchId = navigator.geolocation.watchPosition(
    (pos) => updateGpsDistanceDisplayFromCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy || 0) }),
    (err) => { setHtml('gpsStatusText', `<span style="color:#f59e0b;">ไม่สามารถดึงพิกัด GPS ได้ (${escapeHtml(err.message)})</span>`); renderCheckinGpsMap(false); },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
  );
}

function closeCheckinActionModal() { stopCheckinGpsWatch(); setShow('checkinActionModal', 'none'); }

async function openCheckinActionModal(preferredMode = null) {
  if (await blockIfImpersonating('ลงเวลาเข้า-ออกงาน')) return;
  if (localStorage.getItem('isInspectorLoggedIn') !== 'true') {
    if (await showSystemDialog({ title: 'กรุณาเข้าสู่ระบบก่อนลงเวลา', message: 'กรุณาเข้าสู่ระบบด้วยบัญชีผู้ใช้งานของคุณก่อนลงเวลาครับ', type: 'warning', isConfirm: true, confirmText: 'ไปหน้าเข้าสู่ระบบ' })) {
      window.location.href = 'login.html';
    }
    return;
  }
  const todayLog = getMyCheckinLogs().find(l => l.dateKey === getTodayDateKey());
  if (todayLog?.checkOutTimeMs) {
    await showSystemDialog({ title: 'ลงเวลาครบถ้วนแล้ว', message: 'คุณได้เช็คอินและเช็คเอาท์ของวันนี้ครบเรียบร้อยแล้วครับ', type: 'info' });
    return;
  }
  activeCheckinMode = (preferredMode === 'checkout' || (todayLog && !todayLog.checkOutTimeMs)) ? 'checkout' : 'checkin';
  activeTodayLogForCheckout = activeCheckinMode === 'checkout' ? (todayLog || null) : null;

  const myProfile = getCurrentUserInternProfile();
  activeCheckinLocationId = activeTodayLogForCheckout?.locationId || myProfile?.locationId || '';
  populateCheckinLocationDropdown(activeCheckinLocationId);

  const submitBtn = $('submitCheckinActionBtn');
  if (activeCheckinMode === 'checkin') {
    setHtml('checkinModalTitle', `<i class="fa-solid fa-right-to-bracket" style="color:#22c55e;"></i> เช็คอินเข้างาน (Check-In)`);
    if (submitBtn) { submitBtn.className = 'btn btn-success'; submitBtn.innerHTML = `<i class="fa-solid fa-check-circle"></i> ยืนยันเข้างาน (Check-In)`; }
  } else {
    setHtml('checkinModalTitle', `<i class="fa-solid fa-right-from-bracket" style="color:#f59e0b;"></i> เช็คเอาท์ออกงาน (Check-Out)`);
    if (submitBtn) { submitBtn.className = 'btn btn-warning'; submitBtn.innerHTML = `<i class="fa-solid fa-right-from-bracket"></i> ยืนยันออกงาน (Check-Out)`; }
  }

  setVal('checkinInternNameInput', activeTodayLogForCheckout?.internName || myProfile?.fullName || currentUserName || '');
  setVal('checkinInternCodeDeptInput', activeTodayLogForCheckout?.internCodeDept || [myProfile?.studentCode, myProfile?.classRoom, myProfile?.department].filter(Boolean).join(' / ') || '');
  setVal('checkinDailyNoteInput', '');
  pendingSelfieDataUrl = '';
  setShow('selfiePreviewBox', 'none'); setShow('clearSelfieBtn', 'none');

  updateCheckinModalRuleUI();
  setShow('checkinActionModal', 'flex');
  startCheckinLiveGpsWatch(true);
}

async function submitCheckinOrCheckout() {
  if (await blockIfImpersonating('ลงเวลาเข้า-ออกงาน')) return;
  const internName = getVal('checkinInternNameInput').trim(), internCodeDept = getVal('checkinInternCodeDeptInput').trim(), dailyNote = getVal('checkinDailyNoteInput').trim();
  if (!internName) { await showSystemDialog({ title: 'กรุณาระบุชื่อ-สกุล', message: 'กรุณากรอกชื่อ-สกุลนักศึกษาฝึกงานก่อนยืนยันครับ', type: 'warning' }); return; }

  const cfg = getEffectiveLocationConfig(activeCheckinLocationId);
  if (cfg.requireNote && !dailyNote) { await showSystemDialog({ title: 'กรุณากรอกบันทึกงาน / หมายเหตุ', message: `สถานที่ "${cfg.name}" กำหนดให้ต้องกรอกบันทึกงานก่อนลงเวลาครับ`, type: 'warning' }); return; }
  if (activeCheckinMode === 'checkin' && cfg.requireSelfie && !pendingSelfieDataUrl) { await showSystemDialog({ title: 'กรุณาแนบภาพถ่ายยืนยันตัวตน', message: `สถานที่ "${cfg.name}" กำหนดให้ต้องแนบภาพถ่ายก่อนกดเช็คอินครับ`, type: 'warning' }); return; }
  if (cfg.requireGps && hasValidCoords(cfg)) {
    if (!currentGpsCoords) { await showSystemDialog({ title: 'ไม่พบพิกัด GPS', message: 'กรุณาเปิด GPS แล้วกดรีเฟรชพิกัดก่อนลงเวลาครับ', type: 'warning' }); return; }
    const maxR = Number(cfg.radiusMeters) || 300;
    if (currentGpsCoords.distanceMeters !== null && currentGpsCoords.distanceMeters > maxR) {
      await showSystemDialog({ title: 'อยู่นอกพื้นที่เช็คอินที่กำหนด', message: `ตำแหน่งปัจจุบันอยู่ห่างจาก "${cfg.name}" ${currentGpsCoords.distanceMeters} เมตร (อนุญาตไม่เกิน ${maxR} เมตร)`, type: 'danger' });
      return;
    }
  }

  const submitBtn = $('submitCheckinActionBtn'); if (submitBtn) submitBtn.disabled = true;
  try {
    const now = new Date(), nowMs = now.getTime(), myProfile = getCurrentUserInternProfile();
    if (activeCheckinMode === 'checkin') {
      const lateFlag = isTimeLate(now, cfg.startTime);
      await addDoc(collection(db, 'intern_checkin_logs'), {
        dateKey: getTodayDateKey(), internProfileId: myProfile?.id || '', internUid: currentUserUid || '', internName,
        classRoom: myProfile?.classRoom || '', internCodeDept, locationId: cfg.id || '', locationName: cfg.name || '',
        checkInTimeMs: nowMs, checkOutTimeMs: null, workedHours: 0, isLate: lateFlag, checkInNote: dailyNote, checkOutNote: '',
        gpsCoords: currentGpsCoords || null, selfieDataUrl: pendingSelfieDataUrl || '', createdAt: serverTimestamp()
      });
      closeCheckinActionModal();
      await showSystemDialog({ title: 'เช็คอินเข้างานสำเร็จ', message: `บันทึกเวลาเข้างานของ ${internName}\nเวลา ${formatTimeFromMs(nowMs)} (${lateFlag ? 'มาสาย' : 'ตรงเวลา'}) เรียบร้อยแล้ว`, type: 'success' });
    } else {
      if (!activeTodayLogForCheckout) throw new Error('ไม่พบรายการเช็คอินเข้างานของวันนี้');
      const workedHours = Math.round((Math.max(0, nowMs - (Number(activeTodayLogForCheckout.checkInTimeMs) || nowMs)) / 3600000) * 100) / 100;
      await updateDoc(doc(db, 'intern_checkin_logs', activeTodayLogForCheckout.id), { checkOutTimeMs: nowMs, workedHours, checkOutNote: dailyNote, checkOutGpsCoords: currentGpsCoords || null, updatedAt: serverTimestamp() });
      closeCheckinActionModal();
      await showSystemDialog({ title: 'เช็คเอาท์ออกงานสำเร็จ', message: `บันทึกเวลาเลิกงานเวลา ${formatTimeFromMs(nowMs)}\nรวมชั่วโมงปฏิบัติงานวันนี้: ${workedHours.toFixed(2)} ชั่วโมง`, type: 'success' });
    }
  } catch (err) { await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' }); }
  finally { if (submitBtn) submitBtn.disabled = false; }
}

// --- Intern Profile, Detail & Print ---
function populateInternProfileDropdowns() {
  const locSel = $('profLocationIdSelect');
  if (locSel) {
    locSel.innerHTML = `<option value="">-- ใช้ค่าพิกัดกลางเริ่มต้น --</option>` + internLocations.map(loc => `<option value="${loc.id}">${escapeHtml(loc.name)}</option>`).join('');
    resetSelectSearch(locSel);
  }
  setHtml('classRoomDatalist', getVisibleClassRoomNames().map(r => `<option value="${escapeHtml(r)}"></option>`).join(''));
}

async function openInternProfileModal(profId = null) {
  if (await blockIfImpersonating('จัดการข้อมูลนักศึกษาฝึกงาน') || !canManageInterns()) return;
  await loadSystemUsersForPermissions();
  populateInternProfileDropdowns();
  const sortedUsers = [...allSystemUsers].sort((a, b) => a.name.localeCompare(b.name, 'th'));

  const supSel = $('profSupervisorMemberSelect');
  if (supSel) {
    supSel.innerHTML = `<option value="">-- เลือกครูที่ปรึกษา / พี่เลี้ยงจากสมาชิกในระบบ --</option>` + sortedUsers.map(u => `<option value="${escapeHtml(u.name)}">${escapeHtml(u.name)}${u.isAdmin ? ' [แอดมิน]' : ''}</option>`).join('');
    resetSelectSearch(supSel);
  }
  const userSel = $('profLinkedUidSelect');
  if (userSel) {
    userSel.innerHTML = `<option value="">-- ไม่ผูกบัญชี (ระบุชื่อเองตอนเช็คอิน) --</option>` + sortedUsers.map(u => `<option value="${u.uid}" data-name="${escapeHtml(u.name)}">${escapeHtml(u.name)} (${u.isAdmin ? 'Admin' : 'สมาชิก'})</option>`).join('');
    resetSelectSearch(userSel);
  }

  editingInternProfileId = profId;
  const prof = profId ? internProfiles.find(p => p.id === profId) : null;
  setHtml('internProfileModalTitle', prof ? `<i class="fa-solid fa-user-pen"></i> แก้ไขข้อมูลนักศึกษาฝึกงาน` : `<i class="fa-solid fa-user-plus"></i> เพิ่มข้อมูลนักศึกษาฝึกงาน`);

  const managedRooms = getMyManagedClassRooms();
  setVal('profClassRoomInput', prof?.classRoom || (selectedDashboardClassRoom !== 'ALL' ? selectedDashboardClassRoom : (managedRooms[0]?.name || '')));
  setVal('profLocationIdSelect', prof?.locationId || '');
  setVal('profStudentCodeInput', prof?.studentCode || '');
  setVal('profFullNameInput', prof?.fullName || '');
  setVal('profDepartmentInput', prof?.department || managedRooms[0]?.department || '');
  setVal('profTargetHoursInput', prof?.targetHours || 320);

  const supervisorVal = prof?.supervisor || currentUserName || '';
  setVal('profSupervisorInput', supervisorVal);
  if (supSel) supSel.value = Array.from(supSel.options).some(o => o.value === supervisorVal) ? supervisorVal : '';
  const offDays = getEffectiveWeeklyOffDays(prof);
  document.querySelectorAll('#profWeeklyOffDaysCheckboxes input[type="checkbox"]').forEach(cb => cb.checked = offDays.includes(Number(cb.value)));
  if (userSel) userSel.value = prof?.linkedUid || '';
  setShow('internProfileModal', 'flex');
}

async function saveInternProfile() {
  if (await blockIfImpersonating('บันทึกข้อมูลนักศึกษา') || !canManageInterns()) return;
  const classRoom = formatClassRoomString(getVal('profClassRoomInput').trim()).replace(/[-/]$/, '');
  const fullName = getVal('profFullNameInput').trim();
  if (!classRoom || !fullName) { await showSystemDialog({ title: 'ข้อมูลไม่ครบถ้วน', message: 'กรุณาระบุรหัสห้องเรียนและชื่อ-สกุลนักศึกษาครับ', type: 'warning' }); return; }

  const weeklyOffDays = [...document.querySelectorAll('#profWeeklyOffDaysCheckboxes input[type="checkbox"]:checked')].map(cb => Number(cb.value)).sort((a, b) => a - b);
  const userSel = $('profLinkedUidSelect'), linkedUid = userSel?.value || '';
  const linkedAccountName = linkedUid ? (userSel.options[userSel.selectedIndex]?.getAttribute('data-name') || '') : '';
  const department = getVal('profDepartmentInput').trim();

  const payload = {
    classRoom, locationId: getVal('profLocationIdSelect').trim(), studentCode: getVal('profStudentCodeInput').trim(), fullName,
    department, targetHours: parseInt(getVal('profTargetHoursInput', '320'), 10) || 320, supervisor: getVal('profSupervisorInput').trim(),
    weeklyOffDays, linkedUid, linkedAccountName, updatedAt: serverTimestamp()
  };

  try {
    if (editingInternProfileId) await updateDoc(doc(db, 'intern_profiles', editingInternProfileId), payload);
    else await addDoc(collection(db, 'intern_profiles'), { ...payload, createdAt: serverTimestamp() });

    if (!internClassRooms.some(cr => (cr.name || '').trim() === classRoom)) {
      await addDoc(collection(db, 'intern_class_rooms'), {
        name: classRoom, department,
        advisorUids: !isGlobalSupervisor() && currentUserUid ? [currentUserUid] : [],
        advisorNames: !isGlobalSupervisor() && currentUserName ? [currentUserName] : [],
        createdAt: serverTimestamp()
      });
    }
    setShow('internProfileModal', 'none');
    await showSystemDialog({ title: 'บันทึกสำเร็จ', message: `บันทึกข้อมูลนักศึกษา ${fullName} (ห้อง ${classRoom}) เรียบร้อยแล้ว`, type: 'success' });
  } catch (err) { await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' }); }
}

function openInternDetailModal(profId) {
  const prof = internProfiles.find(p => p.id === profId);
  if (!prof) return;
  const locObj = prof.locationId ? internLocations.find(l => l.id === prof.locationId) : null;
  const matchProf = (item) => item.internProfileId === prof.id || (prof.linkedUid && item.internUid === prof.linkedUid) || normalizePersonName(item.internName) === normalizePersonName(prof.fullName);
  const logsOf = allCheckinLogs.filter(matchProf), leavesOf = allLeaveRequests.filter(matchProf);
  const totalHours = logsOf.reduce((s, l) => s + (Number(l.workedHours) || 0), 0);
  const approvedLeaveDays = leavesOf.filter(lv => isLeaveStatusApproved(lv.status)).reduce((s, lv) => s + (Number(lv.daysCount) || countInclusiveDays(lv.startDateKey, lv.endDateKey)), 0);
  const showManage = hasSupervisorManageAccess();

  setHtml('internDetailModalTitle', `<i class="fa-solid fa-user-graduate"></i> ${escapeHtml(prof.fullName)} (${escapeHtml(prof.classRoom || prof.studentCode || '-')})`);
  const bodyEl = $('internDetailModalBody');
  if (bodyEl) {
    bodyEl.innerHTML = `
      <div class="modal-sub-box" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(185px,1fr));gap:10px;font-size:0.85rem;">
        <div><strong>ห้องเรียน:</strong> ${escapeHtml(prof.classRoom || '-')}</div>
        <div><strong>รหัสนักศึกษา:</strong> ${escapeHtml(prof.studentCode || '-')}</div>
        <div><strong>แผนกวิชา:</strong> ${escapeHtml(prof.department || '-')}</div>
        <div><strong>ครูที่ปรึกษา / พี่เลี้ยง:</strong> ${escapeHtml(prof.supervisor || '-')}</div>
        <div><strong>สถานที่ฝึกงาน:</strong> ${escapeHtml(locObj?.name || 'ค่าพิกัดกลางเริ่มต้น')}</div>
        <div><strong>วันหยุดประจำสัปดาห์:</strong> <span style="color:var(--primary-color);font-weight:600;">${escapeHtml(formatWeeklyOffDaysText(getEffectiveWeeklyOffDays(prof)))}</span></div>
        <div><strong>มาฝึก / สาย / ลา / ขาด:</strong> ${logsOf.length} วัน / ${logsOf.filter(l => l.isLate).length} ครั้ง / <span style="color:#a78bfa;font-weight:600;">${approvedLeaveDays} วัน</span> / <span style="color:#ef4444;font-weight:600;">${calculateAccumulatedAbsentDays(prof)} วัน</span></div>
        <div><strong>ชั่วโมงสะสม:</strong> <span style="color:var(--primary-color);font-weight:700;">${totalHours.toFixed(2)} / ${prof.targetHours || 320} ชม.</span></div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-outline btn-sm" id="detailExportCsvBtn"><i class="fa-solid fa-file-csv"></i> ส่งออก CSV รายบุคคล</button>
        ${showManage ? `<button type="button" class="btn btn-outline btn-purple btn-sm" id="detailAddRetroLeaveBtn"><i class="fa-solid fa-file-medical"></i> บันทึกการลาย้อนหลัง</button><button type="button" class="btn btn-warning btn-sm" id="detailAddRetroCheckinBtn"><i class="fa-solid fa-calendar-plus"></i> ลงเวลาย้อนหลังให้นักศึกษารายนี้</button>` : ''}
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;"><strong style="font-size:0.92rem;color:#a78bfa;">ประวัติการแจ้งลาฝึกงาน (${leavesOf.length} รายการ)</strong>${leavesOf.length ? leavesOf.map(lv => renderSingleLeaveCard(lv, showManage, false)).join('') : `<div style="font-size:0.82rem;color:var(--textarea-read);">ยังไม่มีประวัติการแจ้งลา</div>`}</div>
      <hr style="border:0;border-top:1px solid var(--modal-border);margin:4px 0;" />
      <div style="display:flex;flex-direction:column;gap:8px;"><strong style="font-size:0.92rem;color:var(--primary-color);">ประวัติการลงเวลาฝึกงาน (${logsOf.length} ครั้ง)</strong>${logsOf.length ? logsOf.map(log => renderSingleCheckinCard(log, showManage)).join('') : `<div style="text-align:center;padding:18px;color:var(--textarea-read);">ยังไม่มีประวัติการลงเวลา</div>`}</div>`;
    bodyEl.querySelector('#detailExportCsvBtn')?.addEventListener('click', () => exportSingleInternCsv(prof.id));
    bodyEl.querySelector('#detailAddRetroCheckinBtn')?.addEventListener('click', () => { setShow('internDetailModal', 'none'); openRetroCheckinLogModal(prof.id, getTodayDateKey(), 'CHECKIN'); });
    bodyEl.querySelector('#detailAddRetroLeaveBtn')?.addEventListener('click', () => { setShow('internDetailModal', 'none'); openRetroCheckinLogModal(prof.id, getTodayDateKey(), 'LEAVE'); });
  }
  const printBtn = $('printFromDetailModalBtn');
  if (printBtn) printBtn.onclick = () => openPrintTimesheetModal(prof.id);
  setShow('internDetailModal', 'flex');
}

function openPrintTimesheetModal(profId) {
  const prof = internProfiles.find(p => p.id === profId);
  if (!prof) return;
  const locObj = prof.locationId ? internLocations.find(l => l.id === prof.locationId) : null;
  const matchProf = (item) => item.internProfileId === prof.id || (prof.linkedUid && item.internUid === prof.linkedUid) || normalizePersonName(item.internName) === normalizePersonName(prof.fullName);
  const logsOf = allCheckinLogs.filter(matchProf), leavesOf = allLeaveRequests.filter(lv => isLeaveStatusApproved(lv.status) && matchProf(lv));
  const totalHours = logsOf.reduce((s, l) => s + (Number(l.workedHours) || 0), 0);
  const approvedLeaveDays = leavesOf.reduce((s, lv) => s + (Number(lv.daysCount) || countInclusiveDays(lv.startDateKey, lv.endDateKey)), 0);

  const rows = [
    ...logsOf.map(log => ({
      sortKey: log.dateKey || '', dateLabel: formatThaiDateKey(log.dateKey),
      inLabel: formatTimeFromMs(log.checkInTimeMs), outLabel: log.checkOutTimeMs ? formatTimeFromMs(log.checkOutTimeMs) : '-',
      hrsLabel: log.checkOutTimeMs ? Number(log.workedHours || 0).toFixed(2) : '0.00', statusLabel: log.isLate ? 'มาสาย' : 'ปกติ',
      noteLabel: [log.checkInNote, log.checkOutNote ? `(สรุปงาน: ${log.checkOutNote})` : '', log.isRetroactive ? '[ลงเวลาย้อนหลัง]' : '', log.isEdited ? '[แก้ไขเวลา]' : ''].filter(Boolean).join(' ') || '-'
    })),
    ...leavesOf.map(lv => {
      const days = lv.daysCount || countInclusiveDays(lv.startDateKey, lv.endDateKey);
      return {
        sortKey: lv.startDateKey || '', dateLabel: `${lv.startDateKey === lv.endDateKey ? formatThaiDateKey(lv.startDateKey) : `${formatThaiDateKey(lv.startDateKey)} - ${formatThaiDateKey(lv.endDateKey)}`} (${days} วัน)`,
        inLabel: '-', outLabel: '-', hrsLabel: '-', statusLabel: lv.leaveType || 'ลาฝึกงาน', noteLabel: `${lv.reason || '-'} (อนุมัติโดย ${lv.reviewedBy || 'ผู้ดูแล'})`
      };
    })
  ].sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  const rowsHtml = rows.length ? rows.map((r, i) => `<tr><td style="border:1px solid #333;padding:6px;text-align:center;">${i + 1}</td><td style="border:1px solid #333;padding:6px;text-align:center;">${escapeHtml(r.dateLabel)}</td><td style="border:1px solid #333;padding:6px;text-align:center;">${escapeHtml(r.inLabel)}</td><td style="border:1px solid #333;padding:6px;text-align:center;">${escapeHtml(r.outLabel)}</td><td style="border:1px solid #333;padding:6px;text-align:center;">${escapeHtml(r.hrsLabel)}</td><td style="border:1px solid #333;padding:6px;text-align:center;">${escapeHtml(r.statusLabel)}</td><td style="border:1px solid #333;padding:6px;">${escapeHtml(r.noteLabel)}</td></tr>`).join('') : `<tr><td colspan="7" style="text-align:center;padding:14px;">ยังไม่มีประวัติการลงเวลาหรือการลา</td></tr>`;

  setHtml('printableArea', `
    <div style="text-align:center;margin-bottom:14px;"><h2 style="margin:0 0 4px;font-size:1.2rem;">แบบบันทึกเวลาปฏิบัติงานและสถิติการลาของนักศึกษาฝึกงาน</h2><div style="font-size:0.92rem;color:#333;">${escapeHtml(SCHOOL_INFO?.name || localStorage.getItem('active_school_name') || 'สถานศึกษา')}</div></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 16px;font-size:0.88rem;margin-bottom:14px;border:1px solid #ccc;padding:10px;border-radius:6px;">
      <div><strong>ชื่อ-สกุล:</strong> ${escapeHtml(prof.fullName)}</div><div><strong>ห้องเรียน / รหัสนักศึกษา:</strong> ${escapeHtml(prof.classRoom || '-')} / ${escapeHtml(prof.studentCode || '-')}</div>
      <div><strong>แผนก / สาขาวิชา:</strong> ${escapeHtml(prof.department || '-')}</div><div><strong>สถานที่ฝึกงาน:</strong> ${escapeHtml(locObj?.name || '-')}</div>
      <div><strong>ครูที่ปรึกษา / พี่เลี้ยง:</strong> ${escapeHtml(prof.supervisor || '-')}</div><div><strong>วันหยุดประจำสัปดาห์:</strong> ${escapeHtml(formatWeeklyOffDaysText(getEffectiveWeeklyOffDays(prof)))}</div>
      <div><strong>สรุปวันมา / ลา / ขาด:</strong> มา ${logsOf.length} วัน / ลา ${approvedLeaveDays} วัน / ขาด ${calculateAccumulatedAbsentDays(prof)} วัน</div><div><strong>รวมชั่วโมงปฏิบัติงาน:</strong> ${totalHours.toFixed(2)} / ${prof.targetHours || 320} ชั่วโมง</div>
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:0.82rem;"><thead><tr style="background:#f1f5f9;"><th style="border:1px solid #333;padding:6px;width:42px;">ลำดับ</th><th style="border:1px solid #333;padding:6px;">วันที่</th><th style="border:1px solid #333;padding:6px;">เวลาเข้า</th><th style="border:1px solid #333;padding:6px;">เวลาออก</th><th style="border:1px solid #333;padding:6px;">ชั่วโมง</th><th style="border:1px solid #333;padding:6px;">สถานะ</th><th style="border:1px solid #333;padding:6px;">รายละเอียดงาน / เหตุผลการลา</th></tr></thead><tbody>${rowsHtml}</tbody></table>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:32px;text-align:center;font-size:0.86rem;">
      <div><div>ลงชื่อ .................................................... นักศึกษาฝึกงาน</div><div style="margin-top:4px;">(${escapeHtml(prof.fullName)})</div></div>
      <div><div>ลงชื่อ .................................................... ครูที่ปรึกษา / ผู้ควบคุมการฝึกงาน</div><div style="margin-top:4px;">(${escapeHtml(prof.supervisor || '....................................................')})</div></div>
    </div>`);
  setShow('printModal', 'flex');
}

// --- Export CSV (สรุปนักศึกษาทุกคนบนเมนู + รายบุคคลในทะเบียน) ---
function downloadCsvFile(headers, rows, filename) {
  const csvContent = '\uFEFF' + [headers, ...rows]
    .map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

// 1) ปุ่มบนแถบเมนูหลัก: ส่งออกรายงานสรุปภาพรวมของนักศึกษาแต่ละคน (1 แถวต่อ 1 คน)
function exportAllLogsToCsv() {
  const { scopedProfiles } = getScopedInternProfilesAndLogs();
  if (!scopedProfiles.length) {
    showSystemDialog({ title: 'ไม่มีข้อมูล', message: 'ยังไม่มีรายชื่อนักศึกษาฝึกงานในขอบเขตที่เลือกสำหรับส่งออกครับ', type: 'info' });
    return;
  }

  const todayKey = getTodayDateKey();
  const sortedProfiles = [...scopedProfiles].sort((a, b) =>
    (a.classRoom || '').localeCompare(b.classRoom || '', 'th') ||
    (a.studentCode || '').localeCompare(b.studentCode || '', 'th') ||
    (a.fullName || '').localeCompare(b.fullName || '', 'th')
  );

  const headers = [
    'ลำดับ',
    'ห้องเรียน',
    'รหัสนักศึกษา',
    'ชื่อ-สกุล',
    'แผนกวิชา',
    'สถานที่ฝึกงาน',
    'ครูที่ปรึกษา / พี่เลี้ยง',
    'วันหยุดประจำสัปดาห์',
    'มาฝึก (วัน)',
    'มาสาย (ครั้ง)',
    'ลาที่อนุมัติ (วัน)',
    'ขาดฝึกงาน (วัน)',
    'ชั่วโมงสะสม',
    'ชั่วโมงเป้าหมาย',
    'ความคืบหน้า (%)',
    'สถานะวันนี้'
  ];

  const rows = sortedProfiles.map((prof, idx) => {
    const locObj = prof.locationId ? internLocations.find(l => l.id === prof.locationId) : null;
    const matchProf = (item, uidKey) =>
      item.internProfileId === prof.id ||
      (prof.linkedUid && item[uidKey] === prof.linkedUid) ||
      normalizePersonName(item.internName) === normalizePersonName(prof.fullName);

    const logsOf = allCheckinLogs.filter(l => matchProf(l, 'internUid'));
    const leavesOf = allLeaveRequests.filter(lv => isLeaveStatusApproved(lv.status) && matchProf(lv, 'internUid'));

    const daysPresent = logsOf.length;
    const lateDays = logsOf.filter(l => l.isLate === true).length;
    const approvedLeaveDays = leavesOf.reduce((s, lv) => s + (Number(lv.daysCount) || countInclusiveDays(lv.startDateKey, lv.endDateKey)), 0);
    const absentDays = calculateAccumulatedAbsentDays(prof);
    const workedHours = logsOf.reduce((s, l) => s + (Number(l.workedHours) || 0), 0);
    const targetHours = Number(prof.targetHours) || 320;
    const pct = Math.min(100, Math.round((workedHours / targetHours) * 100));

    const todayRec = logsOf.find(l => l.dateKey === todayKey);
    const todayLv = findLeaveForPersonOnDate(prof, todayKey, true);
    const todayHol = checkHolidayStatusForPerson(prof, todayKey);
    let todayStatusText = 'ยังไม่เช็คอิน';
    if (todayRec) {
      todayStatusText = `เข้า ${formatTimeFromMs(todayRec.checkInTimeMs)}${todayRec.isLate ? ' (มาสาย)' : ' (ตรงเวลา)'} | ออก ${todayRec.checkOutTimeMs ? formatTimeFromMs(todayRec.checkOutTimeMs) : 'ยังไม่ลงเวลาออก'}`;
    } else if (todayLv) {
      todayStatusText = `ลาฝึกงาน (${todayLv.leaveType})`;
    } else if (isManuallyMarkedAbsent(prof, todayKey)) {
      todayStatusText = 'ขาดฝึกงาน (แอดมินตั้ง)';
    } else if (todayHol) {
      todayStatusText = todayHol.title;
    } else if (isPastNoonDeadline(todayKey)) {
      todayStatusText = 'ขาดฝึกงาน';
    }

    return [
      idx + 1,
      prof.classRoom || '-',
      prof.studentCode || '-',
      prof.fullName || '-',
      prof.department || '-',
      locObj?.name || 'จุดเช็คอินหลัก (ส่วนกลาง)',
      prof.supervisor || '-',
      formatWeeklyOffDaysText(getEffectiveWeeklyOffDays(prof)),
      daysPresent,
      lateDays,
      approvedLeaveDays,
      absentDays,
      workedHours.toFixed(2),
      targetHours,
      `${pct}%`,
      todayStatusText
    ];
  });

  const roomTag = selectedDashboardClassRoom && selectedDashboardClassRoom !== 'ALL'
    ? selectedDashboardClassRoom.replace(/[\\/:*?"<>|]/g, '-')
    : 'ทุกห้องเรียน';
  downloadCsvFile(headers, rows, `สรุปการฝึกงานรายบุคคล_${roomTag}_${todayKey}.csv`);
}

// 2) ปุ่ม CSV แยกในทะเบียนรายชื่อนักศึกษาทุกคน: ส่งออกประวัติการลงเวลาและการลารายบุคคล
function exportSingleInternCsv(profId) {
  const prof = internProfiles.find(p => p.id === profId);
  if (!prof) return;

  const locObj = prof.locationId ? internLocations.find(l => l.id === prof.locationId) : null;
  const matchProf = (item, uidKey) =>
    item.internProfileId === prof.id ||
    (prof.linkedUid && item[uidKey] === prof.linkedUid) ||
    normalizePersonName(item.internName) === normalizePersonName(prof.fullName);

  const logsOf = allCheckinLogs.filter(l => matchProf(l, 'internUid'));
  const leavesOf = allLeaveRequests.filter(lv => matchProf(lv, 'internUid'));

  const headers = [
    'ลำดับ',
    'วันที่',
    'ประเภท',
    'รหัสนักศึกษา',
    'ชื่อ-สกุล',
    'ห้องเรียน',
    'สถานที่ฝึกงาน',
    'เวลาเข้างาน / วันเริ่มลา',
    'เวลาออกงาน / วันสิ้นสุดลา',
    'ชั่วโมงปฏิบัติงาน / จำนวนวันลา',
    'สถานะ',
    'รายละเอียดงาน / เหตุผลการลา',
    'หมายเหตุเพิ่มเติม'
  ];

  const combinedRecords = [
    ...logsOf.map(log => ({
      sortKey: `${log.dateKey || ''}T${String(log.checkInTimeMs || 0).padStart(15, '0')}`,
      dateStr: log.dateKey || '',
      typeStr: 'ลงเวลาฝึกงาน',
      locStr: log.locationName || locObj?.name || '-',
      inStr: log.checkInTimeMs ? new Date(log.checkInTimeMs).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.' : '-',
      outStr: log.checkOutTimeMs ? new Date(log.checkOutTimeMs).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.' : 'ยังไม่ลงเวลาออก',
      durationStr: log.checkOutTimeMs ? `${Number(log.workedHours || 0).toFixed(2)} ชม.` : '0.00 ชม.',
      statusStr: [log.isLate ? 'มาสาย' : 'ตรงเวลา', log.isRetroactive ? 'ลงเวลาย้อนหลัง' : '', log.isEdited ? 'แก้ไขเวลา' : ''].filter(Boolean).join(' / '),
      detailStr: [log.checkInNote ? `เข้างาน: ${log.checkInNote}` : '', log.checkOutNote ? `สรุปงาน: ${log.checkOutNote}` : ''].filter(Boolean).join(' | ') || '-',
      extraNote: [log.retroNote, log.editNote].filter(Boolean).join(' | ') || '-'
    })),
    ...leavesOf.map(lv => {
      const days = lv.daysCount || countInclusiveDays(lv.startDateKey, lv.endDateKey);
      const statusTxt = isLeaveStatusApproved(lv.status) ? 'อนุมัติแล้ว' : isLeaveStatusRejected(lv.status) ? 'ไม่อนุมัติ' : 'รออนุมัติ';
      return {
        sortKey: `${lv.startDateKey || ''}T000000000000000`,
        dateStr: lv.startDateKey || '',
        typeStr: lv.leaveType || 'ลาฝึกงาน',
        locStr: locObj?.name || '-',
        inStr: lv.startDateKey || '-',
        outStr: lv.endDateKey || lv.startDateKey || '-',
        durationStr: `${days} วัน`,
        statusStr: statusTxt,
        detailStr: lv.reason || '-',
        extraNote: lv.reviewedBy ? `พิจารณาโดย ${lv.reviewedBy}${lv.reviewNote ? ` (${lv.reviewNote})` : ''}` : '-'
      };
    })
  ].sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  const rows = combinedRecords.map((rec, idx) => [
    idx + 1,
    rec.dateStr,
    rec.typeStr,
    prof.studentCode || '-',
    prof.fullName || '-',
    prof.classRoom || '-',
    rec.locStr,
    rec.inStr,
    rec.outStr,
    rec.durationStr,
    rec.statusStr,
    rec.detailStr,
    rec.extraNote
  ]);

  const approvedLeaveDays = leavesOf
    .filter(lv => isLeaveStatusApproved(lv.status))
    .reduce((s, lv) => s + (Number(lv.daysCount) || countInclusiveDays(lv.startDateKey, lv.endDateKey)), 0);
  const absentDays = calculateAccumulatedAbsentDays(prof);
  const workedHours = logsOf.reduce((s, l) => s + (Number(l.workedHours) || 0), 0);
  const targetHours = Number(prof.targetHours) || 320;

  rows.push([
    'สรุปรวม',
    '-',
    'สรุปภาพรวมรายบุคคล',
    prof.studentCode || '-',
    prof.fullName || '-',
    prof.classRoom || '-',
    locObj?.name || '-',
    `มาฝึก ${logsOf.length} วัน`,
    `สาย ${logsOf.filter(l => l.isLate).length} ครั้ง`,
    `รวม ${workedHours.toFixed(2)} / ${targetHours} ชม.`,
    `ลา ${approvedLeaveDays} วัน | ขาด ${absentDays} วัน`,
    `วันหยุด: ${formatWeeklyOffDaysText(getEffectiveWeeklyOffDays(prof))}`,
    `ครูที่ปรึกษา/พี่เลี้ยง: ${prof.supervisor || '-'}`
  ]);

  const safeName = [prof.studentCode, prof.fullName].filter(Boolean).join('_').replace(/[\\/:*?"<>|\s]+/g, '_');
  downloadCsvFile(headers, rows, `ประวัติฝึกงาน_${safeName || 'นักศึกษา'}_${getTodayDateKey()}.csv`);
}

async function loadSystemUsersForPermissions() {
  try {
    const snap = await getDocs(collection(db, 'users'));
    const users = [], seen = new Set();
    snap.forEach(d => {
      const data = d.data(), uid = d.id, name = String(data.fullName || data.name || data.username || uid).trim();
      const key = `${uid}::${name.toLowerCase()}`;
      if (!seen.has(key)) { seen.add(key); users.push({ uid, name, role: data.role || 'user', isAdmin: data.role === 'admin' }); }
    });
    allSystemUsers = users.sort((a, b) => a.name.localeCompare(b.name, 'th'));
  } catch (err) { console.warn('Could not load users:', err.message); }
}

function renderPermissionsUserList() {
  const kw = getVal('searchPermUsersInput').trim().toLowerCase();
  const filtered = allSystemUsers.filter(u => !kw || `${u.name} ${u.uid}`.toLowerCase().includes(kw));
  setHtml('systemUsersPermList', filtered.length ? filtered.map(u => {
    const checked = u.isAdmin || authorizedUids.includes(u.uid) || authorizedNames.includes(u.name);
    return `<label class="modal-sub-box" style="display:flex;align-items:center;justify-content:space-between;cursor:pointer;padding:9px 12px;"><div style="display:flex;align-items:center;gap:10px;"><input type="checkbox" data-perm-uid="${u.uid}" data-perm-name="${escapeHtml(u.name)}" ${checked ? 'checked' : ''} ${u.isAdmin ? 'disabled' : ''} /><span style="font-size:0.9rem;font-weight:500;">${escapeHtml(u.name)}</span></div><span class="badge ${u.isAdmin ? 'badge-ok' : 'badge-info'}">${u.isAdmin ? 'Admin (ดูได้ทุกห้อง)' : 'สมาชิก'}</span></label>`;
  }).join('') : `<div style="font-size:0.84rem;color:var(--textarea-read);padding:10px;text-align:center;">ไม่พบรายชื่อสมาชิกที่ค้นหา</div>`);
}

async function openPermissionsModal() {
  if (!isAdminUser() || await blockIfImpersonating('จัดการสิทธิ์')) return;
  await loadSystemUsersForPermissions();
  setVal('searchPermUsersInput', '');
  renderPermissionsUserList();
  setShow('permissionsModal', 'flex');
}

// --- Firestore Listeners ---
function initFirestoreListeners() {
  if (!db) { showFirestoreAlert('ไม่พบการเชื่อมต่อฐานข้อมูล Firebase (ตรวจสอบ firebase-config.js)'); return; }

  onSnapshot(doc(db, 'intern_checkin_settings', 'general'), (snap) => {
    if (snap.exists()) {
      const d = snap.data();
      checkinConfig = { startTime: d.startTime || '08:30', endTime: d.endTime || '16:30', requireGps: d.requireGps !== false, requireSelfie: d.requireSelfie === true, requireNote: d.requireNote === true, lat: d.lat ?? null, lng: d.lng ?? null, radiusMeters: Number(d.radiusMeters) || 300 };
    }
    renderInternHeroCard();
  }, (err) => showFirestoreAlert(`ไม่สามารถโหลดการตั้งค่าเช็คอินได้ (${err.message})`));

  onSnapshot(doc(db, 'intern_checkin_settings', 'permissions'), (snap) => {
    const d = snap.exists() ? snap.data() : {};
    authorizedUids = Array.isArray(d.authorizedUids) ? d.authorizedUids : [];
    authorizedNames = Array.isArray(d.authorizedNames) ? d.authorizedNames : [];
    updateRoleAndUI();
  }, () => {});

  onSnapshot(collection(db, 'intern_class_rooms'), (snap) => {
    internClassRooms = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'th'));
    updateRoleAndUI(); renderClassRoomsListInModal();
  }, () => {});

  onSnapshot(collection(db, 'intern_locations'), (snap) => {
    internLocations = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'th'));
    renderLocationsListInModal(); renderInternHeroCard(); renderSupervisorBackoffice();
  }, () => {});

  onSnapshot(collection(db, 'intern_profiles'), (snap) => {
    internProfiles = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.studentCode || a.fullName || '').localeCompare(b.studentCode || b.fullName || '', 'th'));
    updateRoleAndUI(); renderInternHeroCard(); renderMyOwnHistoryPanel(); renderSupervisorBackoffice();
  }, (err) => showFirestoreAlert(`ไม่สามารถโหลดรายชื่อนักศึกษาได้ (${err.message})`));

  onSnapshot(collection(db, 'intern_checkin_logs'), (snap) => {
    allCheckinLogs = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.checkInTimeMs || 0) - (a.checkInTimeMs || 0));
    renderInternHeroCard(); renderMyOwnHistoryPanel(); renderSupervisorBackoffice();
  }, (err) => showFirestoreAlert(`ไม่สามารถโหลดบันทึกเวลาฝึกงานได้ (${err.message})`));

  onSnapshot(collection(db, 'intern_leave_requests'), (snap) => {
    allLeaveRequests = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.toMillis ? b.createdAt.toMillis() : (b.reviewedAtMs || 0)) - (a.createdAt?.toMillis ? a.createdAt.toMillis() : (a.reviewedAtMs || 0)));
    renderInternHeroCard(); renderMyOwnHistoryPanel(); renderSupervisorBackoffice();
    if ($('manageLeavesModal')?.style.display === 'flex') renderManageLeavesList();
  }, () => {});

  onSnapshot(collection(db, 'intern_public_holidays'), (snap) => {
    publicHolidays = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.dateKey || '').localeCompare(b.dateKey || ''));
    renderInternHeroCard(); renderMyOwnHistoryPanel(); renderSupervisorBackoffice();
    if ($('manageHolidaysModal')?.style.display === 'flex') renderPublicHolidaysList();
  }, () => {});

  onSnapshot(collection(db, 'portal_services'), (snap) => {
    internServiceIds = snap.docs.filter(d => {
      const data = d.data();
      return (data.url || '').toLowerCase().includes('intern_checkin') || (data.title || '').includes('เช็คอินนักศึกษา') || (data.title || '').includes('นักศึกษาฝึกงาน');
    }).map(d => d.id);
    updateRoleAndUI();
  }, () => {});
}

// --- Event Listeners ---
function initEventListeners() {
  $('loginTriggerBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    if (isImpersonationActive()) { exitImpersonationAndReturnAdmin(); return; }
    localStorage.getItem('isInspectorLoggedIn') === 'true' ? handleLogoutFromPage() : (window.location.href = 'login.html');
  });

  document.querySelectorAll('#mainTabsBar .tab-btn').forEach(btn => btn.addEventListener('click', () => btn.getAttribute('data-tab') && switchMainTab(btn.getAttribute('data-tab'))));
  $('filterClassRoomSelect')?.addEventListener('change', (e) => { selectedDashboardClassRoom = e.target.value || 'ALL'; renderSupervisorBackoffice(); });

  // Off-days & Holidays
  ['openStudentOffDaysModalBtn', 'heroOffDaysBtn', 'myHistorySetOffDaysBtn'].forEach(id => $(id)?.addEventListener('click', openStudentOffDaysModal));
  ['closeStudentOffDaysModalX', 'cancelStudentOffDaysModalBtn'].forEach(id => $(id)?.addEventListener('click', () => setShow('studentOffDaysModal', 'none')));
  $('saveStudentOffDaysBtn')?.addEventListener('click', saveStudentOffDays);
  document.querySelectorAll('[data-preset-offdays]').forEach(btn => btn.addEventListener('click', () => {
    const preset = (btn.getAttribute('data-preset-offdays') || '').split(',').map(Number);
    document.querySelectorAll('#studentOffDaysCheckboxes input[type="checkbox"]').forEach(cb => cb.checked = preset.includes(Number(cb.value)));
  }));

  $('openManageHolidaysModalBtn')?.addEventListener('click', openManageHolidaysModal);
  ['closeManageHolidaysModalX', 'closeManageHolidaysModalBtn'].forEach(id => $(id)?.addEventListener('click', () => setShow('manageHolidaysModal', 'none')));
  $('syncThaiCalendarHolidaysBtn')?.addEventListener('click', syncThaiHolidaysFromCalendar);
  $('addCustomHolidayBtn')?.addEventListener('click', addCustomPublicHoliday);
  $('searchPublicHolidaysInput')?.addEventListener('input', renderPublicHolidaysList);
  $('publicHolidaysListContainer')?.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-del-holiday-id]');
    if (!delBtn || await blockIfImpersonating('ลบวันหยุดราชการ') || !canManageInterns()) return;
    const hId = delBtn.getAttribute('data-del-holiday-id');
    if (await showSystemDialog({ title: 'ยืนยันการลบวันหยุด', message: 'ต้องการลบวันหยุดนี้ออกจากระบบใช่หรือไม่?', type: 'danger', isConfirm: true, confirmText: 'ลบวันหยุด' })) {
      await deleteDoc(doc(db, 'intern_public_holidays', hId));
    }
  });

  // Leaves
  ['openRequestLeaveModalBtn', 'heroRequestLeaveBtn', 'myHistoryRequestLeaveBtn'].forEach(id => $(id)?.addEventListener('click', openRequestLeaveModal));
  ['closeRequestLeaveModalX', 'cancelRequestLeaveModalBtn'].forEach(id => $(id)?.addEventListener('click', () => setShow('requestLeaveModal', 'none')));
  $('submitLeaveRequestBtn')?.addEventListener('click', submitLeaveRequest);
  $('triggerLeaveAttachmentBtn')?.addEventListener('click', () => $('leaveAttachmentInput')?.click());
  $('leaveAttachmentInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      pendingLeaveAttachmentDataUrl = await compressSelfieImage(file);
      if ($('leaveAttachmentPreviewImg')) $('leaveAttachmentPreviewImg').src = pendingLeaveAttachmentDataUrl;
      setShow('leaveAttachmentPreviewBox', 'block'); setShow('clearLeaveAttachmentBtn', 'inline-flex');
    } catch (err) { await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' }); }
  });
  $('clearLeaveAttachmentBtn')?.addEventListener('click', () => {
    pendingLeaveAttachmentDataUrl = ''; setVal('leaveAttachmentInput', ''); setShow('leaveAttachmentPreviewBox', 'none'); setShow('clearLeaveAttachmentBtn', 'none');
  });

  $('openManageLeavesModalBtn')?.addEventListener('click', openManageLeavesModal);
  ['closeManageLeavesModalX', 'closeManageLeavesModalBtn'].forEach(id => $(id)?.addEventListener('click', () => setShow('manageLeavesModal', 'none')));
  $('filterManageLeaveStatusSelect')?.addEventListener('change', renderManageLeavesList);
  $('manageLeavesListContainer')?.addEventListener('click', async (e) => {
    const app = e.target.closest('[data-approve-leave-id]'), rej = e.target.closest('[data-reject-leave-id]'), del = e.target.closest('[data-del-leave-id]');
    if (app) return handleReviewLeaveRequest(app.getAttribute('data-approve-leave-id'), 'APPROVED');
    if (rej) return handleReviewLeaveRequest(rej.getAttribute('data-reject-leave-id'), 'REJECTED');
    if (del && !(await blockIfImpersonating('ลบรายการลา')) && canManageInterns()) {
      if (await showSystemDialog({ title: 'ยืนยันการลบรายการลา', message: 'ต้องการลบรายการแจ้งลานี้ใช่หรือไม่?', type: 'danger', isConfirm: true, confirmText: 'ลบรายการ' })) {
        await deleteDoc(doc(db, 'intern_leave_requests', del.getAttribute('data-del-leave-id')));
        renderManageLeavesList();
      }
    }
  });
  $('myOwnLeaveRequestsContainer')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-cancel-own-leave-id]');
    if (!btn || await blockIfImpersonating('ยกเลิกคำขอลา')) return;
    if (await showSystemDialog({ title: 'ยืนยันการยกเลิกคำขอลา', message: 'ต้องการยกเลิกคำขอลาฝึกงานรายการนี้ใช่หรือไม่?', type: 'warning', isConfirm: true, confirmText: 'ยกเลิกคำขอลา' })) {
      await deleteDoc(doc(db, 'intern_leave_requests', btn.getAttribute('data-cancel-own-leave-id')));
    }
  });

  // Check-in / Check-out
  $('openCheckinModalBtn')?.addEventListener('click', () => openCheckinActionModal());
  $('heroCheckInBtn')?.addEventListener('click', () => openCheckinActionModal('checkin'));
  $('heroCheckOutBtn')?.addEventListener('click', () => openCheckinActionModal('checkout'));
  ['closeCheckinModalX', 'cancelCheckinModalBtn'].forEach(id => $(id)?.addEventListener('click', closeCheckinActionModal));
  $('checkinTargetLocationSelect')?.addEventListener('change', (e) => {
    activeCheckinLocationId = e.target.value || ''; updateCheckinModalRuleUI();
    if (currentGpsCoords) updateGpsDistanceDisplayFromCoords(currentGpsCoords);
    renderCheckinGpsMap(true);
  });
  $('refreshGpsBtn')?.addEventListener('click', () => startCheckinLiveGpsWatch(true));
  $('triggerSelfieBtn')?.addEventListener('click', () => $('checkinSelfieInput')?.click());
  $('checkinSelfieInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      pendingSelfieDataUrl = await compressSelfieImage(file);
      if ($('selfiePreviewImg')) $('selfiePreviewImg').src = pendingSelfieDataUrl;
      setShow('selfiePreviewBox', 'block'); setShow('clearSelfieBtn', 'inline-flex');
    } catch (err) { await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' }); }
  });
  $('clearSelfieBtn')?.addEventListener('click', () => { pendingSelfieDataUrl = ''; setVal('checkinSelfieInput', ''); setShow('selfiePreviewBox', 'none'); setShow('clearSelfieBtn', 'none'); });
  $('submitCheckinActionBtn')?.addEventListener('click', submitCheckinOrCheckout);

  // ClassRooms & Locations
  bindAutoFormatClassRoomInput($('crNameInput'));
  bindAutoFormatClassRoomInput($('profClassRoomInput'));
  $('openManageClassRoomsModalBtn')?.addEventListener('click', openManageClassRoomsModal);
  ['closeManageClassRoomsModalX', 'closeManageClassRoomsModalBtn'].forEach(id => $(id)?.addEventListener('click', () => setShow('manageClassRoomsModal', 'none')));
  $('resetClassRoomFormBtn')?.addEventListener('click', () => populateClassRoomForm(null));
  $('addCrAdvisorBtn')?.addEventListener('click', () => {
    const sel = $('crAdvisorSelect'), uid = sel?.value || '';
    if (!uid) return;
    const name = sel.options[sel.selectedIndex]?.getAttribute('data-name') || uid;
    if (!editingClassRoomAdvisorUids.includes(uid)) { editingClassRoomAdvisorUids.push(uid); editingClassRoomAdvisorNames.push(name); renderSelectedClassRoomAdvisorsChips(); }
    sel.value = ''; resetSelectSearch(sel);
  });
  $('selectedCrAdvisorsChips')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-cr-advisor-idx]');
    const idx = btn ? parseInt(btn.getAttribute('data-remove-cr-advisor-idx'), 10) : NaN;
    if (!isNaN(idx)) { editingClassRoomAdvisorUids.splice(idx, 1); editingClassRoomAdvisorNames.splice(idx, 1); renderSelectedClassRoomAdvisorsChips(); }
  });
  $('saveClassRoomBtn')?.addEventListener('click', async () => {
    if (await blockIfImpersonating('บันทึกห้องเรียน') || !canManageInterns()) return;
    const name = formatClassRoomString(getVal('crNameInput').trim()).replace(/[-/]$/, '');
    if (!name) { await showSystemDialog({ title: 'ข้อมูลไม่ครบถ้วน', message: 'กรุณาระบุรหัสห้องเรียนครับ', type: 'warning' }); return; }
    const payload = { name, department: getVal('crDepartmentInput').trim(), advisorUids: editingClassRoomAdvisorUids, advisorNames: editingClassRoomAdvisorNames, updatedAt: serverTimestamp() };
    try {
      if (editingClassRoomId) await updateDoc(doc(db, 'intern_class_rooms', editingClassRoomId), payload);
      else await addDoc(collection(db, 'intern_class_rooms'), { ...payload, createdAt: serverTimestamp() });
      populateClassRoomForm(null);
      await showSystemDialog({ title: 'บันทึกห้องเรียนสำเร็จ', message: `บันทึกข้อมูลห้อง "${name}" เรียบร้อยแล้ว`, type: 'success' });
    } catch (err) { await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' }); }
  });
  $('classRoomsListContainer')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-cr-id]'), delBtn = e.target.closest('[data-del-cr-id]');
    if (editBtn) { const cr = internClassRooms.find(c => c.id === editBtn.getAttribute('data-edit-cr-id')); if (cr) populateClassRoomForm(cr); return; }
    if (delBtn && !(await blockIfImpersonating('ลบห้องเรียน'))) {
      const crId = delBtn.getAttribute('data-del-cr-id');
      if (await showSystemDialog({ title: 'ยืนยันการลบห้องเรียน', message: 'ต้องการลบห้องเรียนนี้ใช่หรือไม่?', type: 'danger', isConfirm: true, confirmText: 'ลบห้องเรียน' })) {
        await deleteDoc(doc(db, 'intern_class_rooms', crId));
        if (editingClassRoomId === crId) populateClassRoomForm(null);
      }
    }
  });

  $('openManageLocationsModalBtn')?.addEventListener('click', openManageLocationsModal);
  const closeLocModal = () => { stopLocationEditorLiveTrack(); setShow('manageLocationsModal', 'none'); };
  ['closeManageLocationsModalX', 'closeManageLocationsModalBtn'].forEach(id => $(id)?.addEventListener('click', closeLocModal));
  $('resetLocationFormBtn')?.addEventListener('click', () => populateLocationForm(null));
  $('locRadiusSlider')?.addEventListener('input', (e) => { setVal('locRadiusInput', e.target.value); syncLocationEditorMapFromInputs(); });
  ['locRadiusInput', 'locLatInput', 'locLngInput'].forEach(id => $(id)?.addEventListener('change', syncLocationEditorMapFromInputs));
  $('locToggleLiveTrackBtn')?.addEventListener('click', toggleLocationEditorLiveTrack);
  $('locUseCurrentGpsBtn')?.addEventListener('click', () => {
    stopLocationEditorLiveTrack();
    navigator.geolocation?.getCurrentPosition((pos) => { setVal('locLatInput', pos.coords.latitude.toFixed(6)); setVal('locLngInput', pos.coords.longitude.toFixed(6)); syncLocationEditorMapFromInputs(); }, (err) => showSystemDialog({ title: 'ไม่พบพิกัด', message: err.message, type: 'warning' }), { enableHighAccuracy: true, timeout: 10000 });
  });
  $('saveLocationBtn')?.addEventListener('click', async () => {
    if (await blockIfImpersonating('บันทึกสถานที่ฝึกงาน') || !canManageInterns()) return;
    const name = getVal('locNameInput').trim();
    if (!name) { await showSystemDialog({ title: 'ข้อมูลไม่ครบถ้วน', message: 'กรุณาระบุชื่อสถานที่ฝึกงานครับ', type: 'warning' }); return; }
    const latRaw = getVal('locLatInput'), lngRaw = getVal('locLngInput');
    const payload = {
      name, startTime: getVal('locStartTimeInput', '08:30'), endTime: getVal('locEndTimeInput', '16:30'),
      requireGps: $('locRequireGpsCheckbox')?.checked !== false, requireSelfie: $('locRequireSelfieCheckbox')?.checked === true, requireNote: $('locRequireNoteCheckbox')?.checked === true,
      lat: latRaw !== '' ? parseFloat(latRaw) : null, lng: lngRaw !== '' ? parseFloat(lngRaw) : null, radiusMeters: parseInt(getVal('locRadiusInput', '300'), 10) || 300, updatedAt: serverTimestamp()
    };
    try {
      if (editingLocationId) await updateDoc(doc(db, 'intern_locations', editingLocationId), payload);
      else await addDoc(collection(db, 'intern_locations'), { ...payload, createdAt: serverTimestamp() });
      populateLocationForm(null);
      await showSystemDialog({ title: 'บันทึกสถานที่สำเร็จ', message: `บันทึกข้อมูล "${name}" เรียบร้อยแล้ว`, type: 'success' });
    } catch (err) { await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' }); }
  });
  $('locationsListContainer')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-loc-id]'), delBtn = e.target.closest('[data-del-loc-id]');
    if (editBtn) { const loc = internLocations.find(l => l.id === editBtn.getAttribute('data-edit-loc-id')); if (loc) populateLocationForm(loc); return; }
    if (delBtn && !(await blockIfImpersonating('ลบสถานที่ฝึกงาน'))) {
      const locId = delBtn.getAttribute('data-del-loc-id');
      if (await showSystemDialog({ title: 'ยืนยันการลบสถานที่', message: 'ต้องการลบสถานที่นี้ใช่หรือไม่?', type: 'danger', isConfirm: true, confirmText: 'ลบสถานที่' })) {
        await deleteDoc(doc(db, 'intern_locations', locId));
        if (editingLocationId === locId) populateLocationForm(null);
      }
    }
  });

  // Intern Profiles & Roster Actions
  $('openAddInternModalBtn')?.addEventListener('click', () => openInternProfileModal(null));
  ['closeInternProfileModalX', 'cancelInternProfileModalBtn'].forEach(id => $(id)?.addEventListener('click', () => setShow('internProfileModal', 'none')));
  $('saveInternProfileBtn')?.addEventListener('click', saveInternProfile);
  $('profSupervisorMemberSelect')?.addEventListener('change', (e) => { if (e.target.value) setVal('profSupervisorInput', e.target.value); });
  $('profLinkedUidSelect')?.addEventListener('change', (e) => {
    const name = e.target.options[e.target.selectedIndex]?.getAttribute('data-name') || '';
    if (name && !getVal('profFullNameInput').trim()) setVal('profFullNameInput', name);
  });

  $('internRosterGroupedContainer')?.addEventListener('click', async (e) => {
    const viewBtn = e.target.closest('[data-view-intern-id]');
    const printBtn = e.target.closest('[data-print-intern-id]');
    const csvBtn = e.target.closest('[data-export-intern-csv-id]');
    const editBtn = e.target.closest('[data-edit-intern-id]');
    const delBtn = e.target.closest('[data-del-intern-id]');

    if (viewBtn) return openInternDetailModal(viewBtn.getAttribute('data-view-intern-id'));
    if (printBtn) return openPrintTimesheetModal(printBtn.getAttribute('data-print-intern-id'));
    if (csvBtn) return exportSingleInternCsv(csvBtn.getAttribute('data-export-intern-csv-id'));
    if (editBtn) return openInternProfileModal(editBtn.getAttribute('data-edit-intern-id'));
    if (delBtn && !(await blockIfImpersonating('ลบข้อมูลนักศึกษา')) && canManageInterns()) {
      const profId = delBtn.getAttribute('data-del-intern-id');
      if (await showSystemDialog({ title: 'ยืนยันการลบข้อมูลนักศึกษา', message: 'ต้องการลบข้อมูลนักศึกษารายนี้ออกจากทะเบียนใช่หรือไม่?', type: 'danger', isConfirm: true, confirmText: 'ลบข้อมูล' })) {
        await deleteDoc(doc(db, 'intern_profiles', profId));
      }
    }
  });

  // Daily Status & Detail Modal Actions
  const handleCardActions = async (e, closeDetailFirst = false) => {
    const editLog = e.target.closest('[data-edit-log-id]'), delLog = e.target.closest('[data-del-log-id]'), editProf = e.target.closest('[data-edit-daily-prof-id]');
    const appLv = e.target.closest('[data-approve-leave-id]'), rejLv = e.target.closest('[data-reject-leave-id]'), delLv = e.target.closest('[data-del-leave-id]');
    if (editLog) { if (closeDetailFirst) setShow('internDetailModal', 'none'); return openEditCheckinLogModal(editLog.getAttribute('data-edit-log-id')); }
    if (delLog) { if (closeDetailFirst) setShow('internDetailModal', 'none'); return handleDeleteCheckinLog(delLog.getAttribute('data-del-log-id')); }
    if (editProf) return openEditDailyStatusByProfileModal(editProf.getAttribute('data-edit-daily-prof-id'), editProf.getAttribute('data-edit-daily-date'));
    if (appLv) { await handleReviewLeaveRequest(appLv.getAttribute('data-approve-leave-id'), 'APPROVED'); if (closeDetailFirst) setShow('internDetailModal', 'none'); return; }
    if (rejLv) { await handleReviewLeaveRequest(rejLv.getAttribute('data-reject-leave-id'), 'REJECTED'); if (closeDetailFirst) setShow('internDetailModal', 'none'); return; }
    if (delLv && !(await blockIfImpersonating('ลบรายการลา')) && canManageInterns()) {
      if (await showSystemDialog({ title: 'ยืนยันการลบรายการลา', message: 'ต้องการลบรายการแจ้งลานี้ใช่หรือไม่?', type: 'danger', isConfirm: true, confirmText: 'ลบรายการ' })) {
        await deleteDoc(doc(db, 'intern_leave_requests', delLv.getAttribute('data-del-leave-id')));
        if (closeDetailFirst) setShow('internDetailModal', 'none');
      }
    }
  };
  $('dailyCheckinListContainer')?.addEventListener('click', (e) => handleCardActions(e, false));
  $('internDetailModalBody')?.addEventListener('click', (e) => handleCardActions(e, true));

  // Edit & Retro Modals
  $('editLogLateStatusSelect')?.addEventListener('change', syncEditLogStatusFieldsUI);
  ['closeEditCheckinLogModalX', 'cancelEditCheckinLogModalBtn'].forEach(id => $(id)?.addEventListener('click', () => { editingCheckinLogId = null; editingDailyStatusContext = null; setShow('editCheckinLogModal', 'none'); }));
  $('saveEditLogBtn')?.addEventListener('click', saveEditedCheckinLog);
  $('deleteEditLogBtn')?.addEventListener('click', () => editingCheckinLogId && handleDeleteCheckinLog(editingCheckinLogId));

  ['openRetroCheckinModalBtn', 'tabAddRetroLogBtn'].forEach(id => $(id)?.addEventListener('click', () => openRetroCheckinLogModal()));
  $('retroRecordTypeSelect')?.addEventListener('change', syncRetroRecordTypeUI);
  $('retroDateInput')?.addEventListener('change', (e) => { if (!getVal('retroLeaveEndDateInput') || getVal('retroLeaveEndDateInput') < e.target.value) setVal('retroLeaveEndDateInput', e.target.value); });
  ['closeRetroCheckinLogModalX', 'cancelRetroCheckinLogModalBtn'].forEach(id => $(id)?.addEventListener('click', () => setShow('retroCheckinLogModal', 'none')));
  $('saveRetroLogBtn')?.addEventListener('click', saveRetroCheckinLog);
  $('retroInternSelect')?.addEventListener('change', (e) => {
    const prof = internProfiles.find(p => p.id === e.target.value);
    if (!prof) return;
    const cfg = getEffectiveLocationConfig(prof.locationId || '');
    setVal('retroCheckInTimeInput', cfg.startTime || '08:30'); setVal('retroCheckOutTimeInput', cfg.endTime || '16:30');
  });

  // Filters, Config, Permissions & Print
  const filterDate = $('filterLogDateInput');
  if (filterDate) { filterDate.value = getTodayDateKey(); filterDate.addEventListener('change', renderSupervisorBackoffice); }
  $('resetLogDateTodayBtn')?.addEventListener('click', () => { setVal('filterLogDateInput', getTodayDateKey()); renderSupervisorBackoffice(); });
  ['searchDailyLogsInput', 'searchRosterInput'].forEach(id => $(id)?.addEventListener('input', renderSupervisorBackoffice));

  $('filterMyHistoryMonthInput')?.addEventListener('change', renderMyOwnHistoryPanel);
  $('filterMyHistoryStatusSelect')?.addEventListener('change', renderMyOwnHistoryPanel);
  $('resetMyHistoryFilterBtn')?.addEventListener('click', () => { setVal('filterMyHistoryMonthInput', ''); setVal('filterMyHistoryStatusSelect', 'ALL'); resetSelectSearch($('filterMyHistoryStatusSelect')); renderMyOwnHistoryPanel(); });
  $('printMyOwnTimesheetBtn')?.addEventListener('click', () => { const p = getCurrentUserInternProfile(); if (p) openPrintTimesheetModal(p.id); });

  $('openCheckinConfigModalBtn')?.addEventListener('click', async () => {
    if (!isGlobalSupervisor() || await blockIfImpersonating('ตั้งค่าส่วนกลาง')) return;
    setVal('cfgStartTimeInput', checkinConfig.startTime || '08:30'); setVal('cfgEndTimeInput', checkinConfig.endTime || '16:30');
    if ($('cfgRequireGpsCheckbox')) $('cfgRequireGpsCheckbox').checked = checkinConfig.requireGps !== false;
    if ($('cfgRequireSelfieCheckbox')) $('cfgRequireSelfieCheckbox').checked = checkinConfig.requireSelfie === true;
    if ($('cfgRequireNoteCheckbox')) $('cfgRequireNoteCheckbox').checked = checkinConfig.requireNote === true;
    setVal('cfgLatInput', checkinConfig.lat ?? ''); setVal('cfgLngInput', checkinConfig.lng ?? ''); setVal('cfgRadiusMetersInput', checkinConfig.radiusMeters || 300);
    setShow('checkinConfigModal', 'flex');
  });
  ['closeCheckinConfigModalX', 'cancelCheckinConfigModalBtn'].forEach(id => $(id)?.addEventListener('click', () => setShow('checkinConfigModal', 'none')));
  $('captureCurrentGpsForConfigBtn')?.addEventListener('click', () => {
    navigator.geolocation?.getCurrentPosition((pos) => { setVal('cfgLatInput', pos.coords.latitude.toFixed(6)); setVal('cfgLngInput', pos.coords.longitude.toFixed(6)); }, (err) => showSystemDialog({ title: 'ไม่พบพิกัด', message: err.message, type: 'warning' }), { enableHighAccuracy: true, timeout: 10000 });
  });
  $('saveCheckinConfigBtn')?.addEventListener('click', async () => {
    if (!isGlobalSupervisor() || await blockIfImpersonating('บันทึกการตั้งค่า')) return;
    const latRaw = getVal('cfgLatInput'), lngRaw = getVal('cfgLngInput');
    try {
      await setDoc(doc(db, 'intern_checkin_settings', 'general'), {
        startTime: getVal('cfgStartTimeInput', '08:30'), endTime: getVal('cfgEndTimeInput', '16:30'),
        requireGps: $('cfgRequireGpsCheckbox')?.checked !== false, requireSelfie: $('cfgRequireSelfieCheckbox')?.checked === true, requireNote: $('cfgRequireNoteCheckbox')?.checked === true,
        lat: latRaw !== '' ? parseFloat(latRaw) : null, lng: lngRaw !== '' ? parseFloat(lngRaw) : null, radiusMeters: parseInt(getVal('cfgRadiusMetersInput', '300'), 10) || 300, updatedAt: serverTimestamp()
      }, { merge: true });
      setShow('checkinConfigModal', 'none');
      await showSystemDialog({ title: 'บันทึกสำเร็จ', message: 'บันทึกการตั้งค่าส่วนกลางเรียบร้อยแล้ว', type: 'success' });
    } catch (err) { await showSystemDialog({ title: 'เกิดข้อผิดพลาด', message: err.message, type: 'danger' }); }
  });

  $('openPermissionsModalBtn')?.addEventListener('click', openPermissionsModal);
  ['closePermissionsModalX', 'closePermissionsModalBtn'].forEach(id => $(id)?.addEventListener('click', () => setShow('permissionsModal', 'none')));
  $('searchPermUsersInput')?.addEventListener('input', renderPermissionsUserList);
  $('systemUsersPermList')?.addEventListener('change', async (e) => {
    const cb = e.target.closest('input[type="checkbox"][data-perm-uid]');
    if (!cb || !isAdminUser()) return;
    const uid = cb.getAttribute('data-perm-uid'), name = cb.getAttribute('data-perm-name');
    if (cb.checked) { if (!authorizedUids.includes(uid)) authorizedUids.push(uid); if (name && !authorizedNames.includes(name)) authorizedNames.push(name); }
    else { authorizedUids = authorizedUids.filter(id => id !== uid); authorizedNames = authorizedNames.filter(n => n !== name); }
    await setDoc(doc(db, 'intern_checkin_settings', 'permissions'), { authorizedUids, authorizedNames, updatedAt: serverTimestamp() }, { merge: true });
  });

  ['closeInternDetailModalX', 'closeInternDetailModalBtn'].forEach(id => $(id)?.addEventListener('click', () => setShow('internDetailModal', 'none')));
  ['closePrintModalX', 'closePrintModalBtn'].forEach(id => $(id)?.addEventListener('click', () => setShow('printModal', 'none')));
  $('triggerPrintBtn')?.addEventListener('click', () => window.print());
  $('exportAllCsvBtn')?.addEventListener('click', exportAllLogsToCsv);
}

// --- Auth State Observer ---
function initAuthObserver() {
  if (!auth) return;
  onAuthStateChanged(auth, async (user) => {
    if (authGraceTimer) { clearTimeout(authGraceTimer); authGraceTimer = null; }
    if (user) {
      isAuthReadyChecked = true;
      currentUserUid = user.uid;
      if (isImpersonationActive()) { await updateRoleAndUI(); return; }
      if (unsubscribeUserDoc) unsubscribeUserDoc();

      const applyFallbackUser = async () => {
        const fallbackName = localStorage.getItem('inspectorName') || user.displayName || user.email || 'ผู้ใช้งาน';
        localStorage.setItem('isInspectorLoggedIn', 'true');
        localStorage.setItem('inspectorName', fallbackName);
        if (!localStorage.getItem('userRole') || localStorage.getItem('userRole') === 'guest') localStorage.setItem('userRole', 'user');
        localStorage.setItem('isApproved', 'true');
        await updateRoleAndUI();
      };

      unsubscribeUserDoc = onSnapshot(doc(db, 'users', user.uid), async (snap) => {
        if (isImpersonationActive()) return;
        if (snap.exists()) {
          const data = snap.data();
          if (data.isSuspended === true && !isHandlingSuspension) {
            isHandlingSuspension = true; await signOut(auth); localStorage.clear(); window.location.href = 'login.html'; return;
          }
          localStorage.setItem('isInspectorLoggedIn', 'true');
          localStorage.setItem('inspectorName', data.fullName || data.name || data.username || user.displayName || user.email || 'ผู้ใช้งาน');
          localStorage.setItem('userRole', data.role || 'user');
          localStorage.setItem('isApproved', data.isApproved === true || data.role === 'admin' ? 'true' : 'false');
          localStorage.setItem('userPermissions', JSON.stringify(data.permissions || {}));
          Array.isArray(data.allowedServices) ? localStorage.setItem('allowedServices', JSON.stringify(data.allowedServices)) : localStorage.removeItem('allowedServices');
          await updateRoleAndUI();
        } else {
          await applyFallbackUser();
        }
      }, () => applyFallbackUser());
    } else {
      currentUserUid = '';
      if (isImpersonationActive()) { await updateRoleAndUI(); return; }
      if (!isAuthReadyChecked) authGraceTimer = setTimeout(async () => { isAuthReadyChecked = true; await updateRoleAndUI(); }, 1200);
      else await updateRoleAndUI();
    }
  });
}
// --- Bulk Select & Bulk Delete System (เลือกลบหลายรายการพร้อมกัน) ---
let activeDetailProfId = '';
let pendingBulkDeleteScope = '';
let pendingBulkDeleteItems = [];

const bulkSelectState = {
  roster: { isSelecting: false, selected: new Map() },
  dailyLogs: { isSelecting: false, selected: new Map() },
  myLeaves: { isSelecting: false, selected: new Map() },
  myLogs: { isSelecting: false, selected: new Map() },
  classRooms: { isSelecting: false, selected: new Map() },
  locations: { isSelecting: false, selected: new Map() },
  internDetail: { isSelecting: false, selected: new Map() },
  manageLeaves: { isSelecting: false, selected: new Map() },
  holidays: { isSelecting: false, selected: new Map() }
};

const BULK_SCOPE_CONFIG = {
  roster: {
    categoryLabel: 'รายชื่อนักศึกษาฝึกงาน',
    containerId: 'internRosterGroupedContainer',
    supervisorOnly: true,
    extractItems(container) {
      const items = [];
      container.querySelectorAll('.room-group-box').forEach(box => {
        const table = box.querySelector('table.data-table');
        if (!table) return;
        const headRow = table.querySelector('thead tr');
        if (headRow && !headRow.querySelector('.bulk-th-col')) {
          const th = document.createElement('th');
          th.className = 'bulk-th-col';
          th.style.cssText = 'width: 38px; text-align: center;';
          th.textContent = 'เลือก';
          headRow.prepend(th);
        }
        table.querySelectorAll('tbody tr').forEach(tr => {
          const profId = tr.querySelector('[data-view-intern-id]')?.getAttribute('data-view-intern-id');
          if (!profId) return;
          const prof = internProfiles.find(p => p.id === profId);
          const label = prof
            ? `${prof.studentCode ? `[${prof.studentCode}] ` : ''}${prof.fullName}${prof.classRoom ? ` (ห้อง ${prof.classRoom})` : ''}`
            : `นักศึกษารหัสอ้างอิง ${profId}`;
          items.push({ rowEl: tr, isTableRow: true, collection: 'intern_profiles', id: profId, label });
        });
      });
      return items;
    }
  },
  dailyLogs: {
    categoryLabel: 'รายการลงเวลา / การลาประจำวัน',
    containerId: 'dailyCheckinListContainer',
    supervisorOnly: true,
    extractItems(container) {
      const items = [];
      container.querySelectorAll(':scope > .modal-sub-box').forEach(card => {
        const logId = card.querySelector('[data-del-log-id]')?.getAttribute('data-del-log-id');
        if (logId) {
          const log = allCheckinLogs.find(l => l.id === logId);
          const label = log
            ? `[ลงเวลา] ${log.internName}${log.classRoom ? ` (${log.classRoom})` : ''} — ${formatThaiDateKey(log.dateKey)} เวลาเข้า ${formatTimeFromMs(log.checkInTimeMs)}`
            : `รายการลงเวลา (${logId})`;
          items.push({ rowEl: card, collection: 'intern_checkin_logs', id: logId, label });
          return;
        }
        const lvId = card.querySelector('[data-del-leave-id]')?.getAttribute('data-del-leave-id');
        if (lvId) {
          const lv = allLeaveRequests.find(item => item.id === lvId);
          const label = lv
            ? `[การลา] ${lv.internName}${lv.classRoom ? ` (${lv.classRoom})` : ''} — ${lv.leaveType} (${formatThaiDateKey(lv.startDateKey)} - ${formatThaiDateKey(lv.endDateKey)})`
            : `รายการแจ้งลา (${lvId})`;
          items.push({ rowEl: card, collection: 'intern_leave_requests', id: lvId, label });
        }
      });
      return items;
    }
  },
  myLeaves: {
    categoryLabel: 'คำขอลาฝึกงานของฉัน',
    containerId: 'myOwnLeaveRequestsContainer',
    supervisorOnly: false,
    extractItems(container) {
      const myLeaves = getMyLeaveRequests();
      const canAll = hasSupervisorManageAccess();
      const items = [];
      container.querySelectorAll(':scope > .modal-sub-box').forEach((card, idx) => {
        const lv = myLeaves[idx];
        if (!lv) return;
        if (!canAll && !isLeaveStatusPending(lv.status)) return;
        const label = `${lv.leaveType} — ${formatThaiDateKey(lv.startDateKey)} ถึง ${formatThaiDateKey(lv.endDateKey)} (${lv.reason || '-'})`;
        items.push({ rowEl: card, collection: 'intern_leave_requests', id: lv.id, label });
      });
      return items;
    }
  },
  myLogs: {
    categoryLabel: 'ประวัติการลงเวลาของฉัน',
    containerId: 'myOwnCheckinLogsContainer',
    supervisorOnly: true,
    extractItems(container) {
      const monthFilter = getVal('filterMyHistoryMonthInput').trim();
      const statusFilter = getVal('filterMyHistoryStatusSelect', 'ALL');
      const filteredLogs = getMyCheckinLogs().filter(l =>
        (!monthFilter || (l.dateKey || '').startsWith(monthFilter)) &&
        (statusFilter !== 'ONTIME' || !l.isLate) &&
        (statusFilter !== 'LATE' || l.isLate) &&
        (statusFilter !== 'NO_OUT' || !l.checkOutTimeMs)
      );
      const items = [];
      container.querySelectorAll(':scope > .modal-sub-box').forEach((card, idx) => {
        const log = filteredLogs[idx];
        if (!log) return;
        const label = `วันที่ ${formatThaiDateKey(log.dateKey)} — เข้า ${formatTimeFromMs(log.checkInTimeMs)}${log.checkOutTimeMs ? ` / ออก ${formatTimeFromMs(log.checkOutTimeMs)}` : ''}`;
        items.push({ rowEl: card, collection: 'intern_checkin_logs', id: log.id, label });
      });
      return items;
    }
  },
  classRooms: {
    categoryLabel: 'รายชื่อห้องเรียน',
    containerId: 'classRoomsListContainer',
    supervisorOnly: true,
    extractItems(container) {
      const items = [];
      container.querySelectorAll(':scope > .modal-sub-box').forEach(card => {
        const crId = card.querySelector('[data-edit-cr-id]')?.getAttribute('data-edit-cr-id');
        if (!crId) return;
        const cr = internClassRooms.find(c => c.id === crId);
        const label = cr ? `ห้องเรียน ${cr.name}${cr.department ? ` (${cr.department})` : ''}` : `ห้องเรียน (${crId})`;
        items.push({ rowEl: card, collection: 'intern_class_rooms', id: crId, label });
      });
      return items;
    }
  },
  locations: {
    categoryLabel: 'สถานที่ฝึกงาน (GPS)',
    containerId: 'locationsListContainer',
    supervisorOnly: true,
    extractItems(container) {
      const items = [];
      container.querySelectorAll(':scope > .modal-sub-box').forEach(card => {
        const locId = card.querySelector('[data-edit-loc-id]')?.getAttribute('data-edit-loc-id');
        if (!locId) return;
        const loc = internLocations.find(l => l.id === locId);
        const label = loc ? `สถานที่ฝึกงาน: ${loc.name}` : `สถานที่ฝึกงาน (${locId})`;
        items.push({ rowEl: card, collection: 'intern_locations', id: locId, label });
      });
      return items;
    }
  },
  internDetail: {
    categoryLabel: 'ประวัติการลงเวลาและการลารายบุคคล',
    containerId: 'internDetailModalBody',
    supervisorOnly: true,
    extractItems(container) {
      const items = [];
      container.querySelectorAll('.modal-sub-box').forEach(card => {
        const lvId = card.querySelector('[data-del-leave-id]')?.getAttribute('data-del-leave-id');
        if (lvId) {
          const lv = allLeaveRequests.find(item => item.id === lvId);
          const label = lv
            ? `[การลา] ${lv.leaveType} — ${formatThaiDateKey(lv.startDateKey)} ถึง ${formatThaiDateKey(lv.endDateKey)}`
            : `รายการแจ้งลา (${lvId})`;
          items.push({ rowEl: card, collection: 'intern_leave_requests', id: lvId, label });
          return;
        }
        const logId = card.querySelector('[data-del-log-id]')?.getAttribute('data-del-log-id');
        if (logId) {
          const log = allCheckinLogs.find(l => l.id === logId);
          const label = log
            ? `[ลงเวลา] วันที่ ${formatThaiDateKey(log.dateKey)} — เข้า ${formatTimeFromMs(log.checkInTimeMs)}${log.checkOutTimeMs ? ` / ออก ${formatTimeFromMs(log.checkOutTimeMs)}` : ''}`
            : `รายการลงเวลา (${logId})`;
          items.push({ rowEl: card, collection: 'intern_checkin_logs', id: logId, label });
        }
      });
      return items;
    }
  },
  manageLeaves: {
    categoryLabel: 'รายการแจ้งลาฝึกงาน',
    containerId: 'manageLeavesListContainer',
    supervisorOnly: true,
    extractItems(container) {
      const items = [];
      container.querySelectorAll(':scope > .modal-sub-box').forEach(card => {
        const lvId = card.querySelector('[data-del-leave-id]')?.getAttribute('data-del-leave-id');
        if (!lvId) return;
        const lv = allLeaveRequests.find(item => item.id === lvId);
        const label = lv
          ? `${lv.internName}${lv.classRoom ? ` (${lv.classRoom})` : ''} — ${lv.leaveType} (${formatThaiDateKey(lv.startDateKey)} - ${formatThaiDateKey(lv.endDateKey)})`
          : `รายการแจ้งลา (${lvId})`;
        items.push({ rowEl: card, collection: 'intern_leave_requests', id: lvId, label });
      });
      return items;
    }
  },
  holidays: {
    categoryLabel: 'วันหยุดราชการในปฏิทินระบบ',
    containerId: 'publicHolidaysListContainer',
    supervisorOnly: true,
    extractItems(container) {
      const items = [];
      container.querySelectorAll(':scope > .modal-sub-box').forEach(card => {
        const hId = card.querySelector('[data-del-holiday-id]')?.getAttribute('data-del-holiday-id');
        if (!hId) return;
        const h = publicHolidays.find(item => item.id === hId);
        const label = h ? `${formatThaiDateKey(h.dateKey)} — ${h.name} (${h.type || 'วันหยุดราชการ'})` : `วันหยุด (${hId})`;
        items.push({ rowEl: card, collection: 'intern_public_holidays', id: hId, label });
      });
      return items;
    }
  }
};

function syncBulkSupervisorBarsVisibility() {
  const canSup = hasSupervisorManageAccess();
  document.querySelectorAll('.supervisor-bulk-only').forEach(bar => {
    bar.style.display = canSup ? 'flex' : 'none';
  });
  if (!canSup) {
    Object.keys(BULK_SCOPE_CONFIG).forEach(scope => {
      if (BULK_SCOPE_CONFIG[scope].supervisorOnly && bulkSelectState[scope]?.isSelecting) {
        exitBulkSelectionMode(scope);
      }
    });
  }
}

function updateBulkActionBarUI(scope) {
  const bar = document.querySelector(`.bulk-action-bar[data-bulk-scope="${scope}"]`);
  const st = bulkSelectState[scope];
  if (!bar || !st) return;

  const leftBox = bar.querySelector('.bulk-bar-left');
  const controlsBox = bar.querySelector('.bulk-selection-controls');
  const countBadge = bar.querySelector('.bulk-selected-count');
  const deleteBtn = bar.querySelector('.bulk-delete-trigger-btn');
  const deleteBtnCount = bar.querySelector('.bulk-delete-btn-count');
  const selectedSize = st.selected.size;

  bar.classList.toggle('is-selecting', st.isSelecting);
  if (leftBox) leftBox.style.display = st.isSelecting ? 'none' : 'flex';
  if (controlsBox) controlsBox.style.display = st.isSelecting ? 'flex' : 'none';
  if (countBadge) countBadge.textContent = `เลือกแล้ว ${selectedSize} รายการ`;
  if (deleteBtnCount) deleteBtnCount.textContent = String(selectedSize);
  if (deleteBtn) deleteBtn.disabled = selectedSize === 0;
}

function syncBulkCheckboxesForScope(scope) {
  const cfg = BULK_SCOPE_CONFIG[scope];
  const st = bulkSelectState[scope];
  if (!cfg || !st) return;

  const container = $(cfg.containerId);
  if (!container) return;

  // ล้าง checkbox เดิมก่อนเรนเดอร์ใหม่ตามสถานะปัจจุบัน
  container.querySelectorAll('.bulk-th-col, .bulk-td-col, .bulk-item-checkbox').forEach(el => el.remove());
  container.querySelectorAll('.bulk-selected-item').forEach(el => el.classList.remove('bulk-selected-item'));

  if (!st.isSelecting) {
    updateBulkActionBarUI(scope);
    return;
  }

  const items = cfg.extractItems(container);
  const validKeys = new Set();

  items.forEach(item => {
    const key = `${item.collection}::${item.id}`;
    validKeys.add(key);
    const isChecked = st.selected.has(key);
    if (isChecked) {
      st.selected.set(key, { collection: item.collection, id: item.id, label: item.label });
    }

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'bulk-item-checkbox';
    cb.checked = isChecked;
    cb.setAttribute('data-bulk-scope', scope);
    cb.setAttribute('data-bulk-key', key);
    cb.setAttribute('data-bulk-collection', item.collection);
    cb.setAttribute('data-bulk-id', item.id);
    cb.setAttribute('data-bulk-label', item.label);
    cb.title = 'เลือกรายการนี้';

    item.rowEl.classList.toggle('bulk-selected-item', isChecked);

    if (item.isTableRow) {
      const td = document.createElement('td');
      td.className = 'bulk-td-col';
      td.style.cssText = 'text-align: center; vertical-align: middle;';
      td.appendChild(cb);
      item.rowEl.prepend(td);
    } else {
      cb.style.marginTop = '3px';
      item.rowEl.prepend(cb);
    }
  });

  // ลบรายการที่ไม่อยู่ในหน้าจอปัจจุบันออกจากรายการที่เลือก
  for (const existingKey of Array.from(st.selected.keys())) {
    if (!validKeys.has(existingKey)) st.selected.delete(existingKey);
  }

  updateBulkActionBarUI(scope);
}

function exitBulkSelectionMode(scope) {
  const st = bulkSelectState[scope];
  if (!st) return;
  st.isSelecting = false;
  st.selected.clear();
  syncBulkCheckboxesForScope(scope);
}

function exitAllBulkSelectionModes() {
  Object.keys(BULK_SCOPE_CONFIG).forEach(scope => {
    if (bulkSelectState[scope]?.isSelecting) exitBulkSelectionMode(scope);
  });
}

async function enterBulkSelectionMode(scope) {
  const cfg = BULK_SCOPE_CONFIG[scope];
  const st = bulkSelectState[scope];
  if (!cfg || !st) return;

  if (await blockIfImpersonating('เลือกลบข้อมูลหลายรายการ')) return;

  if (cfg.supervisorOnly) {
    if (!canManageInterns()) return;
  } else if (localStorage.getItem('isInspectorLoggedIn') !== 'true') {
    await showSystemDialog({ title: 'กรุณาเข้าสู่ระบบ', message: 'กรุณาเข้าสู่ระบบก่อนจัดการรายการครับ', type: 'warning' });
    return;
  }

  const container = $(cfg.containerId);
  const availableItems = container ? cfg.extractItems(container) : [];
  if (!availableItems.length) {
    await showSystemDialog({
      title: 'ไม่มีรายการให้เลือก',
      message: 'ยังไม่มีรายการที่สามารถเลือกลบได้ในขณะนี้',
      type: 'info'
    });
    return;
  }

  st.isSelecting = true;
  st.selected.clear();
  syncBulkCheckboxesForScope(scope);
}

function selectAllInBulkScope(scope) {
  const cfg = BULK_SCOPE_CONFIG[scope];
  const st = bulkSelectState[scope];
  if (!cfg || !st || !st.isSelecting) return;

  const container = $(cfg.containerId);
  if (!container) return;

  container.querySelectorAll('.bulk-item-checkbox').forEach(cb => {
    const key = cb.getAttribute('data-bulk-key');
    const collectionName = cb.getAttribute('data-bulk-collection');
    const id = cb.getAttribute('data-bulk-id');
    const label = cb.getAttribute('data-bulk-label') || id;
    if (key && collectionName && id) {
      st.selected.set(key, { collection: collectionName, id, label });
      cb.checked = true;
      cb.closest('tr, .modal-sub-box')?.classList.add('bulk-selected-item');
    }
  });
  updateBulkActionBarUI(scope);
}

function deselectAllInBulkScope(scope) {
  const cfg = BULK_SCOPE_CONFIG[scope];
  const st = bulkSelectState[scope];
  if (!cfg || !st) return;

  st.selected.clear();
  const container = $(cfg.containerId);
  container?.querySelectorAll('.bulk-item-checkbox').forEach(cb => {
    cb.checked = false;
    cb.closest('tr, .modal-sub-box')?.classList.remove('bulk-selected-item');
  });
  updateBulkActionBarUI(scope);
}

function syncBulkConfirmButtonState() {
  const verifyChk = $('bulkDeleteVerifyCheckbox');
  const verifyInp = $('bulkDeleteVerifyInput');
  const confirmBtn = $('confirmBulkDeleteBtn');
  if (!confirmBtn) return;

  const isVerified = Boolean(verifyChk?.checked) && (verifyInp?.value || '').trim() === 'ลบ' && pendingBulkDeleteItems.length > 0;
  confirmBtn.disabled = !isVerified;
}

function closeBulkDeleteConfirmModal() {
  pendingBulkDeleteScope = '';
  pendingBulkDeleteItems = [];
  setShow('bulkDeleteConfirmModal', 'none');
}

async function openBulkDeleteConfirmModal(scope) {
  if (await blockIfImpersonating('ลบข้อมูลหลายรายการ')) return;
  const cfg = BULK_SCOPE_CONFIG[scope];
  const st = bulkSelectState[scope];
  if (!cfg || !st || st.selected.size === 0) return;

  pendingBulkDeleteScope = scope;
  pendingBulkDeleteItems = Array.from(st.selected.values());

  setTxt('bulkDeleteCategoryLabel', cfg.categoryLabel);
  setTxt('bulkDeleteTotalCountBadge', String(pendingBulkDeleteItems.length));
  setHtml(
    'bulkDeleteItemsPreviewList',
    pendingBulkDeleteItems
      .map((item, idx) => `<div class="bulk-preview-item"><strong>${idx + 1}.</strong><span>${escapeHtml(item.label)}</span></div>`)
      .join('')
  );

  const verifyChk = $('bulkDeleteVerifyCheckbox');
  const verifyInp = $('bulkDeleteVerifyInput');
  const confirmBtn = $('confirmBulkDeleteBtn');
  if (verifyChk) verifyChk.checked = false;
  if (verifyInp) verifyInp.value = '';
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.innerHTML = `<i class="fa-solid fa-trash-can"></i> ยืนยันลบข้อมูลทั้งหมด`;
  }

  setShow('bulkDeleteConfirmModal', 'flex');
  setTimeout(() => verifyChk?.focus(), 60);
}

async function executeBulkDeleteConfirmed() {
  if (await blockIfImpersonating('ลบข้อมูลหลายรายการ')) return;
  if (!pendingBulkDeleteScope || !pendingBulkDeleteItems.length) return;

  const verifyChk = $('bulkDeleteVerifyCheckbox');
  const verifyInp = $('bulkDeleteVerifyInput');
  if (!verifyChk?.checked || (verifyInp?.value || '').trim() !== 'ลบ') return;

  const scope = pendingBulkDeleteScope;
  const itemsToDelete = [...pendingBulkDeleteItems];
  const confirmBtn = $('confirmBulkDeleteBtn');
  const cancelBtn = $('cancelBulkDeleteModalBtn');

  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> กำลังลบข้อมูล (${itemsToDelete.length})...`;
  }
  if (cancelBtn) cancelBtn.disabled = true;

  let deletedCount = 0;
  let failedCount = 0;
  const deletedIds = new Set();

  for (const item of itemsToDelete) {
    try {
      await deleteDoc(doc(db, item.collection, item.id));
      deletedCount++;
      deletedIds.add(item.id);
    } catch (err) {
      console.error('Bulk delete error:', item, err);
      failedCount++;
    }
  }

  if (cancelBtn) cancelBtn.disabled = false;

  if (scope === 'classRooms' && editingClassRoomId && deletedIds.has(editingClassRoomId)) {
    populateClassRoomForm(null);
  }
  if (scope === 'locations' && editingLocationId && deletedIds.has(editingLocationId)) {
    populateLocationForm(null);
  }

  closeBulkDeleteConfirmModal();
  exitBulkSelectionMode(scope);

  if (scope === 'internDetail' && $('internDetailModal')?.style.display === 'flex' && activeDetailProfId) {
    if (internProfiles.some(p => p.id === activeDetailProfId)) {
      openInternDetailModal(activeDetailProfId);
    } else {
      setShow('internDetailModal', 'none');
    }
  }

  if (failedCount === 0) {
    await showSystemDialog({
      title: 'ลบข้อมูลสำเร็จ',
      message: `ลบข้อมูลทั้งหมด ${deletedCount} รายการเรียบร้อยแล้ว`,
      type: 'success'
    });
  } else {
    await showSystemDialog({
      title: 'ลบข้อมูลเสร็จสิ้นบางส่วน',
      message: `ลบสำเร็จ ${deletedCount} รายการ และไม่สำเร็จ ${failedCount} รายการ`,
      type: 'warning'
    });
  }
}

function initBulkSelectAndDelete() {
  syncBulkSupervisorBarsVisibility();

  // จัดการปุ่มควบคุมแถบ Bulk Action Bar ทั้ง 9 จุด
  document.addEventListener('click', async (e) => {
    const viewInternBtn = e.target.closest('[data-view-intern-id]');
    if (viewInternBtn) {
      activeDetailProfId = viewInternBtn.getAttribute('data-view-intern-id') || '';
    }

    const toggleBtn = e.target.closest('[data-bulk-toggle]');
    if (toggleBtn) {
      e.preventDefault();
      await enterBulkSelectionMode(toggleBtn.getAttribute('data-bulk-toggle'));
      return;
    }

    const selectAllBtn = e.target.closest('[data-bulk-select-all]');
    if (selectAllBtn) {
      e.preventDefault();
      selectAllInBulkScope(selectAllBtn.getAttribute('data-bulk-select-all'));
      return;
    }

    const deselectAllBtn = e.target.closest('[data-bulk-deselect-all]');
    if (deselectAllBtn) {
      e.preventDefault();
      deselectAllInBulkScope(deselectAllBtn.getAttribute('data-bulk-deselect-all'));
      return;
    }

    const deleteTriggerBtn = e.target.closest('[data-bulk-delete]');
    if (deleteTriggerBtn) {
      e.preventDefault();
      await openBulkDeleteConfirmModal(deleteTriggerBtn.getAttribute('data-bulk-delete'));
      return;
    }

    const cancelBtn = e.target.closest('[data-bulk-cancel]');
    if (cancelBtn) {
      e.preventDefault();
      exitBulkSelectionMode(cancelBtn.getAttribute('data-bulk-cancel'));
      return;
    }

    // คลิกที่ตัวการ์ดหรือแถวระหว่างอยู่ในโหมดเลือก เพื่อติ๊กเลือกได้สะดวกขึ้น
    const targetCardOrRow = e.target.closest('tr, .modal-sub-box');
    if (targetCardOrRow && !e.target.closest('button, a, input, select, textarea, label')) {
      const cb = targetCardOrRow.querySelector(':scope > .bulk-item-checkbox, :scope > .bulk-td-col > .bulk-item-checkbox');
      if (cb) {
        cb.checked = !cb.checked;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
  });

  // ติ๊กเลือก / ยกเลิกเลือกรายการแต่ละแถว
  document.addEventListener('change', (e) => {
    const cb = e.target.closest('.bulk-item-checkbox');
    if (!cb) return;

    const scope = cb.getAttribute('data-bulk-scope');
    const key = cb.getAttribute('data-bulk-key');
    const collectionName = cb.getAttribute('data-bulk-collection');
    const id = cb.getAttribute('data-bulk-id');
    const label = cb.getAttribute('data-bulk-label') || id;
    const st = bulkSelectState[scope];
    if (!st || !key) return;

    if (cb.checked) {
      st.selected.set(key, { collection: collectionName, id, label });
    } else {
      st.selected.delete(key);
    }
    cb.closest('tr, .modal-sub-box')?.classList.toggle('bulk-selected-item', cb.checked);
    updateBulkActionBarUI(scope);
  });

  // เฝ้าดูการเรนเดอร์ข้อมูลใหม่ของทุก Container เพื่อคงสถานะ Checkbox อัตโนมัติ
  Object.entries(BULK_SCOPE_CONFIG).forEach(([scope, cfg]) => {
    const container = $(cfg.containerId);
    if (!container) return;
    let isSyncing = false;
    const observer = new MutationObserver(() => {
      if (isSyncing) return;
      isSyncing = true;
      try {
        syncBulkCheckboxesForScope(scope);
      } finally {
        isSyncing = false;
      }
    });
    observer.observe(container, { childList: true });
  });

  // เฝ้าดูสิทธิ์แสดงแถบปุ่มบนเมนูเพื่อซิงค์การแสดงผลแถบเลือกลบของแอดมิน/ครูที่ปรึกษา
  const watchPermBtn = $('openAddInternModalBtn');
  if (watchPermBtn) {
    new MutationObserver(syncBulkSupervisorBarsVisibility).observe(watchPermBtn, {
      attributes: true,
      attributeFilter: ['style']
    });
  }

  // รีเซ็ตโหมดเลือกเมื่อสลับแท็บหลัก
  document.querySelectorAll('#mainTabsBar .tab-btn').forEach(btn => {
    btn.addEventListener('click', exitAllBulkSelectionModes);
  });

  // รีเซ็ตโหมดเลือกเมื่อปิด Modal ต่างๆ
  [
    'closeManageClassRoomsModalX', 'closeManageClassRoomsModalBtn',
    'closeManageLocationsModalX', 'closeManageLocationsModalBtn',
    'closeInternDetailModalX', 'closeInternDetailModalBtn',
    'closeManageLeavesModalX', 'closeManageLeavesModalBtn',
    'closeManageHolidaysModalX', 'closeManageHolidaysModalBtn'
  ].forEach(id => $(id)?.addEventListener('click', exitAllBulkSelectionModes));

  // Event ของหน้าต่างยืนยันการลบหลายรายการ (#bulkDeleteConfirmModal)
  ['closeBulkDeleteModalX', 'cancelBulkDeleteModalBtn'].forEach(id => {
    $(id)?.addEventListener('click', closeBulkDeleteConfirmModal);
  });
  $('bulkDeleteConfirmModal')?.addEventListener('click', (e) => {
    if (e.target === $('bulkDeleteConfirmModal')) closeBulkDeleteConfirmModal();
  });
  $('bulkDeleteVerifyCheckbox')?.addEventListener('change', syncBulkConfirmButtonState);
  $('bulkDeleteVerifyInput')?.addEventListener('input', syncBulkConfirmButtonState);
  $('bulkDeleteVerifyInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !$('confirmBulkDeleteBtn')?.disabled) {
      e.preventDefault();
      executeBulkDeleteConfirmed();
    }
  });
  $('confirmBulkDeleteBtn')?.addEventListener('click', executeBulkDeleteConfirmed);
}

// --- Bootstrap ---
document.addEventListener('DOMContentLoaded', () => {
  initBrandingAndTheme();
  enhanceAllSelectsWithSearch();
  startLiveClock();
  initEventListeners();
  initFirestoreListeners();
  initAuthObserver();
  updateRoleAndUI();
  initBulkSelectAndDelete(); // 🟢 เพิ่มบรรทัดนี้ต่อท้าย
});