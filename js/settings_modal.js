// 📌 ดึงการเชื่อมต่อ Firebase เฉพาะของโรงเรียนประจำโดเมนนี้จาก firebase-config.js
import * as fbConfig from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { doc, getDoc, updateDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const { auth, db } = fbConfig;

const DEFAULT_PRIMARY_COLOR = '#319795';
const titlePrefixes = ["นาย", "นางสาว", "นาง", "ดร.", "ผศ.", "รศ.", "ศ."];

let currentUser = null;
let unsubscribeUserDoc = null;
let settingsAssignedRooms = [];
let allAvailableRooms = [];

function formatRoomDisplayName(name) {
  if (!name) return '';
  const clean = String(name).trim();
  return clean.startsWith('ห้อง') ? clean : `ห้อง ${clean}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ============================================================================
// 0. ระบบ Custom Popup Modal (ใช้ร่วมกันทุกหน้า แทน alert() และ confirm() ทั้งหมด)
// ============================================================================
function ensureSharedPopupStyle() {
  if (document.getElementById('sharedCustomPopupStyle')) return;
  const style = document.createElement('style');
  style.id = 'sharedCustomPopupStyle';
  style.textContent = `
    .shared-custom-popup-overlay {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(10, 14, 22, 0.78);
      backdrop-filter: blur(5px);
      -webkit-backdrop-filter: blur(5px);
      z-index: 100000;
      align-items: center;
      justify-content: center;
      padding: 16px;
      font-family: 'Kanit', sans-serif;
    }
    .shared-custom-popup-overlay.active {
      display: flex !important;
    }
    .shared-custom-popup-card {
      background: #1a202c;
      color: #f7fafc;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 20px;
      width: 100%;
      max-width: 410px;
      padding: 26px 24px 22px;
      text-align: center;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6);
      animation: sharedPopupBounce 0.22s cubic-bezier(0.16, 1, 0.3, 1);
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    body:not(.dark-mode) .shared-custom-popup-card {
      background: #ffffff;
      color: #1e293b;
      border-color: #cbd5e1;
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.2);
    }
    @keyframes sharedPopupBounce {
      from { opacity: 0; transform: scale(0.9) translateY(10px); }
      to { opacity: 1; transform: scale(1) translateY(0); }
    }
    .shared-custom-popup-icon {
      width: 60px;
      height: 60px;
      border-radius: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 1.65rem;
      margin-bottom: 14px;
    }
    .shared-custom-popup-icon.success {
      background: rgba(49, 151, 149, 0.16);
      color: var(--primary-color, #319795);
      border: 1px solid rgba(49, 151, 149, 0.4);
    }
    .shared-custom-popup-icon.warning {
      background: rgba(245, 158, 11, 0.16);
      color: #f59e0b;
      border: 1px solid rgba(245, 158, 11, 0.4);
    }
    .shared-custom-popup-icon.danger {
      background: rgba(239, 68, 68, 0.16);
      color: #fc8181;
      border: 1px solid rgba(239, 68, 68, 0.4);
    }
    .shared-custom-popup-icon.info {
      background: rgba(56, 189, 248, 0.16);
      color: #38bdf8;
      border: 1px solid rgba(56, 189, 248, 0.4);
    }
    .shared-custom-popup-title {
      margin: 0 0 8px;
      font-size: 1.14rem;
      font-weight: 600;
    }
    .shared-custom-popup-msg {
      margin: 0 0 20px;
      font-size: 0.92rem;
      color: #a0aec0;
      line-height: 1.55;
      white-space: pre-line;
      word-break: break-word;
    }
    body:not(.dark-mode) .shared-custom-popup-msg {
      color: #64748b;
    }
    .shared-custom-popup-actions {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      width: 100%;
    }
    .shared-popup-btn {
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
    .shared-popup-btn.primary {
      background: var(--primary-color, #319795);
      color: #ffffff;
    }
    .shared-popup-btn.primary:hover {
      filter: brightness(1.08);
      transform: translateY(-1px);
    }
    .shared-popup-btn.danger {
      background: #ef4444;
      color: #ffffff;
    }
    .shared-popup-btn.danger:hover {
      background: #dc2626;
      transform: translateY(-1px);
    }
    .shared-popup-btn.outline {
      background: rgba(255, 255, 255, 0.06);
      color: inherit;
      border-color: rgba(148, 163, 184, 0.35);
    }
    body:not(.dark-mode) .shared-popup-btn.outline {
      background: #f1f5f9;
      border-color: #cbd5e1;
    }
    .shared-popup-btn.outline:hover {
      border-color: var(--primary-color, #319795);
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

  ensureSharedPopupStyle();
  return new Promise((resolve) => {
    let overlay = document.getElementById("sharedCustomPopupOverlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "sharedCustomPopupOverlay";
      overlay.className = "shared-custom-popup-overlay";
      document.body.appendChild(overlay);
    }

    const iconMap = {
      success: "fa-circle-check",
      warning: "fa-triangle-exclamation",
      danger: "fa-trash-can",
      info: "fa-circle-info"
    };
    const iconCls = iconMap[type] || iconMap.info;

    overlay.innerHTML = `
      <div class="shared-custom-popup-card" role="dialog" aria-modal="true">
        <div class="shared-custom-popup-icon ${escapeHtml(type)}">
          <i class="fa-solid ${iconCls}"></i>
        </div>
        <h3 class="shared-custom-popup-title">${escapeHtml(title)}</h3>
        <p class="shared-custom-popup-msg">${escapeHtml(message)}</p>
        <div class="shared-custom-popup-actions">
          ${
            cancelText
              ? `<button type="button" class="shared-popup-btn outline" id="sharedPopupCancelBtn">${escapeHtml(cancelText)}</button>`
              : ""
          }
          <button type="button" class="shared-popup-btn ${dangerConfirm ? "danger" : "primary"}" id="sharedPopupConfirmBtn">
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

    const confirmBtn = document.getElementById("sharedPopupConfirmBtn");
    const cancelBtn = document.getElementById("sharedPopupCancelBtn");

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
  const cleanMsg = String(message || "").replace(/^⚠️\s*/g, "");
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

// 1. ใช้ธีมและสีหลักทันทีที่โหลดสคริปต์ (ป้องกันหน้าจอกระพริบ)
function applyTheme(theme) {
  const isDark = theme === 'dark';
  if (isDark) {
    document.body.classList.add('dark-mode');
    document.body.classList.remove('light-mode');
  } else {
    document.body.classList.remove('dark-mode');
    document.body.classList.add('light-mode');
  }
  const toggleBtn = document.getElementById('modalThemeToggleBtn');
  if (toggleBtn) {
    toggleBtn.textContent = isDark ? 'สลับเป็นธีมสว่าง' : 'สลับเป็นธีมมืด';
  }
  localStorage.setItem('appTheme', theme);
  localStorage.setItem('theme', theme);
}

function applyPrimaryColor(colorHex) {
  if (!colorHex) return;
  document.documentElement.style.setProperty('--primary-color', colorHex);
  const picker = document.getElementById('primaryColorPicker');
  if (picker) picker.value = colorHex;
  localStorage.setItem('appPrimaryColor', colorHex);
  localStorage.setItem('primaryColor', colorHex);
}

function initImmediateAppearance() {
  const savedTheme = localStorage.getItem('appTheme') || localStorage.getItem('theme') || 'dark';
  const savedColor = localStorage.getItem('appPrimaryColor') || localStorage.getItem('primaryColor') || DEFAULT_PRIMARY_COLOR;
  applyTheme(savedTheme);
  applyPrimaryColor(savedColor);
}

// 2. สร้าง HTML & CSS ของหน้าต่างตั้งค่าอัตโนมัติ (ถ้าหน้านั้นยังไม่มี)
function ensureSettingsModalDOM() {
  if (!document.getElementById('sharedSettingsStyle')) {
    const styleEl = document.createElement('style');
    styleEl.id = 'sharedSettingsStyle';
    styleEl.textContent = `
      .shared-settings-btn {
        background: rgba(255, 255, 255, 0.08);
        color: inherit;
        border: 1px solid rgba(148, 163, 184, 0.35);
        border-radius: 20px;
        padding: 6px 12px;
        font-size: 0.84rem;
        font-weight: 500;
        font-family: 'Kanit', sans-serif;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        transition: all 0.2s ease;
        flex-shrink: 0;
      }
      .shared-settings-btn:hover {
        border-color: var(--primary-color, #319795);
        transform: translateY(-1px);
      }
      body:not(.dark-mode) .shared-settings-btn {
        background: #edf2f7;
        color: #1e293b;
        border-color: #cbd5e1;
      }
      #settingsModal.shared-modal-overlay {
        display: none;
        position: fixed;
        inset: 0;
        background: rgba(10, 14, 22, 0.78);
        backdrop-filter: blur(4px);
        z-index: 99999;
        align-items: center;
        justify-content: center;
        padding: 14px;
        font-family: 'Kanit', sans-serif;
      }
      #settingsModal.shared-modal-overlay.active {
        display: flex !important;
      }
      #settingsModal .shared-modal-card {
        background: #1a202c;
        color: #f7fafc;
        border: 1px solid #2d3748;
        border-radius: 16px;
        width: 100%;
        max-width: 500px;
        max-height: 90vh;
        overflow-y: auto;
        padding: 20px;
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
      }
      body:not(.dark-mode) #settingsModal .shared-modal-card {
        background: #ffffff;
        color: #1e293b;
        border-color: #cbd5e1;
      }
      body:not(.dark-mode) #settingsModal .shared-box-muted {
        background: #f1f5f9 !important;
        border-color: #cbd5e1 !important;
        color: #1e293b !important;
      }
      body:not(.dark-mode) #settingsModal input[type="text"],
      body:not(.dark-mode) #settingsModal select {
        background: #ffffff !important;
        color: #0f172a !important;
        border-color: #cbd5e1 !important;
      }
    `;
    document.head.appendChild(styleEl);
  }

  // หากหน้านี้ยังไม่มีปุ่ม #settingsBtn ให้แทรกให้อัตโนมัติ
  if (!document.getElementById('settingsBtn')) {
    const loginBtn = document.getElementById('loginTriggerBtn');
    const navActions =
      document.querySelector('.nav-actions') ||
      document.querySelector('.header-actions') ||
      loginBtn?.parentElement;

    if (navActions) {
      const btn = document.createElement('button');
      btn.id = 'settingsBtn';
      btn.type = 'button';
      btn.className = 'shared-settings-btn';
      btn.title = 'ตั้งค่าระบบ';
      btn.innerHTML = `<i class="fa-solid fa-gear" style="color: var(--primary-color, #319795);"></i><span>ตั้งค่า</span>`;
      if (loginBtn && loginBtn.parentElement === navActions) {
        navActions.insertBefore(btn, loginBtn);
      } else {
        navActions.appendChild(btn);
      }
    }
  }

  // หากหน้านี้ยังไม่มี #settingsModal ให้สร้างอัตโนมัติ
  if (!document.getElementById('settingsModal')) {
    const modalWrapper = document.createElement('div');
    modalWrapper.id = 'settingsModal';
    modalWrapper.className = 'shared-modal-overlay';
    modalWrapper.innerHTML = `
      <div class="shared-modal-card">
        <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(148,163,184,0.2); padding-bottom: 10px;">
          <h3 style="margin: 0; font-size: 1.1rem; display: flex; align-items: center; gap: 8px;">
            <i class="fa-solid fa-sliders" style="color: var(--primary-color, #319795);"></i>
            <span>ตั้งค่าระบบและการแสดงผล</span>
          </h3>
          <button id="closeSettingsModal" type="button" style="background: none; border: none; color: #94a3b8; font-size: 1.5rem; cursor: pointer; line-height: 1;">&times;</button>
        </div>

        <div style="padding-top: 15px;">
          <div class="shared-box-muted" style="background: rgba(0,0,0,0.22); border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; padding: 10px 12px; margin-bottom: 15px; font-size: 0.85rem; display: flex; align-items: center; gap: 8px;">
            <i class="fa-solid fa-user-circle" style="font-size: 1.2rem; color: #94a3b8;"></i>
            <span>สถานะปัจจุบัน: <strong id="settingsUserRoleText" style="color: #38bdf8;">กำลังโหลด...</strong></span>
          </div>

          <!-- 1. ข้อมูลส่วนตัวและห้องที่รับผิดชอบ (ไม่บังคับใส่ห้อง) -->
          <div id="nameSettingContainer" style="display: none; flex-direction: column; gap: 10px; margin-bottom: 15px; border-bottom: 1px dashed rgba(148,163,184,0.25); padding-bottom: 15px;">
            <label style="font-size: 0.85rem; font-weight: 500; display: block;">ข้อมูลโปรไฟล์ผู้ใช้งาน</label>
            <div style="display: flex; gap: 8px;">
              <select id="profileTitleSelect" style="padding: 6px 8px; border-radius: 6px; border: 1px solid #4a5568; background: #2d3748; color: #fff; font-family: 'Kanit', sans-serif;">
                <option value="นาย">นาย</option>
                <option value="นางสาว">นางสาว</option>
                <option value="นาง">นาง</option>
                <option value="ดร.">ดร.</option>
                <option value="ผศ.">ผศ.</option>
                <option value="รศ.">รศ.</option>
                <option value="ศ.">ศ.</option>
              </select>
              <input type="text" id="profileNameInput" placeholder="ชื่อ-นามสกุล" style="flex: 1; padding: 6px 10px; border-radius: 6px; border: 1px solid #4a5568; background: #2d3748; color: #fff; font-family: 'Kanit', sans-serif;">
            </div>

            <label style="font-size: 0.85rem; font-weight: 500; display: block; margin-top: 4px;">
              ห้องเรียนที่รับผิดชอบดูแล <span style="font-size: 0.78rem; color: #94a3b8; font-weight: 400;">(ไม่บังคับ)</span>
            </label>
            <div style="display: flex; gap: 6px;">
              <input type="text" id="settingsRoomInput" placeholder="เช่น 232 หรือพิมพ์ห้องเพิ่ม (เว้นว่างได้)" style="flex: 1; padding: 6px 10px; border-radius: 6px; border: 1px solid #4a5568; background: #2d3748; color: #fff; font-family: 'Kanit', sans-serif; font-size: 0.85rem;">
              <button id="settingsAddRoomBtn" type="button" style="padding: 6px 12px; border-radius: 6px; background: var(--primary-color, #319795); color: #fff; border: none; cursor: pointer; font-family: 'Kanit', sans-serif;">+ เพิ่ม</button>
            </div>

            <div id="settingsRoomChips" style="display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px;"></div>

            <div style="margin-top: 4px;">
              <span style="font-size: 0.75rem; color: #94a3b8; display: block; margin-bottom: 4px;">เลือกห้องที่มีในระบบทันที หรือเลือกไม่มีห้องรับผิดชอบ:</span>
              <div id="availableRoomChipsContainer" style="display: flex; flex-wrap: wrap; gap: 4px;"></div>
            </div>

            <button id="saveProfileNameBtn" type="button" style="margin-top: 8px; width: 100%; padding: 8px; border-radius: 6px; background: var(--primary-color, #319795); color: #fff; border: none; font-weight: 500; cursor: pointer; font-family: 'Kanit', sans-serif;">
              <i class="fa-solid fa-floppy-disk"></i> บันทึกข้อมูลส่วนตัว
            </button>
          </div>

          <!-- 2. การแสดงผลและธีม -->
          <div style="display: flex; flex-direction: column; gap: 10px;">
            <label style="font-size: 0.85rem; font-weight: 500; display: block;">การแสดงผลและธีม (Appearance)</label>

            <div class="shared-box-muted" style="display: flex; justify-content: space-between; align-items: center; background: rgba(255,255,255,0.04); padding: 8px 12px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.06);">
              <span style="font-size: 0.85rem;">สลับธีมมืด / สว่าง</span>
              <button id="modalThemeToggleBtn" type="button" style="padding: 5px 12px; border-radius: 6px; background: #4a5568; color: #fff; border: none; cursor: pointer; font-size: 0.8rem; font-family: 'Kanit', sans-serif;">สลับธีม</button>
            </div>

            <div class="shared-box-muted" style="display: flex; justify-content: space-between; align-items: center; background: rgba(255,255,255,0.04); padding: 8px 12px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.06);">
              <span style="font-size: 0.85rem;">เลือกโทนสีหลัก (Primary Color)</span>
              <input type="color" id="primaryColorPicker" value="#319795" style="border: none; background: none; width: 32px; height: 32px; cursor: pointer;">
            </div>

            <button id="resetThemeBtn" type="button" style="background: none; border: 1px dashed #718096; color: #94a3b8; padding: 6px; border-radius: 6px; font-size: 0.78rem; cursor: pointer; font-family: 'Kanit', sans-serif; margin-top: 4px;">
              <i class="fa-solid fa-rotate-left"></i> รีเซ็ตเป็นค่าเริ่มต้น
            </button>
          </div>
        </div>

        <div style="display: flex; justify-content: flex-end; margin-top: 15px; border-top: 1px solid rgba(148,163,184,0.2); padding-top: 10px;">
          <button id="saveSettingsBtn" type="button" style="padding: 6px 16px; border-radius: 6px; background: var(--primary-color, #319795); color: #fff; border: none; cursor: pointer; font-family: 'Kanit', sans-serif; font-size: 0.85rem;">
            ปิดหน้าต่าง
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(modalWrapper);
  }
}

// 3. จัดการข้อมูลห้องและโปรไฟล์ในหน้าต่างตั้งค่า
function renderSettingsRoomChips() {
  const chipsEl = document.getElementById('settingsRoomChips');
  if (!chipsEl) return;

  if (settingsAssignedRooms.length === 0) {
    chipsEl.innerHTML = `
      <span style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 16px; font-size: 0.82rem; background: rgba(148, 163, 184, 0.16); border: 1px solid rgba(148, 163, 184, 0.35); color: inherit;">
        <i class="fa-solid fa-ban" style="opacity: 0.75;"></i> ไม่มีห้องที่ต้องรับผิดชอบ
      </span>
    `;
    renderAvailableRoomQuickSelect();
    return;
  }

  chipsEl.innerHTML = settingsAssignedRooms.map((room, index) => `
    <div style="background: var(--primary-color, #319795); color: #fff; padding: 4px 10px; border-radius: 16px; font-size: 0.82rem; display: inline-flex; align-items: center; gap: 6px; font-weight: 500; margin: 2px;">
      <span>${escapeHtml(formatRoomDisplayName(room))}</span>
      <i class="fa-solid fa-xmark remove-room-btn" data-index="${index}" style="cursor: pointer; color: #feebc8;"></i>
    </div>
  `).join('');

  chipsEl.querySelectorAll('.remove-room-btn').forEach(btn => {
    btn.onclick = (e) => {
      const idx = parseInt(e.target.getAttribute('data-index'), 10);
      settingsAssignedRooms.splice(idx, 1);
      renderSettingsRoomChips();
    };
  });

  renderAvailableRoomQuickSelect();
}

function renderAvailableRoomQuickSelect() {
  const container = document.getElementById('availableRoomChipsContainer');
  if (!container) return;

  const isNoRoomSelected = settingsAssignedRooms.length === 0;

  const noRoomBtnHtml = `
    <button type="button" id="noAssignedRoomQuickBtn" style="
      padding: 4px 10px;
      border-radius: 12px;
      font-size: 0.8rem;
      font-family: 'Kanit', sans-serif;
      cursor: pointer;
      border: 1px solid ${isNoRoomSelected ? 'var(--primary-color, #319795)' : 'rgba(148,163,184,0.35)'};
      background: ${isNoRoomSelected ? 'var(--primary-color, #319795)' : 'rgba(148,163,184,0.1)'};
      color: ${isNoRoomSelected ? '#fff' : 'inherit'};
      font-weight: ${isNoRoomSelected ? '600' : 'normal'};
      margin: 2px;
    ">
      ${isNoRoomSelected ? '<i class="fa-solid fa-check" style="margin-right: 4px;"></i>' : '<i class="fa-solid fa-ban" style="margin-right: 4px;"></i>'}ไม่มีห้องที่ต้องรับผิดชอบ
    </button>
  `;

  const roomButtonsHtml = allAvailableRooms.map(roomNum => {
    const displayName = formatRoomDisplayName(roomNum);
    const isSelected = settingsAssignedRooms.includes(roomNum) || settingsAssignedRooms.includes(displayName);
    return `
      <button type="button" class="quick-room-btn" data-room="${escapeHtml(roomNum)}" style="
        padding: 4px 10px;
        border-radius: 12px;
        font-size: 0.8rem;
        font-family: 'Kanit', sans-serif;
        cursor: pointer;
        border: 1px solid ${isSelected ? 'var(--primary-color, #319795)' : 'rgba(148,163,184,0.35)'};
        background: ${isSelected ? 'var(--primary-color, #319795)' : 'rgba(148,163,184,0.1)'};
        color: ${isSelected ? '#fff' : 'inherit'};
        font-weight: ${isSelected ? '600' : 'normal'};
        margin: 2px;
      ">
        ${isSelected ? '<i class="fa-solid fa-check" style="margin-right: 3px;"></i>' : '+ '}${escapeHtml(displayName)}
      </button>
    `;
  }).join('');

  container.innerHTML = noRoomBtnHtml + roomButtonsHtml;

  const noRoomBtn = document.getElementById('noAssignedRoomQuickBtn');
  if (noRoomBtn) {
    noRoomBtn.onclick = () => {
      settingsAssignedRooms = [];
      const roomInput = document.getElementById('settingsRoomInput');
      if (roomInput) roomInput.value = '';
      renderSettingsRoomChips();
    };
  }

  container.querySelectorAll('.quick-room-btn').forEach(btn => {
    btn.onclick = () => {
      const roomNum = btn.getAttribute('data-room');
      const idx = settingsAssignedRooms.indexOf(roomNum);
      if (idx > -1) settingsAssignedRooms.splice(idx, 1);
      else settingsAssignedRooms.push(roomNum);
      renderSettingsRoomChips();
    };
  });
}

async function fetchAvailableRoomsList() {
  try {
    const templateDoc = await getDoc(doc(db, "settings", "room_template"));
    if (templateDoc.exists() && templateDoc.data().rooms) {
      const roomsObj = templateDoc.data().rooms;
      const extracted = Object.values(roomsObj)
        .map(r => (r.name || '').replace(/^ห้อง\s*/g, '').trim())
        .filter(Boolean);
      allAvailableRooms = Array.from(new Set(extracted)).sort((a, b) => {
        const numA = parseInt(a.match(/\d+/)?.[0] || '0', 10);
        const numB = parseInt(b.match(/\d+/)?.[0] || '0', 10);
        return numA - numB;
      });
    } else {
      allAvailableRooms = [];
    }
  } catch (err) {
    allAvailableRooms = [];
  } finally {
    renderAvailableRoomQuickSelect();
  }
}

function syncSettingsProfileUI() {
  const isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
  const fullName = localStorage.getItem('inspectorName') || localStorage.getItem('username') || 'ผู้ตรวจสอบ';
  const userRole = localStorage.getItem('userRole') || 'guest';
  const isApproved = localStorage.getItem('isApproved') === 'true';

  const roleTextEl = document.getElementById('settingsUserRoleText');
  const nameContainer = document.getElementById('nameSettingContainer');
  const titleSelect = document.getElementById('profileTitleSelect');
  const nameInput = document.getElementById('profileNameInput');

  try {
    const savedRooms = JSON.parse(localStorage.getItem('assignedRooms') || '[]');
    if (Array.isArray(savedRooms)) {
      settingsAssignedRooms = [...savedRooms];
      renderSettingsRoomChips();
    }
  } catch (e) {}

  if (isLoggedIn) {
    if (roleTextEl) {
      if (userRole === 'admin') {
        roleTextEl.textContent = `${fullName} (ผู้ดูแลระบบ)`;
        roleTextEl.style.color = '#f1c40f';
      } else if (isApproved) {
        roleTextEl.textContent = `${fullName} (ผู้ตรวจสอบ)`;
        roleTextEl.style.color = 'var(--primary-color, #319795)';
      } else {
        roleTextEl.textContent = `${fullName} (รออนุมัติสิทธิ์)`;
        roleTextEl.style.color = '#e53e3e';
      }
    }

    if (titleSelect && nameInput) {
      let matchedTitle = "นาย";
      let cleanName = fullName;
      for (const t of titlePrefixes) {
        if (fullName.startsWith(t)) {
          matchedTitle = t;
          cleanName = fullName.substring(t.length).trim();
          break;
        }
      }
      titleSelect.value = matchedTitle;
      nameInput.value = cleanName;
    }

    if (nameContainer) nameContainer.style.display = 'flex';
  } else {
    if (roleTextEl) {
      roleTextEl.textContent = 'ผู้เยี่ยมชม (ปรับแต่งธีม/สีได้)';
      roleTextEl.style.color = '#38bdf8';
    }
    if (nameContainer) nameContainer.style.display = 'none';
  }
}

async function saveProfileAndRoomsData() {
  const titleSelect = document.getElementById('profileTitleSelect');
  const nameInput = document.getElementById('profileNameInput');
  const saveBtn = document.getElementById('saveProfileNameBtn');

  const selectedTitle = titleSelect ? titleSelect.value : '';
  const enteredName = nameInput ? nameInput.value.trim() : '';

  if (!enteredName) {
    await popupAlert('กรุณากรอกชื่อ-นามสกุลในหน้าตั้งค่าก่อนบันทึกครับ', 'ข้อมูลไม่ครบถ้วน', 'warning');
    nameInput?.focus();
    return false;
  }

  // ไม่บังคับต้องใส่ห้องเรียน (สามารถบันทึกเป็น [] ได้)
  const fullDisplayName = `${selectedTitle}${enteredName}`;

  try {
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังบันทึก...';
    }

    localStorage.setItem('inspectorName', fullDisplayName);
    localStorage.setItem('assignedRooms', JSON.stringify(settingsAssignedRooms));

    if (currentUser) {
      await updateDoc(doc(db, "users", currentUser.uid), {
        name: fullDisplayName,
        assignedRooms: settingsAssignedRooms
      });
    }

    const userStatusText = document.getElementById('userStatusText');
    if (userStatusText) {
      userStatusText.textContent = `${fullDisplayName} (ออกจากระบบ)`;
    }

    const currentUserBadge = document.getElementById('currentUserBadge');
    if (currentUserBadge) {
      currentUserBadge.textContent = fullDisplayName;
    }

    window.dispatchEvent(new CustomEvent('appProfileUpdated', { detail: { name: fullDisplayName } }));

    syncSettingsProfileUI();
    const roomsText = settingsAssignedRooms.length > 0
      ? settingsAssignedRooms.map(r => formatRoomDisplayName(r)).join(', ')
      : 'ไม่มีห้องที่ต้องรับผิดชอบ';

    await popupAlert(
      `ชื่อผู้ใช้: ${fullDisplayName}\nห้องที่ดูแล: ${roomsText}`,
      'บันทึกข้อมูลตั้งค่าสำเร็จ!',
      'success'
    );
    return true;
  } catch (err) {
    console.error("Error updating profile settings:", err);
    await popupAlert('เกิดข้อผิดพลาดในการบันทึกข้อมูลตั้งค่า', 'บันทึกไม่สำเร็จ', 'danger');
    return false;
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> บันทึกข้อมูลส่วนตัว';
    }
  }
}

// 4. เริ่มทำงานอัตโนมัติเมื่อเปิดหน้าเว็บ
initImmediateAppearance();

document.addEventListener('DOMContentLoaded', () => {
  ensureSettingsModalDOM();
  initImmediateAppearance();
  syncSettingsProfileUI();

  const settingsBtn = document.getElementById('settingsBtn');
  const settingsModal = document.getElementById('settingsModal');
  const closeSettingsModal = document.getElementById('closeSettingsModal');
  const saveSettingsBtn = document.getElementById('saveSettingsBtn');
  const modalThemeToggleBtn = document.getElementById('modalThemeToggleBtn');
  const primaryColorPicker = document.getElementById('primaryColorPicker');
  const resetThemeBtn = document.getElementById('resetThemeBtn');
  const settingsRoomInput = document.getElementById('settingsRoomInput');
  const settingsAddRoomBtn = document.getElementById('settingsAddRoomBtn');
  const saveProfileNameBtn = document.getElementById('saveProfileNameBtn');

  const openModal = (e) => {
    if (e) e.preventDefault();
    fetchAvailableRoomsList();
    syncSettingsProfileUI();
    if (settingsModal) {
      settingsModal.classList.add('active');
      settingsModal.style.display = 'flex';
    }
  };

  const closeModal = () => {
    if (settingsModal) {
      settingsModal.classList.remove('active');
      settingsModal.style.display = 'none';
    }
  };

  if (settingsBtn) settingsBtn.onclick = openModal;
  if (closeSettingsModal) closeSettingsModal.onclick = closeModal;
  if (saveSettingsBtn) saveSettingsBtn.onclick = closeModal;
  if (settingsModal) {
    settingsModal.addEventListener('click', (e) => {
      if (e.target === settingsModal) closeModal();
    });
  }

  const addRoomHandler = async () => {
    if (!settingsRoomInput) return;
    const roomVal = settingsRoomInput.value.trim().replace(/^ห้อง\s*/g, '');
    if (!roomVal) {
      await popupAlert("กรุณากรอกหมายเลขห้องก่อนกดเพิ่มครับ", "ยังไม่ได้กรอกหมายเลขห้อง", "warning");
      return;
    }
    if (settingsAssignedRooms.includes(roomVal)) {
      await popupAlert(`หมายเลขห้อง ${roomVal} ถูกเพิ่มไว้แล้วครับ`, "ข้อมูลซ้ำ", "warning");
      return;
    }
    settingsAssignedRooms.push(roomVal);
    settingsRoomInput.value = '';
    renderSettingsRoomChips();
  };

  if (settingsAddRoomBtn) settingsAddRoomBtn.onclick = addRoomHandler;
  if (settingsRoomInput) {
    settingsRoomInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addRoomHandler();
      }
    };
  }

  if (saveProfileNameBtn) saveProfileNameBtn.onclick = saveProfileAndRoomsData;

  if (modalThemeToggleBtn) {
    modalThemeToggleBtn.onclick = () => {
      const isDark = document.body.classList.contains('dark-mode');
      applyTheme(isDark ? 'light' : 'dark');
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
        'คุณต้องการรีเซ็ตสีหลักและธีมกลับเป็นค่าเริ่มต้นหรือไม่?',
        'ยืนยันการรีเซ็ตการตั้งค่า',
        'รีเซ็ตค่า',
        false
      );
      if (!confirmed) return;

      applyTheme('dark');
      applyPrimaryColor(DEFAULT_PRIMARY_COLOR);
      await popupAlert('รีเซ็ตสีหลักและธีมกลับเป็นค่าเริ่มต้นเรียบร้อยแล้ว', 'รีเซ็ตสำเร็จ', 'success');
    };
  }

  // ซิงก์สถานะผู้ใช้จาก Firebase Auth
  onAuthStateChanged(auth, (user) => {
    currentUser = user;
    if (unsubscribeUserDoc) {
      unsubscribeUserDoc();
      unsubscribeUserDoc = null;
    }
    if (user) {
      unsubscribeUserDoc = onSnapshot(doc(db, "users", user.uid), (docSnap) => {
        if (!docSnap.exists()) return;
        const userData = docSnap.data();
        const roomArray = Array.isArray(userData.assignedRooms) ? userData.assignedRooms : [];
        const isApprovedBool = userData.isApproved === true || userData.role === 'admin';

        localStorage.setItem('isInspectorLoggedIn', 'true');
        localStorage.setItem('inspectorName', userData.name || 'ผู้ตรวจสอบ');
        localStorage.setItem('userRole', userData.role || 'inspector');
        localStorage.setItem('isApproved', isApprovedBool ? 'true' : 'false');
        localStorage.setItem('assignedRooms', JSON.stringify(roomArray));

        const currentUserBadge = document.getElementById('currentUserBadge');
        if (currentUserBadge && userData.name) {
          currentUserBadge.textContent = userData.name;
        }

        settingsAssignedRooms = [...roomArray];
        renderSettingsRoomChips();
        syncSettingsProfileUI();
      });
    } else {
      if (localStorage.getItem('isInspectorLoggedIn') === 'true') {
        localStorage.setItem('isInspectorLoggedIn', 'false');
        localStorage.setItem('userRole', 'guest');
        localStorage.setItem('isApproved', 'false');
        localStorage.removeItem('inspectorName');
        localStorage.removeItem('username');
        localStorage.removeItem('assignedRooms');
        settingsAssignedRooms = [];
        renderSettingsRoomChips();
      }
      syncSettingsProfileUI();
    }
  });

  // ซิงก์ธีมและสีข้ามแท็บทันที
  window.addEventListener('storage', (e) => {
    if ((e.key === 'appTheme' || e.key === 'theme') && e.newValue) {
      applyTheme(e.newValue);
    }
    if ((e.key === 'appPrimaryColor' || e.key === 'primaryColor') && e.newValue) {
      applyPrimaryColor(e.newValue);
    }
    if (['isInspectorLoggedIn', 'userRole', 'inspectorName', 'assignedRooms'].includes(e.key)) {
      syncSettingsProfileUI();
    }
  });
});