// 📌 ดึงการเชื่อมต่อ Firebase เฉพาะของโรงเรียนประจำโดเมนนี้จาก firebase-config.js
import * as fbConfig from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  doc, getDoc, onSnapshot, collection, query, where, getDocs
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// 1. Firebase Setup
const { db, auth } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || { id: "1", name: "", shortName: "SCHOOL1" };
const SCHOOL_ID = String(SCHOOL_INFO.id || "1");
const STORAGE_PREFIX = `school_${SCHOOL_ID}_`;
const HEADER_CUSTOM_LOGO_PATH = "../assets/images/Gemini_Generated_Image_kwsv6jkwsv6jkwsv.jfif";

// เชื่อมต่อ Custom Popup ร่วมกับ settings_modal.js (ไม่ใช้ alert() ของเบราว์เซอร์)
function showDashboardPopup(message, title = "แจ้งเตือน", type = "info") {
  if (typeof window.showCustomPopup === "function") {
    return window.showCustomPopup({
      title,
      message,
      type,
      confirmText: "ตกลง"
    });
  }

  return new Promise((resolve) => {
    let overlay = document.getElementById("sharedCustomPopupOverlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "sharedCustomPopupOverlay";
      overlay.className = "shared-custom-popup-overlay";
      document.body.appendChild(overlay);
    } else {
      document.body.appendChild(overlay);
    }
    overlay.style.zIndex = "2147483647";

    const iconMap = {
      success: "fa-circle-check",
      warning: "fa-triangle-exclamation",
      danger: "fa-trash-can",
      info: "fa-circle-info"
    };
    const iconCls = iconMap[type] || iconMap.info;

    const escapePopupText = (str) => String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

    overlay.innerHTML = `
      <div class="shared-custom-popup-card" role="dialog" aria-modal="true">
        <div class="shared-custom-popup-icon ${escapePopupText(type)}">
          <i class="fa-solid ${iconCls}"></i>
        </div>
        <h3 class="shared-custom-popup-title">${escapePopupText(title)}</h3>
        <p class="shared-custom-popup-msg">${escapePopupText(message)}</p>
        <div class="shared-custom-popup-actions">
          <button type="button" class="shared-popup-btn primary" id="sharedPopupConfirmBtn">ตกลง</button>
        </div>
      </div>
    `;

    overlay.classList.add("active");

    const closePopup = () => {
      overlay.classList.remove("active");
      document.removeEventListener("keydown", onKeyDown);
      resolve(true);
    };

    const onKeyDown = (e) => {
      if (e.key === "Escape" || e.key === "Enter") {
        e.preventDefault();
        closePopup();
      }
    };

    document.addEventListener("keydown", onKeyDown);

    const confirmBtn = document.getElementById("sharedPopupConfirmBtn");
    if (confirmBtn) {
      confirmBtn.focus();
      confirmBtn.onclick = closePopup;
    }
  });
}

// รายการตรวจหลัก 3 รายการ และรายการผิดระเบียบ 3 ช่อง (ตรงกับ inspection.js)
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

let currentDate = new Date();
let unsubscribeListener = null;
let unsubscribeUserPerms = null;
let latestRoomsData = {};
let latestReportCompleted = false;
let filterViolationOnly = false;
let isRedirectingNoPerm = false;
let isAuthReadyChecked = false;

const dayNamesThai = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const monthNamesThai = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'
];

// DOM Elements
const globalLoader = document.getElementById('globalLoader');
const dateTextDisplay = document.getElementById('dateTextDisplay');
const prevDateBtn = document.getElementById('prevDateBtn');
const nextDateBtn = document.getElementById('nextDateBtn');
const todayDateBtn = document.getElementById('todayDateBtn');
const calendarBtn = document.getElementById('calendarBtn');
const nativeDatePicker = document.getElementById('nativeDatePicker');
const themeToggleBtn = document.getElementById('themeToggleBtn');
const homeBtn = document.getElementById('homeBtn');
const roomFilterInput = document.getElementById('roomFilterInput');
const filterViolationOnlyBtn = document.getElementById('filterViolationOnlyBtn');

// Modal Elements สำหรับประวัติและการค้นหา
const viewHistoryBtn = document.getElementById('viewHistoryBtn');
const historyModal = document.getElementById('historyModal');
const closeHistoryModal = document.getElementById('closeHistoryModal');
const closeHistoryModalBtn = document.getElementById('closeHistoryModalBtn');
const historyDateList = document.getElementById('historyDateList');
const historySearchPicker = document.getElementById('historySearchPicker');
const btnSearchHistoryDate = document.getElementById('btnSearchHistoryDate');

// Modal Elements สำหรับดูรูปภาพหลักฐาน
const evidenceModal = document.getElementById('evidenceModal');
const evidenceModalTitle = document.getElementById('evidenceModalTitle');
const evidenceModalBody = document.getElementById('evidenceModalBody');
const closeEvidenceModal = document.getElementById('closeEvidenceModal');
const closeEvidenceModalBtn = document.getElementById('closeEvidenceModalBtn');

function isImpersonatingMode() {
  return (
    localStorage.getItem('isImpersonating') === 'true' ||
    sessionStorage.getItem('isImpersonating') === 'true' ||
    Boolean(localStorage.getItem('impersonatedUserId'))
  );
}

function getStoredUserPermissions() {
  try {
    const raw = localStorage.getItem('userPermissions');
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

// ตรวจสอบสิทธิ์ย่อยของหน้า Dashboard (ปิดเป็นค่าเริ่มต้น จนกว่าแอดมินจะเปิดให้)
function hasDashboardSubPerm(permKey) {
  const userRole = localStorage.getItem('userRole') || 'guest';
  if (userRole === 'admin' && !isImpersonatingMode()) return true;
  const perms = getStoredUserPermissions();
  if (perms && typeof perms[permKey] === 'boolean') {
    return perms[permKey];
  }
  return false;
}

function applyDashboardPermissions() {
  const canViewDashboard = hasDashboardSubPerm('canViewDashboard');
  const canViewHistory = hasDashboardSubPerm('canViewDashboardHistory');
  const canViewEvidence = hasDashboardSubPerm('canViewEvidencePhotos');
  const canPrint = hasDashboardSubPerm('canPrintDashboard');

  if (!canViewDashboard) {
    if (!isRedirectingNoPerm) {
      isRedirectingNoPerm = true;
      showDashboardPopup(
        'บัญชีของคุณไม่ได้รับสิทธิ์ให้เข้าดูหน้า Dashboard สรุปผลตรวจห้อง\nกรุณาติดต่อผู้ดูแลระบบ',
        'ไม่มีสิทธิ์เข้าใช้งาน',
        'danger'
      ).then(() => {
        if (isImpersonatingMode()) {
          exitImpersonationAndReturnAdmin();
        } else {
          window.location.href = '../index.html';
        }
      });
    }
    return false;
  }

  if (viewHistoryBtn) {
    viewHistoryBtn.style.display = canViewHistory ? '' : 'none';
  }

  document.querySelectorAll('#printReportBtn, .print-btn, [onclick*="window.print"]').forEach(btn => {
    btn.style.display = canPrint ? '' : 'none';
  });

  document.querySelectorAll('.view-violation-btn, .view-all-photos-btn').forEach(btn => {
    btn.style.display = canViewEvidence ? '' : 'none';
  });

  return true;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// คืนค่าสิทธิ์ Admin เดิมให้เรียบร้อยก่อนกลับเข้าหน้า admin.html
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

  if (auth && auth.currentUser) {
    try {
      const snap = await getDoc(doc(db, "users", auth.currentUser.uid));
      if (snap.exists()) {
        const adminProfile = snap.data();
        localStorage.setItem('inspectorName', adminProfile.name || 'ผู้ดูแลระบบ');
        localStorage.setItem('userRole', adminProfile.role || 'admin');
        localStorage.setItem('isApproved', 'true');
        localStorage.setItem('assignedRooms', JSON.stringify(Array.isArray(adminProfile.assignedRooms) ? adminProfile.assignedRooms : []));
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

function formatRoomDisplayName(name) {
  if (!name) return '';
  const clean = name.trim();
  return clean.startsWith('ห้อง') ? clean : `ห้อง ${clean}`;
}

function resolveDriveThumbnailUrl(rawUrl, size = 'w800') {
  if (!rawUrl) return { fileId: '', displayUrl: '' };
  const match = rawUrl.match(/id=([a-zA-Z0-9_-]+)/) || rawUrl.match(/\/d\/([a-zA-Z0-9_-]+)/);
  const fileId = match && match[1] ? match[1] : '';
  const displayUrl = fileId
    ? `https://drive.google.com/thumbnail?id=${fileId}&sz=${size}`
    : rawUrl;
  return { fileId, displayUrl };
}

function getRoomViolationItems(room) {
  const found = [];
  if (!room || !room.items) return found;
  VIOLATION_ITEM_KEYS.forEach((vKey, idx) => {
    const item = room.items[vKey];
    const url = item?.image || item?.imgUrl || '';
    if (url) {
      found.push({
        key: vKey,
        label: `ผิดระเบียบ ${idx + 1}`,
        url,
        updatedBy: item?.updatedBy || '',
        updatedTime: item?.updatedTime || ''
      });
    }
  });
  return found;
}

function getRoomAllPhotos(room) {
  const photos = [];
  if (!room || !room.items) return photos;
  ALL_ITEM_KEYS.forEach((key) => {
    const item = room.items[key];
    const url = item?.image || item?.imgUrl || '';
    if (url) {
      photos.push({
        key,
        label: ITEM_LABELS[key] || key,
        isViolation: VIOLATION_ITEM_KEYS.includes(key),
        url,
        updatedBy: item?.updatedBy || '',
        updatedTime: item?.updatedTime || ''
      });
    }
  });
  return photos;
}

function enforceHeaderLogo() {
  const headerLogo = document.getElementById('headerAppLogo');
  if (headerLogo && headerLogo.getAttribute('src') !== HEADER_CUSTOM_LOGO_PATH) {
    headerLogo.setAttribute('src', HEADER_CUSTOM_LOGO_PATH);
  }
}

function setupHeaderLogoObserver() {
  enforceHeaderLogo();
  const headerLogo = document.getElementById('headerAppLogo');
  if (!headerLogo) return;

  const observer = new MutationObserver(() => {
    if (headerLogo.getAttribute('src') !== HEADER_CUSTOM_LOGO_PATH) {
      headerLogo.setAttribute('src', HEADER_CUSTOM_LOGO_PATH);
    }
  });
  observer.observe(headerLogo, { attributes: true, attributeFilter: ['src'] });
}

setupHeaderLogoObserver();

// ติดตามสิทธิ์ย่อยแบบ Real-time จาก Firestore
function listenUserPermissionsRealtime(authUid) {
  const targetUid = isImpersonatingMode()
    ? localStorage.getItem('impersonatedUserId')
    : authUid || auth.currentUser?.uid || localStorage.getItem('currentUserId');

  if (!targetUid) return;
  if (unsubscribeUserPerms) unsubscribeUserPerms();

  unsubscribeUserPerms = onSnapshot(doc(db, "users", targetUid), (snap) => {
    if (!snap.exists()) return;
    const data = snap.data();
    if (data.name) {
      localStorage.setItem('inspectorName', data.name);
      syncUserAndBranding();
    }
    if (data.permissions && typeof data.permissions === 'object') {
      localStorage.setItem('userPermissions', JSON.stringify(data.permissions));
    }
    if (applyDashboardPermissions()) {
      renderDashboard(latestRoomsData, latestReportCompleted);
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  ensureImpersonationBanner();
  if (!applyDashboardPermissions()) return;

  const schoolName = SCHOOL_INFO?.name || localStorage.getItem('active_school_name');
  if (schoolName) {
    const badgeEl = document.getElementById('dashboardSchoolBadge');
    const printSchoolName = document.getElementById('printSchoolName');
    if (badgeEl) badgeEl.textContent = schoolName;
    if (printSchoolName) printSchoolName.textContent = schoolName;
  }

  setupHeaderLogoObserver();
  syncUserAndBranding();
  initThemeAndPrimaryColor();
  setupHomeButton();
  updateDateDisplay();
  loadDashboardData();
  listenUserPermissionsRealtime();
  bindUIEvents();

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

    ensureImpersonationBanner();
    syncUserAndBranding();
    if (user || isImpersonatingMode()) {
      listenUserPermissionsRealtime(user?.uid);
      loadDashboardData();
    }
  });
});

function syncUserAndBranding() {
  const inspectorName = localStorage.getItem('inspectorName') || '';
  const userRole = localStorage.getItem('userRole') || '';
  const isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true' || Boolean(inspectorName) || isImpersonatingMode();

  const userStatusText = document.getElementById('userStatusText');
  const userProfilePill = document.getElementById('userProfilePill');
  if (userStatusText) {
    if (inspectorName) {
      userStatusText.textContent = inspectorName;
    } else if (userRole === 'admin') {
      userStatusText.textContent = 'ผู้ดูแลระบบ';
    } else {
      userStatusText.textContent = 'ผู้เยี่ยมชม';
    }
  }
  if (userProfilePill) {
    if (isImpersonatingMode()) {
      userProfilePill.href = 'javascript:void(0)';
      userProfilePill.onclick = (e) => {
        e.preventDefault();
        showDashboardPopup(
          `กำลังดูหน้าจอในฐานะ: ${inspectorName || 'ผู้ใช้งาน'} (โหมดดูอย่างเดียว)`,
          'โหมดดูอย่างเดียว',
          'warning'
        );
      };
    } else {
      userProfilePill.href = isLoggedIn ? '../index.html' : 'login.html';
      userProfilePill.onclick = null;
    }
  }

  const signerEl = document.getElementById('printSignerName');
  if (signerEl) {
    signerEl.textContent = inspectorName;
  }

  enforceHeaderLogo();
}

function bindUIEvents() {
  if (prevDateBtn) prevDateBtn.onclick = () => changeDate(-1);
  if (nextDateBtn) nextDateBtn.onclick = () => changeDate(1);
  if (todayDateBtn) {
    todayDateBtn.onclick = () => {
      currentDate = new Date();
      updateDateDisplay();
      loadDashboardData();
    };
  }
  if (themeToggleBtn) themeToggleBtn.onclick = toggleTheme;

  if (roomFilterInput) {
    roomFilterInput.addEventListener('input', () => {
      renderDashboard(latestRoomsData, latestReportCompleted);
    });
  }

  if (filterViolationOnlyBtn) {
    filterViolationOnlyBtn.onclick = () => {
      filterViolationOnly = !filterViolationOnly;
      filterViolationOnlyBtn.classList.toggle('active-filter', filterViolationOnly);
      renderDashboard(latestRoomsData, latestReportCompleted);
    };
  }

  const openHistoryFunc = () => {
    if (!hasDashboardSubPerm('canViewDashboardHistory')) {
      showDashboardPopup('บัญชีของคุณไม่ได้รับสิทธิ์ดูประวัติการตรวจย้อนหลัง', 'ไม่มีสิทธิ์เข้าใช้งาน', 'danger');
      return;
    }
    loadCompletedHistory();
    if (historyModal) historyModal.classList.add('active');
  };

  if (viewHistoryBtn) viewHistoryBtn.onclick = openHistoryFunc;

  const closeHistoryFunc = () => {
    if (historyModal) historyModal.classList.remove('active');
  };

  if (closeHistoryModal) closeHistoryModal.onclick = closeHistoryFunc;
  if (closeHistoryModalBtn) closeHistoryModalBtn.onclick = closeHistoryFunc;
  if (historyModal) {
    historyModal.addEventListener('click', (e) => {
      if (e.target === historyModal) closeHistoryFunc();
    });
  }

  const closeEvidenceFunc = () => {
    if (evidenceModal) evidenceModal.classList.remove('active');
  };
  if (closeEvidenceModal) closeEvidenceModal.onclick = closeEvidenceFunc;
  if (closeEvidenceModalBtn) closeEvidenceModalBtn.onclick = closeEvidenceFunc;
  if (evidenceModal) {
    evidenceModal.addEventListener('click', (e) => {
      if (e.target === evidenceModal) closeEvidenceFunc();
    });
  }

  if (btnSearchHistoryDate && historySearchPicker) {
    btnSearchHistoryDate.onclick = () => {
      const val = historySearchPicker.value;
      if (!val) {
        showDashboardPopup('กรุณาเลือกวันที่ต้องการค้นหาก่อนครับ', 'ยังไม่ได้เลือกวันที่', 'warning');
        return;
      }
      const parts = val.split('-');
      let year = parseInt(parts[0], 10);
      if (year > 2500) year -= 543;

      const month = parseInt(parts[1], 10) - 1;
      const day = parseInt(parts[2], 10);

      currentDate = new Date(year, month, day);
      updateDateDisplay();
      loadDashboardData();

      if (historyModal) historyModal.classList.remove('active');
    };
  }

  if (calendarBtn && nativeDatePicker) {
    calendarBtn.onclick = () => {
      try { nativeDatePicker.showPicker(); } catch (e) { nativeDatePicker.click(); }
    };
    nativeDatePicker.onchange = (e) => {
      if (e.target.value) {
        const parts = e.target.value.split('-');
        let year = parseInt(parts[0], 10);
        if (year > 2500) year -= 543;

        const month = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);

        currentDate = new Date(year, month, day);
        updateDateDisplay();
        loadDashboardData();
      }
    };
  }

  const themeObserver = new MutationObserver(() => {
    const isDark = document.body.classList.contains('dark-mode');
    document.documentElement.classList.toggle('dark-mode', isDark);
    document.documentElement.classList.toggle('light-mode', !isDark);
    if (themeToggleBtn) {
      themeToggleBtn.innerHTML = isDark
        ? '<i class="fa-solid fa-moon"></i>'
        : '<i class="fa-solid fa-sun"></i>';
    }
    localStorage.setItem(`${STORAGE_PREFIX}appTheme`, isDark ? 'dark' : 'light');
  });
  themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });

  const colorObserver = new MutationObserver(() => {
    const currentColor = document.documentElement.style.getPropertyValue('--primary-color').trim();
    if (currentColor) {
      localStorage.setItem(`${STORAGE_PREFIX}appPrimaryColor`, currentColor);
    }
  });
  colorObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });

  window.addEventListener('storage', (e) => {
    if (
      e.key === 'appTheme' ||
      e.key === 'theme' ||
      e.key === `${STORAGE_PREFIX}appTheme` ||
      e.key === 'appPrimaryColor' ||
      e.key === 'primaryColor' ||
      e.key === `${STORAGE_PREFIX}appPrimaryColor`
    ) {
      initThemeAndPrimaryColor();
    }
    if (['inspectorName', 'userRole', 'isInspectorLoggedIn', 'isImpersonating', 'userPermissions'].includes(e.key)) {
      ensureImpersonationBanner();
      syncUserAndBranding();
      if (applyDashboardPermissions()) {
        renderDashboard(latestRoomsData, latestReportCompleted);
      }
    }
  });

  window.addEventListener('appProfileUpdated', syncUserAndBranding);
  window.addEventListener('beforeprint', (e) => {
    if (!hasDashboardSubPerm('canPrintDashboard')) {
      e.preventDefault();
      showDashboardPopup('บัญชีของคุณไม่ได้รับสิทธิ์พิมพ์รายงาน Dashboard', 'ไม่มีสิทธิ์พิมพ์รายงาน', 'danger');
      return;
    }
    syncUserAndBranding();
  });
}

function openRoomEvidenceModal(roomId, focusViolationOnly = false) {
  if (!hasDashboardSubPerm('canViewEvidencePhotos')) {
    showDashboardPopup('บัญชีของคุณไม่ได้รับสิทธิ์ดูรูปภาพหลักฐานและสิ่งผิดระเบียบ', 'ไม่มีสิทธิ์เข้าใช้งาน', 'danger');
    return;
  }

  const room = latestRoomsData[roomId];
  if (!room || !evidenceModal || !evidenceModalBody) return;

  const displayName = formatRoomDisplayName(room.name || roomId);
  const allPhotos = getRoomAllPhotos(room);
  const photosToShow = focusViolationOnly
    ? allPhotos.filter(p => p.isViolation)
    : allPhotos;

  if (evidenceModalTitle) {
    evidenceModalTitle.innerHTML = focusViolationOnly
      ? `<i class="fa-solid fa-triangle-exclamation" style="color: #ed8936; margin-right: 8px;"></i>หลักฐานสิ่งที่ผิดระเบียบ - ${escapeHtml(displayName)}`
      : `<i class="fa-solid fa-images" style="color: var(--primary-color, #319795); margin-right: 8px;"></i>รูปภาพหลักฐานการตรวจ - ${escapeHtml(displayName)}`;
  }

  if (photosToShow.length === 0) {
    evidenceModalBody.innerHTML = `<p style="text-align: center; color: var(--text-muted); padding: 20px;">ไม่มีรูปภาพหลักฐานในหมวดนี้</p>`;
  } else {
    evidenceModalBody.innerHTML = `
      <div class="evidence-grid">
        ${photosToShow.map(p => {
          const { fileId, displayUrl } = resolveDriveThumbnailUrl(p.url, 'w1200');
          const badgeColor = p.isViolation ? '#ed8936' : 'var(--primary-color, #319795)';
          const fallbackAttr = fileId
            ? `onerror="this.onerror=null; this.src='https://lh3.googleusercontent.com/d/${fileId}';"`
            : '';
          return `
            <div class="evidence-card ${p.isViolation ? 'is-violation' : ''}">
              <img src="${displayUrl}" ${fallbackAttr} alt="${escapeHtml(p.label)}" onclick="window.open('${displayUrl}', '_blank')" title="คลิกเพื่อเปิดรูปขนาดเต็ม">
              <div class="evidence-meta">
                <strong style="color: ${badgeColor};">
                  ${p.isViolation ? '<i class="fa-solid fa-triangle-exclamation"></i> ' : ''}${escapeHtml(p.label)}
                </strong>
                ${p.updatedBy ? `<span style="color: var(--text-muted); font-size: 0.74rem;">โดย: ${escapeHtml(p.updatedBy)}</span>` : ''}
                ${p.updatedTime ? `<span style="color: var(--text-muted); font-size: 0.72rem;">เวลา: ${escapeHtml(p.updatedTime)}</span>` : ''}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  evidenceModal.classList.add('active');
}

async function loadCompletedHistory() {
  if (!historyDateList) return;
  historyDateList.innerHTML = '<li style="text-align: center; color: var(--text-muted); padding: 12px;">กำลังโหลดประวัติ...</li>';

  try {
    const q = query(collection(db, "reports"), where("isCompleted", "==", true));
    const querySnapshot = await getDocs(q);

    if (querySnapshot.empty) {
      historyDateList.innerHTML = '<li style="text-align: center; color: var(--text-muted); padding: 12px;">ยังไม่มีประวัติวันที่ตรวจเสร็จสิ้น</li>';
      return;
    }

    historyDateList.innerHTML = '';
    const docsArray = [];
    querySnapshot.forEach(docSnap => docsArray.push({ id: docSnap.id, data: docSnap.data() }));

    docsArray.sort((a, b) => b.id.localeCompare(a.id));

    docsArray.forEach(item => {
      const parts = item.id.split('-');
      const yearCE = parseInt(parts[0], 10);
      const monthIdx = parseInt(parts[1], 10) - 1;
      const dayNum = parseInt(parts[2], 10);

      const dateObj = new Date(yearCE, monthIdx, dayNum);
      const dayName = dayNamesThai[dateObj.getDay()];
      const dayStr = `${dayName} ${parts[2]}/${parts[1]}/${yearCE + 543}`;

      const li = document.createElement('li');
      li.className = 'history-item-btn';
      li.innerHTML = `
        <span><i class="fa-solid fa-calendar-day" style="color: var(--primary-color, #319795); margin-right: 8px;"></i>${dayStr}</span>
        <span style="font-size: 0.8rem; color: #34d399; font-weight: 500;"><i class="fa-solid fa-circle-check"></i> เสร็จสิ้น</span>
      `;

      li.onclick = () => {
        currentDate = dateObj;
        updateDateDisplay();
        loadDashboardData();
        if (historyModal) historyModal.classList.remove('active');
      };

      historyDateList.appendChild(li);
    });
  } catch (err) {
    console.error("Error loading history:", err);
    historyDateList.innerHTML = '<li style="text-align: center; color: #f87171; padding: 12px;">เกิดข้อผิดพลาดในการดึงข้อมูล</li>';
  }
}

function setupHomeButton() {
  if (homeBtn) {
    homeBtn.onclick = (e) => {
      e.preventDefault();
      const userRole = localStorage.getItem('userRole');
      const isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';

      if (isImpersonatingMode()) {
        window.location.href = '../index.html';
        return;
      }

      if (userRole === 'admin') {
        window.location.href = 'admin.html';
        return;
      }

      if (isInspectorLoggedIn || userRole === 'inspector') {
        window.location.href = 'inspection.html';
        return;
      }

      window.location.href = '../index.html';
    };
  }
}

function getDateKey(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function updateDateDisplay() {
  const dayName = dayNamesThai[currentDate.getDay()];
  const dayNum = currentDate.getDate();
  const day = String(dayNum).padStart(2, '0');
  const monthIdx = currentDate.getMonth();
  const month = String(monthIdx + 1).padStart(2, '0');
  const yearBE = currentDate.getFullYear() + 543;

  const fullDateText = `${dayName} ${day}/${month}/${yearBE}`;
  const formalThaiDate = `${dayNum} ${monthNamesThai[monthIdx]} ${yearBE}`;
  const shortSlashDate = `${day}/${month}/${yearBE}`;

  if (dateTextDisplay) dateTextDisplay.textContent = fullDateText;

  const printDateTitle = document.getElementById('printDateTitle');
  if (printDateTitle) printDateTitle.textContent = formalThaiDate;

  const printSignDate = document.getElementById('printSignDate');
  if (printSignDate) printSignDate.textContent = shortSlashDate;

  const yearCE = currentDate.getFullYear();
  const datePickerValue = `${yearCE}-${month}-${day}`;

  if (nativeDatePicker) nativeDatePicker.value = datePickerValue;
  if (historySearchPicker) historySearchPicker.value = datePickerValue;
}

function changeDate(days) {
  currentDate.setDate(currentDate.getDate() + days);
  updateDateDisplay();
  loadDashboardData();
}

function loadDashboardData() {
  if (globalLoader) globalLoader.classList.add('active');
  if (unsubscribeListener) unsubscribeListener();

  const dateKey = getDateKey(currentDate);
  const docRef = doc(db, "reports", dateKey);

  unsubscribeListener = onSnapshot(docRef, (docSnap) => {
    let roomsData = {};
    let isCompleted = false;
    if (docSnap.exists()) {
      const data = docSnap.data();
      roomsData = data.rooms || {};
      isCompleted = data.isCompleted === true;
    }
    latestRoomsData = roomsData;
    latestReportCompleted = isCompleted;
    renderDashboard(roomsData, isCompleted);
    if (globalLoader) globalLoader.classList.remove('active');
  }, (err) => {
    console.error("Dashboard Error:", err);
    if (globalLoader) globalLoader.classList.remove('active');
  });
}

function getItemStatusTag(closedState, closedLabel, openLabel) {
  if (closedState === true) {
    return `<span style="color: #34d399; font-weight: 500;"><i class="fa-solid fa-circle-check"></i> ${closedLabel}</span>`;
  } else if (closedState === false) {
    return `<span style="color: #f87171; font-weight: 500;"><i class="fa-solid fa-circle-xmark"></i> ${openLabel}</span>`;
  } else {
    return `<span style="color: var(--text-muted);"><i class="fa-solid fa-minus"></i> ยังไม่ได้ตรวจ</span>`;
  }
}

function renderDashboard(roomsData, isCompleted = false) {
  const canViewEvidence = hasDashboardSubPerm('canViewEvidencePhotos');
  const allRoomIds = Object.keys(roomsData).sort((a, b) => {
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

  let totalRooms = allRoomIds.length;
  let checkedFullyCount = 0;
  let unsafeItemsCount = 0;
  let totalViolationItems = 0;

  allRoomIds.forEach(roomId => {
    const room = roomsData[roomId];
    let checkedCount = 0;
    if (room.items?.light?.closed !== null && room.items?.light?.closed !== undefined) checkedCount++;
    if (room.items?.breaker?.closed !== null && room.items?.breaker?.closed !== undefined) checkedCount++;
    if (room.items?.air?.closed !== null && room.items?.air?.closed !== undefined) checkedCount++;

    if (checkedCount === 3) checkedFullyCount++;

    if (room.items?.light?.closed === false) unsafeItemsCount++;
    if (room.items?.breaker?.closed === false) unsafeItemsCount++;
    if (room.items?.air?.closed === false) unsafeItemsCount++;

    totalViolationItems += getRoomViolationItems(room).length;
  });

  if (document.getElementById('statTotalRooms')) document.getElementById('statTotalRooms').textContent = totalRooms;
  if (document.getElementById('statCheckedRooms')) document.getElementById('statCheckedRooms').textContent = checkedFullyCount;
  if (document.getElementById('statUnsafeItems')) document.getElementById('statUnsafeItems').textContent = unsafeItemsCount;
  if (document.getElementById('statViolationItems')) document.getElementById('statViolationItems').textContent = totalViolationItems;

  const badgeEl = document.getElementById('dayStatusBadge');
  if (badgeEl) {
    if (totalRooms === 0) {
      badgeEl.className = 'status-pill danger';
      badgeEl.innerHTML = '<i class="fa-regular fa-calendar-xmark"></i> ยังไม่มีข้อมูล';
    } else if (isCompleted || checkedFullyCount === totalRooms) {
      badgeEl.className = 'status-pill success';
      badgeEl.innerHTML = '<i class="fa-solid fa-circle-check"></i> ตรวจเสร็จสิ้นแล้ว';
    } else {
      badgeEl.className = 'status-pill warning';
      badgeEl.innerHTML = `<i class="fa-solid fa-clock"></i> กำลังดำเนินการ (${checkedFullyCount}/${totalRooms})`;
    }
  }

  const keyword = (roomFilterInput?.value || '').trim().toLowerCase();
  const filteredRoomIds = allRoomIds.filter(roomId => {
    const r = roomsData[roomId];
    if (filterViolationOnly && getRoomViolationItems(r).length === 0) {
      return false;
    }
    if (!keyword) return true;
    const displayRoomName = formatRoomDisplayName(r.name || roomId).toLowerCase();
    return (
      displayRoomName.includes(keyword) ||
      (r.extraReport || '').toLowerCase().includes(keyword)
    );
  });

  const tbody = document.getElementById('dashboardTableBody');
  if (!tbody) return;

  tbody.innerHTML = '';

  if (totalRooms === 0) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align: center; padding: 24px; color: var(--text-muted);">ไม่พบข้อมูลรายงานการตรวจในวันนี้</td></tr>';
    return;
  }

  if (filteredRoomIds.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 24px; color: var(--text-muted);">ไม่พบข้อมูลห้องเรียนตามเงื่อนไขที่เลือก</td></tr>`;
    return;
  }

  filteredRoomIds.forEach(roomId => {
    const room = roomsData[roomId];
    const displayRoomName = formatRoomDisplayName(room.name || roomId);

    let checkedCount = 0;
    if (room.items?.light?.closed !== null && room.items?.light?.closed !== undefined) checkedCount++;
    if (room.items?.breaker?.closed !== null && room.items?.breaker?.closed !== undefined) checkedCount++;
    if (room.items?.air?.closed !== null && room.items?.air?.closed !== undefined) checkedCount++;

    const isLightClosed = room.items?.light?.closed;
    const isBreakerClosed = room.items?.breaker?.closed;
    const isAirClosed = room.items?.air?.closed;

    let statusBadge = '';
    if (checkedCount === 3) {
      statusBadge = '<span class="status-pill success"><i class="fa-solid fa-check"></i> เรียบร้อย (3/3)</span>';
    } else if (checkedCount > 0) {
      statusBadge = `<span class="status-pill warning"><i class="fa-solid fa-triangle-exclamation"></i> ไม่ครบ (${checkedCount}/3)</span>`;
    } else {
      statusBadge = '<span class="status-pill danger"><i class="fa-solid fa-xmark"></i> ยังไม่เช็ก</span>';
    }

    let lockLeftText = 'ซ้าย: ยังไม่ได้ตรวจ';
    if (room.isLockedLeft === true) lockLeftText = 'ซ้าย: ล็อก';
    else if (room.isLockedLeft === false) lockLeftText = 'ซ้าย: ไม่ล็อก';

    let lockRightText = 'ขวา: ยังไม่ได้ตรวจ';
    if (room.isLockedRight === true) lockRightText = 'ขวา: ล็อก';
    else if (room.isLockedRight === false) lockRightText = 'ขวา: ไม่ล็อก';

    const violationItems = getRoomViolationItems(room);
    const violationCellHtml = violationItems.length > 0
      ? (canViewEvidence
          ? `<button type="button" class="status-pill orange view-violation-btn" data-room-id="${escapeHtml(roomId)}" title="คลิกเพื่อดูรูปภาพสิ่งที่ผิดระเบียบ">
               <i class="fa-solid fa-triangle-exclamation"></i> พบ ${violationItems.length} รายการ
             </button>`
          : `<span class="status-pill orange"><i class="fa-solid fa-triangle-exclamation"></i> พบ ${violationItems.length} รายการ</span>`)
      : `<span style="color: var(--text-muted); font-size: 0.82rem;">ปกติ</span>`;

    const totalPhotos = getRoomAllPhotos(room).length;
    const photoBtnHtml = (totalPhotos > 0 && canViewEvidence)
      ? `<button type="button" class="photo-view-btn view-all-photos-btn" data-room-id="${escapeHtml(roomId)}" title="ดูรูปภาพหลักฐานทั้งหมด (${totalPhotos} รูป)">
           <i class="fa-solid fa-camera"></i> ${totalPhotos}
         </button>`
      : '';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>
        <div class="room-cell-wrap">
          <span style="font-weight: 600; color: var(--text-heading);">${escapeHtml(displayRoomName)}</span>
          ${photoBtnHtml}
        </div>
      </td>
      <td>${statusBadge}</td>
      <td><span style="font-size: 0.82rem; color: var(--text-muted);">${lockLeftText} | ${lockRightText}</span></td>
      <td>${getItemStatusTag(isLightClosed, 'ปิดแล้ว', 'เปิดทิ้งไว้')}</td>
      <td>${getItemStatusTag(isBreakerClosed, 'ตัดไฟแล้ว', 'ยังไม่ตัดไฟ')}</td>
      <td>${getItemStatusTag(isAirClosed, 'ปิดแล้ว', 'เปิดทิ้งไว้')}</td>
      <td>${violationCellHtml}</td>
      <td style="font-size: 0.84rem; color: var(--text-main);">${room.extraReport ? escapeHtml(room.extraReport) : '-'}</td>
    `;

    tbody.appendChild(tr);
  });

  tbody.querySelectorAll('.view-violation-btn').forEach(btn => {
    btn.onclick = () => openRoomEvidenceModal(btn.getAttribute('data-room-id'), true);
  });

  tbody.querySelectorAll('.view-all-photos-btn').forEach(btn => {
    btn.onclick = () => openRoomEvidenceModal(btn.getAttribute('data-room-id'), false);
  });
}

function initThemeAndPrimaryColor() {
  const savedTheme =
    localStorage.getItem('appTheme') ||
    localStorage.getItem('theme') ||
    localStorage.getItem(`${STORAGE_PREFIX}appTheme`) ||
    'dark';
  const isDark = savedTheme !== 'light';

  document.documentElement.classList.toggle('dark-mode', isDark);
  document.documentElement.classList.toggle('light-mode', !isDark);
  document.body.classList.toggle('dark-mode', isDark);
  document.body.classList.toggle('light-mode', !isDark);

  const modalToggleBtn = document.getElementById('modalThemeToggleBtn');
  if (modalToggleBtn) {
    modalToggleBtn.textContent = isDark ? 'สลับเป็นธีมสว่าง' : 'สลับเป็นธีมมืด';
  }

  if (themeToggleBtn) {
    themeToggleBtn.innerHTML = isDark
      ? '<i class="fa-solid fa-moon"></i>'
      : '<i class="fa-solid fa-sun"></i>';
  }

  const savedPrimaryColor =
    localStorage.getItem('appPrimaryColor') ||
    localStorage.getItem('primaryColor') ||
    localStorage.getItem(`${STORAGE_PREFIX}appPrimaryColor`) ||
    '#319795';
  document.documentElement.style.setProperty('--primary-color', savedPrimaryColor);

  const colorPicker = document.getElementById('primaryColorPicker');
  if (colorPicker) {
    colorPicker.value = savedPrimaryColor;
  }
}

function toggleTheme() {
  const isDark = document.body.classList.contains('dark-mode');
  const nextTheme = isDark ? 'light' : 'dark';
  localStorage.setItem(`${STORAGE_PREFIX}appTheme`, nextTheme);
  localStorage.setItem('appTheme', nextTheme);
  localStorage.setItem('theme', nextTheme);
  initThemeAndPrimaryColor();
}