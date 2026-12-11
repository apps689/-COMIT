// ============================================================================
// ระบบตรวจนับครุภัณฑ์ประจำปีการศึกษา (js/asset_inspection.js)
// - เชื่อมต่อ 2 ทางแบบเรียลไทม์กับ settings_modal.js และ admin.js
// - รองรับการสลับโหมดมืด / โหมดสว่าง ทั้งบนแถบเมนูและในหน้าต่างตั้งค่า
// - รองรับโหมดดูอย่างเดียว (Impersonation) พร้อมแถบแจ้งเตือนสีม่วงด้านบนสุด
// - รองรับการเปิดพรีวิวในแท็บใหม่โดยไม่หลุดเซสชัน (authStateReady)
// ============================================================================

import * as fbConfig from "./firebase-config.js";
import "./settings_modal.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const { db, auth } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || null;

// ============================================================================
// Custom Dialog Helper (ใช้ป็อปอัพแทน alert / confirm / prompt)
// ============================================================================
function showAssetPopup(options) {
  if (typeof window.showAssetDialog === "function") {
    return window.showAssetDialog(options);
  }
  if (options?.isPrompt) {
    return Promise.resolve(window.prompt(`${options.title || ""}\n${options.message || ""}`, options.defaultValue || ""));
  }
  if (options?.isConfirm) {
    return Promise.resolve(window.confirm(`${options.title || ""}\n${options.message || ""}`));
  }
  window.alert(`${options.title || ""}\n${options.message || ""}`);
  return Promise.resolve(true);
}

// ============================================================================
// 1. ค่าเริ่มต้น & ตัวแปรสถานะของระบบ
// ============================================================================
const THAI_MONTHS = [
  "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
  "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
];

const QUICK_DEPARTMENTS = [
  "แผนกการตลาด",
  "แผนกการบัญชี",
  "แผนกคอมพิวเตอร์ธุรกิจ",
  "แผนกเทคโนโลยีสารสนเทศ",
  "แผนกการโรงแรม",
  "แผนกการท่องเที่ยว",
  "แผนกช่างยนต์",
  "แผนกช่างไฟฟ้ากำลัง",
  "แผนกอิเล็กทรอนิกส์",
  "งานบริหารทั่วไป / ธุรการ",
  "งานพัสดุและงานวิทยบริการฯ",
  "ห้องพักครู / ห้องประชุม"
];

const DEFAULT_QUICK_STORAGE_ROOMS = [
  "ห้องพัสดุกลาง",
  "ห้องเก็บของ / ห้องเก็บครุภัณฑ์",
  "ห้องเก็บอุปกรณ์แผนก",
  "ห้องพักครู",
  "ห้องประชุม"
];

const QUICK_ASSET_PRESETS = [
  "โต๊ะเรียน",
  "เก้าอี้เรียน",
  "โต๊ะครู / โต๊ะทำงาน",
  "เก้าอี้สำนักงาน",
  "เครื่องคอมพิวเตอร์ตั้งโต๊ะ",
  "จอโทรทัศน์ / สมาร์ททีวี",
  "เครื่องฉายโปรเจคเตอร์",
  "เครื่องปรับอากาศ",
  "พัดลมติดผนัง / ตั้งพื้น",
  "ตู้เก็บเอกสาร",
  "กระดานไวท์บอร์ด",
  "เครื่องพิมพ์ (Printer)"
];

const DEFAULT_OFFICIAL_NOTES = {
  title: "คำชี้แจงการตรวจนับครุภัณฑ์ประจำปีการศึกษา",
  lines: [
    "การตรวจนับครุภัณฑ์ดำเนินการ ปีการศึกษาละ 1 ครั้ง โดยแยกบันทึกข้อมูลตามปีการศึกษา",
    "ครูผู้รับผิดชอบตรวจครุภัณฑ์ ที่ได้รับสิทธิ์จากผู้ดูแลระบบ สามารถเพิ่มวันที่/ห้อง บันทึก รายการ จำนวน ใช้ได้ ชำรุด หมายเหตุ และสั่ง พิมพ์เอกสารแบบฟอร์ม A4 / PDF ได้ทันที"
  ],
  footer: ""
};

const DEFAULT_ASSET_PERMISSIONS = {
  canViewAssetInspection: true,
  canInspectAssets: false,
  canManageAssetSchedule: false,
  canManageAssetInspectors: false
};

const currentThaiYear = String(new Date().getFullYear() + 543);

let currentUser = null;
let currentUserProfile = null;
let isAdminUser = false;
let isApprovedActiveUser = false;
let isRosterInspector = false;
let isAssetAuthReady = false;

let effectivePermissions = { ...DEFAULT_ASSET_PERMISSIONS };

let centralCurrentSemester = localStorage.getItem("central_current_semester") || "1";
let centralCurrentAcademicYear = localStorage.getItem("central_current_academic_year") || currentThaiYear;

let availableYears = [currentThaiYear];
let selectedYear = currentThaiYear;

let assetInspectionServiceId = null;
let teachersRoster = [];
let systemTeachers = [];
let quickRoomShortcuts = [...DEFAULT_QUICK_STORAGE_ROOMS];
let currentNotesState = { ...DEFAULT_OFFICIAL_NOTES };

let unsubscribeUsers = null;
let unsubscribeMeta = null;

let yearInspectionData = { days: [] };
let slotItemsCache = {};

let editingDayId = null;
let tempSubEntries = [];

let activeDayId = null;
let activeSlotId = null;
let editingAssetItemIndex = null;

let printMode = "single";

// ============================================================================
// 1.1 ระบบแถบแจ้งเตือนโหมดดูอย่างเดียว (Impersonation Banner)
// ============================================================================
function isImpersonatingMode() {
  return localStorage.getItem("isImpersonating") === "true" || Boolean(localStorage.getItem("impersonatedUserId"));
}

async function exitImpersonationAndReturnAdmin() {
  try {
    const backupRaw = localStorage.getItem("adminBackupSession");
    if (backupRaw) {
      const backup = JSON.parse(backupRaw);
      if (backup && typeof backup === "object") {
        if (backup.inspectorName) localStorage.setItem("inspectorName", backup.inspectorName);
        if (backup.username) localStorage.setItem("username", backup.username);
        if (backup.userRole) localStorage.setItem("userRole", backup.userRole);
        if (backup.isApproved !== undefined) localStorage.setItem("isApproved", String(backup.isApproved));
        if (backup.assignedRooms !== undefined) {
          localStorage.setItem("assignedRooms", typeof backup.assignedRooms === "string" ? backup.assignedRooms : JSON.stringify(backup.assignedRooms));
        }
        if (backup.userPermissions !== undefined) {
          localStorage.setItem("userPermissions", typeof backup.userPermissions === "string" ? backup.userPermissions : JSON.stringify(backup.userPermissions));
        }
        if (backup.allowedServices !== undefined) {
          localStorage.setItem("allowedServices", typeof backup.allowedServices === "string" ? backup.allowedServices : JSON.stringify(backup.allowedServices));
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
        localStorage.setItem("inspectorName", adminProfile.name || "ผู้ดูแลระบบ");
        localStorage.setItem("userRole", adminProfile.role || "admin");
        localStorage.setItem("isApproved", "true");
        localStorage.setItem("assignedRooms", JSON.stringify(Array.isArray(adminProfile.assignedRooms) ? adminProfile.assignedRooms : []));
        localStorage.setItem("userPermissions", JSON.stringify(adminProfile.permissions || {}));
        if (Array.isArray(adminProfile.allowedServices)) {
          localStorage.setItem("allowedServices", JSON.stringify(adminProfile.allowedServices));
        } else {
          localStorage.removeItem("allowedServices");
        }
      }
    } catch (_) {}
  } else {
    localStorage.setItem("userRole", "admin");
    localStorage.setItem("isApproved", "true");
  }

  localStorage.setItem("isInspectorLoggedIn", "true");
  localStorage.removeItem("isImpersonating");
  localStorage.removeItem("impersonatedUserId");
  localStorage.removeItem("adminBackupSession");

  window.location.href = "admin.html";
}

function ensureImpersonationBanner() {
  const existingBanner = document.getElementById("impersonationBanner") || document.querySelector(".impersonation-banner");
  if (!isImpersonatingMode()) {
    document.body.classList.remove("is-impersonating");
    if (existingBanner) existingBanner.remove();
    return;
  }

  document.body.classList.add("is-impersonating");
  const targetName = localStorage.getItem("inspectorName") || "ผู้ใช้งาน";

  if (existingBanner) {
    const nameEl = existingBanner.querySelector(".impersonation-target-name");
    if (nameEl) nameEl.textContent = targetName;
    return;
  }

  const banner = document.createElement("div");
  banner.id = "impersonationBanner";
  banner.className = "impersonation-banner no-print";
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

  const exitBtn = document.getElementById("bannerExitImpersonateBtn");
  if (exitBtn) {
    exitBtn.onmouseover = () => {
      exitBtn.style.transform = "translateY(-1px)";
      exitBtn.style.boxShadow = "0 4px 10px rgba(0, 0, 0, 0.25)";
    };
    exitBtn.onmouseout = () => {
      exitBtn.style.transform = "translateY(0)";
      exitBtn.style.boxShadow = "0 2px 6px rgba(0, 0, 0, 0.18)";
    };
    exitBtn.onclick = () => {
      if (window.PermGuard && typeof window.PermGuard.exitImpersonation === "function") {
        window.PermGuard.exitImpersonation();
      } else {
        exitImpersonationAndReturnAdmin();
      }
    };
  }
}

// ============================================================================
// 2. เชื่อมต่อธีม มืด/สว่าง สีหลัก และโปรไฟล์ร่วมกับ settings_modal.js
// ============================================================================
function ensureUnifiedThemeStyles() {
  if (document.getElementById("assetUnifiedThemeOverride")) return;
  const style = document.createElement("style");
  style.id = "assetUnifiedThemeOverride";
  style.textContent = `
    :root,
    html.light-mode,
    body.light-mode {
      --page-bg: #eef2f5;
      --nav-bg: rgba(255, 255, 255, 0.94);
      --card-bg: #ffffff;
      --sub-card-bg: #f8fafc;
      --header-card-bg: linear-gradient(135deg, #ffffff 0%, #e6fffa 100%);
      --modal-bg: #ffffff;
      --modal-header-bg: #f1f5f9;
      --input-bg: #ffffff;
      --border-color: #cbd5e1;
      --text-main: #1e293b;
      --text-heading: #0f172a;
      --text-muted: #475569;
      color-scheme: light;
    }

    html.dark-mode,
    body.dark-mode {
      --page-bg: radial-gradient(circle at top, #162238 0%, #0d1117 65%);
      --nav-bg: rgba(13, 17, 23, 0.9);
      --card-bg: #161b22;
      --sub-card-bg: rgba(255, 255, 255, 0.03);
      --header-card-bg: linear-gradient(135deg, #1a2942 0%, #162133 100%);
      --modal-bg: #161b22;
      --modal-header-bg: #1f2733;
      --input-bg: #0d1117;
      --border-color: rgba(255, 255, 255, 0.12);
      --text-main: #e2e8f0;
      --text-heading: #ffffff;
      --text-muted: #94a3b8;
      color-scheme: dark;
    }

    body.light-mode,
    body.dark-mode {
      background: var(--page-bg) !important;
      color: var(--text-main) !important;
      transition: background 0.25s ease, color 0.25s ease;
    }

    body.light-mode .top-navbar {
      background: var(--nav-bg) !important;
      border-bottom-color: var(--border-color) !important;
    }

    body.light-mode .header-card {
      background: var(--header-card-bg) !important;
    }

    body.light-mode .role-status-banner,
    body.light-mode .notes-card,
    body.light-mode .day-schedule-card {
      background: var(--card-bg) !important;
      color: var(--text-main) !important;
    }

    body.light-mode .slot-item-card {
      background: var(--sub-card-bg) !important;
    }

    body.light-mode .btn-outline,
    body.light-mode .shared-settings-btn {
      background: #f1f5f9 !important;
      color: #1e293b !important;
      border-color: #cbd5e1 !important;
    }

    body.light-mode .year-selector-box {
      background: #f1f5f9 !important;
      color: #1e293b !important;
      border-color: #cbd5e1 !important;
    }

    body.light-mode .year-selector-box select {
      background: #ffffff !important;
      color: #0284c7 !important;
      border-color: #94a3b8 !important;
    }

    body.light-mode .form-control {
      background: #ffffff !important;
      color: #0f172a !important;
      border-color: #cbd5e1 !important;
    }

    @media print {
      body.light-mode,
      body.dark-mode {
        background: #ffffff !important;
        color: #000000 !important;
      }
    }
  `;
  document.head.appendChild(style);
}

function setUnifiedTheme(themeMode) {
  const isDark = themeMode !== "light";
  const htmlEl = document.documentElement;
  const bodyEl = document.body;

  htmlEl.classList.toggle("dark-mode", isDark);
  htmlEl.classList.toggle("light-mode", !isDark);
  htmlEl.setAttribute("data-theme", isDark ? "dark" : "light");

  bodyEl.classList.toggle("dark-mode", isDark);
  bodyEl.classList.toggle("light-mode", !isDark);
  bodyEl.setAttribute("data-theme", isDark ? "dark" : "light");

  localStorage.setItem("appTheme", isDark ? "dark" : "light");
  localStorage.setItem("theme", isDark ? "dark" : "light");

  const navThemeBtn = document.getElementById("themeToggleBtn");
  if (navThemeBtn) {
    navThemeBtn.removeAttribute("onclick");
    navThemeBtn.innerHTML = isDark
      ? '<i class="fa-solid fa-sun"></i>'
      : '<i class="fa-solid fa-moon"></i>';
  }

  const modalThemeBtn = document.getElementById("modalThemeToggleBtn");
  if (modalThemeBtn) {
    modalThemeBtn.removeAttribute("onclick");
    modalThemeBtn.textContent = isDark ? "สลับเป็นธีมสว่าง" : "สลับเป็นธีมมืด";
  }
}

function syncAppearanceBetweenNavAndModal() {
  const savedTheme = localStorage.getItem("appTheme") || localStorage.getItem("theme") || "dark";
  setUnifiedTheme(savedTheme);

  const savedColor = localStorage.getItem("appPrimaryColor") || localStorage.getItem("primaryColor");
  if (savedColor) {
    document.documentElement.style.setProperty("--primary-color", savedColor);
    const picker = document.getElementById("primaryColorPicker");
    if (picker) picker.value = savedColor;
  }
}

function initSettingsModalBridge() {
  ensureUnifiedThemeStyles();
  syncAppearanceBetweenNavAndModal();

  const settingsModalEl = document.getElementById("settingsModal");
  if (settingsModalEl) {
    const settingsObserver = new MutationObserver(() => {
      if (isImpersonatingMode() && (settingsModalEl.classList.contains("active") || (settingsModalEl.style.display && settingsModalEl.style.display !== "none"))) {
        settingsModalEl.classList.remove("active");
        settingsModalEl.style.display = "none";
      }
    });
    settingsObserver.observe(settingsModalEl, { attributes: true, attributeFilter: ["style", "class"] });
  }

  if (window.__assetThemeDelegated !== true) {
    window.__assetThemeDelegated = true;
    document.addEventListener(
      "click",
      (e) => {
        const trigger = e.target.closest("#themeToggleBtn, #modalThemeToggleBtn");
        if (!trigger) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const isCurrentlyDark = document.body.classList.contains("dark-mode");
        setUnifiedTheme(isCurrentlyDark ? "light" : "dark");
      },
      true
    );
  }

  const bodyObserver = new MutationObserver(() => {
    const isDark = document.body.classList.contains("dark-mode");
    document.documentElement.classList.toggle("dark-mode", isDark);
    document.documentElement.classList.toggle("light-mode", !isDark);

    const navThemeBtn = document.getElementById("themeToggleBtn");
    const modalThemeBtn = document.getElementById("modalThemeToggleBtn");
    if (navThemeBtn) {
      navThemeBtn.innerHTML = isDark
        ? '<i class="fa-solid fa-sun"></i>'
        : '<i class="fa-solid fa-moon"></i>';
    }
    if (modalThemeBtn) {
      modalThemeBtn.textContent = isDark ? "สลับเป็นธีมสว่าง" : "สลับเป็นธีมมืด";
    }
  });
  bodyObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });

  window.addEventListener("storage", (e) => {
    if (["appTheme", "theme", "appPrimaryColor", "primaryColor"].includes(e.key)) {
      syncAppearanceBetweenNavAndModal();
    }
    if (["inspectorName", "userRole", "isApproved", "assignedRooms", "isImpersonating", "userPermissions"].includes(e.key)) {
      ensureImpersonationBanner();
      evaluateUserPermissions();
    }
  });

  window.addEventListener("appProfileUpdated", (e) => {
    const newName = e.detail?.name || localStorage.getItem("inspectorName") || "";
    if (newName && currentUserProfile) {
      currentUserProfile.name = newName;
    }
    const signerInput = document.getElementById("printSignerNameInput");
    if (signerInput && newName) {
      signerInput.value = newName;
      renderPrintSheets();
    }
    evaluateUserPermissions();
  });
}

// ============================================================================
// 3. Helper Functions & ตรวจสอบตัวตน / สิทธิ์ (รองรับ Impersonation & Preview)
// ============================================================================
function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function generateId(prefix = "id") {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function getSlotKey(yearStr, slotId) {
  return `${yearStr}_${slotId}`;
}

function formatIsoToThaiDate(isoStr) {
  if (!isoStr || !isoStr.includes("-")) return "";
  const [y, m, d] = isoStr.split("-").map(Number);
  if (!y || !m || !d) return "";
  return `${d} ${THAI_MONTHS[m - 1]} ${y + 543}`;
}

function formatIsoToShortSlashDate(isoStr) {
  if (!isoStr || !isoStr.includes("-")) {
    const now = new Date();
    return `${String(now.getDate()).padStart(2, "0")}/${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear() + 543}`;
  }
  const [y, m, d] = isoStr.split("-").map(Number);
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y + 543}`;
}

function canViewInspection() {
  return Boolean(isAdminUser || effectivePermissions.canViewAssetInspection);
}

function canInspectItems() {
  if (isImpersonatingMode()) return false;
  return Boolean(isAdminUser || (isApprovedActiveUser && effectivePermissions.canInspectAssets));
}

function canManageSchedule() {
  if (isImpersonatingMode()) return false;
  return Boolean(isAdminUser || (isApprovedActiveUser && effectivePermissions.canManageAssetSchedule));
}

function canManageInspectors() {
  if (isImpersonatingMode()) return false;
  return Boolean(isAdminUser || (isApprovedActiveUser && effectivePermissions.canManageAssetInspectors));
}

function getEffectiveUserIdentity() {
  const isImp = isImpersonatingMode();
  const impUid = localStorage.getItem("impersonatedUserId") || "";
  const impName = localStorage.getItem("inspectorName") || "";
  const impRole = localStorage.getItem("userRole") || "inspector";
  const hasStoredLogin = localStorage.getItem("isInspectorLoggedIn") === "true";

  if (isImp) {
    let parsedPerms = null;
    try {
      parsedPerms = JSON.parse(localStorage.getItem("userPermissions") || "null");
    } catch (_) {}

    return {
      isImpersonating: true,
      hasSession: true,
      uid: impUid,
      email: "",
      name: impName || "ผู้ใช้งาน (จำลองมุมมอง)",
      role: impRole,
      cachedPermissions: parsedPerms
    };
  }

  let cachedPerms = currentUserProfile?.permissions || null;
  if (!cachedPerms) {
    try {
      cachedPerms = JSON.parse(localStorage.getItem("userPermissions") || "null");
    } catch (_) {}
  }

  return {
    isImpersonating: false,
    hasSession: Boolean(currentUser || hasStoredLogin),
    uid: currentUser?.uid || "",
    email: (currentUser?.email || "").trim().toLowerCase(),
    name:
      currentUserProfile?.name ||
      currentUserProfile?.displayName ||
      localStorage.getItem("inspectorName") ||
      currentUser?.displayName ||
      currentUser?.email ||
      "",
    role: currentUserProfile?.role || localStorage.getItem("userRole") || "",
    cachedPermissions: cachedPerms
  };
}

function getCombinedAuthorizedInspectors() {
  const map = new Map();

  teachersRoster.forEach((t) => {
    const key = t.uid || t.email || t.name;
    if (key) {
      map.set(key, { uid: t.uid || "", email: t.email || "", name: t.name });
    }
  });

  systemTeachers.forEach((u) => {
    if (u.role === "admin") return;
    const perms = u.permissions || {};
    if (perms.canInspectAssets === true || perms.canManageAssetSchedule === true) {
      const key = u.uid || u.email || u.name;
      if (key && !map.has(key)) {
        map.set(key, { uid: u.uid, email: u.email, name: u.name });
      }
    }
  });

  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, "th"));
}

// ============================================================================
// 4. ค้นหา serviceId ของระบบตรวจนับครุภัณฑ์จากคอลเลกชัน services
// ============================================================================
async function detectAssetInspectionServiceId() {
  try {
    const snap = await getDocs(collection(db, "services"));
    const keywords = ["asset_inspection", "ตรวจนับครุภัณฑ์", "ตรวจนับ"];
    snap.forEach((docSnap) => {
      const svc = docSnap.data();
      const searchStr = `${docSnap.id} ${svc.serviceKey || ""} ${svc.title || ""} ${svc.url || ""}`.toLowerCase();
      if (keywords.some((kw) => searchStr.includes(kw.toLowerCase()))) {
        assetInspectionServiceId = docSnap.id;
      }
    });
  } catch (err) {
    console.warn("ไม่สามารถอ่าน services:", err);
  }
}

// ============================================================================
// 5. ดึงภาคเรียนปัจจุบันและปีการศึกษาปัจจุบันจาก settings/global_config
// ============================================================================
function applySemesterToUI(semVal) {
  centralCurrentSemester = String(semVal || "1").trim();
  localStorage.setItem("central_current_semester", centralCurrentSemester);

  const ids = [
    "currentSemesterDisplay",
    "modalCurrentSemesterLabel",
    "assetModalSemesterBadge"
  ];
  ids.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.textContent = centralCurrentSemester;
  });

  const headerSem = document.getElementById("headerSemesterBadgeText");
  if (headerSem) headerSem.textContent = `ภาคเรียนที่ ${centralCurrentSemester}`;
}

async function initGlobalConfigListener() {
  applySemesterToUI(centralCurrentSemester);

  try {
    const globalRef = doc(db, "settings", "global_config");
    const snap = await getDoc(globalRef);
    if (snap.exists()) {
      const data = snap.data();
      const sem = data.term ?? data.currentSemester ?? data.semester;
      const yr = data.year ?? data.currentAcademicYear ?? data.academicYear;

      if (sem !== undefined && sem !== null && String(sem).trim() !== "") {
        applySemesterToUI(sem);
      }
      if (yr !== undefined && yr !== null && String(yr).trim() !== "") {
        centralCurrentAcademicYear = String(yr).trim();
        localStorage.setItem("central_current_academic_year", centralCurrentAcademicYear);
      }
    }

    onSnapshot(globalRef, (liveSnap) => {
      if (!liveSnap.exists()) return;
      const liveData = liveSnap.data();
      const liveSem = liveData.term ?? liveData.currentSemester ?? liveData.semester;
      if (liveSem !== undefined && liveSem !== null && String(liveSem).trim() !== "") {
        applySemesterToUI(liveSem);
      }
    });
  } catch (err) {
    console.warn("ไม่สามารถอ่าน settings/global_config:", err);
  }
}

// ============================================================================
// 6. โหลด & ฟังข้อมูล Meta แบบเรียลไทม์จาก settings/asset_inspection_meta
// ============================================================================
function normalizeTeacherItem(item) {
  if (!item) return null;
  if (typeof item === "string") {
    return { uid: "", email: "", name: item.trim() };
  }
  return {
    uid: item.uid || "",
    email: (item.email || "").trim().toLowerCase(),
    name: (item.name || item.displayName || item.email || "").trim()
  };
}

function applyMetaSnapshotData(data) {
  const defaultYearSet = new Set([currentThaiYear, centralCurrentAcademicYear]);

  if (data) {
    teachersRoster = Array.isArray(data.teachersRoster)
      ? data.teachersRoster.map(normalizeTeacherItem).filter(Boolean)
      : [];

    if (Array.isArray(data.years)) {
      data.years.forEach((y) => {
        if (y) defaultYearSet.add(String(y).trim());
      });
    }

    if (Array.isArray(data.quickRooms)) {
      quickRoomShortcuts = data.quickRooms
        .map((r) => String(r || "").trim())
        .filter((r) => r.length > 0);
    } else {
      quickRoomShortcuts = [...DEFAULT_QUICK_STORAGE_ROOMS];
    }

    if (data.officialNotes && typeof data.officialNotes === "object") {
      currentNotesState = {
        title: data.officialNotes.title || DEFAULT_OFFICIAL_NOTES.title,
        lines:
          Array.isArray(data.officialNotes.lines) && data.officialNotes.lines.length > 0
            ? data.officialNotes.lines
            : DEFAULT_OFFICIAL_NOTES.lines,
        footer: data.officialNotes.footer || ""
      };
    }
  } else {
    quickRoomShortcuts = [...DEFAULT_QUICK_STORAGE_ROOMS];
  }

  availableYears = Array.from(defaultYearSet).sort((a, b) => Number(b) - Number(a));
  if (!availableYears.includes(selectedYear)) {
    selectedYear = availableYears[0] || currentThaiYear;
  }

  renderYearSelectDropdown();
  renderOfficialNotesUI();
  renderQuickDeptAndRoomChips();
  evaluateUserPermissions();
}

async function initAssetInspectionMetaRealtime() {
  const metaRef = doc(db, "settings", "asset_inspection_meta");

  try {
    const metaSnap = await getDoc(metaRef);
    applyMetaSnapshotData(metaSnap.exists() ? metaSnap.data() : null);
  } catch (err) {
    console.warn("ไม่สามารถโหลด settings/asset_inspection_meta:", err);
    applyMetaSnapshotData(null);
  }

  if (unsubscribeMeta) unsubscribeMeta();
  unsubscribeMeta = onSnapshot(
    metaRef,
    (liveSnap) => {
      if (liveSnap.exists()) {
        applyMetaSnapshotData(liveSnap.data());
        renderAuthorizedTeachersModal();
      }
    },
    (err) => console.warn("Meta realtime listener warning:", err)
  );
}

// ============================================================================
// 7. ระบบคำชี้แจงการตรวจนับครุภัณฑ์ประจำปีการศึกษา
// ============================================================================
function renderOfficialNotesUI() {
  const titleEl = document.getElementById("officialNotesTitleDisplay");
  const listEl = document.getElementById("officialNotesDisplayList");
  const footerEl = document.getElementById("officialNotesFooterDisplay");
  const editBtn = document.getElementById("editOfficialNotesBtn");

  if (titleEl) {
    titleEl.textContent = currentNotesState.title || DEFAULT_OFFICIAL_NOTES.title;
  }

  if (listEl) {
    const lines =
      Array.isArray(currentNotesState.lines) && currentNotesState.lines.length > 0
        ? currentNotesState.lines
        : DEFAULT_OFFICIAL_NOTES.lines;
    listEl.innerHTML = lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("");
  }

  if (footerEl) {
    footerEl.textContent = currentNotesState.footer || "";
    footerEl.style.display = currentNotesState.footer ? "block" : "none";
  }

  if (editBtn) {
    editBtn.style.display = canManageSchedule() ? "inline-flex" : "none";
  }
}

function bindOfficialNotesEvents() {
  const editBtn = document.getElementById("editOfficialNotesBtn");
  const viewBox = document.getElementById("officialNotesViewBox");
  const editorBox = document.getElementById("officialNotesEditorBox");
  const titleInput = document.getElementById("notesTitleInput");
  const linesTextarea = document.getElementById("notesLinesTextarea");
  const footerInput = document.getElementById("notesFooterInput");
  const saveBtn = document.getElementById("saveOfficialNotesBtn");
  const cancelBtn = document.getElementById("cancelEditNotesBtn");
  const resetBtn = document.getElementById("resetDefaultNotesBtn");

  editBtn?.addEventListener("click", () => {
    if (!canManageSchedule()) return;
    if (titleInput) titleInput.value = currentNotesState.title || DEFAULT_OFFICIAL_NOTES.title;
    if (linesTextarea) linesTextarea.value = (currentNotesState.lines || []).join("\n");
    if (footerInput) footerInput.value = currentNotesState.footer || "";
    if (viewBox) viewBox.style.display = "none";
    if (editorBox) editorBox.style.display = "flex";
    editBtn.style.display = "none";
  });

  cancelBtn?.addEventListener("click", () => {
    if (editorBox) editorBox.style.display = "none";
    if (viewBox) viewBox.style.display = "block";
    renderOfficialNotesUI();
  });

  resetBtn?.addEventListener("click", () => {
    if (titleInput) titleInput.value = DEFAULT_OFFICIAL_NOTES.title;
    if (linesTextarea) linesTextarea.value = DEFAULT_OFFICIAL_NOTES.lines.join("\n");
    if (footerInput) footerInput.value = "";
  });

  saveBtn?.addEventListener("click", async () => {
    if (!canManageSchedule()) return;
    const newTitle = (titleInput?.value || "").trim() || DEFAULT_OFFICIAL_NOTES.title;
    const newLines = (linesTextarea?.value || "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const newFooter = (footerInput?.value || "").trim();

    if (newLines.length === 0) {
      await showAssetPopup({
        title: "ข้อมูลไม่ครบถ้วน",
        message: "กรุณากรอกรายละเอียดคำชี้แจงอย่างน้อย 1 ข้อ",
        type: "warning"
      });
      return;
    }

    saveBtn.disabled = true;
    saveBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> กำลังบันทึก...`;

    try {
      const identity = getEffectiveUserIdentity();
      currentNotesState = { title: newTitle, lines: newLines, footer: newFooter };

      await setDoc(
        doc(db, "settings", "asset_inspection_meta"),
        {
          officialNotes: {
            ...currentNotesState,
            updatedAt: new Date().toISOString(),
            updatedBy: identity.name || identity.email || "user"
          }
        },
        { merge: true }
      );

      if (editorBox) editorBox.style.display = "none";
      if (viewBox) viewBox.style.display = "block";
      renderOfficialNotesUI();
    } catch (err) {
      console.error("บันทึกคำชี้แจงล้มเหลว:", err);
      await showAssetPopup({
        title: "เกิดข้อผิดพลาด",
        message: "เกิดข้อผิดพลาดในการบันทึกคำชี้แจง: " + err.message,
        type: "danger"
      });
    } finally {
      saveBtn.disabled = false;
      saveBtn.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> บันทึกคำชี้แจง`;
    }
  });
}

// ============================================================================
// 8. ดึงรายชื่อเต็มของบุคลากร (users) แบบเรียลไทม์ (ซิงค์กับ settings_modal.js)
// ============================================================================
function startListeningSystemUsersRealtime() {
  if (unsubscribeUsers) unsubscribeUsers();

  unsubscribeUsers = onSnapshot(
    collection(db, "users"),
    (usersSnap) => {
      const list = [];
      usersSnap.forEach((docSnap) => {
        const u = docSnap.data();
        if (u.isSuspended === true) return;
        if (u.role !== "admin" && u.isApproved !== true) return;

        const fullName = (
          u.name ||
          u.displayName ||
          `${u.firstName || ""} ${u.lastName || ""}`.trim() ||
          u.email ||
          docSnap.id
        ).trim();

        list.push({
          docId: docSnap.id,
          uid: u.uid || docSnap.id,
          email: (u.email || "").trim().toLowerCase(),
          name: fullName,
          role: u.role || "inspector",
          isApproved: u.isApproved === true,
          isSuspended: u.isSuspended === true,
          permissions: u.permissions || {},
          allowedServices: Array.isArray(u.allowedServices) ? u.allowedServices : null
        });
      });

      systemTeachers = list.sort((a, b) => a.name.localeCompare(b.name, "th"));

      const identity = getEffectiveUserIdentity();
      const targetUid = identity.isImpersonating && identity.uid ? identity.uid : currentUser?.uid || "";
      const targetEmail = (currentUser?.email || "").trim().toLowerCase();

      if (targetUid || targetEmail) {
        const previousName = currentUserProfile?.name || "";
        const found = systemTeachers.find(
          (t) =>
            (targetUid && (t.docId === targetUid || t.uid === targetUid)) ||
            (!identity.isImpersonating && targetEmail && t.email === targetEmail)
        );
        if (found) {
          currentUserProfile = found;
          if (!identity.isImpersonating && found.name) {
            localStorage.setItem("inspectorName", found.name);
            localStorage.setItem("isInspectorLoggedIn", "true");
          }

          const signerInput = document.getElementById("printSignerNameInput");
          if (signerInput && (!signerInput.value || signerInput.value === previousName)) {
            signerInput.value = found.name;
            renderPrintSheets();
          }
        }
      }

      evaluateUserPermissions();
      renderAuthorizedTeachersModal();
    },
    (err) => {
      console.error("ไม่สามารถโหลดรายชื่อจาก users:", err);
    }
  );
}

function evaluateUserPermissions() {
  const identity = getEffectiveUserIdentity();
  const userStatusText = document.getElementById("userStatusText");
  const loginTriggerBtn = document.getElementById("loginTriggerBtn");

  if (!identity.hasSession) {
    isAdminUser = false;
    isApprovedActiveUser = false;
    isRosterInspector = false;
    effectivePermissions = { ...DEFAULT_ASSET_PERMISSIONS };
    if (userStatusText) userStatusText.textContent = "เข้าสู่ระบบ";
    if (loginTriggerBtn) {
      loginTriggerBtn.href = "login.html";
      loginTriggerBtn.onclick = null;
    }
  } else {
    if (userStatusText) userStatusText.textContent = identity.name || "บัญชีผู้ใช้";
    if (loginTriggerBtn) {
      if (identity.isImpersonating) {
        loginTriggerBtn.href = "javascript:void(0)";
        loginTriggerBtn.onclick = (e) => {
          e.preventDefault();
          showAssetPopup({
            title: "โหมดดูอย่างเดียว",
            message: `กำลังดูหน้าจอในฐานะ: ${identity.name || "ผู้ใช้งาน"}\nไม่สามารถสลับบัญชีหรือแก้ไขข้อมูลได้ในโหมดนี้`,
            type: "lock"
          });
        };
      } else {
        loginTriggerBtn.href = "../index.html";
        loginTriggerBtn.onclick = null;
      }
    }

    isAdminUser = identity.role === "admin";
    isApprovedActiveUser =
      isAdminUser ||
      localStorage.getItem("isApproved") === "true" ||
      (currentUserProfile?.isApproved === true && currentUserProfile?.isSuspended !== true);

    const combinedInspectors = getCombinedAuthorizedInspectors();
    isRosterInspector = combinedInspectors.some((t) => {
      const tUid = (t.uid || "").trim();
      const tEmail = (t.email || "").trim().toLowerCase();
      const tName = (t.name || "").trim();
      return (
        (identity.uid && tUid === identity.uid) ||
        (identity.email && tEmail === identity.email) ||
        (identity.name && tName === identity.name)
      );
    });

    if (isAdminUser) {
      effectivePermissions = {
        canViewAssetInspection: true,
        canInspectAssets: true,
        canManageAssetSchedule: true,
        canManageAssetInspectors: true
      };
    } else {
      const savedPerms = currentUserProfile?.permissions || identity.cachedPermissions || {};
      effectivePermissions = {
        canViewAssetInspection:
          typeof savedPerms.canViewAssetInspection === "boolean"
            ? savedPerms.canViewAssetInspection
            : DEFAULT_ASSET_PERMISSIONS.canViewAssetInspection,
        canInspectAssets:
          (typeof savedPerms.canInspectAssets === "boolean"
            ? savedPerms.canInspectAssets
            : DEFAULT_ASSET_PERMISSIONS.canInspectAssets) || isRosterInspector,
        canManageAssetSchedule:
          (typeof savedPerms.canManageAssetSchedule === "boolean"
            ? savedPerms.canManageAssetSchedule
            : DEFAULT_ASSET_PERMISSIONS.canManageAssetSchedule) || isRosterInspector,
        canManageAssetInspectors:
          typeof savedPerms.canManageAssetInspectors === "boolean"
            ? savedPerms.canManageAssetInspectors
            : DEFAULT_ASSET_PERMISSIONS.canManageAssetInspectors
      };
    }
  }

  updatePermissionUI();
}

function updatePermissionUI() {
  const canView = canViewInspection();
  const canSchedule = canManageSchedule();
  const canCount = canInspectItems();
  const canInspectors = canManageInspectors();
  const isImp = isImpersonatingMode();

  const settingsBtn = document.getElementById("settingsBtn");
  if (settingsBtn) {
    settingsBtn.title = isImp
      ? "โหมดดูอย่างเดียว (ไม่สามารถเปิดตั้งค่าบัญชีของผู้อื่นได้)"
      : "ตั้งค่าระบบ";
  }

  const editDateBtn = document.getElementById("openEditDateRoomModalBtn");
  const addYearBtn = document.getElementById("addAcademicYearBtn");
  const clearPageBtn = document.getElementById("toolbarClearPageBtn");
  const manageTeachersBtn = document.getElementById("openAddTeacherModalBtn");
  const printAllBtn = document.getElementById("printAllYearBtn");
  const exportCsvBtn = document.getElementById("exportExcelBtn");

  if (editDateBtn) editDateBtn.style.display = canSchedule ? "inline-flex" : "none";
  if (addYearBtn) addYearBtn.style.display = canSchedule ? "inline-flex" : "none";
  if (clearPageBtn) clearPageBtn.style.display = isAdminUser && !isImp ? "inline-flex" : "none";
  if (manageTeachersBtn) manageTeachersBtn.style.display = canInspectors ? "inline-flex" : "none";
  if (printAllBtn) printAllBtn.style.display = canView ? "inline-flex" : "none";
  if (exportCsvBtn) exportCsvBtn.style.display = canView ? "inline-flex" : "none";

  const statusEl = document.getElementById("permissionStatusText");
  const badgesEl = document.getElementById("authorizedTeachersBadges");
  const identity = getEffectiveUserIdentity();

  if (statusEl) {
    if (isImp) {
      statusEl.innerHTML = `<i class="fa-solid fa-eye" style="color: #c084fc;"></i> กำลังจำลองมุมมองของ <strong>${escapeHtml(identity.name)}</strong> — โหมดดูอย่างเดียว (ปิดการเพิ่ม/แก้ไขข้อมูลทั้งหมด)`;
    } else if (isAdminUser) {
      statusEl.innerHTML = `<i class="fa-solid fa-crown" style="color: #f6e05e;"></i> ผู้ดูแลระบบ (<strong>${escapeHtml(identity.name)}</strong>) — สามารถจัดการสิทธิ์และบันทึกการตรวจนับครุภัณฑ์ได้ทั้งหมด`;
    } else if (identity.hasSession && !isApprovedActiveUser) {
      statusEl.innerHTML = `<i class="fa-solid fa-clock" style="color: #fbd38d;"></i> บัญชีของ <strong>${escapeHtml(identity.name)}</strong> อยู่ระหว่างรออนุมัติจากผู้ดูแลระบบ`;
    } else if (!canView) {
      statusEl.innerHTML = `<i class="fa-solid fa-lock" style="color: #fc8181;"></i> บัญชีของ <strong>${escapeHtml(identity.name)}</strong> ไม่ได้รับสิทธิ์เข้าดูข้อมูลตรวจนับครุภัณฑ์`;
    } else if (canCount || canSchedule || canInspectors) {
      const grantedTags = [];
      if (canSchedule) grantedTags.push("จัดการวันที่/ห้อง");
      if (canCount) grantedTags.push("บันทึกนับครุภัณฑ์");
      if (canInspectors) grantedTags.push("จัดการครูผู้รับผิดชอบ");
      statusEl.innerHTML = `<i class="fa-solid fa-user-check" style="color: #68d391;"></i> <strong>${escapeHtml(identity.name)}</strong> — สิทธิ์ที่ได้รับ: <span style="color: #2dd4bf;">${grantedTags.join(" • ")}</span>`;
    } else if (identity.hasSession) {
      statusEl.innerHTML = `<i class="fa-solid fa-eye" style="color: #63b3ed;"></i> ผู้ใช้งานทั่วไป (<strong>${escapeHtml(identity.name)}</strong>) — โหมดดูข้อมูล ส่งออก CSV และพิมพ์เอกสาร`;
    } else {
      statusEl.innerHTML = `<i class="fa-solid fa-eye" style="color: #94a3b8;"></i> โหมดผู้เยี่ยมชม — สามารถดูรายการและพิมพ์เอกสารได้ (เข้าสู่ระบบเพื่อบันทึกข้อมูล)`;
    }
  }

  if (badgesEl) {
    const combinedList = getCombinedAuthorizedInspectors();
    if (combinedList.length === 0) {
      badgesEl.innerHTML = `<span style="font-size: 0.78rem; color: var(--text-muted);">ยังไม่ได้กำหนดรายชื่อครูผู้รับผิดชอบ</span>`;
    } else {
      const label = `<span style="font-size: 0.78rem; color: var(--text-muted); margin-right: 4px;">ผู้รับผิดชอบตรวจครุภัณฑ์:</span>`;
      const chips = combinedList
        .map(
          (t) =>
            `<span style="background: rgba(20,184,166,0.16); color: #2dd4bf; border: 1px solid rgba(20,184,166,0.38); padding: 2px 10px; border-radius: 999px; font-size: 0.76rem;"><i class="fa-solid fa-user-tie"></i> ${escapeHtml(t.name)}</span>`
        )
        .join("");
      badgesEl.innerHTML = label + chips;
    }
  }

  renderOfficialNotesUI();
  renderScheduleDaysList();
}

// ============================================================================
// 9. โหลดและบันทึกข้อมูลตารางตรวจนับ (settings/asset_inspection_year_{year})
//    และรายการครุภัณฑ์รายห้อง (asset_inspection_items/{year}_{slotId})
// ============================================================================
function renderYearSelectDropdown() {
  const selectEl = document.getElementById("academicYearSelect");
  if (!selectEl) return;

  selectEl.innerHTML = availableYears
    .map(
      (yr) =>
        `<option value="${escapeHtml(yr)}" ${yr === selectedYear ? "selected" : ""}>${escapeHtml(yr)}</option>`
    )
    .join("");

  const modalYear = document.getElementById("modalCurrentYearLabel");
  const assetYear = document.getElementById("assetModalYearBadge");
  if (modalYear) modalYear.textContent = selectedYear;
  if (assetYear) assetYear.textContent = selectedYear;
}

async function loadSlotItemsFromFirestore(yearStr, slot) {
  const slotKey = getSlotKey(yearStr, slot.id);
  if (Array.isArray(slotItemsCache[slotKey])) {
    return slotItemsCache[slotKey];
  }

  try {
    const itemSnap = await getDoc(doc(db, "asset_inspection_items", slotKey));
    if (itemSnap.exists() && Array.isArray(itemSnap.data().items)) {
      slotItemsCache[slotKey] = itemSnap.data().items;
      return slotItemsCache[slotKey];
    }
  } catch (err) {
    console.warn(`ไม่สามารถโหลด asset_inspection_items/${slotKey}:`, err);
  }

  slotItemsCache[slotKey] = Array.isArray(slot.items) ? slot.items : [];
  return slotItemsCache[slotKey];
}

async function loadYearInspectionData(yearStr) {
  selectedYear = String(yearStr);
  renderYearSelectDropdown();

  const container = document.getElementById("scheduleDaysListContainer");
  if (container) {
    container.innerHTML = `<div style="text-align: center; padding: 30px; color: var(--text-muted);"><i class="fa-solid fa-spinner fa-spin"></i> กำลังโหลดข้อมูลตรวจนับครุภัณฑ์ ปีการศึกษา ${escapeHtml(selectedYear)}...</div>`;
  }

  try {
    const yearDocRef = doc(db, "settings", `asset_inspection_year_${selectedYear}`);
    const snap = await getDoc(yearDocRef);
    if (snap.exists()) {
      const data = snap.data();
      yearInspectionData = {
        days: Array.isArray(data.days) ? data.days : []
      };
    } else {
      yearInspectionData = { days: [] };
    }
  } catch (err) {
    console.error("โหลดข้อมูลปีการศึกษาล้มเหลว:", err);
    yearInspectionData = { days: [] };
  }

  renderScheduleDaysList();
  renderExistingDaysEditorList();
}

async function saveYearScheduleDocument() {
  if (isImpersonatingMode()) return;
  const identity = getEffectiveUserIdentity();
  const yearDocRef = doc(db, "settings", `asset_inspection_year_${selectedYear}`);

  const sanitizedDays = (yearInspectionData.days || []).map((day) => ({
    id: day.id,
    dateText: day.dateText || "",
    isoDate: day.isoDate || "",
    slots: (day.slots || []).map((slot) => {
      const slotKey = getSlotKey(selectedYear, slot.id);
      const cachedItems = slotItemsCache[slotKey] || slot.items || [];
      const itemCount = cachedItems.length;
      const totalQty = cachedItems.reduce((s, it) => s + (Number(it.total) || 0), 0);
      const usableQty = cachedItems.reduce((s, it) => s + (Number(it.usable) || 0), 0);
      const damagedQty = cachedItems.reduce((s, it) => s + (Number(it.damaged) || 0), 0);

      return {
        id: slot.id,
        department: slot.department || "",
        room: slot.room || "",
        itemCount: itemCount > 0 ? itemCount : Number(slot.itemCount) || 0,
        totalQty: itemCount > 0 ? totalQty : Number(slot.totalQty) || 0,
        usableQty: itemCount > 0 ? usableQty : Number(slot.usableQty) || 0,
        damagedQty: itemCount > 0 ? damagedQty : Number(slot.damagedQty) || 0,
        extraRemark: slot.extraRemark || "",
        suggestion: slot.suggestion || "",
        signerName: slot.signerName || "",
        signerRole: slot.signerRole || "ครูผู้รับผิดชอบตรวจครุภัณฑ์",
        signDate: slot.signDate || "",
        updatedAt: slot.updatedAt || "",
        updatedBy: slot.updatedBy || ""
      };
    })
  }));

  await setDoc(yearDocRef, {
    academicYear: selectedYear,
    semester: centralCurrentSemester,
    days: sanitizedDays,
    updatedAt: new Date().toISOString(),
    updatedBy: identity.name || identity.email || "user"
  });
}

async function saveSlotItemsDocument(day, slot, items) {
  if (isImpersonatingMode()) return;
  const identity = getEffectiveUserIdentity();
  const slotKey = getSlotKey(selectedYear, slot.id);
  slotItemsCache[slotKey] = items;

  const nowIso = new Date().toISOString();
  const updaterName = identity.name || identity.email || "user";

  slot.itemCount = items.length;
  slot.totalQty = items.reduce((s, it) => s + (Number(it.total) || 0), 0);
  slot.usableQty = items.reduce((s, it) => s + (Number(it.usable) || 0), 0);
  slot.damagedQty = items.reduce((s, it) => s + (Number(it.damaged) || 0), 0);
  slot.updatedAt = nowIso;
  slot.updatedBy = updaterName;

  await setDoc(doc(db, "asset_inspection_items", slotKey), {
    academicYear: selectedYear,
    semester: centralCurrentSemester,
    dayId: day.id,
    dateText: day.dateText || "",
    slotId: slot.id,
    department: slot.department || "",
    room: slot.room || "",
    items,
    updatedAt: nowIso,
    updatedBy: updaterName
  });

  await saveYearScheduleDocument();
}

// ============================================================================
// 10. แสดงรายการการ์ดตรวจนับครุภัณฑ์แยกตามวันที่ & แผนก/ห้องเก็บของ
// ============================================================================
function renderScheduleDaysList() {
  const container = document.getElementById("scheduleDaysListContainer");
  if (!container) return;

  if (!canViewInspection()) {
    container.innerHTML = `
      <div style="background: var(--card-bg); border: 1px solid rgba(229, 62, 62, 0.45); border-radius: 16px; padding: 36px 20px; text-align: center; color: #feb2b2;">
        <i class="fa-solid fa-lock" style="font-size: 2.2rem; color: #fc8181; margin-bottom: 10px;"></i>
        <div style="font-size: 1rem; font-weight: 600; color: var(--text-heading);">คุณไม่ได้รับสิทธิ์เข้าดูข้อมูลในระบบตรวจนับครุภัณฑ์</div>
        <div style="font-size: 0.85rem; margin-top: 4px; color: var(--text-muted);">กรุณาติดต่อผู้ดูแลระบบเพื่อเปิดสิทธิ์ "ดูข้อมูลและพิมพ์แบบตรวจนับครุภัณฑ์"</div>
      </div>
    `;
    return;
  }

  const canSchedule = canManageSchedule();
  const canCount = canInspectItems();
  const days = yearInspectionData.days || [];

  if (days.length === 0) {
    container.innerHTML = `
      <div style="background: var(--card-bg); border: 1px dashed var(--border-color); border-radius: 16px; padding: 40px 20px; text-align: center; color: var(--text-muted);">
        <i class="fa-solid fa-folder-open" style="font-size: 2.3rem; color: #38bdf8; margin-bottom: 10px;"></i>
        <div style="font-size: 1.02rem; font-weight: 600; color: var(--text-heading);">ยังไม่มีรายการวันที่ตรวจนับครุภัณฑ์ในปีการศึกษา ${escapeHtml(selectedYear)}</div>
        <div style="font-size: 0.86rem; margin-top: 4px;">
          ${canSchedule ? 'กดปุ่ม <strong>"เพิ่มวันที่ / ห้องตรวจนับ"</strong> ด้านบนเพื่อเริ่มต้นกำหนดวันตรวจและนับครุภัณฑ์' : "กรุณารอครูผู้รับผิดชอบตรวจครุภัณฑ์เพิ่มกำหนดการตรวจนับ"}
        </div>
      </div>
    `;
    return;
  }

  container.innerHTML = days
    .map((day, dIdx) => {
      const slots = Array.isArray(day.slots) ? day.slots : [];
      const slotsHtml = slots
        .map((slot) => {
          const slotKey = getSlotKey(selectedYear, slot.id);
          const cached = slotItemsCache[slotKey];
          const itemCount = Array.isArray(cached) ? cached.length : Number(slot.itemCount) || 0;
          const totalQty = Array.isArray(cached)
            ? cached.reduce((s, it) => s + (Number(it.total) || 0), 0)
            : Number(slot.totalQty) || 0;
          const usableQty = Array.isArray(cached)
            ? cached.reduce((s, it) => s + (Number(it.usable) || 0), 0)
            : Number(slot.usableQty) || 0;
          const damagedQty = Array.isArray(cached)
            ? cached.reduce((s, it) => s + (Number(it.damaged) || 0), 0)
            : Number(slot.damagedQty) || 0;

          const statusBadge =
            itemCount > 0
              ? `<span style="background: rgba(16, 185, 129, 0.16); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.38); padding: 2px 9px; border-radius: 999px; font-size: 0.73rem; font-weight: 600;"><i class="fa-solid fa-check-circle"></i> นับแล้ว ${itemCount} รายการ</span>`
              : `<span style="background: rgba(245, 158, 11, 0.14); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.35); padding: 2px 9px; border-radius: 999px; font-size: 0.73rem; font-weight: 600;"><i class="fa-regular fa-clock"></i> รอนับครุภัณฑ์</span>`;

          return `
            <div class="slot-item-card">
              <div>
                <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 6px; margin-bottom: 6px;">
                  <div style="font-weight: 600; font-size: 0.96rem; color: var(--text-heading);">
                    <i class="fa-solid fa-building-user" style="color: #2dd4bf;"></i> ${escapeHtml(slot.department || "ไม่ระบุแผนก")}
                  </div>
                  ${statusBadge}
                </div>
                <div style="font-size: 0.83rem; color: var(--text-muted); margin-bottom: 10px;">
                  <i class="fa-solid fa-warehouse" style="color: #38bdf8;"></i> ห้อง / สถานที่: <strong style="color: var(--text-main);">${escapeHtml(slot.room || "-")}</strong>
                </div>
                <div style="display: flex; gap: 10px; flex-wrap: wrap; font-size: 0.8rem; background: rgba(0,0,0,0.16); padding: 7px 11px; border-radius: 9px; border: 1px solid var(--border-color);">
                  <span style="color: #38bdf8;">รวม: <strong>${totalQty}</strong></span>
                  <span style="color: var(--text-muted);">|</span>
                  <span style="color: #34d399;">ใช้ได้: <strong>${usableQty}</strong></span>
                  <span style="color: var(--text-muted);">|</span>
                  <span style="color: #fbbf24;">ชำรุด: <strong>${damagedQty}</strong></span>
                </div>
              </div>

              <div style="display: flex; gap: 7px; flex-wrap: wrap; margin-top: 4px;">
                <button type="button" class="btn btn-primary open-slot-count-btn" data-day-id="${escapeHtml(day.id)}" data-slot-id="${escapeHtml(slot.id)}" style="flex: 1; justify-content: center; font-size: 0.81rem; padding: 7px 11px;">
                  <i class="fa-solid fa-clipboard-list"></i> ${canCount ? "เปิดช่องนับของ" : "ดูรายการครุภัณฑ์"}
                </button>
                <button type="button" class="btn btn-outline print-single-slot-btn" data-day-id="${escapeHtml(day.id)}" data-slot-id="${escapeHtml(slot.id)}" style="font-size: 0.81rem; padding: 7px 11px; color: #38bdf8; border-color: rgba(56, 189, 248, 0.38);" title="พิมพ์ใบตรวจนับห้องนี้">
                  <i class="fa-solid fa-print"></i> พิมพ์ A4
                </button>
              </div>
            </div>
          `;
        })
        .join("");

      return `
        <div class="day-schedule-card">
          <div class="day-card-header">
            <div style="display: flex; align-items: center; gap: 9px; flex-wrap: wrap;">
              <span style="background: linear-gradient(135deg, #0284c7, #0369a1); color: #fff; padding: 3px 11px; border-radius: 999px; font-size: 0.77rem; font-weight: 600;">
                วันที่ตรวจนับที่ ${dIdx + 1}
              </span>
              <h2 style="font-size: 1.04rem; color: var(--text-heading);">
                <i class="fa-regular fa-calendar" style="color: #38bdf8;"></i> ${escapeHtml(day.dateText)}
              </h2>
              <span style="font-size: 0.81rem; color: var(--text-muted);">(${slots.length} แผนก/ห้อง)</span>
            </div>

            ${
              canSchedule
                ? `<div style="display: flex; gap: 7px;">
                    <button type="button" class="btn btn-outline edit-day-card-btn" data-day-id="${escapeHtml(day.id)}" style="padding: 5px 11px; font-size: 0.79rem;">
                      <i class="fa-solid fa-pen"></i> แก้ไขวันที่/เพิ่มห้อง
                    </button>
                    <button type="button" class="btn btn-danger delete-day-card-btn" data-day-id="${escapeHtml(day.id)}" style="padding: 5px 11px; font-size: 0.79rem;">
                      <i class="fa-solid fa-trash"></i> ลบ
                    </button>
                  </div>`
                : ""
            }
          </div>
          <div class="day-slots-grid">
            ${slotsHtml || `<div style="color: var(--text-muted); font-size: 0.84rem;">ไม่มีรายการแผนก/ห้องในวันนี้</div>`}
          </div>
        </div>
      `;
    })
    .join("");

  container.querySelectorAll(".open-slot-count-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      openDetailedAssetModal(btn.dataset.dayId, btn.dataset.slotId);
    });
  });

  container.querySelectorAll(".print-single-slot-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      activeDayId = btn.dataset.dayId;
      activeSlotId = btn.dataset.slotId;
      await openPrintPreviewModal("single");
    });
  });

  container.querySelectorAll(".edit-day-card-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      openDateRoomModalForEdit(btn.dataset.dayId);
    });
  });

  container.querySelectorAll(".delete-day-card-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!canManageSchedule()) return;
      const confirmed = await showAssetPopup({
        title: "ยืนยันการลบวันที่ตรวจนับ",
        message: "ต้องการลบวันที่ตรวจนับและรายการห้องในวันนี้ใช่หรือไม่?",
        type: "danger",
        isConfirm: true,
        confirmText: "ลบข้อมูล",
        cancelText: "ยกเลิก"
      });
      if (!confirmed) return;

      const targetDay = yearInspectionData.days.find((d) => d.id === btn.dataset.dayId);
      yearInspectionData.days = yearInspectionData.days.filter((d) => d.id !== btn.dataset.dayId);
      await saveYearScheduleDocument();

      if (targetDay) {
        for (const s of targetDay.slots || []) {
          try {
            await deleteDoc(doc(db, "asset_inspection_items", getSlotKey(selectedYear, s.id)));
          } catch (_) {}
        }
      }

      renderScheduleDaysList();
      renderExistingDaysEditorList();
    });
  });
}

// ============================================================================
// 11. MODAL 1: เพิ่ม / แก้ไขวันที่ตรวจนับ และ ทางลัดห้องเก็บของ / สถานที่
// ============================================================================
async function saveQuickRoomShortcutsToMeta() {
  if (isImpersonatingMode()) return;
  try {
    await setDoc(
      doc(db, "settings", "asset_inspection_meta"),
      {
        quickRooms: quickRoomShortcuts,
        updatedAt: new Date().toISOString()
      },
      { merge: true }
    );
  } catch (err) {
    console.error("บันทึกทางลัดห้องเก็บของล้มเหลว:", err);
    await showAssetPopup({
      title: "เกิดข้อผิดพลาด",
      message: "ไม่สามารถบันทึกทางลัดห้องเก็บของได้: " + err.message,
      type: "danger"
    });
  }
}

async function handleAddQuickRoomShortcut() {
  if (!canManageSchedule()) return;
  const shortcutInput = document.getElementById("newQuickRoomShortcutInput");
  const roomInput = document.getElementById("subEntryRoomInput");
  const newName = (shortcutInput?.value || "").trim();

  if (!newName) {
    await showAssetPopup({
      title: "ข้อมูลไม่ครบถ้วน",
      message: "กรุณาพิมพ์ชื่อห้องเก็บของหรือสถานที่ที่ต้องการเพิ่มเป็นทางลัด",
      type: "warning"
    });
    shortcutInput?.focus();
    return;
  }

  if (!quickRoomShortcuts.includes(newName)) {
    quickRoomShortcuts.push(newName);
    await saveQuickRoomShortcutsToMeta();
  }

  if (shortcutInput) shortcutInput.value = "";
  if (roomInput) roomInput.value = newName;
  renderQuickDeptAndRoomChips();
}

function renderQuickDeptAndRoomChips() {
  const deptContainer = document.getElementById("quickDeptSelectChips");
  const deptInput = document.getElementById("subEntryDeptInput");
  if (deptContainer && deptInput) {
    deptContainer.innerHTML = QUICK_DEPARTMENTS.map(
      (d) => `<button type="button" class="chip-btn quick-dept-chip" data-val="${escapeHtml(d)}">${escapeHtml(d)}</button>`
    ).join("");
    deptContainer.querySelectorAll(".quick-dept-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        deptInput.value = btn.dataset.val;
      });
    });
  }

  const roomContainer = document.getElementById("quickRoomSelectChips");
  const roomInput = document.getElementById("subEntryRoomInput");
  const canEditShortcuts = canManageSchedule();

  if (roomContainer && roomInput) {
    if (quickRoomShortcuts.length === 0) {
      roomContainer.innerHTML = `<span style="font-size: 0.76rem; color: var(--text-muted);">ยังไม่มีทางลัดห้องเก็บของ (พิมพ์ชื่อห้องด้านบนแล้วกด "+ เพิ่มทางลัด")</span>`;
    } else {
      roomContainer.innerHTML = quickRoomShortcuts
        .map(
          (r, idx) => `
            <span class="chip-btn" style="padding-right: ${canEditShortcuts ? "7px" : "12px"};">
              <button type="button" class="quick-room-select-trigger" data-val="${escapeHtml(r)}" style="background: none; border: none; color: inherit; font: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: 5px;">
                <i class="fa-solid fa-warehouse" style="color: #2dd4bf;"></i> ${escapeHtml(r)}
              </button>
              ${
                canEditShortcuts
                  ? `<button type="button" class="delete-quick-room-btn" data-idx="${idx}" title="ลบทางลัดนี้" style="background: none; border: none; color: #f87171; cursor: pointer; font-size: 0.9rem; padding: 0 3px; line-height: 1;">&times;</button>`
                  : ""
              }
            </span>
          `
        )
        .join("");

      roomContainer.querySelectorAll(".quick-room-select-trigger").forEach((btn) => {
        btn.addEventListener("click", () => {
          roomInput.value = btn.dataset.val;
        });
      });

      roomContainer.querySelectorAll(".delete-quick-room-btn").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          if (!canManageSchedule()) return;
          const idx = Number(btn.dataset.idx);
          if (idx < 0 || idx >= quickRoomShortcuts.length) return;
          quickRoomShortcuts.splice(idx, 1);
          renderQuickDeptAndRoomChips();
          await saveQuickRoomShortcutsToMeta();
        });
      });
    }
  }
}

function renderExistingDaysEditorList() {
  const listEl = document.getElementById("existingDaysEditorList");
  if (!listEl) return;

  const days = yearInspectionData.days || [];
  if (days.length === 0) {
    listEl.innerHTML = `<div style="font-size: 0.8rem; color: var(--text-muted); padding: 9px; background: rgba(0,0,0,0.16); border-radius: 9px;">ยังไม่มีวันที่ตรวจนับที่บันทึกไว้ในปีนี้</div>`;
    return;
  }

  listEl.innerHTML = days
    .map(
      (d) => `
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; background: rgba(255,255,255,0.03); border: 1px solid var(--border-color); padding: 8px 11px; border-radius: 9px; font-size: 0.83rem;">
        <div>
          <strong style="color: #38bdf8;">${escapeHtml(d.dateText)}</strong>
          <span style="color: var(--text-muted);"> — ${(d.slots || []).map((s) => `${s.department}${s.room ? ` (${s.room})` : ""}`).join(", ")}</span>
        </div>
        <button type="button" class="btn btn-outline select-edit-day-btn" data-day-id="${escapeHtml(d.id)}" style="padding: 3px 9px; font-size: 0.75rem;">แก้ไข</button>
      </div>
    `
    )
    .join("");

  listEl.querySelectorAll(".select-edit-day-btn").forEach((btn) => {
    btn.addEventListener("click", () => loadDayIntoEditorForm(btn.dataset.dayId));
  });
}

function renderSubEntriesPreviewList() {
  const container = document.getElementById("daySubEntriesPreviewList");
  if (!container) return;

  if (tempSubEntries.length === 0) {
    container.innerHTML = `<div style="font-size: 0.77rem; color: var(--text-muted);">* กดปุ่ม "+ เพิ่มแผนก/ห้องเก็บของนี้เข้าในวันที่ตรวจนับ" หรือกรอกด้านบนแล้วกดบันทึกได้เลย</div>`;
    return;
  }

  container.innerHTML = tempSubEntries
    .map(
      (item, idx) => `
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; background: rgba(20, 184, 166, 0.12); border: 1px solid rgba(20, 184, 166, 0.35); padding: 7px 11px; border-radius: 9px; font-size: 0.81rem;">
        <span><strong>${idx + 1}. ${escapeHtml(item.department)}</strong> ${item.room ? `— ห้อง/สถานที่: ${escapeHtml(item.room)}` : ""}</span>
        <button type="button" class="remove-sub-entry-btn" data-idx="${idx}" style="background: none; border: none; color: #f87171; cursor: pointer; font-size: 1rem;" title="นำออก">&times;</button>
      </div>
    `
    )
    .join("");

  container.querySelectorAll(".remove-sub-entry-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.idx);
      tempSubEntries.splice(idx, 1);
      renderSubEntriesPreviewList();
    });
  });
}

function resetDayEditorForm() {
  editingDayId = null;
  tempSubEntries = [];
  const titleEl = document.getElementById("dayFormTitleText");
  const cancelEditBtn = document.getElementById("cancelEditDayModeBtn");
  const calInput = document.getElementById("dayCalendarPickerInput");
  const dateInput = document.getElementById("newDayDateInput");
  const deptInput = document.getElementById("subEntryDeptInput");
  const roomInput = document.getElementById("subEntryRoomInput");
  const shortcutInput = document.getElementById("newQuickRoomShortcutInput");

  if (titleEl) titleEl.innerHTML = `<i class="fa-solid fa-plus-circle"></i> เพิ่มวันที่ตรวจนับใหม่:`;
  if (cancelEditBtn) cancelEditBtn.style.display = "none";
  if (calInput) calInput.value = "";
  if (dateInput) dateInput.value = "";
  if (deptInput) deptInput.value = "";
  if (roomInput) roomInput.value = "";
  if (shortcutInput) shortcutInput.value = "";
  renderSubEntriesPreviewList();
}

function loadDayIntoEditorForm(dayId) {
  const day = (yearInspectionData.days || []).find((d) => d.id === dayId);
  if (!day) return;

  editingDayId = day.id;
  tempSubEntries = (day.slots || []).map((s) => ({ ...s }));

  const titleEl = document.getElementById("dayFormTitleText");
  const cancelEditBtn = document.getElementById("cancelEditDayModeBtn");
  const calInput = document.getElementById("dayCalendarPickerInput");
  const dateInput = document.getElementById("newDayDateInput");

  if (titleEl) {
    titleEl.innerHTML = `<i class="fa-solid fa-pen-to-square" style="color: #fbbf24;"></i> แก้ไขวันที่ตรวจนับ: ${escapeHtml(day.dateText)}`;
  }
  if (cancelEditBtn) cancelEditBtn.style.display = "inline-flex";
  if (calInput) calInput.value = day.isoDate || "";
  if (dateInput) dateInput.value = day.dateText || "";
  renderSubEntriesPreviewList();
}

function openDateRoomModalForEdit(dayId = null) {
  if (!canManageSchedule()) return;
  renderQuickDeptAndRoomChips();
  renderExistingDaysEditorList();
  resetDayEditorForm();
  if (dayId) loadDayIntoEditorForm(dayId);

  const modal = document.getElementById("adminDateRoomModal");
  if (modal) modal.style.display = "flex";
}

async function handleSaveDayEntry(openCountImmediately = false) {
  if (!canManageSchedule()) return;
  const dateText = (document.getElementById("newDayDateInput")?.value || "").trim();
  const isoDate = document.getElementById("dayCalendarPickerInput")?.value || "";
  const pendingDept = (document.getElementById("subEntryDeptInput")?.value || "").trim();
  const pendingRoom = (document.getElementById("subEntryRoomInput")?.value || "").trim();

  if (!dateText) {
    await showAssetPopup({
      title: "ยังไม่ได้ระบุวันที่",
      message: "กรุณาระบุวันที่ที่ตรวจนับก่อนบันทึกครับ",
      type: "warning"
    });
    return;
  }

  if (pendingDept) {
    tempSubEntries.push({
      id: generateId("slot"),
      department: pendingDept,
      room: pendingRoom
    });
    document.getElementById("subEntryDeptInput").value = "";
    document.getElementById("subEntryRoomInput").value = "";
  }

  if (tempSubEntries.length === 0) {
    await showAssetPopup({
      title: "ข้อมูลไม่ครบถ้วน",
      message: "กรุณาระบุแผนก / หน่วยงาน อย่างน้อย 1 รายการ",
      type: "warning"
    });
    return;
  }

  let targetDayId = editingDayId;
  let firstSlotId = tempSubEntries[0].id;

  if (editingDayId) {
    const idx = yearInspectionData.days.findIndex((d) => d.id === editingDayId);
    if (idx !== -1) {
      yearInspectionData.days[idx] = {
        ...yearInspectionData.days[idx],
        dateText,
        isoDate,
        slots: tempSubEntries.map((s) => ({
          id: s.id || generateId("slot"),
          department: s.department,
          room: s.room || "",
          itemCount: Number(s.itemCount) || 0,
          totalQty: Number(s.totalQty) || 0,
          usableQty: Number(s.usableQty) || 0,
          damagedQty: Number(s.damagedQty) || 0,
          extraRemark: s.extraRemark || "",
          suggestion: s.suggestion || "",
          signerName: s.signerName || "",
          signerRole: s.signerRole || "ครูผู้รับผิดชอบตรวจครุภัณฑ์",
          signDate: s.signDate || formatIsoToShortSlashDate(isoDate)
        }))
      };
      firstSlotId = yearInspectionData.days[idx].slots[0]?.id;
    }
  } else {
    targetDayId = generateId("day");
    const newSlots = tempSubEntries.map((s) => ({
      id: s.id || generateId("slot"),
      department: s.department,
      room: s.room || "",
      itemCount: 0,
      totalQty: 0,
      usableQty: 0,
      damagedQty: 0,
      extraRemark: "",
      suggestion: "",
      signerName: "",
      signerRole: "ครูผู้รับผิดชอบตรวจครุภัณฑ์",
      signDate: formatIsoToShortSlashDate(isoDate)
    }));
    firstSlotId = newSlots[0].id;
    yearInspectionData.days.push({
      id: targetDayId,
      dateText,
      isoDate,
      slots: newSlots
    });
  }

  try {
    await saveYearScheduleDocument();
  } catch (err) {
    console.error("บันทึกวันที่ตรวจนับล้มเหลว:", err);
    await showAssetPopup({
      title: "เกิดข้อผิดพลาด",
      message: "เกิดข้อผิดพลาดในการบันทึก: " + err.message,
      type: "danger"
    });
    return;
  }

  renderScheduleDaysList();
  renderExistingDaysEditorList();
  resetDayEditorForm();

  const modal = document.getElementById("adminDateRoomModal");
  if (modal) modal.style.display = "none";

  if (openCountImmediately && targetDayId && firstSlotId) {
    await openDetailedAssetModal(targetDayId, firstSlotId);
  }
}

// ============================================================================
// 12. MODAL 2: จัดการรายชื่อครูผู้รับผิดชอบตรวจครุภัณฑ์
// ============================================================================
function renderAuthorizedTeachersModal() {
  const container = document.getElementById("systemTeachersChipList");
  if (!container) return;

  const keyword = (document.getElementById("searchSystemTeacherInput")?.value || "").trim().toLowerCase();
  const selectableUsers = systemTeachers.filter((u) => u.role !== "admin");

  const filteredList = selectableUsers.filter((teacher) => {
    if (!keyword) return true;
    return (
      (teacher.name || "").toLowerCase().includes(keyword) ||
      (teacher.email || "").toLowerCase().includes(keyword)
    );
  });

  if (selectableUsers.length === 0) {
    container.innerHTML = `<div style="font-size: 0.82rem; color: var(--text-muted); padding: 8px;">ไม่พบรายชื่ออาจารย์ที่ผ่านการอนุมัติในฐานข้อมูลระบบ</div>`;
    return;
  }

  if (filteredList.length === 0) {
    container.innerHTML = `<div style="font-size: 0.82rem; color: var(--text-muted); padding: 8px;">ไม่พบรายชื่อที่ตรงกับคำค้นหา "${escapeHtml(keyword)}"</div>`;
    return;
  }

  const combinedInspectors = getCombinedAuthorizedInspectors();

  container.innerHTML = filteredList
    .map((teacher) => {
      const isSelected = combinedInspectors.some(
        (authT) =>
          (teacher.uid && authT.uid === teacher.uid) ||
          (teacher.docId && authT.uid === teacher.docId) ||
          (teacher.email && authT.email === teacher.email) ||
          authT.name === teacher.name
      );
      return `
        <button type="button" class="chip-btn teacher-toggle-chip ${isSelected ? "selected" : ""}" data-doc-id="${escapeHtml(teacher.docId)}" data-email="${escapeHtml(teacher.email)}" data-name="${escapeHtml(teacher.name)}" data-uid="${escapeHtml(teacher.uid)}" title="${escapeHtml(teacher.email || teacher.name)}">
          <i class="fa-solid ${isSelected ? "fa-circle-check" : "fa-circle-plus"}"></i>
          <span>${escapeHtml(teacher.name)}</span>
        </button>
      `;
    })
    .join("");

  container.querySelectorAll(".teacher-toggle-chip").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!canManageInspectors()) return;
      const docId = btn.dataset.docId || btn.dataset.uid || "";
      const email = btn.dataset.email || "";
      const name = btn.dataset.name || "";
      const uid = btn.dataset.uid || docId;

      const combinedNow = getCombinedAuthorizedInspectors();
      const currentlySelected = combinedNow.some(
        (t) =>
          (uid && t.uid === uid) ||
          (docId && t.uid === docId) ||
          (email && t.email === email) ||
          t.name === name
      );
      const nextSelected = !currentlySelected;

      const updatedRoster = combinedNow.filter(
        (t) =>
          !(
            (uid && t.uid === uid) ||
            (docId && t.uid === docId) ||
            (email && t.email === email) ||
            t.name === name
          )
      );
      if (nextSelected) {
        updatedRoster.push({ uid: docId || uid, email, name });
      }
      teachersRoster = updatedRoster;

      try {
        await setDoc(
          doc(db, "settings", "asset_inspection_meta"),
          {
            teachersRoster,
            updatedAt: new Date().toISOString()
          },
          { merge: true }
        );

        if (isAdminUser && docId) {
          const targetUser = systemTeachers.find((u) => u.docId === docId);
          const userUpdatePayload = {
            "permissions.canViewAssetInspection": true,
            "permissions.canInspectAssets": nextSelected,
            "permissions.canManageAssetSchedule": nextSelected
          };

          if (nextSelected && assetInspectionServiceId && Array.isArray(targetUser?.allowedServices)) {
            if (!targetUser.allowedServices.includes(assetInspectionServiceId)) {
              userUpdatePayload.allowedServices = [...targetUser.allowedServices, assetInspectionServiceId];
            }
          }

          await updateDoc(doc(db, "users", docId), userUpdatePayload);
        }

        renderAuthorizedTeachersModal();
        evaluateUserPermissions();
      } catch (err) {
        console.error("บันทึกรายชื่อครูผู้รับผิดชอบล้มเหลว:", err);
        await showAssetPopup({
          title: "เกิดข้อผิดพลาด",
          message: "เกิดข้อผิดพลาดในการบันทึกสิทธิ์: " + err.message,
          type: "danger"
        });
      }
    });
  });
}

// ============================================================================
// 13. MODAL 3: ช่องนับของ / บันทึกรายการครุภัณฑ์
// ============================================================================
function getActiveDayAndSlot() {
  const day = (yearInspectionData.days || []).find((d) => d.id === activeDayId);
  if (!day) return { day: null, slot: null };
  const slot = (day.slots || []).find((s) => s.id === activeSlotId);
  return { day, slot };
}

function renderQuickAssetPresetChips() {
  const container = document.getElementById("quickAssetPresetChips");
  const nameInput = document.getElementById("assetItemNameInput");
  if (!container || !nameInput) return;

  container.innerHTML = QUICK_ASSET_PRESETS.map(
    (preset) => `<button type="button" class="chip-btn asset-preset-chip" data-val="${escapeHtml(preset)}">${escapeHtml(preset)}</button>`
  ).join("");

  container.querySelectorAll(".asset-preset-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      nameInput.value = btn.dataset.val;
      document.getElementById("assetItemTotalInput")?.focus();
    });
  });
}

function resetAssetItemEditorForm() {
  editingAssetItemIndex = null;
  const heading = document.getElementById("assetFormHeadingText");
  const cancelBtn = document.getElementById("cancelEditAssetItemBtn");
  const saveBtn = document.getElementById("saveAssetItemToSlotBtn");
  const nameInput = document.getElementById("assetItemNameInput");
  const totalInput = document.getElementById("assetItemTotalInput");
  const usableInput = document.getElementById("assetItemUsableInput");
  const damagedInput = document.getElementById("assetItemDamagedInput");
  const noteInput = document.getElementById("assetItemNoteInput");

  if (heading) heading.innerHTML = `<i class="fa-solid fa-plus-circle"></i> เพิ่มรายการนับครุภัณฑ์`;
  if (cancelBtn) cancelBtn.style.display = "none";
  if (saveBtn) saveBtn.innerHTML = `<i class="fa-solid fa-plus"></i> บันทึกรายการนี้`;
  if (nameInput) nameInput.value = "";
  if (totalInput) totalInput.value = "0";
  if (usableInput) usableInput.value = "0";
  if (damagedInput) damagedInput.value = "0";
  if (noteInput) noteInput.value = "";
}

async function openDetailedAssetModal(dayId, slotId) {
  activeDayId = dayId;
  activeSlotId = slotId;

  const { day, slot } = getActiveDayAndSlot();
  if (!day || !slot) return;

  const canCount = canInspectItems();
  renderQuickAssetPresetChips();
  resetAssetItemEditorForm();

  const titleEl = document.getElementById("assetModalSlotTitle");
  const metaEl = document.getElementById("assetModalSlotMeta");
  const modeBadge = document.getElementById("assetModalModeBadge");
  const formBox = document.getElementById("assetItemEditorFormBox");
  const actionsHeader = document.getElementById("assetTableActionsHeader");
  const searchInput = document.getElementById("assetTableSearchInput");

  if (titleEl) titleEl.textContent = `${slot.department}${slot.room ? ` — ${slot.room}` : ""}`;
  if (metaEl) metaEl.textContent = `วันที่ตรวจนับ: ${day.dateText} | ภาคเรียนที่ ${centralCurrentSemester} ปีการศึกษา ${selectedYear}`;
  if (searchInput) searchInput.value = "";

  if (modeBadge) {
    if (canCount) {
      modeBadge.textContent = "โหมดบันทึก / แก้ไขข้อมูล";
      modeBadge.style.background = "rgba(16, 185, 129, 0.18)";
      modeBadge.style.color = "#34d399";
    } else {
      modeBadge.textContent = "โหมดดูข้อมูลอย่างเดียว";
      modeBadge.style.background = "rgba(56, 189, 248, 0.18)";
      modeBadge.style.color = "#38bdf8";
    }
  }

  if (formBox) formBox.style.display = canCount ? "flex" : "none";
  if (actionsHeader) actionsHeader.style.display = canCount ? "table-cell" : "none";

  const modal = document.getElementById("detailedAssetItemsModal");
  if (modal) modal.style.display = "flex";

  await loadSlotItemsFromFirestore(selectedYear, slot);
  renderDetailedAssetItemsTable();
  renderScheduleDaysList();
}

function renderDetailedAssetItemsTable() {
  const { slot } = getActiveDayAndSlot();
  const tbody = document.getElementById("detailedAssetItemsTableBody");
  const tfoot = document.getElementById("detailedAssetItemsTableFoot");
  const lastUpdatedEl = document.getElementById("assetModalLastUpdatedText");
  if (!slot || !tbody || !tfoot) return;

  const canCount = canInspectItems();
  const keyword = (document.getElementById("assetTableSearchInput")?.value || "").trim().toLowerCase();
  const slotKey = getSlotKey(selectedYear, slot.id);
  const allItems = Array.isArray(slotItemsCache[slotKey]) ? slotItemsCache[slotKey] : [];

  const filteredItems = allItems
    .map((item, idx) => ({ ...item, originalIndex: idx }))
    .filter((item) => {
      if (!keyword) return true;
      return (
        (item.name || "").toLowerCase().includes(keyword) ||
        (item.note || "").toLowerCase().includes(keyword)
      );
    });

  if (filteredItems.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="${canCount ? 7 : 6}" style="text-align: center; padding: 24px; color: var(--text-muted);">
          ${allItems.length === 0 ? "ยังไม่มีรายการครุภัณฑ์ที่บันทึกในห้อง/แผนกนี้" : "ไม่พบรายการที่ตรงกับคำค้นหา"}
        </td>
      </tr>
    `;
  } else {
    tbody.innerHTML = filteredItems
      .map(
        (item, displayIdx) => `
        <tr>
          <td style="text-align: center; color: var(--text-muted);">${displayIdx + 1}</td>
          <td style="font-weight: 500; color: var(--text-heading);">${escapeHtml(item.name)}</td>
          <td style="text-align: center; font-weight: 600; color: #38bdf8;">${Number(item.total) || 0}</td>
          <td style="text-align: center; font-weight: 600; color: #34d399;">${Number(item.usable) || 0}</td>
          <td style="text-align: center; font-weight: 600; color: #fbbf24;">${Number(item.damaged) || 0}</td>
          <td style="color: var(--text-main);">${escapeHtml(item.note || "-")}</td>
          ${
            canCount
              ? `<td style="text-align: center; white-space: nowrap;">
                  <button type="button" class="btn btn-outline edit-asset-row-btn" data-idx="${item.originalIndex}" style="padding: 4px 8px; font-size: 0.76rem; color: #fbbf24; border-color: rgba(251, 191, 36, 0.4);" title="แก้ไข">
                    <i class="fa-solid fa-pen"></i>
                  </button>
                  <button type="button" class="btn btn-danger delete-asset-row-btn" data-idx="${item.originalIndex}" style="padding: 4px 8px; font-size: 0.76rem;" title="ลบ">
                    <i class="fa-solid fa-trash"></i>
                  </button>
                </td>`
              : ""
          }
        </tr>
      `
      )
      .join("");
  }

  const sumTotal = allItems.reduce((s, it) => s + (Number(it.total) || 0), 0);
  const sumUsable = allItems.reduce((s, it) => s + (Number(it.usable) || 0), 0);
  const sumDamaged = allItems.reduce((s, it) => s + (Number(it.damaged) || 0), 0);

  tfoot.innerHTML = `
    <tr style="background: rgba(56, 189, 248, 0.08); font-weight: 600;">
      <td colspan="2" style="text-align: right; padding: 9px 10px; color: var(--text-heading);">รวมทั้งหมด (${allItems.length} รายการ):</td>
      <td style="text-align: center; color: #38bdf8;">${sumTotal}</td>
      <td style="text-align: center; color: #34d399;">${sumUsable}</td>
      <td style="text-align: center; color: #fbbf24;">${sumDamaged}</td>
      <td colspan="${canCount ? 2 : 1}"></td>
    </tr>
  `;

  if (lastUpdatedEl) {
    lastUpdatedEl.textContent = slot.updatedAt
      ? `อัปเดตล่าสุด: ${new Date(slot.updatedAt).toLocaleString("th-TH")} โดย ${slot.updatedBy || "-"}`
      : "";
  }

  tbody.querySelectorAll(".edit-asset-row-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!canInspectItems()) return;
      const idx = Number(btn.dataset.idx);
      const item = allItems[idx];
      if (!item) return;

      editingAssetItemIndex = idx;
      document.getElementById("assetFormHeadingText").innerHTML = `<i class="fa-solid fa-pen-to-square" style="color: #fbbf24;"></i> แก้ไขรายการลำดับที่ ${idx + 1}`;
      document.getElementById("cancelEditAssetItemBtn").style.display = "inline-flex";
      document.getElementById("saveAssetItemToSlotBtn").innerHTML = `<i class="fa-solid fa-check"></i> บันทึกการแก้ไข`;

      document.getElementById("assetItemNameInput").value = item.name || "";
      document.getElementById("assetItemTotalInput").value = Number(item.total) || 0;
      document.getElementById("assetItemUsableInput").value = Number(item.usable) || 0;
      document.getElementById("assetItemDamagedInput").value = Number(item.damaged) || 0;
      document.getElementById("assetItemNoteInput").value = item.note || "";
    });
  });

  tbody.querySelectorAll(".delete-asset-row-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!canInspectItems()) return;
      const idx = Number(btn.dataset.idx);
      const confirmed = await showAssetPopup({
        title: "ยืนยันการลบรายการ",
        message: `ต้องการลบรายการ "${allItems[idx]?.name}" ใช่หรือไม่?`,
        type: "danger",
        isConfirm: true,
        confirmText: "ลบรายการ",
        cancelText: "ยกเลิก"
      });
      if (!confirmed) return;

      const updatedItems = [...allItems];
      updatedItems.splice(idx, 1);

      const { day } = getActiveDayAndSlot();
      await saveSlotItemsDocument(day, slot, updatedItems);
      renderDetailedAssetItemsTable();
      renderScheduleDaysList();
    });
  });
}

async function handleSaveAssetItemToSlot() {
  if (!canInspectItems()) return;
  const { day, slot } = getActiveDayAndSlot();
  if (!day || !slot) return;

  const name = (document.getElementById("assetItemNameInput")?.value || "").trim();
  const total = Math.max(0, Number(document.getElementById("assetItemTotalInput")?.value) || 0);
  const usable = Math.max(0, Number(document.getElementById("assetItemUsableInput")?.value) || 0);
  const damaged = Math.max(0, Number(document.getElementById("assetItemDamagedInput")?.value) || 0);
  const note = (document.getElementById("assetItemNoteInput")?.value || "").trim();

  if (!name) {
    await showAssetPopup({
      title: "ข้อมูลไม่ครบถ้วน",
      message: "กรุณาระบุชื่อรายการครุภัณฑ์ก่อนบันทึกครับ",
      type: "warning"
    });
    document.getElementById("assetItemNameInput")?.focus();
    return;
  }

  const slotKey = getSlotKey(selectedYear, slot.id);
  const currentItems = Array.isArray(slotItemsCache[slotKey]) ? [...slotItemsCache[slotKey]] : [];

  const itemPayload = { name, total, usable, damaged, note };
  if (editingAssetItemIndex !== null && currentItems[editingAssetItemIndex]) {
    currentItems[editingAssetItemIndex] = itemPayload;
  } else {
    currentItems.push(itemPayload);
  }

  try {
    await saveSlotItemsDocument(day, slot, currentItems);
  } catch (err) {
    console.error("บันทึกรายการครุภัณฑ์ล้มเหลว:", err);
    await showAssetPopup({
      title: "เกิดข้อผิดพลาด",
      message: "เกิดข้อผิดพลาดในการบันทึกรายการ: " + err.message,
      type: "danger"
    });
    return;
  }

  resetAssetItemEditorForm();
  renderDetailedAssetItemsTable();
  renderScheduleDaysList();
}

// ============================================================================
// 14. MODAL 4: สร้างเอกสารแบบฟอร์ม A4 & สั่งพิมพ์ / ส่งออก CSV
// ============================================================================
function buildA4SheetHtml(day, slot, overrideMeta = {}) {
  const slotKey = getSlotKey(selectedYear, slot.id);
  const items = Array.isArray(slotItemsCache[slotKey]) ? slotItemsCache[slotKey] : [];

  const signerName = (overrideMeta.signerName ?? slot.signerName ?? "").trim();
  const signerRole = (overrideMeta.signerRole ?? slot.signerRole ?? "ครูผู้รับผิดชอบตรวจครุภัณฑ์").trim();
  const signDate = (overrideMeta.signDate ?? slot.signDate ?? formatIsoToShortSlashDate(day.isoDate)).trim();
  const extraRemark = (overrideMeta.extraRemark ?? slot.extraRemark ?? "").trim();
  const suggestion = (overrideMeta.suggestion ?? slot.suggestion ?? "").trim();

  const minRows = 12;
  const totalRows = Math.max(minRows, items.length);
  let rowsHtml = "";

  for (let i = 0; i < totalRows; i++) {
    const it = items[i];
    if (it) {
      rowsHtml += `
        <tr>
          <td>${i + 1}</td>
          <td class="col-item">${escapeHtml(it.name)}</td>
          <td>${Number(it.total) || 0}</td>
          <td>${Number(it.usable) || 0}</td>
          <td>${Number(it.damaged) || 0}</td>
          <td>${escapeHtml(it.note || "")}</td>
        </tr>
      `;
    } else {
      rowsHtml += `
        <tr>
          <td>${i + 1}</td>
          <td class="col-item"></td>
          <td></td>
          <td></td>
          <td></td>
          <td></td>
        </tr>
      `;
    }
  }

  return `
    <div class="a4-sheet">
      <div class="doc-header">
        <img src="../assets/images/LogoATCCthai.png" alt="โลโก้วิทยาลัย ATCC" class="doc-logo" />
        <div class="doc-header-content">
          <div class="doc-title">แบบตรวจนับครุภัณฑ์</div>

          <div class="doc-info-row">
            <strong>ภาคเรียนที่</strong>
            <span class="input-header term-field">${escapeHtml(centralCurrentSemester)}</span>
            <strong>ปีการศึกษา</strong>
            <span class="input-header year-field">${escapeHtml(selectedYear)}</span>
          </div>

          <div class="doc-info-row">
            <strong>แผนก / หน่วยงาน</strong>
            <span class="input-header dept-field">${escapeHtml(slot.department || "")}</span>
            <strong>ห้อง / สถานที่</strong>
            <span class="input-header room-field">${escapeHtml(slot.room || "-")}</span>
          </div>

          <div class="doc-info-row-single">
            <strong>วันที่ตรวจนับ</strong>
            <span class="input-header date-field">${escapeHtml(day.dateText || "")}</span>
          </div>
        </div>
      </div>

      <div class="doc-notice">
        <strong>คำชี้แจง</strong> ให้คณะกรรมการ / ครูผู้รับผิดชอบตรวจนับครุภัณฑ์ ดำเนินการตรวจนับครุภัณฑ์ภายในห้องหรือหน่วยงานตามรายการจริง พร้อมระบุสภาพการใช้งาน (ใช้ได้ / ชำรุด) และหมายเหตุให้ครบถ้วน
      </div>

      <table class="doc-table">
        <thead>
          <tr>
            <th style="width: 7%;">ลำดับ</th>
            <th style="width: 37%;">รายการ</th>
            <th style="width: 12%;">จำนวน</th>
            <th style="width: 12%;">ใช้ได้</th>
            <th style="width: 12%;">ชำรุด</th>
            <th style="width: 20%;">หมายเหตุ</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div class="section-extra">
        <div class="extra-line">
          <span class="extra-label">อื่น ๆที่ไม่อยู่ในรายการที่ 1-${totalRows}</span>
          <span class="dotted-line-value">${escapeHtml(extraRemark)}</span>
        </div>
        <span class="dotted-line-value full-width"></span>
        <span class="dotted-line-value full-width"></span>
      </div>

      <div class="section-extra" style="margin-top: 10px;">
        <div class="extra-line">
          <span class="extra-label">สิ่งที่อยากให้เพิ่มเติม</span>
          <span class="dotted-line-value">${escapeHtml(suggestion)}</span>
        </div>
        <span class="dotted-line-value full-width"></span>
      </div>

      <div class="sign-section">
        <div class="sign-row">
          <span class="sign-label">ลงชื่อ</span>
          <span class="sign-space-line"></span>
        </div>
        <div class="role-row">
          <div class="name-bracket-wrap">
            <span>(</span>
            <span class="sign-name-value">${escapeHtml(signerName)}</span>
            <span>)</span>
          </div>
        </div>
        <div class="role-row">
          <span class="role-text">(${escapeHtml(signerRole)})</span>
        </div>
        <div class="sign-row" style="margin-top: 4px;">
          <span class="sign-label">ว/ด/ป</span>
          <span class="sign-line-value">${escapeHtml(signDate)}</span>
        </div>
      </div>

      <div class="clear-both"></div>
    </div>
  `;
}

function renderPrintSheets() {
  const signerName = document.getElementById("printSignerNameInput")?.value || "";
  const signerRole = document.getElementById("printSignerRoleInput")?.value || "ครูผู้รับผิดชอบตรวจครุภัณฑ์";
  const signDate = document.getElementById("printSignDateInput")?.value || "";
  const extraRemark = document.getElementById("printExtraRemarkInput")?.value || "";
  const suggestion = document.getElementById("printSuggestionInput")?.value || "";

  const overrideMeta = { signerName, signerRole, signDate, extraRemark, suggestion };
  let sheetsHtml = "";

  if (printMode === "single") {
    const { day, slot } = getActiveDayAndSlot();
    if (day && slot) {
      sheetsHtml = buildA4SheetHtml(day, slot, overrideMeta);
    }
  } else {
    (yearInspectionData.days || []).forEach((day) => {
      (day.slots || []).forEach((slot) => {
        sheetsHtml += buildA4SheetHtml(day, slot, overrideMeta);
      });
    });
  }

  const previewViewport = document.getElementById("printPreviewPaperViewport");
  const printArea = document.getElementById("printAreaContainer");
  if (previewViewport) {
    previewViewport.innerHTML =
      sheetsHtml || `<div style="color: #fff; text-align: center; padding: 24px;">ไม่มีข้อมูลสำหรับพิมพ์เอกสาร</div>`;
  }
  if (printArea) printArea.innerHTML = sheetsHtml;
}

async function openPrintPreviewModal(mode = "single") {
  if (!canViewInspection()) return;
  printMode = mode;

  if (mode === "all") {
    if (!yearInspectionData.days || yearInspectionData.days.length === 0) {
      await showAssetPopup({
        title: "ไม่มีข้อมูลสำหรับพิมพ์",
        message: "ยังไม่มีข้อมูลวันที่/ห้องตรวจนับในปีการศึกษานี้",
        type: "info"
      });
      return;
    }
    for (const day of yearInspectionData.days) {
      for (const slot of day.slots || []) {
        await loadSlotItemsFromFirestore(selectedYear, slot);
      }
    }
  } else {
    const { slot } = getActiveDayAndSlot();
    if (slot) await loadSlotItemsFromFirestore(selectedYear, slot);
  }

  const identity = getEffectiveUserIdentity();
  const { day, slot } = getActiveDayAndSlot();

  const signerNameInput = document.getElementById("printSignerNameInput");
  const signerRoleInput = document.getElementById("printSignerRoleInput");
  const signDateInput = document.getElementById("printSignDateInput");
  const extraRemarkInput = document.getElementById("printExtraRemarkInput");
  const suggestionInput = document.getElementById("printSuggestionInput");

  if (signerNameInput) signerNameInput.value = slot?.signerName || identity.name || "";
  if (signerRoleInput) signerRoleInput.value = slot?.signerRole || "ครูผู้รับผิดชอบตรวจครุภัณฑ์";
  if (signDateInput) signDateInput.value = slot?.signDate || formatIsoToShortSlashDate(day?.isoDate || "");
  if (extraRemarkInput) extraRemarkInput.value = mode === "single" ? slot?.extraRemark || "" : "";
  if (suggestionInput) suggestionInput.value = mode === "single" ? slot?.suggestion || "" : "";

  renderPrintSheets();

  const modal = document.getElementById("printPreviewModal");
  if (modal) modal.style.display = "flex";
}

function downloadCsvFile(filename, rows) {
  const csvContent =
    "\uFEFF" +
    rows
      .map((r) => r.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
}

async function exportSingleSlotCsv() {
  if (!canViewInspection()) return;
  const { day, slot } = getActiveDayAndSlot();
  if (!day || !slot) return;

  const items = await loadSlotItemsFromFirestore(selectedYear, slot);
  const rows = [
    ["ภาคเรียนที่", "ปีการศึกษา", "วันที่ตรวจนับ", "แผนก/หน่วยงาน", "ห้อง/สถานที่", "ลำดับ", "รายการ", "จำนวน", "ใช้ได้", "ชำรุด", "หมายเหตุ"]
  ];

  items.forEach((it, idx) => {
    rows.push([
      centralCurrentSemester,
      selectedYear,
      day.dateText,
      slot.department,
      slot.room || "-",
      idx + 1,
      it.name,
      Number(it.total) || 0,
      Number(it.usable) || 0,
      Number(it.damaged) || 0,
      it.note || ""
    ]);
  });

  downloadCsvFile(`ตรวจนับครุภัณฑ์_${slot.department}_${selectedYear}.csv`, rows);
}

async function exportFullYearCsv() {
  if (!canViewInspection()) return;
  const days = yearInspectionData.days || [];
  if (days.length === 0) {
    await showAssetPopup({
      title: "ไม่มีข้อมูลสำหรับส่งออก",
      message: "ยังไม่มีข้อมูลสำหรับส่งออก CSV ในปีการศึกษานี้",
      type: "info"
    });
    return;
  }

  const rows = [
    ["ภาคเรียนที่", "ปีการศึกษา", "วันที่ตรวจนับ", "แผนก/หน่วยงาน", "ห้อง/สถานที่", "ลำดับ", "รายการ", "จำนวน", "ใช้ได้", "ชำรุด", "หมายเหตุ"]
  ];

  for (const day of days) {
    for (const slot of day.slots || []) {
      const items = await loadSlotItemsFromFirestore(selectedYear, slot);
      if (items.length === 0) {
        rows.push([centralCurrentSemester, selectedYear, day.dateText, slot.department, slot.room || "-", "-", "ยังไม่มีรายการ", 0, 0, 0, ""]);
      } else {
        items.forEach((it, idx) => {
          rows.push([
            centralCurrentSemester,
            selectedYear,
            day.dateText,
            slot.department,
            slot.room || "-",
            idx + 1,
            it.name,
            Number(it.total) || 0,
            Number(it.usable) || 0,
            Number(it.damaged) || 0,
            it.note || ""
          ]);
        });
      }
    }
  }

  downloadCsvFile(`บัญชีตรวจนับครุภัณฑ์ทั้งหมด_ภาคเรียน${centralCurrentSemester}_ปีการศึกษา${selectedYear}.csv`, rows);
}

// ============================================================================
// 15. ผูก Event Listeners ทั้งหมดและเริ่มต้นการทำงาน
// ============================================================================
function bindAllUIEvents() {
  document.getElementById("academicYearSelect")?.addEventListener("change", (e) => {
    loadYearInspectionData(e.target.value);
  });

  document.getElementById("addAcademicYearBtn")?.addEventListener("click", async () => {
    if (!canManageSchedule()) return;
    const nextYear = String(Number(availableYears[0] || currentThaiYear) + 1);
    const inputYear = await showAssetPopup({
      title: "เพิ่มรอบปีการศึกษาใหม่",
      message: "ระบุปีการศึกษาใหม่ (พ.ศ. 4 หลัก):",
      type: "info",
      isPrompt: true,
      defaultValue: nextYear,
      placeholder: "เช่น 2570",
      confirmText: "เพิ่มปีการศึกษา",
      cancelText: "ยกเลิก"
    });
    if (!inputYear) return;

    const cleanYear = inputYear.trim();
    if (!/^\d{4}$/.test(cleanYear)) {
      await showAssetPopup({
        title: "รูปแบบปีการศึกษาไม่ถูกต้อง",
        message: "กรุณาระบุปีการศึกษาเป็นตัวเลข พ.ศ. 4 หลัก เช่น 2570",
        type: "warning"
      });
      return;
    }

    if (!availableYears.includes(cleanYear)) {
      availableYears.unshift(cleanYear);
      availableYears.sort((a, b) => Number(b) - Number(a));
      await setDoc(
        doc(db, "settings", "asset_inspection_meta"),
        { years: availableYears },
        { merge: true }
      );
    }
    await loadYearInspectionData(cleanYear);
  });

  document.getElementById("toolbarClearPageBtn")?.addEventListener("click", async () => {
    if (!isAdminUser || isImpersonatingMode()) return;
    const confirmed = await showAssetPopup({
      title: "ยืนยันการล้างข้อมูลปีการศึกษา",
      message: `ยืนยันการล้างข้อมูลตรวจนับครุภัณฑ์ทั้งหมดของปีการศึกษา ${selectedYear} ใช่หรือไม่?\n(ข้อมูลวันที่ ห้อง และรายการครุภัณฑ์ในปีนี้จะถูกลบทั้งหมด)`,
      type: "danger",
      isConfirm: true,
      confirmText: "ล้างข้อมูลทั้งหมด",
      cancelText: "ยกเลิก"
    });
    if (!confirmed) return;

    const oldDays = [...(yearInspectionData.days || [])];
    yearInspectionData = { days: [] };
    await saveYearScheduleDocument();

    for (const day of oldDays) {
      for (const slot of day.slots || []) {
        const slotKey = getSlotKey(selectedYear, slot.id);
        delete slotItemsCache[slotKey];
        try {
          await deleteDoc(doc(db, "asset_inspection_items", slotKey));
        } catch (_) {}
      }
    }

    renderScheduleDaysList();
  });

  document.getElementById("exportExcelBtn")?.addEventListener("click", exportFullYearCsv);
  document.getElementById("printAllYearBtn")?.addEventListener("click", () => openPrintPreviewModal("all"));

  // Modal 1: วันที่/ห้องเก็บของตรวจนับ
  document.getElementById("openEditDateRoomModalBtn")?.addEventListener("click", () => openDateRoomModalForEdit(null));
  document.getElementById("closeDateRoomModalX")?.addEventListener("click", () => {
    document.getElementById("adminDateRoomModal").style.display = "none";
  });
  document.getElementById("cancelDateRoomModalBtn")?.addEventListener("click", () => {
    document.getElementById("adminDateRoomModal").style.display = "none";
  });
  document.getElementById("cancelEditDayModeBtn")?.addEventListener("click", resetDayEditorForm);

  document.getElementById("dayCalendarPickerInput")?.addEventListener("change", (e) => {
    const thaiStr = formatIsoToThaiDate(e.target.value);
    const textInput = document.getElementById("newDayDateInput");
    if (thaiStr && textInput) textInput.value = thaiStr;
  });

  // ทางลัดห้องเก็บของ: เพิ่ม / กด Enter / คืนค่าเริ่มต้น
  document.getElementById("addQuickRoomShortcutBtn")?.addEventListener("click", handleAddQuickRoomShortcut);
  document.getElementById("newQuickRoomShortcutInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAddQuickRoomShortcut();
    }
  });
  document.getElementById("resetQuickRoomsBtn")?.addEventListener("click", async () => {
    if (!canManageSchedule()) return;
    const confirmed = await showAssetPopup({
      title: "คืนค่าทางลัดเริ่มต้น",
      message: "ต้องการคืนค่ารายการทางลัดห้องเก็บของเริ่มต้นใช่หรือไม่?",
      type: "warning",
      isConfirm: true,
      confirmText: "คืนค่าเริ่มต้น",
      cancelText: "ยกเลิก"
    });
    if (!confirmed) return;

    quickRoomShortcuts = [...DEFAULT_QUICK_STORAGE_ROOMS];
    renderQuickDeptAndRoomChips();
    await saveQuickRoomShortcutsToMeta();
  });

  document.getElementById("addSubRoomEntryBtn")?.addEventListener("click", async () => {
    const dept = (document.getElementById("subEntryDeptInput")?.value || "").trim();
    const room = (document.getElementById("subEntryRoomInput")?.value || "").trim();
    if (!dept) {
      await showAssetPopup({
        title: "ข้อมูลไม่ครบถ้วน",
        message: "กรุณาระบุชื่อแผนก / หน่วยงานก่อนเพิ่มรายการครับ",
        type: "warning"
      });
      return;
    }
    tempSubEntries.push({
      id: generateId("slot"),
      department: dept,
      room
    });
    document.getElementById("subEntryDeptInput").value = "";
    document.getElementById("subEntryRoomInput").value = "";
    renderSubEntriesPreviewList();
  });

  document.getElementById("addNewDayEntryBtn")?.addEventListener("click", () => handleSaveDayEntry(false));
  document.getElementById("saveDayAndOpenCountBtn")?.addEventListener("click", () => handleSaveDayEntry(true));

  // Modal 2: จัดการรายชื่อครูผู้รับผิดชอบตรวจครุภัณฑ์
  document.getElementById("openAddTeacherModalBtn")?.addEventListener("click", () => {
    if (!canManageInspectors()) return;
    const modal = document.getElementById("adminAddTeacherModal");
    const searchInput = document.getElementById("searchSystemTeacherInput");
    if (searchInput) searchInput.value = "";
    if (modal) modal.style.display = "flex";
    renderAuthorizedTeachersModal();
  });
  document.getElementById("closeAddTeacherModalX")?.addEventListener("click", () => {
    document.getElementById("adminAddTeacherModal").style.display = "none";
  });
  document.getElementById("cancelAddTeacherModalBtn")?.addEventListener("click", () => {
    document.getElementById("adminAddTeacherModal").style.display = "none";
  });
  document.getElementById("searchSystemTeacherInput")?.addEventListener("input", renderAuthorizedTeachersModal);

  // Modal 3: ช่องนับของ
  document.getElementById("closeDetailedAssetModalX")?.addEventListener("click", () => {
    document.getElementById("detailedAssetItemsModal").style.display = "none";
  });
  document.getElementById("closeDetailedAssetModalBtn")?.addEventListener("click", () => {
    document.getElementById("detailedAssetItemsModal").style.display = "none";
  });
  document.getElementById("cancelEditAssetItemBtn")?.addEventListener("click", resetAssetItemEditorForm);
  document.getElementById("saveAssetItemToSlotBtn")?.addEventListener("click", handleSaveAssetItemToSlot);
  document.getElementById("assetTableSearchInput")?.addEventListener("input", renderDetailedAssetItemsTable);
  document.getElementById("exportSlotAssetCsvBtn")?.addEventListener("click", exportSingleSlotCsv);
  document.getElementById("printCurrentSlotA4Btn")?.addEventListener("click", () => openPrintPreviewModal("single"));

  const totalInput = document.getElementById("assetItemTotalInput");
  const usableInput = document.getElementById("assetItemUsableInput");
  const damagedInput = document.getElementById("assetItemDamagedInput");

  totalInput?.addEventListener("input", () => {
    const t = Math.max(0, Number(totalInput.value) || 0);
    if (usableInput && damagedInput) {
      usableInput.value = t;
      damagedInput.value = 0;
    }
  });

  usableInput?.addEventListener("input", () => {
    const t = Math.max(0, Number(totalInput?.value) || 0);
    const u = Math.min(t, Math.max(0, Number(usableInput.value) || 0));
    if (damagedInput) damagedInput.value = Math.max(0, t - u);
  });

  // Modal 4: ตัวอย่างก่อนพิมพ์ A4
  document.getElementById("closePrintPreviewModalX")?.addEventListener("click", () => {
    document.getElementById("printPreviewModal").style.display = "none";
  });
  document.getElementById("closePrintPreviewModalBtn")?.addEventListener("click", () => {
    document.getElementById("printPreviewModal").style.display = "none";
  });

  ["printSignerNameInput", "printSignerRoleInput", "printSignDateInput", "printExtraRemarkInput", "printSuggestionInput"].forEach(
    (id) => {
      document.getElementById(id)?.addEventListener("input", renderPrintSheets);
    }
  );

  document.getElementById("executeBrowserPrintBtn")?.addEventListener("click", async () => {
    if (printMode === "single" && canInspectItems()) {
      const { slot } = getActiveDayAndSlot();
      if (slot) {
        slot.signerName = document.getElementById("printSignerNameInput")?.value || "";
        slot.signerRole = document.getElementById("printSignerRoleInput")?.value || "ครูผู้รับผิดชอบตรวจครุภัณฑ์";
        slot.signDate = document.getElementById("printSignDateInput")?.value || "";
        slot.extraRemark = document.getElementById("printExtraRemarkInput")?.value || "";
        slot.suggestion = document.getElementById("printSuggestionInput")?.value || "";
        await saveYearScheduleDocument();
      }
    }

    const settingsModal = document.getElementById("settingsModal");
    if (settingsModal) {
      settingsModal.classList.remove("active");
      settingsModal.style.display = "none";
    }

    renderPrintSheets();
    window.print();
  });

  bindOfficialNotesEvents();
}

// ============================================================================
// 16. เริ่มต้นระบบเมื่อโหลดหน้าเว็บ
// ============================================================================
async function initAssetInspectionPage() {
  ensureImpersonationBanner();
  initSettingsModalBridge();
  bindAllUIEvents();

  await detectAssetInspectionServiceId();
  await initGlobalConfigListener();
  await initAssetInspectionMetaRealtime();
  await loadYearInspectionData(selectedYear);

  onAuthStateChanged(auth, async (user) => {
    // รอให้ Firebase Auth โหลดสถานะจาก IndexedDB เสร็จก่อน ไม่หลุดเซสชันตอนเปิดพรีวิวแท็บใหม่
    if (!isAssetAuthReady && typeof auth.authStateReady === "function") {
      isAssetAuthReady = true;
      try {
        await auth.authStateReady();
        user = auth.currentUser || user;
      } catch (e) {
        console.warn("authStateReady warning:", e);
      }
    }

    currentUser = user;
    currentUserProfile = null;

    if (user || isImpersonatingMode()) {
      if (user) {
        localStorage.setItem("isInspectorLoggedIn", "true");
      }
      startListeningSystemUsersRealtime();

      const identity = getEffectiveUserIdentity();
      const targetProfileUid = identity.isImpersonating && identity.uid ? identity.uid : user?.uid;

      if (targetProfileUid) {
        try {
          const userSnap = await getDoc(doc(db, "users", targetProfileUid));
          if (userSnap.exists()) {
            currentUserProfile = { docId: userSnap.id, uid: userSnap.id, ...userSnap.data() };
            if (!identity.isImpersonating && currentUserProfile.name) {
              localStorage.setItem("inspectorName", currentUserProfile.name);
            }
          }
        } catch (err) {
          console.warn("ดึงข้อมูลโปรไฟล์ผู้ใช้ไม่สำเร็จ:", err);
        }
      }
    }

    evaluateUserPermissions();
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initAssetInspectionPage);
} else {
  initAssetInspectionPage();
}