// ============================================================================
// js/settings_modal.js (v1.0.2)
// หน้าต่างตั้งค่าระบบและการแสดงผลมาตรฐานกลาง (แก้ไขลูปสลับธีมมืด/สว่าง)
// ============================================================================
import * as fbConfig from "./firebase-config.js";
import {
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  updateDoc,
  onSnapshot,
  arrayUnion,
  arrayRemove,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const { auth, db } = fbConfig;

const DEFAULT_PRIMARY_COLOR = "#319795";
const TITLE_PREFIXES = ["นาย", "นางสาว", "นาง", "ดร.", "ผศ.", "รศ.", "ศ."];

let currentUser = null;
let unsubscribeUserDoc = null;

// ตัวแปรควบคุมและป้องกันลูปสลับธีม
let isApplyingTheme = false;
let lockedThemeValue = null;
let themeLockUntil = 0;
let themeSyncObserver = null;

// ส่วนที่ 1: หมายเลขห้องที่ดูแล (เช่น 421)
let settingsAssignedRooms = [];
let hasNoAssignedRooms = false;
let allAvailableRooms = [];

// ส่วนที่ 2: ห้องเรียนที่อยู่หรือดูแล (เช่น HIT-2/1 จาก intern_class_rooms)
let settingsManagedClassRooms = [];
let initialLoadedClassRooms = [];
let allAvailableClassRooms = [];

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatRoomDisplayName(name) {
  if (!name) return "";
  const clean = String(name).trim();
  return clean.startsWith("ห้อง") ? clean : `ห้อง ${clean}`;
}

function isImpersonatingMode() {
  return localStorage.getItem("isImpersonating") === "true";
}

function isSubPage() {
  return window.location.pathname.includes("/pages/");
}

// ============================================================================
// 1. Custom Popup Alert / Confirm สำหรับหน้าต่างตั้งค่า
// ============================================================================
function ensureSettingsPopupStyle() {
  if (document.getElementById("sharedSettingsPopupStyle")) return;
  const style = document.createElement("style");
  style.id = "sharedSettingsPopupStyle";
  style.textContent = `
    .shared-settings-popup-overlay {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(10, 14, 22, 0.78);
      backdrop-filter: blur(5px);
      -webkit-backdrop-filter: blur(5px);
      z-index: 2147483647;
      align-items: center;
      justify-content: center;
      padding: 16px;
      font-family: 'Kanit', sans-serif;
    }
    .shared-settings-popup-overlay.active {
      display: flex !important;
    }
    .shared-settings-popup-card {
      background: #1a202c;
      color: #f7fafc;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 20px;
      width: 100%;
      max-width: 410px;
      padding: 26px 24px 22px;
      text-align: center;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6);
      animation: sharedSettingsPopupBounce 0.22s cubic-bezier(0.16, 1, 0.3, 1);
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    body:not(.dark-mode) .shared-settings-popup-card {
      background: #ffffff;
      color: #1e293b;
      border-color: #cbd5e1;
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.2);
    }
    @keyframes sharedSettingsPopupBounce {
      from { opacity: 0; transform: scale(0.9) translateY(10px); }
      to { opacity: 1; transform: scale(1) translateY(0); }
    }
    .shared-settings-popup-icon {
      width: 60px;
      height: 60px;
      border-radius: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 1.65rem;
      margin-bottom: 14px;
    }
    .shared-settings-popup-icon.success {
      background: rgba(49, 151, 149, 0.16);
      color: var(--primary-color, #319795);
      border: 1px solid rgba(49, 151, 149, 0.4);
    }
    .shared-settings-popup-icon.warning {
      background: rgba(245, 158, 11, 0.16);
      color: #f59e0b;
      border: 1px solid rgba(245, 158, 11, 0.4);
    }
    .shared-settings-popup-icon.danger {
      background: rgba(239, 68, 68, 0.16);
      color: #fc8181;
      border: 1px solid rgba(239, 68, 68, 0.4);
    }
    .shared-settings-popup-icon.info {
      background: rgba(56, 189, 248, 0.16);
      color: #38bdf8;
      border: 1px solid rgba(56, 189, 248, 0.4);
    }
    .shared-settings-popup-title {
      margin: 0 0 8px;
      font-size: 1.14rem;
      font-weight: 600;
    }
    .shared-settings-popup-msg {
      margin: 0 0 20px;
      font-size: 0.92rem;
      color: #a0aec0;
      line-height: 1.55;
      white-space: pre-line;
      word-break: break-word;
    }
    body:not(.dark-mode) .shared-settings-popup-msg {
      color: #64748b;
    }
    .shared-settings-popup-actions {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      width: 100%;
    }
    .shared-settings-popup-btn {
      flex: 1;
      padding: 10px 16px;
      border-radius: 12px;
      font-family: 'Kanit', sans-serif;
      font-size: 0.92rem;
      font-weight: 500;
      cursor: pointer;
      border: 1px solid transparent;
      transition: all 0.18s ease;
    }
    .shared-settings-popup-btn.primary {
      background: var(--primary-color, #319795);
      color: #ffffff;
    }
    .shared-settings-popup-btn.primary:hover {
      filter: brightness(1.08);
      transform: translateY(-1px);
    }
    .shared-settings-popup-btn.danger {
      background: #ef4444;
      color: #ffffff;
    }
    .shared-settings-popup-btn.outline {
      background: rgba(255, 255, 255, 0.06);
      color: inherit;
      border-color: rgba(148, 163, 184, 0.35);
    }
    body:not(.dark-mode) .shared-settings-popup-btn.outline {
      background: #f1f5f9;
      border-color: #cbd5e1;
    }
  `;
  document.head.appendChild(style);
}

function showSettingsPopup({
  title = "แจ้งเตือน",
  message = "",
  type = "info",
  confirmText = "ตกลง",
  cancelText = "",
  dangerConfirm = false
}) {
  if (typeof window.showCustomPopup === "function") {
    return window.showCustomPopup({
      title,
      message,
      type,
      confirmText,
      cancelText,
      dangerConfirm
    });
  }

  ensureSettingsPopupStyle();
  return new Promise((resolve) => {
    let overlay = document.getElementById("sharedSettingsPopupOverlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "sharedSettingsPopupOverlay";
      overlay.className = "shared-settings-popup-overlay";
      document.body.appendChild(overlay);
    }

    const iconMap = {
      success: "fa-circle-check",
      warning: "fa-triangle-exclamation",
      danger: "fa-circle-xmark",
      info: "fa-circle-info"
    };
    const iconCls = iconMap[type] || iconMap.info;

    overlay.innerHTML = `
      <div class="shared-settings-popup-card" role="dialog" aria-modal="true">
        <div class="shared-settings-popup-icon ${escapeHtml(type)}">
          <i class="fa-solid ${iconCls}"></i>
        </div>
        <h3 class="shared-settings-popup-title">${escapeHtml(title)}</h3>
        <p class="shared-settings-popup-msg">${escapeHtml(message)}</p>
        <div class="shared-settings-popup-actions">
          ${
            cancelText
              ? `<button type="button" class="shared-settings-popup-btn outline" id="sharedSettingsPopupCancelBtn">${escapeHtml(cancelText)}</button>`
              : ""
          }
          <button type="button" class="shared-settings-popup-btn ${dangerConfirm ? "danger" : "primary"}" id="sharedSettingsPopupConfirmBtn">
            ${escapeHtml(confirmText)}
          </button>
        </div>
      </div>
    `;

    overlay.classList.add("active");

    const closePopup = (result) => {
      overlay.classList.remove("active");
      document.removeEventListener("keydown", handleKeyDown);
      resolve(result);
    };

    const handleKeyDown = (e) => {
      if (e.key === "Escape") closePopup(false);
      else if (e.key === "Enter") {
        e.preventDefault();
        closePopup(true);
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    const confirmBtn = document.getElementById("sharedSettingsPopupConfirmBtn");
    const cancelBtn = document.getElementById("sharedSettingsPopupCancelBtn");

    if (confirmBtn) {
      confirmBtn.focus();
      confirmBtn.onclick = () => closePopup(true);
    }
    if (cancelBtn) {
      cancelBtn.onclick = () => closePopup(false);
    }
    overlay.onclick = (e) => {
      if (e.target === overlay && cancelText) closePopup(false);
    };
  });
}

function popupAlert(message, title = "แจ้งเตือน", type = "info") {
  const cleanMsg = String(message || "").replace(/^(⚠️|✅|❌|ℹ️|🔒)\s*/g, "");
  return showSettingsPopup({
    title,
    message: cleanMsg,
    type,
    confirmText: "ตกลง"
  });
}

function popupConfirm(message, title = "ยืนยันการดำเนินการ", confirmText = "ยืนยัน", dangerConfirm = false) {
  return showSettingsPopup({
    title,
    message,
    type: dangerConfirm ? "danger" : "warning",
    confirmText,
    cancelText: "ยกเลิก",
    dangerConfirm
  });
}

function blockImpersonationWrite(actionLabel = "เพิ่ม แก้ไข หรือลบข้อมูล") {
  if (!isImpersonatingMode()) return false;
  popupAlert(
    `ไม่สามารถ${actionLabel}ในนามบัญชีผู้ใช้นี้ได้ครับ`,
    "โหมดเข้าดูในฐานะผู้ใช้อื่น (ดูได้อย่างเดียว)",
    "warning"
  );
  return true;
}

// ============================================================================
// 2. CSS & HTML Template ของหน้าต่างตั้งค่า (เหมือนหน้าหลัก 100%)
// ============================================================================
function injectSettingsModalStyles() {
  if (document.getElementById("sharedSettingsModalStyles")) return;
  const style = document.createElement("style");
  style.id = "sharedSettingsModalStyles";
  style.textContent = `
    :root {
      --primary-color: #319795;
      --primary-glow: rgba(49, 151, 149, 0.28);
      --modal-bg: #ffffff;
      --modal-text: #2d3748;
      --modal-list-bg: #f8fafc;
      --modal-border: rgba(0, 0, 0, 0.1);
      --nav-icon: #64748b;
    }

    body.dark-mode {
      --modal-bg: #1a202c;
      --modal-text: #e2e8f0;
      --modal-list-bg: rgba(0, 0, 0, 0.28);
      --modal-border: rgba(255, 255, 255, 0.1);
      --nav-icon: #a0aec0;
    }

    #settingsModal.modal-overlay {
      position: fixed;
      inset: 0;
      background-color: rgba(11, 17, 26, 0.74);
      backdrop-filter: blur(4px);
      -webkit-backdrop-filter: blur(4px);
      padding: 12px;
      z-index: 2147483000 !important;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.25s ease;
      display: none;
      align-items: center;
      justify-content: center;
      font-family: 'Kanit', sans-serif;
    }

    #settingsModal.modal-overlay.active,
    #settingsModal.modal-overlay[style*="display: flex"] {
      opacity: 1 !important;
      pointer-events: auto !important;
      display: flex !important;
    }

    #settingsModal .modal-card {
      background-color: var(--modal-bg);
      border: 1px solid var(--modal-border);
      border-radius: 16px;
      width: 92%;
      max-width: 520px;
      max-height: 90vh;
      overflow-y: auto;
      padding: 20px;
      color: var(--modal-text);
      box-shadow: 0 20px 45px rgba(0, 0, 0, 0.35);
      transform: translateY(16px);
      transition: transform 0.25s ease, background-color 0.35s ease, color 0.35s ease, border-color 0.35s ease;
      box-sizing: border-box;
      text-align: left;
    }

    #settingsModal.modal-overlay.active .modal-card,
    #settingsModal.modal-overlay[style*="display: flex"] .modal-card {
      transform: translateY(0);
    }

    #settingsModal .modal-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--modal-border);
    }

    #settingsModal .modal-header h2 {
      margin: 0;
      font-size: 1.08rem;
      font-weight: 600;
      color: var(--modal-text);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    #settingsModal .modal-close-btn {
      background: none;
      border: none;
      font-size: 1.5rem;
      line-height: 1;
      cursor: pointer;
      color: var(--nav-icon);
      transition: color 0.2s ease;
      padding: 0 4px;
    }

    #settingsModal .modal-close-btn:hover {
      color: #e53e3e;
    }

    #settingsModal .modal-body {
      padding: 4px 0 0 0;
    }

    #settingsModal .settings-status-box {
      background-color: var(--modal-list-bg);
      border: 1px solid var(--modal-border);
      border-radius: 10px;
      padding: 10px 12px;
      margin-bottom: 15px;
      font-size: 0.85rem;
      display: flex;
      align-items: center;
      gap: 8px;
      color: var(--modal-text);
    }

    #settingsModal .settings-label {
      font-size: 0.85rem;
      font-weight: 500;
      color: var(--modal-text);
      display: block;
    }

    #settingsModal .settings-input {
      padding: 7px 10px;
      border-radius: 8px;
      border: 1px solid var(--modal-border);
      background-color: var(--modal-list-bg);
      color: var(--modal-text);
      font-family: 'Kanit', sans-serif;
      font-size: 0.86rem;
      outline: none;
      box-sizing: border-box;
      transition: border-color 0.2s ease, background-color 0.35s ease, color 0.35s ease;
    }

    #settingsModal .settings-input:focus {
      border-color: var(--primary-color);
    }

    #settingsModal .settings-option-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background-color: var(--modal-list-bg);
      padding: 9px 12px;
      border-radius: 10px;
      border: 1px solid var(--modal-border);
      color: var(--modal-text);
    }

    #settingsModal .settings-reset-btn {
      width: 100%;
      background: none;
      border: 1px dashed var(--modal-border);
      color: var(--nav-icon);
      padding: 7px;
      border-radius: 8px;
      font-size: 0.8rem;
      cursor: pointer;
      font-family: 'Kanit', sans-serif;
      margin-top: 2px;
      transition: color 0.2s ease, border-color 0.2s ease;
    }

    #settingsModal .settings-reset-btn:hover {
      color: var(--primary-color);
      border-color: var(--primary-color);
    }

    #settingsModal .version-badge {
      font-size: 0.78rem;
      color: var(--nav-icon);
      background-color: var(--modal-list-bg);
      border: 1px solid var(--modal-border);
      padding: 3px 10px;
      border-radius: 12px;
    }

    #settingsModal .modal-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-top: 16px;
      padding-top: 12px;
      border-top: 1px solid var(--modal-border);
    }

    #settingsModal .btn {
      padding: 8px 14px;
      border-radius: 10px;
      border: none;
      font-family: 'Kanit', sans-serif;
      font-size: 0.9rem;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      text-decoration: none;
      transition: transform 0.2s ease, filter 0.2s ease, border-color 0.2s ease;
    }

    #settingsModal .btn-primary {
      background-color: var(--primary-color);
      color: #ffffff;
      box-shadow: 0 4px 12px var(--primary-glow);
    }

    #settingsModal .btn-primary:hover {
      filter: brightness(1.06);
    }

    #settingsModal .btn-secondary {
      background-color: var(--modal-list-bg);
      color: var(--modal-text);
      border: 1px solid var(--modal-border);
    }

    #settingsModal .btn-secondary:hover {
      border-color: var(--primary-color);
    }

    @media (max-width: 576px) {
      #settingsModal .modal-card {
        max-width: 100%;
        padding: 16px;
      }
    }
  `;
  document.head.appendChild(style);
}

function buildSettingsModalMarkup() {
  const portalShortcutHtml = isSubPage()
    ? `
      <a href="../index.html" class="btn btn-secondary" style="width: 100%; margin-top: 2px; font-size: 0.84rem; padding: 8px 12px;">
        <i class="fa-solid fa-house"></i> กลับหน้าหลัก Portal รวมบริการ
      </a>
    `
    : "";

  return `
    <div class="modal-overlay" id="settingsModal" data-shared-settings="v1.0.2" style="display: none;">
      <div class="modal-card" style="max-width: 520px; width: 92%;">
        
        <div class="modal-header">
          <h2>
            <i class="fa-solid fa-sliders" style="color: var(--primary-color, #319795);"></i>
            <span>ตั้งค่าระบบและการแสดงผล</span>
          </h2>
          <button class="modal-close-btn" id="closeSettingsModal" type="button" aria-label="ปิดหน้าต่าง">&times;</button>
        </div>

        <div class="modal-body" style="padding-top: 4px;">
          
          <div class="settings-status-box">
            <i class="fa-solid fa-user-circle" style="font-size: 1.2rem; color: var(--nav-icon);"></i>
            <span>สถานะปัจจุบัน: <strong id="settingsUserRoleText" style="color: #38bdf8;">กำลังโหลด...</strong></span>
          </div>

          <!-- 1. ส่วนตั้งค่าข้อมูลส่วนตัว ชั้นเรียนของตัวเอง และห้องที่ดูแล -->
          <div id="nameSettingContainer" style="display: none; flex-direction: column; gap: 10px; margin-bottom: 15px; border-bottom: 1px dashed var(--modal-border); padding-bottom: 15px;">
            <label class="settings-label">ข้อมูลโปรไฟล์ผู้ใช้งาน</label>
            <div style="display: flex; gap: 8px;">
              <select id="profileTitleSelect" class="settings-input" style="width: auto; min-width: 82px;">
                <option value="นาย">นาย</option>
                <option value="นางสาว">นางสาว</option>
                <option value="นาง">นาง</option>
                <option value="ดร.">ดร.</option>
                <option value="ผศ.">ผศ.</option>
                <option value="รศ.">รศ.</option>
                <option value="ศ.">ศ.</option>
              </select>
              <input type="text" id="profileNameInput" class="settings-input" placeholder="ชื่อ-นามสกุล" style="flex: 1;">
            </div>

            <!-- ชั้นเรียนของตัวเอง (สังกัดของผู้ใช้งาน เช่น HIT-2/1, ปวช.2/1) -->
            <div style="background: var(--modal-list-bg); border: 1px solid var(--modal-border); border-radius: 10px; padding: 10px 12px; margin-top: 2px;">
              <label for="profileOwnClassInput" class="settings-label" style="margin-bottom: 6px;">
                <i class="fa-solid fa-graduation-cap" style="color: var(--primary-color, #319795); margin-right: 4px;"></i>
                ชั้นเรียนของตัวเอง <span style="font-size: 0.78rem; color: var(--nav-icon); font-weight: 400;">(เช่น HIT-2/1, ปวช.2/1 - ไม่บังคับ)</span>
              </label>
              <input type="text" id="profileOwnClassInput" class="settings-input" placeholder="พิมพ์ชั้นเรียนของตัวเอง หรือกดเลือกด้านล่าง" style="width: 100%;">
              <div style="margin-top: 6px;">
                <span style="font-size: 0.75rem; color: var(--nav-icon); display: block; margin-bottom: 4px;">เลือกชั้นเรียนของตัวเองด่วน:</span>
                <div id="ownClassQuickContainer" style="display: flex; flex-wrap: wrap; gap: 4px;"></div>
              </div>
            </div>

            <!-- ส่วนที่ 1: หมายเลขห้องที่ดูแล (ระบบตรวจห้อง เช่น 421) -->
            <div style="background: var(--modal-list-bg); border: 1px solid var(--modal-border); border-radius: 10px; padding: 10px 12px;">
              <label class="settings-label" style="margin-bottom: 6px;">
                <i class="fa-solid fa-door-closed" style="color: var(--primary-color, #319795); margin-right: 4px;"></i>
                หมายเลขห้องที่ดูแล <span style="font-size: 0.78rem; color: var(--nav-icon); font-weight: 400;">(เช่น 421 - ไม่บังคับ)</span>
              </label>
              <div style="display: flex; gap: 6px;">
                <input type="text" id="settingsRoomInput" class="settings-input" placeholder="เช่น 421 หรือพิมพ์เลขห้องเพิ่ม" style="flex: 1;">
                <button id="settingsAddRoomBtn" type="button" class="btn btn-primary" style="padding: 6px 12px; font-size: 0.85rem; white-space: nowrap;">+ เพิ่ม</button>
              </div>
              
              <div id="settingsRoomChips" style="display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px;"></div>
              
              <div style="margin-top: 6px;">
                <span style="font-size: 0.75rem; color: var(--nav-icon); display: block; margin-bottom: 4px;">เลือกหมายเลขห้องที่มีในระบบด่วน:</span>
                <div id="availableRoomChipsContainer" style="display: flex; flex-wrap: wrap; gap: 4px;"></div>
              </div>
            </div>

            <!-- ส่วนที่ 2: ห้องเรียนที่อยู่หรือดูแล (ระบบนักศึกษาฝึกงาน เช่น HIT-2/1) -->
            <div style="background: var(--modal-list-bg); border: 1px solid var(--modal-border); border-radius: 10px; padding: 10px 12px;">
              <label class="settings-label" style="margin-bottom: 4px;">
                <i class="fa-solid fa-chalkboard-user" style="color: var(--primary-color, #319795); margin-right: 4px;"></i>
                ห้องเรียนที่อยู่หรือดูแล <span style="font-size: 0.78rem; color: var(--nav-icon); font-weight: 400;">(เช่น HIT-2/1 - กดเลือกห้องเรียน)</span>
              </label>
              <div id="settingsClassRoomsContainer" style="display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px;"></div>
            </div>

            <button id="saveProfileNameBtn" type="button" class="btn btn-primary" style="margin-top: 6px; width: 100%; padding: 9px;">
              <i class="fa-solid fa-floppy-disk"></i> บันทึกข้อมูลส่วนตัว
            </button>
          </div>

          <!-- 2. ส่วนตั้งค่าธีมและสี -->
          <div style="display: flex; flex-direction: column; gap: 10px;">
            <label class="settings-label">การแสดงผลและธีม (Appearance)</label>
            
            <div class="settings-option-row">
              <span style="font-size: 0.85rem;">สลับธีมมืด / สว่าง</span>
              <button id="modalThemeToggleBtn" type="button" class="btn btn-secondary" style="padding: 5px 12px; font-size: 0.8rem;">สลับธีม</button>
            </div>

            <div class="settings-option-row">
              <span style="font-size: 0.85rem;">เลือกโทนสีหลัก (Primary Color)</span>
              <input type="color" id="primaryColorPicker" value="#319795" style="border: none; background: none; width: 32px; height: 32px; cursor: pointer;">
            </div>

            <button id="resetThemeBtn" type="button" class="settings-reset-btn">
              <i class="fa-solid fa-rotate-left"></i> รีเซ็ตเป็นค่าเริ่มต้น
            </button>

            ${portalShortcutHtml}
          </div>

        </div>

        <div class="modal-footer">
          <span id="appVersionBadge" class="version-badge">v1.0.2</span>
          <button id="saveSettingsBtn" type="button" class="btn btn-primary" style="padding: 6px 16px; font-size: 0.85rem;">
            บันทึกและปิด
          </button>
        </div>

      </div>
    </div>
  `;
}

// ลบหน้าต่างตั้งค่าระบบตัวเก่าที่ฝังอยู่ในหน้าย่อยทั้งหมดออก
function removeLegacySettingsModals() {
  document.querySelectorAll(".modal-overlay, .modal, [id*='setting' i][id*='modal' i]").forEach((el) => {
    if (el.getAttribute("data-shared-settings") === "v1.0.2") return;
    const text = el.textContent || "";
    if (
      el.id === "settingsModal" ||
      (text.includes("ตั้งค่าระบบ") && (text.includes("โหมดการแสดงผล") || text.includes("ทางลัดระบบ")))
    ) {
      el.remove();
    }
  });
}

function ensureSettingsModalInjected() {
  injectSettingsModalStyles();
  removeLegacySettingsModals();

  const existing = document.querySelector('#settingsModal[data-shared-settings="v1.0.2"]');
  if (existing) return;

  if (document.body) {
    document.body.insertAdjacentHTML("beforeend", buildSettingsModalMarkup());
  }
}

// ============================================================================
// 3. การจัดการข้อมูลชั้นเรียน / หมายเลขห้อง / ห้องเรียนที่อยู่หรือดูแล
// ============================================================================
function renderOwnClassQuickButtons() {
  const profileOwnClassInput = document.getElementById("profileOwnClassInput");
  const ownClassQuickContainer = document.getElementById("ownClassQuickContainer");
  if (!ownClassQuickContainer) return;

  const readOnly = isImpersonatingMode();
  const currentOwnClass = (profileOwnClassInput?.value || "").trim();
  const isNoneSelected = !currentOwnClass;

  const noneBtnHtml = `
    <button type="button" id="noOwnClassQuickBtn" ${readOnly ? "disabled" : ""} style="
      padding: 5px 12px;
      border-radius: 20px;
      font-size: 0.8rem;
      cursor: ${readOnly ? "not-allowed" : "pointer"};
      opacity: ${readOnly ? "0.65" : "1"};
      transition: all 0.2s;
      border: 1px solid ${isNoneSelected ? "var(--primary-color, #319795)" : "var(--modal-border)"};
      background: ${isNoneSelected ? "var(--primary-color, #319795)" : "var(--modal-bg)"};
      color: ${isNoneSelected ? "#fff" : "var(--modal-text)"};
      font-weight: ${isNoneSelected ? "600" : "normal"};
      margin: 2px;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    ">
      ${isNoneSelected ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-ban"></i>'} ไม่มีชั้นเรียน / ไม่ระบุ
    </button>
  `;

  const classButtonsHtml = allAvailableClassRooms
    .map((cr) => {
      const isSelected = currentOwnClass === cr.name;
      return `
        <button type="button" class="quick-own-class-btn" data-own-class="${escapeHtml(cr.name)}" ${readOnly ? "disabled" : ""} style="
          padding: 5px 12px;
          border-radius: 20px;
          font-size: 0.8rem;
          cursor: ${readOnly ? "not-allowed" : "pointer"};
          opacity: ${readOnly ? "0.65" : "1"};
          transition: all 0.2s;
          border: 1px solid ${isSelected ? "var(--primary-color, #319795)" : "var(--modal-border)"};
          background: ${isSelected ? "var(--primary-color, #319795)" : "var(--modal-bg)"};
          color: ${isSelected ? "#fff" : "var(--modal-text)"};
          font-weight: ${isSelected ? "600" : "normal"};
          margin: 2px;
          display: inline-flex;
          align-items: center;
          gap: 5px;
        ">
          ${isSelected ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-graduation-cap" style="opacity: 0.75;"></i>'}${escapeHtml(cr.name)}
        </button>
      `;
    })
    .join("");

  ownClassQuickContainer.innerHTML = noneBtnHtml + classButtonsHtml;

  if (!readOnly) {
    const noneBtn = document.getElementById("noOwnClassQuickBtn");
    if (noneBtn) {
      noneBtn.onclick = () => {
        if (blockImpersonationWrite("แก้ไขชั้นเรียนของตัวเอง")) return;
        if (profileOwnClassInput) profileOwnClassInput.value = "";
        renderOwnClassQuickButtons();
      };
    }

    ownClassQuickContainer.querySelectorAll(".quick-own-class-btn").forEach((btn) => {
      btn.onclick = () => {
        if (blockImpersonationWrite("แก้ไขชั้นเรียนของตัวเอง")) return;
        const crName = btn.getAttribute("data-own-class") || "";
        if (profileOwnClassInput) {
          profileOwnClassInput.value = profileOwnClassInput.value.trim() === crName ? "" : crName;
        }
        renderOwnClassQuickButtons();
      };
    });
  }
}

function renderSettingsRoomChips() {
  const settingsRoomChips = document.getElementById("settingsRoomChips");
  if (!settingsRoomChips) return;

  const readOnly = isImpersonatingMode();

  if (settingsAssignedRooms.length === 0) {
    hasNoAssignedRooms = true;
    settingsRoomChips.innerHTML = `
      <div class="room-chip no-room-chip" style="background: rgba(148, 163, 184, 0.14); color: var(--modal-text); border: 1px solid rgba(148, 163, 184, 0.35); padding: 5px 12px; border-radius: 20px; font-size: 0.82rem; display: inline-flex; align-items: center; gap: 6px; font-weight: 500; margin: 2px;">
        <i class="fa-solid fa-ban" style="color: var(--nav-icon);"></i>
        <span>ไม่มีหมายเลขห้องที่ดูแล</span>
      </div>
    `;
  } else {
    hasNoAssignedRooms = false;
    settingsRoomChips.innerHTML = settingsAssignedRooms
      .map(
        (room, index) => `
      <div class="room-chip" style="background: var(--primary-color, #319795); color: #fff; padding: 5px 12px; border-radius: 20px; font-size: 0.82rem; display: inline-flex; align-items: center; gap: 6px; font-weight: 500; margin: 2px;">
        <span>${escapeHtml(formatRoomDisplayName(room))}</span>
        ${readOnly ? "" : `<i class="fa-solid fa-xmark remove-room-btn" data-index="${index}" style="cursor: pointer; color: #feebc8;"></i>`}
      </div>
    `
      )
      .join("");

    if (!readOnly) {
      settingsRoomChips.querySelectorAll(".remove-room-btn").forEach((btn) => {
        btn.onclick = (e) => {
          if (blockImpersonationWrite("ลบหมายเลขห้องที่ดูแล")) return;
          const index = parseInt(e.target.getAttribute("data-index"), 10);
          settingsAssignedRooms.splice(index, 1);
          if (settingsAssignedRooms.length === 0) {
            hasNoAssignedRooms = true;
          }
          renderSettingsRoomChips();
          renderAvailableRoomQuickSelect();
        };
      });
    }
  }

  renderAvailableRoomQuickSelect();
}

function renderAvailableRoomQuickSelect() {
  const availableRoomChipsContainer = document.getElementById("availableRoomChipsContainer");
  if (!availableRoomChipsContainer) return;

  const readOnly = isImpersonatingMode();
  const isNoRoomActive = hasNoAssignedRooms || settingsAssignedRooms.length === 0;

  let html = `
    <button type="button" id="noAssignedRoomsQuickBtn" ${readOnly ? "disabled" : ""} style="
      padding: 5px 12px;
      border-radius: 20px;
      font-size: 0.8rem;
      cursor: ${readOnly ? "not-allowed" : "pointer"};
      opacity: ${readOnly ? "0.65" : "1"};
      transition: all 0.2s;
      border: 1px solid ${isNoRoomActive ? "var(--primary-color, #319795)" : "var(--modal-border)"};
      background: ${isNoRoomActive ? "var(--primary-color, #319795)" : "var(--modal-bg)"};
      color: ${isNoRoomActive ? "#fff" : "var(--modal-text)"};
      font-weight: ${isNoRoomActive ? "600" : "normal"};
      margin: 2px;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    ">
      ${isNoRoomActive ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-ban"></i>'} ไม่มีหมายเลขห้อง
    </button>
  `;

  if (allAvailableRooms.length === 0) {
    html +=
      '<span style="font-size: 0.78rem; color: var(--nav-icon); display: block; width: 100%; margin-top: 4px;">ยังไม่มีรายการหมายเลขห้องในระบบ สามารถพิมพ์เลขห้องด้านบนแล้วกดเพิ่มได้เลย</span>';
  } else {
    allAvailableRooms.forEach((roomNum) => {
      const displayName = formatRoomDisplayName(roomNum);
      const isSelected =
        !isNoRoomActive &&
        (settingsAssignedRooms.includes(roomNum) || settingsAssignedRooms.includes(displayName));

      html += `
        <button type="button" class="quick-room-btn ${isSelected ? "selected" : ""}" data-room="${escapeHtml(roomNum)}" ${readOnly ? "disabled" : ""} style="
          padding: 5px 12px;
          border-radius: 20px;
          font-size: 0.8rem;
          cursor: ${readOnly ? "not-allowed" : "pointer"};
          opacity: ${readOnly ? "0.65" : "1"};
          transition: all 0.2s;
          border: 1px solid ${isSelected ? "var(--primary-color, #319795)" : "var(--modal-border)"};
          background: ${isSelected ? "var(--primary-color, #319795)" : "var(--modal-bg)"};
          color: ${isSelected ? "#fff" : "var(--modal-text)"};
          font-weight: ${isSelected ? "600" : "normal"};
          margin: 2px;
        ">
          ${isSelected ? '<i class="fa-solid fa-check" style="margin-right: 3px;"></i>' : "+ "}${escapeHtml(displayName)}
        </button>
      `;
    });
  }

  availableRoomChipsContainer.innerHTML = html;

  if (!readOnly) {
    const noRoomBtn = document.getElementById("noAssignedRoomsQuickBtn");
    if (noRoomBtn) {
      noRoomBtn.onclick = () => {
        if (blockImpersonationWrite("แก้ไขหมายเลขห้องที่ดูแล")) return;
        hasNoAssignedRooms = true;
        settingsAssignedRooms = [];
        renderSettingsRoomChips();
      };
    }

    availableRoomChipsContainer.querySelectorAll(".quick-room-btn").forEach((btn) => {
      btn.onclick = () => {
        if (blockImpersonationWrite("แก้ไขหมายเลขห้องที่ดูแล")) return;
        const roomNum = btn.getAttribute("data-room");
        const index = settingsAssignedRooms.indexOf(roomNum);

        hasNoAssignedRooms = false;
        if (index > -1) {
          settingsAssignedRooms.splice(index, 1);
          if (settingsAssignedRooms.length === 0) {
            hasNoAssignedRooms = true;
          }
        } else {
          settingsAssignedRooms.push(roomNum);
        }

        renderSettingsRoomChips();
      };
    });
  }
}

async function fetchAvailableRoomsList() {
  const collected = new Set();

  try {
    const templateDoc = await getDoc(doc(db, "settings", "room_template"));
    if (templateDoc.exists() && templateDoc.data().rooms) {
      const rawRooms = templateDoc.data().rooms;
      if (Array.isArray(rawRooms)) {
        rawRooms.forEach((r) => {
          const rawName = typeof r === "string" ? r : r?.name || r?.roomName || "";
          const clean = String(rawName).replace(/^ห้อง\s*/g, "").trim();
          if (clean) collected.add(clean);
        });
      } else if (typeof rawRooms === "object") {
        Object.entries(rawRooms).forEach(([key, r]) => {
          const rawName = typeof r === "string" ? r : r?.name || r?.roomName || key || "";
          const clean = String(rawName).replace(/^ห้อง\s*/g, "").trim();
          if (clean) collected.add(clean);
        });
      }
    }
  } catch (_) {}

  try {
    const roomsSnap = await getDocs(collection(db, "rooms"));
    roomsSnap.forEach((d) => {
      const data = d.data() || {};
      const clean = String(data.name || data.roomName || d.id || "")
        .replace(/^ห้อง\s*/g, "")
        .trim();
      if (clean) collected.add(clean);
    });
  } catch (_) {}

  allAvailableRooms = Array.from(collected).sort((a, b) => {
    const numA = parseInt(a.match(/\d+/)?.[0] || "0", 10);
    const numB = parseInt(b.match(/\d+/)?.[0] || "0", 10);
    return numA !== numB ? numA - numB : a.localeCompare(b, "th");
  });

  renderAvailableRoomQuickSelect();
}

async function addSettingsRoom() {
  if (blockImpersonationWrite("เพิ่มหมายเลขห้องที่ดูแล")) return;
  const settingsRoomInput = document.getElementById("settingsRoomInput");
  if (!settingsRoomInput) return;
  const roomVal = settingsRoomInput.value.trim().replace(/^ห้อง\s*/g, "");
  if (!roomVal) {
    await popupAlert("กรุณากรอกหมายเลขห้องก่อนกดเพิ่มครับ", "ยังไม่ได้กรอกหมายเลขห้อง", "warning");
    return;
  }
  if (settingsAssignedRooms.includes(roomVal)) {
    await popupAlert(`หมายเลขห้อง ${roomVal} ถูกเพิ่มไว้แล้วครับ`, "ข้อมูลซ้ำ", "warning");
    return;
  }
  hasNoAssignedRooms = false;
  settingsAssignedRooms.push(roomVal);
  settingsRoomInput.value = "";
  renderSettingsRoomChips();
}

function renderSettingsClassRoomsButtons() {
  const settingsClassRoomsContainer = document.getElementById("settingsClassRoomsContainer");
  if (!settingsClassRoomsContainer) return;

  const readOnly = isImpersonatingMode();
  const isNoClassRoomSelected = settingsManagedClassRooms.length === 0;

  const noClassRoomBtnHtml = `
    <button type="button" id="noManagedClassRoomQuickBtn" ${readOnly ? "disabled" : ""} style="
      padding: 5px 12px;
      border-radius: 20px;
      font-size: 0.8rem;
      cursor: ${readOnly ? "not-allowed" : "pointer"};
      opacity: ${readOnly ? "0.65" : "1"};
      transition: all 0.2s;
      border: 1px solid ${isNoClassRoomSelected ? "var(--primary-color, #319795)" : "var(--modal-border)"};
      background: ${isNoClassRoomSelected ? "var(--primary-color, #319795)" : "var(--modal-bg)"};
      color: ${isNoClassRoomSelected ? "#fff" : "var(--modal-text)"};
      font-weight: ${isNoClassRoomSelected ? "600" : "normal"};
      margin: 2px;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    ">
      ${isNoClassRoomSelected ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-ban"></i>'} ไม่มีห้องเรียนที่อยู่หรือดูแล
    </button>
  `;

  const classRoomButtonsHtml = allAvailableClassRooms
    .map((cr) => {
      const isSelected = settingsManagedClassRooms.includes(cr.name);
      return `
        <button type="button" class="quick-classroom-btn" data-cr-name="${escapeHtml(cr.name)}" ${readOnly ? "disabled" : ""} style="
          padding: 5px 12px;
          border-radius: 20px;
          font-size: 0.8rem;
          cursor: ${readOnly ? "not-allowed" : "pointer"};
          opacity: ${readOnly ? "0.65" : "1"};
          transition: all 0.2s;
          border: 1px solid ${isSelected ? "var(--primary-color, #319795)" : "var(--modal-border)"};
          background: ${isSelected ? "var(--primary-color, #319795)" : "var(--modal-bg)"};
          color: ${isSelected ? "#fff" : "var(--modal-text)"};
          font-weight: ${isSelected ? "600" : "normal"};
          margin: 2px;
          display: inline-flex;
          align-items: center;
          gap: 5px;
        ">
          ${isSelected ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-door-open" style="opacity: 0.75;"></i>'}${escapeHtml(cr.name)}
        </button>
      `;
    })
    .join("");

  if (allAvailableClassRooms.length === 0 && settingsManagedClassRooms.length === 0) {
    settingsClassRoomsContainer.innerHTML = `${noClassRoomBtnHtml}<span style="font-size: 0.78rem; color: var(--nav-icon); align-self: center; margin-left: 4px;">(ยังไม่มีรายการห้องเรียนในระบบ)</span>`;
  } else {
    settingsClassRoomsContainer.innerHTML = noClassRoomBtnHtml + classRoomButtonsHtml;
  }

  if (!readOnly) {
    const noCrBtn = document.getElementById("noManagedClassRoomQuickBtn");
    if (noCrBtn) {
      noCrBtn.onclick = () => {
        if (blockImpersonationWrite("แก้ไขห้องเรียนที่อยู่หรือดูแล")) return;
        settingsManagedClassRooms = [];
        renderSettingsClassRoomsButtons();
      };
    }

    settingsClassRoomsContainer.querySelectorAll(".quick-classroom-btn").forEach((btn) => {
      btn.onclick = () => {
        if (blockImpersonationWrite("แก้ไขห้องเรียนที่อยู่หรือดูแล")) return;
        const crName = btn.getAttribute("data-cr-name");
        const idx = settingsManagedClassRooms.indexOf(crName);
        if (idx > -1) {
          settingsManagedClassRooms.splice(idx, 1);
        } else {
          settingsManagedClassRooms.push(crName);
        }
        renderSettingsClassRoomsButtons();
      };
    });
  }
}

async function fetchAvailableClassRoomsList() {
  const classRoomsMap = new Map();

  try {
    const internRoomsSnap = await getDocs(collection(db, "intern_class_rooms"));
    internRoomsSnap.forEach((d) => {
      const data = d.data() || {};
      const cleanName = String(data.name || data.roomName || "").trim();
      if (cleanName && !classRoomsMap.has(cleanName)) {
        classRoomsMap.set(cleanName, {
          id: d.id,
          name: cleanName,
          department: String(data.department || "").trim(),
          advisorUids: Array.isArray(data.advisorUids) ? data.advisorUids : []
        });
      }
    });
  } catch (err) {
    console.warn("Could not load intern_class_rooms:", err.message);
  }

  settingsManagedClassRooms.forEach((crName) => {
    if (crName && !classRoomsMap.has(crName)) {
      classRoomsMap.set(crName, { id: "", name: crName, department: "", advisorUids: [] });
    }
  });

  allAvailableClassRooms = Array.from(classRoomsMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name, "th", { numeric: true })
  );

  renderOwnClassQuickButtons();
  renderSettingsClassRoomsButtons();
}

async function syncSettingsClassRoomsToFirestore(uid, oldDisplayName, newDisplayName, selectedClassRoomNames = []) {
  if (!uid) return;

  if (allAvailableClassRooms.length === 0) {
    await fetchAvailableClassRoomsList();
  }

  const selectedSet = new Set(selectedClassRoomNames);

  for (const cr of allAvailableClassRooms) {
    if (!cr.id) continue;

    const isNowSelected = selectedSet.has(cr.name);
    const wasPreviouslyLinked =
      initialLoadedClassRooms.includes(cr.name) ||
      (Array.isArray(cr.advisorUids) && cr.advisorUids.includes(uid));

    try {
      const docRef = doc(db, "intern_class_rooms", cr.id);
      if (isNowSelected) {
        if (oldDisplayName && oldDisplayName !== newDisplayName) {
          await updateDoc(docRef, {
            advisorNames: arrayRemove(oldDisplayName)
          }).catch(() => {});
        }
        const payload = {
          advisorUids: arrayUnion(uid),
          updatedAt: serverTimestamp()
        };
        if (newDisplayName) {
          payload.advisorNames = arrayUnion(newDisplayName);
        }
        await updateDoc(docRef, payload);
      } else if (wasPreviouslyLinked) {
        const namesToRemove = [newDisplayName, oldDisplayName].filter(Boolean);
        const payload = {
          advisorUids: arrayRemove(uid),
          updatedAt: serverTimestamp()
        };
        if (namesToRemove.length > 0) {
          payload.advisorNames = arrayRemove(...namesToRemove);
        }
        await updateDoc(docRef, payload);
      }
    } catch (err) {
      console.warn(`Sync intern_class_rooms (${cr.name}) warning:`, err.message);
    }
  }
}

// ============================================================================
// 4. อัปเดตสถานะผู้ใช้และการแสดงผลใน Modal
// ============================================================================
function updateSettingsModalAuthUI() {
  const settingsUserRoleText = document.getElementById("settingsUserRoleText");
  const nameSettingContainer = document.getElementById("nameSettingContainer");
  const profileTitleSelect = document.getElementById("profileTitleSelect");
  const profileNameInput = document.getElementById("profileNameInput");
  const profileOwnClassInput = document.getElementById("profileOwnClassInput");
  const settingsRoomInput = document.getElementById("settingsRoomInput");
  const settingsAddRoomBtn = document.getElementById("settingsAddRoomBtn");
  const saveProfileNameBtn = document.getElementById("saveProfileNameBtn");

  const isInspectorLoggedIn = localStorage.getItem("isInspectorLoggedIn") === "true";
  const fullName = localStorage.getItem("inspectorName") || localStorage.getItem("username") || "ผู้ตรวจสอบ";
  const userRole = localStorage.getItem("userRole") || "guest";
  const isApproved = localStorage.getItem("isApproved") === "true";
  const savedOwnClass = localStorage.getItem("ownClass") || "";
  const impersonating = isImpersonatingMode();

  if (profileOwnClassInput) {
    profileOwnClassInput.value = savedOwnClass;
    profileOwnClassInput.disabled = impersonating;
    renderOwnClassQuickButtons();
  }

  try {
    const savedRooms = JSON.parse(localStorage.getItem("assignedRooms") || "[]");
    if (Array.isArray(savedRooms)) {
      settingsAssignedRooms = [...savedRooms];
      hasNoAssignedRooms = savedRooms.length === 0;
      renderSettingsRoomChips();
    }
  } catch (_) {}

  try {
    const savedClassRooms = JSON.parse(localStorage.getItem("managedClassRooms") || "[]");
    if (Array.isArray(savedClassRooms)) {
      settingsManagedClassRooms = [...savedClassRooms];
      renderSettingsClassRoomsButtons();
    }
  } catch (_) {}

  if (isInspectorLoggedIn) {
    if (settingsUserRoleText) {
      if (impersonating) {
        settingsUserRoleText.textContent = `${fullName} (โหมดดูสิทธิ์ - แก้ไขไม่ได้)`;
        settingsUserRoleText.style.color = "#f6ad55";
      } else if (userRole === "admin") {
        settingsUserRoleText.textContent = `${fullName} (ผู้ดูแลระบบ)`;
        settingsUserRoleText.style.color = "#eab308";
      } else if (isApproved) {
        settingsUserRoleText.textContent = `${fullName} (ผู้ตรวจสอบ)`;
        settingsUserRoleText.style.color = "var(--primary-color)";
      } else {
        settingsUserRoleText.textContent = `${fullName} (รออนุมัติสิทธิ์)`;
        settingsUserRoleText.style.color = "#e53e3e";
      }
    }

    if (profileTitleSelect && profileNameInput) {
      let matchedTitle = "นาย";
      let cleanName = fullName;

      for (const title of TITLE_PREFIXES) {
        if (fullName.startsWith(title)) {
          matchedTitle = title;
          cleanName = fullName.substring(title.length).trim();
          break;
        }
      }

      profileTitleSelect.value = matchedTitle;
      profileNameInput.value = cleanName;
      profileTitleSelect.disabled = impersonating;
      profileNameInput.disabled = impersonating;
    }

    if (settingsRoomInput) settingsRoomInput.disabled = impersonating;
    if (settingsAddRoomBtn) {
      settingsAddRoomBtn.disabled = impersonating;
      settingsAddRoomBtn.style.opacity = impersonating ? "0.5" : "1";
    }
    if (saveProfileNameBtn) {
      saveProfileNameBtn.disabled = impersonating;
      saveProfileNameBtn.style.opacity = impersonating ? "0.5" : "1";
      saveProfileNameBtn.innerHTML = impersonating
        ? '<i class="fa-solid fa-lock"></i> โหมดดูสิทธิ์ (ห้ามบันทึกทับบัญชีนี้)'
        : '<i class="fa-solid fa-floppy-disk"></i> บันทึกข้อมูลส่วนตัว';
    }

    if (nameSettingContainer) nameSettingContainer.style.display = "flex";
  } else {
    if (settingsUserRoleText) {
      settingsUserRoleText.textContent = "ผู้เยี่ยมชม (ปรับแต่งธีม/สีได้)";
      settingsUserRoleText.style.color = "#38bdf8";
    }
    if (nameSettingContainer) nameSettingContainer.style.display = "none";
  }
}

function applyUserSnapshotToLocalState(userData) {
  const ownClassStr = String(userData.ownClass || userData.classRoom || "").trim();
  const roomArray = Array.isArray(userData.assignedRooms) ? userData.assignedRooms : [];
  const classRoomArray = Array.isArray(userData.managedClassRooms) ? userData.managedClassRooms : [];
  const isApprovedBool = userData.isApproved === true || userData.role === "admin";

  localStorage.setItem("isInspectorLoggedIn", "true");
  localStorage.setItem("inspectorName", userData.name || "ผู้ตรวจสอบ");
  localStorage.setItem("userRole", userData.role || "inspector");
  localStorage.setItem("isApproved", isApprovedBool ? "true" : "false");
  localStorage.setItem("ownClass", ownClassStr);
  localStorage.setItem("assignedRooms", JSON.stringify(roomArray));
  localStorage.setItem("managedClassRooms", JSON.stringify(classRoomArray));
  localStorage.setItem("userPermissions", JSON.stringify(userData.permissions || {}));
  if (Array.isArray(userData.allowedServices)) {
    localStorage.setItem("allowedServices", JSON.stringify(userData.allowedServices));
  } else {
    localStorage.removeItem("allowedServices");
  }

  settingsAssignedRooms = [...roomArray];
  hasNoAssignedRooms = roomArray.length === 0;
  settingsManagedClassRooms = [...classRoomArray];
  initialLoadedClassRooms = [...classRoomArray];

  renderSettingsRoomChips();
  renderSettingsClassRoomsButtons();
  updateSettingsModalAuthUI();
}

async function saveProfileAndRoomsData() {
  if (blockImpersonationWrite("แก้ไขหรือบันทึกข้อมูลส่วนตัวและห้อง")) {
    return false;
  }

  const profileTitleSelect = document.getElementById("profileTitleSelect");
  const profileNameInput = document.getElementById("profileNameInput");
  const profileOwnClassInput = document.getElementById("profileOwnClassInput");
  const saveProfileNameBtn = document.getElementById("saveProfileNameBtn");

  const selectedTitle = profileTitleSelect ? profileTitleSelect.value : "";
  const enteredName = profileNameInput ? profileNameInput.value.trim() : "";
  const ownClassVal = profileOwnClassInput ? profileOwnClassInput.value.trim() : "";

  if (!enteredName) {
    await popupAlert("กรุณากรอกชื่อ-นามสกุลในหน้าตั้งค่าก่อนบันทึกครับ", "ข้อมูลไม่ครบถ้วน", "warning");
    if (profileNameInput) profileNameInput.focus();
    return false;
  }

  const oldDisplayName = localStorage.getItem("inspectorName") || "";
  const fullDisplayName = `${selectedTitle}${enteredName}`;
  const roomsToSave = hasNoAssignedRooms ? [] : [...settingsAssignedRooms];
  const classRoomsToSave = [...settingsManagedClassRooms];

  try {
    if (saveProfileNameBtn) {
      saveProfileNameBtn.disabled = true;
      saveProfileNameBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังบันทึก...';
    }

    localStorage.setItem("inspectorName", fullDisplayName);
    localStorage.setItem("ownClass", ownClassVal);
    localStorage.setItem("assignedRooms", JSON.stringify(roomsToSave));
    localStorage.setItem("managedClassRooms", JSON.stringify(classRoomsToSave));

    if (currentUser) {
      const userDocRef = doc(db, "users", currentUser.uid);
      await updateDoc(userDocRef, {
        name: fullDisplayName,
        ownClass: ownClassVal,
        assignedRooms: roomsToSave,
        managedClassRooms: classRoomsToSave
      });

      await syncSettingsClassRoomsToFirestore(
        currentUser.uid,
        oldDisplayName,
        fullDisplayName,
        classRoomsToSave
      );

      initialLoadedClassRooms = [...classRoomsToSave];
    }

    window.dispatchEvent(
      new CustomEvent("appProfileUpdated", {
        detail: {
          name: fullDisplayName,
          ownClass: ownClassVal,
          assignedRooms: roomsToSave,
          managedClassRooms: classRoomsToSave
        }
      })
    );

    updateSettingsModalAuthUI();

    const ownClassText = ownClassVal || "ไม่ได้ระบุ";
    const roomsText =
      roomsToSave.length > 0
        ? roomsToSave.map((r) => formatRoomDisplayName(r)).join(", ")
        : "ไม่มีหมายเลขห้องที่ดูแล";
    const classRoomsText =
      classRoomsToSave.length > 0
        ? classRoomsToSave.join(", ")
        : "ไม่มีห้องเรียนที่อยู่หรือดูแล";

    await popupAlert(
      `ชื่อผู้ใช้: ${fullDisplayName}\nชั้นเรียนของตัวเอง: ${ownClassText}\nหมายเลขห้องที่ดูแล: ${roomsText}\nห้องเรียนที่อยู่หรือดูแล: ${classRoomsText}`,
      "บันทึกข้อมูลตั้งค่าสำเร็จ!",
      "success"
    );
    return true;
  } catch (err) {
    console.error("Error updating profile settings:", err);
    await popupAlert("เกิดข้อผิดพลาดในการบันทึกข้อมูลตั้งค่า", "บันทึกไม่สำเร็จ", "danger");
    return false;
  } finally {
    if (saveProfileNameBtn && !isImpersonatingMode()) {
      saveProfileNameBtn.disabled = false;
      saveProfileNameBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> บันทึกข้อมูลส่วนตัว';
    }
  }
}

// ============================================================================
// 5. ธีมและสีหลัก (Theme & Primary Color — พร้อมตัวกันลูปสลับไปมา)
// ============================================================================
function updateThemeButtonLabel(isDark) {
  const modalThemeToggleBtn = document.getElementById("modalThemeToggleBtn");
  if (!modalThemeToggleBtn) return;
  const nextLabel = isDark ? "สลับเป็นธีมสว่าง" : "สลับเป็นธีมมืด";
  if (modalThemeToggleBtn.textContent !== nextLabel) {
    modalThemeToggleBtn.textContent = nextLabel;
  }
}

function applyTheme(theme, fromUserClick = false) {
  const targetTheme = theme === "light" ? "light" : "dark";
  const wantDark = targetTheme === "dark";

  // หากผู้ใช้กดปุ่มด้วยตัวเอง ให้ล็อกค่าธีมเป้าหมายไว้ 350ms เพื่อกันสคริปต์อื่นในหน้าเว็บดีดกลับ
  if (fromUserClick) {
    lockedThemeValue = targetTheme;
    themeLockUntil = Date.now() + 350;
  } else if (lockedThemeValue && Date.now() < themeLockUntil && targetTheme !== lockedThemeValue) {
    return;
  }

  updateThemeButtonLabel(wantDark);

  if (localStorage.getItem("appTheme") !== targetTheme) {
    localStorage.setItem("appTheme", targetTheme);
  }
  if (localStorage.getItem("theme") !== targetTheme) {
    localStorage.setItem("theme", targetTheme);
  }

  const hasDarkClass = document.body ? document.body.classList.contains("dark-mode") : false;
  const currentDataTheme = document.documentElement.getAttribute("data-theme");

  // หากธีมบน DOM ตรงกับค่าเป้าหมายอยู่แล้ว ให้หยุดทันทีเพื่อไม่ให้เกิดลูปยิงอีเวนต์ซ้ำ
  if (hasDarkClass === wantDark && currentDataTheme === targetTheme) {
    return;
  }

  if (isApplyingTheme) return;
  isApplyingTheme = true;

  try {
    if (wantDark) {
      if (document.body) document.body.classList.add("dark-mode");
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      if (document.body) document.body.classList.remove("dark-mode");
      document.documentElement.setAttribute("data-theme", "light");
    }

    window.dispatchEvent(new CustomEvent("appThemeChanged", { detail: { theme: targetTheme } }));
  } finally {
    setTimeout(() => {
      isApplyingTheme = false;
    }, 60);
  }
}

function setupThemeLoopGuard() {
  if (themeSyncObserver || !document.body) return;

  themeSyncObserver = new MutationObserver(() => {
    if (isApplyingTheme) return;

    // หากยังอยู่ในช่วง 350ms หลังผู้ใช้กดสลับธีม แต่มีสคริปต์อื่นพยายามสลับกลับ ให้บังคับคืนค่าที่ผู้ใช้เลือกทันที
    if (lockedThemeValue && Date.now() < themeLockUntil) {
      const wantDark = lockedThemeValue === "dark";
      const hasDarkClass = document.body.classList.contains("dark-mode");
      const currentDataTheme = document.documentElement.getAttribute("data-theme");

      if (hasDarkClass !== wantDark || currentDataTheme !== lockedThemeValue) {
        isApplyingTheme = true;
        try {
          if (wantDark) {
            document.body.classList.add("dark-mode");
            document.documentElement.setAttribute("data-theme", "dark");
          } else {
            document.body.classList.remove("dark-mode");
            document.documentElement.setAttribute("data-theme", "light");
          }
          updateThemeButtonLabel(wantDark);
        } finally {
          setTimeout(() => {
            isApplyingTheme = false;
          }, 50);
        }
      }
      return;
    }

    // กรณีผู้ใช้กดเปลี่ยนธีมจากปุ่มภายนอกหน้าต่างตั้งค่า ให้ซิงก์ข้อความปุ่มและ localStorage แบบเงียบ (ไม่ยิงอีเวนต์ซ้ำ)
    const isDarkNow =
      document.body.classList.contains("dark-mode") ||
      document.documentElement.getAttribute("data-theme") === "dark";
    const resolvedTheme = isDarkNow ? "dark" : "light";

    updateThemeButtonLabel(isDarkNow);
    if (localStorage.getItem("appTheme") !== resolvedTheme) {
      localStorage.setItem("appTheme", resolvedTheme);
    }
    if (localStorage.getItem("theme") !== resolvedTheme) {
      localStorage.setItem("theme", resolvedTheme);
    }
  });

  themeSyncObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"]
  });
  themeSyncObserver.observe(document.body, {
    attributes: true,
    attributeFilter: ["class"]
  });
}

function applyPrimaryColor(colorHex) {
  const primaryColorPicker = document.getElementById("primaryColorPicker");
  document.documentElement.style.setProperty("--primary-color", colorHex);
  if (primaryColorPicker) primaryColorPicker.value = colorHex;
  localStorage.setItem("appPrimaryColor", colorHex);
  localStorage.setItem("primaryColor", colorHex);
}

function initThemeAndColor() {
  const savedTheme = localStorage.getItem("appTheme") || localStorage.getItem("theme") || "dark";
  applyTheme(savedTheme, false);
  setupThemeLoopGuard();

  const savedColor =
    localStorage.getItem("appPrimaryColor") ||
    localStorage.getItem("primaryColor") ||
    DEFAULT_PRIMARY_COLOR;
  applyPrimaryColor(savedColor);
}

// ============================================================================
// 6. การดักจับปุ่มตั้งค่าและเริ่มต้นระบบ (Capture Phase ป้องกันหน้าต่างเก่าเด้งทับ)
// ============================================================================
function isSettingsTriggerElement(target) {
  if (!target || !(target instanceof Element)) return false;

  const btn = target.closest(
    "#settingsBtn, #systemSettingsBtn, #displaySettingsBtn, #openSettingsBtn, #navSettingsBtn, [data-settings-trigger], [data-bs-target='#settingsModal'], [data-target='#settingsModal']"
  );
  if (btn) return true;

  const clickable = target.closest("button, a");
  if (!clickable) return false;

  const titleAttr = (clickable.getAttribute("title") || "").trim();
  const onclickAttr = (clickable.getAttribute("onclick") || "").toLowerCase();

  if (titleAttr === "ตั้งค่าระบบ" || titleAttr === "ตั้งค่าการแสดงผล") return true;
  if (onclickAttr.includes("settingsmodal") || onclickAttr.includes("opensettings") || onclickAttr.includes("systemsettings")) {
    return true;
  }

  return false;
}

function openSettingsModal(e) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  ensureSettingsModalInjected();
  bindSettingsModalEvents();

  const settingsModal = document.querySelector('#settingsModal[data-shared-settings="v1.0.2"]');
  if (!settingsModal) return;

  updateSettingsModalAuthUI();
  fetchAvailableRoomsList();
  fetchAvailableClassRoomsList();

  settingsModal.classList.add("active");
  settingsModal.style.display = "flex";
}

function closeSettingsModalWindow() {
  const settingsModal = document.querySelector('#settingsModal[data-shared-settings="v1.0.2"]');
  if (!settingsModal) return;
  settingsModal.classList.remove("active");
  settingsModal.style.display = "none";
}

function bindSettingsModalEvents() {
  const settingsModal = document.querySelector('#settingsModal[data-shared-settings="v1.0.2"]');
  if (!settingsModal) return;

  const closeSettingsModal = settingsModal.querySelector("#closeSettingsModal");
  const saveSettingsBtn = settingsModal.querySelector("#saveSettingsBtn");
  const modalThemeToggleBtn = settingsModal.querySelector("#modalThemeToggleBtn");
  const primaryColorPicker = settingsModal.querySelector("#primaryColorPicker");
  const resetThemeBtn = settingsModal.querySelector("#resetThemeBtn");
  const saveProfileNameBtn = settingsModal.querySelector("#saveProfileNameBtn");
  const settingsAddRoomBtn = settingsModal.querySelector("#settingsAddRoomBtn");
  const settingsRoomInput = settingsModal.querySelector("#settingsRoomInput");
  const profileOwnClassInput = settingsModal.querySelector("#profileOwnClassInput");

  if (closeSettingsModal) closeSettingsModal.onclick = closeSettingsModalWindow;

  settingsModal.onclick = (e) => {
    if (e.target === settingsModal) closeSettingsModalWindow();
  };

  if (saveProfileNameBtn) {
    saveProfileNameBtn.onclick = saveProfileAndRoomsData;
  }

  if (saveSettingsBtn) {
    saveSettingsBtn.onclick = async () => {
      const isInspectorLoggedIn = localStorage.getItem("isInspectorLoggedIn") === "true";
      if (isInspectorLoggedIn && !isImpersonatingMode()) {
        const success = await saveProfileAndRoomsData();
        if (success) closeSettingsModalWindow();
      } else {
        closeSettingsModalWindow();
      }
    };
  }

  if (settingsAddRoomBtn) settingsAddRoomBtn.onclick = addSettingsRoom;
  if (settingsRoomInput) {
    settingsRoomInput.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addSettingsRoom();
      }
    };
  }

  if (profileOwnClassInput) {
    profileOwnClassInput.oninput = () => {
      renderOwnClassQuickButtons();
    };
  }

  if (modalThemeToggleBtn) {
    modalThemeToggleBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      const isDark =
        document.body.classList.contains("dark-mode") ||
        document.documentElement.getAttribute("data-theme") === "dark";
      applyTheme(isDark ? "light" : "dark", true);
    };
  }

  if (primaryColorPicker) {
    primaryColorPicker.oninput = (e) => {
      applyPrimaryColor(e.target.value);
    };
  }

  if (resetThemeBtn) {
    resetThemeBtn.onclick = async () => {
      const confirmed = await popupConfirm(
        "คุณต้องการรีเซ็ตสีหลักและธีมกลับเป็นค่าเริ่มต้นหรือไม่?",
        "ยืนยันการรีเซ็ตการตั้งค่า",
        "รีเซ็ตค่า",
        false
      );
      if (!confirmed) return;

      applyTheme("dark", true);
      applyPrimaryColor(DEFAULT_PRIMARY_COLOR);
      await popupAlert("รีเซ็ตสีหลักและธีมกลับเป็นค่าเริ่มต้นเรียบร้อยแล้ว", "รีเซ็ตสำเร็จ", "success");
    };
  }
}

function initSharedSettingsModal() {
  if (window.__sharedSettingsModalInitialized) return;
  window.__sharedSettingsModalInitialized = true;

  ensureSettingsModalInjected();
  initThemeAndColor();
  bindSettingsModalEvents();
  updateSettingsModalAuthUI();

  // ดักจับการคลิกแบบ Capture Phase เพื่อตัดหน้าโค้ดเปิด Modal ตัวเก่าของทุกหน้า
  document.addEventListener(
    "click",
    (e) => {
      if (isSettingsTriggerElement(e.target)) {
        openSettingsModal(e);
      }
    },
    true
  );

  window.addEventListener("storage", (e) => {
    if (e.key === "appTheme" || e.key === "theme") {
      if (e.newValue) applyTheme(e.newValue, false);
    }
    if (e.key === "appPrimaryColor" || e.key === "primaryColor") {
      if (e.newValue) applyPrimaryColor(e.newValue);
    }
    if (
      [
        "isInspectorLoggedIn",
        "userRole",
        "inspectorName",
        "ownClass",
        "assignedRooms",
        "managedClassRooms",
        "isImpersonating",
        "allowedServices"
      ].includes(e.key)
    ) {
      updateSettingsModalAuthUI();
    }
  });

  onAuthStateChanged(auth, async (user) => {
    currentUser = user;

    if (unsubscribeUserDoc) {
      unsubscribeUserDoc();
      unsubscribeUserDoc = null;
    }

    if (user) {
      if (isImpersonatingMode()) {
        const targetUid = localStorage.getItem("impersonatedUserId");
        if (targetUid) {
          unsubscribeUserDoc = onSnapshot(doc(db, "users", targetUid), (targetSnap) => {
            if (targetSnap.exists()) {
              applyUserSnapshotToLocalState(targetSnap.data());
            } else {
              updateSettingsModalAuthUI();
            }
          });
        } else {
          updateSettingsModalAuthUI();
        }
        return;
      }

      unsubscribeUserDoc = onSnapshot(
        doc(db, "users", user.uid),
        (docSnap) => {
          if (docSnap.exists()) {
            applyUserSnapshotToLocalState(docSnap.data());
          }
        },
        (err) => {
          console.warn("Settings modal user listen warning:", err);
        }
      );
    } else {
      settingsAssignedRooms = [];
      hasNoAssignedRooms = true;
      settingsManagedClassRooms = [];
      initialLoadedClassRooms = [];
      updateSettingsModalAuthUI();
    }
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initSharedSettingsModal);
} else {
  initSharedSettingsModal();
}

window.openSettingsModal = openSettingsModal;