// 📌 ดึงการเชื่อมต่อ Firebase เฉพาะของโรงเรียนประจำโดเมนนี้จาก firebase-config.js
import * as fbConfig from "./firebase-config.js";
import {
  doc, onSnapshot, setDoc, getDoc, collection, query, where, getDocs, deleteField, updateDoc
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import {
  onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

// -------------------------------------------------------------
// 1. Firebase Configuration & Setup (ดึงจาก firebase-config.js ประจำโดเมน)
// -------------------------------------------------------------
const { auth, db } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || { id: "1", name: "", shortName: "SCHOOL1" };
const SCHOOL_ID = String(SCHOOL_INFO.id || "1");
const STORAGE_PREFIX = `school_${SCHOOL_ID}_`;

const GOOGLE_APPS_SCRIPT_URL = fbConfig.GOOGLE_APPS_SCRIPT_URL || "https://script.google.com/macros/s/AKfycbzuWIkLFFM6qgIOUr5FlLUn6LMP51IV3iC8A6i72EunfxglpR0EpYFy3OYyTv7rxiFT/exec";
const DEFAULT_PRIMARY_COLOR = "#319795";
const titlePrefixes = ["นาย", "นางสาว", "นาง", "ดร.", "ผศ.", "รศ.", "ศ."];

// รายการตรวจหลัก (บังคับ 3 รายการ) และรายการถ่ายสิ่งที่ผิดระเบียบ (ไม่บังคับ 3 ช่อง)
const REQUIRED_ITEM_KEYS = ['light', 'breaker', 'air'];
const VIOLATION_ITEM_KEYS = ['violation1', 'violation2', 'violation3'];
const ALL_ITEM_KEYS = [...REQUIRED_ITEM_KEYS, ...VIOLATION_ITEM_KEYS];
const ITEM_LABELS = {
  light: 'ไฟ',
  breaker: 'เบรกเกอร์',
  air: 'แอร์',
  violation1: 'ผิดระเบียบ 1',
  violation2: 'ผิดระเบียบ 2',
  violation3: 'ผิดระเบียบ 3'
};

// ค่าเริ่มต้นสิทธิ์ย่อยทั้ง 6 รายการสำหรับระบบตรวจห้องเรียน (ตรงตามหน้าตั้งค่าสิทธิ์ในระบบแอดมิน)
const CORE_INSPECTION_PERMISSIONS = [
  {
    key: 'canInspectRooms',
    label: 'ตรวจเช็กและอัปเดตสถานะห้องเรียน',
    desc: 'เปิด/ปิดไฟ, เบรกเกอร์, แอร์, ล็อกประตู และอัปโหลดรูปภาพหลัก',
    defaultAllowed: true
  },
  {
    key: 'canViewAllRooms',
    label: 'ดูข้อมูลห้องเรียนทั้งหมดในโรงเรียน',
    desc: 'หากปิดไว้ จะมองเห็นเฉพาะห้องที่ได้รับมอบหมายให้ดูแลเท่านั้น',
    defaultAllowed: false
  },
  {
    key: 'canManageSchedules',
    label: 'แก้ไขตารางเรียน / ตารางการใช้ห้อง',
    desc: 'เพิ่ม แก้ไข หรือลบคาบเรียนในตารางของห้องเรียน',
    defaultAllowed: false
  },
  {
    key: 'canViewReports',
    label: 'ดูรายงานสรุปผลและประวัติการตรวจสอบ',
    desc: 'เข้าดูสถิติภาพรวมและประวัติการตรวจย้อนหลัง',
    defaultAllowed: true
  },
  {
    key: 'canCompleteInspection',
    label: 'บันทึกสถานะตรวจสอบเสร็จสิ้นประจำวัน',
    desc: 'กดปุ่มยืนยันตรวจเสร็จสิ้นประจำวันหรือยกเลิกสถานะ',
    defaultAllowed: true
  },
  {
    key: 'canDeletePhotos',
    label: 'ลบรูปภาพหลักฐานที่อัปโหลดแล้ว',
    desc: 'ลบรูปภาพหลักฐานออกจากห้องเรียนและ Google Drive',
    defaultAllowed: false
  }
];

function getDriveFolderName(dateKey) {
  if (fbConfig.DRIVE_FOLDER_PREFIX) {
    return `${fbConfig.DRIVE_FOLDER_PREFIX}_${dateKey}`;
  }
  if (SCHOOL_ID !== "1") {
    const schoolTag = (SCHOOL_INFO.shortName || SCHOOL_INFO.name || `SCHOOL${SCHOOL_ID}`)
      .trim()
      .replace(/[\\/:*?"<>|\s]+/g, '_');
    return `รายงานการตรวจ_${schoolTag}_${dateKey}`;
  }
  return `รายงานการตรวจ_${dateKey}`;
}

// State Variables
let currentDate = new Date();
let roomsData = {};
let cachedMasterRooms = null;
let isDayCompleted = false;
let completedTimeStr = null;
let unsubscribeListener = null;
let unsubscribeTemplateListener = null;
let unsubscribeUserDoc = null;
let unsubscribeServiceConfig = null;
let missingDocTimer = null;
let authGraceTimer = null;
let isAuthReadyChecked = false;
let currentUser = null;

// State สิทธิ์การใช้งานของผู้ใช้ปัจจุบัน
let currentUserRole = localStorage.getItem('userRole') || 'inspector';
let currentUserPermissions = {};
let currentAllowedServices = null;
let inspectionServiceDoc = null;

try {
  currentUserPermissions = JSON.parse(localStorage.getItem('userPermissions') || '{}') || {};
} catch (e) {
  currentUserPermissions = {};
}

try {
  const rawAllowed = localStorage.getItem('allowedServices');
  currentAllowedServices = rawAllowed !== null ? JSON.parse(rawAllowed) : null;
} catch (e) {
  currentAllowedServices = null;
}

// เก็บสถานะเปิด-ปิดช่องถ่ายสิ่งที่ผิดระเบียบแยกตามห้อง
let violationOpenMap = {};

// ตัวแปรป้องกันคีย์บอร์ดมือถือหลุดและลดดีเลย์ขณะพิมพ์คำอธิบายเพิ่มเติม
let extraReportSaveTimer = null;
let pendingRenderAfterTyping = false;

let isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
let inspectorName = localStorage.getItem('inspectorName') || localStorage.getItem('username') || 'ผู้ตรวจสอบ';
let settingsAssignedRooms = [];
let isNoAssignedRooms = localStorage.getItem('noAssignedRooms') === 'true';
let currentViewingImgUrl = '';
let currentViewerGallery = [];
let currentViewerIndex = 0;

// State สำหรับปุ่มเลือก ครูผู้สอน / วิชา / ชั้นเรียน / เวลาเรียน
let systemUsersTeachers = [];

// Unsaved Changes Tracking State
let isSettingsChanged = false;

// Filter Mode State ('all' หรือ 'my')
let filterMode = 'all';

const dayNamesThai = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const dayKeysList = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

// Global DOM Variables
let globalLoader, loadingText, dateTextDisplay, dayStatusBadge, prevDateBtn, nextDateBtn, calendarBtn, nativeDatePicker, roomCardsContainer;
let addReportBtn, addEditModal, closeAddModal, closeAddModalBtn, saveRoomBtn, roomNameInput, roomTeacherInput, roomSubjectInput, roomClassGroupInput, roomPeriodTimeInput, scheduleDaySelect, modalRoomList, editingRoomId, cancelEditRoomBtn, saveRoomIcon, saveRoomBtnText;
let openAddNewRoomFormBtn, roomFormContainer, formTitleText;
let settingsBtn, headerSettingsBtn, settingsModal, closeSettingsModal, saveSettingsBtn, themeToggleBtn, modalThemeToggleBtn;
let primaryColorPicker, primaryColorHexText, resetThemeBtn;
let profileTitleSelect, profileNameInput, saveProfileNameBtn, nameSettingContainer;
let settingsRoomInput, settingsAddRoomBtn, noAssignedRoomBtn, settingsRoomChips, availableRoomChipsContainer;
let loginTriggerBtn, userStatusIcon, userStatusText, settingsUserRoleText, settingsUserPermissionsBox;
let imageViewerModal, fullImageViewer, downloadImgBtn, closeViewerBtn;
let completeInspectionBtn, viewHistoryBtn, navHistoryBtn, historyModal, closeHistoryModal, closeHistoryModalBtn, historyDateList;
let homeBtn;

let imageSourceModal, closeImageSourceModal, captureCameraBtn, chooseGalleryBtn;
let pendingUploadRoomId = null;
let pendingUploadItemKey = null;

// State & DOM สำหรับระบบวงจุด / ขีดเขียนบนรูปภาพก่อนและหลังอัปโหลด
let imageAnnotateModal, cancelAnnotateBtn, undoAnnotateBtn, clearAnnotateBtn, annotateCanvas, confirmAnnotateUploadBtn;
let annotateCtx = null;
let annotateBaseImage = null;
let annotateStrokes = [];
let currentAnnotateStroke = null;
let isAnnotateDrawing = false;
let annotateActiveTool = 'pen';
let annotateActiveSize = 6;
let annotateActiveColor = '#ef4444';
let annotateTargetRoomId = null;
let annotateTargetItemKey = null;

let exportBackupBtn, importBackupInput;

// Search & Filter DOM Variables
let roomSearchInput, clearSearchBtn, showAllRoomsBtn, showMyRoomsBtn;

// -------------------------------------------------------------
// ป็อปอัพแจ้งเตือน / ยืนยันแบบกำหนดเอง (แทน alert และ confirm)
// -------------------------------------------------------------
function showSystemDialog({ title = 'แจ้งเตือน', message = '', type = 'info', isConfirm = false, confirmText = '', cancelText = 'ยกเลิก' }) {
  return new Promise((resolve) => {
    const modal = document.getElementById('customSystemDialog');
    if (!modal) {
      resolve(isConfirm ? confirm(message) : (alert(message), true));
      return;
    }

    const iconWrap = document.getElementById('dialogIconWrap');
    const iconEl = document.getElementById('dialogIcon');
    const titleEl = document.getElementById('dialogTitle');
    const msgEl = document.getElementById('dialogMessage');
    const cancelBtn = document.getElementById('dialogCancelBtn');
    const confirmBtn = document.getElementById('dialogConfirmBtn');

    const themeMap = {
      success: { bg: 'rgba(56, 161, 105, 0.16)', color: '#38a169', icon: 'fa-circle-check' },
      warning: { bg: 'rgba(221, 107, 32, 0.16)', color: '#dd6b20', icon: 'fa-triangle-exclamation' },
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

    cancelBtn.style.display = isConfirm ? 'inline-flex' : 'none';
    cancelBtn.textContent = cancelText;
    confirmBtn.textContent = confirmText || (isConfirm ? 'ยืนยัน' : 'ตกลง');
    confirmBtn.style.background = type === 'danger' ? '#e53e3e' : '';

    const cleanup = (result) => {
      modal.classList.remove('active');
      resolve(result);
    };

    confirmBtn.onclick = () => cleanup(true);
    cancelBtn.onclick = () => cleanup(false);
    modal.onclick = (e) => {
      if (e.target === modal && isConfirm) cleanup(false);
    };

    modal.classList.add('active');
    setTimeout(() => confirmBtn.focus(), 50);
  });
}

// -------------------------------------------------------------
// ระบบตรวจสอบสิทธิ์ย่อยภายในบริการ (Granular Permissions & Impersonation)
// -------------------------------------------------------------
function isImpersonatingMode() {
  return localStorage.getItem('isImpersonating') === 'true' || Boolean(localStorage.getItem('impersonatedUserId'));
}

async function showReadOnlyImpersonateAlert(actionDesc = 'แก้ไขข้อมูล') {
  await showSystemDialog({
    title: 'โหมดดูหน้าจอและทดสอบสิทธิ์',
    message: `กำลังเข้าดูในฐานะ "${inspectorName}"\nไม่สามารถ${actionDesc}แทนผู้ใช้งานได้ กรุณากด "กลับสู่โหมดแอดมิน" หากต้องการแก้ไขข้อมูล`,
    type: 'lock'
  });
}

function getInspectionPermissionDefinitions() {
  const map = new Map();
  CORE_INSPECTION_PERMISSIONS.forEach(p => map.set(p.key, { ...p }));

  if (inspectionServiceDoc && Array.isArray(inspectionServiceDoc.subPermissions)) {
    inspectionServiceDoc.subPermissions.forEach(sp => {
      if (sp && sp.key) {
        map.set(sp.key, {
          key: sp.key,
          label: sp.label || sp.key,
          desc: sp.desc || '',
          defaultAllowed: sp.defaultAllowed === true
        });
      }
    });
  }
  return Array.from(map.values());
}

function hasPermission(permKey, fallback = null) {
  const role = currentUserRole || localStorage.getItem('userRole') || 'inspector';
  if (role === 'admin') return true;

  if (currentUserPermissions && typeof currentUserPermissions[permKey] === 'boolean') {
    return currentUserPermissions[permKey];
  }

  if (fallback !== null) return Boolean(fallback);

  const defs = getInspectionPermissionDefinitions();
  const found = defs.find(d => d.key === permKey);
  if (found) return found.defaultAllowed === true;

  return false;
}

function isSameDateDay(d1, d2) {
  return d1.getFullYear() === d2.getFullYear() &&
         d1.getMonth() === d2.getMonth() &&
         d1.getDate() === d2.getDate();
}

function isDateBeforeToday(targetDate) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const check = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate());
  return check.getTime() < today.getTime();
}

function isRoomAssignedToCurrentUser(roomId, roomObj) {
  if (!Array.isArray(settingsAssignedRooms) || settingsAssignedRooms.length === 0) {
    return false;
  }
  const rawName = (roomObj?.name || roomId || '').trim();
  const roomNumOnly = rawName.replace(/^ห้อง\s*/g, '').trim().toUpperCase();
  const fullNameUpper = formatRoomDisplayName(rawName).toUpperCase();

  return settingsAssignedRooms.some(assigned => {
    const cleanAssigned = String(assigned || '').trim().toUpperCase();
    const assignedNumOnly = cleanAssigned.replace(/^ห้อง\s*/g, '').trim();
    return cleanAssigned === roomNumOnly ||
           cleanAssigned === fullNameUpper ||
           assignedNumOnly === roomNumOnly ||
           cleanAssigned === String(roomId || '').toUpperCase();
  });
}

function renderSettingsPermissionsSummary() {
  if (!settingsUserPermissionsBox) return;
  const defs = getInspectionPermissionDefinitions();
  const isAdmin = (currentUserRole === 'admin');
  const isImpersonating = isImpersonatingMode();

  const itemsHtml = defs.map(def => {
    const allowed = isAdmin ? true : hasPermission(def.key);
    const iconHtml = allowed
      ? '<i class="fa-solid fa-circle-check" style="color: #38a169; flex-shrink: 0;"></i>'
      : '<i class="fa-solid fa-circle-xmark" style="color: #e53e3e; opacity: 0.75; flex-shrink: 0;"></i>';
    const statusLabel = allowed
      ? '<span style="font-size: 0.74rem; color: #38a169; font-weight: 500;">อนุญาต</span>'
      : '<span style="font-size: 0.74rem; color: #e53e3e; opacity: 0.85;">ปิดใช้งาน</span>';

    return `
      <li style="justify-content: space-between; gap: 8px; padding: 3px 0;">
        <span style="display: inline-flex; align-items: center; gap: 7px; min-width: 0;">
          ${iconHtml}
          <span style="font-size: 0.82rem; line-height: 1.3;">${escapeHtml(def.label)}</span>
        </span>
        ${statusLabel}
      </li>
    `;
  }).join('');

  const readOnlyNotice = isImpersonating
    ? `<div style="margin-top: 8px; padding: 6px 10px; border-radius: 8px; background: rgba(147, 51, 234, 0.14); border: 1px solid rgba(147, 51, 234, 0.35); color: #c084fc; font-size: 0.76rem; display: flex; align-items: center; gap: 6px;">
         <i class="fa-solid fa-lock"></i>
         <span>กำลังอยู่ในโหมดดูอย่างเดียว (ไม่สามารถบันทึกหรือเปลี่ยนแปลงข้อมูลแทนผู้ใช้นี้ได้)</span>
       </div>`
    : '';

  settingsUserPermissionsBox.innerHTML = `
    <div class="settings-perms-title">
      <i class="fa-solid fa-key"></i> รายการสิทธิ์ย่อยในระบบตรวจห้องเรียน
    </div>
    <ul class="settings-perms-list">
      ${itemsHtml}
    </ul>
    ${readOnlyNotice}
  `;
}

function applyImpersonationLockToSettingsUI() {
  const isImpersonating = isImpersonatingMode();

  if (profileTitleSelect) profileTitleSelect.disabled = isImpersonating;
  if (profileNameInput) {
    profileNameInput.readOnly = isImpersonating;
    profileNameInput.disabled = isImpersonating;
  }
  if (settingsRoomInput) {
    settingsRoomInput.readOnly = isImpersonating;
    settingsRoomInput.disabled = isImpersonating;
  }
  if (settingsAddRoomBtn) {
    settingsAddRoomBtn.disabled = isImpersonating;
    settingsAddRoomBtn.style.opacity = isImpersonating ? '0.45' : '1';
    settingsAddRoomBtn.style.pointerEvents = isImpersonating ? 'none' : 'auto';
  }
  if (noAssignedRoomBtn) {
    noAssignedRoomBtn.disabled = isImpersonating;
    noAssignedRoomBtn.style.opacity = isImpersonating ? '0.5' : '1';
    noAssignedRoomBtn.style.pointerEvents = isImpersonating ? 'none' : 'auto';
  }
  if (saveProfileNameBtn) {
    saveProfileNameBtn.style.display = isImpersonating ? 'none' : 'inline-flex';
  }
}

function applyPermissionsToUI() {
  const isAdmin = (currentUserRole === 'admin');
  const isImpersonating = isImpersonatingMode();
  const canManageSchedules = hasPermission('canManageSchedules');
  const canViewReports = hasPermission('canViewReports');
  const canViewAllRooms = hasPermission('canViewAllRooms');
  const canComplete = hasPermission('canCompleteInspection');

  document.body.classList.toggle('is-impersonating-readonly', isImpersonating);

  if (addReportBtn) {
    addReportBtn.style.display = (canManageSchedules && !isImpersonating) ? '' : 'none';
  }

  if (viewHistoryBtn) {
    viewHistoryBtn.style.display = canViewReports ? '' : 'none';
  }
  if (navHistoryBtn) {
    navHistoryBtn.style.display = canViewReports ? '' : 'none';
  }

  if (prevDateBtn) {
    const yesterday = new Date(currentDate);
    yesterday.setDate(yesterday.getDate() - 1);
    const blockedPrev = !canViewReports && isDateBeforeToday(yesterday);
    prevDateBtn.style.opacity = blockedPrev ? '0.4' : '1';
    prevDateBtn.title = blockedPrev ? 'คุณไม่มีสิทธิ์ดูข้อมูลย้อนหลัง' : 'วันก่อนหน้า';
  }

  if (completeInspectionBtn) {
    completeInspectionBtn.style.display = canComplete ? '' : 'none';
  }

  if (showAllRoomsBtn && showMyRoomsBtn) {
    if (!canViewAllRooms) {
      filterMode = 'my';
      showAllRoomsBtn.style.display = 'none';
      showMyRoomsBtn.style.display = 'inline-flex';
      showMyRoomsBtn.innerHTML = `<i class="fa-solid fa-door-closed"></i> เฉพาะห้องที่ได้รับมอบหมาย (${settingsAssignedRooms.length} ห้อง)`;
      updateFilterTabUI();
    } else {
      showAllRoomsBtn.style.display = 'inline-flex';
      showMyRoomsBtn.style.display = 'inline-flex';
      showMyRoomsBtn.innerHTML = `<i class="fa-solid fa-user-check"></i> เฉพาะห้องของฉัน`;
      updateFilterTabUI();
    }
  }

  const backupSection = document.getElementById('backupSettingItem');
  if (backupSection) {
    backupSection.style.display = (isAdmin && !isImpersonating) ? 'flex' : 'none';
  }

  applyImpersonationLockToSettingsUI();
  renderSettingsPermissionsSummary();
}

function setupImpersonationBanner(targetUserData = null) {
  const isImpersonating = isImpersonatingMode();
  const existingBanner = document.getElementById('adminImpersonateBanner');

  if (!isImpersonating) {
    if (existingBanner) existingBanner.remove();
    return;
  }

  let accountStatusTag = '';
  if (targetUserData) {
    if (targetUserData.isSuspended === true) {
      accountStatusTag = `<span style="background: rgba(229, 62, 62, 0.9); color: #fff; padding: 2px 8px; border-radius: 999px; font-size: 0.74rem; font-weight: 600;">บัญชีถูกระงับ</span>`;
    } else if (targetUserData.role !== 'admin' && targetUserData.isApproved === false) {
      accountStatusTag = `<span style="background: rgba(217, 119, 6, 0.95); color: #fff; padding: 2px 8px; border-radius: 999px; font-size: 0.74rem; font-weight: 600;">บัญชีรออนุมัติ</span>`;
    }
  }

  if (existingBanner) {
    const infoSpan = existingBanner.querySelector('.impersonate-info-text');
    if (infoSpan) {
      infoSpan.innerHTML = `กำลังดูหน้าจอและทดสอบสิทธิ์ในฐานะ: <strong>${escapeHtml(inspectorName)}</strong> ${accountStatusTag} <span style="opacity: 0.88; font-size: 0.78rem;">(โหมดดูอย่างเดียว)</span>`;
    }
    return;
  }

  const banner = document.createElement('div');
  banner.id = 'adminImpersonateBanner';
  banner.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    width: 100%;
    z-index: 1051;
    background: linear-gradient(90deg, #6b21a8 0%, #9333ea 100%);
    color: #ffffff;
    padding: 8px 16px;
    font-size: 0.85rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
  `;

  banner.innerHTML = `
    <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
      <i class="fa-solid fa-eye"></i>
      <span class="impersonate-info-text">กำลังดูหน้าจอและทดสอบสิทธิ์ในฐานะ: <strong>${escapeHtml(inspectorName)}</strong> ${accountStatusTag} <span style="opacity: 0.88; font-size: 0.78rem;">(โหมดดูอย่างเดียว)</span></span>
    </div>
    <button type="button" id="exitImpersonateBtn" style="
      background: #ffffff;
      color: #6b21a8;
      border: none;
      border-radius: 6px;
      padding: 4px 12px;
      font-size: 0.8rem;
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
    ">
      <i class="fa-solid fa-rotate-left"></i> กลับสู่โหมดแอดมิน
    </button>
  `;

  document.body.insertAdjacentElement('afterbegin', banner);

  const exitBtn = document.getElementById('exitImpersonateBtn');
  if (exitBtn) {
    exitBtn.onclick = () => {
      try {
        const backup = JSON.parse(localStorage.getItem('adminBackupSession') || '{}');
        localStorage.removeItem('isImpersonating');
        localStorage.removeItem('impersonatedUserId');
        localStorage.removeItem('adminBackupSession');

        localStorage.setItem('inspectorName', backup.inspectorName || 'ผู้ดูแลระบบ');
        localStorage.setItem('userRole', backup.userRole || 'admin');
        localStorage.setItem('isApproved', backup.isApproved || 'true');
        localStorage.setItem('assignedRooms', backup.assignedRooms || '[]');
        localStorage.setItem('noAssignedRooms', backup.noAssignedRooms || 'false');
        localStorage.setItem('userPermissions', backup.userPermissions || '{}');
        localStorage.setItem('allowedServices', backup.allowedServices || '[]');
        if (backup.currentUserId) localStorage.setItem('currentUserId', backup.currentUserId);

        window.location.href = backup.adminReturnUrl || 'admin.html';
      } catch (e) {
        window.location.href = 'admin.html';
      }
    };
  }
}

function listenToInspectionServiceConfig() {
  if (unsubscribeServiceConfig) unsubscribeServiceConfig();
  unsubscribeServiceConfig = onSnapshot(collection(db, "services"), async (snapshot) => {
    let matchedService = null;
    snapshot.forEach(docSnap => {
      const data = docSnap.data();
      const urlStr = (data.url || '').toLowerCase();
      if (
        docSnap.id === 'inspection' ||
        data.serviceKey === 'inspection' ||
        urlStr.includes('inspection.html')
      ) {
        matchedService = { id: docSnap.id, ...data };
      }
    });

    inspectionServiceDoc = matchedService;

    if (matchedService && currentUserRole !== 'admin' && !isImpersonatingMode()) {
      if (matchedService.requiredRole === 'admin') {
        await showSystemDialog({
          title: 'เฉพาะผู้ดูแลระบบ',
          message: 'บริการนี้เปิดให้เฉพาะผู้ดูแลระบบ (Admin) เท่านั้น',
          type: 'warning'
        });
        window.location.href = '../index.html';
        return;
      }
      if (Array.isArray(currentAllowedServices) && !currentAllowedServices.includes(matchedService.id)) {
        await showSystemDialog({
          title: 'ไม่มีสิทธิ์เข้าใช้งานบริการ',
          message: 'คุณไม่ได้รับสิทธิ์เข้าใช้งานระบบตรวจห้องเรียน กรุณาติดต่อผู้ดูแลระบบ',
          type: 'warning'
        });
        window.location.href = '../index.html';
        return;
      }
    }

    applyPermissionsToUI();
    renderRoomCards();
  }, (err) => {
    console.warn("Listen inspection service config warning:", err);
  });
}

function formatTeacherShortName(rawName) {
  if (!rawName) return '';
  let clean = rawName.trim();
  if (!clean || clean === 'ไม่ระบุ') return '';

  const stripPrefixes = ["นางสาว", "อาจารย์", "นาย", "นาง", "ดร.", "ผศ.", "รศ.", "ศ.", "อ."];
  const stripHonorifics = (str) => {
    let s = str.trim();
    let changed = true;
    while (changed) {
      changed = false;
      for (const prefix of stripPrefixes) {
        if (s.startsWith(prefix)) {
          s = s.substring(prefix.length).trim();
          changed = true;
          break;
        }
      }
    }
    return s;
  };

  const vicePrefixes = ["รองผู้อำนวยการ", "รองผอ.", "รอง ผอ.", "รองฯ", "รอง"];
  for (const vp of vicePrefixes) {
    if (clean.startsWith(vp)) {
      const rest = stripHonorifics(clean.substring(vp.length));
      const firstName = rest.split(/\s+/)[0]?.trim() || '';
      if (!firstName) return clean;
      return vp === "รองฯ" ? `รองฯ ${firstName}` : `รอง${firstName}`;
    }
  }

  const headPrefixes = ["หัวหน้าแผนก", "หัวหน้างาน", "หัวหน้าหมวด", "หัวหน้า", "หน."];
  for (const hp of headPrefixes) {
    if (clean.startsWith(hp)) {
      const rest = stripHonorifics(clean.substring(hp.length));
      const firstName = rest.split(/\s+/)[0]?.trim() || '';
      if (!firstName) return clean;
      return `หัวหน้า${firstName}`;
    }
  }

  clean = stripHonorifics(clean);
  const firstName = clean.split(/\s+/)[0]?.trim() || '';
  if (!firstName) return '';

  return `อ.${firstName}`;
}

function buildPeriodTimeMask(digits) {
  const cleanDigits = (digits || '').replace(/\D/g, '').substring(0, 8);
  if (cleanDigits.length === 0) return '';

  let formatted = cleanDigits.substring(0, 2);
  if (cleanDigits.length >= 2) formatted += ':' + cleanDigits.substring(2, 4);
  if (cleanDigits.length >= 4) formatted += ' - ' + cleanDigits.substring(4, 6);
  if (cleanDigits.length >= 6) formatted += ':' + cleanDigits.substring(6, 8);
  if (cleanDigits.length === 8) formatted += ' น.';
  return formatted;
}

function isValidPeriodTimeDigits(digits) {
  if (!digits || digits.length !== 8) return false;
  const h1 = parseInt(digits.substring(0, 2), 10);
  const m1 = parseInt(digits.substring(2, 4), 10);
  const h2 = parseInt(digits.substring(4, 6), 10);
  const m2 = parseInt(digits.substring(6, 8), 10);
  return h1 >= 0 && h1 <= 23 && m1 >= 0 && m1 <= 59 && h2 >= 0 && h2 <= 23 && m2 >= 0 && m2 <= 59;
}

// รองรับทั้งเลข 8 หลัก (08301030) และรูปแบบที่จัดรูปแล้ว (08:30 - 10:30 น.) หรือข้อความเวลาทั่วไป
function formatPeriodTimeInput(rawVal) {
  if (!rawVal) return '';
  const trimmed = String(rawVal).trim();
  if (!trimmed || trimmed === 'ไม่ระบุ') return '';

  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 8 && isValidPeriodTimeDigits(digits)) {
    return buildPeriodTimeMask(digits);
  }
  return trimmed;
}

const scheduleChipConfigs = {
  teacher: {
    key: 'teacher',
    getInputEl: () => roomTeacherInput,
    labelText: 'ครูผู้สอน (กดปุ่มเลือก หรือพิมพ์ชื่อเพิ่ม):',
    widgetId: 'customTeacherSelectorWidget',
    boxId: 'teacherChipsBox',
    newInputId: 'newTeacherNameInput',
    addBtnId: 'addTeacherPresetBtn',
    placeholder: 'พิมพ์ชื่อครูผู้สอนเพิ่ม...',
    addBtnText: 'เพิ่มชื่อ',
    emptyText: 'ยังไม่มีรายชื่อครู พิมพ์ชื่อด้านล่างแล้วกด "+ เพิ่มชื่อ" ได้เลย',
    customStorageKey: `${STORAGE_PREFIX}inspection_custom_teachers`,
    hiddenStorageKey: `${STORAGE_PREFIX}inspection_hidden_teachers`,
    firestoreDocName: 'teacher_presets',
    firestoreFieldName: 'teachers',
    roomFieldName: 'teacher',
    includeSystemUsers: true,
    formatValue: formatTeacherShortName,
    customPresets: JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}inspection_custom_teachers`) || '[]'),
    hiddenPresets: JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}inspection_hidden_teachers`) || '[]')
  },
  subject: {
    key: 'subject',
    getInputEl: () => roomSubjectInput,
    labelText: 'วิชา (กดปุ่มเลือก หรือพิมพ์วิชาเพิ่ม):',
    widgetId: 'customSubjectSelectorWidget',
    boxId: 'subjectChipsBox',
    newInputId: 'newSubjectNameInput',
    addBtnId: 'addSubjectPresetBtn',
    placeholder: 'พิมพ์ชื่อวิชาเพิ่ม...',
    addBtnText: 'เพิ่มวิชา',
    emptyText: 'ยังไม่มีรายชื่อวิชา พิมพ์ชื่อวิชาด้านล่างแล้วกด "+ เพิ่มวิชา" ได้เลย',
    customStorageKey: `${STORAGE_PREFIX}inspection_custom_subjects`,
    hiddenStorageKey: `${STORAGE_PREFIX}inspection_hidden_subjects`,
    firestoreDocName: 'subject_presets',
    firestoreFieldName: 'subjects',
    roomFieldName: 'subject',
    includeSystemUsers: false,
    formatValue: null,
    customPresets: JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}inspection_custom_subjects`) || '[]'),
    hiddenPresets: JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}inspection_hidden_subjects`) || '[]')
  },
  classGroup: {
    key: 'classGroup',
    getInputEl: () => roomClassGroupInput,
    labelText: 'ชั้นเรียน (กดปุ่มเลือก หรือพิมพ์ชั้นเรียนเพิ่ม):',
    widgetId: 'customClassGroupSelectorWidget',
    boxId: 'classGroupChipsBox',
    newInputId: 'newClassGroupNameInput',
    addBtnId: 'addClassGroupPresetBtn',
    placeholder: 'พิมพ์ชั้นเรียนเพิ่ม...',
    addBtnText: 'เพิ่มชั้น',
    emptyText: 'ยังไม่มีข้อมูลชั้นเรียน พิมพ์ชั้นเรียนด้านล่างแล้วกด "+ เพิ่มชั้น" ได้เลย',
    customStorageKey: `${STORAGE_PREFIX}inspection_custom_class_groups`,
    hiddenStorageKey: `${STORAGE_PREFIX}inspection_hidden_class_groups`,
    firestoreDocName: 'class_group_presets',
    firestoreFieldName: 'classGroups',
    roomFieldName: 'classGroup',
    includeSystemUsers: false,
    formatValue: null,
    customPresets: JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}inspection_custom_class_groups`) || '[]'),
    hiddenPresets: JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}inspection_hidden_class_groups`) || '[]')
  },
  periodTime: {
    key: 'periodTime',
    getInputEl: () => roomPeriodTimeInput,
    labelText: 'เวลาเรียน (กดปุ่มเลือก หรือพิมพ์ตัวเลข 8 หลักเพิ่ม):',
    widgetId: 'customPeriodTimeSelectorWidget',
    boxId: 'periodTimeChipsBox',
    newInputId: 'newPeriodTimeInput',
    addBtnId: 'addPeriodTimePresetBtn',
    placeholder: 'พิมพ์ตัวเลข 8 หลัก (เช่น 08301030)...',
    addBtnText: 'เพิ่มเวลา',
    emptyText: 'ยังไม่มีข้อมูลเวลาเรียน พิมพ์ตัวเลข 8 หลักด้านล่างแล้วกด "+ เพิ่มเวลา" ได้เลย',
    customStorageKey: `${STORAGE_PREFIX}inspection_custom_period_times`,
    hiddenStorageKey: `${STORAGE_PREFIX}inspection_hidden_period_times`,
    firestoreDocName: 'period_time_presets',
    firestoreFieldName: 'periodTimes',
    roomFieldName: 'periodTime',
    includeSystemUsers: false,
    formatValue: formatPeriodTimeInput,
    customPresets: JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}inspection_custom_period_times`) || '[]'),
    hiddenPresets: JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}inspection_hidden_period_times`) || '[]')
  }
};

function showLoading(text = "กำลังโหลดข้อมูล...") {
  if (loadingText) loadingText.textContent = text;
  if (globalLoader) globalLoader.classList.add('active');
}

function hideLoading() {
  if (globalLoader) globalLoader.classList.remove('active');
}

function getDateKey(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDayKey(dateObj) {
  return dayKeysList[dateObj.getDay()] || 'mon';
}

function escapeHtml(str) {
  return (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatRoomDisplayName(name) {
  if (!name) return '';
  const clean = name.trim();
  return clean.startsWith('ห้อง') ? clean : `ห้อง ${clean}`;
}

function areSchedulesEqual(schedA = {}, schedB = {}) {
  const days = new Set([...Object.keys(schedA || {}), ...Object.keys(schedB || {})]);
  for (const d of days) {
    const a = schedA?.[d] || {};
    const b = schedB?.[d] || {};
    if (
      (a.teacher || 'ไม่ระบุ') !== (b.teacher || 'ไม่ระบุ') ||
      (a.subject || 'ไม่ระบุ') !== (b.subject || 'ไม่ระบุ') ||
      (a.classGroup || 'ไม่ระบุ') !== (b.classGroup || 'ไม่ระบุ') ||
      (a.periodTime || 'ไม่ระบุ') !== (b.periodTime || 'ไม่ระบุ')
    ) {
      return false;
    }
  }
  return true;
}

function getRoomScheduleForDay(room, dayKey) {
  if (!room) return { teacher: 'ไม่ระบุ', subject: 'ไม่ระบุ', classGroup: 'ไม่ระบุ', periodTime: 'ไม่ระบุ' };

  const normalizeTime = (t) => {
    if (!t || t === 'ไม่ระบุ') return 'ไม่ระบุ';
    return formatPeriodTimeInput(t) || t;
  };

  if (room.schedules && typeof room.schedules === 'object') {
    const s = room.schedules[dayKey];
    if (s) {
      return {
        teacher: s.teacher || 'ไม่ระบุ',
        subject: s.subject || 'ไม่ระบุ',
        classGroup: s.classGroup || 'ไม่ระบุ',
        periodTime: normalizeTime(s.periodTime)
      };
    }
    return {
      teacher: 'ไม่ระบุ',
      subject: 'ไม่ระบุ',
      classGroup: 'ไม่ระบุ',
      periodTime: 'ไม่ระบุ'
    };
  }

  return {
    teacher: room.teacher || 'ไม่ระบุ',
    subject: room.subject || 'ไม่ระบุ',
    classGroup: room.classGroup || 'ไม่ระบุ',
    periodTime: normalizeTime(room.periodTime)
  };
}

// -------------------------------------------------------------
// ระบบปุ่มเลือกแบบชิป (ครูผู้สอน / วิชา / ชั้นเรียน / เวลาเรียน)
// -------------------------------------------------------------
async function syncAllSchedulePresetsFromDB() {
  try {
    await Promise.all(
      Object.values(scheduleChipConfigs).map(async (cfg) => {
        try {
          const presetSnap = await getDoc(doc(db, "settings", cfg.firestoreDocName));
          if (presetSnap.exists()) {
            const data = presetSnap.data();
            const arr = data[cfg.firestoreFieldName];
            if (Array.isArray(arr)) {
              const formattedArr = typeof cfg.formatValue === 'function'
                ? arr.map(v => cfg.formatValue(v)).filter(Boolean)
                : arr;
              cfg.customPresets = [...new Set([...cfg.customPresets, ...formattedArr])];
              localStorage.setItem(cfg.customStorageKey, JSON.stringify(cfg.customPresets));
            }
          }
        } catch (subErr) {
          console.warn(`Sync ${cfg.key} presets warning:`, subErr);
        }
      })
    );

    const usersSnap = await getDocs(collection(db, "users"));
    const names = [];
    usersSnap.forEach((docSnap) => {
      const u = docSnap.data();
      if (u.isApproved === false) return;
      const n = (u.name || u.displayName || '').trim();
      if (n && n !== 'ผู้ตรวจสอบ' && n !== 'ผู้เยี่ยมชม') {
        const shortName = formatTeacherShortName(n);
        if (shortName) names.push(shortName);
      }
    });
    systemUsersTeachers = names;
  } catch (err) {
    console.warn("Sync schedule presets warning:", err);
  }
  renderAllScheduleSelectorChips();
}

async function saveSchedulePresetToDB(cfg) {
  if (isImpersonatingMode()) return;
  localStorage.setItem(cfg.customStorageKey, JSON.stringify(cfg.customPresets));
  localStorage.setItem(cfg.hiddenStorageKey, JSON.stringify(cfg.hiddenPresets));
  try {
    await setDoc(doc(db, "settings", cfg.firestoreDocName), {
      [cfg.firestoreFieldName]: cfg.customPresets,
      updatedAt: new Date()
    }, { merge: true });
  } catch (err) {
    console.warn(`Save ${cfg.key} presets warning:`, err);
  }
}

function getChipValuesForConfig(cfg) {
  const hiddenSet = new Set(
    cfg.hiddenPresets.map(v => (typeof cfg.formatValue === 'function' ? cfg.formatValue(v) : v))
  );
  const result = [];
  const seen = new Set();

  const addUnique = (val) => {
    let clean = (val || '').trim();
    if (!clean || clean === 'ไม่ระบุ') return;
    if (typeof cfg.formatValue === 'function') {
      clean = cfg.formatValue(clean);
    }
    if (!clean || clean === 'ไม่ระบุ' || hiddenSet.has(clean) || seen.has(clean)) return;
    seen.add(clean);
    result.push(clean);
  };

  cfg.customPresets.forEach(addUnique);

  Object.values(roomsData || {}).forEach((room) => {
    if (!room) return;
    addUnique(room[cfg.roomFieldName]);
    if (room.schedules && typeof room.schedules === 'object') {
      Object.values(room.schedules).forEach((s) => addUnique(s?.[cfg.roomFieldName]));
    }
  });

  if (cfg.includeSystemUsers) {
    systemUsersTeachers.forEach(addUnique);
  }

  const inputEl = cfg.getInputEl();
  let currentSelected = inputEl ? inputEl.value.trim() : '';
  if (currentSelected && currentSelected !== 'ไม่ระบุ') {
    if (typeof cfg.formatValue === 'function') {
      currentSelected = cfg.formatValue(currentSelected);
      if (inputEl && inputEl.value !== currentSelected) {
        inputEl.value = currentSelected;
      }
    }
    if (currentSelected && !seen.has(currentSelected)) {
      result.unshift(currentSelected);
    }
  }

  return result;
}

function initSingleChipSelectorWidget(cfg) {
  const targetInput = cfg.getInputEl();
  if (!targetInput) return;

  targetInput.style.display = 'none';

  const prevSibling = targetInput.previousElementSibling;
  if (prevSibling && prevSibling.tagName === 'LABEL') {
    prevSibling.textContent = cfg.labelText;
  }

  if (!document.getElementById(cfg.widgetId)) {
    const widget = document.createElement('div');
    widget.id = cfg.widgetId;
    widget.style.cssText = 'display: flex; flex-direction: column; gap: 8px; width: 100%;';

    const extraInputAttrs = cfg.key === 'periodTime'
      ? 'inputmode="numeric" maxlength="16" autocomplete="off"'
      : '';

    widget.innerHTML = `
      <div id="${cfg.boxId}" style="
        background: var(--modal-input-bg);
        border: 1px solid var(--modal-border);
        border-radius: 10px;
        padding: 10px 12px;
        min-height: 50px;
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
      "></div>

      <div style="display: flex; gap: 8px; align-items: stretch;">
        <input type="text" id="${cfg.newInputId}" ${extraInputAttrs} placeholder="${escapeHtml(cfg.placeholder)}" style="
          flex: 1;
          min-width: 0;
          background: var(--modal-input-bg);
          border: 1px solid var(--modal-input-border);
          border-radius: 8px;
          padding: 9px 12px;
          color: var(--modal-text);
          font-size: 0.85rem;
          font-family: inherit;
          outline: none;
        ">
        <button type="button" id="${cfg.addBtnId}" style="
          background: #eab308;
          color: #ffffff;
          border: none;
          border-radius: 8px;
          padding: 0 16px;
          font-size: 0.88rem;
          font-weight: 600;
          font-family: inherit;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          white-space: nowrap;
          box-shadow: 0 2px 6px rgba(234, 179, 8, 0.25);
        ">
          <i class="fa-solid fa-plus"></i> ${escapeHtml(cfg.addBtnText)}
        </button>
      </div>
    `;

    targetInput.insertAdjacentElement('afterend', widget);
  }

  const newInputEl = document.getElementById(cfg.newInputId);
  const addBtnEl = document.getElementById(cfg.addBtnId);

  const handleAddPreset = async () => {
    if (isImpersonatingMode()) {
      await showReadOnlyImpersonateAlert('แก้ไขตารางเรียน');
      return;
    }
    if (!hasPermission('canManageSchedules')) {
      await showSystemDialog({
        title: 'ไม่มีสิทธิ์ดำเนินการ',
        message: 'คุณไม่มีสิทธิ์แก้ไขตารางเรียน',
        type: 'warning'
      });
      return;
    }
    if (!newInputEl) return;

    if (cfg.key === 'periodTime') {
      const digits = newInputEl.value.replace(/\D/g, '');
      if (digits.length !== 8) {
        await showSystemDialog({
          title: 'รูปแบบเวลาไม่ครบถ้วน',
          message: 'กรุณากรอกเวลาเรียนเป็นตัวเลขให้ครบ 8 หลัก\n(เช่น 08301030 ระบบจะแปลงเป็น 08:30 - 10:30 น. อัตโนมัติ)',
          type: 'warning'
        });
        newInputEl.focus();
        return;
      }
      if (!isValidPeriodTimeDigits(digits)) {
        await showSystemDialog({
          title: 'รูปแบบเวลาไม่ถูกต้อง',
          message: 'กรุณากรอกชั่วโมง (00-23) และนาที (00-59) ให้ถูกต้องครับ',
          type: 'warning'
        });
        newInputEl.focus();
        return;
      }
    }

    let rawVal = newInputEl.value.trim();
    if (typeof cfg.formatValue === 'function') {
      rawVal = cfg.formatValue(rawVal);
    }
    if (!rawVal) {
      newInputEl.focus();
      return;
    }

    cfg.hiddenPresets = cfg.hiddenPresets.filter(v => v !== rawVal);
    if (!cfg.customPresets.includes(rawVal)) {
      cfg.customPresets.push(rawVal);
    }

    if (targetInput) targetInput.value = rawVal;
    newInputEl.value = '';

    renderChipsForConfig(cfg);
    await saveSchedulePresetToDB(cfg);
  };

  if (addBtnEl) {
    addBtnEl.onclick = handleAddPreset;
  }

  if (newInputEl) {
    if (cfg.key === 'periodTime') {
      newInputEl.addEventListener('input', (e) => {
        const digits = e.target.value.replace(/\D/g, '').substring(0, 8);
        e.target.value = buildPeriodTimeMask(digits);
      });

      newInputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleAddPreset();
          return;
        }
        if (e.key === 'Backspace') {
          const val = e.target.value;
          const pos = e.target.selectionStart;
          if (pos === e.target.selectionEnd && pos > 0) {
            const charBefore = val[pos - 1];
            if (/\D/.test(charBefore)) {
              e.preventDefault();
              const digits = val.replace(/\D/g, '').slice(0, -1);
              e.target.value = buildPeriodTimeMask(digits);
            }
          }
        }
      });
    } else {
      newInputEl.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleAddPreset();
        }
      };
    }
  }

  renderChipsForConfig(cfg);
}

function initAllScheduleChipWidgets() {
  Object.values(scheduleChipConfigs).forEach((cfg) => {
    initSingleChipSelectorWidget(cfg);
  });
}

function renderChipsForConfig(cfg) {
  const boxEl = document.getElementById(cfg.boxId);
  if (!boxEl) return;

  const targetInput = cfg.getInputEl();
  const list = getChipValuesForConfig(cfg);
  const selectedVal = targetInput ? targetInput.value.trim() : '';

  if (list.length === 0) {
    boxEl.innerHTML = `<span style="font-size: 0.8rem; color: var(--nav-icon);">${escapeHtml(cfg.emptyText)}</span>`;
    return;
  }

  boxEl.innerHTML = list.map((itemVal) => {
    const isSelected = selectedVal === itemVal;
    return `
      <div style="
        display: inline-flex;
        align-items: stretch;
        border-radius: 999px;
        overflow: hidden;
        border: 1.5px solid ${isSelected ? '#4fd1c5' : '#2c7a7b'};
        box-shadow: ${isSelected ? '0 0 0 2px rgba(79, 209, 197, 0.35)' : 'none'};
        transition: all 0.16s ease;
      ">
        <button type="button" data-pick-val="${escapeHtml(itemVal)}" style="
          background: ${isSelected ? 'var(--primary-color, #319795)' : 'rgba(24, 58, 60, 0.9)'};
          color: #ffffff;
          border: none;
          padding: 6px 14px;
          font-size: 0.85rem;
          font-weight: ${isSelected ? '600' : '500'};
          font-family: inherit;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 5px;
        " title="คลิกเพื่อเลือก ${escapeHtml(itemVal)}">
          ${isSelected ? '<i class="fa-solid fa-check" style="font-size: 0.75rem;"></i>' : ''}
          <span>${escapeHtml(itemVal)}</span>
        </button>
        <button type="button" data-remove-val="${escapeHtml(itemVal)}" style="
          background: rgba(95, 43, 48, 0.85);
          color: #fc8181;
          border: none;
          border-left: 1px solid rgba(255, 255, 255, 0.14);
          padding: 0 11px;
          font-size: 0.78rem;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        " title="ลบปุ่ม ${escapeHtml(itemVal)}">
          <i class="fa-solid fa-xmark" style="pointer-events: none;"></i>
        </button>
      </div>
    `;
  }).join('');

  boxEl.querySelectorAll('button[data-pick-val]').forEach((btn) => {
    btn.onclick = async () => {
      if (isImpersonatingMode()) {
        await showReadOnlyImpersonateAlert('แก้ไขตารางเรียน');
        return;
      }
      if (!targetInput) return;
      const pickedVal = btn.getAttribute('data-pick-val');
      targetInput.value = (targetInput.value.trim() === pickedVal) ? '' : pickedVal;
      renderChipsForConfig(cfg);
    };
  });

  boxEl.querySelectorAll('button[data-remove-val]').forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      if (isImpersonatingMode()) {
        await showReadOnlyImpersonateAlert('แก้ไขตารางเรียน');
        return;
      }
      if (!hasPermission('canManageSchedules')) return;
      const targetVal = btn.getAttribute('data-remove-val');
      cfg.customPresets = cfg.customPresets.filter(v => v !== targetVal);
      if (!cfg.hiddenPresets.includes(targetVal)) {
        cfg.hiddenPresets.push(targetVal);
      }
      if (targetInput && targetInput.value.trim() === targetVal) {
        targetInput.value = '';
      }
      renderChipsForConfig(cfg);
      await saveSchedulePresetToDB(cfg);
    };
  });
}

function renderAllScheduleSelectorChips() {
  Object.values(scheduleChipConfigs).forEach((cfg) => {
    renderChipsForConfig(cfg);
  });
}

async function commitPendingScheduleChipInputs() {
  if (isImpersonatingMode()) return false;
  for (const cfg of Object.values(scheduleChipConfigs)) {
    const newInputEl = document.getElementById(cfg.newInputId);
    const targetInputEl = cfg.getInputEl();
    if (newInputEl && newInputEl.value.trim() !== '') {
      if (cfg.key === 'periodTime') {
        const digits = newInputEl.value.replace(/\D/g, '');
        if (digits.length !== 8) {
          await showSystemDialog({
            title: 'รูปแบบเวลาไม่ครบถ้วน',
            message: 'กรุณากรอกเวลาเรียนเป็นตัวเลขให้ครบ 8 หลัก\n(เช่น 08301030 ระบบจะแปลงเป็น 08:30 - 10:30 น. อัตโนมัติ)',
            type: 'warning'
          });
          newInputEl.focus();
          return false;
        }
        if (!isValidPeriodTimeDigits(digits)) {
          await showSystemDialog({
            title: 'รูปแบบเวลาไม่ถูกต้อง',
            message: 'กรุณากรอกชั่วโมง (00-23) และนาที (00-59) ให้ถูกต้องครับ',
            type: 'warning'
          });
          newInputEl.focus();
          return false;
        }
      }

      let typedVal = newInputEl.value.trim();
      if (typeof cfg.formatValue === 'function') {
        typedVal = cfg.formatValue(typedVal);
      }
      if (typedVal) {
        cfg.hiddenPresets = cfg.hiddenPresets.filter(v => v !== typedVal);
        if (!cfg.customPresets.includes(typedVal)) {
          cfg.customPresets.push(typedVal);
        }
        if (targetInputEl) targetInputEl.value = typedVal;
        newInputEl.value = '';
        await saveSchedulePresetToDB(cfg);
      }
    }
  }
  return true;
}

function compressImage(file, maxWidth = 800, quality = 0.5) {
  return new Promise((resolve, reject) => {
    if ('createImageBitmap' in window) {
      createImageBitmap(file)
        .then((bitmap) => {
          let width = bitmap.width;
          let height = bitmap.height;

          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(bitmap, 0, 0, width, height);

          bitmap.close();
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          canvas.width = 0;
          canvas.height = 0;
          resolve(dataUrl);
        })
        .catch(() => fallbackFileReader(file, maxWidth, quality, resolve, reject));
    } else {
      fallbackFileReader(file, maxWidth, quality, resolve, reject);
    }
  });
}

function fallbackFileReader(file, maxWidth, quality, resolve, reject) {
  const reader = new FileReader();
  reader.readAsDataURL(file);
  reader.onload = (event) => {
    const img = new Image();
    img.src = event.target.result;
    img.onload = () => {
      let width = img.width;
      let height = img.height;

      if (width > maxWidth) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);

      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      canvas.width = 0;
      canvas.height = 0;
      resolve(dataUrl);
    };
    img.onerror = (err) => reject(err);
  };
  reader.onerror = (err) => reject(err);
}

function getSortedRoomIds() {
  return Object.keys(roomsData).sort((a, b) => {
    const nameA = roomsData[a]?.name || '';
    const nameB = roomsData[b]?.name || '';

    const matchA = nameA.match(/\d+/) || [0];
    const matchB = nameB.match(/\d+/) || [0];

    const numA = parseInt(matchA[0], 10);
    const numB = parseInt(matchB[0], 10);

    if (numA !== numB) {
      return numA - numB;
    }

    return nameA.localeCompare(nameB, 'th', { numeric: true, sensitivity: 'base' });
  });
}

function getRoomCheckedCount(room) {
  if (!room || !room.items) return 0;
  let count = 0;
  if (room.items.light?.closed !== null && room.items.light?.closed !== undefined) count++;
  if (room.items.breaker?.closed !== null && room.items.breaker?.closed !== undefined) count++;
  if (room.items.air?.closed !== null && room.items.air?.closed !== undefined) count++;
  return count;
}

function isRoomFullyChecked(room) {
  return getRoomCheckedCount(room) === 3;
}

function checkAllRoomsCompletion() {
  const roomIds = Object.keys(roomsData);
  if (roomIds.length === 0) return { total: 0, checked: 0, isAllDone: false };

  let checkedCount = 0;
  roomIds.forEach(id => {
    if (isRoomFullyChecked(roomsData[id])) {
      checkedCount++;
    }
  });

  return {
    total: roomIds.length,
    checked: checkedCount,
    isAllDone: checkedCount === roomIds.length
  };
}

// -------------------------------------------------------------
// 2. DOM Initialization & Event Listeners Binding
// -------------------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
  if (localStorage.getItem('isInspectorLoggedIn') !== 'true' && !isImpersonatingMode()) {
    window.location.href = 'login.html';
    return;
  }

  if (SCHOOL_INFO?.name) {
    document.title = `รายงานการตรวจห้องเรียน - ${SCHOOL_INFO.name}`;
    const schoolNameDisplay = document.getElementById('schoolNameDisplay') || document.getElementById('inspectionSchoolBadge');
    if (schoolNameDisplay) {
      schoolNameDisplay.textContent = SCHOOL_INFO.name;
      schoolNameDisplay.style.display = 'inline-block';
    }
  }

  globalLoader = document.getElementById('globalLoader');
  loadingText = document.getElementById('loadingText');
  dateTextDisplay = document.getElementById('dateTextDisplay');
  dayStatusBadge = document.getElementById('dayStatusBadge');
  prevDateBtn = document.getElementById('prevDateBtn');
  nextDateBtn = document.getElementById('nextDateBtn');
  calendarBtn = document.getElementById('calendarBtn');
  nativeDatePicker = document.getElementById('nativeDatePicker');
  roomCardsContainer = document.getElementById('roomCardsContainer');

  completeInspectionBtn = document.getElementById('completeInspectionBtn');
  viewHistoryBtn = document.getElementById('viewHistoryBtn');
  navHistoryBtn = document.getElementById('navHistoryBtn');
  historyModal = document.getElementById('historyModal');
  closeHistoryModal = document.getElementById('closeHistoryModal');
  closeHistoryModalBtn = document.getElementById('closeHistoryModalBtn');
  historyDateList = document.getElementById('historyDateList');

  homeBtn = document.getElementById('homeBtn');

  addReportBtn = document.getElementById('addReportBtn');
  addEditModal = document.getElementById('addEditModal');
  closeAddModal = document.getElementById('closeAddModal');
  closeAddModalBtn = document.getElementById('closeAddModalBtn');
  saveRoomBtn = document.getElementById('saveRoomBtn');
  roomNameInput = document.getElementById('roomNameInput');
  scheduleDaySelect = document.getElementById('scheduleDaySelect');
  roomTeacherInput = document.getElementById('roomTeacherInput');
  roomSubjectInput = document.getElementById('roomSubjectInput');
  roomClassGroupInput = document.getElementById('roomClassGroupInput');
  roomPeriodTimeInput = document.getElementById('roomPeriodTimeInput');
  modalRoomList = document.getElementById('modalRoomList');
  editingRoomId = document.getElementById('editingRoomId');
  cancelEditRoomBtn = document.getElementById('cancelEditRoomBtn');
  saveRoomIcon = document.getElementById('saveRoomIcon');
  saveRoomBtnText = document.getElementById('saveRoomBtnText');
  openAddNewRoomFormBtn = document.getElementById('openAddNewRoomFormBtn');
  roomFormContainer = document.getElementById('roomFormContainer');
  formTitleText = document.getElementById('formTitleText');

  settingsBtn = document.getElementById('settingsBtn');
  headerSettingsBtn = document.getElementById('headerSettingsBtn');
  settingsModal = document.getElementById('settingsModal');
  closeSettingsModal = document.getElementById('closeSettingsModal');
  saveSettingsBtn = document.getElementById('saveSettingsBtn');
  themeToggleBtn = document.getElementById('themeToggleBtn');
  modalThemeToggleBtn = document.getElementById('modalThemeToggleBtn');
  primaryColorPicker = document.getElementById('primaryColorPicker');
  primaryColorHexText = document.getElementById('primaryColorHexText');
  resetThemeBtn = document.getElementById('resetThemeBtn');
  settingsUserRoleText = document.getElementById('settingsUserRoleText');
  settingsUserPermissionsBox = document.getElementById('settingsUserPermissionsBox');

  profileTitleSelect = document.getElementById('profileTitleSelect');
  profileNameInput = document.getElementById('profileNameInput');
  saveProfileNameBtn = document.getElementById('saveProfileNameBtn');
  nameSettingContainer = document.getElementById('nameSettingContainer');

  settingsRoomInput = document.getElementById('settingsRoomInput');
  settingsAddRoomBtn = document.getElementById('settingsAddRoomBtn');
  noAssignedRoomBtn = document.getElementById('noAssignedRoomBtn');
  settingsRoomChips = document.getElementById('settingsRoomChips');
  availableRoomChipsContainer = document.getElementById('availableRoomChipsContainer');

  loginTriggerBtn = document.getElementById('loginTriggerBtn');
  userStatusIcon = document.getElementById('userStatusIcon');
  userStatusText = document.getElementById('userStatusText');

  imageViewerModal = document.getElementById('imageViewerModal');
  fullImageViewer = document.getElementById('fullImageViewer');
  downloadImgBtn = document.getElementById('downloadImgBtn');
  closeViewerBtn = document.getElementById('closeViewerBtn');

  imageSourceModal = document.getElementById('imageSourceModal');
  closeImageSourceModal = document.getElementById('closeImageSourceModal');
  captureCameraBtn = document.getElementById('captureCameraBtn');
  chooseGalleryBtn = document.getElementById('chooseGalleryBtn');

  imageAnnotateModal = document.getElementById('imageAnnotateModal');
  cancelAnnotateBtn = document.getElementById('cancelAnnotateBtn');
  undoAnnotateBtn = document.getElementById('undoAnnotateBtn');
  clearAnnotateBtn = document.getElementById('clearAnnotateBtn');
  annotateCanvas = document.getElementById('annotateCanvas');
  confirmAnnotateUploadBtn = document.getElementById('confirmAnnotateUploadBtn');

  exportBackupBtn = document.getElementById('exportBackupBtn');
  importBackupInput = document.getElementById('importBackupInput');

  roomSearchInput = document.getElementById('roomSearchInput');
  clearSearchBtn = document.getElementById('clearSearchBtn');
  showAllRoomsBtn = document.getElementById('showAllRoomsBtn');
  showMyRoomsBtn = document.getElementById('showMyRoomsBtn');

  initAllScheduleChipWidgets();
  initImageAnnotationUI();
  ensureImageViewerNavigationUI();
  setupImpersonationBanner();
  applyPermissionsToUI();

  onAuthStateChanged(auth, async (user) => {
    if (!isAuthReadyChecked && typeof auth.authStateReady === 'function') {
      isAuthReadyChecked = true;
      try {
        await auth.authStateReady();
        user = auth.currentUser || user;
      } catch (e) {
        console.warn("authStateReady warning:", e);
      }
    }

    currentUser = user;

    if (authGraceTimer) {
      clearTimeout(authGraceTimer);
      authGraceTimer = null;
    }

    if (missingDocTimer) {
      clearTimeout(missingDocTimer);
      missingDocTimer = null;
    }

    if (unsubscribeUserDoc) {
      unsubscribeUserDoc();
      unsubscribeUserDoc = null;
    }

    if (!user) {
      if (localStorage.getItem('isInspectorLoggedIn') === 'true' || isImpersonatingMode()) {
        authGraceTimer = setTimeout(() => {
          if (!auth.currentUser && !isImpersonatingMode()) {
            forceUserLogout();
          }
        }, 3000);
        return;
      }
      forceUserLogout();
      return;
    }

    const isImpersonating = isImpersonatingMode();
    const targetDocId = (isImpersonating && localStorage.getItem('impersonatedUserId'))
      ? localStorage.getItem('impersonatedUserId')
      : user.uid;

    const userDocRef = doc(db, "users", targetDocId);
    unsubscribeUserDoc = onSnapshot(userDocRef, (docSnap) => {
      if (!docSnap.exists() && docSnap.metadata?.fromCache) {
        return;
      }

      if (!docSnap.exists()) {
        if (missingDocTimer) clearTimeout(missingDocTimer);
        missingDocTimer = setTimeout(async () => {
          try {
            if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
            const recheckSnap = await getDoc(userDocRef);
            if (!recheckSnap.exists()) {
              if (isImpersonatingMode()) {
                await showSystemDialog({
                  title: 'ไม่พบบัญชีผู้ใช้',
                  message: 'ไม่พบข้อมูลบัญชีผู้ใช้เป้าหมายในระบบ กำลังกลับสู่โหมดแอดมิน',
                  type: 'warning'
                });
                document.getElementById('exitImpersonateBtn')?.click();
              } else {
                forceUserLogout("ไม่พบข้อมูลบัญชีผู้ใช้งานในระบบ (หรือบัญชีถูกลบแล้ว)");
              }
            }
          } catch (err) {
            console.warn("Recheck user doc warning:", err);
          }
        }, 2500);
        return;
      }

      if (missingDocTimer) {
        clearTimeout(missingDocTimer);
        missingDocTimer = null;
      }

      const userData = docSnap.data();

      if (!isImpersonatingMode()) {
        if (userData.isSuspended === true && userData.role !== 'admin') {
          const reasonText = userData.suspendReason ? `\nเหตุผล: ${userData.suspendReason}` : '';
          forceUserLogout(`บัญชีของคุณถูกระงับการใช้งานชั่วคราว กรุณาติดต่อผู้ดูแลระบบ${reasonText}`);
          return;
        }

        if (userData.role !== 'admin' && userData.isApproved === false) {
          forceUserLogout("สิทธิ์การใช้งานของคุณถูกระงับ กรุณาติดต่อผู้ดูแลระบบ");
          return;
        }
      }

      const roomArray = Array.isArray(userData.assignedRooms) ? userData.assignedRooms : [];
      const userNoRooms = (userData.noAssignedRooms === true) && roomArray.length === 0;
      const userRoleVal = userData.role || 'inspector';
      const rawPerms = (userData.permissions && typeof userData.permissions === 'object') ? userData.permissions : {};
      const serviceScopedPerms = (userData.servicePermissions && typeof userData.servicePermissions.inspection === 'object')
        ? userData.servicePermissions.inspection
        : {};
      const userPermsVal = { ...rawPerms, ...serviceScopedPerms };
      const allowedServicesVal = Array.isArray(userData.allowedServices) ? userData.allowedServices : null;

      currentUserRole = userRoleVal;
      currentUserPermissions = userPermsVal;
      currentAllowedServices = allowedServicesVal;

      if (
        inspectionServiceDoc &&
        userRoleVal !== 'admin' &&
        !isImpersonatingMode() &&
        Array.isArray(allowedServicesVal) &&
        !allowedServicesVal.includes(inspectionServiceDoc.id)
      ) {
        showSystemDialog({
          title: 'ไม่มีสิทธิ์เข้าใช้งานบริการ',
          message: 'คุณไม่ได้รับสิทธิ์เข้าใช้งานระบบตรวจห้องเรียน กรุณาติดต่อผู้ดูแลระบบ',
          type: 'warning'
        }).then(() => {
          window.location.href = '../index.html';
        });
        return;
      }

      localStorage.setItem('isInspectorLoggedIn', 'true');
      localStorage.setItem('inspectorName', userData.name || 'ผู้ตรวจสอบ');
      localStorage.setItem('userRole', userRoleVal);
      localStorage.setItem('assignedRooms', JSON.stringify(roomArray));
      localStorage.setItem('noAssignedRooms', String(userNoRooms));
      localStorage.setItem('userPermissions', JSON.stringify(userPermsVal));
      if (allowedServicesVal !== null) {
        localStorage.setItem('allowedServices', JSON.stringify(allowedServicesVal));
      }

      settingsAssignedRooms = [...roomArray];
      isNoAssignedRooms = userNoRooms;
      updateNoAssignedRoomBtnUI();
      renderSettingsRoomChips();
      setupImpersonationBanner(userData);
      applyPermissionsToUI();
      updateAuthUI();
      syncAllSchedulePresetsFromDB();
    }, (err) => {
      console.error("User doc listen error:", err);
    });

    listenToInspectionServiceConfig();
  });

  if (scheduleDaySelect) {
    scheduleDaySelect.onchange = () => {
      const idToEdit = editingRoomId ? editingRoomId.value.trim() : '';
      if (idToEdit && roomsData[idToEdit]) {
        loadScheduleToForm(roomsData[idToEdit], scheduleDaySelect.value);
      }
    };
  }

  if (settingsAddRoomBtn) settingsAddRoomBtn.onclick = addSettingsRoom;
  if (noAssignedRoomBtn) {
    noAssignedRoomBtn.onclick = toggleNoAssignedRoomState;
  }
  if (settingsRoomInput) {
    settingsRoomInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addSettingsRoom();
      }
    };
    settingsRoomInput.oninput = () => {
      if (isImpersonatingMode()) return;
      if (settingsRoomInput.value.trim() !== '') {
        isSettingsChanged = true;
      }
    };
  }

  if (profileTitleSelect) {
    profileTitleSelect.onchange = () => {
      if (!isImpersonatingMode()) isSettingsChanged = true;
    };
  }
  if (profileNameInput) {
    profileNameInput.oninput = () => {
      if (!isImpersonatingMode()) isSettingsChanged = true;
    };
  }

  if (roomSearchInput) {
    roomSearchInput.addEventListener('input', (e) => {
      const query = e.target.value.trim().toLowerCase();
      if (clearSearchBtn) {
        clearSearchBtn.style.display = query ? 'block' : 'none';
      }
      filterAndRenderRoomCards(query);
    });
  }

  if (clearSearchBtn) {
    clearSearchBtn.onclick = () => {
      if (roomSearchInput) roomSearchInput.value = '';
      clearSearchBtn.style.display = 'none';
      filterAndRenderRoomCards('');
    };
  }

  if (showAllRoomsBtn && showMyRoomsBtn) {
    showAllRoomsBtn.onclick = async () => {
      if (!hasPermission('canViewAllRooms')) {
        await showSystemDialog({
          title: 'จำกัดสิทธิ์การมองเห็น',
          message: 'คุณไม่มีสิทธิ์ดูข้อมูลห้องเรียนทั้งหมดในโรงเรียน (ดูได้เฉพาะห้องที่ได้รับมอบหมาย)',
          type: 'warning'
        });
        return;
      }
      filterMode = 'all';
      updateFilterTabUI();
      filterAndRenderRoomCards(roomSearchInput ? roomSearchInput.value.trim().toLowerCase() : '');
    };

    showMyRoomsBtn.onclick = () => {
      filterMode = 'my';
      updateFilterTabUI();
      filterAndRenderRoomCards(roomSearchInput ? roomSearchInput.value.trim().toLowerCase() : '');
    };
  }

  initTheme();
  initPrimaryColor();
  updateAuthUI();
  updateDateDisplay();
  bindUIEvents();
  initGlobalEvents();

  syncAllSchedulePresetsFromDB();
  loadDataFromFirestore();
});

function updateFilterTabUI() {
  if (!showAllRoomsBtn || !showMyRoomsBtn) return;
  if (filterMode === 'all') {
    showAllRoomsBtn.style.background = 'var(--primary-color, #319795)';
    showAllRoomsBtn.style.borderColor = 'var(--primary-color, #319795)';
    showAllRoomsBtn.style.color = '#fff';

    showMyRoomsBtn.style.background = 'var(--card-bg)';
    showMyRoomsBtn.style.borderColor = 'var(--modal-border)';
    showMyRoomsBtn.style.color = 'var(--text-main)';
  } else {
    showMyRoomsBtn.style.background = 'var(--primary-color, #319795)';
    showMyRoomsBtn.style.borderColor = 'var(--primary-color, #319795)';
    showMyRoomsBtn.style.color = '#fff';

    showAllRoomsBtn.style.background = 'var(--card-bg)';
    showAllRoomsBtn.style.borderColor = 'var(--modal-border)';
    showAllRoomsBtn.style.color = 'var(--text-main)';
  }
}

function filterAndRenderRoomCards(query = '') {
  if (!roomCardsContainer) return;
  const cards = roomCardsContainer.querySelectorAll('.room-card');
  const currentDayKey = getDayKey(currentDate);
  const allowAllRooms = hasPermission('canViewAllRooms');

  let cleanInspectorName = inspectorName.trim();
  for (const prefix of titlePrefixes) {
    if (cleanInspectorName.startsWith(prefix)) {
      cleanInspectorName = cleanInspectorName.substring(prefix.length).trim();
      break;
    }
  }
  const firstInspectorName = cleanInspectorName.split(/\s+/)[0].trim();

  let visibleCount = 0;

  cards.forEach(card => {
    const roomId = card.id;
    const room = roomsData[roomId];
    const sched = getRoomScheduleForDay(room, currentDayKey);
    const teacherName = (sched.teacher || '').trim();
    const isAssigned = isRoomAssignedToCurrentUser(roomId, room);

    let isAllowedToSee = true;
    if (!allowAllRooms) {
      isAllowedToSee = isAssigned;
    } else if (filterMode === 'my') {
      const matchesTeacher = cleanInspectorName !== '' && (
        teacherName.includes(inspectorName) ||
        teacherName.includes(cleanInspectorName) ||
        (firstInspectorName !== '' && teacherName.includes(firstInspectorName))
      );
      isAllowedToSee = isAssigned || matchesTeacher;
    }

    const textContent = card.innerText.toLowerCase();
    const matchesSearch = !query || textContent.includes(query);

    if (isAllowedToSee && matchesSearch) {
      card.style.display = 'flex';
      visibleCount++;
    } else {
      card.style.display = 'none';
    }
  });

  const existingEmptyNotice = document.getElementById('noAssignedRoomsNotice');
  if (existingEmptyNotice) existingEmptyNotice.remove();

  if (!allowAllRooms && Object.keys(roomsData).length > 0 && visibleCount === 0 && !query) {
    const notice = document.createElement('div');
    notice.id = 'noAssignedRoomsNotice';
    notice.style.cssText = `
      grid-column: 1 / -1;
      text-align: center;
      padding: 28px 18px;
      background: var(--card-bg);
      border: 1px dashed var(--modal-border);
      border-radius: 16px;
      color: var(--text-main);
      font-size: 0.9rem;
      line-height: 1.6;
    `;
    notice.innerHTML = isNoAssignedRooms
      ? `
        <i class="fa-solid fa-ban" style="font-size: 1.8rem; color: #f87171; margin-bottom: 8px; display: block;"></i>
        <strong>บัญชีของคุณตั้งค่าเป็น "ไม่มีห้องที่ต้องรับผิดชอบ"</strong><br>
        <span style="font-size: 0.82rem; color: var(--nav-icon);">หากต้องการเลือกห้องดูแล สามารถเข้าไปปรับเปลี่ยนได้ที่ปุ่ม "ตั้งค่า"</span>
      `
      : `
        <i class="fa-solid fa-door-closed" style="font-size: 1.8rem; color: #f1c40f; margin-bottom: 8px; display: block;"></i>
        <strong>คุณยังไม่มีห้องเรียนที่ได้รับมอบหมายให้ดูแล</strong><br>
        <span style="font-size: 0.82rem; color: var(--nav-icon);">กรุณาเลือกห้องดูแลในปุ่ม "ตั้งค่า" หรือติดต่อผู้ดูแลระบบเพื่อเปิดสิทธิ์ "ดูข้อมูลห้องเรียนทั้งหมดในโรงเรียน"</span>
      `;
    roomCardsContainer.appendChild(notice);
  }

  updateDayStatusUI();
}

async function toggleNoAssignedRoomState() {
  if (isImpersonatingMode()) {
    await showReadOnlyImpersonateAlert('เปลี่ยนการตั้งค่าห้องที่รับผิดชอบ');
    return;
  }
  isNoAssignedRooms = !isNoAssignedRooms;
  if (isNoAssignedRooms) {
    settingsAssignedRooms = [];
    if (settingsRoomInput) settingsRoomInput.value = '';
  }
  isSettingsChanged = true;
  updateNoAssignedRoomBtnUI();
  renderSettingsRoomChips();
}

function updateNoAssignedRoomBtnUI() {
  if (!noAssignedRoomBtn) return;
  noAssignedRoomBtn.classList.toggle('active', isNoAssignedRooms);
  noAssignedRoomBtn.setAttribute('aria-pressed', String(isNoAssignedRooms));
}

function resetSettingsFormValues() {
  isSettingsChanged = false;

  try {
    const savedRooms = JSON.parse(localStorage.getItem('assignedRooms') || '[]');
    settingsAssignedRooms = Array.isArray(savedRooms) ? [...savedRooms] : [];
  } catch (e) {
    settingsAssignedRooms = [];
  }

  isNoAssignedRooms = (localStorage.getItem('noAssignedRooms') === 'true') && settingsAssignedRooms.length === 0;
  updateNoAssignedRoomBtnUI();

  if (settingsRoomInput) settingsRoomInput.value = '';

  if (profileTitleSelect && profileNameInput) {
    let matchedTitle = "นาย";
    let cleanName = inspectorName;

    for (const title of titlePrefixes) {
      if (inspectorName.startsWith(title)) {
        matchedTitle = title;
        cleanName = inspectorName.substring(title.length).trim();
        break;
      }
    }

    profileTitleSelect.value = matchedTitle;
    profileNameInput.value = cleanName;
  }

  applyImpersonationLockToSettingsUI();
  renderSettingsRoomChips();
}

function openSettingsModalFunc(e) {
  if (e) e.preventDefault();
  if (!settingsModal) return;
  resetSettingsFormValues();
  renderAvailableRoomQuickSelect();
  renderSettingsPermissionsSummary();
  settingsModal.style.display = 'flex';
  settingsModal.classList.add('active');
}

async function safeCloseSettingsModal() {
  if (isSettingsChanged && !isImpersonatingMode()) {
    const isConfirmAbandon = await showSystemDialog({
      title: 'ยังไม่ได้บันทึกการตั้งค่า',
      message: 'คุณมีการเปลี่ยนแปลงข้อมูลตั้งค่าที่ยังไม่ได้บันทึก ต้องการละทิ้งการเปลี่ยนแปลงใช่หรือไม่?',
      type: 'warning',
      isConfirm: true,
      confirmText: 'ละทิ้งข้อมูล'
    });
    if (!isConfirmAbandon) {
      return;
    }
  }

  resetSettingsFormValues();
  if (settingsModal) {
    settingsModal.classList.remove('active');
    settingsModal.style.display = 'none';
  }
}

function renderSettingsRoomChips() {
  if (!settingsRoomChips) return;

  const isImpersonating = isImpersonatingMode();
  const sortedRoomIds = getSortedRoomIds();
  const systemRoomNums = new Set(
    sortedRoomIds.map(id => (roomsData[id]?.name || '').replace(/^ห้อง\s*/g, '').trim())
  );

  const extraCustomRooms = settingsAssignedRooms.filter(r => {
    const num = String(r || '').replace(/^ห้อง\s*/g, '').trim();
    return num && !systemRoomNums.has(num);
  });

  settingsRoomChips.innerHTML = extraCustomRooms.map((room) => {
    const displayName = formatRoomDisplayName(room);
    return `
      <div class="room-chip">
        <span>${escapeHtml(displayName)}</span>
        ${!isImpersonating ? `<i class="fa-solid fa-xmark remove-room-btn" data-room="${escapeHtml(room)}"></i>` : ''}
      </div>
    `;
  }).join('');

  if (!isImpersonating) {
    settingsRoomChips.querySelectorAll('.remove-room-btn').forEach(btn => {
      btn.onclick = (e) => {
        const targetRoom = e.target.getAttribute('data-room');
        settingsAssignedRooms = settingsAssignedRooms.filter(r => r !== targetRoom);
        isSettingsChanged = true;
        renderSettingsRoomChips();
        renderAvailableRoomQuickSelect();
      };
    });
  }

  renderAvailableRoomQuickSelect();
}

function renderAvailableRoomQuickSelect() {
  if (!availableRoomChipsContainer) return;

  const isImpersonating = isImpersonatingMode();
  const sortedRoomIds = getSortedRoomIds();

  if (sortedRoomIds.length === 0) {
    availableRoomChipsContainer.innerHTML = `<span style="font-size: 0.8rem; color: var(--nav-icon);">ยังไม่มีรายการห้องเรียนในระบบ</span>`;
    return;
  }

  let html = '';
  sortedRoomIds.forEach(id => {
    const rawName = roomsData[id]?.name || '';
    const roomNum = rawName.replace(/^ห้อง\s*/g, '').trim();
    const displayName = formatRoomDisplayName(rawName);
    const isSelected = !isNoAssignedRooms && (
      settingsAssignedRooms.includes(roomNum) ||
      settingsAssignedRooms.includes(rawName) ||
      settingsAssignedRooms.includes(displayName)
    );

    html += `
      <button type="button" class="quick-room-btn ${isSelected ? 'selected' : ''}" data-room="${escapeHtml(roomNum)}" ${isImpersonating ? 'disabled style="cursor: not-allowed; opacity: 0.78;"' : ''}>
        ${isSelected ? '<i class="fa-solid fa-check"></i>' : '+'} ${escapeHtml(displayName)}
      </button>
    `;
  });

  availableRoomChipsContainer.innerHTML = html;

  availableRoomChipsContainer.querySelectorAll('.quick-room-btn[data-room]').forEach(btn => {
    btn.onclick = async () => {
      if (isImpersonatingMode()) {
        await showReadOnlyImpersonateAlert('เปลี่ยนห้องที่รับผิดชอบ');
        return;
      }
      const roomNum = btn.getAttribute('data-room');
      const index = settingsAssignedRooms.indexOf(roomNum);

      if (index > -1) {
        settingsAssignedRooms.splice(index, 1);
      } else {
        settingsAssignedRooms.push(roomNum);
        isNoAssignedRooms = false;
        updateNoAssignedRoomBtnUI();
      }

      isSettingsChanged = true;
      renderSettingsRoomChips();
    };
  });
}

async function addSettingsRoom() {
  if (isImpersonatingMode()) {
    await showReadOnlyImpersonateAlert('เพิ่มห้องที่รับผิดชอบ');
    return;
  }
  if (!settingsRoomInput) return;
  const roomVal = settingsRoomInput.value.trim().replace(/^ห้อง\s*/g, '');
  if (!roomVal) {
    await showSystemDialog({
      title: 'ยังไม่ได้กรอกหมายเลขห้อง',
      message: 'กรุณากรอกหมายเลขห้องก่อนกดเพิ่มครับ',
      type: 'warning'
    });
    settingsRoomInput.focus();
    return;
  }
  if (settingsAssignedRooms.includes(roomVal)) {
    await showSystemDialog({
      title: 'หมายเลขห้องซ้ำ',
      message: `หมายเลขห้อง ${roomVal} ถูกเพิ่มไว้แล้วครับ`,
      type: 'warning'
    });
    return;
  }
  isNoAssignedRooms = false;
  updateNoAssignedRoomBtnUI();
  settingsAssignedRooms.push(roomVal);
  settingsRoomInput.value = '';
  isSettingsChanged = true;
  renderSettingsRoomChips();
}

async function forceUserLogout(message) {
  localStorage.removeItem('isInspectorLoggedIn');
  localStorage.removeItem('inspectorName');
  localStorage.removeItem('userRole');
  localStorage.removeItem('isApproved');
  localStorage.removeItem('username');
  localStorage.removeItem('assignedRooms');
  localStorage.removeItem('noAssignedRooms');
  localStorage.removeItem('userPermissions');
  localStorage.removeItem('allowedServices');
  localStorage.removeItem('isImpersonating');
  localStorage.removeItem('impersonatedUserId');
  localStorage.removeItem('adminBackupSession');

  try {
    await signOut(auth);
  } catch (e) {
    console.error("SignOut error:", e);
  }

  if (message) {
    await showSystemDialog({
      title: 'แจ้งเตือนระบบ',
      message: message,
      type: 'warning'
    });
  }
  window.location.href = 'login.html';
}

function loadScheduleToForm(room, dayKey) {
  const sched = getRoomScheduleForDay(room, dayKey);
  if (roomTeacherInput) {
    roomTeacherInput.value = sched.teacher !== 'ไม่ระบุ' ? formatTeacherShortName(sched.teacher) : '';
  }
  if (roomSubjectInput) roomSubjectInput.value = sched.subject !== 'ไม่ระบุ' ? sched.subject : '';
  if (roomClassGroupInput) roomClassGroupInput.value = sched.classGroup !== 'ไม่ระบุ' ? sched.classGroup : '';
  if (roomPeriodTimeInput) {
    roomPeriodTimeInput.value = sched.periodTime !== 'ไม่ระบุ' ? formatPeriodTimeInput(sched.periodTime) : '';
  }

  Object.values(scheduleChipConfigs).forEach((cfg) => {
    const newInputEl = document.getElementById(cfg.newInputId);
    if (newInputEl) newInputEl.value = '';
  });

  renderAllScheduleSelectorChips();
}

function bindUIEvents() {
  if (loginTriggerBtn) {
    loginTriggerBtn.onclick = async (e) => {
      if (e) e.preventDefault();
      if (isImpersonatingMode()) {
        document.getElementById('exitImpersonateBtn')?.click();
        return;
      }

      const isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';

      if (isLoggedIn) {
        const isConfirm = await showSystemDialog({
          title: 'ยืนยันการออกจากระบบ',
          message: 'คุณต้องการออกจากระบบผู้ตรวจสอบหรือไม่?',
          type: 'warning',
          isConfirm: true,
          confirmText: 'ออกจากระบบ'
        });
        if (!isConfirm) {
          return false;
        }

        showLoading("กำลังออกจากระบบ...");
        await forceUserLogout();
      } else {
        window.location.href = 'login.html';
      }
    };
  }

  if (homeBtn) {
    homeBtn.onclick = () => {
      currentDate = new Date();
      updateDateDisplay();
      applyPermissionsToUI();
      loadDataFromFirestore();
    };
  }

  if (completeInspectionBtn) {
    completeInspectionBtn.onclick = async () => {
      if (isImpersonatingMode()) {
        await showReadOnlyImpersonateAlert('บันทึกหรือยกเลิกสถานะเสร็จสิ้น');
        return;
      }

      if (!isInspectorLoggedIn) {
        window.location.href = 'login.html';
        return;
      }

      if (!hasPermission('canCompleteInspection')) {
        await showSystemDialog({
          title: 'ไม่มีสิทธิ์ดำเนินการ',
          message: 'คุณไม่มีสิทธิ์บันทึกสถานะ "ตรวจสอบเสร็จสิ้นประจำวัน" กรุณาติดต่อผู้ดูแลระบบ',
          type: 'warning'
        });
        return;
      }

      const status = checkAllRoomsCompletion();
      if (!isDayCompleted && !status.isAllDone) {
        await showSystemDialog({
          title: 'ยังตรวจเช็กไม่ครบทุกห้อง',
          message: `เช็กแล้ว ${status.checked}/${status.total} ห้อง\nกรุณาเลือกสถานะให้ครบทั้ง 3 รายการก่อนบันทึกเสร็จสิ้น`,
          type: 'warning'
        });
        return;
      }

      const nextState = !isDayCompleted;
      const isConfirmed = await showSystemDialog({
        title: nextState ? 'ยืนยันบันทึกตรวจเสร็จสิ้น' : 'ยืนยันยกเลิกสถานะเสร็จสิ้น',
        message: nextState
          ? 'คุณต้องการบันทึกสถานะ "ตรวจสอบเสร็จสิ้นประจำวัน" ใช่หรือไม่?'
          : 'คุณต้องการยกเลิกสถานะเสร็จสิ้นของวันนี้เพื่อแก้ไขข้อมูลใช่หรือไม่?',
        type: nextState ? 'info' : 'warning',
        isConfirm: true
      });

      if (isConfirmed) {
        isDayCompleted = nextState;

        if (isDayCompleted) {
          const now = new Date();
          const hh = String(now.getHours()).padStart(2, '0');
          const mm = String(now.getMinutes()).padStart(2, '0');
          const ss = String(now.getSeconds()).padStart(2, '0');
          completedTimeStr = `${hh}:${mm}:${ss} น.`;
        } else {
          completedTimeStr = null;
        }

        updateDayStatusUI();
        renderRoomCards();
        await saveToFirestore();
        await showSystemDialog({
          title: isDayCompleted ? 'บันทึกเสร็จสิ้นแล้ว' : 'ยกเลิกสถานะเรียบร้อย',
          message: isDayCompleted
            ? `บันทึกสถานะ "ตรวจสอบเสร็จสิ้นประจำวัน" เรียบร้อยแล้ว!\nเวลาที่ตรวจเสร็จ: ${completedTimeStr}`
            : 'ยกเลิกสถานะเสร็จสิ้นแล้ว สามารถแก้ไขข้อมูลได้ตามปกติ',
          type: 'success'
        });
      }
    };
  }

  const openHistoryFunc = async () => {
    if (!hasPermission('canViewReports')) {
      await showSystemDialog({
        title: 'ไม่มีสิทธิ์เข้าถึง',
        message: 'คุณไม่มีสิทธิ์ดูรายงานสรุปผลและประวัติการตรวจสอบย้อนหลัง',
        type: 'warning'
      });
      return;
    }
    loadCompletedHistory();
    if (historyModal) historyModal.classList.add('active');
  };

  if (viewHistoryBtn) viewHistoryBtn.onclick = openHistoryFunc;
  if (navHistoryBtn) navHistoryBtn.onclick = openHistoryFunc;

  const closeHistoryFunc = () => {
    if (historyModal) historyModal.classList.remove('active');
  };

  if (closeHistoryModal) closeHistoryModal.onclick = closeHistoryFunc;
  if (closeHistoryModalBtn) closeHistoryModalBtn.onclick = closeHistoryFunc;

  if (themeToggleBtn) themeToggleBtn.onclick = toggleTheme;
  if (modalThemeToggleBtn) modalThemeToggleBtn.onclick = toggleTheme;

  if (primaryColorPicker) {
    primaryColorPicker.oninput = (e) => {
      applyPrimaryColor(e.target.value);
    };
  }

  if (resetThemeBtn) {
    resetThemeBtn.onclick = async () => {
      const isConfirmed = await showSystemDialog({
        title: 'ยืนยันการรีเซ็ตธีม',
        message: 'คุณต้องการรีเซ็ตสีหลักและธีมกลับเป็นค่าเริ่มต้นหรือไม่?',
        type: 'warning',
        isConfirm: true,
        confirmText: 'รีเซ็ตค่าเริ่มต้น'
      });
      if (isConfirmed) {
        applyTheme('dark');
        applyPrimaryColor(DEFAULT_PRIMARY_COLOR);
      }
    };
  }

  if (saveProfileNameBtn) {
    saveProfileNameBtn.onclick = saveProfileAndRoomsData;
  }

  if (closeImageSourceModal) {
    closeImageSourceModal.onclick = () => {
      if (imageSourceModal) imageSourceModal.classList.remove('active');
    };
  }

  if (captureCameraBtn) {
    captureCameraBtn.onclick = async () => {
      if (imageSourceModal) imageSourceModal.classList.remove('active');
      if (isImpersonatingMode()) {
        await showReadOnlyImpersonateAlert('อัปโหลดรูปภาพ');
        return;
      }
      openFileInput(true);
    };
  }

  if (chooseGalleryBtn) {
    chooseGalleryBtn.onclick = async () => {
      if (imageSourceModal) imageSourceModal.classList.remove('active');
      if (isImpersonatingMode()) {
        await showReadOnlyImpersonateAlert('อัปโหลดรูปภาพ');
        return;
      }
      openFileInput(false);
    };
  }

  if (prevDateBtn) prevDateBtn.onclick = () => changeDate(-1);
  if (nextDateBtn) nextDateBtn.onclick = () => changeDate(1);

  if (calendarBtn && nativeDatePicker) {
    calendarBtn.onclick = () => {
      try {
        if (typeof nativeDatePicker.showPicker === 'function') {
          nativeDatePicker.showPicker();
        } else {
          nativeDatePicker.click();
        }
      } catch (err) {
        nativeDatePicker.click();
      }
    };

    nativeDatePicker.onchange = async (e) => {
      if (e.target.value) {
        const parts = e.target.value.split('-');
        let selectedYear = parseInt(parts[0], 10);
        if (selectedYear > 2500) selectedYear -= 543;

        const pickedDate = new Date(selectedYear, parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        if (!hasPermission('canViewReports') && isDateBeforeToday(pickedDate)) {
          await showSystemDialog({
            title: 'ไม่มีสิทธิ์ดูข้อมูลย้อนหลัง',
            message: 'คุณไม่มีสิทธิ์ดูรายงานและประวัติการตรวจสอบย้อนหลัง (ดูได้เฉพาะวันที่ปัจจุบัน)',
            type: 'warning'
          });
          updateDateDisplay();
          return;
        }

        currentDate = pickedDate;
        updateDateDisplay();
        applyPermissionsToUI();
        loadDataFromFirestore();
      }
    };
  }

  if (addReportBtn) addReportBtn.onclick = openAddModal;
  if (closeAddModal) closeAddModal.onclick = closeAddModalFunc;
  if (closeAddModalBtn) closeAddModalBtn.onclick = closeAddModalFunc;

  if (openAddNewRoomFormBtn) {
    openAddNewRoomFormBtn.onclick = async () => {
      if (isImpersonatingMode()) {
        await showReadOnlyImpersonateAlert('แก้ไขตารางเรียน');
        return;
      }
      if (!hasPermission('canManageSchedules')) {
        await showSystemDialog({
          title: 'ไม่มีสิทธิ์ดำเนินการ',
          message: 'คุณไม่มีสิทธิ์แก้ไขตารางเรียน',
          type: 'warning'
        });
        return;
      }
      resetRoomForm();
      if (formTitleText) formTitleText.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> แก้ไขตารางเรียน';
      if (roomFormContainer) roomFormContainer.style.display = 'flex';
      if (openAddNewRoomFormBtn) openAddNewRoomFormBtn.style.display = 'none';
    };
  }

  if (saveRoomBtn) saveRoomBtn.onclick = handleSaveRoom;
  if (cancelEditRoomBtn) cancelEditRoomBtn.onclick = resetRoomForm;

  if (settingsBtn) settingsBtn.onclick = openSettingsModalFunc;
  if (headerSettingsBtn) headerSettingsBtn.onclick = openSettingsModalFunc;

  if (closeSettingsModal) closeSettingsModal.onclick = safeCloseSettingsModal;
  if (settingsModal) {
    settingsModal.onclick = (e) => {
      if (e.target === settingsModal) {
        safeCloseSettingsModal();
      }
    };
  }

  if (saveSettingsBtn && settingsModal) {
    saveSettingsBtn.onclick = () => {
      safeCloseSettingsModal();
    };
  }

  if (closeViewerBtn) closeViewerBtn.onclick = closeFullImageViewer;
  if (downloadImgBtn) downloadImgBtn.onclick = downloadCurrentViewerImage;

  if (imageViewerModal) {
    imageViewerModal.onclick = (e) => {
      if (e.target === imageViewerModal || e.target.classList.contains('image-viewer-content')) {
        closeFullImageViewer();
      }
    };
  }

  if (exportBackupBtn) exportBackupBtn.onclick = exportDayBackup;
  if (importBackupInput) importBackupInput.onchange = importDayBackup;

  window.addEventListener('storage', (e) => {
    if (e.key === `${STORAGE_PREFIX}appTheme` || e.key === 'appTheme' || e.key === 'theme') {
      applyTheme(e.newValue || 'dark');
    }
    if (e.key === `${STORAGE_PREFIX}appPrimaryColor` || e.key === 'appPrimaryColor' || e.key === 'primaryColor') {
      applyPrimaryColor(e.newValue || DEFAULT_PRIMARY_COLOR);
    }
    if (e.key === 'isInspectorLoggedIn' || e.key === 'userRole' || e.key === 'inspectorName' || e.key === 'assignedRooms' || e.key === 'noAssignedRooms' || e.key === 'userPermissions' || e.key === 'isImpersonating') {
      updateAuthUI();
    }
  });
}

async function saveProfileAndRoomsData() {
  if (isImpersonatingMode()) {
    await showReadOnlyImpersonateAlert('บันทึกข้อมูลส่วนตัวและห้องที่ดูแล');
    return false;
  }

  const selectedTitle = profileTitleSelect ? profileTitleSelect.value : '';
  const enteredName = profileNameInput ? profileNameInput.value.trim() : '';

  if (!enteredName) {
    await showSystemDialog({
      title: 'ข้อมูลไม่ครบถ้วน',
      message: 'กรุณากรอกชื่อ-นามสกุลในหน้าตั้งค่าก่อนบันทึกครับ',
      type: 'warning'
    });
    if (profileNameInput) profileNameInput.focus();
    return false;
  }

  if (settingsAssignedRooms.length === 0 && !isNoAssignedRooms) {
    await showSystemDialog({
      title: 'ยังไม่ได้ระบุห้องที่รับผิดชอบ',
      message: 'กรุณาเลือกห้อง, กรอกหมายเลขห้องเพิ่ม หรือกดปุ่ม "ไม่มีห้องที่ต้องรับผิดชอบ" ก่อนบันทึกครับ',
      type: 'warning'
    });
    if (settingsRoomInput) settingsRoomInput.focus();
    return false;
  }

  const fullDisplayName = `${selectedTitle}${enteredName}`;
  const finalRoomsList = isNoAssignedRooms ? [] : [...settingsAssignedRooms];

  try {
    if (saveProfileNameBtn) {
      saveProfileNameBtn.disabled = true;
      saveProfileNameBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังบันทึก...';
    }

    localStorage.setItem('inspectorName', fullDisplayName);
    localStorage.setItem('assignedRooms', JSON.stringify(finalRoomsList));
    localStorage.setItem('noAssignedRooms', String(isNoAssignedRooms));
    inspectorName = fullDisplayName;
    settingsAssignedRooms = finalRoomsList;

    const targetDocId = currentUser?.uid;

    if (targetDocId) {
      const userDocRef = doc(db, "users", targetDocId);
      await updateDoc(userDocRef, {
        name: fullDisplayName,
        assignedRooms: finalRoomsList,
        noAssignedRooms: isNoAssignedRooms
      });
    }

    window.dispatchEvent(new CustomEvent('appProfileUpdated', {
      detail: {
        name: fullDisplayName,
        assignedRooms: finalRoomsList,
        noAssignedRooms: isNoAssignedRooms
      }
    }));

    updateNoAssignedRoomBtnUI();
    updateAuthUI();
    applyPermissionsToUI();
    filterAndRenderRoomCards(roomSearchInput ? roomSearchInput.value.trim().toLowerCase() : '');
    syncAllSchedulePresetsFromDB();
    isSettingsChanged = false;
    const roomsText = isNoAssignedRooms
      ? 'ไม่มีห้องที่ต้องรับผิดชอบ'
      : finalRoomsList.map(r => formatRoomDisplayName(r)).join(', ');
    await showSystemDialog({
      title: 'บันทึกข้อมูลตั้งค่าสำเร็จ',
      message: `ชื่อผู้ใช้: ${fullDisplayName}\nห้องที่ดูแล: ${roomsText}`,
      type: 'success'
    });
    return true;
  } catch (err) {
    console.error("Error updating profile settings:", err);
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: 'เกิดข้อผิดพลาดในการบันทึกข้อมูลตั้งค่า กรุณาลองใหม่อีกครั้ง',
      type: 'danger'
    });
    return false;
  } finally {
    if (saveProfileNameBtn) {
      saveProfileNameBtn.disabled = false;
      saveProfileNameBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> บันทึกชื่อและห้อง';
    }
  }
}

// -------------------------------------------------------------
// 3. Theme, Primary Color & Auth Functions (แยกตามโรงเรียน + ซิงก์กลาง)
// -------------------------------------------------------------
function initTheme() {
  const savedTheme = localStorage.getItem(`${STORAGE_PREFIX}appTheme`) || localStorage.getItem('appTheme') || localStorage.getItem('theme') || 'dark';
  applyTheme(savedTheme);
}

function applyTheme(theme) {
  const isDark = theme === 'dark';
  document.documentElement.classList.toggle('dark-mode', isDark);
  document.documentElement.classList.toggle('light-mode', !isDark);
  document.body.classList.toggle('dark-mode', isDark);
  document.body.classList.toggle('light-mode', !isDark);

  if (themeToggleBtn) {
    themeToggleBtn.innerHTML = isDark ? '<i class="fa-solid fa-moon"></i>' : '<i class="fa-solid fa-sun"></i>';
  }
  if (modalThemeToggleBtn) {
    modalThemeToggleBtn.textContent = isDark ? 'สลับเป็นธีมสว่าง' : 'สลับเป็นธีมมืด';
  }

  localStorage.setItem(`${STORAGE_PREFIX}appTheme`, theme);
  localStorage.setItem('appTheme', theme);
  localStorage.setItem('theme', theme);
}

function toggleTheme() {
  const isDark = document.body.classList.contains('dark-mode');
  applyTheme(isDark ? 'light' : 'dark');
}

function initPrimaryColor() {
  const savedColor = localStorage.getItem(`${STORAGE_PREFIX}appPrimaryColor`) || localStorage.getItem('appPrimaryColor') || localStorage.getItem('primaryColor') || DEFAULT_PRIMARY_COLOR;
  applyPrimaryColor(savedColor);
}

function applyPrimaryColor(hexColor) {
  document.documentElement.style.setProperty('--primary-color', hexColor);
  if (primaryColorPicker) primaryColorPicker.value = hexColor;
  if (primaryColorHexText) primaryColorHexText.textContent = hexColor.toUpperCase();
  localStorage.setItem(`${STORAGE_PREFIX}appPrimaryColor`, hexColor);
  localStorage.setItem('appPrimaryColor', hexColor);
  localStorage.setItem('primaryColor', hexColor);
}

function updateAuthUI() {
  isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
  inspectorName = localStorage.getItem('inspectorName') || localStorage.getItem('username') || 'ผู้ตรวจสอบ';
  currentUserRole = localStorage.getItem('userRole') || 'inspector';

  try {
    currentUserPermissions = JSON.parse(localStorage.getItem('userPermissions') || '{}') || {};
  } catch (e) {
    currentUserPermissions = {};
  }

  try {
    const savedRooms = JSON.parse(localStorage.getItem('assignedRooms') || '[]');
    if (Array.isArray(savedRooms)) {
      settingsAssignedRooms = [...savedRooms];
    }
  } catch (e) {}

  isNoAssignedRooms = (localStorage.getItem('noAssignedRooms') === 'true') && settingsAssignedRooms.length === 0;
  updateNoAssignedRoomBtnUI();
  renderSettingsRoomChips();

  if (!isInspectorLoggedIn && !isImpersonatingMode()) {
    window.location.href = 'login.html';
    return;
  }

  document.body.classList.remove('is-guest');
  if (loginTriggerBtn) loginTriggerBtn.className = 'user-status-btn inspector-mode';
  if (userStatusIcon) userStatusIcon.className = 'fa-solid fa-user-check';
  if (userStatusText) {
    userStatusText.textContent = isImpersonatingMode()
      ? `${inspectorName} (โหมดดูอย่างเดียว)`
      : `${inspectorName} (ออกจากระบบ)`;
  }
  if (settingsUserRoleText) {
    settingsUserRoleText.textContent = `${inspectorName} (${currentUserRole === 'admin' ? 'ผู้ดูแลระบบ' : 'ผู้ตรวจสอบ'})`;
    settingsUserRoleText.classList.toggle('is-admin', currentUserRole === 'admin');
  }

  if (profileTitleSelect && profileNameInput) {
    let matchedTitle = "นาย";
    let cleanName = inspectorName;

    for (const title of titlePrefixes) {
      if (inspectorName.startsWith(title)) {
        matchedTitle = title;
        cleanName = inspectorName.substring(title.length).trim();
        break;
      }
    }

    profileTitleSelect.value = matchedTitle;
    profileNameInput.value = cleanName;
  }

  if (nameSettingContainer) nameSettingContainer.style.display = 'flex';

  applyPermissionsToUI();
  renderRoomCards();
}

function updateDateDisplay() {
  if (!dateTextDisplay) return;
  const dayName = dayNamesThai[currentDate.getDay()];
  const day = String(currentDate.getDate()).padStart(2, '0');
  const month = String(currentDate.getMonth() + 1).padStart(2, '0');
  const yearBE = currentDate.getFullYear() + 543;

  dateTextDisplay.textContent = `${dayName} ${day}/${month}/${yearBE}`;

  const yearCE = currentDate.getFullYear();
  if (nativeDatePicker) nativeDatePicker.value = `${yearCE}-${month}-${day}`;
}

function updateDayStatusUI() {
  if (!dayStatusBadge || !completeInspectionBtn) return;
  const status = checkAllRoomsCompletion();
  const isImpersonating = isImpersonatingMode();

  if (isDayCompleted) {
    dayStatusBadge.className = 'day-status-badge completed';
    const timeDisplay = completedTimeStr ? ` (เสร็จเวลา ${completedTimeStr})` : '';
    dayStatusBadge.innerHTML = `<i class="fa-solid fa-circle-check"></i> ตรวจสอบเสร็จสิ้นแล้ว${timeDisplay}`;

    completeInspectionBtn.style.background = isImpersonating ? '#718096' : 'linear-gradient(135deg, #e53e3e, #c53030)';
    completeInspectionBtn.style.opacity = isImpersonating ? '0.55' : '1';
    completeInspectionBtn.style.cursor = isImpersonating ? 'not-allowed' : 'pointer';
    completeInspectionBtn.innerHTML = isImpersonating
      ? '<i class="fa-solid fa-eye"></i> ยกเลิกสถานะเสร็จสิ้น (โหมดดูอย่างเดียว)'
      : '<i class="fa-solid fa-rotate-left"></i> ยกเลิกสถานะเสร็จสิ้น';
  } else {
    completedTimeStr = null;

    if (status.isAllDone) {
      dayStatusBadge.className = 'day-status-badge completed';
      dayStatusBadge.innerHTML = `<i class="fa-solid fa-check-double"></i> เช็กเรียบร้อยครบแล้ว (${status.checked}/${status.total} ห้อง)`;
      completeInspectionBtn.style.background = isImpersonating ? '#718096' : 'linear-gradient(135deg, var(--primary-color) 0%, #2b6cb0 100%)';
      completeInspectionBtn.style.opacity = isImpersonating ? '0.55' : '1';
      completeInspectionBtn.style.cursor = isImpersonating ? 'not-allowed' : 'pointer';
      completeInspectionBtn.innerHTML = isImpersonating
        ? '<i class="fa-solid fa-eye"></i> บันทึกตรวจเสร็จสิ้น (โหมดดูอย่างเดียว)'
        : '<i class="fa-solid fa-clipboard-check"></i> บันทึกตรวจเสร็จสิ้น';
    } else {
      dayStatusBadge.className = 'day-status-badge pending';
      dayStatusBadge.innerHTML = `<i class="fa-solid fa-clock"></i> ยังไม่ได้ตรวจ (${status.checked}/${status.total} ห้อง)`;
      completeInspectionBtn.style.background = '#718096';
      completeInspectionBtn.style.opacity = isImpersonating ? '0.5' : '0.7';
      completeInspectionBtn.style.cursor = isImpersonating ? 'not-allowed' : 'pointer';
      completeInspectionBtn.innerHTML = `<i class="fa-solid fa-lock"></i> บันทึกตรวจเสร็จสิ้น (${status.checked}/${status.total})`;
    }
  }
}

async function changeDate(daysOffset) {
  const nextTarget = new Date(currentDate);
  nextTarget.setDate(nextTarget.getDate() + daysOffset);

  if (daysOffset < 0 && !hasPermission('canViewReports') && isDateBeforeToday(nextTarget)) {
    await showSystemDialog({
      title: 'ไม่มีสิทธิ์ดูข้อมูลย้อนหลัง',
      message: 'คุณไม่มีสิทธิ์ดูรายงานและประวัติการตรวจสอบย้อนหลัง (ดูได้เฉพาะวันที่ปัจจุบัน)',
      type: 'warning'
    });
    return;
  }

  currentDate = nextTarget;
  updateDateDisplay();
  applyPermissionsToUI();
  loadDataFromFirestore();
}

// -------------------------------------------------------------
// 4. Modal Operations & CRUD Schedule Logic
// -------------------------------------------------------------
async function openAddModal() {
  if (isImpersonatingMode()) {
    await showReadOnlyImpersonateAlert('แก้ไขตารางเรียน');
    return;
  }
  if (!isInspectorLoggedIn) {
    window.location.href = 'login.html';
    return;
  }
  if (!hasPermission('canManageSchedules')) {
    await showSystemDialog({
      title: 'ไม่มีสิทธิ์ดำเนินการ',
      message: 'คุณไม่มีสิทธิ์แก้ไขตารางเรียน / ตารางการใช้ห้อง กรุณาติดต่อผู้ดูแลระบบ',
      type: 'warning'
    });
    return;
  }
  resetRoomForm();
  renderModalRoomList();
  renderAllScheduleSelectorChips();
  if (addEditModal) addEditModal.classList.add('active');
}

function closeAddModalFunc() {
  resetRoomForm();
  if (addEditModal) addEditModal.classList.remove('active');
}

function resetRoomForm() {
  if (editingRoomId) editingRoomId.value = '';
  if (roomNameInput) roomNameInput.value = '';
  if (roomTeacherInput) roomTeacherInput.value = '';
  if (roomSubjectInput) roomSubjectInput.value = '';
  if (roomClassGroupInput) roomClassGroupInput.value = '';
  if (roomPeriodTimeInput) roomPeriodTimeInput.value = '';

  Object.values(scheduleChipConfigs).forEach((cfg) => {
    const newInputEl = document.getElementById(cfg.newInputId);
    if (newInputEl) newInputEl.value = '';
  });

  if (scheduleDaySelect) {
    const curDay = getDayKey(currentDate);
    scheduleDaySelect.value = (curDay === 'sat' || curDay === 'sun') ? 'mon' : curDay;
  }

  renderAllScheduleSelectorChips();

  if (roomFormContainer) roomFormContainer.style.display = 'none';
  if (openAddNewRoomFormBtn) openAddNewRoomFormBtn.style.display = 'none';
}

function renderModalRoomList() {
  if (!modalRoomList) return;

  const allowAllRooms = hasPermission('canViewAllRooms');
  const roomIds = getSortedRoomIds().filter(id => allowAllRooms || isRoomAssignedToCurrentUser(id, roomsData[id]));

  if (roomIds.length === 0) {
    modalRoomList.innerHTML = `
      <li style="text-align: center; color: var(--nav-icon); padding: 12px; font-size: 0.88rem;">
        ${allowAllRooms ? 'ยังไม่มีรายการห้องเรียนในระบบ' : 'ยังไม่มีห้องเรียนที่ได้รับมอบหมายให้ดูแล'}
      </li>`;
    return;
  }

  const curDayKey = getDayKey(currentDate);

  let html = '';
  roomIds.forEach((id) => {
    const room = roomsData[id];
    const sched = getRoomScheduleForDay(room, curDayKey);
    const roomDisplayName = formatRoomDisplayName(room.name || id);

    html += `
      <li style="display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; border-bottom: 1px solid var(--modal-border); background: var(--modal-list-bg); border-radius: 8px; margin-bottom: 6px;">
        <div style="flex: 1; min-width: 0; padding-right: 8px;">
          <strong style="display: block; font-size: 0.92rem; color: var(--modal-text); line-height: 1.3;">
            ${escapeHtml(roomDisplayName)}
          </strong>
          <span style="display: block; font-size: 0.78rem; color: var(--nav-icon); margin-top: 2px;">
            ครู: ${escapeHtml(sched.teacher)} | วิชา: ${escapeHtml(sched.subject)} (${escapeHtml(sched.classGroup)})
          </span>
          <span style="display: block; font-size: 0.75rem; color: var(--primary-color); margin-top: 2px;">
            <i class="fa-regular fa-clock"></i> เวลา: ${escapeHtml(sched.periodTime)}
          </span>
        </div>

        <div style="display: flex; gap: 6px; flex-shrink: 0;">
          <button type="button" class="btn-edit-room" data-id="${id}" style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid #38bdf8; border-radius: 6px; padding: 6px 10px; cursor: pointer; font-size: 0.85rem; display: inline-flex; align-items: center; gap: 4px;" title="แก้ไขตารางเรียนห้องนี้">
            <i class="fa-solid fa-pen-to-square"></i> แก้ไขตาราง
          </button>
        </div>
      </li>
    `;
  });

  modalRoomList.innerHTML = html;

  modalRoomList.querySelectorAll('.btn-edit-room').forEach(btn => {
    btn.onclick = async () => {
      if (isImpersonatingMode()) {
        await showReadOnlyImpersonateAlert('แก้ไขตารางเรียน');
        return;
      }
      const id = btn.dataset.id;
      const targetRoom = roomsData[id];
      if (targetRoom) {
        if (editingRoomId) editingRoomId.value = id;
        const displayName = formatRoomDisplayName(targetRoom.name || id);
        if (roomNameInput) roomNameInput.value = displayName;

        const curDay = getDayKey(currentDate);
        const selectedDay = (curDay === 'sat' || curDay === 'sun') ? 'mon' : curDay;
        if (scheduleDaySelect) scheduleDaySelect.value = selectedDay;

        loadScheduleToForm(targetRoom, selectedDay);

        if (formTitleText) formTitleText.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> แก้ไขตารางเรียน: ' + escapeHtml(displayName);
        if (roomFormContainer) roomFormContainer.style.display = 'flex';
      }
    };
  });
}

async function handleSaveRoom() {
  if (isImpersonatingMode()) {
    await showReadOnlyImpersonateAlert('บันทึกการแก้ไขตารางเรียน');
    return;
  }

  if (!hasPermission('canManageSchedules')) {
    await showSystemDialog({
      title: 'ไม่มีสิทธิ์ดำเนินการ',
      message: 'คุณไม่มีสิทธิ์แก้ไขตารางเรียน / ตารางการใช้ห้อง',
      type: 'warning'
    });
    return;
  }

  const isCommitted = await commitPendingScheduleChipInputs();
  if (!isCommitted) return;

  const rawTeacher = roomTeacherInput ? roomTeacherInput.value.trim() : '';
  const teacher = rawTeacher ? formatTeacherShortName(rawTeacher) : '';
  const subject = roomSubjectInput ? roomSubjectInput.value.trim() : '';
  const classGroup = roomClassGroupInput ? roomClassGroupInput.value.trim() : '';
  const rawPeriodTime = roomPeriodTimeInput ? roomPeriodTimeInput.value.trim() : '';
  const periodTime = rawPeriodTime ? formatPeriodTimeInput(rawPeriodTime) : '';
  const selectedDayKey = scheduleDaySelect ? scheduleDaySelect.value : 'mon';
  const idToEdit = editingRoomId ? editingRoomId.value.trim() : '';

  if (!idToEdit || !roomsData[idToEdit]) {
    await showSystemDialog({
      title: 'ยังไม่ได้เลือกห้องเรียน',
      message: 'กรุณาเลือกห้องเรียนที่ต้องการแก้ไขก่อนบันทึกครับ',
      type: 'warning'
    });
    return;
  }

  showLoading("กำลังบันทึกข้อมูลตารางเรียน...");

  try {
    const targetRoomId = idToEdit;

    const latestTemplate = cachedMasterRooms || await getLatestRoomsTemplate();
    const mergedSchedules = {
      ...(latestTemplate[targetRoomId]?.schedules || {}),
      ...(roomsData[targetRoomId].schedules || {})
    };

    mergedSchedules[selectedDayKey] = {
      teacher: teacher || 'ไม่ระบุ',
      subject: subject || 'ไม่ระบุ',
      classGroup: classGroup || 'ไม่ระบุ',
      periodTime: periodTime || 'ไม่ระบุ'
    };

    roomsData[targetRoomId].schedules = mergedSchedules;

    // อัปเดต cachedMasterRooms ทันทีก่อนบันทึก Firestore ป้องกัน onSnapshot เอาค่าเก่ามาทับ
    if (cachedMasterRooms && cachedMasterRooms[targetRoomId]) {
      cachedMasterRooms[targetRoomId].schedules = JSON.parse(JSON.stringify(mergedSchedules));
    }

    const currentDayKey = getDayKey(currentDate);
    if (selectedDayKey === currentDayKey) {
      roomsData[targetRoomId].teacher = teacher || 'ไม่ระบุ';
      roomsData[targetRoomId].subject = subject || 'ไม่ระบุ';
      roomsData[targetRoomId].classGroup = classGroup || 'ไม่ระบุ';
      roomsData[targetRoomId].periodTime = periodTime || 'ไม่ระบุ';
    }

    await saveRoomTemplate(roomsData);
    await saveToFirestore();

    resetRoomForm();
    renderModalRoomList();
    renderRoomCards();
    renderAllScheduleSelectorChips();
    updateDayStatusUI();
    await showSystemDialog({
      title: 'บันทึกตารางเรียนสำเร็จ',
      message: 'อัปเดตข้อมูลตารางเรียนเรียบร้อยแล้ว!',
      type: 'success'
    });
  } catch (err) {
    console.error("Error saving schedule:", err);
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: 'เกิดข้อผิดพลาดในการบันทึกตารางเรียน กรุณาลองใหม่อีกครั้ง',
      type: 'danger'
    });
  } finally {
    hideLoading();
  }
}

// -------------------------------------------------------------
// 5. Cloud Firestore Real-time Synchronization
// -------------------------------------------------------------
function getDefaultRoomList() {
  const defaultList = ["ห้อง 232", "ห้อง L234", "ห้อง R234", "ห้อง 235", "ห้อง 236", "ห้อง 238", "ห้อง 239", "ห้อง 247", "ห้อง 248", "ห้อง 249"];
  const defaultRoomsObj = {};

  defaultList.forEach((name, idx) => {
    const key = `room_${100 + idx}`;
    defaultRoomsObj[key] = {
      id: key,
      name: formatRoomDisplayName(name),
      isOpen: false,
      isLockedLeft: null,
      isLockedRight: null,
      schedules: {},
      items: {
        light: { closed: null, image: null, fileId: null, updatedBy: null, updatedTime: null },
        breaker: { closed: null, image: null, fileId: null, updatedBy: null, updatedTime: null },
        air: { closed: null, image: null, fileId: null, updatedBy: null, updatedTime: null },
        violation1: { image: null, fileId: null, updatedBy: null, updatedTime: null },
        violation2: { image: null, fileId: null, updatedBy: null, updatedTime: null },
        violation3: { image: null, fileId: null, updatedBy: null, updatedTime: null }
      },
      extraReport: "",
      extraReportBy: null
    };
  });

  return defaultRoomsObj;
}

function ensureTemplateRealtimeSync() {
  if (unsubscribeTemplateListener) return;
  const templateRef = doc(db, "settings", "room_template");
  unsubscribeTemplateListener = onSnapshot(templateRef, (snap) => {
    if (snap.exists() && snap.data().rooms) {
      const fetchedRooms = snap.data().rooms;
      let hasScheduleChanged = false;
      const currentDayKey = getDayKey(currentDate);

      Object.keys(fetchedRooms).forEach(id => {
        if (fetchedRooms[id]) {
          fetchedRooms[id].name = formatRoomDisplayName(fetchedRooms[id].name || id);
          if (roomsData[id]) {
            const incomingSched = fetchedRooms[id].schedules || {};
            if (!areSchedulesEqual(incomingSched, roomsData[id].schedules || {})) {
              roomsData[id].schedules = JSON.parse(JSON.stringify(incomingSched));
              const daySched = getRoomScheduleForDay(roomsData[id], currentDayKey);
              roomsData[id].teacher = daySched.teacher;
              roomsData[id].subject = daySched.subject;
              roomsData[id].classGroup = daySched.classGroup;
              roomsData[id].periodTime = daySched.periodTime;
              hasScheduleChanged = true;
            }
          }
        }
      });
      cachedMasterRooms = fetchedRooms;

      if (hasScheduleChanged) {
        renderRoomCards();
        if (addEditModal && addEditModal.classList.contains('active')) {
          renderModalRoomList();
        }
      }
    }
  }, (err) => {
    console.warn("Template listener warning:", err);
  });
}

async function loadDataFromFirestore() {
  showLoading("กำลังโหลดข้อมูลรายงานเรียลไทม์...");

  if (unsubscribeListener) unsubscribeListener();
  ensureTemplateRealtimeSync();

  if (!cachedMasterRooms) {
    cachedMasterRooms = await getLatestRoomsTemplate();
  }

  const dateKey = getDateKey(currentDate);
  const currentDayKey = getDayKey(currentDate);
  const docRef = doc(db, "reports", dateKey);

  unsubscribeListener = onSnapshot(docRef, async (docSnap) => {
    try {
      const latestMasterRooms = cachedMasterRooms || await getLatestRoomsTemplate();

      if (docSnap.exists()) {
        const data = docSnap.data();
        let reportRooms = data.rooms || {};
        isDayCompleted = data.isCompleted || false;
        completedTimeStr = data.completedTime || null;

        let isModified = false;
        const updatesForFirestore = {};

        Object.keys(latestMasterRooms).forEach((masterRoomId) => {
          if (!reportRooms[masterRoomId]) {
            reportRooms[masterRoomId] = JSON.parse(JSON.stringify(latestMasterRooms[masterRoomId]));
            updatesForFirestore[`rooms.${masterRoomId}`] = reportRooms[masterRoomId];
            isModified = true;
          } else {
            const masterSchedules = latestMasterRooms[masterRoomId].schedules || {};
            const currentSchedules = reportRooms[masterRoomId].schedules || {};
            if (!areSchedulesEqual(masterSchedules, currentSchedules)) {
              reportRooms[masterRoomId].schedules = JSON.parse(JSON.stringify(masterSchedules));
              updatesForFirestore[`rooms.${masterRoomId}.schedules`] = reportRooms[masterRoomId].schedules;

              const daySched = getRoomScheduleForDay(reportRooms[masterRoomId], currentDayKey);
              reportRooms[masterRoomId].teacher = daySched.teacher;
              reportRooms[masterRoomId].subject = daySched.subject;
              reportRooms[masterRoomId].classGroup = daySched.classGroup;
              reportRooms[masterRoomId].periodTime = daySched.periodTime;

              updatesForFirestore[`rooms.${masterRoomId}.teacher`] = daySched.teacher;
              updatesForFirestore[`rooms.${masterRoomId}.subject`] = daySched.subject;
              updatesForFirestore[`rooms.${masterRoomId}.classGroup`] = daySched.classGroup;
              updatesForFirestore[`rooms.${masterRoomId}.periodTime`] = daySched.periodTime;
              isModified = true;
            }
          }
        });

        Object.keys(reportRooms).forEach((reportRoomId) => {
          if (!latestMasterRooms[reportRoomId]) {
            delete reportRooms[reportRoomId];
            updatesForFirestore[`rooms.${reportRoomId}`] = deleteField();
            isModified = true;
          }
        });

        const activeEl = document.activeElement;
        const activeRoomId = (activeEl && activeEl.classList.contains('extra-report-textarea'))
          ? activeEl.getAttribute('data-id')
          : null;

        if (activeRoomId && roomsData[activeRoomId] && reportRooms[activeRoomId]) {
          reportRooms[activeRoomId].extraReport = roomsData[activeRoomId].extraReport;
          reportRooms[activeRoomId].extraReportBy = roomsData[activeRoomId].extraReportBy;
        }

        roomsData = reportRooms;

        if (isModified && !isImpersonatingMode()) {
          await updateDoc(docRef, updatesForFirestore);
        }
      } else {
        roomsData = JSON.parse(JSON.stringify(latestMasterRooms));
        isDayCompleted = false;
        completedTimeStr = null;
        if (!isImpersonatingMode()) {
          await saveToFirestore();
        }
      }

      updateDayStatusUI();

      if (docSnap.metadata && docSnap.metadata.hasPendingWrites && roomCardsContainer.children.length > 0) {
        return;
      }

      const activeEl = document.activeElement;
      const isTypingExtraReport = activeEl && activeEl.classList.contains('extra-report-textarea');
      if (isTypingExtraReport) {
        pendingRenderAfterTyping = true;
      } else {
        pendingRenderAfterTyping = false;
        renderRoomCards();
      }

      renderAvailableRoomQuickSelect();
      renderAllScheduleSelectorChips();
    } catch (err) {
      console.error("Real-time Render Error:", err);
    } finally {
      hideLoading();
    }
  }, (err) => {
    console.error("Firestore Listen Error:", err);
    hideLoading();
  });
}

async function updateRoomFieldInFirestore(roomId, fieldsObj) {
  if (isImpersonatingMode()) return;
  const dateKey = getDateKey(currentDate);
  const docRef = doc(db, "reports", dateKey);
  try {
    const updatePayload = {};
    for (const [k, v] of Object.entries(fieldsObj)) {
      updatePayload[`rooms.${roomId}.${k}`] = v;
    }
    await updateDoc(docRef, updatePayload);
  } catch (err) {
    await saveToFirestore();
  }
}

async function saveToFirestore() {
  if (isImpersonatingMode()) return;
  const dateKey = getDateKey(currentDate);
  const docRef = doc(db, "reports", dateKey);
  try {
    await setDoc(docRef, {
      schoolId: SCHOOL_ID,
      date: dateKey,
      isCompleted: isDayCompleted,
      completedTime: completedTimeStr || null,
      rooms: roomsData
    }, { merge: true });
  } catch (err) {
    console.error("Error saving real-time to Firestore:", err);
  }
}

async function saveRoomTemplate(templateRooms) {
  if (isImpersonatingMode()) return;
  try {
    const templateRef = doc(db, "settings", "room_template");
    const cleanTemplate = {};

    Object.keys(templateRooms).forEach(roomId => {
      cleanTemplate[roomId] = {
        id: roomId,
        name: formatRoomDisplayName(templateRooms[roomId].name),
        isOpen: false,
        isLockedLeft: null,
        isLockedRight: null,
        schedules: templateRooms[roomId].schedules || {},
        items: {
          light: { closed: null, image: null, fileId: null, updatedBy: null, updatedTime: null },
          breaker: { closed: null, image: null, fileId: null, updatedBy: null, updatedTime: null },
          air: { closed: null, image: null, fileId: null, updatedBy: null, updatedTime: null },
          violation1: { image: null, fileId: null, updatedBy: null, updatedTime: null },
          violation2: { image: null, fileId: null, updatedBy: null, updatedTime: null },
          violation3: { image: null, fileId: null, updatedBy: null, updatedTime: null }
        },
        extraReport: "",
        extraReportBy: null
      };
    });

    cachedMasterRooms = JSON.parse(JSON.stringify(cleanTemplate));
    await setDoc(templateRef, { schoolId: SCHOOL_ID, rooms: cleanTemplate, updatedAt: new Date() }, { merge: true });
  } catch (err) {
    console.error("Error saving room template:", err);
  }
}

async function getLatestRoomsTemplate() {
  try {
    const templateDoc = await getDoc(doc(db, "settings", "room_template"));
    if (templateDoc.exists() && templateDoc.data().rooms) {
      const fetchedRooms = templateDoc.data().rooms;
      Object.keys(fetchedRooms).forEach(id => {
        if (fetchedRooms[id]) {
          fetchedRooms[id].name = formatRoomDisplayName(fetchedRooms[id].name || id);
        }
      });
      cachedMasterRooms = JSON.parse(JSON.stringify(fetchedRooms));
      return fetchedRooms;
    }
  } catch (err) {
    console.error("Error fetching template:", err);
  }

  const defaultRooms = getDefaultRoomList();
  await saveRoomTemplate(defaultRooms);
  return defaultRooms;
}

async function loadCompletedHistory() {
  if (!historyDateList) return;
  if (!hasPermission('canViewReports')) {
    historyDateList.innerHTML = '<li style="text-align: center; color: #fc8181; padding: 12px;">คุณไม่มีสิทธิ์ดูประวัติการตรวจสอบย้อนหลัง</li>';
    return;
  }

  historyDateList.innerHTML = '<li style="text-align: center; color: var(--textarea-read); padding: 12px;">กำลังโหลดประวัติ...</li>';

  try {
    const q = query(collection(db, "reports"), where("isCompleted", "==", true));
    const querySnapshot = await getDocs(q);

    if (querySnapshot.empty) {
      historyDateList.innerHTML = '<li style="text-align: center; color: var(--textarea-read); padding: 12px;">ยังไม่มีประวัติวันที่ตรวจเสร็จสิ้น</li>';
      return;
    }

    historyDateList.innerHTML = '';
    const docsArray = [];
    querySnapshot.forEach(docSnap => docsArray.push({ id: docSnap.id, data: docSnap.data() }));

    docsArray.sort((a, b) => b.id.localeCompare(a.id));

    docsArray.forEach(item => {
      const parts = item.id.split('-');
      const dateObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
      const dayName = dayNamesThai[dateObj.getDay()];
      const dayStr = `${dayName} ${parts[2]}/${parts[1]}/${parseInt(parts[0], 10) + 543}`;
      const timeInfo = item.data.completedTime ? ` (${item.data.completedTime})` : '';

      const li = document.createElement('li');
      li.className = 'history-item-btn';
      li.style.cssText = "display: flex; justify-content: space-between; align-items: center; padding: 10px; border-bottom: 1px solid var(--modal-border); cursor: pointer;";
      li.innerHTML = `
        <span><i class="fa-solid fa-calendar-day" style="color: var(--primary-color); margin-right: 8px;"></i>${dayStr}</span>
        <span style="font-size: 0.82rem; color: var(--primary-color); font-weight: 500;"><i class="fa-solid fa-circle-check"></i> เสร็จสิ้น${timeInfo}</span>
      `;

      li.onclick = () => {
        currentDate = dateObj;
        updateDateDisplay();
        loadDataFromFirestore();
        if (historyModal) historyModal.classList.remove('active');
      };

      historyDateList.appendChild(li);
    });
  } catch (err) {
    console.error("Error loading history:", err);
    historyDateList.innerHTML = '<li style="text-align: center; color: #e53e3e; padding: 12px;">เกิดข้อผิดพลาดในการดึงข้อมูล</li>';
  }
}

// -------------------------------------------------------------
// 6. Dynamic UI Renderer & User Interactions
// -------------------------------------------------------------
function renderImageMarkup(imgUrl, altText, roomId, itemKey, updatedBy, isEditable, isViolation = false, canDelete = isEditable) {
  const accentColor = isViolation ? '#f6ad55' : 'var(--primary-color, #319795)';

  if (!imgUrl) {
    return `
      <div class="image-drop-box" 
           data-id="${roomId}" 
           item="${itemKey}" 
           action="uploadImg" 
           title="${isEditable ? 'คลิกเพื่อแนบรูปภาพ' : 'โหมดดูข้อมูลอย่างเดียว (ไม่สามารถแนบรูปภาพได้)'}" 
           style="width: 80px; height: 60px; border: 2px dashed ${accentColor}; border-radius: 10px; display: flex; align-items: center; justify-content: center; background: var(--img-drop-bg); cursor: ${isEditable ? 'pointer' : 'not-allowed'}; opacity: ${isEditable ? '1' : '0.4'}; transition: var(--theme-transition);">
        <i class="fa-solid fa-camera" style="font-size: 1.4rem; color: ${accentColor}; pointer-events: none;"></i>
      </div>
    `;
  }

  const uploaderText = updatedBy
    ? `<div style="font-size: 0.68rem; color: ${accentColor}; margin-top: 4px; font-weight: 500; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 90px;">โดย: ${escapeHtml(updatedBy)}</div>`
    : '';

  let fileId = '';
  const match = imgUrl.match(/id=([a-zA-Z0-9_-]+)/) || imgUrl.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (match && match[1]) {
    fileId = match[1];
  }

  const displayUrl = fileId 
    ? `https://drive.google.com/thumbnail?id=${fileId}&sz=w800`
    : imgUrl;

  return `
    <div class="image-preview-wrapper" style="position: relative; width: 80px; height: 60px; margin: 0 auto; border-radius: 10px; overflow: hidden; box-shadow: 0 2px 6px rgba(0,0,0,0.3); background: #000;">
      <img src="${displayUrl}" 
           loading="lazy"
           referrerpolicy="no-referrer"
           onerror="this.onerror=null; this.src='https://lh3.googleusercontent.com/d/${fileId}';"
           class="uploaded-preview-img" 
           alt="${altText}" 
           action="viewImg" 
           data-room-id="${roomId}"
           data-item-key="${itemKey}"
           data-url="${imgUrl}" 
           style="width: 100%; height: 100%; object-fit: cover; display: block; border-radius: 10px; cursor: pointer;"
      >
      ${(isEditable || canDelete) ? `
      <div class="img-action-overlay" style="position: absolute; top: 2px; right: 2px; display: flex; gap: 2px; z-index: 10;">
        ${isEditable ? `
        <button type="button" class="img-btn annotate-img-btn" data-id="${roomId}" item="${itemKey}" action="annotateImg" title="ขีดเขียน / วงจุดบนรูปภาพ" style="background: rgba(0, 0, 0, 0.78); color: #fbbf24; border: 1px solid #fbbf24; border-radius: 4px; width: 21px; height: 21px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; font-size: 0.62rem; padding: 0;">
          <i class="fa-solid fa-pen-nib" style="pointer-events: none;"></i>
        </button>
        <button type="button" class="img-btn edit-img-btn" data-id="${roomId}" item="${itemKey}" action="uploadImg" title="เปลี่ยนรูปภาพใหม่" style="background: rgba(0, 0, 0, 0.78); color: #38bdf8; border: 1px solid #38bdf8; border-radius: 4px; width: 21px; height: 21px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; font-size: 0.62rem; padding: 0;">
          <i class="fa-solid fa-camera-rotate" style="pointer-events: none;"></i>
        </button>` : ''}
        ${canDelete ? `
        <button type="button" class="img-btn delete-img-btn" data-id="${roomId}" item="${itemKey}" action="deleteImg" title="ลบรูปภาพ" style="background: rgba(0, 0, 0, 0.78); color: #fc8181; border: 1px solid #fc8181; border-radius: 4px; width: 21px; height: 21px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; font-size: 0.62rem; padding: 0;">
          <i class="fa-solid fa-trash" style="pointer-events: none;"></i>
        </button>` : ''}
      </div>` : ''}
    </div>
    ${uploaderText}
  `;
}

function renderRoomCards() {
  if (!roomCardsContainer) return;
  roomCardsContainer.innerHTML = '';

  const sortedRoomIds = getSortedRoomIds();
  const isReadOnlyImpersonate = isImpersonatingMode();
  const hasInspectPerm = hasPermission('canInspectRooms');
  const hasDeletePerm = hasPermission('canDeletePhotos');
  const canEdit = isInspectorLoggedIn && hasInspectPerm && !isDayCompleted && !isReadOnlyImpersonate;
  const canDelete = isInspectorLoggedIn && hasDeletePerm && !isDayCompleted && !isReadOnlyImpersonate;
  const currentDayKey = getDayKey(currentDate);
  const disabledBtnStyle = !canEdit ? 'opacity: 0.5; cursor: not-allowed;' : 'cursor: pointer;';

  sortedRoomIds.forEach((roomId) => {
    const room = roomsData[roomId];
    const sched = getRoomScheduleForDay(room, currentDayKey);
    const roomDisplayName = formatRoomDisplayName(room.name || roomId);

    const cardEl = document.createElement('div');
    cardEl.className = `room-card ${room.isOpen ? 'open' : 'closed'}`;
    cardEl.id = roomId;

    const isLockedLeft = room.isLockedLeft;
    const isLockedRight = room.isLockedRight;

    const isLightClosed = room.items?.light?.closed;
    const isBreakerClosed = room.items?.breaker?.closed;
    const isAirClosed = room.items?.air?.closed;

    const lightImg = room.items?.light?.image || room.items?.light?.imgUrl || '';
    const breakerImg = room.items?.breaker?.image || room.items?.breaker?.imgUrl || '';
    const airImg = room.items?.air?.image || room.items?.air?.imgUrl || '';

    const lightBy = room.items?.light?.updatedBy;
    const breakerBy = room.items?.breaker?.updatedBy;
    const airBy = room.items?.air?.updatedBy;
    const extraBy = room.extraReportBy ? `<span style="font-size: 0.72rem; color: var(--primary-color); margin-left: 6px;">(โดย: ${escapeHtml(room.extraReportBy)})</span>` : '';

    const violationCount = VIOLATION_ITEM_KEYS.filter(
      k => Boolean(room.items?.[k]?.image || room.items?.[k]?.imgUrl)
    ).length;
    const isViolationOpen = violationOpenMap[roomId] !== undefined
      ? violationOpenMap[roomId]
      : (violationCount > 0);

    const violationColsHtml = VIOLATION_ITEM_KEYS.map((vKey, idx) => {
      const vImg = room.items?.[vKey]?.image || room.items?.[vKey]?.imgUrl || '';
      const vBy = room.items?.[vKey]?.updatedBy;
      const vLabel = `ผิดระเบียบ ${idx + 1}`;
      return `
        <div class="item-column" style="border-color: rgba(246, 173, 85, 0.35);">
          <div class="item-title-badge" style="background: rgba(221, 107, 32, 0.18); color: #dd6b20; border: 1px solid rgba(246, 173, 85, 0.45);">
            ${vLabel}
          </div>
          <div style="font-size: 0.68rem; color: var(--nav-icon); text-align: center; margin-bottom: 6px;">
            ไม่บังคับใส่
          </div>
          <div class="image-upload-wrapper" style="display: flex; flex-direction: column; align-items: center;">
            ${renderImageMarkup(vImg, vLabel, roomId, vKey, vBy, canEdit, true, canDelete)}
          </div>
        </div>
      `;
    }).join('');

    const checkedCount = getRoomCheckedCount(room);
    let roomStatusBadge = '';

    const times = ALL_ITEM_KEYS.map(k => room.items?.[k]?.updatedTime).filter(Boolean);
    const lastCheckTime = times.length > 0 ? times[times.length - 1] : '';

    if (checkedCount === 3) {
      const timeText = lastCheckTime ? ` (${lastCheckTime})` : '';
      roomStatusBadge = `<span style="background: #276749; color: #a3e635; font-size: 0.72rem; padding: 2px 8px; border-radius: 10px; font-weight: 600;"><i class="fa-solid fa-circle-check"></i> เช็กเรียบร้อย${timeText}</span>`;
    } else if (checkedCount > 0) {
      roomStatusBadge = `<span style="background: #744210; color: #fbd38d; font-size: 0.72rem; padding: 2px 8px; border-radius: 10px; font-weight: 600;"><i class="fa-solid fa-triangle-exclamation"></i> เช็กไม่ครบ (${checkedCount}/3)</span>`;
    } else {
      roomStatusBadge = `<span style="background: #742a2a; color: #feb2b2; font-size: 0.72rem; padding: 2px 8px; border-radius: 10px; font-weight: 600;"><i class="fa-solid fa-circle-xmark"></i> ยังไม่ได้ตรวจ</span>`;
    }

    const textareaPlaceholder = isReadOnlyImpersonate
      ? 'โหมดเข้าดูในฐานะผู้ใช้อื่น (ดูข้อมูลอย่างเดียว)'
      : (canEdit ? 'เช่นมีขยะ ไม่ได้ปิดไฟ' : 'โหมดดูข้อมูลอย่างเดียว (ไม่มีสิทธิ์แก้ไข)');

    cardEl.innerHTML = `
      <div class="card-header-bar" style="display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; gap: 6px;">
        <div style="display: flex; align-items: center; gap: 8px;">
          <span class="room-title-text" style="font-size: 1.05rem; font-weight: 600;">${escapeHtml(roomDisplayName)}</span>
          ${roomStatusBadge}
        </div>

        <div style="display: flex; gap: 6px; align-items: center;">
          <div style="display: inline-flex; align-items: center; gap: 6px; background: rgba(0,0,0,0.28); border: 1px solid rgba(255,255,255,0.18); padding: 3px 8px; border-radius: 16px; box-shadow: inset 0 1px 3px rgba(0,0,0,0.2);">
            <span style="font-size: 0.7rem; color: #ffffff; font-weight: 500; display: inline-flex; align-items: center; gap: 3px; white-space: nowrap;">
              <i class="fa-solid fa-door-closed" style="color: #81e6d9; font-size: 0.75rem;"></i>
              ประตู
            </span>

            <div style="display: inline-flex; align-items: center; gap: 2px;" title="ประตูฝั่งซ้าย">
              <span style="font-size: 0.65rem; color: #e2e8f0;">ซ้าย</span>
              <button type="button" class="icon-btn-toggle ${isLockedLeft === true ? 'active-green' : ''}" data-id="${roomId}" action="setLockLeft" value="true" title="ล็อกประตูซ้ายแล้ว" style="border: none; border-radius: 50%; width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center; font-size: 0.6rem; color: #ffffff; ${disabledBtnStyle}">
                <i class="fa-solid fa-lock"></i>
              </button>
              <button type="button" class="icon-btn-toggle ${isLockedLeft === false ? 'active-red' : ''}" data-id="${roomId}" action="setLockLeft" value="false" title="ประตูซ้ายยังไม่ล็อก" style="border: none; border-radius: 50%; width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center; font-size: 0.6rem; color: #ffffff; ${disabledBtnStyle}">
                <i class="fa-solid fa-lock-open"></i>
              </button>
            </div>

            <span style="width: 1px; height: 12px; background: rgba(255,255,255,0.25);"></span>

            <div style="display: inline-flex; align-items: center; gap: 2px;" title="ประตูฝั่งขวา">
              <span style="font-size: 0.65rem; color: #e2e8f0;">ขวา</span>
              <button type="button" class="icon-btn-toggle ${isLockedRight === true ? 'active-green' : ''}" data-id="${roomId}" action="setLockRight" value="true" title="ล็อกประตูขวาแล้ว" style="border: none; border-radius: 50%; width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center; font-size: 0.6rem; color: #ffffff; ${disabledBtnStyle}">
                <i class="fa-solid fa-lock"></i>
              </button>
              <button type="button" class="icon-btn-toggle ${isLockedRight === false ? 'active-red' : ''}" data-id="${roomId}" action="setLockRight" value="false" title="ประตูขวายังไม่ล็อก" style="border: none; border-radius: 50%; width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center; font-size: 0.6rem; color: #ffffff; ${disabledBtnStyle}">
                <i class="fa-solid fa-lock-open"></i>
              </button>
            </div>
          </div>
        </div>

        <button type="button" class="expand-toggle-btn" data-id="${roomId}" action="toggleExpand" title="เปิด-ปิดแบบรายละเอียด" style="background: none; border: none; color: inherit; cursor: pointer; padding: 2px 4px;">
          <i class="fa-solid fa-caret-down"></i>
        </button>
      </div>

      <div style="padding: 7px 12px; font-size: 0.78rem; color: var(--nav-icon); border-bottom: 1px solid var(--modal-border); background: var(--modal-list-bg); display: flex; flex-wrap: wrap; gap: 10px; transition: var(--theme-transition);">
        <span><i class="fa-solid fa-user-tie" style="color: var(--primary-color);"></i> ครู: ${escapeHtml(sched.teacher)}</span>
        <span><i class="fa-solid fa-book-open" style="color: #38bdf8;"></i> วิชา: ${escapeHtml(sched.subject)}</span>
        <span><i class="fa-solid fa-graduation-cap" style="color: #a78bfa;"></i> ชั้นเรียน: ${escapeHtml(sched.classGroup)}</span>
        <span><i class="fa-regular fa-clock" style="color: #d69e2e;"></i> เวลา: ${escapeHtml(sched.periodTime)}</span>
      </div>

      <div class="card-content-body" style="display: flex; flex-direction: column; justify-content: space-between;">
        <div>
          <div class="inspection-grid">

            <!-- 💡 ไฟ -->
            <div class="item-column">
              <div class="item-title-badge">ไฟ</div>
              <div class="item-status-segment" style="display: flex; gap: 3px; background: var(--modal-list-bg); border: 1px solid var(--modal-border); border-radius: 8px; padding: 3px; margin-bottom: 6px; width: 100%;">
                <button type="button" class="segment-btn-sm ${isLightClosed === true ? 'active-green' : ''}" data-id="${roomId}" item="light" action="setItemClosedState" value="true" style="flex: 1; border-radius: 5px; padding: 4px 2px; font-size: 0.75rem; ${disabledBtnStyle}">ปิดแล้ว</button>
                <button type="button" class="segment-btn-sm ${isLightClosed === false ? 'active-red' : ''}" data-id="${roomId}" item="light" action="setItemClosedState" value="false" style="flex: 1; border-radius: 5px; padding: 4px 2px; font-size: 0.75rem; ${disabledBtnStyle}">เปิดทิ้งไว้</button>
              </div>
              <div class="image-upload-wrapper" style="display: flex; flex-direction: column; align-items: center;">
                ${renderImageMarkup(lightImg, 'ไฟ', roomId, 'light', lightBy, canEdit, false, canDelete)}
              </div>
            </div>

            <!-- ⚡ เบรกเกอร์ -->
            <div class="item-column">
              <div class="item-title-badge">เบรกเกอร์</div>
              <div class="item-status-segment" style="display: flex; gap: 3px; background: var(--modal-list-bg); border: 1px solid var(--modal-border); border-radius: 8px; padding: 3px; margin-bottom: 6px; width: 100%;">
                <button type="button" class="segment-btn-sm ${isBreakerClosed === true ? 'active-green' : ''}" data-id="${roomId}" item="breaker" action="setItemClosedState" value="true" style="flex: 1; border-radius: 5px; padding: 4px 2px; font-size: 0.75rem; ${disabledBtnStyle}">ตัดไฟแล้ว</button>
                <button type="button" class="segment-btn-sm ${isBreakerClosed === false ? 'active-red' : ''}" data-id="${roomId}" item="breaker" action="setItemClosedState" value="false" style="flex: 1; border-radius: 5px; padding: 4px 2px; font-size: 0.75rem; ${disabledBtnStyle}">ยังไม่ตัดไฟ</button>
              </div>
              <div class="image-upload-wrapper" style="display: flex; flex-direction: column; align-items: center;">
                ${renderImageMarkup(breakerImg, 'เบรกเกอร์', roomId, 'breaker', breakerBy, canEdit, false, canDelete)}
              </div>
            </div>

            <!-- ❄️ แอร์ -->
            <div class="item-column">
              <div class="item-title-badge">แอร์</div>
              <div class="item-status-segment" style="display: flex; gap: 3px; background: var(--modal-list-bg); border: 1px solid var(--modal-border); border-radius: 8px; padding: 3px; margin-bottom: 6px; width: 100%;">
                <button type="button" class="segment-btn-sm ${isAirClosed === true ? 'active-green' : ''}" data-id="${roomId}" item="air" action="setItemClosedState" value="true" style="flex: 1; border-radius: 5px; padding: 4px 2px; font-size: 0.75rem; ${disabledBtnStyle}">ปิดแล้ว</button>
                <button type="button" class="segment-btn-sm ${isAirClosed === false ? 'active-red' : ''}" data-id="${roomId}" item="air" action="setItemClosedState" value="false" style="flex: 1; border-radius: 5px; padding: 4px 2px; font-size: 0.75rem; ${disabledBtnStyle}">เปิดทิ้งไว้</button>
              </div>
              <div class="image-upload-wrapper" style="display: flex; flex-direction: column; align-items: center;">
                ${renderImageMarkup(airImg, 'แอร์', roomId, 'air', airBy, canEdit, false, canDelete)}
              </div>
            </div>

          </div>

          <!-- ⚠️ ปุ่มเปิดเพิ่มช่องถ่ายสิ่งที่ผิดระเบียบ (3 ช่อง ไม่บังคับ) -->
          <div class="violation-photos-wrapper" style="margin-top: 10px; border-top: 1px dashed var(--modal-border); padding-top: 10px;">
            <button type="button"
              class="toggle-violation-btn"
              data-id="${roomId}"
              action="toggleViolationSection"
              style="
                width: 100%;
                background: ${isViolationOpen ? 'rgba(221, 107, 32, 0.18)' : 'rgba(221, 107, 32, 0.09)'};
                color: #dd6b20;
                border: 1px dashed rgba(221, 107, 32, 0.5);
                border-radius: 8px;
                padding: 7px 12px;
                font-size: 0.82rem;
                font-weight: 600;
                font-family: inherit;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                transition: all 0.2s;
              ">
              <span style="display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                <i class="fa-solid fa-triangle-exclamation"></i>
                <span>ถ่ายสิ่งที่ผิดระเบียบ (ไม่บังคับ)</span>
                ${violationCount > 0 ? `<span style="background: #dd6b20; color: #ffffff; font-size: 0.7rem; padding: 1px 8px; border-radius: 999px;">${violationCount}/3 รูป</span>` : ''}
              </span>
              <span style="display: inline-flex; align-items: center; gap: 5px; font-size: 0.76rem; white-space: nowrap;">
                <span>${isViolationOpen ? 'ซ่อนช่อง' : 'เปิดเพิ่ม 3 ช่อง'}</span>
                <i class="fa-solid ${isViolationOpen ? 'fa-chevron-up' : 'fa-plus'}"></i>
              </span>
            </button>

            <div class="violation-grid-container" style="display: ${isViolationOpen ? 'block' : 'none'}; margin-top: 8px;">
              <div class="inspection-grid">
                ${violationColsHtml}
              </div>
            </div>
          </div>
        </div>

        <div class="extra-report-section">
          <div class="extra-report-label">รายงานเพิ่มเติม${room.isOpen ? '' : '...'}${extraBy}</div>

          <textarea 
            class="extra-report-textarea" 
            placeholder="${textareaPlaceholder}"
            data-id="${roomId}"
            ${(!canEdit || isReadOnlyImpersonate) ? 'readonly disabled style="opacity:0.65; cursor:not-allowed;"' : ''}
          >${escapeHtml(room.extraReport || '')}</textarea>

          <div class="extra-report-read-text">
            ${escapeHtml(room.extraReport || '')}
          </div>
        </div>
      </div>
    `;

    roomCardsContainer.appendChild(cardEl);
  });

  filterAndRenderRoomCards(roomSearchInput ? roomSearchInput.value.trim().toLowerCase() : '');
}

function initGlobalEvents() {
  if (!roomCardsContainer) return;

  roomCardsContainer.addEventListener('click', async (e) => {
    const target = e.target.closest('[action]');
    if (!target) return;

    e.stopPropagation();
    const action = target.getAttribute('action');
    const roomId = target.getAttribute('data-id') || target.getAttribute('data-room-id');
    const itemKey = target.getAttribute('item') || target.getAttribute('data-item-key');
    const val = target.getAttribute('value');

    if (action === 'viewImg') {
      const url = target.getAttribute('data-url');
      if (url) openFullImageViewer(url, roomId, itemKey);
      return;
    }

    if (action === 'toggleViolationSection') {
      if (!roomsData[roomId]) return;
      const violationCount = VIOLATION_ITEM_KEYS.filter(
        k => Boolean(roomsData[roomId].items?.[k]?.image || roomsData[roomId].items?.[k]?.imgUrl)
      ).length;
      const currentOpen = violationOpenMap[roomId] !== undefined
        ? violationOpenMap[roomId]
        : (violationCount > 0);
      violationOpenMap[roomId] = !currentOpen;
      renderRoomCards();
      return;
    }

    if (!isInspectorLoggedIn) {
      window.location.href = 'login.html';
      return;
    }

    if (!roomsData[roomId]) return;

    if (action === 'toggleExpand') {
      roomsData[roomId].isOpen = !roomsData[roomId].isOpen;
      const cardEl = document.getElementById(roomId);
      if (cardEl) {
        cardEl.classList.toggle('open', roomsData[roomId].isOpen);
        cardEl.classList.toggle('closed', !roomsData[roomId].isOpen);
        const labelEl = cardEl.querySelector('.extra-report-label');
        if (labelEl) {
          const extraBy = roomsData[roomId].extraReportBy ? `<span style="font-size: 0.72rem; color: var(--primary-color); margin-left: 6px;">(โดย: ${escapeHtml(roomsData[roomId].extraReportBy)})</span>` : '';
          labelEl.innerHTML = `รายงานเพิ่มเติม${roomsData[roomId].isOpen ? '' : '...'}${extraBy}`;
        }
      }
      if (!isImpersonatingMode()) {
        updateRoomFieldInFirestore(roomId, { isOpen: roomsData[roomId].isOpen });
      }
      return;
    }

    if (isImpersonatingMode()) {
      await showReadOnlyImpersonateAlert('แก้ไขสถานะห้องเรียนหรือรูปภาพ');
      return;
    }

    if (isDayCompleted) {
      await showSystemDialog({
        title: 'วันนี้บันทึกตรวจเสร็จสิ้นแล้ว',
        message: 'ไม่สามารถแก้ไขข้อมูลได้ จนกว่าจะกดปุ่ม "ยกเลิกสถานะเสร็จสิ้น"',
        type: 'lock'
      });
      return;
    }

    if (action === 'deleteImg') {
      if (!hasPermission('canDeletePhotos')) {
        await showSystemDialog({
          title: 'ไม่มีสิทธิ์ลบรูปภาพ',
          message: 'คุณไม่มีสิทธิ์ลบรูปภาพหลักฐาน กรุณาติดต่อผู้ดูแลระบบ',
          type: 'warning'
        });
        return;
      }
      handleDeleteImage(roomId, itemKey);
      return;
    }

    if (!hasPermission('canInspectRooms')) {
      await showSystemDialog({
        title: 'ไม่มีสิทธิ์แก้ไขสถานะ',
        message: 'คุณไม่มีสิทธิ์ตรวจเช็กหรืออัปเดตสถานะห้องเรียน (สิทธิ์ปัจจุบัน: ดูข้อมูลอย่างเดียว)',
        type: 'warning'
      });
      return;
    }

    if (action === 'setLockLeft') {
      const targetVal = (val === 'true');
      roomsData[roomId].isLockedLeft = (roomsData[roomId].isLockedLeft === targetVal) ? null : targetVal;
      renderRoomCards();
      updateRoomFieldInFirestore(roomId, { isLockedLeft: roomsData[roomId].isLockedLeft });
    } else if (action === 'setLockRight') {
      const targetVal = (val === 'true');
      roomsData[roomId].isLockedRight = (roomsData[roomId].isLockedRight === targetVal) ? null : targetVal;
      renderRoomCards();
      updateRoomFieldInFirestore(roomId, { isLockedRight: roomsData[roomId].isLockedRight });
    } else if (action === 'setItemClosedState') {
      if (!roomsData[roomId].items) roomsData[roomId].items = {};
      const existingItem = roomsData[roomId].items[itemKey] || {};
      const targetVal = (val === 'true');

      const nextClosedVal = (existingItem.closed === targetVal) ? null : targetVal;
      const now = new Date();
      const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} น.`;

      roomsData[roomId].items[itemKey] = {
        ...existingItem,
        closed: nextClosedVal,
        updatedBy: nextClosedVal !== null ? inspectorName : null,
        updatedTime: nextClosedVal !== null ? timeStr : null
      };

      renderRoomCards();
      updateRoomFieldInFirestore(roomId, { [`items.${itemKey}`]: roomsData[roomId].items[itemKey] });
    } else if (action === 'uploadImg') {
      handleImageUploadTrigger(roomId, itemKey);
    } else if (action === 'annotateImg') {
      handleAnnotateExistingImage(roomId, itemKey);
    }
  });

  roomCardsContainer.addEventListener('input', (e) => {
    if (!e.target.classList.contains('extra-report-textarea')) return;
    if (!isInspectorLoggedIn || isDayCompleted || isImpersonatingMode() || !hasPermission('canInspectRooms')) return;

    const roomId = e.target.getAttribute('data-id');
    if (roomsData[roomId]) {
      const val = e.target.value;
      const writerName = val.trim() !== '' ? inspectorName : null;
      roomsData[roomId].extraReport = val;
      roomsData[roomId].extraReportBy = writerName;

      const cardEl = e.target.closest('.room-card');
      if (cardEl) {
        const readEl = cardEl.querySelector('.extra-report-read-text');
        if (readEl) readEl.textContent = val;

        const labelEl = cardEl.querySelector('.extra-report-label');
        if (labelEl) {
          const extraByHtml = writerName
            ? `<span style="font-size: 0.72rem; color: var(--primary-color); margin-left: 6px;">(โดย: ${escapeHtml(writerName)})</span>`
            : '';
          labelEl.innerHTML = `รายงานเพิ่มเติม${roomsData[roomId].isOpen ? '' : '...'}${extraByHtml}`;
        }
      }

      clearTimeout(extraReportSaveTimer);
      extraReportSaveTimer = setTimeout(() => {
        updateRoomFieldInFirestore(roomId, {
          extraReport: roomsData[roomId].extraReport,
          extraReportBy: roomsData[roomId].extraReportBy
        });
      }, 600);
    }
  });

  roomCardsContainer.addEventListener('focusout', (e) => {
    if (!e.target.classList.contains('extra-report-textarea')) return;
    if (!isInspectorLoggedIn || isDayCompleted || isImpersonatingMode() || !hasPermission('canInspectRooms')) return;

    const roomId = e.target.getAttribute('data-id');
    clearTimeout(extraReportSaveTimer);

    if (roomsData[roomId]) {
      updateRoomFieldInFirestore(roomId, {
        extraReport: roomsData[roomId].extraReport,
        extraReportBy: roomsData[roomId].extraReportBy
      });
    }

    if (pendingRenderAfterTyping) {
      pendingRenderAfterTyping = false;
      setTimeout(() => {
        const activeEl = document.activeElement;
        if (!activeEl || !activeEl.classList.contains('extra-report-textarea')) {
          renderRoomCards();
        }
      }, 120);
    }
  });
}

// -------------------------------------------------------------
// 7. Full Screen Image Viewer (พร้อมปุ่มเลื่อนซ้าย-ขวา & สไลด์เปลี่ยนรูป & ขีดเขียนแก้ไข)
// -------------------------------------------------------------
function buildRoomGalleryForViewer(roomId, clickedItemKey, clickedUrl) {
  const room = roomId ? roomsData[roomId] : null;
  const gallery = [];

  if (room && room.items) {
    ALL_ITEM_KEYS.forEach((key) => {
      const itemData = room.items[key];
      const rawUrl = itemData?.image || itemData?.imgUrl || '';
      if (!rawUrl) return;

      let fId = itemData?.fileId || '';
      if (!fId) {
        const match = rawUrl.match(/id=([a-zA-Z0-9_-]+)/) || rawUrl.match(/\/d\/([a-zA-Z0-9_-]+)/);
        if (match && match[1]) fId = match[1];
      }

      const viewUrl = fId
        ? `https://drive.google.com/thumbnail?id=${fId}&sz=w1600`
        : rawUrl;

      gallery.push({
        roomId,
        itemKey: key,
        label: ITEM_LABELS[key] || key,
        roomName: formatRoomDisplayName(room.name || roomId),
        rawUrl,
        viewUrl,
        fileId: fId,
        updatedBy: itemData?.updatedBy || '',
        updatedTime: itemData?.updatedTime || ''
      });
    });
  }

  if (gallery.length === 0 && clickedUrl) {
    let fId = '';
    const match = clickedUrl.match(/id=([a-zA-Z0-9_-]+)/) || clickedUrl.match(/\/d\/([a-zA-Z0-9_-]+)/);
    if (match && match[1]) fId = match[1];
    gallery.push({
      roomId: roomId || '',
      itemKey: clickedItemKey || '',
      label: ITEM_LABELS[clickedItemKey] || '',
      roomName: '',
      rawUrl: clickedUrl,
      viewUrl: fId ? `https://drive.google.com/thumbnail?id=${fId}&sz=w1600` : clickedUrl,
      fileId: fId,
      updatedBy: '',
      updatedTime: ''
    });
  }

  return gallery;
}

function ensureImageViewerNavigationUI() {
  if (!imageViewerModal || document.getElementById('prevViewerImgBtn')) return;

  const contentArea = imageViewerModal.querySelector('.image-viewer-content');
  if (!contentArea) return;

  contentArea.style.position = 'relative';

  const navBtnBaseStyle = `
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    width: 44px;
    height: 44px;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, 0.28);
    background: rgba(15, 23, 42, 0.72);
    color: #ffffff;
    font-size: 1.15rem;
    display: none;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    z-index: 20;
    backdrop-filter: blur(6px);
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
    transition: background-color 0.2s ease, transform 0.15s ease;
  `;

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.id = 'prevViewerImgBtn';
  prevBtn.title = 'รูปก่อนหน้า (ลูกศรซ้าย)';
  prevBtn.style.cssText = `${navBtnBaseStyle} left: 16px;`;
  prevBtn.innerHTML = '<i class="fa-solid fa-chevron-left"></i>';

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.id = 'nextViewerImgBtn';
  nextBtn.title = 'รูปถัดไป (ลูกศรขวา)';
  nextBtn.style.cssText = `${navBtnBaseStyle} right: 16px;`;
  nextBtn.innerHTML = '<i class="fa-solid fa-chevron-right"></i>';

  const bottomBar = document.createElement('div');
  bottomBar.id = 'viewerBottomBar';
  bottomBar.style.cssText = `
    position: absolute;
    bottom: 18px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    z-index: 20;
    max-width: 92vw;
  `;

  const annotateViewerBtn = document.createElement('button');
  annotateViewerBtn.type = 'button';
  annotateViewerBtn.id = 'annotateViewerImgBtn';
  annotateViewerBtn.style.cssText = `
    background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%);
    color: #ffffff;
    border: 1px solid rgba(255, 255, 255, 0.28);
    border-radius: 999px;
    padding: 7px 16px;
    font-size: 0.84rem;
    font-weight: 600;
    font-family: inherit;
    cursor: pointer;
    display: none;
    align-items: center;
    gap: 6px;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
    white-space: nowrap;
  `;
  annotateViewerBtn.innerHTML = '<i class="fa-solid fa-pen-nib"></i> ขีดเขียน / วงจุดบนรูปนี้';

  const captionBadge = document.createElement('div');
  captionBadge.id = 'viewerCaptionBadge';
  captionBadge.style.cssText = `
    background: rgba(15, 23, 42, 0.78);
    color: #f8fafc;
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 999px;
    padding: 6px 16px;
    font-size: 0.85rem;
    font-weight: 500;
    white-space: nowrap;
    max-width: 90vw;
    overflow: hidden;
    text-overflow: ellipsis;
    backdrop-filter: blur(6px);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
    display: none;
  `;

  bottomBar.appendChild(annotateViewerBtn);
  bottomBar.appendChild(captionBadge);

  contentArea.appendChild(prevBtn);
  contentArea.appendChild(nextBtn);
  contentArea.appendChild(bottomBar);

  prevBtn.onclick = (e) => {
    e.stopPropagation();
    navigateImageViewer(-1);
  };

  nextBtn.onclick = (e) => {
    e.stopPropagation();
    navigateImageViewer(1);
  };

  annotateViewerBtn.onclick = (e) => {
    e.stopPropagation();
    const slide = currentViewerGallery[currentViewerIndex];
    if (!slide || !slide.roomId || !slide.itemKey) return;
    const targetRoomId = slide.roomId;
    const targetItemKey = slide.itemKey;
    closeFullImageViewer();
    handleAnnotateExistingImage(targetRoomId, targetItemKey);
  };

  let touchStartX = 0;
  let touchStartY = 0;

  contentArea.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }
  }, { passive: true });

  contentArea.addEventListener('touchend', (e) => {
    if (e.changedTouches.length !== 1 || currentViewerGallery.length <= 1) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) {
        navigateImageViewer(1);
      } else {
        navigateImageViewer(-1);
      }
    }
  }, { passive: true });

  document.addEventListener('keydown', (e) => {
    if (!imageViewerModal || !imageViewerModal.classList.contains('active')) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      navigateImageViewer(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      navigateImageViewer(1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeFullImageViewer();
    }
  });
}

function renderActiveViewerSlide() {
  if (!fullImageViewer || currentViewerGallery.length === 0) return;

  const slide = currentViewerGallery[currentViewerIndex];
  currentViewingImgUrl = slide.viewUrl;

  fullImageViewer.onerror = null;
  if (slide.fileId) {
    fullImageViewer.onerror = () => {
      fullImageViewer.onerror = null;
      fullImageViewer.src = `https://lh3.googleusercontent.com/d/${slide.fileId}`;
    };
  }
  fullImageViewer.src = slide.viewUrl;

  const prevBtn = document.getElementById('prevViewerImgBtn');
  const nextBtn = document.getElementById('nextViewerImgBtn');
  const captionBadge = document.getElementById('viewerCaptionBadge');
  const annotateViewerBtn = document.getElementById('annotateViewerImgBtn');

  const hasMultiple = currentViewerGallery.length > 1;
  if (prevBtn) prevBtn.style.display = hasMultiple ? 'flex' : 'none';
  if (nextBtn) nextBtn.style.display = hasMultiple ? 'flex' : 'none';

  const canAnnotateThis = Boolean(
    slide.roomId &&
    slide.itemKey &&
    isInspectorLoggedIn &&
    hasPermission('canInspectRooms') &&
    !isDayCompleted &&
    !isImpersonatingMode()
  );
  if (annotateViewerBtn) {
    annotateViewerBtn.style.display = canAnnotateThis ? 'inline-flex' : 'none';
  }

  if (captionBadge) {
    const parts = [];
    if (slide.roomName) parts.push(slide.roomName);
    if (slide.label) parts.push(slide.label);
    if (hasMultiple) parts.push(`(${currentViewerIndex + 1}/${currentViewerGallery.length})`);
    if (slide.updatedBy) parts.push(`• โดย ${slide.updatedBy}`);

    if (parts.length > 0) {
      captionBadge.textContent = parts.join(' ');
      captionBadge.style.display = 'block';
    } else {
      captionBadge.style.display = 'none';
    }
  }
}

function navigateImageViewer(step) {
  if (currentViewerGallery.length <= 1) return;
  const total = currentViewerGallery.length;
  currentViewerIndex = (currentViewerIndex + step + total) % total;
  renderActiveViewerSlide();
}

function openFullImageViewer(imgUrl, roomId = null, itemKey = null) {
  if (!imageViewerModal || !fullImageViewer) return;

  ensureImageViewerNavigationUI();
  currentViewerGallery = buildRoomGalleryForViewer(roomId, itemKey, imgUrl);

  let foundIdx = 0;
  if (itemKey) {
    const idxByKey = currentViewerGallery.findIndex(item => item.itemKey === itemKey);
    if (idxByKey >= 0) foundIdx = idxByKey;
  } else {
    const idxByUrl = currentViewerGallery.findIndex(item => item.rawUrl === imgUrl || item.viewUrl === imgUrl);
    if (idxByUrl >= 0) foundIdx = idxByUrl;
  }

  currentViewerIndex = foundIdx;
  renderActiveViewerSlide();
  imageViewerModal.classList.add('active');
}

function closeFullImageViewer() {
  if (!imageViewerModal || !fullImageViewer) return;
  imageViewerModal.classList.remove('active');
  setTimeout(() => {
    fullImageViewer.src = '';
    currentViewingImgUrl = '';
    currentViewerGallery = [];
    currentViewerIndex = 0;
  }, 200);
}

async function downloadCurrentViewerImage() {
  if (!currentViewingImgUrl) return;

  try {
    if (downloadImgBtn) {
      downloadImgBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังโหลด...';
      downloadImgBtn.disabled = true;
    }

    const response = await fetch(currentViewingImgUrl);
    if (!response.ok) throw new Error('Network error');
    const blob = await response.blob();
    const blobUrl = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `รายงานการตรวจห้องเรียน_${getDateKey(currentDate)}_${Date.now()}.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(blobUrl);

  } catch (err) {
    console.warn("Direct download blocked by CORS, opening in new tab:", err);
    window.open(currentViewingImgUrl, '_blank');
  } finally {
    if (downloadImgBtn) {
      downloadImgBtn.innerHTML = '<i class="fa-solid fa-download"></i> ดาวน์โหลด';
      downloadImgBtn.disabled = false;
    }
  }
}

// -------------------------------------------------------------
// 8. Image Annotation / Markup Modal (วงจุดที่ผิด / ขีดเขียนบนภาพทั้งก่อนและหลังอัปโหลด)
// -------------------------------------------------------------
function initImageAnnotationUI() {
  if (!imageAnnotateModal || !annotateCanvas) return;
  annotateCtx = annotateCanvas.getContext('2d');

  // เลือกเครื่องมือ (วาดอิสระ / วงกลม / ลูกศร)
  const toolBtns = document.querySelectorAll('#annotateToolGroup .annotate-tool-btn');
  toolBtns.forEach((btn) => {
    btn.onclick = () => {
      toolBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      annotateActiveTool = btn.getAttribute('data-tool') || 'pen';
    };
  });

  // เลือกขนาดเส้น
  const sizeBtns = document.querySelectorAll('#annotateSizeGroup .annotate-size-btn');
  sizeBtns.forEach((btn) => {
    btn.onclick = () => {
      sizeBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      annotateActiveSize = parseInt(btn.getAttribute('data-size') || '6', 10);
    };
  });

  // เลือกสีปากกา
  const colorBtns = document.querySelectorAll('#annotateColorGroup .annotate-color-btn');
  colorBtns.forEach((btn) => {
    btn.onclick = () => {
      colorBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      annotateActiveColor = btn.getAttribute('data-color') || '#ef4444';
    };
  });

  // ย้อนกลับ 1 ขั้น
  if (undoAnnotateBtn) {
    undoAnnotateBtn.onclick = () => {
      if (annotateStrokes.length === 0) return;
      annotateStrokes.pop();
      redrawAnnotateCanvas();
    };
  }

  // ล้างเส้นทั้งหมด
  if (clearAnnotateBtn) {
    clearAnnotateBtn.onclick = () => {
      if (annotateStrokes.length === 0) return;
      annotateStrokes = [];
      currentAnnotateStroke = null;
      redrawAnnotateCanvas();
    };
  }

  // ยกเลิกและปิดหน้าต่างขีดเขียน
  if (cancelAnnotateBtn) {
    cancelAnnotateBtn.onclick = () => {
      closeImageAnnotateModal();
    };
  }

  // ยืนยันบันทึกและอัปโหลดรูปขึ้น Google Drive
  if (confirmAnnotateUploadBtn) {
    confirmAnnotateUploadBtn.onclick = async () => {
      if (!annotateCanvas || !annotateTargetRoomId || !annotateTargetItemKey) return;
      const roomId = annotateTargetRoomId;
      const itemKey = annotateTargetItemKey;
      const finalDataUrl = annotateCanvas.toDataURL('image/jpeg', 0.72);
      closeImageAnnotateModal();
      await uploadAnnotatedImageToDrive(roomId, itemKey, finalDataUrl);
    };
  }

  // แปลงพิกัดหน้าจอเป็นพิกัดบน Canvas จริง
  const getCanvasPoint = (clientX, clientY) => {
    const rect = annotateCanvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? (annotateCanvas.width / rect.width) : 1;
    const scaleY = rect.height > 0 ? (annotateCanvas.height / rect.height) : 1;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY
    };
  };

  const handleDrawStart = (clientX, clientY) => {
    if (!annotateBaseImage) return;
    const pt = getCanvasPoint(clientX, clientY);
    isAnnotateDrawing = true;

    if (annotateActiveTool === 'pen') {
      currentAnnotateStroke = {
        tool: 'pen',
        color: annotateActiveColor,
        size: annotateActiveSize,
        points: [pt]
      };
    } else {
      currentAnnotateStroke = {
        tool: annotateActiveTool,
        color: annotateActiveColor,
        size: annotateActiveSize,
        startX: pt.x,
        startY: pt.y,
        endX: pt.x,
        endY: pt.y
      };
    }
    redrawAnnotateCanvas();
  };

  const handleDrawMove = (clientX, clientY) => {
    if (!isAnnotateDrawing || !currentAnnotateStroke) return;
    const pt = getCanvasPoint(clientX, clientY);

    if (currentAnnotateStroke.tool === 'pen') {
      currentAnnotateStroke.points.push(pt);
    } else {
      currentAnnotateStroke.endX = pt.x;
      currentAnnotateStroke.endY = pt.y;
    }
    redrawAnnotateCanvas();
  };

  const handleDrawEnd = () => {
    if (!isAnnotateDrawing) return;
    isAnnotateDrawing = false;

    if (currentAnnotateStroke) {
      if (currentAnnotateStroke.tool === 'pen') {
        if (currentAnnotateStroke.points.length > 0) {
          annotateStrokes.push(currentAnnotateStroke);
        }
      } else {
        const dist = Math.hypot(
          currentAnnotateStroke.endX - currentAnnotateStroke.startX,
          currentAnnotateStroke.endY - currentAnnotateStroke.startY
        );
        if (dist >= 4) {
          annotateStrokes.push(currentAnnotateStroke);
        }
      }
      currentAnnotateStroke = null;
      redrawAnnotateCanvas();
    }
  };

  // รองรับทั้งเมาส์และหน้าจอสัมผัส (Touch / Stylus)
  annotateCanvas.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    handleDrawStart(e.clientX, e.clientY);
  });

  window.addEventListener('mousemove', (e) => {
    if (!isAnnotateDrawing) return;
    handleDrawMove(e.clientX, e.clientY);
  });

  window.addEventListener('mouseup', () => {
    if (isAnnotateDrawing) handleDrawEnd();
  });

  annotateCanvas.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    e.preventDefault();
    const touch = e.touches[0];
    handleDrawStart(touch.clientX, touch.clientY);
  }, { passive: false });

  annotateCanvas.addEventListener('touchmove', (e) => {
    if (!isAnnotateDrawing || e.touches.length !== 1) return;
    e.preventDefault();
    const touch = e.touches[0];
    handleDrawMove(touch.clientX, touch.clientY);
  }, { passive: false });

  annotateCanvas.addEventListener('touchend', (e) => {
    if (isAnnotateDrawing) {
      e.preventDefault();
      handleDrawEnd();
    }
  }, { passive: false });

  annotateCanvas.addEventListener('touchcancel', () => {
    if (isAnnotateDrawing) handleDrawEnd();
  });
}

// โหลดรูปภาพเดิมจาก Google Drive แบบไม่ติด CORS เพื่อให้นำมาขีดเขียนและ Export ใหม่ได้
async function loadCleanImageDataUrlForAnnotation(rawUrl, fileId) {
  if (rawUrl && rawUrl.startsWith('data:image/')) {
    return rawUrl;
  }

  const candidateUrls = [];
  if (fileId) {
    candidateUrls.push(`https://lh3.googleusercontent.com/d/${fileId}=w1200`);
    candidateUrls.push(`https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`);
  }
  if (rawUrl) {
    candidateUrls.push(rawUrl);
  }

  for (const url of candidateUrls) {
    try {
      const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!response.ok) continue;
      const blob = await response.blob();
      if (!blob || !blob.type.startsWith('image/')) continue;

      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      if (dataUrl) return dataUrl;
    } catch (err) {
      // ลอง URL ถัดไป
    }
  }

  // Fallback: ดึง Base64 ผ่าน Google Apps Script กรณีเบราว์เซอร์บล็อก CORS
  if (fileId && GOOGLE_APPS_SCRIPT_URL) {
    const res = await fetch(GOOGLE_APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'getBase64',
        fileId: fileId
      })
    });
    const result = await res.json();
    if (result.status === 'success' && result.base64) {
      const mime = result.mimeType || 'image/jpeg';
      return `data:${mime};base64,${result.base64}`;
    }
  }

  throw new Error('ไม่สามารถโหลดรูปภาพเดิมเพื่อขีดเขียนได้');
}

async function handleAnnotateExistingImage(roomId, itemKey) {
  if (isImpersonatingMode()) {
    await showReadOnlyImpersonateAlert('ขีดเขียนแก้ไขรูปภาพ');
    return;
  }

  if (!hasPermission('canInspectRooms')) {
    await showSystemDialog({
      title: 'ไม่มีสิทธิ์แก้ไขรูปภาพ',
      message: 'คุณไม่มีสิทธิ์แก้ไขหรือขีดเขียนบนรูปภาพหลักฐาน กรุณาติดต่อผู้ดูแลระบบ',
      type: 'warning'
    });
    return;
  }

  if (isDayCompleted) {
    await showSystemDialog({
      title: 'วันนี้บันทึกตรวจเสร็จสิ้นแล้ว',
      message: 'ไม่สามารถแก้ไขข้อมูลได้ จนกว่าจะกดปุ่ม "ยกเลิกสถานะเสร็จสิ้น"',
      type: 'lock'
    });
    return;
  }

  const itemData = roomsData[roomId]?.items?.[itemKey];
  const rawUrl = itemData?.image || itemData?.imgUrl || '';
  if (!rawUrl) return;

  let fileId = itemData?.fileId || '';
  if (!fileId) {
    const match = rawUrl.match(/id=([a-zA-Z0-9_-]+)/) || rawUrl.match(/\/d\/([a-zA-Z0-9_-]+)/);
    if (match && match[1]) fileId = match[1];
  }

  showLoading("กำลังโหลดรูปภาพเดิมเพื่อขีดเขียน...");

  try {
    const cleanDataUrl = await loadCleanImageDataUrlForAnnotation(rawUrl, fileId);
    hideLoading();
    openImageAnnotateModal(roomId, itemKey, cleanDataUrl);
  } catch (err) {
    hideLoading();
    console.error("Load existing image for annotation error:", err);
    await showSystemDialog({
      title: 'โหลดรูปภาพเดิมไม่สำเร็จ',
      message: 'ไม่สามารถดึงรูปภาพเดิมมาขีดเขียนได้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต หรือใช้ปุ่มเปลี่ยนรูปภาพใหม่แทนครับ',
      type: 'danger'
    });
  }
}

function openImageAnnotateModal(roomId, itemKey, imageDataUrl) {
  if (!imageAnnotateModal || !annotateCanvas) {
    uploadAnnotatedImageToDrive(roomId, itemKey, imageDataUrl);
    return;
  }

  annotateTargetRoomId = roomId;
  annotateTargetItemKey = itemKey;
  annotateStrokes = [];
  currentAnnotateStroke = null;
  isAnnotateDrawing = false;

  const img = new Image();
  img.onload = () => {
    annotateBaseImage = img;
    annotateCanvas.width = img.width;
    annotateCanvas.height = img.height;
    redrawAnnotateCanvas();
    imageAnnotateModal.classList.add('active');
  };
  img.onerror = () => {
    uploadAnnotatedImageToDrive(roomId, itemKey, imageDataUrl);
  };
  img.src = imageDataUrl;
}

function closeImageAnnotateModal() {
  if (imageAnnotateModal) {
    imageAnnotateModal.classList.remove('active');
  }
  annotateBaseImage = null;
  annotateStrokes = [];
  currentAnnotateStroke = null;
  isAnnotateDrawing = false;
  annotateTargetRoomId = null;
  annotateTargetItemKey = null;
  if (annotateCanvas) {
    annotateCanvas.width = 0;
    annotateCanvas.height = 0;
  }
}

function drawSingleAnnotateAction(ctx, action, widthScale) {
  if (!ctx || !action) return;
  const lineWidth = Math.max(2, action.size * widthScale);

  ctx.save();
  ctx.strokeStyle = action.color;
  ctx.fillStyle = action.color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = Math.max(2, lineWidth * 0.4);

  if (action.tool === 'pen') {
    const pts = action.points || [];
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else if (pts.length > 1) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.stroke();
    }
  } else if (action.tool === 'circle') {
    const cx = (action.startX + action.endX) / 2;
    const cy = (action.startY + action.endY) / 2;
    const rx = Math.abs(action.endX - action.startX) / 2;
    const ry = Math.abs(action.endY - action.startY) / 2;
    if (rx > 1 || ry > 1) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (action.tool === 'arrow') {
    const dx = action.endX - action.startX;
    const dy = action.endY - action.startY;
    const len = Math.hypot(dx, dy);
    if (len > 2) {
      const angle = Math.atan2(dy, dx);
      const headLen = Math.min(len * 0.45, Math.max(18 * widthScale, lineWidth * 3.4));
      const headAngle = Math.PI / 6;

      // เส้นก้านลูกศร
      const shaftEndX = action.endX - headLen * 0.72 * Math.cos(angle);
      const shaftEndY = action.endY - headLen * 0.72 * Math.sin(angle);
      ctx.beginPath();
      ctx.moveTo(action.startX, action.startY);
      ctx.lineTo(shaftEndX, shaftEndY);
      ctx.stroke();

      // หัวลูกศรสามเหลี่ยม
      ctx.beginPath();
      ctx.moveTo(action.endX, action.endY);
      ctx.lineTo(
        action.endX - headLen * Math.cos(angle - headAngle),
        action.endY - headLen * Math.sin(angle - headAngle)
      );
      ctx.lineTo(
        action.endX - headLen * Math.cos(angle + headAngle),
        action.endY - headLen * Math.sin(angle + headAngle)
      );
      ctx.closePath();
      ctx.fill();
    }
  }

  ctx.restore();
}

function redrawAnnotateCanvas() {
  if (!annotateCanvas || !annotateCtx || !annotateBaseImage) return;

  annotateCtx.clearRect(0, 0, annotateCanvas.width, annotateCanvas.height);
  annotateCtx.drawImage(annotateBaseImage, 0, 0, annotateCanvas.width, annotateCanvas.height);

  const widthScale = Math.max(annotateCanvas.width, annotateCanvas.height) / 550;

  annotateStrokes.forEach((action) => {
    drawSingleAnnotateAction(annotateCtx, action, widthScale);
  });

  if (currentAnnotateStroke) {
    drawSingleAnnotateAction(annotateCtx, currentAnnotateStroke, widthScale);
  }

  if (undoAnnotateBtn) {
    undoAnnotateBtn.disabled = annotateStrokes.length === 0;
  }
}

// -------------------------------------------------------------
// 9. Google Drive Upload & Delete Pipeline
// -------------------------------------------------------------
async function handleImageUploadTrigger(roomId, itemKey) {
  if (isImpersonatingMode()) {
    await showReadOnlyImpersonateAlert('อัปโหลดหรือเปลี่ยนรูปภาพ');
    return;
  }

  if (!hasPermission('canInspectRooms')) {
    await showSystemDialog({
      title: 'ไม่มีสิทธิ์อัปโหลดรูปภาพ',
      message: 'คุณไม่มีสิทธิ์อัปโหลดหรือเปลี่ยนรูปภาพหลักฐาน กรุณาติดต่อผู้ดูแลระบบ',
      type: 'warning'
    });
    return;
  }

  pendingUploadRoomId = roomId;
  pendingUploadItemKey = itemKey;

  if (imageSourceModal) {
    imageSourceModal.classList.add('active');
  } else {
    openFileInput(false);
  }
}

function openFileInput(useCamera) {
  if (isImpersonatingMode()) return;
  const roomId = pendingUploadRoomId;
  const itemKey = pendingUploadItemKey;
  if (!roomId || !itemKey) return;

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  if (useCamera) {
    fileInput.setAttribute('capture', 'environment');
  }

  fileInput.onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    showLoading("กำลังเตรียมรูปภาพ...");

    try {
      const preparedDataUrl = await compressImage(file, 960, 0.85);
      hideLoading();
      openImageAnnotateModal(roomId, itemKey, preparedDataUrl);
    } catch (err) {
      hideLoading();
      console.error("Prepare Image Error:", err);
      await showSystemDialog({
        title: 'เปิดรูปภาพไม่สำเร็จ',
        message: 'ไม่สามารถโหลดไฟล์รูปภาพได้ กรุณาลองใหม่อีกครั้ง',
        type: 'danger'
      });
    }
  };

  fileInput.click();
}

async function uploadAnnotatedImageToDrive(roomId, itemKey, finalDataUrl) {
  if (isImpersonatingMode()) return;

  showLoading("กำลังอัปโหลดรูปภาพขึ้น Google Drive...");

  try {
    const base64Data = finalDataUrl.split(',')[1];
    const dateKey = getDateKey(currentDate);
    const folderName = getDriveFolderName(dateKey);

    const safeRoomName = (roomsData[roomId]?.name || roomId).replace(/[\\/:*?"<>|]/g, '_');
    const fileName = `${safeRoomName}_${itemKey}_${Date.now()}.jpg`;

    const existingFileId = roomsData[roomId]?.items?.[itemKey]?.fileId;
    if (existingFileId) {
      try {
        await fetch(GOOGLE_APPS_SCRIPT_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'delete',
            fileId: existingFileId
          })
        });
      } catch (delErr) {
        console.warn("Old file cleanup skipped:", delErr);
      }
    }

    const response = await fetch(GOOGLE_APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'upload',
        base64: base64Data,
        fileName: fileName,
        mimeType: 'image/jpeg',
        folderName: folderName,
        schoolId: SCHOOL_ID,
        schoolName: SCHOOL_INFO.name || ''
      })
    });

    const result = await response.json();

    if (result.status === "success") {
      if (!roomsData[roomId].items) roomsData[roomId].items = {};
      if (!roomsData[roomId].items[itemKey]) roomsData[roomId].items[itemKey] = {};

      const cleanImageUrl = result.fileId
        ? `https://drive.google.com/thumbnail?id=${result.fileId}&sz=w800`
        : result.imageUrl;

      const now = new Date();
      const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} น.`;

      roomsData[roomId].items[itemKey].image = cleanImageUrl;
      roomsData[roomId].items[itemKey].imgUrl = cleanImageUrl;
      roomsData[roomId].items[itemKey].fileId = result.fileId || null;
      roomsData[roomId].items[itemKey].updatedBy = inspectorName;
      roomsData[roomId].items[itemKey].updatedTime = timeStr;

      if (VIOLATION_ITEM_KEYS.includes(itemKey)) {
        violationOpenMap[roomId] = true;
      }

      renderRoomCards();
      await updateRoomFieldInFirestore(roomId, { [`items.${itemKey}`]: roomsData[roomId].items[itemKey] });
    } else {
      throw new Error(result.message || "Upload failed");
    }
  } catch (err) {
    console.error("Upload Error:", err);
    await showSystemDialog({
      title: 'อัปโหลดรูปภาพไม่สำเร็จ',
      message: 'เกิดข้อผิดพลาดในการอัปโหลดรูปภาพไปยัง Google Drive กรุณาตรวจสอบสิทธิ์ Apps Script หรือการเชื่อมต่ออินเทอร์เน็ต',
      type: 'danger'
    });
  } finally {
    hideLoading();
  }
}

async function handleDeleteImage(roomId, itemKey) {
  if (isImpersonatingMode()) {
    await showReadOnlyImpersonateAlert('ลบรูปภาพ');
    return;
  }

  if (!hasPermission('canDeletePhotos')) {
    await showSystemDialog({
      title: 'ไม่มีสิทธิ์ลบรูปภาพ',
      message: 'คุณไม่มีสิทธิ์ลบรูปภาพหลักฐาน กรุณาติดต่อผู้ดูแลระบบ',
      type: 'warning'
    });
    return;
  }

  const isConfirmed = await showSystemDialog({
    title: 'ยืนยันการลบรูปภาพ',
    message: 'คุณต้องการลบรูปภาพหลักฐานนี้ใช่หรือไม่?',
    type: 'danger',
    isConfirm: true,
    confirmText: 'ลบรูปภาพ'
  });

  if (isConfirmed) {
    showLoading("กำลังลบรูปภาพออกจากระบบ...");

    try {
      const targetItem = roomsData[roomId]?.items?.[itemKey];
      const fileId = targetItem?.fileId;

      if (fileId) {
        await fetch(GOOGLE_APPS_SCRIPT_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'delete',
            fileId: fileId
          })
        });
      }

      if (roomsData[roomId] && roomsData[roomId].items && roomsData[roomId].items[itemKey]) {
        roomsData[roomId].items[itemKey].image = null;
        roomsData[roomId].items[itemKey].imgUrl = null;
        roomsData[roomId].items[itemKey].fileId = null;
      }

      renderRoomCards();
      await updateRoomFieldInFirestore(roomId, { [`items.${itemKey}`]: roomsData[roomId].items[itemKey] });
    } catch (err) {
      console.error("Delete image error:", err);
      await showSystemDialog({
        title: 'เกิดข้อผิดพลาด',
        message: 'เกิดข้อผิดพลาดในการลบรูปภาพ กรุณาลองใหม่อีกครั้ง',
        type: 'danger'
      });
    } finally {
      hideLoading();
    }
  }
}

// -------------------------------------------------------------
// 10. Backup & Restore Data (เฉพาะผู้ดูแลระบบ Admin)
// -------------------------------------------------------------
async function exportDayBackup() {
  if (currentUserRole !== 'admin' || isImpersonatingMode()) {
    await showSystemDialog({
      title: 'เฉพาะผู้ดูแลระบบ',
      message: 'ฟีเจอร์สำรองข้อมูลเปิดให้เฉพาะผู้ดูแลระบบ (Admin) เท่านั้น',
      type: 'warning'
    });
    return;
  }

  try {
    const dateKey = getDateKey(currentDate);
    const backupData = {
      app: "ClassroomInspectionSystem",
      schoolId: SCHOOL_ID,
      schoolName: SCHOOL_INFO.name || "",
      version: "1.0.1",
      exportedAt: new Date().toISOString(),
      date: dateKey,
      isCompleted: isDayCompleted,
      completedTime: completedTimeStr,
      rooms: roomsData
    };

    const jsonString = JSON.stringify(backupData, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `Backup_Inspection_${SCHOOL_INFO.shortName || 'SCHOOL'}_${dateKey}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error("Backup error:", err);
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: 'เกิดข้อผิดพลาดในการสำรองข้อมูล กรุณาลองใหม่อีกครั้ง',
      type: 'danger'
    });
  }
}

async function importDayBackup(e) {
  if (currentUserRole !== 'admin' || isImpersonatingMode()) {
    await showSystemDialog({
      title: 'เฉพาะผู้ดูแลระบบ',
      message: 'ฟีเจอร์คืนค่าข้อมูลเปิดให้เฉพาะผู้ดูแลระบบ (Admin) เท่านั้น',
      type: 'warning'
    });
    if (e?.target) e.target.value = '';
    return;
  }

  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (event) => {
    try {
      const parsed = JSON.parse(event.target.result);
      if (!parsed.rooms || parsed.app !== "ClassroomInspectionSystem") {
        await showSystemDialog({
          title: 'ไฟล์ไม่ถูกต้อง',
          message: 'ไฟล์สำรองข้อมูลไม่ถูกต้องหรือไม่ตรงกับรูปแบบระบบครับ',
          type: 'danger'
        });
        return;
      }

      if (parsed.schoolId && String(parsed.schoolId) !== SCHOOL_ID) {
        const confirmCrossSchool = await showSystemDialog({
          title: 'ไฟล์สำรองข้ามสถานศึกษา',
          message: `ไฟล์นี้มาจากโรงเรียนรหัส "${parsed.schoolId}" (${parsed.schoolName || 'ไม่ระบุ'})\nคุณต้องการนำเข้าข้อมูลมาทับในโรงเรียนปัจจุบัน (${SCHOOL_INFO.name || SCHOOL_ID}) ใช่หรือไม่?`,
          type: 'warning',
          isConfirm: true
        });
        if (!confirmCrossSchool) return;
      }

      const confirmRestore = await showSystemDialog({
        title: 'ยืนยันการคืนค่าข้อมูล',
        message: `ยืนยันการคืนค่าข้อมูลของวันที่ ${parsed.date} ทับข้อมูลปัจจุบันใช่หรือไม่?`,
        type: 'warning',
        isConfirm: true
      });
      if (!confirmRestore) return;

      showLoading("กำลังคืนค่าข้อมูลขึ้นระบบ...");
      roomsData = parsed.rooms;
      isDayCompleted = parsed.isCompleted || false;
      completedTimeStr = parsed.completedTime || null;

      await saveToFirestore();
      renderRoomCards();
      updateDayStatusUI();
      await showSystemDialog({
        title: 'คืนค่าสำเร็จ',
        message: 'คืนค่าข้อมูลประจำวันเรียบร้อยแล้ว!',
        type: 'success'
      });
    } catch (err) {
      console.error("Restore error:", err);
      await showSystemDialog({
        title: 'อ่านไฟล์ไม่สำเร็จ',
        message: 'ไม่สามารถอ่านไฟล์สำรองข้อมูลได้ กรุณาตรวจสอบไฟล์อีกครั้ง',
        type: 'danger'
      });
    } finally {
      hideLoading();
      if (importBackupInput) importBackupInput.value = '';
    }
  };
  reader.readAsText(file);
}